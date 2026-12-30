import { extractEventCodeFromParam, formatDateRange } from '../../shared/format';
import type { CatalogueSnapshot } from '../../shared/types';
import type { Env } from '../env';

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function serveEventPageWithOg(
  request: Request,
  env: Env,
  slugCodeParam: string,
): Promise<Response> {
  const assetRes = await env.ASSETS.fetch(new Request(new URL('/', request.url)));
  const code = extractEventCodeFromParam(slugCodeParam);

  let title = env.APP_NAME || 'AY Events & Programmes';
  let description = 'Adventist Youth Ministries, Abuja West Nigeria Mission.';
  let imageUrl = new URL('/icons/og-default.svg', request.url).toString();

  try {
    const catId = env.CATALOGUE.idFromName('singleton');
    const stub = env.CATALOGUE.get(catId);
    const catRes = await stub.fetch('https://internal/catalogue');
    if (catRes.ok) {
      const cat = (await catRes.json()) as CatalogueSnapshot;
      const ev = cat.events.find((e) => e.code === code && (e.status === 'published' || e.status === 'cancelled'));
      if (ev) {
        const when = formatDateRange(ev.startAt, ev.endAt, ev.allDay);
        const where = ev.onlineOnly ? 'Online' : [ev.venue, ev.town].filter(Boolean).join(', ');
        title = ev.status === 'cancelled' ? `[Cancelled] ${ev.title}` : ev.title;
        description = `${when}${where ? ` · ${where}` : ''}`;
        if (ev.flyerKey) {
          imageUrl = new URL(`/api/files/${encodeURIComponent(ev.flyerKey)}`, request.url).toString();
        }
      }
    }
  } catch {
    // Fall back to default app OG tags
  }

  const rewriter = new HTMLRewriter()
    .on('title', {
      element(el) {
        el.setInnerContent(title);
      },
    })
    .on('meta[property="og:title"]', {
      element(el) {
        el.setAttribute('content', escapeAttr(title));
      },
    })
    .on('meta[property="og:description"]', {
      element(el) {
        el.setAttribute('content', escapeAttr(description));
      },
    })
    .on('meta[property="og:image"]', {
      element(el) {
        el.setAttribute('content', escapeAttr(imageUrl));
      },
    });

  return rewriter.transform(assetRes);
}
