import { betterAuth } from 'better-auth';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { emailOTP } from 'better-auth/plugins';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '../db';
import * as schema from '../db/schema';
import type { Env } from '../env';
import { randomId } from '../services/crypto';
import { renderEmailHtml, sendBrevoEmail } from '../services/email';

export function createAuth(env: Env, origin: string) {
  const db = getDb(env.DB);

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: 'sqlite',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        rateLimit: schema.rateLimit,
      },
    }),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: origin,
    basePath: '/api/auth',
    trustedOrigins: [origin],
    emailAndPassword: {
      enabled: false,
    },
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ['google'],
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days
      updateAge: 60 * 60 * 24, // extend daily by use
      cookieCache: {
        enabled: false,
      },
    },
    advanced: {
      useSecureCookies: origin.startsWith('https://'),
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: origin.startsWith('https://'),
      },
    },
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
              scope: ['openid', 'email', 'profile'],
            },
          }
        : undefined,
    databaseHooks: {
      user: {
        create: {
          after: async (newUser) => {
            const now = Date.now();
            const normEmail = newUser.email.trim().toLowerCase();

            // Create starter profile row (incomplete until adult/consent/church filled)
            await db
              .insert(schema.profiles)
              .values({
                userId: newUser.id,
                fullName: newUser.name || '',
                phone: '',
                districtId: '',
                churchId: null,
                churchOther: null,
                adultConfirmed: false,
                consentVersion: '',
                consentedAt: 0,
                alertsSeenAt: now,
                prefReminders: true,
                prefNewEvents: true,
                prefChanges: true,
                prefPayments: true,
                createdAt: now,
                updatedAt: now,
              })
              .onConflictDoNothing({ target: schema.profiles.userId });

            // Link existing guest registrations matching verified email
            if (newUser.emailVerified) {
              await db
                .update(schema.submissions)
                .set({ userId: newUser.id, updatedAt: now })
                .where(and(eq(schema.submissions.email, normEmail), isNull(schema.submissions.userId)));

              // Apply pending leader invitations for this email
              const pendingInvites = await db
                .select()
                .from(schema.invitations)
                .where(eq(schema.invitations.email, normEmail));
              for (const inv of pendingInvites) {
                if (inv.acceptedAt || inv.expiresAt < now) continue;
                await db
                  .insert(schema.assignments)
                  .values({
                    id: randomId('asg'),
                    unitId: inv.unitId,
                    userId: newUser.id,
                    role: inv.role,
                    title: inv.title,
                    createdBy: inv.createdBy,
                    createdAt: now,
                    updatedAt: now,
                  })
                  .onConflictDoNothing({
                    target: [
                      schema.assignments.unitId,
                      schema.assignments.userId,
                      schema.assignments.role,
                    ],
                  });
                await db
                  .update(schema.invitations)
                  .set({ acceptedAt: now, updatedAt: now })
                  .where(eq(schema.invitations.id, inv.id));
              }
            }
          },
        },
      },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 600, // 10 minutes
        allowedAttempts: 5,
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== 'sign-in') {
            throw new Error('Unsupported verification type.');
          }
          const isLocalDev = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
          if (isLocalDev) {
            console.log(`\n[DEV OTP] ${email} -> ${otp}\n`);
            return;
          }

          const htmlBody = renderEmailHtml({
            title: 'Your sign-in code',
            bodyParagraphs: [
              `Use this 6-digit code to sign in to AY Events & Programmes: ${otp}`,
              'This code expires in 10 minutes and allows up to 5 attempts.',
              'If you did not request this code, you can ignore this email.',
            ],
            footerNote:
              'Tip: If you do not see future emails, check your spam folder or sign in with Google.',
          });
          const textBody = `Your AY Events & Programmes sign-in code is: ${otp}\n\nExpires in 10 minutes.`;
          const res = await sendBrevoEmail(env, db, {
            toEmail: email,
            subject: `${otp} is your AY Events sign-in code`,
            htmlBody,
            textBody,
            priority: 'code',
          });
          if (!res.ok) {
            throw new Error(
              res.status === 'capped'
                ? 'Email sign-in limit reached for today. Please use Google sign-in.'
                : 'Could not send sign-in code right now. Please try again.',
            );
          }
        },
      }),
    ],
  });
}
