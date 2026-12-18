// lgp 3.7.0: Sell LinkedIn (own status, own queue, cancel) against a local mock server.
//   GET  /sell/linkedin/status              lgp sell linkedin status
//   GET  /sell/linkedin/queue               lgp sell linkedin queue list
//   POST /sell/linkedin/queue/{id}/cancel   lgp sell linkedin queue cancel <id>
// Server behaviour: docs/automation-api/28_Sell_LinkedIn.md of the LeadGenius repo
// (src/lib/automation/sellRoutes.server.ts runs the web-app handlers of
// src/lib/linkedin/linkedinSend.server.ts). Sending, setup and history import are web only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli', 'index.js');
const A = '/api/automation';

let server;
let baseUrl;
let requests = [];
let respond = null;

before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const entry = { method: req.method, url: req.url, path: req.url.split('?')[0], body: body ? JSON.parse(body) : undefined, apiKey: req.headers['x-api-key'] };
      requests.push(entry);
      const custom = respond && respond(entry, requests);
      const out = custom ?? { body: { success: true, data: {} } };
      res.writeHead(out.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function run(args, { responder = null, input = '', cwd = mkdtempSync(join(tmpdir(), 'lgp-370-')) } = {}) {
  respond = responder;
  requests = [];
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('LGP_')) delete env[k];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...env, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LGP_URL: baseUrl, LGP_API_KEY: 'lgp_test_key' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => { respond = null; resolve({ code, stdout, stderr, requests }); });
    child.stdin.end(input);
  });
}

const ok = (data) => ({ status: 200, body: { success: true, data, requestId: 'req-1' } });
const err = (status, code, error, details) => ({ status, body: { success: false, error, code, ...(details ? { details } : {}), requestId: 'req-1' } });
const last = (r) => r.requests.at(-1);
const qs = (entry) => Object.fromEntries(new URL(`http://x${entry.url}`).searchParams);

const STATUS = {
  linkedin: {
    keySaved: true, connected: true, setupDone: true,
    account: { name: 'Ann Martin', health: 'ok', healthLabel: 'Connected', statusAt: '2026-12-18T08:00:00.000Z' },
    premium: false, salesNavigator: false,
    webhooks: { ok: true, count: 3, setupAt: '2026-12-10T08:00:01.000Z' },
    usage: { invitesToday: 7, invitesThisWeek: 31, messagesToday: 4, lookupsToday: 9 },
    limits: { invitesPerDay: 20, invitesPerWeek: 80, messagesPerDay: 40, lookupsPerDay: 60, notesPer30Days: 5, noteMax: 200, halved: false },
    pause: { paused: false, invitesPaused: false, reason: null, reasonLabel: null, until: null, invitesPausedUntil: null, canResume: false, needsReconnect: false },
    timeZone: 'Europe/Paris', ignoredMessages: 2, health: 'ok', canSendWithUnipile: true,
  },
  queue: { pending: 3, queued: 2, sending: 1, more: false },
};

const ACTION = {
  id: 'la-1', leadId: 'lead-1', leadName: 'Claire Martin', kind: 'invite', kindLabel: 'Invitation', status: 'queued', statusLabel: 'Queued',
  pending: true, canCancel: true, notBefore: '2026-12-21T13:00:00.000Z', textPreview: 'Hi Claire', reason: null, noteDropped: false, sentAt: null, endedAt: null, createdAt: '2026-12-21T09:00:00.000Z',
};

// --- status ---

test('`sell linkedin status` reads the own status and prints health, plan, caps used and the own queue', async () => {
  const r = await run(['sell', 'linkedin', 'status'], { responder: () => ok(STATUS) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(last(r).method, 'GET');
  assert.equal(last(r).url, `${A}/sell/linkedin/status`);
  assert.equal(last(r).apiKey, 'lgp_test_key');
  assert.match(r.stderr, /LinkedIn "Ann Martin" connected and sending \(Free\)\./);
  assert.match(r.stderr, /Today: 7 of 20 invitations, 4 of 40 messages, 9 of 60 profile lookups\. This week: 31 of 80 invitations\./);
  assert.match(r.stderr, /Your queue: 3 waiting \(2 queued, 1 being sent\)\./);
});

test('`sell linkedin status` explains a pause, a missing key and a missing account', async () => {
  const paused = structuredClone(STATUS);
  paused.linkedin.health = 'paused';
  paused.linkedin.pause = { ...paused.linkedin.pause, paused: true, reason: 'too_many_errors', reasonLabel: 'Three LinkedIn calls in a row were refused. Check the account, then resume.', canResume: true };
  let r = await run(['sell', 'linkedin', 'status'], { responder: () => ok(paused) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /sending paused/);
  assert.match(r.stderr, /Sending paused: Three LinkedIn calls in a row were refused\. Check the account, then resume\. Resume it in the app\./);

  r = await run(['sell', 'linkedin', 'status'], { responder: () => ok({ linkedin: { keySaved: false, connected: false, health: 'none' }, queue: { pending: 0 } }) });
  assert.equal(r.code, 0);
  assert.match(r.stderr, /No Unipile key saved\. Add your own key in the app: Settings > Unipile\./);

  r = await run(['sell', 'linkedin', 'status'], { responder: () => ok({ linkedin: { keySaved: true, connected: false, health: 'none' }, queue: { pending: 0 } }) });
  assert.match(r.stderr, /No LinkedIn account connected for Sell\. Connect it in the app/);
});

test('`--format json sell linkedin status` prints the raw answer', async () => {
  const r = await run(['--format', 'json', 'sell', 'linkedin', 'status'], { responder: () => ok(STATUS) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, STATUS);
  assert.doesNotMatch(r.stderr, /Today:/);
});

// --- queue list ---

test('`sell linkedin queue list` sends no query by default and prints the count', async () => {
  const r = await run(['sell', 'linkedin', 'queue', 'list'], { responder: () => ok({ status: 'all', days: 30, count: 1, actions: [ACTION], nextCursor: null }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'GET');
  assert.equal(last(r).url, `${A}/sell/linkedin/queue`);
  assert.match(r.stderr, /1 actions, 1 can be cancelled\./);
  assert.doesNotMatch(r.stderr, /Next page/);
});

test('`sell linkedin queue list` sends status, lead, limit and cursor, and prints the next cursor', async () => {
  const r = await run(['sell', 'linkedin', 'queue', 'list', '--status', 'failed', '--lead', 'lead-1', '--limit', '20', '--cursor', 'opaque/token+1'], {
    responder: () => ok({ status: 'failed', days: 30, count: 0, actions: [], nextCursor: 'opaque-2' }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).path, `${A}/sell/linkedin/queue`);
  assert.deepEqual(qs(last(r)), { status: 'failed', leadId: 'lead-1', limit: '20', cursor: 'opaque/token+1' });
  assert.match(r.stderr, /0 actions \(failed\)\. Next page: --cursor opaque-2/);
});

test('`sell linkedin queue list` accepts every status of the server and refuses invalid flags before any request', async () => {
  for (const status of ['all', 'pending', 'queued', 'sending', 'sent', 'skipped', 'failed', 'cancelled', 'expired']) {
    const r = await run(['sell', 'linkedin', 'queue', 'list', '-s', status], { responder: () => ok({ actions: [], nextCursor: null }) });
    assert.equal(r.code, 0, `${status}: ${r.stderr}`);
    assert.equal(qs(last(r)).status, status);
  }
  for (const args of [['--status', 'done'], ['--limit', '0'], ['--limit', '101'], ['--limit', 'ten']]) {
    const r = await run(['sell', 'linkedin', 'queue', 'list', ...args]);
    assert.equal(r.code, 1, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
  }
});

test('`sell linkedin queue list` shows the hint of a refusal for another user queue', async () => {
  const r = await run(['sell', 'linkedin', 'queue', 'list'], { responder: () => err(404, 'LINKEDIN_QUEUE_NOT_FOUND', 'You can read your own LinkedIn queue only.') });
  assert.equal(r.code, 1);
  assert.match(r.stdout + r.stderr, /only the LinkedIn queue of the person who created the API key/);
});

// --- queue cancel ---

test('`sell linkedin queue cancel <id>` posts to the action, URL-encoded, and prints what was cancelled', async () => {
  let r = await run(['sell', 'linkedin', 'queue', 'cancel', 'la/1 x'], {
    responder: () => ok({ action: { ...ACTION, status: 'cancelled', canCancel: false, reason: 'Cancelled by you' } }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).path, `${A}/sell/linkedin/queue/la%2F1%20x/cancel`);
  assert.match(r.stderr, /Cancelled: Invitation to Claire Martin will not be sent\./);

  r = await run(['sell', 'linkedin', 'queue', 'cancel', 'la-2'], { responder: () => ok({ success: true, unchanged: true, action: { ...ACTION, id: 'la-2', status: 'sent' } }) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /Not changed: the action is already sent\./);
});

test('`sell linkedin queue cancel` shows the hints of the refusals (exit 1)', async () => {
  const cases = [
    [err(404, 'ACTION_NOT_FOUND', 'This LinkedIn action was not found in your queue'), /only the actions of the person who created the API key/],
    [err(409, 'ACTION_SENDING', 'This action is being sent right now and can no longer be cancelled.'), /being sent right now/],
    [err(403, 'VIEWER_READ_ONLY', 'Viewers can read the engagement list but not send LinkedIn invitations or messages'), /viewer/],
    [err(403, 'INSUFFICIENT_PERMISSIONS', 'This API key does not have the "write" permission needed for POST /api/automation/sell/linkedin/queue/la-1/cancel.'), /write/],
  ];
  for (const [answer, hint] of cases) {
    const r = await run(['sell', 'linkedin', 'queue', 'cancel', 'la-1'], { responder: () => answer });
    assert.equal(r.code, 1, answer.body.code);
    assert.match(r.stdout + r.stderr, hint, answer.body.code);
  }
});

// --- web only ---

test('the 3.7.0 commands never call a sending, setup, pause or history route, and their help says sending stays in the app', async () => {
  const runs = [
    await run(['sell', 'linkedin', 'status'], { responder: () => ok(STATUS) }),
    await run(['sell', 'linkedin', 'queue', 'list', '-s', 'pending'], { responder: () => ok({ actions: [ACTION], nextCursor: null }) }),
    await run(['sell', 'linkedin', 'queue', 'cancel', 'la-1'], { responder: () => ok({ action: { ...ACTION, status: 'cancelled' } }) }),
  ];
  for (const r of runs) {
    for (const entry of r.requests) {
      assert.match(entry.path, /^\/api\/automation\/sell\/linkedin\/(status|queue|queue\/[^/]+\/cancel)$/, entry.path);
      assert.doesNotMatch(entry.path, /plan|setup|pause|history|actions/);
    }
  }
  for (const args of [['sell', 'linkedin', 'status', '--help'], ['sell', 'linkedin', 'queue', 'list', '--help']]) {
    const help = await run(args);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /Sending stays in the app/);
    assert.match(help.stdout, /Nothing reaches a prospect/);
  }
  const top = await run(['sell', 'linkedin', '--help']);
  assert.match(top.stdout, /status/);
  assert.match(top.stdout, /queue/);
  assert.doesNotMatch(top.stdout, /\b(send|invite|setup|history)\b\s{2,}/);
});

test('package version is 3.7.0 or later (3.8.0 keeps the 3.7.0 commands)', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.([7-9]|\d{2,})\.\d+\s*$/);
});
