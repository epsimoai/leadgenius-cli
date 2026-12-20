// lgp 3.12.0: Sell > Engagement autopilot (LeadGenius autopilot design decision 26: read, pause
// and resume only), against a local mock server:
//   lgp sell autopilot runs list [--scope mine|company]                 GET  /sell/autopilot/runs
//   lgp sell autopilot runs get <runId> [--tz <IANA>]                   GET  /sell/autopilot/runs/{id}
//   lgp sell autopilot leads list <runId> [--filter] [--page] [--tz]    GET  /sell/autopilot/runs/{id}/leads
//   lgp sell autopilot actions [--tz <IANA>]                            GET  /sell/autopilot/actions
//   lgp sell autopilot runs pause|resume <runId>                        POST /sell/autopilot/runs/{id}/pause|resume
//   lgp sell autopilot leads pause|resume <runId> <leadId>              POST /sell/autopilot/runs/{id}/leads/{leadId}/pause|resume
// Server behaviour: docs/automation-api/29_Sell_Autopilot.md of the LeadGenius repo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli', 'index.js');
const A = '/api/automation';
const RUN = '01JRUN00000000000000000001';
const RUN2 = '01JRUN00000000000000000002';
const CLIENT = '879a8585-fe6d-48b7-8648-d658153ea960';
const LEAD = '5b0e3c1a-2f4d-4e6b-9a8c-7d1e2f3a4b5c';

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
      const custom = respond && respond(entry);
      const out = custom ?? { body: { success: true, data: {} } };
      res.writeHead(out.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function run(args, { responder = null } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'lgp-3120-'));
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

const ok = (data) => ({ body: { success: true, data, requestId: 'req-1' } });
const refused = (status, code, error) => ({ status, body: { success: false, code, error, requestId: 'req-1' } });
const flat = (s) => s.replace(/\s+/g, ' ');

/** Answers one route (method + path) with `answer`, GET /clients with the client list, anything else 404. */
function route(method, path, answer, { clients = ok([{ client_id: CLIENT, clientName: 'Atelier Nord Group' }]) } = {}) {
  return (r) => {
    if (r.method === method && r.path === `${A}${path}`) return typeof answer === 'function' ? answer(r) : answer;
    if (r.method === 'GET' && r.path === `${A}/clients`) return clients;
    return refused(404, 'ROUTE_NOT_FOUND', `no mock for ${r.method} ${r.path}`);
  };
}

const RUN_ROW = {
  id: RUN, name: 'CTO France', clientId: CLIENT, mode: 'live', state: 'running', pausedReason: null,
  playbookName: 'LinkedIn first', playbookVersion: 3, linkedinProvider: 'unipile', hasMailbox: true,
  leadCount: 40, activeCount: 31, reviewLeft: 0, startedAt: '2026-12-21T09:00:00.000Z', pausedAt: null, mine: true,
};
const RUN_ROW2 = { ...RUN_ROW, id: RUN2, name: 'Simulation DACH', clientId: 'client-unknown', mode: 'simulation', state: 'paused', pausedReason: 'user', leadCount: 12, activeCount: 0, mine: false };

const RUNS = { scope: 'mine', runs: [RUN_ROW, RUN_ROW2], enabled: true, pausedAll: false, canStart: true, canManage: false, simulationRequired: false };

const SHEET = {
  run: RUN_ROW,
  columns: [
    { key: 'visit', kind: 'step', label: 'Profile visit', stepKind: 'visit', stepId: 'visit', letter: 'D' },
    { key: 'invite', kind: 'step', label: 'Invite', stepKind: 'invite', stepId: 'invite', letter: 'E' },
  ],
  counts: { all: 40, turn: 2, replied: 3, today: 9 },
  status: {
    linkedin: { invites: 7, dms: 4, lookups: 9, caps: { invites: 20, dms: 40, lookups: 60 } },
    emails: { sent: 5, cap: 30 },
    nextAction: { at: '2026-12-21T10:42:00.000Z', label: 'Invite', name: 'Claire Martin', autopilotLeadId: '9f2c', column: 'invite' },
    credits: { used: 3.5, cap: 20 },
  },
  companyPaused: false,
  canEdit: true,
  yourActions: [
    { autopilotLeadId: '9f2c', leadId: 'lead-1', name: 'Claire Martin', company: 'Atelier Nord', kind: 'reply', label: 'Reply', why: 'Asked for pricing', due: '2026-12-21T15:00:00.000Z', stepId: null, hasDraft: true },
  ],
  today: [{ id: 'act-1', at: '2026-12-21T09:12:00.000Z', leadId: 'lead-2', autopilotLeadId: '1a7b', name: 'Paul Durand', kind: 'sent', label: 'Connection invite', channel: 'linkedin', column: 'invite', cellState: 'done', done: true }],
  log: [],
  agenda: Array.from({ length: 12 }, (_, i) => ({
    day: '2026-12-22', at: `2026-12-22T${String(8 + i).padStart(2, '0')}:30:00.000Z`, autopilotLeadId: `ap-${i}`, leadId: `lead-${i}`,
    name: `Agenda Lead ${i}`, stepId: 'dm', label: 'LinkedIn message', state: 'planned', plannedBy: i === 0 ? 'user' : 'auto', editable: true,
  })),
  timeZone: 'Europe/Paris',
  generatedAt: '2026-12-21T09:30:00.000Z',
};

const LEAD_ROW = {
  id: '9f2c', leadId: LEAD, name: 'Claire Martin', title: 'CTO', company: 'Atelier Nord', country: 'France', score: 82, state: 'active', stop: null,
  cells: {
    visit: { state: 'done', at: '2026-12-21T09:05:00.000Z', code: null, hasDraft: false },
    dm: { state: 'your_turn', at: '2026-12-22T08:30:00.000Z', code: 'CELL_CODE_SENTINEL', plannedBy: 'auto', editable: true, hasDraft: true },
  },
  next: { kind: 'your_turn', label: 'Approve message', at: '2026-12-22T08:30:00.000Z', stepId: 'dm' },
  status: 'Active',
  yourTurn: { kind: 'approve', label: 'Approve message', why: 'Review the first messages of the run', due: '2026-12-22T08:30:00.000Z', stepId: 'dm', hasDraft: true },
  replied: false, actionToday: false, updatedAt: '2026-12-21T09:40:00.000Z',
};
const LEAD_ROW2 = { ...LEAD_ROW, id: '1a7b', leadId: 'lead-2', name: 'Paul Durand', company: 'Durand SA', state: 'ended', stop: 'replied', status: 'Stopped: replied', next: { kind: 'stopped', label: 'Stopped', at: null, stepId: null }, yourTurn: null };

const LEADS = { run: RUN_ROW, columns: SHEET.columns, rows: [LEAD_ROW, LEAD_ROW2], page: 1, pageCount: 3, pageSize: 50, filter: 'turn', counts: SHEET.counts, canEdit: true, timeZone: 'UTC', generatedAt: '2026-12-21T09:30:00.000Z' };

const ACTIONS = {
  items: [
    { autopilotLeadId: '9f2c', runId: RUN, runName: 'CTO France', runMode: 'live', leadId: LEAD, name: 'Claire Martin', company: 'Atelier Nord', kind: 'approve', label: 'Approve message', why: 'Review the first messages of the run', due: '2026-12-22T08:30:00.000Z', stepId: 'dm', stepKind: 'dm', channel: 'linkedin', hasDraft: true },
    { autopilotLeadId: '1a7b', runId: RUN2, runName: 'Simulation DACH', runMode: 'simulation', leadId: 'lead-2', name: 'Paul Durand', company: null, kind: 'call', label: 'Call', why: 'Call step of the playbook', due: '2026-12-21T23:30:00.000Z', stepId: 'call', stepKind: 'call', channel: 'call', hasDraft: false },
  ],
  count: 2,
  canEdit: true,
};

// ---------------------------------------------------------------------------
// runs list
// ---------------------------------------------------------------------------

test('runs list: GET /sell/autopilot/runs without scope, a table of id, name, client name, mode, state, leads, active, started', async () => {
  const r = await run(['sell', 'autopilot', 'runs', 'list'], { responder: route('GET', '/sell/autopilot/runs', ok(RUNS)) });
  assert.equal(r.code, 0, r.stderr);
  const call = r.requests.find((q) => q.path === `${A}/sell/autopilot/runs`);
  assert.equal(call.method, 'GET');
  assert.equal(call.url, `${A}/sell/autopilot/runs`);
  for (const col of ['Run id', 'Name', 'Client', 'Mode', 'State', 'Leads', 'Active', 'Started']) assert.ok(r.stdout.includes(col), col);
  for (const s of [RUN, RUN2, 'CTO France', 'Simulation DACH', 'Atelier Nord Group', 'client-unknown', 'live', 'simulation', 'running', 'paused (by a person)', '40', '31', '12', '2026-12-2']) {
    assert.ok(r.stdout.includes(s), s);
  }
  assert.ok(!r.stdout.includes(CLIENT), 'a known client shows its name, not its id');
  assert.match(r.stderr, /2 runs \(mine\): 1 running, 1 paused, 0 done\. Details: lgp sell autopilot runs get <runId>/);
});

test('runs list --scope company sends scope=company; company switches are printed; a bad --scope sends nothing', async () => {
  let r = await run(['sell', 'autopilot', 'runs', 'list', '--scope', 'company'], {
    responder: route('GET', '/sell/autopilot/runs', ok({ ...RUNS, scope: 'company', enabled: false, pausedAll: true, simulationRequired: true })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.find((q) => q.path === `${A}/sell/autopilot/runs`).query.get('scope'), 'company');
  assert.match(r.stderr, /2 runs \(company\)/);
  assert.match(r.stderr, /Autopilot is turned off for the company/);
  assert.match(r.stderr, /Pause all is on for the company: nothing is sent until an owner or admin clicks Resume all in the app/);
  assert.match(r.stderr, /Your next run must be a simulation/);

  r = await run(['sell', 'autopilot', 'runs', 'list', '--scope', 'everyone'], { responder: route('GET', '/sell/autopilot/runs', ok(RUNS)) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--scope must be one of mine, company\./);
  assert.equal(r.requests.length, 0);
});

test('runs list: the client id is shown when GET /clients fails; no runs says where to start one', async () => {
  let r = await run(['sell', 'autopilot', 'runs', 'list'], { responder: route('GET', '/sell/autopilot/runs', ok(RUNS), { clients: refused(503, 'X', 'down') }) });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes(CLIENT));

  r = await run(['sell', 'autopilot', 'runs', 'list'], { responder: route('GET', '/sell/autopilot/runs', ok({ ...RUNS, runs: [] })) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /No autopilot runs started by you\. Start one in the app: Sell > Engagement autopilot\./);
  assert.equal(r.requests.filter((q) => q.path === `${A}/clients`).length, 0);
});

test('runs list --format json prints the answer as is and reads no client names', async () => {
  const r = await run(['--format', 'json', 'sell', 'autopilot', 'runs', 'list'], { responder: route('GET', '/sell/autopilot/runs', ok(RUNS)) });
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.success, true);
  assert.deepEqual(out.data, RUNS);
  assert.equal(r.requests.length, 1);
});

// ---------------------------------------------------------------------------
// runs get
// ---------------------------------------------------------------------------

test('runs get --tz Europe/Paris: summary, status bar counters, Your actions count and the next 10 agenda items in that time zone', async () => {
  const r = await run(['sell', 'autopilot', 'runs', 'get', RUN, '--tz', 'Europe/Paris'], { responder: route('GET', `/sell/autopilot/runs/${RUN}`, ok(SHEET)) });
  assert.equal(r.code, 0, r.stderr);
  const call = r.requests.find((q) => q.path === `${A}/sell/autopilot/runs/${RUN}`);
  assert.equal(call.method, 'GET');
  assert.equal(call.query.get('tz'), 'Europe/Paris');
  const out = r.stdout;
  for (const s of [
    `Run: CTO France (${RUN})`,
    'Client: Atelier Nord Group',
    'Mode: live',
    'State: running',
    'Playbook: LinkedIn first v3',
    'Started: 2026-12-21 10:00',
    'Sheet: 40 leads (31 active), 2 your turn, 3 replied, 9 with an action today',
    'LinkedIn today: 7 of 20 invitations, 4 of 40 messages, 9 of 60 profile lookups',
    'Emails today: 5 of 30 sent by this run',
    "Credits today: 3.5 of 20 (the company's autopilot)",
    'Next action: Invite, Claire Martin, 2026-12-21 11:42',
    `Your actions: 1 (lgp sell autopilot leads list ${RUN} --filter turn)`,
    'Times in Europe/Paris.',
    'Next on the agenda (10 of 12):',
  ]) assert.ok(out.includes(s), s);
  for (const col of ['When', 'Lead', 'Step', 'State', 'Planned by']) assert.ok(out.includes(col), col);
  // 08:30Z is 09:30 in Paris; the first item was moved by a person, the others follow the playbook.
  assert.ok(out.includes('2026-12-22 09:30'));
  assert.ok(out.includes('a person'));
  assert.ok(out.includes('playbook'));
  assert.ok(out.includes('Agenda Lead 9'));
  assert.ok(!out.includes('Agenda Lead 10'), 'only the first 10 agenda items');
  assert.match(r.stderr, new RegExp(`Pause it with: lgp sell autopilot runs pause ${RUN}`));
});

test('runs get: another member\'s run (no LinkedIn counters, canEdit false), a paused run, Pause all on, review left', async () => {
  const sheet = {
    ...SHEET,
    run: { ...RUN_ROW, state: 'paused', pausedReason: 'company', pausedAt: '2026-12-21T12:00:00.000Z', reviewLeft: 4, mode: 'simulation' },
    status: { ...SHEET.status, linkedin: null, nextAction: null },
    yourActions: [],
    agenda: [],
    companyPaused: true,
    canEdit: false,
    timeZone: 'UTC',
  };
  const r = await run(['sell', 'autopilot', 'runs', 'get', RUN], { responder: route('GET', `/sell/autopilot/runs/${RUN}`, ok(sheet)) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.find((q) => q.path === `${A}/sell/autopilot/runs/${RUN}`).query.get('tz'), null);
  for (const s of [
    'Mode: simulation (messages are written, nothing is sent)',
    'State: paused (Pause all) since 2026-12-21 12:00',
    'LinkedIn today: not shown',
    'Next action: none planned',
    'Your actions: 0',
    'Review left: 4 automatic messages still to review in the app',
    'Pause all is on for the company',
    'Nothing planned on the agenda.',
    'Times in UTC.',
  ]) assert.ok(r.stdout.includes(s), s);
  assert.match(r.stderr, /You can read this run but not pause or resume it/);
});

test('runs get --format json passes the whole answer through', async () => {
  const r = await run(['--format', 'json', 'sell', 'autopilot', 'runs', 'get', RUN, '--tz', 'UTC'], { responder: route('GET', `/sell/autopilot/runs/${RUN}`, ok(SHEET)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, SHEET);
  assert.equal(r.requests.length, 1);
});

test('runs get: an unknown --tz is refused before any request; RUN_NOT_FOUND exits 1 with a hint', async () => {
  let r = await run(['sell', 'autopilot', 'runs', 'get', RUN, '--tz', 'Mars/Olympus_Mons'], { responder: route('GET', `/sell/autopilot/runs/${RUN}`, ok(SHEET)) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--tz must be an IANA time zone/);
  assert.equal(r.requests.length, 0);

  r = await run(['sell', 'autopilot', 'runs', 'get', 'nope'], { responder: route('GET', '/sell/autopilot/runs/nope', refused(404, 'RUN_NOT_FOUND', 'Run not found')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Run not found/);
  assert.match(r.stderr, /Code: RUN_NOT_FOUND/);
  assert.match(r.stderr, /No such autopilot run that the creator of this API key can see/);
  assert.match(r.stderr, /lgp sell autopilot runs list --scope company/);

  r = await run(['--format', 'json', 'sell', 'autopilot', 'runs', 'get', 'nope'], { responder: route('GET', '/sell/autopilot/runs/nope', refused(404, 'RUN_NOT_FOUND', 'Run not found')) });
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.stdout).code, 'RUN_NOT_FOUND');
});

test('run ids are URL-encoded in the path', async () => {
  const r = await run(['sell', 'autopilot', 'runs', 'get', 'a/b c'], { responder: () => ok(SHEET) });
  assert.equal(r.requests[0].path, `${A}/sell/autopilot/runs/a%2Fb%20c`);
});

// ---------------------------------------------------------------------------
// leads list
// ---------------------------------------------------------------------------

test('leads list: GET .../runs/{id}/leads with filter, page and tz; lead id, lead, company, next step, next date, state; no cells', async () => {
  const r = await run(['sell', 'autopilot', 'leads', 'list', RUN, '--filter', 'turn', '--page', '1', '--tz', 'America/New_York'], {
    responder: route('GET', `/sell/autopilot/runs/${RUN}/leads`, ok({ ...LEADS, timeZone: 'America/New_York' })),
  });
  assert.equal(r.code, 0, r.stderr);
  const call = r.requests[0];
  assert.equal(call.method, 'GET');
  assert.equal(call.path, `${A}/sell/autopilot/runs/${RUN}/leads`);
  assert.equal(call.query.get('filter'), 'turn');
  assert.equal(call.query.get('page'), '1');
  assert.equal(call.query.get('tz'), 'America/New_York');
  for (const col of ['Lead id', 'Lead', 'Company', 'Next step', 'Next date', 'State']) assert.ok(r.stdout.includes(col), col);
  // 08:30Z is 03:30 in New York.
  for (const s of [LEAD, 'Claire Martin', 'Atelier Nord', 'Approve message', '2026-12-22 03:30', 'Active', 'Paul Durand', 'Stopped: replied']) assert.ok(r.stdout.includes(s), s);
  for (const s of ['CELL_CODE_SENTINEL', 'CTO', 'France', '82']) assert.ok(!r.stdout.includes(s), `${s} is not printed`);
  assert.match(r.stderr, /Page 1 of 3 \(your turn\): 40 leads, 2 your turn, 3 replied, 9 with an action today\. Times in America\/New_York\. Next page: --page 2/);
  assert.equal(r.requests.filter((q) => q.path === `${A}/clients`).length, 0);
});

test('leads list: no flags sends no query; bad --filter, --page or --tz send nothing', async () => {
  let r = await run(['sell', 'autopilot', 'leads', 'list', RUN], { responder: route('GET', `/sell/autopilot/runs/${RUN}/leads`, ok({ ...LEADS, filter: 'all', pageCount: 1 })) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].url, `${A}/sell/autopilot/runs/${RUN}/leads`);
  assert.match(r.stderr, /Page 1 of 1 \(all leads\)/);
  assert.doesNotMatch(r.stderr, /Next page/);

  for (const [args, msg] of [
    [['--filter', 'mine'], /--filter must be one of all, turn, replied, today\./],
    [['--page', '0'], /--page must be a whole number from 1 to 10000\./],
    [['--page', 'two'], /--page must be a whole number/],
    [['--tz', 'Paris'], /--tz must be an IANA time zone/],
  ]) {
    r = await run(['sell', 'autopilot', 'leads', 'list', RUN, ...args], { responder: route('GET', `/sell/autopilot/runs/${RUN}/leads`, ok(LEADS)) });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, msg, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
  }
});

test('leads list --format json passes the answer through; an empty page says so', async () => {
  let r = await run(['--format', 'json', 'sell', 'autopilot', 'leads', 'list', RUN], { responder: route('GET', `/sell/autopilot/runs/${RUN}/leads`, ok(LEADS)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, LEADS);

  r = await run(['sell', 'autopilot', 'leads', 'list', RUN, '--filter', 'replied'], {
    responder: route('GET', `/sell/autopilot/runs/${RUN}/leads`, ok({ ...LEADS, rows: [], filter: 'replied', pageCount: 1, counts: { all: 40, turn: 2, replied: 0, today: 9 } })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /No leads \(replied\): 40 leads, 2 your turn, 0 replied/);
  assert.equal(r.stdout.trim(), '');
});

// ---------------------------------------------------------------------------
// actions
// ---------------------------------------------------------------------------

test('actions: GET /sell/autopilot/actions with tz; lead, action, why, due, run; drafts are flagged, never printed', async () => {
  const r = await run(['sell', 'autopilot', 'actions', '--tz', 'Europe/Paris'], { responder: route('GET', '/sell/autopilot/actions', ok(ACTIONS)) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].method, 'GET');
  assert.equal(r.requests[0].query.get('tz'), 'Europe/Paris');
  for (const col of ['Lead', 'Action', 'Why', 'Due', 'Run']) assert.ok(r.stdout.includes(col), col);
  // 23:30Z on the 21st is 00:30 on the 22nd in Paris.
  for (const s of ['Claire Martin (Atelier Nord)', 'Approve message (draft waiting)', 'Review the first messages of the run', '2026-12-22 09:30', 'CTO France', 'Paul Durand', 'Call', '2026-12-22 00:30', 'Simulation DACH']) {
    assert.ok(r.stdout.includes(s), s);
  }
  assert.ok(!r.stdout.includes('Paul Durand ('), 'no company, no brackets');
  assert.match(r.stderr, /2 actions waiting for you\. Times in Europe\/Paris\. Approve, Mark as done and Skip in the app: Sell > Engagement autopilot > Your actions\./);
});

test('actions: no tz sends none and prints UTC times; nothing waiting says so; json passes through', async () => {
  let r = await run(['sell', 'autopilot', 'actions'], { responder: route('GET', '/sell/autopilot/actions', ok(ACTIONS)) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].url, `${A}/sell/autopilot/actions`);
  assert.ok(r.stdout.includes('2026-12-22 08:30'));
  assert.match(r.stderr, /Times in UTC/);

  r = await run(['sell', 'autopilot', 'actions'], { responder: route('GET', '/sell/autopilot/actions', ok({ items: [], count: 0, canEdit: true })) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /Nothing waits for you in your autopilot runs\./);

  r = await run(['--format', 'json', 'sell', 'autopilot', 'actions'], { responder: route('GET', '/sell/autopilot/actions', ok(ACTIONS)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, ACTIONS);

  r = await run(['sell', 'autopilot', 'actions'], { responder: route('GET', '/sell/autopilot/actions', refused(401, 'AUTH_INVALID', 'Invalid API key')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Invalid API key/);
  assert.match(r.stderr, /The API key was refused/);
});

// ---------------------------------------------------------------------------
// pause and resume
// ---------------------------------------------------------------------------

test('runs pause: POST .../runs/{id}/pause without a body; cancelled count; an already paused run is unchanged', async () => {
  let r = await run(['sell', 'autopilot', 'runs', 'pause', RUN], {
    responder: route('POST', `/sell/autopilot/runs/${RUN}/pause`, ok({ cancelled: 3, run: { ...RUN_ROW, state: 'paused', pausedReason: 'user' } })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].method, 'POST');
  assert.equal(r.requests[0].path, `${A}/sell/autopilot/runs/${RUN}/pause`);
  assert.equal(r.requests[0].rawBody, '');
  assert.ok(r.stdout.includes('paused (by a person)'));
  assert.match(r.stderr, new RegExp(`Paused run "CTO France": 3 queued sends cancelled\\. Replies are still recorded\\. Resume it with: lgp sell autopilot runs resume ${RUN}`));

  r = await run(['sell', 'autopilot', 'runs', 'pause', RUN], {
    responder: route('POST', `/sell/autopilot/runs/${RUN}/pause`, ok({ unchanged: true, run: { ...RUN_ROW, state: 'paused', pausedReason: 'user' } })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /Not changed: run "CTO France" is already paused\./);
});

test('runs resume: replanned count; RUN_DONE, AUTOPILOT_PAUSED_ALL, NOT_RUN_OWNER and VIEWER_READ_ONLY exit 1 with hints', async () => {
  let r = await run(['sell', 'autopilot', 'runs', 'resume', RUN], {
    responder: route('POST', `/sell/autopilot/runs/${RUN}/resume`, ok({ replanned: 31, run: { id: RUN, state: 'running', pausedReason: null } })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].method, 'POST');
  assert.equal(r.requests[0].path, `${A}/sell/autopilot/runs/${RUN}/resume`);
  assert.match(r.stderr, new RegExp(`Resumed run ${RUN}: 31 active leads planned again at the next sweep\\.`));

  r = await run(['sell', 'autopilot', 'runs', 'resume', RUN], { responder: route('POST', `/sell/autopilot/runs/${RUN}/resume`, ok({ unchanged: true, run: RUN_ROW })) });
  assert.match(r.stderr, /Not changed: run "CTO France" is already running\./);

  for (const [verb, status, code, error, hint] of [
    ['resume', 409, 'AUTOPILOT_PAUSED_ALL', 'Autopilot is paused for your company. An owner or admin can resume it.', /clicks Resume all in the app/],
    ['pause', 409, 'RUN_DONE', 'This run has ended', /can no longer be paused or resumed/],
    ['pause', 403, 'NOT_RUN_OWNER', 'Only the member who started this run, or an owner or admin, can change it', /Use a key created by one of them/],
    ['resume', 403, 'VIEWER_READ_ONLY', 'Viewers cannot change this', /is a viewer/],
    ['pause', 409, 'RUN_CHANGED', 'The run changed meanwhile. Reload the sheet.', /Read it again with `lgp sell autopilot runs get <runId>`/],
    ['pause', 403, 'INSUFFICIENT_PERMISSIONS', 'This key cannot write', /access level is too low/],
  ]) {
    r = await run(['sell', 'autopilot', 'runs', verb, RUN], { responder: route('POST', `/sell/autopilot/runs/${RUN}/${verb}`, refused(status, code, error)) });
    assert.equal(r.code, 1, code);
    assert.ok(r.stderr.includes(error), code);
    assert.ok(r.stderr.includes(`Code: ${code}`), code);
    assert.match(r.stderr, hint, code);
  }
});

test('runs pause --format json prints the answer as is', async () => {
  const answer = { cancelled: 0, run: { ...RUN_ROW, state: 'paused', pausedReason: 'user' } };
  const r = await run(['--format', 'json', 'sell', 'autopilot', 'runs', 'pause', RUN], { responder: route('POST', `/sell/autopilot/runs/${RUN}/pause`, ok(answer)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, answer);
  assert.equal(r.stderr, '');
});

test('leads pause and resume: POST .../runs/{id}/leads/{leadId}/pause|resume without a body', async () => {
  let r = await run(['sell', 'autopilot', 'leads', 'pause', RUN, LEAD], {
    responder: route('POST', `/sell/autopilot/runs/${RUN}/leads/${LEAD}/pause`, ok({ cancelled: 1, lead: { autopilotLeadId: '9f2c', leadId: LEAD, runId: RUN, state: 'paused' } })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].method, 'POST');
  assert.equal(r.requests[0].rawBody, '');
  assert.ok(r.stdout.includes('paused'));
  assert.match(r.stderr, new RegExp(`Paused lead ${LEAD} in run ${RUN}: 1 queued send cancelled\\. Resume it with: lgp sell autopilot leads resume ${RUN} ${LEAD}`));

  r = await run(['sell', 'autopilot', 'leads', 'resume', RUN, LEAD], {
    responder: route('POST', `/sell/autopilot/runs/${RUN}/leads/${LEAD}/resume`, ok({ lead: { autopilotLeadId: '9f2c', leadId: LEAD, runId: RUN, state: 'active' } })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].path, `${A}/sell/autopilot/runs/${RUN}/leads/${LEAD}/resume`);
  assert.match(r.stderr, new RegExp(`Resumed lead ${LEAD} in run ${RUN}: autopilot plans its next step at the next sweep\\.`));

  r = await run(['sell', 'autopilot', 'leads', 'resume', RUN, LEAD], {
    responder: route('POST', `/sell/autopilot/runs/${RUN}/leads/${LEAD}/resume`, ok({ unchanged: true, lead: { leadId: LEAD, runId: RUN, state: 'active' } })),
  });
  assert.match(r.stderr, new RegExp(`Not changed: lead ${LEAD} is already active in run ${RUN}\\.`));
});

test('leads pause and resume: LEAD_NOT_ACTIVE, LEAD_STOPPED, LEAD_NOT_FOUND and AUTOPILOT_LEAD_CHANGED exit 1 with hints', async () => {
  for (const [verb, status, code, hint] of [
    ['pause', 409, 'LEAD_NOT_ACTIVE', /Only an active lead can be paused/],
    ['resume', 409, 'LEAD_STOPPED', /it replied, opted out or ended/],
    ['pause', 404, 'LEAD_NOT_FOUND', new RegExp(`Not a lead of this run\\. Use a lead id of: lgp sell autopilot leads list ${RUN}`)],
    ['resume', 409, 'AUTOPILOT_LEAD_CHANGED', /The run or the lead changed during the call/],
    ['pause', 503, 'AUTOPILOT_UNAVAILABLE', /try again in a minute/],
  ]) {
    const r = await run(['sell', 'autopilot', 'leads', verb, RUN, LEAD], { responder: route('POST', `/sell/autopilot/runs/${RUN}/leads/${LEAD}/${verb}`, refused(status, code, `${code} message`)) });
    assert.equal(r.code, 1, code);
    assert.ok(r.stderr.includes(`${code} message`), code);
    assert.match(r.stderr, hint, code);
  }
});

test('pause and resume need their ids: a blank id or a missing lead id sends nothing', async () => {
  for (const args of [
    ['sell', 'autopilot', 'runs', 'pause', ' '],
    ['sell', 'autopilot', 'leads', 'pause', RUN, ' '],
    ['sell', 'autopilot', 'leads', 'resume', RUN],
  ]) {
    const r = await run(args, { responder: () => ok({}) });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /run id|lead id|missing required argument/, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
  }
});

// ---------------------------------------------------------------------------
// help, web-only, version
// ---------------------------------------------------------------------------

test('help: the routes, the rights and what stays in the app (starting runs, settings, playbooks, step assistants, approvals)', async () => {
  let r = await run(['sell', 'autopilot', 'runs', 'list', '--help']);
  assert.equal(r.code, 0);
  const text = flat(r.stdout);
  for (const s of ['--scope', 'GET /sell/autopilot/runs', 'starting a run', 'Playbook and autonomy', 'Pause all and Resume all', 'playbooks', 'step assistants', 'Approve, Mark as done and Skip', 'sends nothing']) {
    assert.ok(text.includes(s), s);
  }
  r = await run(['sell', 'autopilot', 'runs', 'resume', '--help']);
  for (const s of ['POST /sell/autopilot/runs/{id}/resume', 'NOT_RUN_OWNER', 'VIEWER_READ_ONLY', 'AUTOPILOT_PAUSED_ALL']) assert.ok(flat(r.stdout).includes(s), s);
  r = await run(['sell', 'autopilot', 'leads', 'resume', '--help']);
  for (const s of ['POST /sell/autopilot/runs/{id}/leads/{leadId}/resume', 'LEAD_STOPPED', 'Change date']) assert.ok(flat(r.stdout).includes(s), s);
  r = await run(['sell', 'autopilot', 'actions', '--help']);
  for (const s of ['GET /sell/autopilot/actions', '--tz', 'No draft text', 'Approve, Mark as done and Skip are in the app']) assert.ok(flat(r.stdout).includes(s), s);
  r = await run(['sell', '--help']);
  assert.match(r.stdout, /autopilot/);
});

test('package version is 3.12.0 or later (3.13.0 keeps the 3.12.0 autopilot commands), the same in package-lock.json, the plugin and the skill', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.(1[2-9]|[2-9]\d|\d{3,})\.\d+\s*$/);
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')).version;
  assert.equal(r.stdout.trim(), version);
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf-8'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf-8')).version, version);
  assert.match(readFileSync(join(ROOT, 'skills', 'leadgenius-cli', 'SKILL.md'), 'utf-8'), new RegExp(`version: "${version.replace(/\./g, '\\.')}"`));
});
