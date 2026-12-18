// lgp 3.8.0: Sell LinkedIn with two providers (gtm-api design, decision 18) against a local mock server.
// No new command. The 3.7.0 commands show what the contract added:
//   GET  /sell/linkedin/status              provider, webhooks.state, gtm (today: ours, theirs, effective)
//   GET  /sell/linkedin/queue               provider on each row
//   POST /sell/linkedin/queue/{id}/cancel   provider on the action
// Server behaviour: docs/automation-api/28_Sell_LinkedIn.md of the LeadGenius repo
// (automationLinkedinStatus in src/lib/linkedin/linkedinSend.server.ts). Choosing and
// switching the provider stay web only (sell.linkedin.switch in notExposed).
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

function run(args, { responder = null, input = '', cwd = mkdtempSync(join(tmpdir(), 'lgp-380-')) } = {}) {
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
const last = (r) => r.requests.at(-1);

const BASE_LINKEDIN = {
  keySaved: true, connected: true, setupDone: true,
  account: { name: 'Ann Martin', health: 'ok', healthLabel: 'Connected', statusAt: '2026-12-21T08:00:00.000Z' },
  premium: true, salesNavigator: false,
  usage: { invitesToday: 7, invitesThisWeek: 31, messagesToday: 4, lookupsToday: 9 },
  limits: { invitesPerDay: 20, invitesPerWeek: 80, messagesPerDay: 40, lookupsPerDay: 60, notesPer30Days: 5, noteMax: 300, halved: false },
  pause: { paused: false, invitesPaused: false, reason: null, reasonLabel: null, until: null, invitesPausedUntil: null, canResume: false, needsReconnect: false },
  timeZone: 'Europe/Paris', ignoredMessages: 0, health: 'ok', canSendWithUnipile: true,
};

// The gtm-api status as automationLinkedinStatus answers it (no key hint, app link or delays).
const GTM_STATUS = {
  linkedin: {
    ...BASE_LINKEDIN,
    webhooks: { ok: true, count: 1, setupAt: '2026-12-10T08:00:01.000Z', state: 'on' },
    provider: 'gtm-api',
    gtm: {
      accountStatus: 'active', browserStatus: 'running', importing: false, relogin: false, smartLimitsEnabled: true,
      today: {
        invites: { ours: 13, theirs: 3, effective: 3 },
        messages: { ours: 36, theirs: null, effective: 36 },
        lookups: { ours: 51, theirs: 40, effective: 40 },
      },
    },
  },
  queue: { pending: 2, queued: 2, sending: 0, more: false },
};

const UNIPILE_STATUS = {
  linkedin: { ...BASE_LINKEDIN, premium: false, webhooks: { ok: true, count: 3, setupAt: '2026-12-10T08:00:01.000Z', state: 'on' }, provider: 'unipile' },
  queue: { pending: 1, queued: 1, sending: 0, more: false },
};

const ACTION = {
  id: 'la-1', leadId: 'lead-1', leadName: 'Claire Martin', kind: 'invite', kindLabel: 'Invitation', status: 'queued', statusLabel: 'Queued',
  pending: true, canCancel: true, notBefore: '2026-12-21T13:00:00.000Z', textPreview: 'Hi Claire', reason: null, noteDropped: false,
  sentAt: null, endedAt: null, createdAt: '2026-12-21T09:00:00.000Z', provider: 'gtm-api',
};
const OLD_ACTION = { ...ACTION, id: 'la-0', leadName: 'Paul Durand', kind: 'message', kindLabel: 'Message', status: 'cancelled', statusLabel: 'Cancelled', pending: false, canCancel: false, textPreview: null, reason: 'Provider changed', provider: 'unipile' };

// --- status ---

test('`sell linkedin status` with gtm-api prints the provider, the webhook state and gtm-api\'s daily budget', async () => {
  const r = await run(['sell', 'linkedin', 'status'], { responder: () => ok(GTM_STATUS) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(last(r).method, 'GET');
  assert.equal(last(r).url, `${A}/sell/linkedin/status`);
  assert.match(r.stderr, /^Provider: gtm-api, webhooks on\.$/m);
  assert.match(r.stderr, /LinkedIn "Ann Martin" connected and sending \(Premium\)\./);
  assert.match(r.stderr, /Today: 7 of 20 invitations, 4 of 40 messages, 9 of 60 profile lookups\./);
  assert.match(r.stderr, /gtm-api account: active, browser: running, smart limits on\./);
  assert.match(
    r.stderr,
    /Left today with gtm-api's daily budget: 3 invitations \(ours 13, gtm-api 3\), 36 messages \(ours 36, gtm-api unknown\), 40 profile lookups \(ours 51, gtm-api 40\)\. The lower of the two applies\./
  );
  assert.match(r.stderr, /Your queue: 2 waiting/);
  assert.doesNotMatch(r.stderr, /importing|Log in again/);
});

test('`sell linkedin status` with Unipile prints the provider and no gtm-api budget', async () => {
  const r = await run(['sell', 'linkedin', 'status'], { responder: () => ok(UNIPILE_STATUS) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /^Provider: Unipile, webhooks on\.$/m);
  assert.match(r.stderr, /connected and sending \(Free\)\./);
  assert.doesNotMatch(r.stderr, /gtm-api/);
});

test('`sell linkedin status` explains gtm-api importing, log in again, a missing key or account, and no provider', async () => {
  const importing = structuredClone(GTM_STATUS);
  importing.linkedin.gtm = { ...importing.linkedin.gtm, accountStatus: 'initial_syncing', importing: true, smartLimitsEnabled: null };
  importing.linkedin.webhooks.state = 'off';
  let r = await run(['sell', 'linkedin', 'status'], { responder: () => ok(importing) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /Provider: gtm-api, webhooks off\./);
  assert.match(r.stderr, /gtm-api account: initial_syncing, browser: running\./);
  assert.match(r.stderr, /gtm-api is still importing your LinkedIn account\. Sending starts once the import is done\./);

  const relogin = structuredClone(GTM_STATUS);
  relogin.linkedin.health = 'attention';
  relogin.linkedin.gtm = { ...relogin.linkedin.gtm, browserStatus: 'login_issue', relogin: true };
  r = await run(['sell', 'linkedin', 'status'], { responder: () => ok(relogin) });
  assert.match(r.stderr, /needs attention: log in again in the gtm-api app/);
  assert.match(r.stderr, /Log in again in the gtm-api app, then press Check now in Settings > LinkedIn automation\./);

  r = await run(['sell', 'linkedin', 'status'], { responder: () => ok({ linkedin: { provider: 'gtm-api', keySaved: false, connected: false, health: 'none' }, queue: { pending: 0 } }) });
  assert.match(r.stderr, /No gtm-api key saved\. Add your own key in the app: Settings > LinkedIn automation\./);

  r = await run(['sell', 'linkedin', 'status'], { responder: () => ok({ linkedin: { provider: 'gtm-api', keySaved: true, connected: false, health: 'none' }, queue: { pending: 0 } }) });
  assert.match(r.stderr, /No LinkedIn account bound for Sell\. Connect it in the gtm-api app, then bind it in the app: Settings > LinkedIn automation\./);

  r = await run(['sell', 'linkedin', 'status'], { responder: () => ok({ linkedin: { provider: null, keySaved: false, connected: false, health: 'none' }, queue: { pending: 0 } }) });
  assert.match(r.stderr, /Provider: none set up yet\./);
  assert.match(r.stderr, /No LinkedIn provider set up\. Choose Unipile or gtm-api in the app: Settings > LinkedIn automation\./);

  // A Unipile key without a Sell account: provider null, the account is connected in the new page.
  r = await run(['sell', 'linkedin', 'status'], { responder: () => ok({ linkedin: { provider: null, keySaved: true, connected: false, health: 'none' }, queue: { pending: 0 } }) });
  assert.match(r.stderr, /No LinkedIn account connected for Sell\. Connect it in the app: Settings > LinkedIn automation\./);
});

test('`sell linkedin status` against a server without `provider` prints no provider line (3.7.0 answers)', async () => {
  const old = structuredClone(UNIPILE_STATUS);
  delete old.linkedin.provider;
  delete old.linkedin.webhooks.state;
  const r = await run(['sell', 'linkedin', 'status'], { responder: () => ok(old) });
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /Provider:/);
  assert.match(r.stderr, /connected and sending \(Free\)\./);
});

test('`--format json` passes the status through unchanged, before or after the command', async () => {
  for (const args of [['--format', 'json', 'sell', 'linkedin', 'status'], ['sell', 'linkedin', 'status', '--format', 'json'], ['sell', 'linkedin', 'status', '-f', 'json']]) {
    const r = await run(args, { responder: () => ok(GTM_STATUS) });
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.stderr}`);
    const out = JSON.parse(r.stdout);
    assert.equal(out.success, true);
    assert.deepEqual(out.data, GTM_STATUS, args.join(' '));
    assert.equal(out.data.linkedin.provider, 'gtm-api');
    assert.deepEqual(out.data.linkedin.gtm.today.invites, { ours: 13, theirs: 3, effective: 3 });
    assert.equal(r.stderr, '', args.join(' '));
  }
});

// --- queue list ---

test('`sell linkedin queue list` shows the provider column and the provider of the rows', async () => {
  let r = await run(['sell', 'linkedin', 'queue', 'list'], { responder: () => ok({ status: 'all', days: 30, count: 1, actions: [ACTION], nextCursor: null }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/sell/linkedin/queue`);
  assert.match(r.stdout, /Provider/);
  assert.match(r.stdout, /gtm-api/);
  assert.match(r.stdout, /Claire Martin/);
  assert.match(r.stderr, /^1 actions through gtm-api, 1 can be cancelled\.$/m);

  r = await run(['sell', 'linkedin', 'queue', 'list'], { responder: () => ok({ status: 'all', days: 30, count: 2, actions: [ACTION, OLD_ACTION], nextCursor: 'c2' }) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Unipile/);
  assert.match(r.stdout, /Provider changed/);
  assert.match(r.stderr, /^2 actions \(1 gtm-api, 1 Unipile\), 1 can be cancelled\. Next page: --cursor c2$/m);
});

test('`--format json sell linkedin queue list` passes the rows through unchanged, with their provider', async () => {
  const data = { status: 'all', days: 30, count: 2, actions: [ACTION, OLD_ACTION], nextCursor: null };
  for (const args of [['--format', 'json', 'sell', 'linkedin', 'queue', 'list'], ['sell', 'linkedin', 'queue', 'list', '--format', 'json']]) {
    const r = await run(args, { responder: () => ok(data) });
    assert.equal(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(out.data, data, args.join(' '));
    assert.deepEqual(out.data.actions.map((a) => a.provider), ['gtm-api', 'unipile']);
    assert.equal(r.stderr, '');
  }
});

// --- queue cancel ---

test('`sell linkedin queue cancel` names the provider of the action, and `--format json` passes the answer through', async () => {
  const cancelled = { action: { ...ACTION, status: 'cancelled', canCancel: false, reason: 'Cancelled by you', textPreview: null } };
  let r = await run(['sell', 'linkedin', 'queue', 'cancel', 'la-1'], { responder: () => ok(cancelled) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).path, `${A}/sell/linkedin/queue/la-1/cancel`);
  assert.match(r.stderr, /Cancelled: Invitation to Claire Martin \(gtm-api\) will not be sent\./);

  r = await run(['sell', 'linkedin', 'queue', 'cancel', 'la-0'], { responder: () => ok({ success: true, unchanged: true, action: OLD_ACTION }) });
  assert.match(r.stderr, /Not changed: the action \(Unipile\) is already cancelled\./);

  r = await run(['sell', 'linkedin', 'queue', 'cancel', 'la-1', '--format', 'json'], { responder: () => ok(cancelled) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, cancelled);
  assert.equal(r.stderr, '');
});

// --- web only ---

test('3.8.0 adds no command: no send, setup, switch or pause route is called, and the help points to Settings > LinkedIn automation', async () => {
  const runs = [
    await run(['sell', 'linkedin', 'status'], { responder: () => ok(GTM_STATUS) }),
    await run(['sell', 'linkedin', 'queue', 'list'], { responder: () => ok({ actions: [ACTION], nextCursor: null }) }),
    await run(['sell', 'linkedin', 'queue', 'cancel', 'la-1'], { responder: () => ok({ action: { ...ACTION, status: 'cancelled' } }) }),
  ];
  for (const r of runs) {
    for (const entry of r.requests) {
      assert.match(entry.path, /^\/api\/automation\/sell\/linkedin\/(status|queue|queue\/[^/]+\/cancel)$/, entry.path);
      assert.doesNotMatch(entry.path, /switch|setup|pause|gtm-api|plan|actions|history/);
    }
  }
  const top = await run(['sell', 'linkedin', '--help']);
  assert.equal(top.code, 0);
  for (const cmd of ['switch', 'send', 'invite', 'setup', 'provider']) assert.doesNotMatch(top.stdout, new RegExp(`^\\s+${cmd}\\b`, 'm'), cmd);
  const help = await run(['sell', 'linkedin', 'status', '--help']);
  assert.match(help.stdout, /Settings >\s+LinkedIn automation/);
  assert.match(help.stdout, /switch/);
  assert.match(help.stdout, /Nothing reaches a prospect/);
});

test('package version is 3.8.0 or later (3.9.0 keeps the 3.8.0 commands)', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.([89]|\d{2,})\.\d+\s*$/);
});
