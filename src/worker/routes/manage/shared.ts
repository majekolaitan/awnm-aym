import { eq, sql } from 'drizzle-orm';
import type * as v from 'valibot';
import type { eventWriteSchema } from '../../../shared/schemas';
import type { Unit, UnitLevel } from '../../../shared/types';
import type { AppEnv } from '../../auth/middleware';
import { assignments, events, units } from '../../db/schema';

export type AppDb = AppEnv['Variables']['db'];
export type EventWriteInput = v.InferOutput<typeof eventWriteSchema>;

export function toUnit(row: typeof units.$inferSelect): Unit {
  return {
    id: row.id,
    level: row.level as UnitLevel,
    name: row.name,
    parentId: row.parentId,
    active: row.active,
  };
}

export async function getAllUnits(db: AppDb): Promise<Unit[]> {
  const rows = await db.select().from(units);
  return rows.map(toUnit);
}

export async function hasActiveLeader(db: AppDb, unitId: string): Promise<boolean> {
  const row = await db
    .select({ count: sql<number>`count(*)` })
    .from(assignments)
    .where(eq(assignments.unitId, unitId))
    .get();
  return Number(row?.count ?? 0) > 0;
}

export async function loadEventWithUnit(
  db: AppDb,
  eventId: string,
): Promise<{ ev: typeof events.$inferSelect; unit: Unit } | null> {
  const ev = await db.select().from(events).where(eq(events.id, eventId)).get();
  if (!ev) return null;
  const unitRow = await db.select().from(units).where(eq(units.id, ev.unitId)).get();
  if (!unitRow) return null;
  return { ev, unit: toUnit(unitRow) };
}

export function extractValidationFields(
  issues: readonly v.BaseIssue<unknown>[],
): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues) {
    const path = issue.path?.map((p) => String(p.key)).join('.') || 'form';
    if (!fields[path]) fields[path] = issue.message;
  }
  return fields;
}

export function validateRegistrationWindow(input: EventWriteInput): string | null {
  if (
    !input.recurrence &&
    input.registration.closesAt !== null &&
    input.registration.closesAt > input.endAt
  ) {
    return 'Registration must close no later than the event end time.';
  }
  if (
    !input.recurrence &&
    input.registration.opensAt !== null &&
    input.registration.closesAt !== null &&
    input.registration.opensAt >= input.registration.closesAt
  ) {
    return 'Registration closing time must be after opening time.';
  }
  return null;
}

export function eventContentFields(
  input: EventWriteInput,
  contactPhone: string,
  feeKobo: number,
) {
  return {
    title: input.title,
    categoryId: input.categoryId,
    description: input.description,
    startAt: input.startAt,
    endAt: input.endAt,
    allDay: input.allDay,
    onlineOnly: input.onlineOnly,
    venue: input.onlineOnly ? '' : input.venue,
    street: input.onlineOnly ? '' : input.street,
    town: input.onlineOnly ? '' : input.town,
    state: input.state,
    onlineLink: input.onlineLink,
    contactName: input.contactName,
    contactPhone,
    flyerKey: input.flyerKey,
    recurrenceJson: input.recurrence ? JSON.stringify(input.recurrence) : null,
    remindersJson: JSON.stringify(input.reminders),
    regEnabled: input.registration.enabled,
    regEligibility: input.registration.eligibility,
    regCapacity: input.registration.capacity,
    regOpensAt: input.registration.opensAt,
    regClosesAt: input.registration.closesAt,
    regSeriesOpensDays: input.registration.seriesOpensDaysBefore,
    regFeeKobo: feeKobo,
    regGroupEnabled: input.registration.groupEnabled,
    regGroupMaxSize: input.registration.groupMaxSize,
    bankName: input.bank?.bankName ?? null,
    bankAccountName: input.bank?.accountName ?? null,
    bankAccountNumber: input.bank?.accountNumber ?? null,
  };
}