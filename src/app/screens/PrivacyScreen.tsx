import { useEffect, useState } from 'preact/hooks';
import { getPublicConfig, type PublicAppConfig } from '../lib/api';
import { AppHeader } from '../components/Nav';

export function PrivacyScreen() {
  const [contact, setContact] = useState<PublicAppConfig['privacyContact'] | null>(null);

  useEffect(() => {
    void getPublicConfig()
      .then((c) => setContact(c.privacyContact))
      .catch(() => undefined);
  }, []);

  return (
    <div>
      <AppHeader backHref="/" title="Privacy notice" />
      <div class="container-reading stack-4">
        <h1>Privacy notice</h1>
        <p class="muted">
          Adventist Youth Ministries, Abuja West Nigeria Mission (AWNM). Prepared for the Nigeria
          Data Protection Act 2023.
        </p>

        <section class="stack-2">
          <h2>Who is responsible</h2>
          <p>
            Adventist Youth Ministries, Abuja West Nigeria Mission is the data controller for this
            app.
            {contact && (
              <span>
                {' '}Contact: {contact.name} · {contact.email} · {contact.phone}.
              </span>
            )}
          </p>
        </section>

        <section class="stack-2">
          <h2>What we collect and why</h2>
          <p>
            For member accounts (18+ only): name, email address, phone number, district and church
            to manage sign-in, reminders and leadership roles.
          </p>
          <p>
            For event registrations: attendee name, gender, age group, contact details, church
            (optional), and guardian name and phone for anyone under 18. For paid events, we store
            the sender&apos;s account name, transaction reference and uploaded receipt to verify
            bank transfers.
          </p>
          <p>
            Because these records can reveal religious affiliation, we ask for explicit consent at
            sign-up and every registration.
          </p>
        </section>

        <section class="stack-2">
          <h2>Where data is processed</h2>
          <p>
            This app runs on Cloudflare (hosting, database, file storage and bot protection), uses
            Brevo to send email notifications, and offers optional Google sign-in. These providers
            process data outside Nigeria.
          </p>
        </section>

        <section class="stack-2">
          <h2>Who can see your details</h2>
          <p>
            Event registrations and payment receipts are visible only to the organising unit&apos;s
            active leaders (and Mission admins when a unit has no active leader or is deactivated).
            Scanning a ticket QR code shows only name, event, date, number and status.
          </p>
        </section>

        <section class="stack-2">
          <h2>How long data is kept</h2>
          <ul>
            <li>Payment receipts: deleted 90 days after the event.</li>
            <li>
              Attendee, guardian, booking contact and payment sender details: anonymised 12 months
              after the event (counts and amounts remain).
            </li>
            <li>Queued emails (including private links): deleted 7 days after sending or expiry.</li>
            <li>In-app notifications: 90 days.</li>
            <li>Audit log: 24 months.</li>
            <li>Event flyers: 12 months after the last date.</li>
          </ul>
        </section>

        <section class="stack-2">
          <h2>Your rights</h2>
          <p>
            You may access, correct, delete your account or withdraw consent at any time in the Me
            screen or by contacting us. You also have the right to lodge a complaint with the
            Nigeria Data Protection Commission (NDPC).
          </p>
        </section>
      </div>
    </div>
  );
}
