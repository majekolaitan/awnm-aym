import { and, eq, sql } from 'drizzle-orm';
import {
  EMAIL_DROP_AFTER_MS,
  EMAIL_LIMIT_CODES,
  EMAIL_LIMIT_OTHER,
  EMAIL_LIMIT_TRANSACTIONAL,
} from '../../shared/constants';
import type { AppDb } from '../db';
import { emailQueue, usageCounters } from '../db/schema';
import type { Env } from '../env';
import { randomId, utcDayKey } from './crypto';

export type EmailPriority = 'code' | 'transactional' | 'other';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderEmailHtml(opts: {
  title: string;
  bodyParagraphs: string[];
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  const paras = opts.bodyParagraphs
    .map((p) => `<p style="margin:0 0 14px;color:#131A2A;font-size:16px;line-height:1.5;">${escapeHtml(p)}</p>`)
    .join('');

  const cta =
    opts.ctaLabel && opts.ctaUrl
      ? `<p style="margin:20px 0;"><a href="${escapeHtml(opts.ctaUrl)}" style="display:inline-block;background:#14376B;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:16px;padding:12px 22px;border-radius:10px;">${escapeHtml(opts.ctaLabel)}</a></p>`
      : '';

  const footer = opts.footerNote
    ? `<p style="margin:24px 0 0;color:#4A5468;font-size:13px;line-height:1.4;">${escapeHtml(opts.footerNote)}</p>`
    : '';

  return `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#F4F6FA;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D5DBE7;border-radius:16px;padding:24px;">
    <div style="border-bottom:4px solid #F5B82E;padding-bottom:12px;margin-bottom:20px;">
      <strong style="color:#14376B;font-size:18px;">AY Events &amp; Programmes</strong>
    </div>
    <h1 style="margin:0 0 16px;font-size:20px;line-height:1.25;color:#131A2A;">${escapeHtml(opts.title)}</h1>
    ${paras}
    ${cta}
    ${footer}
    <p style="margin:24px 0 0;border-top:1px solid #D5DBE7;padding-top:12px;color:#4A5468;font-size:12px;">
      Adventist Youth Ministries, Abuja West Nigeria Mission
    </p>
  </div>
</body>
</html>`;
}

export async function getDailyEmailCounts(
  db: AppDb,
  day: string = utcDayKey(),
): Promise<{ total: number; codes: number }> {
  const rows = await db
    .select({ counter: usageCounters.counter, value: usageCounters.value })
    .from(usageCounters)
    .where(
      and(
        eq(usageCounters.day, day),
        sql`${usageCounters.counter} IN ('emails_total', 'emails_codes')`,
      ),
    );
  let total = 0;
  let codes = 0;
  for (const r of rows) {
    if (r.counter === 'emails_total') total = r.value;
    if (r.counter === 'emails_codes') codes = r.value;
  }
  return { total, codes };
}

async function incrementCounter(db: AppDb, day: string, counter: string): Promise<void> {
  const now = Date.now();
  await db
    .insert(usageCounters)
    .values({ day, counter, value: 1, updatedAt: now })
    .onConflictDoUpdate({
      target: [usageCounters.day, usageCounters.counter],
      set: {
        value: sql`${usageCounters.value} + 1`,
        updatedAt: now,
      },
    });
}

export async function canSendEmailNow(
  db: AppDb,
  priority: EmailPriority,
): Promise<boolean> {
  const { total } = await getDailyEmailCounts(db);
  if (priority === 'code') return total < EMAIL_LIMIT_CODES;
  if (priority === 'transactional') return total < EMAIL_LIMIT_TRANSACTIONAL;
  return total < EMAIL_LIMIT_OTHER;
}

export async function postBrevoEmail(
  env: Env,
  opts: {
    toEmail: string;
    subject: string;
    htmlBody: string;
    textBody: string;
  },
): Promise<{ ok: boolean; status: 'sent' | 'error'; error?: string }> {
  if (!env.BREVO_API_KEY) {
    return { ok: false, status: 'error', error: 'Email service key not configured' };
  }

  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: env.APP_NAME || 'AY Events & Programmes', email: env.MISSION_EMAIL },
        replyTo: { email: env.MISSION_EMAIL, name: 'AYM Abuja West Nigeria Mission' },
        to: [{ email: opts.toEmail }],
        subject: opts.subject,
        htmlContent: opts.htmlBody,
        textContent: opts.textBody,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, status: 'error', error: `Brevo ${res.status}: ${errText.slice(0, 200)}` };
    }

    return { ok: true, status: 'sent' };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      error: err instanceof Error ? err.message : 'Network error sending email',
    };
  }
}

export async function sendBrevoEmail(
  env: Env,
  db: AppDb,
  opts: {
    toEmail: string;
    subject: string;
    htmlBody: string;
    textBody: string;
    priority: EmailPriority;
  },
): Promise<{ ok: boolean; status: 'sent' | 'capped' | 'error'; error?: string }> {
  const allowed = await canSendEmailNow(db, opts.priority);
  if (!allowed) return { ok: false, status: 'capped', error: 'Daily email cap reached' };

  const res = await postBrevoEmail(env, opts);
  if (!res.ok) return res;

  const day = utcDayKey();
  await incrementCounter(db, day, 'emails_total');
  if (opts.priority === 'code') {
    await incrementCounter(db, day, 'emails_codes');
  }
  return { ok: true, status: 'sent' };
}

export async function enqueueEmail(
  db: AppDb,
  opts: {
    dedupeKey: string;
    priority: 'transactional' | 'other';
    toEmail: string;
    subject: string;
    htmlBody: string;
    textBody: string;
  },
): Promise<void> {
  const now = Date.now();
  await db
    .insert(emailQueue)
    .values({
      id: randomId('em'),
      dedupeKey: opts.dedupeKey,
      priority: opts.priority,
      toEmail: opts.toEmail.trim().toLowerCase(),
      subject: opts.subject,
      htmlBody: opts.htmlBody,
      textBody: opts.textBody,
      attempts: 0,
      expiresAt: now + EMAIL_DROP_AFTER_MS,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: emailQueue.dedupeKey });
}