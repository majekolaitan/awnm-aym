import type { eventFamilies } from '../../../db/schema';

export type FamilyRow = typeof eventFamilies.$inferSelect;

export function clip(value: string, max: number): string {
  return value.slice(0, max);
}