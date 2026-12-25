// lgp 3.13.0: Sell > Responses, Epsimo AI analysis settings, instructions, free test, usage and actions
// (LeadGenius inbound analysis design section 5), against a local mock server:
//   lgp sell responses ai settings                                   GET   /sell/responses/ai/settings
//   lgp sell responses ai set [--mode] [--window] [--daily-cap] ...  PATCH /sell/responses/ai/settings
//   lgp sell responses ai usage                                      GET   /sell/responses/ai/usage
//   lgp sell responses ai prompts [-c]                               GET   /sell/responses/ai/prompts
//   lgp sell responses ai prompt-save (--text|--file) [-c]           POST  /sell/responses/ai/prompts
//   lgp sell responses ai prompt-activate <versionId> [-c] [--yes]   POST  /sell/responses/ai/prompts/activate
//   lgp sell responses ai prompt-reset [-c] [--yes]                  POST  /sell/responses/ai/prompts/reset
//   lgp sell responses ai test (--text|--file|--conversation) ...    POST  /sell/responses/ai/test
//   lgp sell responses action <id> <actionId> [--completed]          POST  /sell/responses/{id}/actions/{actionId}/apply
//   lgp sell responses action-dismiss <id> <actionId>                POST  /sell/responses/{id}/actions/{actionId}/dismiss
//   lgp sell responses action-undo <id> <actionId>                   POST  /sell/responses/{id}/actions/{actionId}/undo
// Server behaviour: docs/automation-api/26_Sell_Responses.md of the LeadGenius repo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli', 'index.js');
const A = '/api/automation';
const CONV = 'conv-123';
const VERSION = '7d1e2f3a-4b5c-4e6b-9a8c-5b0e3c1a2f4d';
const CLIENT = 'client-a';

let server;
let baseUrl;
let requests = [];
let respond = null;

before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://mock');
      const entry = { method: req.method, url: req.url, path: url.pathname, query: url.searchParams, rawBody: body, body: body ? JSON.parse(body) : undefined };
      requests.push(entry);
      const custom = respond && respond(entry, requests.length);
      const out = custom ?? { body: { success: true, data: {} } };
      res.writeHead(out.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'lgp-3130-'));
}

function run(args, { responder = null, cwd = tempDir() } = {}) {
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
    child.stdin.end('');
  });
}

const ok = (data, status = 200) => ({ status, body: { success: true, data, requestId: 'req-1' } });
const refused = (status, code, error, details) => ({ status, body: { success: false, error, code, ...(details ? { details } : {}), requestId: 'req-1' } });
const flat = (s) => s.replace(/\s+/g, ' ');

/** Answers one route (method + path) with `answer`, anything else 404. */
function route(method, path, answer) {
  return (r, n) => {
    if (r.method === method && r.path === `${A}${path}`) return typeof answer === 'function' ? answer(r, n) : answer;
    return refused(404, 'ROUTE_NOT_FOUND', `no mock for ${r.method} ${r.path}`);
  };
}

const ACTION_ROWS = [
  { key: 'set_status', label: 'Conversation status', automaticAllowed: true, paid: false },
  { key: 'stage', label: 'Stage Meeting booked', automaticAllowed: false, paid: false },
  { key: 'draft_reply', label: 'Suggested reply', automaticAllowed: true, paid: true },
];

const SETTINGS = {
  settings: {
    mode: 'click', window: 'twice_daily', dailyCapCredits: 5, model: 'GPT-6.1 Terra', replacePlatformLabels: false,
    actionModes: { set_status: 'auto', snooze: 'auto', assign: 'suggest', alert: 'suggest', follow_up: 'suggest', lead_status: 'suggest', stage: 'suggest', crm: 'suggest', draft_reply: 'suggest' },
    timeZone: 'Europe/Paris',
  },
  canManage: true,
  automaticAvailable: false,
  automaticNote: 'Automatic mode is not open to your company yet.',
  options: {
    modes: [{ value: 'click', label: 'On click' }, { value: 'auto', label: 'Automatic', disabled: true }, { value: 'off', label: 'Off' }],
    windows: [{ value: '10m', label: 'Every 10 minutes' }],
    models: ['GPT-6.1 Terra', 'GPT-6 Luna'],
    cap: { min: 0.5, max: 100, default: 5 },
    actions: ACTION_ROWS,
  },
  usage: { day: '2026-12-21', spentCredits: 1.5, capCredits: 5, text: '1.5 of 5 credits', capReached: false, resetAt: '2026-12-22T00:00:00.000Z', threads: 3, testsUsed: 4, testsLimit: 30 },
  changes: [{ at: '2026-12-20T10:00:00.000Z', sub: 'sub-1', field: 'mode', from: 'off', to: 'click' }, { at: '2026-12-20T09:00:00.000Z', sub: 'sub-1', field: 'window', from: '10m', to: 'twice_daily' }],
  paidBy: 'owner',
};

const PROMPTS = {
  scope: 'company', clientId: null, kind: 'responses_analysis',
  active: { scope: 'company', label: 'company:v4', version: 4, versionId: VERSION, text: 'Our offer: ACTIVE_TEXT_SENTINEL.\nRead each reply as a sales person would.' },
  pointer: { versionId: VERSION, version: 4, previousVersion: 3, updatedBy: 'sub-1', updatedAt: '2026-12-20T10:00:00.000Z' },
  versions: [
    { id: VERSION, version: 4, status: 'active', text: 'v4 text', notes: 'Shorter', createdBy: 'sub-1', createdAt: '2026-12-20T09:58:00.000Z', basedOnVersion: 3, activatedAt: '2026-12-20T10:00:00.000Z' },
    { id: 'a1b2c3d4-0000-4000-8000-000000000003', version: 3, status: 'archived', text: 'v3 text', notes: null, createdBy: 'sub-1', createdAt: '2026-12-01T09:00:00.000Z', basedOnVersion: null, activatedAt: null },
  ],
  defaultText: 'DEFAULT_TEXT_SENTINEL',
  maxChars: 4000,
  overrides: [{ clientId: CLIENT, version: 2 }],
  canManage: true,
};

const TEST_ANSWER = {
  model: 'GPT-6.1 Terra',
  results: [{
    prompt: 'draft',
    item: {
      ref: 'r1', intent: 'meeting_request', confidence: 0.92, summary: 'Wants a demo next week', sentiment: 'positive', language: 'en',
      objections: [{ type: 'timing', text: 'not before Monday' }], meeting: { requested: true, proposedTimes: ['2026-12-29T10:00'] },
      referral: null, returnDate: null, unsubscribe: null, nextStep: 'book_meeting', followUpDate: null, actions: [],
    },
    wouldApply: [{ type: 'set_status', params: { status: 'needs_reply' } }],
    wouldSuggest: [{ type: 'draft_reply', params: {} }, { type: 'stage', params: { stage: 'meeting_booked' } }],
    optOut: false,
    dropped: { items: 0, fields: 1, actions: 0 },
    readable: true,
  }],
  written: false,
  testsLeft: null,
  limit: 30,
};

// ---------------------------------------------------------------------------
// ai settings
// ---------------------------------------------------------------------------

test('ai settings: GET /sell/responses/ai/settings; mode, window, cap, model, labels, time zone, usage and the action modes table', async () => {
  const r = await run(['sell', 'responses', 'ai', 'settings'], { responder: route('GET', '/sell/responses/ai/settings', ok(SETTINGS)) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].method, 'GET');
  assert.equal(r.requests[0].url, `${A}/sell/responses/ai/settings`);
  for (const s of [
    'Mode: On click (click)',
    'Batch window of Automatic: Twice a day (08:00 and 13:00) (twice_daily)',
    'Daily cap of Automatic: 5 credits, paid by the company owner',
    'Model: GPT-6.1 Terra',
    'Replace platform labels: no',
    'Time zone: Europe/Paris',
    'Today: 1.5 of 5 credits spent by Automatic, 4 of 30 free tests used',
    'Automatic: not available to your company (Automatic mode is not open to your company yet.)',
  ]) assert.ok(r.stdout.includes(s), s);
  for (const s of ['Action', 'May be automatic', 'Paid', 'set_status', 'Conversation status', 'Stage Meeting booked', 'draft_reply', 'Suggested reply']) assert.ok(r.stdout.includes(s), s);
  assert.match(r.stderr, /2 changes in the log: lgp --format json sell responses ai settings/);
  assert.match(r.stderr, /Change them with: lgp sell responses ai set/);
});

test('ai settings: a member key says only an owner or admin can change them; --format json passes the answer through', async () => {
  let r = await run(['sell', 'responses', 'ai', 'settings'], { responder: route('GET', '/sell/responses/ai/settings', ok({ ...SETTINGS, canManage: false, changes: undefined, automaticAvailable: true, automaticNote: undefined })) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /Only a company owner or admin can change them/);
  assert.doesNotMatch(r.stdout, /not available to your company/);
  assert.doesNotMatch(r.stderr, /changes in the log/);

  r = await run(['--format', 'json', 'sell', 'responses', 'ai', 'settings'], { responder: route('GET', '/sell/responses/ai/settings', ok(SETTINGS)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, SETTINGS);
  assert.equal(r.stderr, '');
});

// ---------------------------------------------------------------------------
// ai set
// ---------------------------------------------------------------------------

test('ai set: PATCH with only the fields given; action modes, cap, labels and time zone', async () => {
  const r = await run([
    'sell', 'responses', 'ai', 'set', '--mode', 'click', '--window', 'hourly', '--daily-cap', '7.5', '--replace-platform-labels', 'on',
    '--tz', 'America/New_York', '--action', 'draft_reply=off', '--action', 'set_status=suggest',
  ], { responder: route('PATCH', '/sell/responses/ai/settings', ok(SETTINGS)) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].method, 'PATCH');
  assert.deepEqual(r.requests[0].body, {
    mode: 'click', window: 'hourly', dailyCapCredits: 7.5, replacePlatformLabels: true, timeZone: 'America/New_York',
    actionModes: { draft_reply: 'off', set_status: 'suggest' },
  });
  assert.ok(r.stdout.includes('Mode: On click (click)'));
  assert.match(r.stderr, /Epsimo AI settings saved\./);

  const r2 = await run(['sell', 'responses', 'ai', 'set', '--replace-platform-labels', 'off'], { responder: route('PATCH', '/sell/responses/ai/settings', ok(SETTINGS)) });
  assert.deepEqual(r2.requests[0].body, { replacePlatformLabels: false });
});

test('ai set: every flag is checked before any request', async () => {
  for (const [args, msg] of [
    [[], /Nothing to change: give --mode, --window, --daily-cap, --model, --replace-platform-labels, --tz or --action\./],
    [['--mode', 'automatic'], /--mode must be one of click, auto, off\./],
    [['--window', '5m'], /--window must be one of 10m, hourly, twice_daily\./],
    [['--daily-cap', '0.4'], /--daily-cap must be a number of credits from 0\.5 to 100\./],
    [['--daily-cap', '101'], /--daily-cap must be a number of credits from 0\.5 to 100\./],
    [['--daily-cap', 'five'], /--daily-cap must be a number/],
    [['--model', ' '], /--model is empty/],
    [['--replace-platform-labels', 'yes'], /--replace-platform-labels must be one of on, off\./],
    [['--tz', 'Mars/Olympus'], /--tz must be an IANA time zone/],
    [['--action', 'draft_reply'], /--action takes type=mode/],
    [['--action', 'crm_note=off'], /unknown action type crm_note/],
    [['--action', 'assign=always'], /--action assign: the mode must be one of off, suggest, auto\./],
    [['--action', 'stage=auto'], /Stage Meeting booked can never run automatically/],
  ]) {
    const r = await run(['sell', 'responses', 'ai', 'set', ...args], { responder: route('PATCH', '/sell/responses/ai/settings', ok(SETTINGS)) });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, msg, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
  }
});

const modelPrice = (price, model = 'GPT-6 Luna') => refused(409, 'MODEL_PRICE_CONFIRMATION_REQUIRED', `${model} costs ${price} credits per thread. Confirm to switch.`, { message: 'x', model, creditsPerThread: price });
const autoConfirm = refused(409, 'AUTO_CONFIRMATION_REQUIRED', 'Check the model, the price and the estimate, then confirm Automatic.', {
  message: 'x', model: 'GPT-6.1 Terra', creditsPerThread: 0.5, dailyCapCredits: 5, estimate: { repliesPerDay: 40, creditsPerDay: 0.8, text: 'About 40 replies a day: about 0.8 credits a day' }, paidBy: 'owner',
});

test('ai set --model: the live price is shown and confirmed like a paid start; without a terminal and --yes it refuses after one request', async () => {
  const r = await run(['sell', 'responses', 'ai', 'set', '--model', 'GPT-6 Luna'], { responder: route('PATCH', '/sell/responses/ai/settings', modelPrice(0.8)) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.deepEqual(r.requests[0].body, { model: 'GPT-6 Luna' });
  assert.match(r.stderr, /GPT-6 Luna costs 0\.8 credits per "Epsimo AI Responses" thread of 25 replies, billed to the company owner/);
  assert.match(r.stderr, /Refusing to run without confirmation: This uses the Epsimo AI credits of your company owner: switch Epsimo AI Responses to GPT-6 Luna at 0\.8 credits per thread\. Re-run with --yes to confirm\./);
});

test('ai set --model --yes: sends the same body again with confirmCredits equal to the live price', async () => {
  const r = await run(['sell', 'responses', 'ai', 'set', '--model', 'GPT-6 Luna', '--yes'], {
    responder: route('PATCH', '/sell/responses/ai/settings', (q) => (q.body.confirmCredits === 0.8 ? ok({ ...SETTINGS, settings: { ...SETTINGS.settings, model: 'GPT-6 Luna' }, creditsPerThread: 0.8 }) : modelPrice(0.8))),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => q.body), [{ model: 'GPT-6 Luna' }, { model: 'GPT-6 Luna', confirmCredits: 0.8 }]);
  assert.ok(r.stdout.includes('Model: GPT-6 Luna'));
  assert.match(r.stderr, /Epsimo AI settings saved \(0\.8 credits per thread\)\./);
});

test('ai set --mode auto --yes: the estimate is shown, then confirmAutomatic: true; with a model change both confirmations are sent', async () => {
  let r = await run(['sell', 'responses', 'ai', 'set', '--mode', 'auto', '--yes'], {
    responder: route('PATCH', '/sell/responses/ai/settings', (q) => (q.body.confirmAutomatic === true ? ok(SETTINGS) : autoConfirm)),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => q.body), [{ mode: 'auto' }, { mode: 'auto', confirmAutomatic: true }]);
  assert.match(r.stderr, /Automatic: Epsimo AI reads new replies by itself with GPT-6\.1 Terra at 0\.5 credits per thread of 25 replies, up to 5 credits a day, billed to the company owner\./);
  assert.match(r.stderr, /Estimate from the last 7 days: About 40 replies a day: about 0\.8 credits a day\./);

  r = await run(['sell', 'responses', 'ai', 'set', '--mode', 'auto', '--model', 'GPT-6 Luna', '--yes'], {
    responder: route('PATCH', '/sell/responses/ai/settings', (q) => {
      if (q.body.confirmCredits !== 0.8) return modelPrice(0.8);
      return q.body.confirmAutomatic === true ? ok(SETTINGS) : autoConfirm;
    }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => q.body), [
    { mode: 'auto', model: 'GPT-6 Luna' },
    { mode: 'auto', model: 'GPT-6 Luna', confirmCredits: 0.8 },
    { mode: 'auto', model: 'GPT-6 Luna', confirmCredits: 0.8, confirmAutomatic: true },
  ]);
});

test('ai set --mode auto without --yes and without a terminal refuses after the first answer', async () => {
  const r = await run(['sell', 'responses', 'ai', 'set', '--mode', 'auto'], { responder: route('PATCH', '/sell/responses/ai/settings', autoConfirm) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /Refusing to run without confirmation: This uses the Epsimo AI credits of your company owner: turn on Automatic \(up to 5 credits a day\)/);
});

test('ai set --yes: a price that went up after the confirmation is not accepted; a lower one is sent again', async () => {
  let r = await run(['sell', 'responses', 'ai', 'set', '--model', 'GPT-6 Luna', '--yes'], {
    responder: route('PATCH', '/sell/responses/ai/settings', (q) => (q.body.confirmCredits === undefined ? modelPrice(0.5) : modelPrice(0.8))),
  });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 2);
  assert.match(r.stderr, /The price of GPT-6 Luna is now 0\.8 credits per thread, more than the 0\.5 credits accepted: nothing was saved/);
  assert.match(r.stderr, /Code: MODEL_PRICE_CONFIRMATION_REQUIRED/);

  r = await run(['sell', 'responses', 'ai', 'set', '--model', 'GPT-6 Luna', '--yes'], {
    responder: route('PATCH', '/sell/responses/ai/settings', (q) => {
      if (q.body.confirmCredits === undefined) return modelPrice(0.8);
      if (q.body.confirmCredits === 0.8) return modelPrice(0.5);
      return ok(SETTINGS);
    }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => q.body.confirmCredits), [undefined, 0.8, 0.5]);
  assert.match(r.stderr, /is now 0\.5 credits per thread \(not more than the 0\.8 credits accepted\): sending it again/);
});

test('ai set: --format json prints the final answer unchanged, or the refused 409 when it stops; refusals have hints', async () => {
  let r = await run(['--format', 'json', 'sell', 'responses', 'ai', 'set', '--model', 'GPT-6 Luna', '--yes'], {
    responder: route('PATCH', '/sell/responses/ai/settings', (q) => (q.body.confirmCredits === 0.8 ? ok(SETTINGS) : modelPrice(0.8))),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, SETTINGS);

  r = await run(['--format', 'json', 'sell', 'responses', 'ai', 'set', '--model', 'GPT-6 Luna'], { responder: route('PATCH', '/sell/responses/ai/settings', modelPrice(0.8)) });
  assert.equal(r.code, 1);
  const out = JSON.parse(r.stdout);
  assert.equal(out.code, 'MODEL_PRICE_CONFIRMATION_REQUIRED');
  assert.equal(out.details.creditsPerThread, 0.8);

  for (const [status, code, hint] of [
    [403, 'AUTOMATIC_NOT_AVAILABLE', /Automatic mode is not open to your company yet; nothing was priced or saved/],
    [403, 'ADMIN_ROLE_REQUIRED', /Only a company owner or admin can do this/],
    [400, 'MODEL_NOT_ALLOWED', /options\.models of: lgp --format json sell responses ai settings/],
    [409, 'SETTINGS_CHANGED', /Someone changed the Epsimo AI settings at the same time/],
  ]) {
    r = await run(['sell', 'responses', 'ai', 'set', '--mode', 'auto', '--yes'], { responder: route('PATCH', '/sell/responses/ai/settings', refused(status, code, `${code} message`)) });
    assert.equal(r.code, 1, code);
    assert.equal(r.requests.length, 1, code);
    assert.ok(r.stderr.includes(`Code: ${code}`), code);
    assert.match(r.stderr, hint, code);
  }
});

// ---------------------------------------------------------------------------
// ai usage
// ---------------------------------------------------------------------------

test('ai usage: GET /sell/responses/ai/usage; spend against the cap, tests used, reset time; cap reached message; json', async () => {
  const usage = { mode: 'auto', usage: { ...SETTINGS.usage } };
  let r = await run(['sell', 'responses', 'ai', 'usage'], { responder: route('GET', '/sell/responses/ai/usage', ok(usage)) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].url, `${A}/sell/responses/ai/usage`);
  for (const s of ['Mode: Automatic', 'Automatic today (2026-12-21): 1.5 of 5 credits, 3 threads', 'Free prompt tests today: 4 of 30', 'Resets at: 2026-12-22T00:00:00.000Z']) assert.ok(r.stdout.includes(s), s);

  const capped = { mode: 'auto', usage: { ...SETTINGS.usage, spentCredits: 5, text: '5 of 5 credits', capReached: true, message: 'Daily Epsimo AI limit reached (5 of 5 credits).' } };
  r = await run(['sell', 'responses', 'ai', 'usage'], { responder: route('GET', '/sell/responses/ai/usage', ok(capped)) });
  assert.ok(r.stdout.includes('Daily Epsimo AI limit reached (5 of 5 credits).'));

  r = await run(['--format', 'json', 'sell', 'responses', 'ai', 'usage'], { responder: route('GET', '/sell/responses/ai/usage', ok(usage)) });
  assert.deepEqual(JSON.parse(r.stdout).data, usage);
});

// ---------------------------------------------------------------------------
// ai prompts
// ---------------------------------------------------------------------------

test('ai prompts: GET without a query; active label and text, versions table, client overrides', async () => {
  const r = await run(['sell', 'responses', 'ai', 'prompts'], { responder: route('GET', '/sell/responses/ai/prompts', ok(PROMPTS)) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].url, `${A}/sell/responses/ai/prompts`);
  assert.ok(r.stdout.includes('Active instructions for the company: company:v4'));
  assert.ok(r.stdout.includes('ACTIVE_TEXT_SENTINEL'));
  for (const s of ['Version', 'Status', 'Based on', 'Notes', 'v4', 'active', VERSION, '2026-12-20 09:58', 'v3', 'Shorter', 'archived']) assert.ok(r.stdout.includes(s), s);
  assert.ok(r.stdout.includes(`Clients with their own instructions: ${CLIENT} (v2)`));
  assert.ok(!r.stdout.includes('DEFAULT_TEXT_SENTINEL'), 'the code default text is in the JSON answer only');
  assert.match(r.stderr, /Save a draft: lgp sell responses ai prompt-save --file <path>/);
});

test('ai prompts -c: clientId in the query; a client that uses the company instructions says so; bad --client sends nothing', async () => {
  let r = await run(['sell', 'responses', 'ai', 'prompts', '-c', CLIENT], {
    responder: route('GET', '/sell/responses/ai/prompts', ok({ ...PROMPTS, scope: 'client', clientId: CLIENT, versions: [], overrides: undefined })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].query.get('clientId'), CLIENT);
  assert.ok(r.stdout.includes(`Active instructions for client ${CLIENT}: company:v4 (from the company instructions)`));
  assert.ok(r.stdout.includes(`No saved version for client ${CLIENT}.`));
  assert.match(r.stderr, new RegExp(`prompt-save -c ${CLIENT} --file <path>`));

  for (const bad of ['__none__', 'a#b', ' ']) {
    r = await run(['sell', 'responses', 'ai', 'prompts', '-c', bad], { responder: route('GET', '/sell/responses/ai/prompts', ok(PROMPTS)) });
    assert.equal(r.code, 1, bad);
    assert.match(r.stderr, /--client must be a client id/, bad);
    assert.equal(r.requests.length, 0, bad);
  }

  r = await run(['--format', 'json', 'sell', 'responses', 'ai', 'prompts'], { responder: route('GET', '/sell/responses/ai/prompts', ok(PROMPTS)) });
  assert.deepEqual(JSON.parse(r.stdout).data, PROMPTS);
});

// ---------------------------------------------------------------------------
// ai prompt-save
// ---------------------------------------------------------------------------

const SAVED = { version: { id: VERSION, version: 5, status: 'draft', createdAt: '2026-12-21T10:00:00.000Z' } };

test('ai prompt-save --text: POST /sell/responses/ai/prompts with the text, notes and based-on version; prints the next steps', async () => {
  const r = await run(['sell', 'responses', 'ai', 'prompt-save', '--text', '  Our offer: X.\r\nBe brief.  ', '--notes', 'Shorter', '--based-on', '4'], {
    responder: route('POST', '/sell/responses/ai/prompts', ok(SAVED, 201)),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].method, 'POST');
  assert.deepEqual(r.requests[0].body, { text: 'Our offer: X.\nBe brief.', notes: 'Shorter', basedOnVersion: 4 });
  assert.ok(r.stdout.includes('draft'));
  assert.match(r.stderr, /Draft v5 saved for the company \(23 characters\)\. Nothing changes until it is activated\./);
  assert.match(r.stderr, new RegExp(`Test it \\(free\\): lgp sell responses ai test --version-id ${VERSION} --file <sample>`));
  assert.match(r.stderr, new RegExp(`Activate it: lgp sell responses ai prompt-activate ${VERSION}`));
});

test('ai prompt-save --file: reads UTF-8 (BOM removed, CRLF normalised) and sends clientId with -c', async () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'instructions.txt'), '\uFEFFOur offer: Atelier.\r\n- Reply within a day.\r\n');
  const r = await run(['sell', 'responses', 'ai', 'prompt-save', '--file', 'instructions.txt', '-c', CLIENT], { cwd: dir, responder: route('POST', '/sell/responses/ai/prompts', ok(SAVED, 201)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests[0].body, { clientId: CLIENT, text: 'Our offer: Atelier.\n- Reply within a day.' });
  assert.match(r.stderr, new RegExp(`Draft v5 saved for client ${CLIENT}`));
  assert.match(r.stderr, new RegExp(`prompt-activate ${VERSION} -c ${CLIENT}`));
});

test('ai prompt-save: the 4,000-character limit (after trimming) and the other flags are checked before any request', async () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'exact.txt'), `${'x'.repeat(4000)}\r\n\r\n`);
  writeFileSync(join(dir, 'long.txt'), 'y'.repeat(4001));
  writeFileSync(join(dir, 'crlf.txt'), 'a\r\n'.repeat(1500).trim());
  writeFileSync(join(dir, 'empty.txt'), ' \r\n ');
  const respond = route('POST', '/sell/responses/ai/prompts', ok(SAVED, 201));

  let r = await run(['sell', 'responses', 'ai', 'prompt-save', '--file', 'exact.txt'], { cwd: dir, responder: respond });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].body.text.length, 4000);
  // 1,500 lines of "a\r\n" are 4,498 characters on disk and 2,999 once the line ends are normalised.
  r = await run(['sell', 'responses', 'ai', 'prompt-save', '--file', 'crlf.txt'], { cwd: dir, responder: respond });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].body.text.length, 2999);

  for (const [args, msg] of [
    [['--file', 'long.txt'], /The instructions are 4,001 characters; Epsimo AI instructions are limited to 4,000\./],
    [['--text', 'z'.repeat(4001)], /The instructions are 4,001 characters/],
    [[], /Give the instructions with --text <text> or --file <path>\./],
    [['--text', 'a', '--file', 'exact.txt'], /Use --text or --file, not both\./],
    [['--file', 'empty.txt'], /--file empty\.txt is empty\./],
    [['--text', '   '], /--text is empty\./],
    [['--file', 'missing.txt'], /Cannot read --file missing\.txt/],
    [['--text', 'a', '--notes', 'n'.repeat(501)], /--notes is limited to 500 characters\./],
    [['--text', 'a', '--based-on', '0'], /--based-on must be a version number/],
    [['--text', 'a', '-c', '__none__'], /--client must be a client id/],
  ]) {
    r = await run(['sell', 'responses', 'ai', 'prompt-save', ...args], { cwd: dir, responder: respond });
    assert.equal(r.code, 1, args.join(' ').slice(0, 60));
    assert.match(r.stderr, msg, args.join(' ').slice(0, 60));
    assert.equal(r.requests.length, 0, args.join(' ').slice(0, 60));
  }
});

test('ai prompt-save: --format json passes the 201 answer through; server refusals have hints', async () => {
  let r = await run(['--format', 'json', 'sell', 'responses', 'ai', 'prompt-save', '--text', 'Be brief.'], { responder: route('POST', '/sell/responses/ai/prompts', ok(SAVED, 201)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, SAVED);
  assert.equal(r.stderr, '');

  for (const [status, code, hint] of [
    [403, 'ADMIN_ROLE_REQUIRED', /use a key created by an owner or admin/],
    [400, 'PROMPT_TEXT_TOO_LONG', /limited to 4,000 characters/],
    [409, 'PROMPT_VERSION_CONFLICT', /Read them again with `lgp sell responses ai prompts`/],
  ]) {
    r = await run(['sell', 'responses', 'ai', 'prompt-save', '--text', 'Be brief.'], { responder: route('POST', '/sell/responses/ai/prompts', refused(status, code, `${code} message`)) });
    assert.equal(r.code, 1, code);
    assert.ok(r.stderr.includes(`Code: ${code}`), code);
    assert.match(r.stderr, hint, code);
  }
});

// ---------------------------------------------------------------------------
// ai prompt-activate, ai prompt-reset
// ---------------------------------------------------------------------------

test('ai prompt-activate: asks first (refuses without a terminal), --yes sends { versionId } or { clientId, versionId }', async () => {
  const answer = ok({ changed: true, active: { versionId: VERSION, version: 5, label: 'company:v5' } });
  let r = await run(['sell', 'responses', 'ai', 'prompt-activate', VERSION], { responder: route('POST', '/sell/responses/ai/prompts/activate', answer) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  assert.match(r.stderr, new RegExp(`Refusing to run without confirmation: Activate Epsimo AI instructions ${VERSION} for the company: every later analysis uses them`));

  r = await run(['sell', 'responses', 'ai', 'prompt-activate', VERSION, '--yes'], { responder: route('POST', '/sell/responses/ai/prompts/activate', answer) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].method, 'POST');
  assert.deepEqual(r.requests[0].body, { versionId: VERSION });
  assert.match(r.stderr, /Active instructions for the company: company:v5\./);

  r = await run(['sell', 'responses', 'ai', 'prompt-activate', VERSION, '-c', CLIENT, '--yes'], {
    responder: route('POST', '/sell/responses/ai/prompts/activate', ok({ changed: false, active: { versionId: VERSION, version: 2, label: 'client:v2' } })),
  });
  assert.deepEqual(r.requests[0].body, { clientId: CLIENT, versionId: VERSION });
  assert.match(r.stderr, new RegExp(`Not changed: client:v2 was already active for client ${CLIENT}\\.`));
});

test('ai prompt-activate: a bad version id sends nothing; PROMPT_VERSION_NOT_FOUND has a hint; json passes through', async () => {
  let r = await run(['sell', 'responses', 'ai', 'prompt-activate', 'v5', '--yes'], { responder: () => ok({}) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /The version id is 8 to 64 letters, digits or hyphens/);
  assert.equal(r.requests.length, 0);

  r = await run(['sell', 'responses', 'ai', 'prompt-activate', VERSION, '--yes'], { responder: route('POST', '/sell/responses/ai/prompts/activate', refused(404, 'PROMPT_VERSION_NOT_FOUND', 'The instruction version was not found')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /List them with: lgp sell responses ai prompts \[--client <id>\]/);

  const answer = { changed: true, active: { versionId: VERSION, version: 5, label: 'company:v5' } };
  r = await run(['--format', 'json', 'sell', 'responses', 'ai', 'prompt-activate', VERSION, '--yes'], { responder: route('POST', '/sell/responses/ai/prompts/activate', ok(answer)) });
  assert.deepEqual(JSON.parse(r.stdout).data, answer);
});

test('ai prompt-reset: asks first; --yes sends {} for the company and { clientId } for a client', async () => {
  let r = await run(['sell', 'responses', 'ai', 'prompt-reset'], { responder: route('POST', '/sell/responses/ai/prompts/reset', ok({})) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  assert.match(r.stderr, /Refusing to run without confirmation: Reset the company's Epsimo AI instructions to the code default/);

  r = await run(['sell', 'responses', 'ai', 'prompt-reset', '--yes'], { responder: route('POST', '/sell/responses/ai/prompts/reset', ok({ changed: true, active: { versionId: null, version: null, label: 'default' } })) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests[0].body, {});
  assert.match(r.stderr, /The company now uses the code default \(default\)\. Saved versions are kept/);

  r = await run(['sell', 'responses', 'ai', 'prompt-reset', '-c', CLIENT, '--yes'], { responder: route('POST', '/sell/responses/ai/prompts/reset', ok({ changed: false, active: { versionId: null, version: null, label: 'none' } })) });
  assert.deepEqual(r.requests[0].body, { clientId: CLIENT });
  assert.match(r.stderr, new RegExp(`Not changed: client ${CLIENT} already had no own instructions\\.`));
});

// ---------------------------------------------------------------------------
// ai test
// ---------------------------------------------------------------------------

test('ai test --text: POST /sell/responses/ai/test; what Epsimo AI read and what it would apply or suggest; nothing written', async () => {
  const r = await run(['sell', 'responses', 'ai', 'test', '--text', 'Can we meet next week?', '--subject', 'Re: demo'], { responder: route('POST', '/sell/responses/ai/test', ok(TEST_ANSWER)) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.deepEqual(r.requests[0].body, { text: 'Can we meet next week?', subject: 'Re: demo' });
  for (const s of [
    'Instructions draft: readable answer',
    'Read: intent meeting_request (confidence 0.92), sentiment positive, language en',
    'Summary: Wants a demo next week',
    'Objections: timing',
    'Meeting requested: 2026-12-29T10:00',
    'Next step: book_meeting',
    'Would apply: set_status (status=needs_reply)',
    'Would suggest: draft_reply, stage (stage=meeting_booked)',
    'Dropped from the answer: 0 items, 1 field, 0 actions',
  ]) assert.ok(r.stdout.includes(s), s);
  assert.match(r.stderr, /Free test with GPT-6\.1 Terra \(1 test of the 30 a day\)\. Nothing was written to the conversation, lead, CRM or alerts\./);
  assert.doesNotMatch(r.stderr, /written by an outside person/);
});

test('ai test: --file sample, --instructions-file (normalised), --version-id, --compare, --conversation and -c in the body', async () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'sample.txt'), '\uFEFFHello,\r\nnot before March.\r\n');
  writeFileSync(join(dir, 'draft.txt'), 'Our offer: X.\r\nBe brief.\r\n');
  const respond = route('POST', '/sell/responses/ai/test', ok({ ...TEST_ANSWER, results: [TEST_ANSWER.results[0], { ...TEST_ANSWER.results[0], prompt: 'company:v4', optOut: true, item: null, readable: false, wouldApply: [], wouldSuggest: [] }] }));

  let r = await run(['sell', 'responses', 'ai', 'test', '--file', 'sample.txt', '--instructions-file', 'draft.txt', '--compare', '-c', CLIENT], { cwd: dir, responder: respond });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests[0].body, { text: 'Hello,\r\nnot before March.\r\n', instructions: 'Our offer: X.\nBe brief.', compare: true, clientId: CLIENT });
  assert.ok(r.stdout.includes('Instructions company:v4: unreadable answer (nothing would be applied)'));
  assert.ok(r.stdout.includes('Unsubscribe request: the contact would be opted out'));
  assert.ok(r.stdout.includes('Would apply: nothing'));
  assert.match(r.stderr, /\(2 tests of the 30 a day\)/);

  r = await run(['sell', 'responses', 'ai', 'test', '--conversation', CONV, '--version-id', VERSION], { responder: route('POST', '/sell/responses/ai/test', ok(TEST_ANSWER)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests[0].body, { conversationId: CONV, versionId: VERSION });
  assert.match(r.stderr, /the sample was written by an outside person/);

  r = await run(['sell', 'responses', 'ai', 'test', '--text', 'Hi', '--instructions', '  Be brief.\r\n'], { responder: route('POST', '/sell/responses/ai/test', ok(TEST_ANSWER)) });
  assert.deepEqual(r.requests[0].body, { text: 'Hi', instructions: 'Be brief.' });
});

test('ai test: samples, instructions and their 4,000-character limits are checked before any request', async () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'long-sample.txt'), 's'.repeat(4001));
  writeFileSync(join(dir, 'long-draft.txt'), 'd'.repeat(4001));
  writeFileSync(join(dir, 'ok.txt'), 'Hello');
  for (const [args, msg] of [
    [[], /Give a sample message with --text or --file, or a stored reply with --conversation <id>\./],
    [['--text', 'a', '--conversation', CONV], /Give one sample: --text, --file or --conversation\./],
    [['--text', 'a', '--file', 'ok.txt'], /Give one sample/],
    [['--text', 's'.repeat(4001)], /The sample message is 4,001 characters; it is limited to 4,000\./],
    [['--file', 'long-sample.txt'], /The sample message is 4,001 characters/],
    [['--text', 'a', '--instructions', 'i'.repeat(4001)], /The instructions are 4,001 characters/],
    [['--text', 'a', '--instructions-file', 'long-draft.txt'], /The instructions are 4,001 characters/],
    [['--text', 'a', '--instructions', 'x', '--instructions-file', 'ok.txt'], /Use --instructions or --instructions-file, not both\./],
    [['--text', 'a', '--instructions', 'x', '--version-id', VERSION], /Use --instructions \(or --instructions-file\) or --version-id, not both\./],
    [['--text', 'a', '--version-id', 'v4'], /--version-id is a version id/],
    [['--text', 'a', '--compare'], /--compare runs other instructions next to the active ones/],
    [['--conversation', CONV, '--subject', 'Re'], /--subject goes with a pasted sample/],
    [['--text', 'a', '--subject', 'S'.repeat(201)], /--subject is limited to 200 characters\./],
    [['--conversation', ' '], /--conversation is empty\./],
  ]) {
    const r = await run(['sell', 'responses', 'ai', 'test', ...args], { cwd: dir, responder: route('POST', '/sell/responses/ai/test', ok(TEST_ANSWER)) });
    assert.equal(r.code, 1, args.join(' ').slice(0, 60));
    assert.match(r.stderr, msg, args.join(' ').slice(0, 60));
    assert.equal(r.requests.length, 0, args.join(' ').slice(0, 60));
  }
  // Exactly 4,000 characters is sent.
  const r = await run(['sell', 'responses', 'ai', 'test', '--text', 's'.repeat(4000)], { responder: route('POST', '/sell/responses/ai/test', ok(TEST_ANSWER)) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].body.text.length, 4000);
});

test('ai test: PROMPT_TEST_LIMIT, NO_REPLY_TEXT and ADMIN_ROLE_REQUIRED exit 1 with hints; json passes the answer through', async () => {
  let r = await run(['sell', 'responses', 'ai', 'test', '--text', 'Hi'], {
    responder: route('POST', '/sell/responses/ai/test', refused(429, 'PROMPT_TEST_LIMIT', "You have used today's 30 free prompt tests.", { limit: 30, resetAt: '2026-12-22T00:00:00.000Z' })),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /used up for today \(30 a day, shared with the autopilot step tests\); they reset at 2026-12-22T00:00:00\.000Z/);

  r = await run(['sell', 'responses', 'ai', 'test', '--conversation', CONV], { responder: route('POST', '/sell/responses/ai/test', refused(409, 'NO_REPLY_TEXT', 'This conversation has no reply text to test on.')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /paste a sample with --text or --file/);

  r = await run(['sell', 'responses', 'ai', 'test', '--text', 'Hi'], { responder: route('POST', '/sell/responses/ai/test', refused(403, 'ADMIN_ROLE_REQUIRED', 'Only an owner or admin of your company can test Epsimo AI instructions.')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /use a key created by an owner or admin/);

  r = await run(['--format', 'json', 'sell', 'responses', 'ai', 'test', '--text', 'Hi'], { responder: route('POST', '/sell/responses/ai/test', ok(TEST_ANSWER)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, TEST_ANSWER);
  assert.equal(r.stderr, '');
});

// ---------------------------------------------------------------------------
// action, action-dismiss, action-undo
// ---------------------------------------------------------------------------

const applied = (type, state = 'applied', params = { status: 'closed' }) => ok({ action: { id: 'a1', type, params, state, by: 'sub-1', at: '2026-12-21T10:00:00.000Z' } });

test('action: POST .../actions/{actionId}/apply without a body; prints the action and how to undo it', async () => {
  const r = await run(['sell', 'responses', 'action', CONV, 'a1'], { responder: route('POST', `/sell/responses/${CONV}/actions/a1/apply`, applied('set_status')) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].method, 'POST');
  assert.equal(r.requests[0].rawBody, '');
  for (const s of ['set_status', 'applied', 'status=closed']) assert.ok(r.stdout.includes(s), s);
  assert.match(r.stderr, new RegExp(`Applied Epsimo AI action a1 \\(set_status\\) of conversation ${CONV}\\. Nothing was sent\\. Undo it with: lgp sell responses action-undo ${CONV} a1`));
});

test('action --completed and --assignee go in the body; a paid action says it cannot be undone', async () => {
  let r = await run(['sell', 'responses', 'action', CONV, 'a2', '--completed'], { responder: route('POST', `/sell/responses/${CONV}/actions/a2/apply`, applied('draft_reply', 'applied', {})) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests[0].body, { completed: true });
  assert.match(r.stderr, /\(draft_reply\).*Paid actions cannot be undone\./);

  r = await run(['sell', 'responses', 'action', CONV, 'a3', '--assignee', 'sub-2'], { responder: route('POST', `/sell/responses/${CONV}/actions/a3/apply`, applied('assign', 'applied', { memberRef: 'm1' })) });
  assert.deepEqual(r.requests[0].body, { assigneeSub: 'sub-2' });

  r = await run(['sell', 'responses', 'action', CONV, 'a3', '--assignee', 'not valid!'], { responder: () => ok({}) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
});

test('action: PAID_FLOW_REQUIRED points to the paid draft flow; ACTION_NOT_FOUND gets the Responses hint, not the LinkedIn one', async () => {
  let r = await run(['sell', 'responses', 'action', CONV, 'a2'], {
    responder: route('POST', `/sell/responses/${CONV}/actions/a2/apply`, refused(409, 'PAID_FLOW_REQUIRED', 'Run it first (the price is shown before anything is charged).', { action: 'draft_reply' })),
  });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes('Code: PAID_FLOW_REQUIRED'));
  assert.match(r.stderr, new RegExp(`A suggested reply is paid: run it first \\(it shows the price and asks\\): lgp sell responses draft ${CONV}`));
  assert.match(r.stderr, new RegExp(`lgp sell responses action ${CONV} a2 --completed`));

  r = await run(['sell', 'responses', 'action', CONV, 'a4'], {
    responder: route('POST', `/sell/responses/${CONV}/actions/a4/apply`, refused(409, 'PAID_FLOW_REQUIRED', 'Run it first.', { action: 'crm_note' })),
  });
  assert.match(r.stderr, /A CRM note or task is paid: add it from the conversation in the app/);

  r = await run(['sell', 'responses', 'action', CONV, 'a9'], { responder: route('POST', `/sell/responses/${CONV}/actions/a9/apply`, refused(404, 'ACTION_NOT_FOUND', 'This Epsimo AI action was not found')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, new RegExp(`No action a9 in the last Epsimo AI analysis of conversation ${CONV}\\. The action ids \\(a1, a2, \\.\\.\\.\\) are in ai\\.actions of: lgp --format json sell responses get ${CONV}`));
  assert.doesNotMatch(r.stderr, /LinkedIn queue/);

  for (const [status, code, hint] of [
    [409, 'ALERT_AUTOMATIC_ONLY', /Alerts are sent by the automatic Epsimo AI run only/],
    [409, 'ACTION_NOT_PENDING', /not waiting for a decision/],
    [409, 'CONVERSATION_OPTED_OUT', /This contact opted out/],
    [409, 'MEMBER_NOT_FOUND', /Member subs: lgp sell responses context/],
    [404, 'CONVERSATION_NOT_FOUND', /No such conversation in your company/],
    [403, 'VIEWER_READ_ONLY', /is a viewer/],
  ]) {
    r = await run(['sell', 'responses', 'action', CONV, 'a1'], { responder: route('POST', `/sell/responses/${CONV}/actions/a1/apply`, refused(status, code, `${code} message`)) });
    assert.equal(r.code, 1, code);
    assert.ok(r.stderr.includes(`${code} message`), code);
    assert.match(r.stderr, hint, code);
  }
});

test('action-dismiss and action-undo: POST .../dismiss|undo without a body; undo refusals have hints', async () => {
  let r = await run(['sell', 'responses', 'action-dismiss', CONV, 'a2'], { responder: route('POST', `/sell/responses/${CONV}/actions/a2/dismiss`, applied('draft_reply', 'dismissed', {})) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].method, 'POST');
  assert.equal(r.requests[0].rawBody, '');
  assert.match(r.stderr, new RegExp(`Dismissed Epsimo AI action a2 \\(draft_reply\\) of conversation ${CONV}\\. Nothing was sent\\.$`, 'm'));

  r = await run(['sell', 'responses', 'action-undo', CONV, 'a1'], { responder: route('POST', `/sell/responses/${CONV}/actions/a1/undo`, applied('snooze', 'undone', {})) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].path, `${A}/sell/responses/${CONV}/actions/a1/undo`);
  assert.equal(r.requests[0].rawBody, '');
  assert.ok(r.stdout.includes('undone'));
  assert.match(r.stderr, new RegExp(`Undid Epsimo AI action a1 \\(snooze\\) of conversation ${CONV}`));

  for (const [code, hint] of [
    ['USE_OPT_OUT_UNDO', /An opt-out is undone in the app, from the conversation, by a company owner or admin/],
    ['ACTION_NOT_UNDOABLE', /paid actions \(suggested reply, CRM note or task\) and Stage Meeting booked stay as they are/],
    ['ACTION_NOT_APPLIED', /Only an applied Epsimo AI action can be undone/],
    ['OPT_OUT_UNDO_ADMIN_ONLY', /Only a company owner or admin can take a lead out of Opted out/],
  ]) {
    r = await run(['sell', 'responses', 'action-undo', CONV, 'a1'], { responder: route('POST', `/sell/responses/${CONV}/actions/a1/undo`, refused(409, code, `${code} message`)) });
    assert.equal(r.code, 1, code);
    assert.match(r.stderr, hint, code);
  }
});

test('actions: bad action ids or a blank conversation id send nothing; ids are URL-encoded; json passes through', async () => {
  for (const args of [
    ['sell', 'responses', 'action', CONV, 'x1'],
    ['sell', 'responses', 'action-dismiss', CONV, 'a123'],
    ['sell', 'responses', 'action-undo', CONV, '1'],
    ['sell', 'responses', 'action', ' ', 'a1'],
    ['sell', 'responses', 'action-undo', CONV],
  ]) {
    const r = await run(args, { responder: () => ok({}) });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /The action id is a1, a2|conversation id|missing required argument/, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
  }
  let r = await run(['sell', 'responses', 'action-dismiss', 'a/b c', 'a1'], { responder: () => applied('assign', 'dismissed') });
  assert.equal(r.requests[0].path, `${A}/sell/responses/a%2Fb%20c/actions/a1/dismiss`);

  const answer = { action: { id: 'a1', type: 'set_status', params: { status: 'closed' }, state: 'applied', by: 'sub-1', at: '2026-12-21T10:00:00.000Z' } };
  r = await run(['--format', 'json', 'sell', 'responses', 'action', CONV, 'a1'], { responder: route('POST', `/sell/responses/${CONV}/actions/a1/apply`, ok(answer)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, answer);
  assert.equal(r.stderr, '');
});

// ---------------------------------------------------------------------------
// help, version
// ---------------------------------------------------------------------------

test('help: routes, rights, confirmations, limits and what stays in the app', async () => {
  const help = async (...args) => flat((await run([...args, '--help'])).stdout);
  let t = await help('sell', 'responses', 'ai', 'set');
  for (const s of ['PATCH /sell/responses/ai/settings', 'owner or admin', 'MODEL_PRICE_CONFIRMATION_REQUIRED', 'AUTO_CONFIRMATION_REQUIRED', 'AUTOMATIC_NOT_AVAILABLE', '--yes', 'without a terminal it refuses', 'stage=auto', 'Meeting booked is never automatic', '--action <type=mode>']) assert.ok(t.includes(s), s);
  t = await help('sell', 'responses', 'ai', 'settings');
  for (const s of ['GET /sell/responses/ai/settings', 'ADMIN_ROLE_REQUIRED', 'Nothing is sent to a prospect']) assert.ok(t.includes(s), s);
  t = await help('sell', 'responses', 'ai', 'usage');
  assert.ok(t.includes('GET /sell/responses/ai/usage'));
  t = await help('sell', 'responses', 'ai', 'prompts');
  for (const s of ['GET /sell/responses/ai/prompts[?clientId=]', 'default:3']) assert.ok(t.includes(s), s);
  t = await help('sell', 'responses', 'ai', 'prompt-save');
  for (const s of ['POST /sell/responses/ai/prompts', '--text <text>', '--file <path>', '4,000-character limit is checked before anything is sent']) assert.ok(t.includes(s), s);
  t = await help('sell', 'responses', 'ai', 'prompt-activate');
  for (const s of ['POST /sell/responses/ai/prompts/activate', 'The previous version is kept']) assert.ok(t.includes(s), s);
  t = await help('sell', 'responses', 'ai', 'prompt-reset');
  assert.ok(t.includes('POST /sell/responses/ai/prompts/reset'));
  t = await help('sell', 'responses', 'ai', 'test');
  for (const s of ['POST /sell/responses/ai/test', '30 tests per UTC day', 'PROMPT_TEST_LIMIT', '--conversation <id>', '--instructions-file <path>', '--version-id <versionId>', 'nothing is written']) assert.ok(t.includes(s), s);
  t = await help('sell', 'responses', 'action');
  for (const s of ['POST /sell/responses/{id}/actions/{actionId}/apply', 'PAID_FLOW_REQUIRED', 'lgp sell responses draft <conversationId>', '--completed', 'ALERT_AUTOMATIC_ONLY', 'VIEWER_READ_ONLY']) assert.ok(t.includes(s), s);
  t = await help('sell', 'responses', 'action-dismiss');
  assert.ok(t.includes('POST /sell/responses/{id}/actions/{actionId}/dismiss'));
  t = await help('sell', 'responses', 'action-undo');
  for (const s of ['POST /sell/responses/{id}/actions/{actionId}/undo', 'ACTION_NOT_UNDOABLE', 'USE_OPT_OUT_UNDO']) assert.ok(t.includes(s), s);
  t = await help('sell', 'responses');
  for (const s of ['ai', 'action', 'action-dismiss', 'action-undo', 'analysis settings, instructions and actions']) assert.ok(t.includes(s), s);
});

test('package version is 3.13.0 or later (3.14.0 keeps the 3.13.0 Responses Epsimo AI commands), the same in package-lock.json, the plugin and the skill', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.(1[3-9]|[2-9]\d|\d{3,})\.\d+\s*$/);
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')).version;
  assert.equal(r.stdout.trim(), version);
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf-8'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf-8')).version, version);
  assert.match(readFileSync(join(ROOT, 'skills', 'leadgenius-cli', 'SKILL.md'), 'utf-8'), new RegExp(`version: "${version.replace(/\./g, '\\.')}"`));
});
