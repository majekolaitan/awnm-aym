import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { CONSENT_VERSION } from '../../shared/constants';
import {
  extractEventCodeFromParam,
  formatDateTime,
  formatNaira,
  normalizeName,
  normalizeNigerianPhone,
} from '../../shared/format';
import { isAnyLeader } from '../../shared/permissions';
import { expand } from '../../shared/recurrence';
import { registrationSubmitSchema } from '../../shared/schemas';
import { checkRateLimit, jsonError, type AppEnv } from '../auth/middleware';
import { attendees, events, eventFamilies, profiles, submissions, units } from '../db/schema';
import { makeGroupRef, makeRegistrationNumber, randomId } from '../services/crypto';
import { enqueueEmail, renderEmailHtml } from '../services/email';
import { getAvailability, loadEventsWithFamiliesAndExceptions, mapPublicEvent } from '../services/events';
import { createNotification, wakeSender } from '../services/notify';
import { signToken, tokenExpirySeconds } from '../services/tokens';
import { verifyTurnstile } from '../services/turnstile';

export const registrationRoutes = new Hono<AppEnv>();

registrationRoutes.post('/events/:code/registrations', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const ip = c.get('clientIp');
  const code = extractEventCodeFromParam(c.req.param('code'));

  const idempotencyKey = c.req.header('Idempotency-Key')?.trim() || '';
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 100) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Missing Idempotency-Key header.');
  }

  let bodyRaw: unknown;
  try {
    bodyRaw = await c.req.json();
  } catch {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid JSON body.');
  }

  const parsed = v.safeParse(registrationSubmitSchema, bodyRaw);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.issues) {
      const path = issue.path?.map((p) => String(p.key)).join('.') || 'form';
      if (!fields[path]) fields[path] = issue.message;
    }
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Please check the highlighted fields.', fields);
  }
  const input = parsed.output;

  // Idempotency replay check before rate limits or capacity checks
  const existingSub = await db
    .select()
    .from(submissions)
    .where(eq(submissions.idempotencyKey, idempotencyKey))
    .get();
  if (existingSub) {
    const existingAttendees = await db
      .select()
      .from(attendees)
      .where(eq(attendees.submissionId, existingSub.id));
    const evRow = await db.select().from(events).where(eq(events.id, existingSub.eventId)).get();
    const exp = tokenExpirySeconds(evRow?.endAt ?? Date.now());
    const manageToken = await signToken({ p: 'manage', sid: existingSub.id, exp }, c.env.TOKEN_SECRET);
    const proofToken = await signToken({ p: 'proof', sid: existingSub.id, exp }, c.env.TOKEN_SECRET);
    const tickets = await Promise.all(
      existingAttendees.map(async (a) => ({
        attendeeId: a.id,
        number: a.number,
        name: a.name,
        viewToken: await signToken({ p: 'view', sid: existingSub.id, aid: a.id, exp }, c.env.TOKEN_SECRET),
      })),
    );
    const bank =
      existingSub.feeKobo > 0 &&
      evRow?.bankName &&
      evRow.bankAccountName &&
      evRow.bankAccountNumber
        ? {
            bankName: evRow.bankName,
            accountName: evRow.bankAccountName,
            accountNumber: evRow.bankAccountNumber,
          }
        : null;
    return c.json({
      replayed: true,
      submissionId: existingSub.id,
      paymentRef: existingSub.paymentRef,
      status: existingSub.status,
      totalDueKobo: existingSub.totalDueKobo,
      holdExpiresAt: existingSub.holdExpiresAt,
      manageToken,
      proofToken,
      tickets,
      bank,
    });
  }

  // Resolve event family and target segment
  const fam = await db.select().from(eventFamilies).where(eq(eventFamilies.code, code)).get();
  if (!fam) return jsonError(c, 404, 'NOT_FOUND', 'Event not found.');

  const segRows = await db
    .select()
    .from(events)
    .where(and(eq(events.familyId, fam.id), eq(events.status, 'published')));
  if (segRows.length === 0) {
    return jsonError(c, 404, 'NOT_FOUND', 'This event is not open for registration.');
  }

  const rel = await loadEventsWithFamiliesAndExceptions(db, segRows);
  const segList = segRows
    .map((row) => {
      const r = rel.get(row.id);
      return r ? { row, pub: mapPublicEvent(row, r.fam, r.excs) } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  let target = segList[segList.length - 1];
  let occStart = target?.pub.startAt ?? Date.now();
  let occEnd = target?.pub.endAt ?? Date.now();
  let occTitle = target?.pub.title ?? '';

  for (const s of segList) {
    const key = s.pub.recurrence ? input.occurrenceKey : 'single';
    if (!s.pub.recurrence && input.occurrenceKey === 'single') {
      target = s;
      const list = expand(s.pub, s.pub.exceptions, s.pub.startAt - 86400000, s.pub.endAt + 86400000);
      if (list[0]) {
        occStart = list[0].startAt;
        occEnd = list[0].endAt;
        occTitle = list[0].title;
      }
      break;
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})T/.exec(key);
    if (m) {
      const approx = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0);
      const list = expand(s.pub, s.pub.exceptions, approx - 2 * 86400000, approx + 3 * 86400000);
      const hit = list.find((o) => o.occurrenceKey === key);
      if (hit) {
        target = s;
        occStart = hit.startAt;
        occEnd = hit.endAt;
        occTitle = hit.title;
        break;
      }
    }
  }

  if (!target) {
    return jsonError(c, 404, 'NOT_FOUND', 'Event date not found.');
  }

  const evRow = target.row;
  const evPub = target.pub;
  const occKey = evPub.recurrence ? input.occurrenceKey : 'single';

  // Eligibility checks (D7, D8)
  if (evPub.registration.eligibility === 'members' && !user) {
    return jsonError(c, 401, 'UNAUTHORIZED', 'Sign in as a member to register for this event.');
  }
  if (evPub.registration.eligibility === 'leaders' && (!user || !isAnyLeader(user.assignments, user.isSuperAdmin))) {
    return jsonError(c, 403, 'FORBIDDEN', 'Only active leaders may register for this event.');
  }
  if (input.mode === 'group') {
    if (!user) return jsonError(c, 401, 'UNAUTHORIZED', 'Sign in to register a group.');
    if (!evPub.registration.groupEnabled) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Group registration is not enabled for this event.');
    }
    if (input.attendees.length > evPub.registration.groupMaxSize) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        `A group can have at most ${evPub.registration.groupMaxSize} people.`,
      );
    }
    if (!input.groupConsent) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Confirm you have permission from everyone listed.');
    }
  } else if (input.attendees.length !== 1) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'A guest registers one person at a time.');
  }

  // Turnstile + rate limit for guest registrations
  if (!user) {
    const rl = await checkRateLimit(db, `guest_reg:${ip}`, 20, 60 * 60 * 1000);
    if (!rl.allowed) {
      return jsonError(c, 429, 'RATE_LIMITED', 'Too many registrations from this network. Try again later.');
    }

    // Skip Turnstile verification on localhost during development
    const isLocalDev = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(c.get('origin'));

    const okBot = isLocalDev
      ? true
      : await verifyTurnstile(c.env.TURNSTILE_SECRET, input.turnstileToken, ip);

    if (!okBot) {
      return jsonError(c, 400, 'BOT_CHECK_FAILED', 'Please complete the verification check.');
    }
  }

  // Validate contacts, phones, and under-18 guardian consent
  let contactPhone: string | null = null;
  if (input.phone && input.phone.trim()) {
    contactPhone = normalizeNigerianPhone(input.phone);
    if (!contactPhone) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter a valid Nigerian phone number.', {
        phone: 'Enter a valid phone number.',
      });
    }
  }
  const contactEmail = input.email ? input.email.trim().toLowerCase() : null;

  if (input.mode === 'guest' && !contactPhone && !contactEmail) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide at least a phone number or an email address.', {
      phone: 'Phone or email is required.',
    });
  }

  // Require complete member profile for member self-registration
  if (input.mode === 'self' && user) {
    const prof = await db.select().from(profiles).where(eq(profiles.userId, user.id)).get();
    if (!prof || !prof.adultConfirmed || !prof.districtId) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Complete your profile before registering.');
    }
    if (!contactPhone && prof.phone) contactPhone = prof.phone;
  }

  const now = Date.now();
  const eventYear = new Date(occStart).getUTCFullYear();
  const normalizedAttendees: Array<{
    id: string;
    number: string;
    name: string;
    normalisedName: string;
    gender: string;
    ageGroup: string;
    under18: boolean;
    phone: string | null;
    guardianName: string | null;
    guardianPhone: string | null;
    guardianConsentedAt: number | null;
  }> = [];

  for (let i = 0; i < input.attendees.length; i++) {
    const a = input.attendees[i]!;
    const isAutoUnder18 = a.ageGroup === 'adventurer' || a.ageGroup === 'pathfinder';
    const isAutoAdult = a.ageGroup === 'young_adult';
    const under18 = isAutoUnder18 ? true : isAutoAdult ? false : a.under18;

    if (input.mode === 'self' && under18) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Member accounts are for ages 18 and over.');
    }

    let attPhone: string | null = null;
    if (a.phone && a.phone.trim()) {
      attPhone = normalizeNigerianPhone(a.phone);
      if (!attPhone) {
        return jsonError(c, 400, 'VALIDATION_ERROR', `Invalid phone number for ${a.name}.`);
      }
    }

    let gName: string | null = null;
    let gPhone: string | null = null;
    let gConsentedAt: number | null = null;

    if (under18) {
      if (!a.guardianName || a.guardianName.trim().length < 2) {
        return jsonError(c, 400, 'VALIDATION_ERROR', `Guardian name is required for ${a.name}.`);
      }
      gPhone = a.guardianPhone ? normalizeNigerianPhone(a.guardianPhone) : null;
      if (!gPhone) {
        return jsonError(c, 400, 'VALIDATION_ERROR', `Valid guardian phone is required for ${a.name}.`);
      }
      if (!a.guardianConsent) {
        return jsonError(c, 400, 'VALIDATION_ERROR', `Guardian consent is required for ${a.name}.`);
      }
      gName = a.guardianName.trim();
      gConsentedAt = now;
    }

    normalizedAttendees.push({
      id: randomId('att'),
      number: makeRegistrationNumber(eventYear),
      name: a.name.trim(),
      normalisedName: normalizeName(a.name),
      gender: a.gender,
      ageGroup: a.ageGroup,
      under18,
      phone: attPhone ?? (input.mode !== 'group' ? contactPhone : null),
      guardianName: gName,
      guardianPhone: gPhone,
      guardianConsentedAt: gConsentedAt,
    });
  }

  // Check window & live availability first for friendly error message
  const avail = await getAvailability(db, evPub, occKey, null, now);
  if (!avail.isOpen && avail.closedReason !== 'This event is full.') {
    return jsonError(c, 409, 'REGISTRATION_CLOSED', avail.closedReason || 'Registration is closed.');
  }
  if (avail.placesLeft !== null && avail.placesLeft < normalizedAttendees.length) {
    return jsonError(
      c,
      409,
      'EVENT_FULL',
      avail.placesLeft === 0
        ? 'This event is full. No registration was made.'
        : `Only ${avail.placesLeft} place${avail.placesLeft === 1 ? '' : 's'} left. No registration was made.`,
    );
  }

  // Duplicate check (normalised name + matching phone/email/guardian phone)
  for (const att of normalizedAttendees) {
    const dupRow = await db
      .select({ id: attendees.id })
      .from(attendees)
      .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
      .where(
        and(
          eq(submissions.eventId, evPub.id),
          eq(submissions.occurrenceKey, occKey),
          sql`${attendees.cancelledAt} IS NULL`,
          sql`${submissions.status} IN ('pending_payment', 'proof_submitted', 'confirmed')`,
          eq(attendees.normalisedName, att.normalisedName),
          sql`(
            (${contactEmail ?? ''} != '' AND ${submissions.email} = ${contactEmail ?? ''})
            OR (${contactPhone ?? ''} != '' AND (${submissions.phone} = ${contactPhone ?? ''} OR ${attendees.phone} = ${contactPhone ?? ''}))
            OR (${att.guardianPhone ?? ''} != '' AND ${attendees.guardianPhone} = ${att.guardianPhone ?? ''})
          )`,
        ),
      )
      .get();

    if (dupRow) {
      return jsonError(
        c,
        409,
        'DUPLICATE_REGISTRATION',
        `${att.name} is already registered for this event.`,
      );
    }
  }

  // Determine payment status and hold expiry
  const feeKobo = evPub.registration.feeKobo;
  const totalDueKobo = feeKobo * normalizedAttendees.length;
  const isPaid = feeKobo > 0;
  const status = isPaid ? 'pending_payment' : 'confirmed';
  const holdExpiresAt =
    isPaid && evPub.registration.holdHours
      ? Math.min(occStart, now + evPub.registration.holdHours * 60 * 60 * 1000)
      : null;

  const submissionId = randomId('sub');
  const isGroup = input.mode === 'group';
  const capacity = evPub.registration.capacity;
  const groupCount = normalizedAttendees.length;

  // Atomic D1 batch() enforcing capacity without interactive transactions;
  // retry with fresh codes if a random registration number or payment ref collides.
  const MAX_CODE_ATTEMPTS = 5;
  let paymentRef = '';
  let inserted = false;

  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      for (const att of normalizedAttendees) {
        att.number = makeRegistrationNumber(eventYear);
      }
    }
    paymentRef = isGroup ? makeGroupRef(eventYear) : normalizedAttendees[0]!.number;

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

    const insertSubmissionStmt = c.env.DB.prepare(
      `INSERT INTO submissions (
         id, event_id, occurrence_key, user_id, idempotency_key, payment_ref,
         is_group, email, phone, church_label, status, fee_kobo, total_due_kobo,
         hold_expires_at, consent_version, consented_at, group_consent_at, created_at, updated_at
       )
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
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
    ).bind(
      submissionId,
      evPub.id,
      occKey,
      user?.id ?? null,
      idempotencyKey,
      paymentRef,
      isGroup ? 1 : 0,
      contactEmail ?? user?.email ?? null,
      contactPhone,
      input.churchLabel ?? null,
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
      evPub.id,
      occKey,
      now,
      groupCount,
      capacity,
    );

    const insertAttendeesStmt = c.env.DB.prepare(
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
    ).bind(attendeesPayloadJson, submissionId);

    try {
      const [subResult] = await c.env.DB.batch([insertSubmissionStmt, insertAttendeesStmt]);
      if (!subResult?.meta?.changes || subResult.meta.changes === 0) {
        return jsonError(c, 409, 'EVENT_FULL', 'This event is full. No registration was made.');
      }
      inserted = true;
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const isCodeCollision =
        msg.includes('UNIQUE constraint failed') &&
        (msg.includes('payment_ref') || msg.includes('attendees.number'));
      if (isCodeCollision && attempt < MAX_CODE_ATTEMPTS - 1) {
        continue;
      }
      throw err;
    }
  }

  if (!inserted) {
    return jsonError(c, 500, 'INTERNAL_ERROR', 'Could not generate a unique registration number. Try again.');
  }

  const exp = tokenExpirySeconds(occEnd);
  const manageToken = await signToken({ p: 'manage', sid: submissionId, exp }, c.env.TOKEN_SECRET);
  const proofToken = await signToken({ p: 'proof', sid: submissionId, exp }, c.env.TOKEN_SECRET);
  const tickets = await Promise.all(
    normalizedAttendees.map(async (a) => ({
      attendeeId: a.id,
      number: a.number,
      name: a.name,
      viewToken: await signToken({ p: 'view', sid: submissionId, aid: a.id, exp }, c.env.TOKEN_SECRET),
    })),
  );

  // In-app alert for signed-in member
  if (user) {
    await createNotification(db, {
      audienceType: 'person',
      audienceId: user.id,
      type: 'registration_received',
      title: isPaid ? 'Registration saved — payment needed' : 'Registration confirmed',
      body: `${occTitle} · Ref ${paymentRef}${isPaid ? ` · ${formatNaira(totalDueKobo)}` : ''}`,
      link: '/tickets',
    });
  }

  // Queue confirmation email if address is available
  const recipientEmail = contactEmail ?? user?.email ?? null;
  if (recipientEmail) {
    const unitRow = await db.select().from(units).where(eq(units.id, evPub.unitId)).get();
    const manageUrl = `${c.get('origin')}/m/${manageToken}`;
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
      footerNote: unitRow ? `Organised by ${unitRow.name}. Keep this link private.` : 'Keep this link private.',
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
    c.executionCtx.waitUntil(wakeSender(c.env.SENDER));
  }

  return c.json(
    {
      replayed: false,
      submissionId,
      paymentRef,
      status,
      totalDueKobo,
      holdExpiresAt,
      manageToken,
      proofToken,
      tickets,
      bank:
        isPaid && evRow.bankName && evRow.bankAccountName && evRow.bankAccountNumber
          ? {
              bankName: evRow.bankName,
              accountName: evRow.bankAccountName,
              accountNumber: evRow.bankAccountNumber,
            }
          : null,
    },
    201,
  );
});
