import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import * as v from 'valibot';
import { extractEventCodeFromParam, normalizeNigerianPhone } from '../../shared/format';
import { isAnyLeader } from '../../shared/permissions';
import { registrationSubmitSchema } from '../../shared/schemas';
import { checkRateLimit, jsonError, type AppEnv } from '../auth/middleware';
import { attendees, profiles, submissions } from '../db/schema';
import { timingSafeEqual } from '../services/crypto';
import { computeHoldExpiry, getAvailability } from '../services/events';
import { wakeSender } from '../services/notify';
import { verifyTurnstile } from '../services/turnstile';
import {
  buildRegistrationResponse,
  computeRegistrationRequestHash,
  findDuplicateRegistrations,
  normalizeAttendees,
  resolveTargetSegment,
} from './registration/helpers';
import {
  insertSubmissionWithCapacity,
  sendRegistrationNotifications,
} from './registration/persist';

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

  // Resolve event family and target segment
  const resolved = await resolveTargetSegment(db, code, input.occurrenceKey);
  if (!resolved.ok) {
    return jsonError(c, 404, 'NOT_FOUND', resolved.message);
  }
  const { evRow, evPub, occKey, occStart, occEnd, occTitle } = resolved;

  // Eligibility and mode checks (D7, D8)
  if (evPub.registration.eligibility === 'members' && !user) {
    return jsonError(c, 401, 'UNAUTHORIZED', 'Sign in as a member to register for this event.');
  }
  if (
    evPub.registration.eligibility === 'leaders' &&
    (!user || !isAnyLeader(user.assignments, user.isSuperAdmin))
  ) {
    return jsonError(c, 403, 'FORBIDDEN', 'Only active leaders may register for this event.');
  }
  if (input.mode === 'self' && !user) {
    return jsonError(
      c,
      401,
      'UNAUTHORIZED',
      'Sign in to register as yourself, or register as a guest.',
    );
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
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      'Register one person at a time, or choose group registration.',
    );
  }

  // Normalize submitted contact fields before hashing and replay verification
  let requestPhone: string | null = null;
  if (input.phone && input.phone.trim()) {
    requestPhone = normalizeNigerianPhone(input.phone);
    if (!requestPhone) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter a valid Nigerian phone number.', {
        phone: 'Enter a valid phone number.',
      });
    }
  }
  const submissionEmail = user
    ? user.email
    : input.email
      ? input.email.trim().toLowerCase()
      : null;

  if (input.mode === 'guest' && !requestPhone && !submissionEmail) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide at least a phone number or an email address.', {
      phone: 'Phone or email is required.',
    });
  }

  const requestHash = await computeRegistrationRequestHash({
    code,
    occurrenceKey: occKey,
    mode: input.mode,
    userId: user?.id ?? null,
    email: submissionEmail,
    phone: requestPhone,
    churchLabel: input.churchLabel?.trim() || null,
    privacyConsent: input.privacyConsent,
    groupConsent: Boolean(input.groupConsent),
    attendees: input.attendees,
  });

  const replayOrConflict = async (
    existingSub: typeof submissions.$inferSelect,
  ): Promise<Response> => {
    const sameEvent = existingSub.eventId === evRow.id && existingSub.occurrenceKey === occKey;
    const sameCaller = existingSub.userId === (user?.id ?? null);
    const sameRequest =
      existingSub.requestHash !== null && timingSafeEqual(existingSub.requestHash, requestHash);
    if (!sameEvent || !sameCaller || !sameRequest) {
      return jsonError(
        c,
        409,
        'CONFLICT',
        'This idempotency key was already used for a different registration request.',
      );
    }

    const existingAttendees = await db
      .select()
      .from(attendees)
      .where(eq(attendees.submissionId, existingSub.id));
    return c.json(
      await buildRegistrationResponse({
        replayed: true,
        submissionId: existingSub.id,
        paymentRef: existingSub.paymentRef,
        status: existingSub.status,
        feeKobo: existingSub.feeKobo,
        totalDueKobo: existingSub.totalDueKobo,
        holdExpiresAt: existingSub.holdExpiresAt,
        occEnd,
        evRow,
        attendeesList: existingAttendees,
        tokenSecret: c.env.TOKEN_SECRET,
      }),
    );
  };

  // Idempotency replay check before rate limits, Turnstile, or capacity checks.
  // Bound to event, occurrence, caller identity, and canonical request hash.
  const existingSub = await db
    .select()
    .from(submissions)
    .where(eq(submissions.idempotencyKey, idempotencyKey))
    .get();
  if (existingSub) {
    return replayOrConflict(existingSub);
  }

  // Rate limit signed-in users; Turnstile + IP rate limit for guests
  if (user) {
    const rlUser = await checkRateLimit(db, `user_reg:${user.id}`, 10, 60 * 60 * 1000);
    if (!rlUser.allowed) {
      return jsonError(
        c,
        429,
        'RATE_LIMITED',
        'Too many registrations in the last hour. Try again later.',
      );
    }
  } else {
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

  const recipientEmail = user
    ? user.emailVerified
      ? user.email
      : null
    : submissionEmail;

  let contactPhone = requestPhone;
  if (user) {
    const prof = await db.select().from(profiles).where(eq(profiles.userId, user.id)).get();
    if (!prof || !prof.adultConfirmed || !prof.districtId || !prof.consentVersion) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Complete your profile before registering.');
    }
    if (input.mode === 'self' && !contactPhone && prof.phone) {
      contactPhone = prof.phone;
    }
  }

  const now = Date.now();
  const eventYear = new Date(occStart).getUTCFullYear();

  const attResult = normalizeAttendees(input, eventYear, contactPhone, now);
  if (!attResult.ok) {
    return jsonError(c, 400, 'VALIDATION_ERROR', attResult.message);
  }
  const normalizedAttendees = attResult.attendees;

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

  // Duplicate check (single query: normalised name + matching phone/email/guardian phone)
  const dupName = await findDuplicateRegistrations(
    db,
    evPub.id,
    occKey,
    submissionEmail,
    contactPhone,
    normalizedAttendees,
    now,
  );
  if (dupName) {
    return jsonError(
      c,
      409,
      'DUPLICATE_REGISTRATION',
      `${dupName} is already registered for this event.`,
    );
  }

  // Determine payment status and hold expiry
  const feeKobo = evPub.registration.feeKobo;
  const totalDueKobo = feeKobo * normalizedAttendees.length;
  const isPaid = feeKobo > 0;
  const status = isPaid ? 'pending_payment' : 'confirmed';
  const holdExpiresAt = isPaid
    ? computeHoldExpiry({
        now,
        holdHours: evPub.registration.holdHours,
        occStart,
        occEnd,
        closesAt: evPub.recurrence ? occStart : evPub.registration.closesAt,
      })
    : null;
  if (isPaid && evPub.registration.holdHours && holdExpiresAt === null) {
    return jsonError(c, 409, 'REGISTRATION_CLOSED', 'Registration has closed.');
  }

  const insertResult = await insertSubmissionWithCapacity(c.env.DB, {
    eventId: evPub.id,
    occKey,
    userId: user?.id ?? null,
    idempotencyKey,
    requestHash,
    isGroup: input.mode === 'group',
    email: submissionEmail,
    phone: contactPhone,
    churchLabel: input.churchLabel?.trim() || null,
    status,
    feeKobo,
    totalDueKobo,
    holdExpiresAt,
    capacity: evPub.registration.capacity,
    eventYear,
    attendees: normalizedAttendees,
    now,
  });
  if (!insertResult.ok) {
    if (insertResult.reason === 'idempotency_conflict') {
      const winner = await db
        .select()
        .from(submissions)
        .where(eq(submissions.idempotencyKey, idempotencyKey))
        .get();
      if (winner) {
        return replayOrConflict(winner);
      }
      return jsonError(c, 409, 'CONFLICT', 'Registration request collided. Please retry.');
    }
    if (insertResult.reason === 'full') {
      return jsonError(c, 409, 'EVENT_FULL', 'This event is full. No registration was made.');
    }
    return jsonError(
      c,
      500,
      'INTERNAL_ERROR',
      'Could not generate a unique registration number. Try again.',
    );
  }

  const responsePayload = await buildRegistrationResponse({
    replayed: false,
    submissionId: insertResult.submissionId,
    paymentRef: insertResult.paymentRef,
    status,
    feeKobo,
    totalDueKobo,
    holdExpiresAt,
    occEnd,
    evRow,
    attendeesList: normalizedAttendees,
    tokenSecret: c.env.TOKEN_SECRET,
  });

  const emailQueued = await sendRegistrationNotifications(db, {
    userId: user?.id ?? null,
    recipientEmail,
    unitId: evPub.unitId,
    evRow,
    occTitle,
    occStart,
    submissionId: insertResult.submissionId,
    paymentRef: insertResult.paymentRef,
    isPaid,
    totalDueKobo,
    holdExpiresAt,
    manageToken: responsePayload.manageToken,
    origin: c.get('origin'),
    attendees: normalizedAttendees,
  });
  if (emailQueued) {
    c.executionCtx.waitUntil(wakeSender(c.env.SENDER));
  }

  return c.json(responsePayload, 201);
});
