// lgp 3.5.0: the read-only CRM sync estimates against a local mock server.
//   GET  /sell/crm-sync/runs/{runId}/retry/estimate?excludeInFlight=   lgp sell crm-sync retry-estimate
//   POST /workbench/runs/{runId}/crm-sync/estimate { leadIds?, filters? } lgp workbench runs crm-sync estimate-leads
//   POST /company-workbench/crm/sync/estimate { companyIds? }          lgp company-workbench crm estimate
// and the paid commands that now read them (retry, run start --leads, company sync).
// Server behaviour: docs/automation-api/25_CRM_Sync.md of the LeadGenius repo, handlers
// handleSellRetryEstimate (src/lib/sell/crmSyncRoutes.server.ts), handleRunCrmSyncEstimatePost
// (src/lib/workbench/runs/runCrmSync.server.ts), handleCrmSyncEstimate
// (src/lib/company-abm/crmRoutes.server.ts) and withFirstLeadLimit (src/lib/automation/crmSyncRoutes.server.ts).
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

function run(args, { responder = null, input = '' } = {}) {
  respond = responder;
  requests = [];
  const cwd = mkdtempSync(join(tmpdir(), 'lgp-350-'));
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('LGP_')) delete env[k];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...env, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LGP_URL: baseUrl, LGP_API_KEY: 'lgp_test_read_key' },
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
const TARGET = { projectId: 'p1', assistantId: 'a1', assistantName: 'Epsimo AI CRM sync - Twenty', inherited: false };

/** The data of GET .../retry/estimate (the example of 25_CRM_Sync.md). */
const retryEstimate = (over = {}) => ok({
  runId: 'lcrm-1', leads: 3, credits: 1.5, remaining: 99, inFlight: 0, pricePerLead: 0.5, insufficient: false, checkUnavailable: false,
  parts: 1, target: TARGET, firstLeadOnly: { applies: false, maxLeads: 1 }, excludeInFlight: false, blockers: [], ...over,
});

/** The data of POST /workbench/runs/{runId}/crm-sync/estimate. */
const runEstimatePost = (over = {}) => ok({
  leads: 2, total: 20, requested: 3, excluded: 1, filters: { requireValidEmail: true, minLeadScore: 60 }, firstLeadId: 'rl-1', target: TARGET,
  maxLeadsPerSync: 1000, crmStepRunning: false, cost: { credits: 1, pricePerLead: 0.5, remaining: 40, insufficient: false, checkUnavailable: false },
  firstLeadOnly: { applies: false, maxLeads: 1 }, blockers: [], ...over,
});

/** The data of GET /workbench/runs/{runId}/crm-sync/estimate (filters resolved from the query and the saved settings). */
const runEstimateGet = (over = {}) => ok({ leads: 12, total: 20, filters: { requireValidEmail: false, minLeadScore: 70 }, firstLeadId: 'rl-1', target: TARGET, maxLeadsPerSync: 1000, crmStepRunning: false, ...over });

/** The data of POST /company-workbench/crm/sync/estimate. */
const companyEstimate = (over = {}) => ok({
  companies: 4, requested: null, excluded: null, tiers: ['A', 'B'], target: { projectId: 'p1', assistantId: 'a1', assistantName: 'CRM HubSpot' }, maxCompaniesPerSync: 500,
  cost: { credits: 2, pricePerCompany: 0.5, remaining: 30, insufficient: false, checkUnavailable: false }, canManage: true,
  firstLeadOnly: { applies: false, maxLeads: 1 }, blockers: [], ...over,
});

const isRetryEstimate = (e) => e.method === 'GET' && e.path === `${A}/sell/crm-sync/runs/run-1/retry/estimate`;
const isRetry = (e) => e.method === 'POST' && e.path === `${A}/sell/crm-sync/runs/run-1/retry`;
const isRunPost = (e) => e.method === 'POST' && e.path === `${A}/workbench/runs/run-1/crm-sync/estimate`;
const isRunGet = (e) => e.method === 'GET' && e.path === `${A}/workbench/runs/run-1/crm-sync/estimate`;
const isRunStart = (e) => e.method === 'POST' && e.path === `${A}/workbench/runs/run-1/crm-sync`;
const isCompanyEstimate = (e) => e.method === 'POST' && e.path === `${A}/company-workbench/crm/sync/estimate`;
const isCompanySync = (e) => e.method === 'POST' && e.path === `${A}/company-workbench/crm/sync`;

// --- lgp sell crm-sync retry-estimate ---

test('`sell crm-sync retry-estimate` reads the retry estimate and prints credits, price, balance, the first-lead limit and the start command', async () => {
  let r = await run(['sell', 'crm-sync', 'retry-estimate', 'run-1'], { responder: () => retryEstimate() });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(last(r).method, 'GET');
  assert.equal(last(r).url, `${A}/sell/crm-sync/runs/run-1/retry/estimate`);
  assert.equal(last(r).apiKey, 'lgp_test_read_key');
  assert.match(r.stderr, /Retry of sync run-1: 3 failed or needs-check leads to sync again\./);
  assert.match(r.stderr, /Cost: about 1\.5 credits \(0\.5 per lead\), one Epsimo AI assistant thread per lead/);
  assert.match(r.stderr, /Company owner's credits left: 99 \(enough for this sync\)\./);
  assert.match(r.stderr, /CRM assistant: "Epsimo AI CRM sync - Twenty"\./);
  assert.match(r.stderr, /First-lead limit of a custom \(MCP\) CRM: does not apply\./);
  assert.match(r.stderr, /Nothing blocks the start: lgp sell crm-sync retry run-1$/m);

  r = await run(['sell', 'crm-sync', 'retry-estimate', 'run 1/x', '--exclude-in-flight'], { responder: () => retryEstimate({ inFlight: 2, excludeInFlight: true, parts: 2 }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/sell/crm-sync/runs/run%201%2Fx/retry/estimate?excludeInFlight=true`);
  assert.match(r.stderr, /3 failed or needs-check leads to sync again; 2 more already being synced \(left out with --exclude-in-flight\), in 2 parts\./);
  assert.match(r.stderr, /Nothing blocks the start: lgp sell crm-sync retry run 1\/x --exclude-in-flight/);
});

test('`sell crm-sync retry-estimate` explains each blocker, insufficient credits and an unchecked balance', async () => {
  let r = await run(['sell', 'crm-sync', 'retry-estimate', 'run-1'], {
    responder: () => retryEstimate({ inFlight: 2, insufficient: true, remaining: 1, firstLeadOnly: { applies: true, maxLeads: 1 }, blockers: ['LEADS_IN_FLIGHT', 'CUSTOM_CRM_FIRST_LEAD_ONLY', 'INSUFFICIENT_CREDITS'] }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /Company owner's credits left: 1 \(not enough for this sync\)\./);
  assert.match(r.stderr, /First-lead limit of a custom \(MCP\) CRM: applies\. Until one lead is synced, a sync takes at most 1 lead\./);
  assert.match(r.stderr, /Blocked \(LEADS_IN_FLIGHT\): 2 of these leads are already being synced\. Re-run with --exclude-in-flight to leave them out\./);
  assert.match(r.stderr, /Blocked \(CUSTOM_CRM_FIRST_LEAD_ONLY\): .*MCP server that LeadGenius cannot check.*lgp sell crm-sync start -c <client> --leads <leadId>/);
  assert.match(r.stderr, /Blocked \(INSUFFICIENT_CREDITS\): The company owner's credits do not cover this sync \(about 1\.5 needed, 1 left\)\. Credits cannot be bought through LeadGenius or lgp/);
  assert.doesNotMatch(r.stderr, /Nothing blocks the start/);

  r = await run(['sell', 'crm-sync', 'retry-estimate', 'run-1'], { responder: () => retryEstimate({ checkUnavailable: true }) });
  assert.match(r.stderr, /Company owner's credits left: 99 \(the balance could not be checked\)\./);

  r = await run(['sell', 'crm-sync', 'retry-estimate', 'run-1'], { responder: () => retryEstimate({ blockers: ['SOMETHING_NEW'] }) });
  assert.match(r.stderr, /Blocked \(SOMETHING_NEW\): The start would be refused with SOMETHING_NEW\./);
});

test('`sell crm-sync retry-estimate --format json` prints the answer only; errors exit 1 with their hint', async () => {
  let r = await run(['--format', 'json', 'sell', 'crm-sync', 'retry-estimate', 'run-1'], { responder: () => retryEstimate({ blockers: ['INSUFFICIENT_CREDITS'], insufficient: true }) });
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.data.leads, 3);
  assert.equal(out.data.credits, 1.5);
  assert.deepEqual(out.data.blockers, ['INSUFFICIENT_CREDITS']);
  assert.doesNotMatch(r.stderr, /Retry of sync/);

  r = await run(['sell', 'crm-sync', 'retry-estimate', 'run-1'], { responder: () => err(409, 'PART_IN_PROGRESS', 'A part of this sync is still running') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /lgp sell crm-sync status <runId> --wait/);

  r = await run(['sell', 'crm-sync', 'retry-estimate', 'run-1'], { responder: () => err(422, 'NO_ITEMS', 'No failed lead to retry') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No failed lead to retry/);
});

// --- lgp sell crm-sync retry (paid) on the retry estimate ---

test('`sell crm-sync retry` shows the retry estimate, stops on a blocker before asking, and keeps --estimate-only', async () => {
  let r = await run(['sell', 'crm-sync', 'retry', 'run-1', '--yes'], { responder: () => retryEstimate({ insufficient: true, remaining: 1, blockers: ['INSUFFICIENT_CREDITS'] }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.ok(isRetryEstimate(r.requests[0]));
  assert.match(r.stderr, /Blocked \(INSUFFICIENT_CREDITS\)/);
  assert.match(r.stderr, /Error: The company owner's credits do not cover this sync \(about 1\.5 needed, 1 left\)/);

  r = await run(['sell', 'crm-sync', 'retry', 'run-1', '--yes'], { responder: () => retryEstimate({ firstLeadOnly: { applies: true, maxLeads: 1 }, blockers: ['CUSTOM_CRM_FIRST_LEAD_ONLY', 'INSUFFICIENT_CREDITS'] }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.some(isRetry), false);
  assert.match(r.stderr, /Error: Your CRM assistant reaches the CRM through an MCP server.*\(also: INSUFFICIENT_CREDITS\)/);

  // --estimate-only prints the estimate and its blockers, and exits 0.
  r = await run(['--format', 'json', 'sell', 'crm-sync', 'retry', 'run-1', '--estimate-only'], { responder: () => retryEstimate({ inFlight: 1, blockers: ['LEADS_IN_FLIGHT'] }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.deepEqual(JSON.parse(r.stdout).data.blockers, ['LEADS_IN_FLIGHT']);
  assert.match(r.stderr, /Blocked \(LEADS_IN_FLIGHT\)/);
});

test('`sell crm-sync retry --yes` resends a lower estimate from the retry\'s 409 with the same requestId', async () => {
  let retries = 0;
  const r = await run(['sell', 'crm-sync', 'retry', 'run-1', '--yes', '--request-id', 'retry-abc-123'], {
    responder: (e) => {
      if (isRetryEstimate(e)) return retryEstimate();
      retries++;
      return retries === 1
        ? err(409, 'CREDITS_CONFIRMATION_REQUIRED', 'The credits changed.', { leads: 2, credits: 1, remaining: 99, inFlight: 0 })
        : ok({ runId: 'run-9', jobId: 'run-9', leads: 2, credits: 1 });
    },
  });
  assert.equal(r.code, 0, r.stderr);
  const sent = r.requests.filter(isRetry).map((e) => e.body);
  assert.deepEqual(sent, [
    { confirmLeads: 3, confirmCredits: 1.5, requestId: 'retry-abc-123' },
    { confirmLeads: 2, confirmCredits: 1, requestId: 'retry-abc-123' },
  ]);
  assert.match(r.stderr, /The estimate is now 2 leads for about 1 credits \(not more than the 3 leads for about 1\.5 credits accepted\)/);
});

// --- lgp workbench runs crm-sync estimate-leads ---

test('`workbench runs crm-sync estimate-leads` posts the lead ids (saved filters) and prints the selection, cost and blockers', async () => {
  let r = await run(['workbench', 'runs', 'crm-sync', 'estimate-leads', 'run-1', '--leads', 'rl-1,rl-2,rl-3,rl-1'], { responder: () => runEstimatePost() });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.ok(isRunPost(last(r)));
  assert.deepEqual(last(r).body, { leadIds: ['rl-1', 'rl-2', 'rl-3'] });
  assert.match(r.stderr, /Run run-1: 2 leads to sync, of the 3 ids of --leads \(1 left out by the filters or your access\); at most 1000 per sync\./);
  assert.match(r.stderr, /Filters: valid email required, minimum score 60\./);
  assert.match(r.stderr, /Cost: about 1 credits \(0\.5 per lead\)/);
  assert.match(r.stderr, /Company owner's credits left: 40 \(enough for this sync\)\./);
  assert.match(r.stderr, /First-lead limit of a custom \(MCP\) CRM: does not apply\./);
  assert.match(r.stderr, /Nothing blocks the start: lgp workbench runs crm-sync start run-1 --leads <the same ids>/);

  // No --leads: an empty body, all run leads.
  r = await run(['workbench', 'runs', 'crm-sync', 'estimate-leads', 'run-1'], { responder: () => runEstimatePost({ leads: 12, requested: null, excluded: 8 }) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(last(r).body, {});
  assert.match(r.stderr, /Run run-1: 12 leads to sync, of the 20 run leads you can see \(8 left out by the filters or your access\)/);

  r = await run(['workbench', 'runs', 'crm-sync', 'estimate-leads', 'run-1', '--leads', 'rl-1'], {
    responder: () => runEstimatePost({ leads: 3, crmStepRunning: true, firstLeadOnly: { applies: true, maxLeads: 1 }, cost: { credits: 1.5, pricePerLead: 0.5, remaining: 0, insufficient: true, checkUnavailable: false }, blockers: ['CRM_STEP_RUNNING', 'CUSTOM_CRM_FIRST_LEAD_ONLY', 'INSUFFICIENT_CREDITS'] }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /Blocked \(CRM_STEP_RUNNING\): The run's own CRM step is syncing\. Wait until it ends \(lgp workbench runs get run-1 --watch\)\./);
  assert.match(r.stderr, /Blocked \(CUSTOM_CRM_FIRST_LEAD_ONLY\)/);
  assert.match(r.stderr, /Blocked \(INSUFFICIENT_CREDITS\): .*about 1\.5 needed, 0 left/);
  assert.match(r.stderr, /Company owner's credits left: 0 \(not enough for this sync\)/);
});

test('`workbench runs crm-sync estimate-leads` resolves filter flags with the GET estimate, then posts the full filters', async () => {
  const r = await run(['workbench', 'runs', 'crm-sync', 'estimate-leads', 'run-1', '--leads', 'rl-1', '--min-score', '70', '--require-email', 'false'], {
    responder: (e) => (isRunGet(e) ? runEstimateGet() : runEstimatePost({ filters: { requireValidEmail: false, minLeadScore: 70 } })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 2);
  assert.equal(r.requests[0].url, `${A}/workbench/runs/run-1/crm-sync/estimate?requireValidEmail=false&minLeadScore=70`);
  assert.ok(isRunPost(r.requests[1]));
  assert.deepEqual(r.requests[1].body, { leadIds: ['rl-1'], filters: { requireValidEmail: false, minLeadScore: 70 } });
  assert.match(r.stderr, /Filters: any email, minimum score 70\./);
});

test('`workbench runs crm-sync estimate-leads`: flag checks before any request, --format json, and the server refusals', async () => {
  for (const args of [['--leads', ','], ['--leads', Array.from({ length: 1001 }, (_, i) => `l${i}`).join(',')], ['--min-score', '101'], ['--require-email', 'maybe']]) {
    const r = await run(['workbench', 'runs', 'crm-sync', 'estimate-leads', 'run-1', ...args]);
    assert.equal(r.code, 1, args.join(' ').slice(0, 40));
    assert.equal(r.requests.length, 0, args.join(' ').slice(0, 40));
  }
  let r = await run(['--format', 'json', 'workbench', 'runs', 'crm-sync', 'estimate-leads', 'run-1', '--leads', 'rl-1'], { responder: () => runEstimatePost() });
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.data.leads, 2);
  assert.equal(out.data.cost.credits, 1);
  assert.deepEqual(out.data.firstLeadOnly, { applies: false, maxLeads: 1 });
  assert.equal(r.stderr, '');

  r = await run(['workbench', 'runs', 'crm-sync', 'estimate-leads', 'run-1', '--leads', 'rl-x'], { responder: () => err(422, 'NO_ITEMS', 'No lead of this run matches the CRM sync filters') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No lead of this run matches/);

  r = await run(['workbench', 'runs', 'crm-sync', 'estimate-leads', 'run-1'], { responder: () => err(409, 'CRM_TARGET_REQUIRED', 'Choose the CRM project and assistant') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No CRM assistant is set up for leads/);
});

// --- lgp workbench runs crm-sync start --leads (paid) on the POST estimate ---

test('`workbench runs crm-sync start --leads` stops on a blocker of the POST estimate; without --leads the GET flow is unchanged', async () => {
  let r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--leads', 'rl-1,rl-2', '--yes'], {
    responder: (e) => (isRunGet(e) ? runEstimateGet() : isRunPost(e) ? runEstimatePost({ firstLeadOnly: { applies: true, maxLeads: 1 }, blockers: ['CUSTOM_CRM_FIRST_LEAD_ONLY'] }) : ok({ jobId: 'job-1' })),
  });
  assert.equal(r.code, 1);
  assert.equal(r.requests.some(isRunStart), false);
  assert.deepEqual(r.requests.find(isRunPost).body, { leadIds: ['rl-1', 'rl-2'], filters: { requireValidEmail: false, minLeadScore: 70 } });
  assert.match(r.stderr, /First-lead limit of a custom \(MCP\) CRM: applies/);
  assert.match(r.stderr, /Error: Your CRM assistant reaches the CRM through an MCP server/);

  r = await run(['workbench', 'runs', 'crm-sync', 'start', 'run-1', '--yes'], {
    responder: (e) => (e.path.endsWith('/credits') ? ok({ remaining: 90 }) : isRunStart(e) ? ok({ jobId: 'job-2', leads: 12 }) : runEstimateGet()),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.some(isRunPost), false);
  assert.equal(r.requests.some((e) => e.path === `${A}/credits`), true);
  assert.deepEqual(last(r).body, { filters: { requireValidEmail: false, minLeadScore: 70 }, confirmLeads: 12 });
});

// --- lgp company-workbench crm estimate ---

test('`company-workbench crm estimate` posts the company ids and prints the count, the price per company, balance and blockers', async () => {
  let r = await run(['company-workbench', 'crm', 'estimate'], { responder: () => companyEstimate() });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.ok(isCompanyEstimate(last(r)));
  assert.deepEqual(last(r).body, {});
  assert.match(r.stderr, /Company sync: 4 companies of tiers A, B; at most 500 per sync\./);
  assert.match(r.stderr, /CRM assistant: "CRM HubSpot"\./);
  assert.match(r.stderr, /Cost: about 2 credits \(0\.5 per company\), one Epsimo AI assistant thread per company/);
  assert.match(r.stderr, /Company owner's credits left: 30 \(enough for this sync\)\./);
  assert.match(r.stderr, /Nothing blocks the start: lgp company-workbench crm sync$/m);

  r = await run(['company-workbench', 'crm', 'estimate', '--companies', 'tca-1, tca-2,tca-1,tca-3'], {
    responder: () => companyEstimate({ companies: 2, requested: 3, excluded: 1, tiers: null, canManage: false, blockers: ['ADMIN_ROLE_REQUIRED', 'PROJECT_NOT_CONNECTED'] }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(last(r).body, { companyIds: ['tca-1', 'tca-2', 'tca-3'] });
  assert.match(r.stderr, /Company sync: 2 companies of the 3 ids of --companies \(1 not scored yet\)/);
  assert.match(r.stderr, /Blocked \(ADMIN_ROLE_REQUIRED\): Only a company owner or admin can start the company sync/);
  assert.match(r.stderr, /Blocked \(PROJECT_NOT_CONNECTED\): .*lgp company-workbench crm settings get/);

  r = await run(['company-workbench', 'crm', 'estimate'], { responder: () => companyEstimate({ blockers: ['PROJECTS_UNVERIFIED'] }) });
  assert.match(r.stderr, /Blocked \(PROJECTS_UNVERIFIED\): LeadGenius could not check/);
});

test('`company-workbench crm estimate`: --format json, the id limit, and the server refusals', async () => {
  let r = await run(['--format', 'json', 'company-workbench', 'crm', 'estimate'], { responder: () => companyEstimate({ firstLeadOnly: { applies: true, maxLeads: 1 }, blockers: ['CUSTOM_CRM_FIRST_LEAD_ONLY'] }) });
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.data.companies, 4);
  assert.equal(out.data.cost.pricePerCompany, 0.5);
  assert.deepEqual(out.data.blockers, ['CUSTOM_CRM_FIRST_LEAD_ONLY']);
  assert.equal(r.stderr, '');

  r = await run(['company-workbench', 'crm', 'estimate', '--companies', Array.from({ length: 501 }, (_, i) => `t${i}`).join(',')]);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);

  r = await run(['company-workbench', 'crm', 'estimate'], { responder: () => err(409, 'ASSISTANT_REQUIRED', 'Choose and save an assistant first') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Choose and save an assistant first/);
});

// --- lgp company-workbench crm sync (paid) on the company estimate ---

test('`company-workbench crm sync` stops on a blocker of the estimate before asking; without blockers it confirms the count', async () => {
  let r = await run(['company-workbench', 'crm', 'sync', '--yes'], { responder: () => companyEstimate({ canManage: false, blockers: ['ADMIN_ROLE_REQUIRED'] }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests.some(isCompanySync), false);
  assert.match(r.stderr, /Error: Only a company owner or admin can start the company sync/);

  r = await run(['company-workbench', 'crm', 'sync', '--yes'], { responder: (e) => (isCompanyEstimate(e) ? companyEstimate() : ok({ jobId: 'cw-1', companies: 4 })) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((e) => `${e.method} ${e.path}`), [`POST ${A}/company-workbench/crm/sync/estimate`, `POST ${A}/company-workbench/crm/sync`]);
  assert.deepEqual(last(r).body, { confirmCompanies: 4 });
  assert.match(r.stderr, /Cost: about 2 credits \(0\.5 per company\)/);
});

// --- Shared ---

test('`--help` of the 3.5.0 commands explains the billing, names Epsimo AI, and no Perplexity', async () => {
  for (const args of [['sell', 'crm-sync', 'retry-estimate'], ['workbench', 'runs', 'crm-sync', 'estimate-leads'], ['company-workbench', 'crm', 'estimate'], ['sell', 'crm-sync', 'retry']]) {
    const r = await run([...args, '--help']);
    assert.equal(r.code, 0, args.join(' '));
    assert.match(r.stdout, /Epsimo AI assistant thread/, args.join(' '));
    assert.doesNotMatch(r.stdout, /perplexity/i);
  }
  const r = await run(['sell', 'crm-sync', '--help']);
  assert.match(r.stdout, /retry-estimate/);
});

test('package version is 3.5.0 or later (3.6.0 keeps the 3.5.0 commands)', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.([5-9]|\d{2,})\.\d+\s*$/);
});
