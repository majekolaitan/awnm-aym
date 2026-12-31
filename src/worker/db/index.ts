import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

export function getDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type AppDb = ReturnType<typeof getDb>;

/**
 * Cloudflare D1 allows at most 100 bound parameters per query.
 * Use 80 so IN-list queries with additional filter parameters stay safely below 100.
 */
export const D1_IN_CHUNK_SIZE = 80;

export function chunkArray<T>(
  items: ReadonlyArray<T>,
  size: number = D1_IN_CHUNK_SIZE,
): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}