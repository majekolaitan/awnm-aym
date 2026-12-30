import { extractEventCodeFromParam, formatDateRange } from '../../shared/format';
import { expand } from '../../shared/recurrence';
import type { CatalogueSnapshot } from '../../shared/types';
import type { Env } from '../env';

export async function serveEventPageWithOg(
  request: Request,
  env: Env,
  slugCodeParam: string,
): Promise<Response> {
  const reqUrl = new URL(request.url);
  const assetRes = await env.ASSETS.fetch(new Request(new URL('/', request.url)));
  const code = extractEventCodeFromParam(slugCodeParam);
  const requestedDate = reqUrl.searchParams.get('d') || '';

  let title = env.APP_NAME || 'AY Events & Programmes';
  let description = 'Adventist Youth Ministries, Abuja West Nigeria Mission.';
  let imageUrl = new URL('/icons/og-default.svg', request.url).toString();

  try {
    const catId = env.CATALOGUE.idFromName('singleton');
    const stub = env.CATALOGUE.get(catId);
    const catRes = await stub.fetch('https://internal/catalogue');
    if (catRes.ok) {
      const cat = (await catRes.json()) as CatalogueSnapshot;
      const segments = cat.events.filter(
        (e) => e.code === code && (e.status === 'published' || e.status === 'cancelled'),
      );
      if (segments.length > 0) {
        let ev = segments[segments.length - 1]!;
        let occTitle = ev.title;
        let occStart = ev.startAt;
        let occEnd = ev.endAt;
        let occAllDay = ev.allDay;
        let occVenue = ev.venue;
        let occTown = ev.town;
        let occOnline = ev.onlineOnly;
        let occCancelled = ev.status === 'cancelled';

        if (/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
          const approx = Date.parse(`${requestedDate}T00:00:00Z`);
          if (!Number.isNaN(approx)) {
            for (const seg of segments) {
              const list = expand(seg, seg.exceptions, approx - 2 * 86400000, approx + 3 * 86400000);
              const match = list.find(
                (o) => o.date === requestedDate || o.originalDate === requestedDate,
              );
              if (match) {
                ev = seg;
                occTitle = match.title;
                occStart = match.startAt;
                occEnd = match.endAt;
                occAllDay = match.allDay;
                occVenue = match.venue;
                occTown = match.town;
                occOnline = match.onlineOnly;
                occCancelled = match.cancelled;
                break;
              }
            }
          }
        }

        const when = formatDateRange(occStart, occEnd, occAllDay);
        const where = occOnline ? 'Online' : [occVenue, occTown].filter(Boolean).join(', ');
        title = occCancelled ? `[Cancelled] ${occTitle}` : occTitle;
        description = `${when}${where ? ` · ${where}` : ''}`;
        if (ev.flyerKey) {
          imageUrl = new URL(`/api/files/${encodeURIComponent(ev.flyerKey)}`, request.url).toString();
        }
      }
    }
  } catch {
    // Fall back to default app OG tags
  }

  // Note: HTMLRewriter.setAttribute() escapes HTML entities automatically — do not pre-escape.
  const rewriter = new HTMLRewriter()
    .on('title', {
      element(el) {
        el.setInnerContent(title);
      },
    })
    .on('meta[property="og:title"]', {
      element(el) {
        el.setAttribute('content', title);
      },
    })
    .on('meta[property="og:description"]', {
      element(el) {
        el.setAttribute('content', description);
      },
    })
    .on('meta[property="og:image"]', {
      element(el) {
        el.setAttribute('content', imageUrl);
      },
    });

  return rewriter.transform(assetRes);
}
