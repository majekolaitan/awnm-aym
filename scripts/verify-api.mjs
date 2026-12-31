#!/usr/bin/env node
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const ORIGIN = BASE;

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      Origin: ORIGIN,
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, json, text };
}

function assert(cond, msg, detail) {
  if (!cond) {
    const extra = detail ? `\nDetail: ${typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2)}` : '';
    throw new Error(`FAIL: ${msg}${extra}`);
  }
  console.log(`PASS: ${msg}`);
}

async function main() {
  // 1. Catalogue ETag / 304 caching
  const cat1 = await api('/api/catalogue');
  assert(cat1.status === 200, `GET /api/catalogue returns 200 (got ${cat1.status})`, cat1.text.slice(0, 300));
  const etag = cat1.headers.get('etag');
  assert(Boolean(etag), `Catalogue returns ETag (${etag})`);
  const cat2 = await api('/api/catalogue', { headers: { 'If-None-Match': etag } });
  assert(cat2.status === 304, `GET /api/catalogue with If-None-Match returns 304 (got ${cat2.status})`);

  // 2. Hidden, draft, and >90d past events excluded from public catalogue
  const codes = new Set(cat1.json.events.map((e) => e.code));
  assert(!codes.has('DRFT01'), 'Draft event DRFT01 excluded from public catalogue');
  assert(!codes.has('HIDN01'), 'Hidden event HIDN01 excluded from public catalogue');
  assert(!codes.has('PAST01'), 'Old past event (>90d) PAST01 excluded from default catalogue');
  assert(codes.has('CANC01'), 'Cancelled event CANC01 included in catalogue');

  // 3. Past events pagination
  const past = await api('/api/events/past');
  assert(
    past.status === 200 && past.json?.events?.some((e) => e.code === 'PAST01'),
    'GET /api/events/past returns PAST01',
    past.json,
  );

  // 4. Guest registering >1 person rejected
  const guestBulk = await api('/api/events/LAST01/registrations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `idem-bulk-${Date.now()}` },
    body: JSON.stringify({
      occurrenceKey: 'single',
      mode: 'guest',
      email: 'bulk@aytest.local',
      phone: '08031234567',
      privacyConsent: true,
      turnstileToken: 'test-token',
      attendees: [
        { name: 'Person One', gender: 'male', ageGroup: 'young_adult', under18: false },
        { name: 'Person Two', gender: 'female', ageGroup: 'young_adult', under18: false },
      ],
    }),
  });
    assert(guestBulk.status === 400, `Guest registering >1 person rejected (got ${guestBulk.status})`, guestBulk.json);

  // Pre-flight check: LAST01 must start with exactly 1 place left
  const lastInfo = await api('/api/events/LAST01');
  assert(
    lastInfo.status === 200 && lastInfo.json?.availability?.placesLeft === 1,
    `LAST01 starts with exactly 1 place left before race test (got placesLeft=${lastInfo.json?.availability?.placesLeft}). Run reset-seed.mjs first.`,
    lastInfo.json?.availability,
  );

  // 5. Acceptance #2: Concurrent last-spot race -> 1 succeeds (201), 1 gets EVENT_FULL (409)
  const idem1 = `idem-race-a-${Date.now()}`;
  const idem2 = `idem-race-b-${Date.now()}`;
  const makeGuestBody = (name, phone) =>
    JSON.stringify({
      occurrenceKey: 'single',
      mode: 'guest',
      phone,
      privacyConsent: true,
      turnstileToken: 'test-token',
      attendees: [{ name, gender: 'male', ageGroup: 'young_adult', under18: false }],
    });

  const [r1, r2] = await Promise.all([
    api('/api/events/LAST01/registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idem1 },
      body: makeGuestBody('Racer Alpha', '08031110001'),
    }),
    api('/api/events/LAST01/registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idem2 },
      body: makeGuestBody('Racer Beta', '08031110002'),
    }),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert(
    statuses[0] === 201 && statuses[1] === 409,
    `Concurrent last-place race yields [201, 409] (got [${statuses.join(', ')}])`,
    { r1: r1.json, r2: r2.json },
  );
  const winner = r1.status === 201 ? r1 : r2;
  const loser = r1.status === 409 ? r1 : r2;
  assert(loser.json?.error?.code === 'EVENT_FULL', 'Loser receives EVENT_FULL code', loser.json);

  // 6. Acceptance #4: Idempotency-Key retry replays original registration
  const winnerIdem = r1.status === 201 ? idem1 : idem2;
  const replay = await api('/api/events/LAST01/registrations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': winnerIdem },
    body: makeGuestBody('Racer Replay', '08031110001'),
  });
  assert(
    replay.status === 200 && replay.json?.replayed === true && replay.json?.submissionId === winner.json?.submissionId,
    'Idempotency-Key retry replays existing submission without duplicate',
    replay.json,
  );

  // 7. Acceptance #13: View-only QR token cannot upload proof or cancel
  const viewToken = winner.json.tickets[0].viewToken;
  const viewGet = await api(`/api/tickets/${viewToken}`);
  assert(viewGet.status === 200 && viewGet.json.purpose === 'view', 'QR viewToken opens live ticket status', viewGet.json);

  const viewCancel = await api(`/api/tickets/${viewToken}/cancel`, { method: 'POST', body: '{}' });
  assert(viewCancel.status === 403, `QR viewToken blocked from cancelling (got ${viewCancel.status})`, viewCancel.json);

  const fd = new FormData();
  fd.set('senderName', 'Attacker');
  fd.set('txRef', 'FAKE123');
  const viewProof = await api(`/api/tickets/${viewToken}/proof`, { method: 'POST', body: fd });
  assert(viewProof.status === 403, `QR viewToken blocked from uploading proof (got ${viewProof.status})`, viewProof.json);

  // 8. Members-only gate for unauthenticated guest
  const memGate = await api('/api/events/MEMB01/registrations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `idem-mem-${Date.now()}` },
    body: makeGuestBody('Guest Blocked', '08031110003'),
  });
  assert(memGate.status === 401, `Guest blocked from members-only event (got ${memGate.status})`, memGate.json);

  // 9. Public /api/files blocks receipt keys
  const receiptBlock = await api('/api/files/receipt%2Fanything.jpg');
  assert(receiptBlock.status === 403, `Public /api/files rejects receipt/* keys (got ${receiptBlock.status})`, receiptBlock.json);

  // 10. Open Graph tags on /e/:slugCode
  const ogRes = await api('/e/pathfinder-investiture-day-FREE01');
  assert(ogRes.status === 200 && ogRes.text.includes('Pathfinder Investiture Day'), 'OG tags injected for published event');
  const ogHidden = await api('/e/hidden-retreat-test-HIDN01');
  assert(ogHidden.status === 200 && !ogHidden.text.includes('Dagiri Youth Retreat'), 'Hidden event does not leak title in OG tags');

  console.log('\nAll automated API verification checks passed.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});