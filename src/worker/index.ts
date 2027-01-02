import { Hono } from 'hono';
import * as v from 'valibot';
import { emailSchema } from '../shared/schemas';
import { createAuth } from './auth';
import {
  attachContext,
  checkRateLimit,
  jsonError,
  requireSameOrigin,
  type AppEnv,
} from './auth/middleware';
import { CatalogueDO } from './durable/catalogue';
import { SenderDO } from './durable/sender';
import type { Env } from './env';
import { adminRoutes } from './routes/admin';
import { manageRoutes } from './routes/manage';
import { meRoutes } from './routes/me';
import { publicRoutes } from './routes/public';
import { registrationRoutes } from './routes/registration';
import { ticketRoutes } from './routes/tickets';
import { wakeSender } from './services/notify';
import { serveEventPageWithOg } from './services/og';
import { verifyTurnstile } from './services/turnstile';

export { CatalogueDO, SenderDO };

const app = new Hono<AppEnv>();

// Security headers including strict CSP allowing only 'self' and Cloudflare Turnstile
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Frame-Options', 'DENY');
  c.header(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://challenges.cloudflare.com",
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self' https://challenges.cloudflare.com",
      "frame-src https://challenges.cloudflare.com",
      "base-uri 'self'",
      "form-action 'self' https://accounts.google.com",
    ].join('; '),
  );
});

app.use('/api/*', attachContext);
app.use('/api/*', requireSameOrigin);

// Rate-limited, Turnstile-checked email OTP endpoint wrapper before Better Auth
app.post('/api/auth/email-otp/send-verification-otp', async (c) => {
  const db = c.get('db');
  const ip = c.get('clientIp');

  let body: { email?: string; turnstileToken?: string; type?: string } = {};
  try {
    body = (await c.req.raw.clone().json()) as typeof body;
  } catch {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid request.');
  }
  const emailParsed = v.safeParse(emailSchema, body.email ?? '');
  if (!emailParsed.success) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      emailParsed.issues[0]?.message || 'Enter a valid email address.',
    );
  }
  const email = emailParsed.output;
  if (body.type !== 'sign-in') {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Unsupported code type.');
  }

  const isLocalDev = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(c.get('origin'));
  const okBot = isLocalDev
    ? true
    : await verifyTurnstile(c.env.TURNSTILE_SECRET, body.turnstileToken, ip);
  if (!okBot) {
    return jsonError(c, 400, 'BOT_CHECK_FAILED', 'Complete the verification check first.');
  }

  const rlCooldown = await checkRateLimit(db, `otp_cd:${email}`, 1, 60 * 1000);
  if (!rlCooldown.allowed) {
    return jsonError(c, 429, 'RATE_LIMITED', 'Wait 60 seconds before requesting another code.');
  }
  const rlEmail = await checkRateLimit(db, `otp_em:${email}`, 5, 60 * 60 * 1000);
  if (!rlEmail.allowed) {
    return jsonError(c, 429, 'RATE_LIMITED', 'Too many codes requested for this email. Try Google sign-in.');
  }
  const rlIp = await checkRateLimit(db, `otp_ip:${ip}`, 30, 60 * 60 * 1000);
  if (!rlIp.allowed) {
    return jsonError(c, 429, 'RATE_LIMITED', 'Too many code requests from this network.');
  }

  const auth = createAuth(c.env, c.get('origin'));
  return auth.handler(c.req.raw);
});

// Rate-limit sign-in verification attempts (5/min per email+IP)
app.post('/api/auth/sign-in/email-otp', async (c) => {
  const db = c.get('db');
  const ip = c.get('clientIp');
  let body: { email?: string } = {};
  try {
    body = (await c.req.raw.clone().json()) as typeof body;
  } catch {
    // ignore
  }
  const email = (body.email ?? '').trim().toLowerCase();
  const rl = await checkRateLimit(db, `signin:${email}:${ip}`, 5, 60 * 1000);
  if (!rl.allowed) {
    return jsonError(c, 429, 'RATE_LIMITED', 'Too many sign-in attempts. Wait a minute and try again.');
  }
  const auth = createAuth(c.env, c.get('origin'));
  return auth.handler(c.req.raw);
});

// Only expose the Better Auth routes this app uses; block all others (e.g. password reset OTPs)
const handleAuth = (c: { env: Env; get: (key: 'origin') => string; req: { raw: Request } }) => {
  const auth = createAuth(c.env, c.get('origin'));
  return auth.handler(c.req.raw);
};

app.post('/api/auth/sign-in/social', handleAuth);
app.get('/api/auth/callback/google', handleAuth);
app.get('/api/auth/error', handleAuth);
app.post('/api/auth/sign-out', handleAuth);

app.all('/api/auth/*', (c) => jsonError(c, 404, 'NOT_FOUND', 'API route not found.'));

// Mount API route modules
app.route('/api', publicRoutes);
app.route('/api', registrationRoutes);
app.route('/api', ticketRoutes);
app.route('/api', meRoutes);
app.route('/api/manage', manageRoutes);
app.route('/api/admin', adminRoutes);

app.all('/api/*', (c) => jsonError(c, 404, 'NOT_FOUND', 'API route not found.'));

// Event page Open Graph injection for WhatsApp link previews
app.get('/e/:slugCode', async (c) => {
  return serveEventPageWithOg(c.req.raw, c.env, c.req.param('slugCode'));
});

// Fallback to static SPA assets
app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((_err, c) => {
  return jsonError(
    c,
    500,
    'INTERNAL_ERROR',
    'Something went wrong on our side. Please try again.',
  );
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(wakeSender(env.SENDER));
  },
} satisfies ExportedHandler<Env>;
