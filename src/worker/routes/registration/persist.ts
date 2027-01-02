import { eq } from 'drizzle-orm';
import { CONSENT_VERSION } from '../../../shared/constants';
import { formatDateTime, formatNaira } from '../../../shared/format';
import { units, type events } from '../../db/schema';
import { makeGroupRef, makeRegistrationNumber, randomId } from '../../services/crypto';
import { enqueueEmail, renderEmailHtml } from '../../services/email';
import { createNotification } from '../../services/notify';
import type { AppDb, NormalizedAttendee } from './helpers';

const MAX_CODE_ATTEMPTS = 5;

export async function insertSubmissionWithCapacity(
  rawDb: D1Database,
  params: {
    eventId: string;
    occKey: string;
    userId: string | null;
    idempotencyKey: string;
    requestHash: string;
    isGroup: boolean;
    email: string | null;
    phone: string | null;
    churchLabel: string | null;
    status: string;
    feeKobo: number;
    totalDueKobo: number;
    holdExpiresAt: number | null;
    capacity: number | null;
    eventYear: number;
    attendees: NormalizedAttendee[];
    now: number;
  },
): Promise<
  | { ok: true; submissionId: string; paymentRef: string }
  | { ok: false; reason: 'full' | 'code_collision' | 'idempotency_conflict' }
> {
  const {
    eventId,
    occKey,
    userId,
    idempotencyKey,
    requestHash,
    isGroup,
    email,
    phone,
    churchLabel,
    status,
    feeKobo,
    totalDueKobo,
    holdExpiresAt,
    capacity,
    eventYear,
    attendees: normalizedAttendees,
    now,
  } = params;

  const submissionId = randomId('sub');
  const groupCount = normalizedAttendees.length;

  // Atomic D1 batch() enforcing capacity without interactive transactions;
  // retry with fresh codes if a random registration number or payment ref collides.
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      for (const att of normalizedAttendees) {
        att.number = makeRegistrationNumber(eventYear);
      }
    }
    const paymentRef = isGroup ? makeGroupRef(eventYear) : normalizedAttendees[0]!.number;

    const attendeesPayloadJson = JSON.stringify(
      normalizedAttendees.map((a) => ({
        id: a.id,
        submissionId,
        number: a.number,
        name: a.name,
        normalisedName: a.normalisedName,
        gender: a.gender,
        ageGroup: a.ageGroup,
        under18: a.under18 ? 1 : 0,
        phone: a.phone,
        guardianName: a.guardianName,
        guardianPhone: a.guardianPhone,
        guardianConsentedAt: a.guardianConsentedAt,
        now,
      })),
    );

    const insertSubmissionStmt = rawDb
      .prepare(
        `INSERT INTO submissions (
           id, event_id, occurrence_key, user_id, idempotency_key, request_hash, payment_ref,
           is_group, email, phone, church_label, status, fee_kobo, total_due_kobo,
           hold_expires_at, consent_version, consented_at, group_consent_at, created_at, updated_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE (? IS NULL OR (
           SELECT COUNT(*) FROM attendees a
           JOIN submissions s ON s.id = a.submission_id
           WHERE s.event_id = ?
             AND s.occurrence_key = ?
             AND a.cancelled_at IS NULL
             AND (
               s.status IN ('confirmed', 'proof_submitted')
               OR (s.status = 'pending_payment' AND (s.hold_expires_at IS NULL OR s.hold_expires_at > ?))
             )
         ) + ? <= ?)`,
      )
      .bind(
        submissionId,
        eventId,
        occKey,
        userId,
        idempotencyKey,
        requestHash,
        paymentRef,
        isGroup ? 1 : 0,
        email,
        phone,
        churchLabel,
        status,
        feeKobo,
        totalDueKobo,
        holdExpiresAt,
        CONSENT_VERSION,
        now,
        isGroup ? now : null,
        now,
        now,
        capacity,
        eventId,
        occKey,
        now,
        groupCount,
        capacity,
      );

    const insertAttendeesStmt = rawDb
      .prepare(
        `INSERT INTO attendees (
           id, submission_id, number, name, normalised_name, gender, age_group,
           under_18, phone, guardian_name, guardian_phone, guardian_consented_at,
           created_at, updated_at
         )
         SELECT
           json_extract(value, '$.id'),
           json_extract(value, '$.submissionId'),
           json_extract(value, '$.number'),
           json_extract(value, '$.name'),
           json_extract(value, '$.normalisedName'),
           json_extract(value, '$.gender'),
           json_extract(value, '$.ageGroup'),
           json_extract(value, '$.under18'),
           json_extract(value, '$.phone'),
           json_extract(value, '$.guardianName'),
           json_extract(value, '$.guardianPhone'),
           json_extract(value, '$.guardianConsentedAt'),
           json_extract(value, '$.now'),
           json_extract(value, '$.now')
         FROM json_each(?)
         WHERE EXISTS (SELECT 1 FROM submissions WHERE id = ?)`,
      )
      .bind(attendeesPayloadJson, submissionId);

    try {
      const [subResult] = await rawDb.batch([insertSubmissionStmt, insertAttendeesStmt]);
      if (!subResult?.meta?.changes || subResult.meta.changes === 0) {
        return { ok: false, reason: 'full' };
      }
      return { ok: true, submissionId, paymentRef };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed')) {
        if (msg.includes('idempotency_key')) {
          return { ok: false, reason: 'idempotency_conflict' };
        }
        if (
          (msg.includes('payment_ref') || msg.includes('attendees.number')) &&
          attempt < MAX_CODE_ATTEMPTS - 1
        ) {
          continue;
        }
      }
      throw err;
    }
  }

  return { ok: false, reason: 'code_collision' };
}

export async function sendRegistrationNotifications(
  db: AppDb,
  params: {
    userId: string | null;
    recipientEmail: string | null;
    unitId: string;
    evRow: typeof events.$inferSelect;
    occTitle: string;
    occStart: number;
    submissionId: string;
    paymentRef: string;
    isPaid: boolean;
    totalDueKobo: number;
    holdExpiresAt: number | null;
    manageToken: string;
    origin: string;
    attendees: ReadonlyArray<NormalizedAttendee>;
  },
): Promise<boolean> {
  const {
    userId,
    recipientEmail,
    unitId,
    evRow,
    occTitle,
    occStart,
    submissionId,
    paymentRef,
    isPaid,
    totalDueKobo,
    holdExpiresAt,
    manageToken,
    origin,
    attendees: normalizedAttendees,
  } = params;

  if (userId) {
    await createNotification(db, {
      audienceType: 'person',
      audienceId: userId,
      type: 'registration_received',
      title: isPaid ? 'Registration saved — payment needed' : 'Registration confirmed',
      body: `${occTitle} · Ref ${paymentRef}${isPaid ? ` · ${formatNaira(totalDueKobo)}` : ''}`,
      link: '/tickets',
    });
  }

  if (!recipientEmail) return false;

  const unitRow = await db.select().from(units).where(eq(units.id, unitId)).get();
  const manageUrl = `${origin}/m/${manageToken}`;
  const paras = [
    `We received your registration for ${occTitle} (${formatDateTime(occStart)}).`,
    `Payment / registration reference: ${paymentRef}`,
    `Ticket numbers: ${normalizedAttendees.map((a) => `${a.name} (${a.number})`).join(', ')}`,
  ];
  if (isPaid) {
    paras.push(`Amount due: ${formatNaira(totalDueKobo)}.`);
    if (evRow.bankName && evRow.bankAccountName && evRow.bankAccountNumber) {
      paras.push(
        `Transfer to ${evRow.bankName} · ${evRow.bankAccountName} · ${evRow.bankAccountNumber} with reference ${paymentRef}.`,
      );
    }
    if (holdExpiresAt) {
      paras.push(`Please upload proof before ${formatDateTime(holdExpiresAt)}.`);
    }
  }

  const htmlBody = renderEmailHtml({
    title: isPaid ? 'Registration received' : 'You are confirmed',
    bodyParagraphs: paras,
    ctaLabel: isPaid ? 'Upload proof / manage ticket' : 'View your ticket',
    ctaUrl: manageUrl,
    footerNote: unitRow
      ? `Organised by ${unitRow.name}. Keep this link private.`
      : 'Keep this link private.',
  });
  const textBody = `${paras.join('\n')}\n\nManage link: ${manageUrl}`;

  await enqueueEmail(db, {
    dedupeKey: `reg_rcvd:${submissionId}`,
    priority: 'transactional',
    toEmail: recipientEmail,
    subject: `Registration for ${occTitle} (${paymentRef})`,
    htmlBody,
    textBody,
  });

  return true;
}