// lgp 3.4.0 CRM sync commands against a local mock server: paths, methods, bodies,
// the estimate -> confirm flow of the paid starts (409 *_CONFIRMATION_REQUIRED with the
// new numbers), requestId idempotency, --wait, and the error hints. Server behaviour:
// docs/automation-api/25_CRM_Sync.md and src/lib/automation/crmSyncRoutes.server.ts of
// the LeadGenius repo (the handlers in src/lib/sell/crmSyncRoutes.server.ts,
// src/lib/workbench/runs/runCrmSync.server.ts and src/lib/company-abm/crmRoutes.server.ts).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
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
      const entry = {
        method: req.method, url: req.url, path: req.url.split('?')[0], body: body ? JSON.parse(body) : undefined,
        apiKey: req.headers['x-api-key'], adminKey: req.headers['x-admin-key'],
      };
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

function home() {
  return mkdtempSync(join(tmpdir(), 'lgp-340-'));
}

function run(args, { responder = null, cwd = home(), env = {}, input = '' } = {}) {
  respond = responder;
  requests = [];
  const cleanEnv = { ...process.env };
  for (const k of Object.keys(cleanEnv)) if (k.startsWith('LGP_')) delete cleanEnv[k];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...cleanEnv, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LGP_URL: baseUrl, LGP_API_KEY: 'lgp_test_key', ...env },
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

const ok = (data, status = 200) => ({ status, body: { success: true, data, requestId: 'req-1' } });
const err = (status, code, error, details) => ({ status, body: { success: false, error, code, ...(details ? { details } : {}), requestId: 'req-1' } });
const last = (r) => r.requests.at(-1);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A Sell estimate answer (POST /sell/crm-sync/estimate with cost: true). */
function sellEstimate({ eligible = 42, credits = 21, remaining = 100, inFlight = 0, insufficient = false, target = { projectId: 'p1', assistantId: 'a1', assistantName: 'Epsimo AI CRM sync - Twenty', inherited: false }, parts = 1 } = {}) {
  return ok({
    counts: { total: 60, matched: 50, eligible, excluded: { noUsableEmail: 8, inFlight, notFound: 0, unticked: 0 } },
    parts, maxLeads: 20000, firstLeadId: 'lead-1', rows: [], page: 1, pageCount: 1,
    cost: target ? { credits, pricePerLead: 0.5, remaining, insufficient, checkUnavailable: false } : null,
    target, secondsPerLead: 4,
  });
}

const isEstimate = (e) => e.method === 'POST' && e.path === `${A}/sell/crm-sync/estimate`;
const isStart = (e) => e.method === 'POST' && e.path === `${A}/sell/crm-sync`;

// --- Sell > Sync with CRM: reads ---

test('`sell crm-sync context` reads the context and names the CRM assistant', async () => {
  let r = await run(['sell', 'crm-sync', 'context'], {
    responder: () => ok({ clients: [{ id: 'acme', name: 'Acme' }], target: { projectId: 'p1', assistantId: 'a1', assistantName: 'CRM Twenty', inherited: true }, canManage: false, role: 'member', maxLeadsPerPart: 1000, maxParts: 20 }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'GET');
  assert.equal(last(r).url, `${A}/sell/crm-sync/context`);
  assert.match(r.stderr, /CRM assistant: "CRM Twenty" \(from the Company Workbench CRM settings\)\. Up to 1000 leads per part, 20 parts per sync/);

  r = await run(['sell', 'crm-sync', 'context'], { responder: () => ok({ clients: [], target: null }) });
  assert.match(r.stderr, /No CRM assistant is set up\. Set it up in the app: Sell > Sync with CRM/);

  r = await run(['--format', 'json', 'sell', 'crm-sync', 'context'], { responder: () => ok({ target: null, role: 'owner' }) });
  assert.equal(JSON.parse(r.stdout).data.role, 'owner');
});

test('`sell crm-sync estimate` builds the selection from the flags and asks for the cost', async () => {
  let r = await run(['sell', 'crm-sync', 'estimate', '-c', 'acme', '--min-score', '60', '--status', 'new,Contacted', '--qualification', 'hot', '--crm', 'never', '--created-from', '2026-11-01', '--exclude', 'l-9', '--page-size', '5'], {
    responder: () => sellEstimate(),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).url, `${A}/sell/crm-sync/estimate`);
  assert.deepEqual(last(r).body, {
    selection: { clientId: 'acme', base: 'all', rules: { minScore: 60, qualification: ['hot'], status: ['new', 'Contacted'], requireUsableEmail: true, crm: 'never', createdFrom: '2026-11-01' }, excludeIds: ['l-9'] },
    cost: true, pageSize: 5,
  });
  assert.match(r.stderr, /Estimate for client acme: 42 leads to sync \(50 match of 60\); left out: 8 without a usable email/);
  assert.match(r.stderr, /Cost: about 21 credits \(0\.5 per lead\), one Epsimo AI assistant thread per lead/);
  assert.match(r.stderr, /Company owner's credits left: 100/);

  // --leads makes an id selection; --no-require-email drops the email rule; --no-cost skips the price.
  r = await run(['--format', 'json', 'sell', 'crm-sync', 'estimate', '-c', 'acme', '--leads', 'l-1,l-2,l-1', '--no-require-email', '--no-cost'], { responder: () => sellEstimate() });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(last(r).body, { selection: { clientId: 'acme', base: 'ids', rules: {}, leadIds: ['l-1', 'l-2'] }, cost: false });
  assert.equal(JSON.parse(r.stdout).data.counts.eligible, 42);
});

test('`sell crm-sync estimate` checks the flags before any request', async () => {
  for (const args of [
    ['--crm', 'sometimes'],
    ['--min-score', '101'],
    ['--created-to', '01/12/2026'],
    ['--leads', Array.from({ length: 1001 }, (_, i) => `l-${i}`).join(',')],
    ['--status', Array.from({ length: 21 }, (_, i) => `s${i}`).join(',')],
    ['--page-size', '101'],
  ]) {
    const r = await run(['sell', 'crm-sync', 'estimate', '-c', 'acme', ...args]);
    assert.equal(r.code, 1, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
  }
  const r = await run(['sell', 'crm-sync', 'estimate']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--client/);
});

test('`sell crm-sync preview` sends the client and the lead', async () => {
  const r = await run(['sell', 'crm-sync', 'preview', '-c', 'acme', '--lead', 'lead 1'], { responder: () => ok({ leadId: 'lead 1', prompt: 'Create or update the person...' }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/sell/crm-sync/preview?clientId=acme&leadId=lead+1`);
  assert.match(r.stdout, /Create or update the person/);
});

test('`sell crm-sync history` pages with --limit and --cursor', async () => {
  let r = await run(['sell', 'crm-sync', 'history', '--limit', '10', '--cursor', 'abc'], { responder: () => ok({ runs: [{ id: 'run-1', status: 'done', leads: 42 }], cursor: null }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/sell/crm-sync/runs?limit=10&cursor=abc`);
  assert.match(r.stdout, /run-1/);
  r = await run(['sell', 'crm-sync', 'history', '--limit', '51']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
});

// --- Sell start: estimate, confirmation, idempotency ---

test('`sell crm-sync start` without --yes shows the estimate and refuses without a terminal', async () => {
  const r = await run(['sell', 'crm-sync', 'start', '-c', 'acme'], { responder: () => sellEstimate() });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.ok(isEstimate(r.requests[0]));
  assert.deepEqual(r.requests[0].body, { selection: { clientId: 'acme', base: 'all', rules: { requireUsableEmail: true } }, cost: true, pageSize: 1 });
  assert.match(r.stderr, /42 leads to sync/);
  assert.match(r.stderr, /Refusing to run without confirmation: This uses the Epsimo AI credits of your company owner: sync 42 leads of client acme to "Epsimo AI CRM sync - Twenty" for about 21 credits/);
});

test('`sell crm-sync start --estimate-only` stops after the free estimate', async () => {
  const r = await run(['--format', 'json', 'sell', 'crm-sync', 'start', '-c', 'acme', '--estimate-only'], { responder: () => sellEstimate() });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(JSON.parse(r.stdout).data.cost.credits, 21);
});

test('`sell crm-sync start --yes` confirms the estimate\'s leads and credits with a new requestId', async () => {
  const r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--min-score', '60', '--yes'], {
    responder: (e) => (isEstimate(e) ? sellEstimate() : ok({ runId: 'run-1', jobId: 'run-1', leads: 42, parts: 1, enqueued: 42, failed: 0, excluded: 0, credits: 21, billingNotice: 'Billed to the company owner' })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 2);
  const start = r.requests[1];
  assert.ok(isStart(start));
  assert.deepEqual(start.body.selection, { clientId: 'acme', base: 'all', rules: { minScore: 60, requireUsableEmail: true } });
  assert.equal(start.body.confirmLeads, 42);
  assert.equal(start.body.confirmCredits, 21);
  assert.match(start.body.requestId, UUID);
  assert.equal(start.body.excludeInFlight, undefined);
  assert.match(r.stderr, new RegExp(`--request-id ${start.body.requestId}`));
  assert.match(r.stderr, /Note: Billed to the company owner/);
  assert.match(r.stderr, /Follow it with: lgp sell crm-sync status run-1 --wait/);
  assert.match(r.stdout, /run-1/);
});

test('`sell crm-sync start --request-id` sends that id; a repeat answers the same sync (duplicate)', async () => {
  let r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes', '--request-id', 'sync-acme-2026-12-17'], {
    responder: (e) => (isEstimate(e) ? sellEstimate() : ok({ duplicate: true, runId: 'run-1', jobId: 'run-1' })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).body.requestId, 'sync-acme-2026-12-17');
  assert.match(r.stderr, /This requestId already started sync run-1: nothing new was started/);

  r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes', '--request-id', 'short']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  assert.match(r.stderr, /--request-id must be 8 to 64 letters, digits or hyphens/);

  r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], { responder: (e) => (isEstimate(e) ? sellEstimate() : err(409, 'REQUEST_IN_PROGRESS', 'This sync is already being started. Wait a moment.')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /same --request-id/);
});

test('`sell crm-sync start --yes` resends once on a 409 with a lower cost (same requestId), and stops on a higher one', async () => {
  let starts = 0;
  let r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], {
    responder: (e) => {
      if (isEstimate(e)) return sellEstimate();
      starts++;
      return starts === 1
        ? err(409, 'CREDITS_CONFIRMATION_REQUIRED', 'The credit estimate changed.', { leads: 40, credits: 20, remaining: 100, inFlight: 0 })
        : ok({ runId: 'run-2', leads: 40, credits: 20 });
    },
  });
  assert.equal(r.code, 0, r.stderr);
  const sent = r.requests.filter(isStart);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].body.confirmLeads, 40);
  assert.equal(sent[1].body.confirmCredits, 20);
  assert.equal(sent[1].body.requestId, sent[0].body.requestId);
  assert.match(r.stderr, /The estimate is now 40 leads for about 20 credits \(not more than the 42 leads for about 21 credits accepted\): sending it again/);

  r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], {
    responder: (e) => (isEstimate(e) ? sellEstimate() : err(409, 'LEADS_CONFIRMATION_REQUIRED', 'The number of leads changed.', { leads: 50, credits: 25, remaining: 100, inFlight: 0 })),
  });
  assert.equal(r.code, 1);
  assert.equal(r.requests.filter(isStart).length, 1);
  assert.match(r.stderr, /The number of leads changed since the estimate \(now 50, about 25 credits\)\. Nothing was started/);
});

test('`sell crm-sync start` stops before asking: no target, no lead, leads in flight, short balance', async () => {
  let r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], { responder: () => sellEstimate({ target: null }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /No CRM assistant is set up for leads/);

  r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], { responder: () => sellEstimate({ eligible: 0 }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /No lead matches this selection/);

  r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], { responder: () => sellEstimate({ inFlight: 3 }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /3 of the selected leads are already being synced\. Re-run with --exclude-in-flight/);

  r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes', '--exclude-in-flight'], { responder: (e) => (isEstimate(e) ? sellEstimate({ inFlight: 3 }) : ok({ runId: 'run-3' })) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).body.excludeInFlight, true);

  r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], { responder: () => sellEstimate({ insufficient: true, remaining: 3 }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /do not cover this sync \(about 21 needed, 3 left\)\. Credits cannot be bought through LeadGenius or lgp/);
});

test('`sell crm-sync start` explains LEADS_IN_FLIGHT, INSUFFICIENT_CREDITS and CUSTOM_CRM_FIRST_LEAD_ONLY', async () => {
  let r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], {
    responder: (e) => (isEstimate(e) ? sellEstimate() : err(409, 'LEADS_IN_FLIGHT', '2 of the selected leads are already being synced.', { inFlight: 2, leads: 42 })),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /2 of the selected leads are already being synced\. Re-run with --exclude-in-flight/);

  r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], {
    responder: (e) => (isEstimate(e) ? sellEstimate() : err(402, 'INSUFFICIENT_CREDITS', 'The company owner does not have enough Epsimo AI credits for this sync.', { leads: 42, credits: 21, remaining: 4, inFlight: 0 })),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Credits left: 4 \(about 21 needed\)\. Credits cannot be bought/);

  r = await run(['sell', 'crm-sync', 'start', '-c', 'acme', '--yes'], {
    responder: (e) => (isEstimate(e) ? sellEstimate() : err(409, 'CUSTOM_CRM_FIRST_LEAD_ONLY', 'The first sync of a custom CRM is limited to 1 lead.', { maxLeads: 1, leads: 42 })),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /through an MCP server that LeadGenius cannot check, so the first sync is limited to 1 lead/);
  assert.match(r.stderr, /Sync 1 lead first: lgp sell crm-sync start -c acme --leads lead-1/);
});

// --- Sell status, --wait, next part, retry ---

test('`sell crm-sync status` prints the counts; --wait polls with the cursor until done', async () => {
  let r = await run(['sell', 'crm-sync', 'status', 'run-1'], {
    responder: () => ok({ run: { id: 'run-1' }, rows: [], cursor: 'c1', total: 3, partsStarted: 1, partCount: 1, nextPart: null, done: true,
      counts: { total: 3, pending: 0, queued: 0, syncing: 0, created: 1, updated: 1, unchanged: 0, skipped: 0, check: 0, failed: 1, done: 3 } }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/sell/crm-sync/runs/run-1/status`);
  assert.match(r.stderr, /Sync run-1: 3 of 3 leads done \(created 1, updated 1, unchanged 0, needs check 0, failed 1, skipped 0; 0 waiting\), finished/);
  assert.match(r.stderr, /lgp sell crm-sync retry run-1/);

  r = await run(['sell', 'crm-sync', 'status', 'run-1', '--cursor', 'c1'], { responder: () => ok({ rows: [], cursor: 'c2', done: false }) });
  assert.equal(last(r).url, `${A}/sell/crm-sync/runs/run-1/status?cursor=c1`);

  let polls = 0;
  r = await run(['--format', 'json', 'sell', 'crm-sync', 'status', 'run-1', '--wait', '--interval', '0.05'], {
    responder: (e) => {
      polls++;
      if (polls === 1) {
        return ok({ run: { id: 'run-1', status: 'running' }, cursor: 'c1', full: true, total: 2, partsStarted: 1, partCount: 1, nextPart: null, done: false,
          rows: [{ leadId: 'l-1', part: 1, state: 'queued' }, { leadId: 'l-2', part: 1, state: 'queued' }], counts: { total: 2, queued: 2, done: 0 } });
      }
      if (polls === 2) return ok({ cursor: 'c2', full: false, total: 2, partsStarted: 1, partCount: 1, nextPart: null, done: false, rows: [{ leadId: 'l-1', part: 1, state: 'created', recordId: 'r1' }] });
      return ok({ run: { id: 'run-1', status: 'done' }, cursor: 'c3', full: false, total: 2, partsStarted: 1, partCount: 1, nextPart: null, done: true, rows: [{ leadId: 'l-2', part: 1, state: 'updated' }] });
    },
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 3);
  assert.equal(r.requests[1].url, `${A}/sell/crm-sync/runs/run-1/status?cursor=c1`);
  assert.equal(r.requests[2].url, `${A}/sell/crm-sync/runs/run-1/status?cursor=c2`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.data.done, true);
  assert.equal(out.data.counts.created, 1);
  assert.equal(out.data.counts.updated, 1);
  assert.equal(out.data.counts.done, 2);
  assert.equal(out.data.rows.length, 2);
  assert.equal(out.data.run.status, 'done');
  assert.match(r.stderr, /Sync run-1: 0 of 2 leads done/);
  assert.match(r.stderr, /Sync run-1: 2 of 2 leads done .*finished/);
});

test('`sell crm-sync status --wait` stops when the next part can start and names `next`', async () => {
  const r = await run(['sell', 'crm-sync', 'status', 'run-1', '--wait', '--interval', '0.05'], {
    responder: () => ok({ run: { id: 'run-1' }, cursor: 'c1', total: 1500, partsStarted: 1, partCount: 2, nextPart: 2, done: false, rows: [], counts: { total: 1500, created: 1000, done: 1000 } }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /Part 1 of 2 has finished\. Start part 2 with: lgp sell crm-sync next run-1/);
});

test('`sell crm-sync start --yes --wait` follows the sync; JSON output has the start and the last status', async () => {
  const r = await run(['--format', 'json', 'sell', 'crm-sync', 'start', '-c', 'acme', '--yes', '--wait', '--interval', '0.05'], {
    responder: (e) => {
      if (isEstimate(e)) return sellEstimate({ eligible: 1, credits: 0.5 });
      if (isStart(e)) return ok({ runId: 'run-9', jobId: 'run-9', leads: 1, parts: 1, enqueued: 1 });
      return ok({ run: { id: 'run-9' }, cursor: 'c1', total: 1, partsStarted: 1, partCount: 1, nextPart: null, done: true, rows: [{ leadId: 'l-1', part: 1, state: 'created' }], counts: { total: 1, created: 1, done: 1 } });
    },
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/sell/crm-sync/runs/run-9/status`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.data.start.runId, 'run-9');
  assert.equal(out.data.status.done, true);
  assert.equal(out.data.status.counts.created, 1);
});

test('`sell crm-sync next` reads the status, shows the part and its cost, and starts it with --yes', async () => {
  const status = (over = {}) => ok({
    run: { id: 'run-1', leads: 1500, creditsEstimate: 750 }, total: 1500, partsStarted: 1, partCount: 2, nextPart: 2, done: false, cursor: 'c1',
    rows: [...Array.from({ length: 3 }, (_, i) => ({ leadId: `a${i}`, part: 1, state: 'created' })), ...Array.from({ length: 2 }, (_, i) => ({ leadId: `b${i}`, part: 2, state: 'pending' }))],
    ...over,
  });
  let r = await run(['sell', 'crm-sync', 'next', 'run-1'], { responder: () => status() });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /Part 2: 2 leads, about 1 credits \(0\.5 per lead, the price confirmed at the start\)/);
  assert.match(r.stderr, /Refusing to run without confirmation/);

  r = await run(['sell', 'crm-sync', 'next', 'run-1', '--yes'], {
    responder: (e) => (e.method === 'GET' ? status() : ok({ runId: 'run-1', jobId: 'job-2', part: 2, leads: 2, enqueued: 2 })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).url, `${A}/sell/crm-sync/runs/run-1/next`);
  assert.equal(last(r).body, undefined);
  assert.match(r.stderr, /Follow it with: lgp sell crm-sync status run-1 --wait/);

  r = await run(['sell', 'crm-sync', 'next', 'run-1', '--yes'], { responder: () => status({ nextPart: null }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /The current part is still running/);

  r = await run(['sell', 'crm-sync', 'next', 'run-1', '--yes'], { responder: () => status({ nextPart: null, partsStarted: 2, done: true }) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Every part of this sync has started/);

  r = await run(['sell', 'crm-sync', 'next', 'run-1', '--yes'], { responder: (e) => (e.method === 'GET' ? status() : err(409, 'PART_IN_PROGRESS', 'The current part is still running')) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /lgp sell crm-sync status <runId> --wait/);
});

test('`sell crm-sync retry` gets the numbers from the retry estimate and confirms them with the requestId', async () => {
  const isRetry = (e) => e.method === 'POST' && e.path === `${A}/sell/crm-sync/runs/run-1/retry`;
  const isRetryEstimate = (e) => e.method === 'GET' && e.path === `${A}/sell/crm-sync/runs/run-1/retry/estimate`;
  const estimate = (over = {}) => ok({ runId: 'run-1', leads: 5, credits: 2.5, remaining: 80, inFlight: 0, pricePerLead: 0.5, insufficient: false, checkUnavailable: false, parts: 1, target: { assistantName: 'CRM Twenty' }, firstLeadOnly: { applies: false, maxLeads: 1 }, excludeInFlight: false, blockers: [], ...over });

  let r = await run(['sell', 'crm-sync', 'retry', 'run-1'], { responder: () => estimate() });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.ok(isRetryEstimate(r.requests[0]));
  assert.equal(r.requests[0].url, `${A}/sell/crm-sync/runs/run-1/retry/estimate`);
  assert.match(r.stderr, /Retry of sync run-1: 5 failed or needs-check leads to sync again/);
  assert.match(r.stderr, /Cost: about 2\.5 credits \(0\.5 per lead\)/);
  assert.match(r.stderr, /Refusing to run without confirmation/);

  r = await run(['sell', 'crm-sync', 'retry', 'run-1', '--yes', '--exclude-in-flight', '--request-id', 'retry-run-1-a'], {
    responder: (e) => (isRetryEstimate(e) ? estimate({ excludeInFlight: true }) : ok({ runId: 'run-7', jobId: 'run-7', leads: 5, credits: 2.5 })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 2);
  assert.equal(r.requests[0].url, `${A}/sell/crm-sync/runs/run-1/retry/estimate?excludeInFlight=true`);
  assert.ok(isRetry(r.requests[1]));
  assert.deepEqual(r.requests[1].body, { confirmLeads: 5, confirmCredits: 2.5, requestId: 'retry-run-1-a', excludeInFlight: true });
  assert.match(r.stderr, /lgp sell crm-sync status run-7 --wait/);

  r = await run(['--format', 'json', 'sell', 'crm-sync', 'retry', 'run-1', '--estimate-only'], { responder: () => estimate() });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.ok(isRetryEstimate(r.requests[0]));
  assert.equal(JSON.parse(r.stdout).data.leads, 5);

  r = await run(['sell', 'crm-sync', 'retry', 'run-1', '--yes'], { responder: () => err(422, 'NO_ITEMS', 'No failed lead to retry') });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /No failed lead to retry/);

  // Some leads in flight: the estimate lists LEADS_IN_FLIGHT and lgp stops before the retry.
  r = await run(['sell', 'crm-sync', 'retry', 'run-1', '--yes'], { responder: () => estimate({ inFlight: 1, blockers: ['LEADS_IN_FLIGHT'] }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /Re-run with --exclude-in-flight/);
});

// --- Workbench run CRM sync ---

const runEstimate = (over = {}) => ok({ leads: 12, total: 20, filters: { requireValidEmail: true, minLeadScore: 50 }, firstLeadId: 'rl-1', target: { projectId: 'p1', assistantId: 'a1', assistantName: 'CRM HubSpot' }, maxLeadsPerSync: 1000, crmStepRunning: false, ...over });

test('`workbench runs crm-sync estimate` sends the filters as query parameters', async () => {
  let r = await run(['workbench', 'runs', 'crm-sync', 'estimate', 'run-1', '--require-email', 'false', '--min-score', 'none'], { responder: () => runEstimate() });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/workbench/runs/run-1/crm-sync/estimate?requireValidEmail=false&minLeadScore=none`);
  assert.match(r.stderr, /12 of the run's 20 leads pass the filters \(at most 1000 per sync\)\. CRM assistant: "CRM HubSpot"/);

  r = await run(['workbench', 'runs', 'crm-sync', 'estimate', 'run-1'], { responder: () => runEstimate({ crmStepRunning: true }) });
  assert.equal(last(r).url, `${A}/workbench/runs/run-1/crm-sync/estimate`);
  assert.match(r.stderr, /own CRM step is syncing/);

  for (const args of [['--require-email', 'maybe'], ['--min-score', '-1']]) {
    r = await run(['workbench', 'runs', 'crm-sync', 'estimate', 'run-1', ...args]);
    assert.equal(r.code, 1);
    assert.equal(r.requests.length, 0);
  }
});

test('`workbench runs crm-sync preview` sends the lead id', async () => {
  const r = await run(['workbench', 'runs', 'crm-sync', 'preview', 'run-1', '--lead', 'rl-1'], { responder: () => ok({ leadId: 'rl-1', leadName: 'Ada Lovelace', input: {}, prompt: 'Sync Ada' }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/workbench/runs/run-1/crm-sync/preview?leadId=rl-1`);
});

test('`workbench runs crm-sync start` confirms the estimated count with the estimate\'s filters', async () => {
  const isRunStart = (e) => e.method === 'POST' && e.path === `${A}/workbench/runs/run-1/crm-sync`;
  let r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--min-score', '50'], {
    responder: (e) => (e.path.endsWith('/credits') ? ok({ remaining: 90 }) : runEstimate()),
  });
  assert.equal(r.code, 1);
  assert.equal(r.requests.some(isRunStart), false);
  assert.match(r.stderr, /Run run-1: 12 leads to sync \(of the 20 run leads you can see\)/);
  assert.match(r.stderr, /Filters: valid email required, minimum score 50/);
  assert.match(r.stderr, /Company owner's credits left: 90/);
  assert.match(r.stderr, /Refusing to run without confirmation/);

  r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--yes'], {
    responder: (e) => (e.path.endsWith('/credits') ? ok({ remaining: 90 }) : isRunStart(e) ? ok({ jobId: 'job-1', leads: 12, leadIds: [], enqueued: 12, failed: 0 }) : runEstimate()),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(last(r).body, { filters: { requireValidEmail: true, minLeadScore: 50 }, confirmLeads: 12 });
  assert.match(r.stderr, /Follow it with: lgp tasks status job-1/);

  // --leads: the count of those ids comes from the POST estimate (lgp 3.5.0), with the GET estimate's filters.
  const isRunEstimatePost = (e) => e.method === 'POST' && e.path === `${A}/workbench/runs/run-1/crm-sync/estimate`;
  r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--leads', 'rl-1,rl-2', '--yes'], {
    responder: (e) => {
      if (e.path.endsWith('/credits')) return ok({ remaining: 90 });
      if (isRunStart(e)) return ok({ jobId: 'job-2', leads: 2 });
      if (isRunEstimatePost(e)) return runEstimate({ leads: 2, requested: 2, excluded: 0, cost: { credits: 1, pricePerLead: 0.5, remaining: 90, insufficient: false, checkUnavailable: false }, firstLeadOnly: { applies: false, maxLeads: 1 }, blockers: [] });
      return runEstimate();
    },
  });
  assert.equal(r.code, 0, r.stderr);
  const starts = r.requests.filter(isRunStart);
  assert.equal(starts.length, 1);
  assert.deepEqual(r.requests.filter(isRunEstimatePost).map((e) => e.body), [{ leadIds: ['rl-1', 'rl-2'], filters: { requireValidEmail: true, minLeadScore: 50 } }]);
  assert.deepEqual(starts[0].body, { leadIds: ['rl-1', 'rl-2'], filters: { requireValidEmail: true, minLeadScore: 50 }, confirmLeads: 2 });
  assert.equal(r.requests.some((e) => e.path.endsWith('/credits')), false);
  assert.match(r.stderr, /2 leads to sync .*from the 2 ids of --leads/);
  assert.match(r.stderr, /Cost: about 1 credits \(0\.5 per lead\)/);
});

test('`workbench runs crm-sync start` refuses a running CRM step or no target, resends a lower count, explains the first-lead limit', async () => {
  let r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--yes'], { responder: (e) => (e.path.endsWith('/credits') ? ok({}) : runEstimate({ crmStepRunning: true })) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.filter((e) => e.method === 'POST').length, 0);
  assert.match(r.stderr, /own CRM step is syncing/);

  r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--yes'], { responder: (e) => (e.path.endsWith('/credits') ? ok({}) : runEstimate({ target: null })) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No CRM assistant is set up for leads/);

  r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--yes'], { responder: (e) => (e.path.endsWith('/credits') ? ok({}) : runEstimate({ leads: 1200 })) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /1200 leads is more than the 1000 of one sync/);

  let posts = 0;
  r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--yes'], {
    responder: (e) => {
      if (e.path.endsWith('/credits')) return ok({});
      if (e.method !== 'POST') return runEstimate();
      posts++;
      return posts === 1 ? err(409, 'LEADS_CONFIRMATION_REQUIRED', 'Confirm the number of leads to sync', { leads: 10 }) : ok({ jobId: 'job-3', leads: 10 });
    },
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).body.confirmLeads, 10);
  assert.match(r.stderr, /The estimate is now 10 leads \(not more than the 12 leads accepted\)/);

  r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--yes'], {
    responder: (e) => (e.path.endsWith('/credits') ? ok({}) : e.method === 'POST' ? err(409, 'CUSTOM_CRM_FIRST_LEAD_ONLY', 'Sync 1 lead with POST /api/automation/sell/crm-sync first.', { maxLeads: 1, leads: 12 }) : runEstimate()),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /lgp sell crm-sync start -c <client> --leads <leadId>/);
});

// --- Company Workbench CRM ---

test('`company-workbench crm settings get|set` and `lead-settings get|set`: reads, and PUTs from a file after confirmation', async () => {
  let r = await run(['company-workbench', 'crm', 'settings', 'get'], { responder: () => ok({ settings: { projectId: null, tiers: ['A'] }, issue: 'PROJECT_REQUIRED', canManage: true }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/company-workbench/crm/settings`);
  assert.match(r.stderr, /To fix before a sync: choose an Epsimo AI Agents project/);

  const dir = home();
  writeFileSync(join(dir, 'crm.json'), '\uFEFF{"settings":{"projectId":"p1","assistantId":"a1","tiers":["A","B"]}}');
  r = await run(['company-workbench', 'crm', 'settings', 'set', '--file', join(dir, 'crm.json')], { cwd: dir });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  assert.match(r.stderr, /Refusing to run without confirmation: Save the Company Workbench CRM sync settings/);

  r = await run(['company-workbench', 'crm', 'settings', 'set', '--file', join(dir, 'crm.json'), '--yes'], { cwd: dir, responder: () => ok({ settings: {}, stored: true }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'PUT');
  assert.equal(last(r).url, `${A}/company-workbench/crm/settings`);
  assert.deepEqual(last(r).body, { settings: { projectId: 'p1', assistantId: 'a1', tiers: ['A', 'B'] } });
  assert.equal(last(r).adminKey, undefined);

  r = await run(['company-workbench', 'crm', 'settings', 'set', '--file', join(dir, 'crm.json'), '--yes'], { cwd: dir, responder: () => err(403, 'PROJECT_NOT_CONNECTED', 'This Epsimo AI Agents project is not connected to your company') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /connectedProjectIds/);

  r = await run(['company-workbench', 'crm', 'lead-settings', 'get'], { responder: () => ok({ settings: {}, target: { assistantName: 'CRM Twenty', inherited: true } }) });
  assert.equal(last(r).url, `${A}/company-workbench/crm/lead-settings`);
  assert.match(r.stderr, /Lead CRM target: "CRM Twenty" \(inherited from the company CRM settings\)/);

  writeFileSync(join(dir, 'lead.json'), '{"projectId":null,"assistantId":null,"filters":{"requireValidEmail":true,"minLeadScore":60},"customCrm":{"x":1}}');
  r = await run(['company-workbench', 'crm', 'lead-settings', 'set', '--file', join(dir, 'lead.json'), '--yes'], { cwd: dir, responder: () => ok({ settings: {} }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'PUT');
  assert.equal(last(r).url, `${A}/company-workbench/crm/lead-settings`);
  assert.equal(last(r).body.filters.minLeadScore, 60);
  assert.match(r.stderr, /customCrm and assistantSetup in the file are ignored/);

  r = await run(['company-workbench', 'crm', 'lead-settings', 'set', '--file', join(dir, 'lead.json'), '--yes'], { cwd: dir, responder: () => err(403, 'INSUFFICIENT_PERMISSIONS', 'This API key does not have the "admin" permission') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /access level is too low/);
  r = await run(['company-workbench', 'crm', 'lead-settings', 'set', '--file', join(dir, 'lead.json'), '--yes'], { cwd: dir, responder: () => err(403, 'ADMIN_ROLE_REQUIRED', 'Only a company owner or admin can do this') });
  assert.match(r.stderr, /use a key created by an owner or admin/);
});

test('`company-workbench crm preview` sends the company id', async () => {
  const r = await run(['company-workbench', 'crm', 'preview', '--company', 'tca-1'], { responder: () => ok({ companyId: 'tca-1', companyName: 'Acme', prompt: 'Update Acme' }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/company-workbench/crm/sync/preview?companyId=tca-1`);
});

test('`company-workbench crm sync` gets the count from the company estimate, asks, and confirms it', async () => {
  const isSync = (e) => e.method === 'POST' && e.path === `${A}/company-workbench/crm/sync`;
  const isEstimate = (e) => e.method === 'POST' && e.path === `${A}/company-workbench/crm/sync/estimate`;
  const estimate = (over = {}) => ok({
    companies: 7, requested: null, excluded: null, tiers: ['A', 'B'], target: { projectId: 'p1', assistantId: 'a1', assistantName: 'CRM Pipedrive' }, maxCompaniesPerSync: 500,
    cost: { credits: 3.5, pricePerCompany: 0.5, remaining: 50, insufficient: false, checkUnavailable: false }, canManage: true, firstLeadOnly: { applies: false, maxLeads: 1 }, blockers: [], ...over,
  });
  const responder = (start, over) => (e) => (isEstimate(e) ? estimate(over) : start(e));
  let r = await run(['company-workbench', 'crm', 'sync'], { responder: responder(() => ok({})) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.ok(isEstimate(r.requests[0]));
  assert.deepEqual(r.requests[0].body, {});
  assert.match(r.stderr, /Company sync: 7 companies of tiers A, B/);
  assert.match(r.stderr, /CRM assistant: "CRM Pipedrive"/);
  assert.match(r.stderr, /Company owner's credits left: 50/);
  assert.match(r.stderr, /Refusing to run without confirmation: This uses the Epsimo AI credits of your company owner: sync 7 companies to "CRM Pipedrive"/);

  r = await run(['company-workbench', 'crm', 'sync', '--yes', '--companies', 'tca-1,tca-2'], { responder: responder(() => ok({ jobId: 'cw-job-1', companies: 2, enqueued: 2, failed: 0 }), { companies: 2, requested: 2, excluded: 0, tiers: null }) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.filter(isEstimate).map((e) => e.body), [{ companyIds: ['tca-1', 'tca-2'] }]);
  const sent = r.requests.filter(isSync);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { companyIds: ['tca-1', 'tca-2'], confirmCompanies: 2 });
  assert.match(r.stderr, /Follow it with: lgp tasks status cw-job-1/);

  r = await run(['--format', 'json', 'company-workbench', 'crm', 'sync', '--estimate-only'], { responder: responder(() => ok({})) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.filter(isSync).length, 0);
  assert.equal(JSON.parse(r.stdout).data.companies, 7);

  r = await run(['company-workbench', 'crm', 'sync', '--yes'], {
    responder: responder(() => err(409, 'CUSTOM_CRM_FIRST_LEAD_ONLY', 'Sync 1 lead with POST /api/automation/sell/crm-sync first.', { maxLeads: 1, companies: 7 })),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /first sync is limited to 1 lead/);

  r = await run(['company-workbench', 'crm', 'sync', '--yes'], { responder: () => err(409, 'PROJECT_REQUIRED', 'Choose and save an Epsimo AI Agents project first') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /lgp company-workbench crm settings get/);

  r = await run(['company-workbench', 'crm', 'sync', '--companies', Array.from({ length: 501 }, (_, i) => `t${i}`).join(',')]);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
});

// --- Shared ---

test('401 on the new commands prints the API key hint', async () => {
  for (const args of [['sell', 'crm-sync', 'context'], ['workbench', 'runs', 'crm-sync', 'estimate', 'run-1'], ['company-workbench', 'crm', 'settings', 'get']]) {
    const r = await run(args, { responder: () => err(401, 'UNAUTHORIZED', 'Invalid API key') });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /The API key was refused\. Set LGP_API_KEY/, args.join(' '));
  }
});

test('`--help` of the 3.4.0 commands explains the billing, names Epsimo AI, and no Perplexity', async () => {
  for (const args of [['sell', 'crm-sync'], ['sell', 'crm-sync', 'start'], ['workbench', 'runs', 'crm-sync', 'start'], ['company-workbench', 'crm', 'sync'], ['company-workbench', 'crm']]) {
    const r = await run([...args, '--help']);
    assert.equal(r.code, 0, args.join(' '));
    assert.match(r.stdout, /Epsimo AI assistant thread/, args.join(' '));
    assert.match(r.stdout, /Epsimo AI/);
    assert.doesNotMatch(r.stdout, /perplexity/i);
    assert.doesNotMatch(r.stdout, /--api-key\s+lgp_/);
  }
});
