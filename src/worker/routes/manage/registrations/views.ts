import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { buildCsv, formatNaira, formatPhoneForCsv, slugify } from '../../../../shared/format';
import { canManageUnitEvents, canManageUnitRegistrations } from '../../../../shared/permissions';
import { jsonError, type AppEnv } from '../../../auth/middleware';
import { attendees, exceptions, submissions } from '../../../db/schema';
import { writeAudit } from '../../../services/audit';
import { resolveOccurrenceSnapshot } from '../../../services/events';
import { signToken, tokenExpirySeconds } from '../../../services/tokens';
import { hasActiveLeader, loadEventWithUnit } from '../shared';

export const registrationViewRoutes = new Hono<AppEnv>();

// List registrations for an event
registrationViewRoutes.get('/events/:id/registrations', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const eventId = c.req.param('id');
  const statusFilter = c.req.query('status') || '';
  const occFilter = c.req.query('occ') || '';

  const loaded = await loadEventWithUnit(db, eventId);
  if (!loaded) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  const { ev, unit } = loaded;

  const orphaned = !(await hasActiveLeader(db, unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot view registrations for this event.');
  }

  const subRows = await db
    .select()
    .from(submissions)
    .where(eq(submissions.eventId, eventId))
    .orderBy(desc(submissions.createdAt));

  const attJoinRows =
    subRows.length > 0
      ? await db
          .select({ attendee: attendees })
          .from(attendees)
          .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
          .where(eq(submissions.eventId, eventId))
      : [];
  const attMap = new Map<string, Array<typeof attendees.$inferSelect>>();
  for (const { attendee: a } of attJoinRows) {
    const list = attMap.get(a.submissionId) ?? [];
    list.push(a);
    attMap.set(a.submissionId, list);
  }

  // Detect duplicate transaction references across submissions
  const txCounts = new Map<string, number>();
  for (const s of subRows) {
    if (s.txRef) {
      const k = s.txRef.trim().toLowerCase();
      txCounts.set(k, (txCounts.get(k) ?? 0) + 1);
    }
  }

  const excRows =
    subRows.length > 0
      ? await db.select().from(exceptions).where(eq(exceptions.eventId, eventId))
      : [];
  const excMap = new Map(excRows.map((e) => [e.occurrenceKey, e]));

  const now = Date.now();

  const visibleSubs = subRows
    .map((s) => ({
      s,
      eff:
        s.status === 'pending_payment' && s.holdExpiresAt && s.holdExpiresAt <= now
          ? 'expired'
          : s.status,
    }))
    .filter(({ s, eff }) => {
      if (statusFilter && eff !== statusFilter) return false;
      if (occFilter && s.occurrenceKey !== occFilter) return false;
      return true;
    });

  const items = await Promise.all(
    visibleSubs.map(async ({ s, eff }) => {
      const atts = attMap.get(s.id) ?? [];
      const resolved = resolveOccurrenceSnapshot(ev, excMap.get(s.occurrenceKey), s.occurrenceKey);
      const exp = tokenExpirySeconds(resolved.endAt);
      return {
        id: s.id,
        eventId: s.eventId,
        occurrenceKey: s.occurrenceKey,
        paymentRef: s.paymentRef,
        isGroup: s.isGroup,
        email: s.email,
        phone: s.phone,
        churchLabel: s.churchLabel,
        status: eff,
        feeKobo: s.feeKobo,
        totalDueKobo: s.totalDueKobo,
        holdExpiresAt: s.holdExpiresAt,
        senderName: s.senderName,
        txRef: s.txRef,
        hasReceipt: Boolean(s.receiptKey),
        receiptContentType: s.receiptContentType,
        reasonOrNote: s.reasonOrNote,
        refundToArrange: s.refundToArrange,
        txRefDuplicateWarning: s.txRef
          ? (txCounts.get(s.txRef.trim().toLowerCase()) ?? 0) > 1
          : false,
        attendees: await Promise.all(
          atts.map(async (a) => ({
            id: a.id,
            number: a.number,
            name: a.name,
            gender: a.gender,
            ageGroup: a.ageGroup,
            under18: a.under18,
            phone: a.phone,
            guardianName: a.guardianName,
            guardianPhone: a.guardianPhone,
            cancelledAt: a.cancelledAt,
            viewToken: await signToken(
              { p: 'view', sid: s.id, aid: a.id, exp },
              c.env.TOKEN_SECRET,
            ),
          })),
        ),
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      };
    }),
  );

  return c.json({
    eventTitle: ev.title,
    unitName: unit.name,
    isOrphanedAdminAccess: !canManageUnitEvents(user.assignments, user.isSuperAdmin, unit),
    submissions: items,
  });
});

// Download CSV of registrations (UTF-8 BOM, formula-safe, audited)
registrationViewRoutes.get('/events/:id/registrations.csv', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const eventId = c.req.param('id');

  const loaded = await loadEventWithUnit(db, eventId);
  if (!loaded) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');
  const { ev, unit } = loaded;

  const orphaned = !(await hasActiveLeader(db, unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot export registrations for this event.');
  }

  const occFilter = c.req.query('occ') || '';

  const rows = await db
    .select({
      name: attendees.name,
      gender: attendees.gender,
      ageGroup: attendees.ageGroup,
      phone: attendees.phone,
      subPhone: submissions.phone,
      church: submissions.churchLabel,
      number: attendees.number,
      status: submissions.status,
      cancelledAt: attendees.cancelledAt,
      feeKobo: submissions.feeKobo,
      holdExpiresAt: submissions.holdExpiresAt,
    })
    .from(attendees)
    .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
    .where(
      occFilter
        ? and(eq(submissions.eventId, eventId), eq(submissions.occurrenceKey, occFilter))
        : eq(submissions.eventId, eventId),
    );

  await writeAudit(db, {
    actorUserId: user.id,
    actorLabel: user.email,
    action: 'csv_downloaded',
    targetType: 'event',
    targetId: eventId,
    details: `Exported ${rows.length} rows for ${ev.title}`,
  });

  const now = Date.now();
  const csv = buildCsv(
    ['Name', 'Gender', 'Age Group', 'Phone', 'Church', 'Number', 'Status', 'Amount'],
    rows.map((r) => [
      r.name,
      r.gender,
      r.ageGroup,
      formatPhoneForCsv(r.phone || r.subPhone),
      r.church || '',
      r.number,
      r.cancelledAt
        ? 'cancelled'
        : r.status === 'pending_payment' && r.holdExpiresAt && r.holdExpiresAt <= now
          ? 'expired'
          : r.status,
      formatNaira(r.feeKobo),
    ]),
  );

  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="registrations-${slugify(ev.title)}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
});

// Download payment receipt (authorised leaders only, nosniff, private no-store)
registrationViewRoutes.get('/submissions/:subId/receipt', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const sub = await db
    .select()
    .from(submissions)
    .where(eq(submissions.id, c.req.param('subId')))
    .get();
  if (!sub || !sub.receiptKey) return jsonError(c, 404, 'NOT_FOUND', 'Receipt not found.');

  const loaded = await loadEventWithUnit(db, sub.eventId);
  if (!loaded) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const orphaned = !(await hasActiveLeader(db, loaded.unit.id));
  if (!canManageUnitRegistrations(user.assignments, user.isSuperAdmin, loaded.unit, !orphaned)) {
    return jsonError(c, 403, 'FORBIDDEN', 'You cannot open this receipt.');
  }

  const obj = await c.env.FILES.get(sub.receiptKey, { type: 'arrayBuffer' });
  if (!obj) return jsonError(c, 404, 'NOT_FOUND', 'Receipt file is no longer available.');

  const ext = sub.receiptContentType === 'application/pdf' ? 'pdf' : 'jpg';
  return new Response(obj, {
    status: 200,
    headers: {
      'Content-Type': sub.receiptContentType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="receipt-${sub.paymentRef}.${ext}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
});