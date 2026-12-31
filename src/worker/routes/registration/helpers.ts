import { and, eq, sql } from 'drizzle-orm';
import type * as v from 'valibot';
import { normalizeName, normalizeNigerianPhone } from '../../../shared/format';
import { expand } from '../../../shared/recurrence';
import type { registrationSubmitSchema } from '../../../shared/schemas';
import type { AppEnv } from '../../auth/middleware';
import { attendees, events, eventFamilies, submissions } from '../../db/schema';
import { makeRegistrationNumber, randomId } from '../../services/crypto';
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

  let target = segList[segList.length - 1];
  let occStart = target?.pub.startAt ?? Date.now();
  let occEnd = target?.pub.endAt ?? Date.now();
  let occTitle = target?.pub.title ?? '';

  for (const s of segList) {
    const key = s.pub.recurrence ? occurrenceKey : 'single';
    if (!s.pub.recurrence && occurrenceKey === 'single') {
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
    return { ok: false, message: 'Event date not found.' };
  }

  return {
    ok: true,
    evRow: target.row,
    evPub: target.pub,
    occKey: target.pub.recurrence ? occurrenceKey : 'single',
    occStart,
    occEnd,
    occTitle,
  };
}

export function normalizeAttendees(
  input: RegistrationInput,
  eventYear: number,
  contactPhone: string | null,
  now: number,
): { ok: true; attendees: NormalizedAttendee[] } | { ok: false; message: string } {
  const result: NormalizedAttendee[] = [];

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

    result.push({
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

  return { ok: true, attendees: result };
}

export async function findDuplicateRegistration(
  db: AppDb,
  eventId: string,
  occKey: string,
  contactEmail: string | null,
  contactPhone: string | null,
  att: NormalizedAttendee,
): Promise<string | null> {
  const dupRow = await db
    .select({ id: attendees.id })
    .from(attendees)
    .innerJoin(submissions, eq(attendees.submissionId, submissions.id))
    .where(
      and(
        eq(submissions.eventId, eventId),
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

  return dupRow ? att.name : null;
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