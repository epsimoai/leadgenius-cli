// lgp 3.14.0: Find leads with Epsimo AI (agent lead search) and the market territories, against a local mock server:
//   lgp leads agent-search start --icp <id> [-c] [--target] [--wait] [--yes]   POST /lead-generation/agent
//   lgp leads agent-search status <searchId> [--wait]                         GET  /lead-generation/agent/{searchId}
//   lgp territories list [-c]                                                 GET  /territories?client_id=
//   lgp companies list -c <client> --territory <id>                           GET  /companies?client_id=&territoryId=
// Server behaviour: docs/automation-api/13_Lead_Generation.md ("Find leads with Epsimo AI (agent search)") and
// docs/automation-api/04_Territory_Companies.md ("List Market Territories") of the LeadGenius repo.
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
const ICP = 'icp-42';
const CLIENT = 'client-a';
const SEARCH = 'als_7f3e2a';
const TERRITORY = 'mt-1';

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
  return mkdtempSync(join(tmpdir(), 'lgp-3140-'));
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

const ok = (data, status = 200, extra = {}) => ({ status, body: { success: true, data, requestId: 'req-1', ...extra } });
const refused = (status, code, error, details) => ({ status, body: { success: false, error, code, ...(details ? { details } : {}), requestId: 'req-1' } });
const flat = (s) => s.replace(/\s+/g, ' ');

/** Answers one route (method + path) with `answer`, anything else 404. */
function route(method, path, answer) {
  return (r, n) => {
    if (r.method === method && r.path === `${A}${path}`) return typeof answer === 'function' ? answer(r, n) : answer;
    return refused(404, 'ROUTE_NOT_FOUND', `no mock for ${r.method} ${r.path}`);
  };
}

const STARTED = { searchId: SEARCH, jobId: 'job-9', clientId: CLIENT, status: 'queued', resultsLink: `https://app.leadgenius.app/enriched-leads?client=${CLIENT}&search=${SEARCH}` };

function search(status, extra = {}) {
  return {
    searchId: SEARCH, mode: 'icp', icpId: ICP, clientId: CLIENT, target: 25, status, busy: status === 'queued' || status === 'running',
    stopReason: null, stopText: null, errorCode: null, errorMessage: null,
    counters: { saved: 2, merged: 1, rejected: 3, failed: 0, outsideCountries: 1 },
    criteria: { countries: ['France'] }, messages: [], resultsLink: STARTED.resultsLink,
    leads: [
      { id: 'l1', fullName: 'Ada Martin', title: 'CFO', companyName: 'Acme SA', country: 'France', email: 'ada@acme.fr', emailStatus: 'valid', linkedinUrl: 'https://linkedin.com/in/ada', sourceTool: 'apollo', outsideCountries: false },
      { id: 'l2', firstName: 'Bob', lastName: 'Stone', title: 'CEO', companyName: 'Beta GmbH', country: 'Germany', email: null, emailStatus: null, linkedinUrl: null, sourceTool: 'hunter', outsideCountries: true },
    ],
    leadsError: null,
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// leads agent-search start
// ---------------------------------------------------------------------------

test('agent-search start --yes: POST /lead-generation/agent with icpId, clientId and target; prints the search and the next command', async () => {
  const r = await run(['leads', 'agent-search', 'start', '--icp', ICP, '-c', CLIENT, '--target', '50', '--yes'], {
    responder: route('POST', '/lead-generation/agent', ok(STARTED)),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.deepEqual(r.requests[0].body, { icpId: ICP, clientId: CLIENT, target: 50 });
  assert.ok(r.stdout.includes(SEARCH));
  assert.ok(r.stdout.includes('job-9'));
  assert.match(r.stderr, new RegExp(`lgp leads agent-search status ${SEARCH} --wait`));
});

test('agent-search start: only the fields given (no clientId, no target without their flags)', async () => {
  const r = await run(['--format', 'json', 'leads', 'agent-search', 'start', '--icp', ICP, '--yes'], {
    responder: route('POST', '/lead-generation/agent', ok(STARTED)),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests[0].body, { icpId: ICP });
  assert.deepEqual(JSON.parse(r.stdout).data, STARTED);
  assert.equal(r.stderr, '');
});

test('agent-search start: paid, so it refuses without a terminal and without --yes, before any request', async () => {
  const r = await run(['leads', 'agent-search', 'start', '--icp', ICP, '-c', CLIENT]);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  assert.match(r.stderr, /Refusing to run without confirmation: This uses the Epsimo AI credits of your company owner: search 25 leads for ICP icp-42 in client client-a with Epsimo AI/);
  assert.match(r.stderr, /--yes/);
});

test('agent-search start: --target, --interval and --timeout are checked before any request; --icp is required', async () => {
  for (const [args, message] of [
    [['--target', '30'], /--target must be one of 10, 25, 50, 100/],
    [['--target', 'abc'], /--target must be one of 10, 25, 50, 100/],
    [['--interval', '0'], /--interval must be a positive number/],
    [['--timeout', '-1'], /--timeout must be a whole number from 1 to 86400/],
  ]) {
    const r = await run(['leads', 'agent-search', 'start', '--icp', ICP, '--yes', ...args]);
    assert.equal(r.code, 1, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
    assert.match(r.stderr, message, args.join(' '));
  }
  const r = await run(['leads', 'agent-search', 'start', '--yes']);
  assert.notEqual(r.code, 0);
  assert.equal(r.requests.length, 0);
  assert.match(r.stderr, /--icp/);
});

test('agent-search start: refusals print the server error and a hint (exit 1)', async () => {
  for (const [status, code, hint] of [
    [409, 'AGENT_TARGET_REQUIRED', /Epsimo AI project owner sets it up once/],
    [409, 'ICP_NOT_READY', /a country and a job title or seniority level/],
    [404, 'ICP_NOT_FOUND', /lgp tables list ICP/],
    [403, 'CLIENT_NOT_ACCESSIBLE', /leave out --client/],
    [503, 'AGENT_SEARCH_UNAVAILABLE', /Nothing was started/],
    [403, 'COMPANY_MISMATCH', /another company/],
  ]) {
    const r = await run(['leads', 'agent-search', 'start', '--icp', ICP, '--yes'], {
      responder: route('POST', '/lead-generation/agent', refused(status, code, `refused ${code}`)),
    });
    assert.equal(r.code, 1, code);
    assert.equal(r.requests.length, 1, code);
    assert.match(r.stdout + r.stderr, new RegExp(`refused ${code}`), code);
    assert.match(r.stderr, hint, code);
    assert.doesNotMatch(r.stderr, /agent-search status/, code);
  }
});

test('agent-search start --wait: reads the search until it is no longer queued or running, then prints it', async () => {
  let reads = 0;
  const responder = (r) => {
    if (r.method === 'POST' && r.path === `${A}/lead-generation/agent`) return ok(STARTED);
    if (r.method === 'GET' && r.path === `${A}/lead-generation/agent/${SEARCH}`) {
      reads += 1;
      return ok(search(reads < 2 ? 'running' : 'completed'));
    }
    return refused(404, 'ROUTE_NOT_FOUND', 'no mock');
  };
  const r = await run(['leads', 'agent-search', 'start', '--icp', ICP, '--wait', '--interval', '0.05', '--yes'], { responder });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => `${q.method} ${q.path}`), [
    `POST ${A}/lead-generation/agent`, `GET ${A}/lead-generation/agent/${SEARCH}`, `GET ${A}/lead-generation/agent/${SEARCH}`,
  ]);
  assert.match(r.stderr, new RegExp(`Search ${SEARCH} queued`));
  assert.match(r.stderr, /running, 2 saved/);
  assert.match(r.stdout, new RegExp(`Search ${SEARCH}: completed`));
  assert.ok(r.stdout.includes('Ada Martin'));
});

test('agent-search start --wait --format json: one JSON document, the final read', async () => {
  const responder = (r) => (r.method === 'POST' ? ok(STARTED) : ok(search('completed')));
  const r = await run(['--format', 'json', 'leads', 'agent-search', 'start', '--icp', ICP, '--wait', '--yes'], { responder });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).data.status, 'completed');
});

// ---------------------------------------------------------------------------
// leads agent-search status
// ---------------------------------------------------------------------------

test('agent-search status: GET /lead-generation/agent/{searchId} (URL-encoded); summary, counters, link and the leads table', async () => {
  const r = await run(['leads', 'agent-search', 'status', 'a/b'], { responder: route('GET', '/lead-generation/agent/a%2Fb', ok(search('completed'))) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].url, `${A}/lead-generation/agent/a%2Fb`);
  const out = flat(r.stdout);
  for (const s of [`Search ${SEARCH}: completed`, `ICP: ${ICP}`, `Client: ${CLIENT}`, 'Target: 25 leads',
    'Saved: 2, merged: 1, rejected: 3, failed: 0, outside the countries: 1', `Results: ${STARTED.resultsLink}`,
    'Ada Martin', 'CFO', 'Acme SA', 'ada@acme.fr', 'valid', 'apollo', 'Bob Stone', 'Germany (outside)', 'hunter']) assert.ok(out.includes(s), s);
});

test('agent-search status: a search waiting for the app prints the link; a stopped one its reason; no leads yet', async () => {
  let r = await run(['leads', 'agent-search', 'status', SEARCH], { responder: route('GET', `/lead-generation/agent/${SEARCH}`, ok(search('waiting_user', { leads: [] }))) });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('No leads yet.'));
  assert.ok(r.stderr.includes(`The search waits for an answer in the app: ${STARTED.resultsLink}`));
  r = await run(['leads', 'agent-search', 'status', SEARCH], { responder: route('GET', `/lead-generation/agent/${SEARCH}`, ok(search('stopped', { stopReason: 'target_reached', stopText: 'The target was reached.' }))) });
  assert.ok(r.stdout.includes('Stopped: The target was reached.'));
});

test('agent-search status --wait: stops at the timeout with exit 1 and says how to read it later', async () => {
  const r = await run(['leads', 'agent-search', 'status', SEARCH, '--wait', '--interval', '0.2', '--timeout', '1'], {
    responder: route('GET', `/lead-generation/agent/${SEARCH}`, ok(search('running'))),
  });
  assert.equal(r.code, 1);
  assert.ok(r.requests.length >= 2);
  assert.match(r.stderr, new RegExp(`Still running after 1 seconds. Read it later with: lgp leads agent-search status ${SEARCH}`));
});

test('agent-search status: SEARCH_NOT_FOUND has a hint; --format json passes the answer through', async () => {
  let r = await run(['leads', 'agent-search', 'status', SEARCH], { responder: route('GET', `/lead-generation/agent/${SEARCH}`, refused(404, 'SEARCH_NOT_FOUND', 'Search not found')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No search with this id in your company/);
  const answer = search('completed');
  r = await run(['--format', 'json', 'leads', 'agent-search', 'status', SEARCH], { responder: route('GET', `/lead-generation/agent/${SEARCH}`, ok(answer)) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, answer);
});

// ---------------------------------------------------------------------------
// territories list, companies list --territory
// ---------------------------------------------------------------------------

const TERRITORIES = [
  {
    id: TERRITORY, name: 'Ile-de-France mid-market', country: 'FR', level: 'admin1', areas: ['FR-IDF', 'FR-HDF', 'FR-NOR', 'FR-BRE', 'FR-PDL', 'FR-CVL'],
    filters: { country: 'FR', level: 'admin1', areas: ['FR-IDF'], companySizes: ['101-1000'] },
    counts: { accounts: 1240, contacts: 8800, contactsWithEmail: 5100, contactsWithPhone: null, suppressed: ['contactsWithPhone'], approximate: false, moneyPerMonth: 620000, currency: 'EUR' },
    createdAt: '2026-12-22T10:00:00.000Z',
  },
];

test('territories list -c: GET /territories?client_id=; table with areas cut at 4 and <10 for suppressed counts', async () => {
  const r = await run(['territories', 'list', '-c', CLIENT], { responder: route('GET', '/territories', ok(TERRITORIES, 200, { totalCount: 1 })) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].url, `${A}/territories?client_id=${CLIENT}`);
  const out = flat(r.stdout);
  for (const s of [TERRITORY, 'Ile-de-France mid-market', 'FR', 'admin1', 'FR-IDF, FR-HDF, FR-NOR, FR-BRE +2', '1240', '8800', '5100', '<10', '2026-12-22T10:00:00.000Z',
    `1 territory. Companies of one: lgp companies list -c ${CLIENT} --territory <id>`]) assert.ok(out.includes(s), s);
});

test('territories list: no territory, JSON passthrough, refusals and their hints', async () => {
  let r = await run(['territories', 'list', '-c', CLIENT], { responder: route('GET', '/territories', ok([], 200, { totalCount: 0 })) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /No market territory in client client-a. Create one in the app: Market Intelligence > Create territory./);
  r = await run(['--format', 'json', 'territories', 'list', '-c', CLIENT], { responder: route('GET', '/territories', ok(TERRITORIES, 200, { totalCount: 1 })) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, TERRITORIES);
  r = await run(['territories', 'list', '-c', CLIENT], { responder: route('GET', '/territories', refused(404, 'CLIENT_NOT_FOUND', 'Client not found')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /lgp clients list/);
  r = await run(['territories', 'list', '-c', CLIENT], { responder: route('GET', '/territories', refused(503, 'TERRITORIES_UNAVAILABLE', 'Unavailable')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /could not be read. Nothing changed/);
});

test('territories list without -c and without a terminal: lists the clients and fails without reading territories', async () => {
  const r = await run(['territories', 'list'], { responder: route('GET', '/tables/Client', ok([{ id: 'c1', client_id: CLIENT, clientName: 'Client A' }])) });
  assert.equal(r.code, 1);
  assert.ok(r.requests.every((q) => q.path !== `${A}/territories`));
  assert.match(r.stderr, /no client given and no terminal/);
});

test('companies list --territory: sends territoryId with the client; without it, no territoryId; TERRITORY_NOT_FOUND has a hint', async () => {
  let r = await run(['--format', 'json', 'companies', 'list', '-c', CLIENT, '--territory', TERRITORY, '--limit', '20'], { responder: route('GET', '/companies', ok([])) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].query.get('client_id'), CLIENT);
  assert.equal(r.requests[0].query.get('territoryId'), TERRITORY);
  assert.equal(r.requests[0].query.get('limit'), '20');
  r = await run(['--format', 'json', 'companies', 'list', '-c', CLIENT], { responder: route('GET', '/companies', ok([])) });
  assert.equal(r.requests[0].query.has('territoryId'), false);
  r = await run(['companies', 'list', '-c', CLIENT, '--territory', 'mt-x'], { responder: route('GET', '/companies', refused(404, 'TERRITORY_NOT_FOUND', 'Territory not found')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /lgp territories list -c <client>/);
});

// ---------------------------------------------------------------------------
// help, version
// ---------------------------------------------------------------------------

test('help: routes, cost, confirmation, statuses and what stays in the app', async () => {
  const help = async (...args) => flat((await run([...args, '--help'])).stdout);
  let t = await help('leads', 'agent-search', 'start');
  for (const s of ['POST /lead-generation/agent', 'Paid: asks first unless --yes', "company owner's Epsimo AI credits", 'without a terminal it refuses',
    '10, 25, 50, 100', '"Lead Search" client', 'ICP_NOT_READY', 'AGENT_TARGET_REQUIRED', 'Find 25 more', 'web only']) assert.ok(t.includes(s), s);
  t = await help('leads', 'agent-search', 'status');
  for (const s of ['at most 200', 'awaiting_criteria', 'waiting_user', '--wait', 'Free']) assert.ok(t.includes(s), s);
  t = await help('leads', 'agent-search');
  for (const s of ['start', 'status']) assert.ok(t.includes(s), s);
  t = await help('leads');
  assert.ok(t.includes('agent-search'));
  t = await help('territories', 'list');
  for (const s of ['GET /territories', '"<10"', 'counts.suppressed', 'No person or company data', 'lgp companies list -c <client> --territory <id>', 'web only']) assert.ok(t.includes(s), s);
  t = await help('companies', 'list');
  assert.ok(t.includes('--territory <id>'));
  t = flat((await run(['--help'])).stdout);
  assert.ok(t.includes('territories'));
});

test('package version is 3.14.0 or later, the same in package.json, package-lock.json, the plugin and the skill', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.(1[4-9]|[2-9]\d|\d{3,})\.\d+\s*$/);
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')).version;
  assert.equal(r.stdout.trim(), version);
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf-8'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf-8')).version, version);
  assert.match(readFileSync(join(ROOT, 'skills', 'leadgenius-cli', 'SKILL.md'), 'utf-8'), new RegExp(`version: "${version.replace(/\./g, '\\.')}"`));
});
