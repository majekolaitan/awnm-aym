import { and, eq, sql } from 'drizzle-orm';
import { findClashes } from '../../../shared/clashes';
import { formatDateTime } from '../../../shared/format';
import type { expand } from '../../../shared/recurrence';
import type { Unit } from '../../../shared/types';
import { events, submissions, type eventFamilies } from '../../db/schema';
import { writeAudit } from '../../services/audit';
import { enqueueEmail, renderEmailHtml } from '../../services/email';
import { loadEventsWithFamiliesAndExceptions, mapPublicEvent } from '../../services/events';
import { createNotification, enqueueJob } from '../../services/notify';
import type { AppDb } from './shared';

type FamilyRow = typeof eventFamilies.$inferSelect;
type SubmissionRow = typeof submissions.$inferSelect;

export async function notifyOverlapLeaders(
  db: AppDb,
  allUnits: Unit[],
  candidateEv: ReturnType<typeof mapPublicEvent>,
  candidateOccurrenceOnly?: ReturnType<typeof expand>[number],
) {
  const existingRows = await db.select().from(events).where(eq(events.status, 'published'));
  const rel = await loadEventsWithFamiliesAndExceptions(db, existingRows);
  const existingPub = existingRows
    .map((r) => {
      const data = rel.get(r.id);
      return data ? mapPublicEvent(r, data.fam, data.excs) : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const clashes = findClashes({
    candidate: candidateEv,
    candidateOccurrenceOnly,
    existingEvents: existingPub,
    units: allUnits,
    fromMs: Date.now(),
  });

  // Notify leaders of affected units below
  const seenUnits = new Set<string>();
  for (const b of clashes.below) {
    const key = `${b.unitId}:${b.eventId}`;
    if (seenUnits.has(key)) continue;
    seenUnits.add(key);
    await createNotification(db, {
      audienceType: 'unit_leaders',
      audienceId: b.unitId,
      type: 'overlap_notice',
      title: 'Higher-unit event overlaps yours',
      body: `${candidateEv.title} (${formatDateTime(candidateOccurrenceOnly?.startAt ?? candidateEv.startAt)}) overlaps ${b.title}. Open Manage to cancel that date if needed.`,
      link: `/manage/events/${b.eventId}`,
    });
  }
}

export async function notifyNewPublishedEvent(
  db: AppDb,
  params: {
    unit: Unit;
    eventId: string;
    title: string;
    startAt: number;
    venue: string;
    slug: string;
    code: string;
  },
) {
  const { unit, eventId, title, startAt, venue, slug, code } = params;
  await createNotification(db, {
    audienceType: 'unit_feed',
    audienceId: unit.id,
    type: 'new_event',
    title: `New event: ${title}`,
    body: `${formatDateTime(startAt)}${venue ? ` · ${venue}` : ''}`,
    link: `/e/${slug}-${code}`,
  });
  await enqueueJob(db, {
    dedupeKey: `new_ev:${eventId}`,
    type: 'new_event_push',
    payload: {
      unitId: unit.id,
      eventId,
      title,
      body: `${formatDateTime(startAt)} · ${unit.name}`,
      link: `/e/${slug}-${code}`,
    },
  });
}

export async function notifyEventBankChanged(
  db: AppDb,
  params: {
    actor: { id: string; email: string; name: string };
    unit: Unit;
    eventId: string;
    title: string;
    now: number;
  },
) {
  const { actor, unit, eventId, title, now } = params;

  await writeAudit(db, {
    actorUserId: actor.id,
    actorLabel: actor.email,
    action: 'event_bank_updated',
    targetType: 'event',
    targetId: eventId,
    details: `Bank account updated on ${title}`,
  });
  await createNotification(db, {
    audienceType: 'mission_admins',
    audienceId: 'all',
    type: 'bank_changed',
    title: 'Event bank account updated',
    body: `${actor.name} updated the bank account on "${title}" (${unit.name}).`,
    link: `/manage/events/${eventId}`,
  });

  const unpaid = await db
    .select()
    .from(submissions)
    .where(and(eq(submissions.eventId, eventId), eq(submissions.status, 'pending_payment')));

  for (const s of unpaid) {
    if (s.userId) {
      await createNotification(db, {
        audienceType: 'person',
        audienceId: s.userId,
        type: 'event_bank_changed',
        title: 'Payment account changed',
        body: `The bank account for ${title} was updated. Check your ticket before transferring.`,
        link: '/tickets',
      });
    }
    if (s.email) {
      const htmlBody = renderEmailHtml({
        title: 'Payment account updated',
        bodyParagraphs: [
          `The payment bank account for ${title} has changed.`,
          'Please check your registration link before making a transfer.',
        ],
      });
      await enqueueEmail(db, {
        dedupeKey: `bank_chg:${s.id}:${now}`,
        priority: 'transactional',
        toEmail: s.email,
        subject: `Bank account updated for ${title}`,
        htmlBody,
        textBody: `The bank account for ${title} has changed. Check your registration link before transferring.`,
      });
    }
  }

  if (unpaid.length > 0) {
    await enqueueJob(db, {
      dedupeKey: `bank_chg_push:${eventId}:${now}`,
      type: 'event_bank_changed',
      payload: {
        eventId,
        title: 'Payment account changed',
        body: `The bank account for ${title} was updated. Check your ticket before transferring.`,
        link: '/tickets',
      },
    });
  }
}

export async function notifyEventScheduleChanged(
  db: AppDb,
  params: {
    eventId: string;
    fam: FamilyRow;
    isSeries: boolean;
    title: string;
    startAt: number;
    venue: string;
    origin: string;
    now: number;
  },
) {
  const { eventId, fam, isSeries, title, startAt, venue, origin, now } = params;
  const link = `/e/${fam.slug}-${fam.code}`;
  const summary = `${formatDateTime(startAt)}${venue ? ` · ${venue}` : ''}`;

  await enqueueJob(db, {
    dedupeKey: `ev_chg:${eventId}:${now}`,
    type: 'event_changed',
    payload: {
      eventId,
      familyId: fam.id,
      occurrenceKey: isSeries ? '' : 'single',
      title: `Event updated: ${title}`,
      body: summary,
      link,
    },
  });

  const liveRegs = await db
    .select()
    .from(submissions)
    .where(
      and(
        eq(submissions.eventId, eventId),
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  for (const s of liveRegs) {
    if (s.userId) {
      await createNotification(db, {
        audienceType: 'person',
        audienceId: s.userId,
        type: 'event_changed',
        title: `Event updated: ${title}`,
        body: summary,
        link,
      });
    }
    if (s.email) {
      await enqueueEmail(db, {
        dedupeKey: `ev_chg_em:${s.id}:${now}`,
        priority: 'transactional',
        toEmail: s.email,
        subject: `Event updated: ${title}`,
        htmlBody: renderEmailHtml({
          title: `Event updated: ${title}`,
          bodyParagraphs: [
            `The date, time or venue for ${title} has changed.`,
            `Updated schedule: ${summary}`,
          ],
          ctaLabel: 'View updated event',
          ctaUrl: `${origin}${link}`,
        }),
        textBody: `${title} has been updated: ${summary}`,
      });
    }
  }
}

export async function cancelAndNotifyEventSubmissions(
  db: AppDb,
  params: { eventId: string; eventTitle: string; reason: string; now: number },
) {
  const { eventId, eventTitle, reason, now } = params;
  const liveSubs = await db
    .select()
    .from(submissions)
    .where(
      and(
        eq(submissions.eventId, eventId),
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  for (const s of liveSubs) {
    await cancelSingleSubmission(db, s, now);
    if (s.userId) {
      await createNotification(db, {
        audienceType: 'person',
        audienceId: s.userId,
        type: 'event_cancelled',
        title: `Cancelled: ${eventTitle}`,
        body: reason,
        link: '/tickets',
      });
    }
    if (s.email) {
      const htmlBody = renderEmailHtml({
        title: `Event cancelled: ${eventTitle}`,
        bodyParagraphs: [
          `Unfortunately, ${eventTitle} has been cancelled.`,
          `Reason: ${reason}`,
          s.status === 'confirmed' && s.feeKobo > 0
            ? 'Please contact the organiser to arrange your refund offline.'
            : 'No further action is needed.',
        ],
      });
      await enqueueEmail(db, {
        dedupeKey: `ev_cancel:${s.id}`,
        priority: 'transactional',
        toEmail: s.email,
        subject: `Cancelled: ${eventTitle}`,
        htmlBody,
        textBody: `${eventTitle} has been cancelled. Reason: ${reason}`,
      });
    }
  }
}

export async function cancelAndNotifyOccurrenceSubmissions(
  db: AppDb,
  params: {
    eventId: string;
    fam: FamilyRow | undefined;
    eventTitle: string;
    occurrenceKey: string;
    reason: string | null;
    now: number;
  },
) {
  const { eventId, fam, eventTitle, occurrenceKey, reason, now } = params;
  const dateLabel = occurrenceKey.slice(0, 10);

  const affected = await db
    .select()
    .from(submissions)
    .where(
      and(
        eq(submissions.eventId, eventId),
        eq(submissions.occurrenceKey, occurrenceKey),
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  for (const s of affected) {
    await cancelSingleSubmission(db, s, now);
    if (s.userId) {
      await createNotification(db, {
        audienceType: 'person',
        audienceId: s.userId,
        type: 'occurrence_cancelled',
        title: `Date cancelled: ${eventTitle}`,
        body: reason || `The ${dateLabel} session was cancelled.`,
        link: '/tickets',
      });
    }
    if (s.email) {
      await enqueueEmail(db, {
        dedupeKey: `occ_cancel:${s.id}:${now}`,
        priority: 'transactional',
        toEmail: s.email,
        subject: `Cancelled date: ${eventTitle}`,
        htmlBody: renderEmailHtml({
          title: `Session cancelled: ${eventTitle}`,
          bodyParagraphs: [
            `The session on ${dateLabel} has been cancelled.`,
            reason ? `Reason: ${reason}` : 'Other dates in this series are unchanged.',
          ],
        }),
        textBody: `${eventTitle} on ${dateLabel} was cancelled. ${reason ?? ''}`,
      });
    }
  }

  if (fam) {
    await enqueueJob(db, {
      dedupeKey: `occ_cancel_push:${eventId}:${occurrenceKey}:${now}`,
      type: 'event_changed',
      payload: {
        eventId,
        familyId: fam.id,
        occurrenceKey,
        title: `Date cancelled: ${eventTitle}`,
        body: reason || `The ${dateLabel} session was cancelled.`,
        link: `/e/${fam.slug}-${fam.code}?d=${dateLabel}`,
      },
    });
  }
}

export async function notifyOccurrenceUpdated(
  db: AppDb,
  params: {
    eventId: string;
    fam: FamilyRow;
    occurrenceKey: string;
    title: string;
    startAt: number | null;
    venue: string | null;
    now: number;
  },
) {
  const { eventId, fam, occurrenceKey, title, startAt, venue, now } = params;
  const dateLabel = occurrenceKey.slice(0, 10);
  const startLabel = startAt ? formatDateTime(startAt) : dateLabel;
  const summary = `${startLabel}${venue ? ` · ${venue}` : ''}`;

  await enqueueJob(db, {
    dedupeKey: `occ_chg_push:${eventId}:${occurrenceKey}:${now}`,
    type: 'event_changed',
    payload: {
      eventId,
      familyId: fam.id,
      occurrenceKey,
      title: `Date updated: ${title}`,
      body: summary,
      link: `/e/${fam.slug}-${fam.code}?d=${dateLabel}`,
    },
  });

  const affected = await db
    .select()
    .from(submissions)
    .where(
      and(
        eq(submissions.eventId, eventId),
        eq(submissions.occurrenceKey, occurrenceKey),
        sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
      ),
    );

  for (const s of affected) {
    if (s.userId) {
      await createNotification(db, {
        audienceType: 'person',
        audienceId: s.userId,
        type: 'event_changed',
        title: `Date updated: ${title}`,
        body: summary,
        link: '/tickets',
      });
    }
    if (s.email) {
      await enqueueEmail(db, {
        dedupeKey: `occ_chg_em:${s.id}:${now}`,
        priority: 'transactional',
        toEmail: s.email,
        subject: `Date updated: ${title}`,
        htmlBody: renderEmailHtml({
          title: `Session updated: ${title}`,
          bodyParagraphs: [
            `The ${dateLabel} session has changed.`,
            `Updated details: ${summary}`,
          ],
        }),
        textBody: `${title} (${dateLabel}) updated: ${startLabel}`,
      });
    }
  }
}

async function cancelSingleSubmission(db: AppDb, s: SubmissionRow, now: number) {
  await db
    .update(submissions)
    .set({
      status: 'cancelled',
      refundToArrange: s.status === 'confirmed' && s.feeKobo > 0,
      updatedAt: now,
    })
    .where(eq(submissions.id, s.id));
}