export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  FILES: KVNamespace;
  CATALOGUE: DurableObjectNamespace;
  SENDER: DurableObjectNamespace;

  // Non-secret vars (wrangler.jsonc)
  APP_NAME: string;
  APP_TIMEZONE: string;
  MISSION_EMAIL: string;
  PRIVACY_CONTACT_NAME: string;
  PRIVACY_CONTACT_EMAIL: string;
  PRIVACY_CONTACT_PHONE: string;
  TURNSTILE_SITE_KEY: string;
  GOOGLE_CLIENT_ID: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_SUBJECT: string;

  // Worker secrets (`wrangler secret put ...`)
  SUPER_ADMIN_EMAIL: string;
  BETTER_AUTH_SECRET: string;
  TOKEN_SECRET: string;
  GOOGLE_CLIENT_SECRET: string;
  BREVO_API_KEY: string;
  VAPID_PRIVATE_KEY: string;
  TURNSTILE_SECRET: string;
}
