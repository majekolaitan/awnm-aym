import { and, eq, inArray, sql } from 'drizzle-orm';
import type * as v from 'valibot';
import { normalizeName, normalizeNigerianPhone } from '../../../shared/format';
import { findOccurrenceByKey } from '../../../shared/recurrence';
import type { registrationSubmitSchema } from '../../../shared/schemas';
import type { AppEnv } from '../../auth/middleware';
import { attendees, events, eventFamilies, submissions } from '../../db/schema';
import { base64UrlEncode, makeRegistrationNumber, randomId } from '../../services/crypto';
import { loadEventsWithFamiliesAndExceptions, mapPublicEvent } from '../../services/events';
import { signToken, tokenExpirySeconds } from '../../services/tokens';

export type AppDb = AppEnv['Variables']['db'];
export type RegistrationInput = v.InferOutput<typeof registrationSubmitSchema>;
type EventRow = typeof events.$inferSelect;

export interface NormalizedAttendee {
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
}

export async function resolveTargetSegment(
  db: AppDb,
  code: string,
  occurrenceKey: string,
): Promise<
  | {
      ok: true;
      evRow: EventRow;
      evPub: ReturnType<typeof mapPublicEvent>;
      occKey: string;
      occStart: number;
      occEnd: number;
      occTitle: string;
    }
  | { ok: false; message: string }
> {
  const fam = await db.select().from(eventFamilies).where(eq(eventFamilies.code, code)).get();
  if (!fam) return { ok: false, message: 'Event not found.' };

  const segRows = await db
    .select()
    .from(events)
    .where(and(eq(events.familyId, fam.id), eq(events.status, 'published')));
  if (segRows.length === 0) {
    return { ok: false, message: 'This event is not open for registration.' };
  }

  const rel = await loadEventsWithFamiliesAndExceptions(db, segRows);
  const segList = segRows
    .map((row) => {
      const r = rel.get(row.id);
      return r ? { row, pub: mapPublicEvent(row, r.fam, r.excs) } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  for (const s of segList) {
    const hit = findOccurrenceByKey(s.pub, occurrenceKey);
    if (hit) {
      return {
        ok: true,
        evRow: s.row,
        evPub: s.pub,
        occKey: hit.occurrenceKey,
        occStart: hit.startAt,
        occEnd: hit.endAt,
        occTitle: hit.title,
      };
    }
  }

  return { ok: false, message: 'Event date not found.' };
}

export async function computeRegistrationRequestHash(params: {
  code: string;
  occurrenceKey: string;
  mode: RegistrationInput['mode'];
  userId: string | null;
  email: string | null;
  phone: string | null;
  churchLabel: string | null;
  privacyConsent: boolean;
  groupConsent: boolean;
  attendees: ReadonlyArray<RegistrationInput['attendees'][number]>;
}): Promise<string> {
  const canonical = JSON.stringify({
    code: params.code.toUpperCase(),
    occurrenceKey: params.occurrenceKey,
    mode: params.mode,
    userId: params.userId,
    email: params.email,
    phone: params.phone,
    churchLabel: params.churchLabel,
    privacyConsent: params.privacyConsent,
    groupConsent: params.groupConsent,
    attendees: params.attendees.map((a) => ({
      name: normalizeName(a.name),
      gender: a.gender,
      ageGroup: a.ageGroup,
      under18: a.under18,
      phone: a.phone?.trim() ? (normalizeNigerianPhone(a.phone) ?? a.phone.trim()) : null,
      guardianName: a.guardianName?.trim() || null,
      guardianPhone: a.guardianPhone?.trim()
        ? (normalizeNigerianPhone(a.guardianPhone) ?? a.guardianPhone.trim())
        : null,
      guardianConsent: Boolean(a.guardianConsent),
    })),
  });

  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return base64UrlEncode(new Uint8Array(digest));
}

export function normalizeAttendees(
  input: RegistrationInput,
  eventYear: number,
  contactPhone: string | null,
  now: number,
): { ok: true; attendees: NormalizedAttendee[] } | { ok: false; message: string } {
  const result: NormalizedAttendee[] = [];
  const seenNames = new Set<string>();

  for (let i = 0; i < input.attendees.length; i++) {
    const a = input.attendees[i]!;
    const isAutoUnder18 = a.ageGroup === 'adventurer' || a.ageGroup === 'pathfinder';
    const isAutoAdult = a.ageGroup === 'young_adult';
    const under18 = isAutoUnder18 ? true : isAutoAdult ? false : a.under18;

    if (input.mode === 'self' && under18) {
      return { ok: false, message: 'Member accounts are for ages 18 and over.' };
    }

    let attPhone: string | null = null;
    if (a.phone && a.phone.trim()) {
      attPhone = normalizeNigerianPhone(a.phone);
      if (!attPhone) {
        return { ok: false, message: `Invalid phone number for ${a.name}.` };
      }
    }

    let gName: string | null = null;
    let gPhone: string | null = null;
    let gConsentedAt: number | null = null;

    if (under18) {
      if (!a.guardianName || a.guardianName.trim().length < 2) {
        return { ok: false, message: `Guardian name is required for ${a.name}.` };
      }
      gPhone = a.guardianPhone ? normalizeNigerianPhone(a.guardianPhone) : null;
      if (!gPhone) {
        return { ok: false, message: `Valid guardian phone is required for ${a.name}.` };
      }
      if (!a.guardianConsent) {
        return { ok: false, message: `Guardian consent is required for ${a.name}.` };
      }
      gName = a.guardianName.trim();
      gConsentedAt = now;
    }

    const normName = normalizeName(a.name);
    if (seenNames.has(normName)) {
      return { ok: false, message: `${a.name.trim()} is listed more than once in this group.` };
    }
    seenNames.add(normName);

    result.push({
      id: randomId('att'),
      number: makeRegistrationNumber(eventYear),
      name: a.name.trim(),
      normalisedName: normName,
      gender: a.gender,
      ageGroup: a.ageGroup,
      under18,
      phone: attPhone ?? (input.mode !== 'group' ? contactPhone : null),
      guardianName: gName,
      guardianPhone: gPhone,
      guardianConsentedAt: gConsentedAt,
    });
  }

  return { ok: true, attendees: result };
}

export async function findDuplicateRegistrations(
  db: AppDb,
  eventId: string,
  occKey: string,
  contactEmail: string | null,
  contactPhone: string | null,
  attendeesList: ReadonlyArray<NormalizedAttendee>,
  nowMs: number = Date.now(),
): Promise<string | null> {
  if (attendeesList.length === 0) return null;

  const uniqueNames = Array.from(new Set(attendeesList.map((a) => a.normalisedName)));
  const existingRows = await db
    .select({
      normalisedName: attendees.normalisedName,
      subEmail: submissions.email,
      subPhone: submissions.phone,
      attPhone: attendees.phone,
      guardianPhone: attendees.guardianPhone,
    })
    .from(attendees)
    .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
    .where(
      and(
        eq(submissions.eventId, eventId),
        eq(submissions.occurrenceKey, occKey),
        sql`${attendees.cancelledAt} IS NULL`,
        sql`(${submissions.status} IN ('confirmed', 'proof_submitted') OR (${submissions.status} = 'pending_payment' AND (${submissions.holdExpiresAt} IS NULL OR ${submissions.holdExpiresAt} > ${nowMs})))`,
        inArray(attendees.normalisedName, uniqueNames),
      ),
    );

  if (existingRows.length === 0) return null;

  const rowsByName = new Map<string, typeof existingRows>();
  for (const row of existingRows) {
    const list = rowsByName.get(row.normalisedName) ?? [];
    list.push(row);
    rowsByName.set(row.normalisedName, list);
  }

  for (const att of attendeesList) {
    const candidates = rowsByName.get(att.normalisedName);
    if (!candidates) continue;

    const isDup = candidates.some(
      (c) =>
        (Boolean(contactEmail) && c.subEmail === contactEmail) ||
        (Boolean(contactPhone) && (c.subPhone === contactPhone || c.attPhone === contactPhone)) ||
        (Boolean(att.phone) && c.attPhone === att.phone) ||
        (Boolean(att.guardianPhone) && c.guardianPhone === att.guardianPhone),
    );
    if (isDup) return att.name;
  }

  return null;
}

export async function buildRegistrationResponse(params: {
  replayed: boolean;
  submissionId: string;
  paymentRef: string;
  status: string;
  feeKobo: number;
  totalDueKobo: number;
  holdExpiresAt: number | null;
  occEnd: number;
  evRow: EventRow | null;
  attendeesList: ReadonlyArray<{ id: string; number: string; name: string }>;
  tokenSecret: string;
}) {
  const {
    replayed,
    submissionId,
    paymentRef,
    status,
    feeKobo,
    totalDueKobo,
    holdExpiresAt,
    occEnd,
    evRow,
    attendeesList,
    tokenSecret,
  } = params;

  const exp = tokenExpirySeconds(occEnd);
  const manageToken = await signToken({ p: 'manage', sid: submissionId, exp }, tokenSecret);
  const proofToken = await signToken({ p: 'proof', sid: submissionId, exp }, tokenSecret);
  const tickets = await Promise.all(
    attendeesList.map(async (a) => ({
      attendeeId: a.id,
      number: a.number,
      name: a.name,
      viewToken: await signToken({ p: 'view', sid: submissionId, aid: a.id, exp }, tokenSecret),
    })),
  );
  const bank =
    feeKobo > 0 && evRow?.bankName && evRow.bankAccountName && evRow.bankAccountNumber
      ? {
          bankName: evRow.bankName,
          accountName: evRow.bankAccountName,
          accountNumber: evRow.bankAccountNumber,
        }
      : null;

  return {
    replayed,
    submissionId,
    paymentRef,
    status,
    totalDueKobo,
    holdExpiresAt,
    manageToken,
    proofToken,
    tickets,
    bank,
  };
}