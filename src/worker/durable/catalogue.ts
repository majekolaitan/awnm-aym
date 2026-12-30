import { DurableObject } from 'cloudflare:workers';
import { and, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { CATALOGUE_GZIP_LIMIT_BYTES } from '../../shared/constants';
import type { CatalogueSnapshot, UnitLevel } from '../../shared/types';
import { getDb } from '../db';
import { categories, events, units } from '../db/schema';
import type { Env } from '../env';
import { loadEventsWithFamiliesAndExceptions, mapPublicEvent } from '../services/events';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

async function gzipByteLength(text: string): Promise<number> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = await new Response(stream).arrayBuffer();
  return buf.byteLength;
}

async function sha256Short(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const bytes = new Uint8Array(digest).slice(0, 12);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export class CatalogueDO extends DurableObject<Env> {
  private cachedJson: string | null = null;
  private cachedEtag: string | null = null;
  private cachedGzipBytes = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private async ensureLoaded(): Promise<void> {
    if (this.cachedJson !== null && this.cachedEtag !== null) return;
    const stored = await this.ctx.storage.get<{
      json: string;
      etag: string;
      gzipBytes: number;
    }>('snapshot');
    if (stored) {
      this.cachedJson = stored.json;
      this.cachedEtag = stored.etag;
      this.cachedGzipBytes = stored.gzipBytes;
      return;
    }
    await this.rebuild();
  }

  private async buildSnapshot(pastWindowDays: 90 | 30): Promise<CatalogueSnapshot> {
    const db = getDb(this.env.DB);
    const now = Date.now();
    const pastCutoff = now - pastWindowDays * MS_PER_DAY;

    const unitRows = await db.select().from(units);
    const catRows = await db.select().from(categories);
    const eventRows = await db
      .select()
      .from(events)
      .where(
        and(
          inArray(events.status, ['published', 'cancelled']),
          or(
            gte(events.endAt, pastCutoff),
            sql`${events.recurrenceJson} IS NOT NULL`,
            isNull(events.seriesEndDate),
          ),
        ),
      );

    // Filter out ended recurring segments older than pastWindowDays
    const cutoffDateStr = new Date(pastCutoff).toISOString().slice(0, 10);
    const activeEventRows = eventRows.filter((ev) => {
      if (!ev.recurrenceJson) return ev.endAt >= pastCutoff;
      if (ev.seriesEndDate && ev.seriesEndDate < cutoffDateStr) return false;
      return true;
    });

    const related = await loadEventsWithFamiliesAndExceptions(db, activeEventRows);
    const publicEvents = activeEventRows
      .map((ev) => {
        const rel = related.get(ev.id);
        return rel ? mapPublicEvent(ev, rel.fam, rel.excs) : null;
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    return {
      version: String(now),
      generatedAt: now,
      pastWindowDays,
      units: unitRows.map((u) => ({
        id: u.id,
        level: u.level as UnitLevel,
        name: u.name,
        parentId: u.parentId,
        active: u.active,
      })),
      categories: catRows.map((c) => ({
        id: c.id,
        name: c.name,
        colour: c.colour,
        active: c.active,
        sortOrder: c.sortOrder,
      })),
      events: publicEvents,
    };
  }

  private async rebuild(): Promise<{ etag: string; gzipBytes: number; pastWindowDays: 90 | 30 }> {
    let pastWindowDays: 90 | 30 = 90;
    let snap = await this.buildSnapshot(90);
    let json = JSON.stringify(snap);
    let gzipBytes = await gzipByteLength(json);

    if (gzipBytes > CATALOGUE_GZIP_LIMIT_BYTES) {
      pastWindowDays = 30;
      snap = await this.buildSnapshot(30);
      json = JSON.stringify(snap);
      gzipBytes = await gzipByteLength(json);
    }

    const etag = `"${await sha256Short(json)}"`;
    snap.version = etag.replace(/"/g, '');
    json = JSON.stringify(snap);

    this.cachedJson = json;
    this.cachedEtag = etag;
    this.cachedGzipBytes = gzipBytes;

    await this.ctx.storage.put('snapshot', { json, etag, gzipBytes });
    return { etag, gzipBytes, pastWindowDays };
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/rebuild' && request.method === 'POST') {
      const info = await this.rebuild();
      return Response.json(info);
    }

    if (url.pathname === '/stats') {
      await this.ensureLoaded();
      return Response.json({
        etag: this.cachedEtag,
        gzipBytes: this.cachedGzipBytes,
        limitBytes: CATALOGUE_GZIP_LIMIT_BYTES,
      });
    }

    await this.ensureLoaded();
    const ifNoneMatch = request.headers.get('If-None-Match');
    if (ifNoneMatch && this.cachedEtag && ifNoneMatch === this.cachedEtag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: this.cachedEtag,
          'Cache-Control': 'public, max-age=60',
        },
      });
    }

    return new Response(this.cachedJson ?? '{}', {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ETag: this.cachedEtag ?? '""',
        'Cache-Control': 'public, max-age=60',
        'X-Catalogue-Gzip-Bytes': String(this.cachedGzipBytes),
      },
    });
  }
}
