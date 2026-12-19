// lgp 3.3.0 commands against a local mock server: paths, methods, bodies,
// estimate-then-confirm of the paid commands, confirmation of destructive ones,
// and error hints. Server behaviour: docs/automation-api/03, 04, 17, 20, 23 and
// 24 of the LeadGenius repo, and the route handlers in src/lib/automation/.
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
        apiKey: req.headers['x-api-key'], adminKey: req.headers['x-admin-key'], idempotencyKey: req.headers['idempotency-key'],
      };
      requests.push(entry);
      const custom = respond && respond(entry, requests);
      const out = custom ?? { body: { success: true, data: {} } };
      res.writeHead(out.status ?? 200, { 'Content-Type': out.type ?? 'application/json' });
      res.end(typeof out.body === 'string' ? out.body : JSON.stringify(out.body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function home() {
  return mkdtempSync(join(tmpdir(), 'lgp-330-'));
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

// --- Source leads ---

test('`source-leads copy` posts the ids (split, deduplicated), target and client, and prints the counts', async () => {
  let r = await run(['source-leads', 'copy', 's-1,s-2', 's-2', 's-3', '--target', 'enrich', '-c', 'acme'], {
    responder: () => ok({ target: 'enrich', counts: { b2b: { created: 2, merged: 1, skipped: 0, failed: 0 }, enrich: { created: 2, merged: 0, skipped: 1, failed: 0 } }, results: [], errors: [{ sourceLeadId: 's-9' }] }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).url, `${A}/source-leads/copy`);
  assert.deepEqual(last(r).body, { leadIds: ['s-1', 's-2', 's-3'], target: 'enrich', clientId: 'acme' });
  assert.match(r.stderr, /b2b: 2 created, 1 merged, 0 skipped, 0 failed/);
  assert.match(r.stderr, /enrich: 2 created, 0 merged, 1 skipped/);
  assert.match(r.stderr, /1 leads were not copied/);

  r = await run(['--format', 'json', 'source-leads', 'copy', 's-1', '--target', 'b2b'], { responder: () => ok({ target: 'b2b', counts: { b2b: { created: 1 } } }) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(last(r).body, { leadIds: ['s-1'], target: 'b2b' });
  assert.equal(JSON.parse(r.stdout).data.target, 'b2b');
});

test('`source-leads copy` refuses a bad target or more than 200 ids before any request, and explains CLIENT_FORBIDDEN', async () => {
  let r = await run(['source-leads', 'copy', 's-1', '--target', 'crm']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--target must be b2b or enrich/);
  assert.equal(r.requests.length, 0);

  const many = Array.from({ length: 201 }, (_, i) => `s-${i}`).join(',');
  r = await run(['source-leads', 'copy', many, '--target', 'b2b']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /at most 200/);
  assert.equal(r.requests.length, 0);

  r = await run(['source-leads', 'copy', 's-1', '--target', 'b2b', '-c', 'other'], { responder: () => err(403, 'CLIENT_FORBIDDEN', 'You cannot copy leads into this client') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /cannot use this client/);
});

// --- Enrichment services ---

test('`enrichment-services credentials` lists connection metadata; owner/admin refusal is explained', async () => {
  let r = await run(['enrichment-services', 'credentials'], {
    responder: () => ok({ credentials: [{ id: 'cred_1', provider: 'hunter', providerLabel: 'Hunter', label: 'Sales Hunter', status: 'ok', createdAt: '2026-12-10T09:00:00.000Z' }] }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'GET');
  assert.equal(last(r).url, `${A}/enrichment-credentials`);
  assert.match(r.stdout, /cred_1/);
  assert.match(r.stdout, /Sales Hunter/);

  r = await run(['--format', 'json', 'enrichment-services', 'credentials'], { responder: () => ok({ credentials: [] }) });
  assert.deepEqual(JSON.parse(r.stdout).data, { credentials: [] });

  r = await run(['enrichment-services', 'credentials'], { responder: () => ok({ credentials: [] }) });
  assert.match(r.stderr, /Settings > Enrichment Workbench > Connections/);

  r = await run(['enrichment-services', 'credentials'], { responder: () => err(403, 'CREDENTIAL_MANAGER_REQUIRED', 'Only a company owner or admin can manage connections') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /use a key created by an owner or admin/);
});

test('`enrichment-services catalog list` shows the entries and the runtime', async () => {
  const r = await run(['enrichment-services', 'catalog', 'list'], {
    responder: () => ok({ runtime: 'trigger', entries: [{ entryId: 'qualify', name: 'Company qualification', category: 'company', credits: 4, cachedCredits: 1, requiredInputs: ['companyUrl'], needsQuestion: true }] }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/enrichment-services/catalog`);
  assert.match(r.stdout, /qualify/);
  assert.match(r.stdout, /--question/);
  assert.match(r.stderr, /Enrichment runtime: trigger \(catalog services install and run on the aws runtime only\)/);
  assert.match(r.stderr, /Each call costs the entry's credits \(cachedCredits for a cached answer\) when it writes data to a lead/);
  assert.match(r.stderr, /There is no extra charge per lead/);
  assert.doesNotMatch(r.stderr, /plus 1 LeadGenius credit/);
});

test('`enrichment-services catalog install` posts the entry and sends --idempotency-key as the header', async () => {
  let r = await run(['enrichment-services', 'catalog', 'install', 'qualify', '--name', 'Qualify', '--question', 'Is it B2B?', '--idempotency-key', 'add-qualify-2026-12'], {
    responder: () => ok({ service: { id: 'enrichment_1', name: 'Qualify' } }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).url, `${A}/enrichment-services/catalog`);
  assert.deepEqual(last(r).body, { entryId: 'qualify', name: 'Qualify', question: 'Is it B2B?' });
  assert.equal(last(r).idempotencyKey, 'add-qualify-2026-12');
  assert.equal(last(r).adminKey, undefined);
  assert.match(r.stderr, /Installed: enrichment_1/);

  r = await run(['enrichment-services', 'catalog', 'install', 'qualify', '--idempotency-key', 'add-qualify-2026-12'], {
    responder: () => ok({ service: { id: 'enrichment_1' }, existing: true }),
  });
  assert.match(r.stderr, /Already installed with this idempotency key: enrichment_1/);

  r = await run(['enrichment-services', 'catalog', 'install', 'qualify', '--idempotency-key', 'short']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);

  r = await run(['enrichment-services', 'catalog', 'install', 'qualify'], { responder: () => err(409, 'ENRICHMENT_CATALOG_NOT_AVAILABLE', 'The catalog is not available') });
  assert.equal(r.code, 1);
  assert.equal(last(r).idempotencyKey, undefined);
  assert.match(r.stderr, /AWS batch runtime/);

  r = await run(['enrichment-services', 'catalog', 'install', 'qualify'], { responder: () => err(403, 'INSUFFICIENT_PERMISSIONS', 'This API key does not have the "admin" permission') });
  assert.match(r.stderr, /access level is too low/);
});

test('`enrichment-services provider create` builds the body from the flags and files', async () => {
  const dir = home();
  writeFileSync(join(dir, 'map.json'), '\uFEFF{"data.email":"email"}');
  let r = await run(['enrichment-services', 'provider', 'create', '--preset', 'hunter', '--credential', 'cred_1', '--operation', 'email-finder', '--name', 'Hunter email', '--mapping-file', join(dir, 'map.json'), '--timeout', '20'], {
    cwd: dir, responder: () => ok({ service: { id: 'prov_1', costPerRequest: 0 } }, 201),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).url, `${A}/enrichment-services/provider`);
  assert.deepEqual(last(r).body, { providerPreset: 'hunter', credentialId: 'cred_1', providerOperation: 'email-finder', name: 'Hunter email', outputFieldMapping: { 'data.email': 'email' }, timeout: 20 });
  assert.match(r.stderr, /Added prov_1 \(0 LeadGenius credits per call\)/);

  r = await run(['enrichment-services', 'provider', 'create', '--preset', 'clearbit', '--credential', 'cred_1']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  r = await run(['enrichment-services', 'provider', 'create', '--preset', 'hunter', '--credential', 'cred_1', '--timeout', '31']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);

  r = await run(['enrichment-services', 'provider', 'create', '--preset', 'apollo', '--credential', 'cred_1'], {
    responder: () => err(400, 'CREDENTIAL_PROVIDER_MISMATCH', 'The connection is for another provider', { field: 'credentialId' }),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /whose provider matches --preset/);
});

test('`enrichment-services provider update` sends a partial PUT; `delete` asks unless --yes', async () => {
  let r = await run(['enrichment-services', 'provider', 'update', 'prov/1', '--active', 'false', '--credential', 'cred_2'], { responder: () => ok({ service: { id: 'prov/1' } }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'PUT');
  assert.equal(last(r).url, `${A}/enrichment-services/provider/prov%2F1`);
  assert.deepEqual(last(r).body, { credentialId: 'cred_2', isActive: false });

  r = await run(['enrichment-services', 'provider', 'update', 'prov_1']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Nothing to change/);
  assert.equal(r.requests.length, 0);
  r = await run(['enrichment-services', 'provider', 'update', 'prov_1', '--active', 'maybe']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);

  r = await run(['enrichment-services', 'provider', 'delete', 'prov_1']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Refusing to run without confirmation: Delete provider service prov_1/);
  assert.equal(r.requests.length, 0);

  r = await run(['enrichment-services', 'provider', 'delete', 'prov_1', '--yes'], { responder: () => ok({ deleted: true, id: 'prov_1' }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'DELETE');
  assert.equal(last(r).url, `${A}/enrichment-services/provider/prov_1`);
});

// --- Client-wide enrichment ---

const ENRICH_ESTIMATE = {
  clientId: 'acme', clientName: 'Acme leads',
  estimate: { leads: 87, items: 87, credits: 348, ownKeyItems: 0, perService: [{ serviceId: 'enrichment_1', name: 'Company qualification', items: 87, creditsPerItem: 4, ownKey: false }] },
  leadsRead: 412, moreLeads: false, matchedLeads: 87, capped: false,
  owner: { available: 1200, sufficient: true, message: null },
  confirmWith: { confirm: true, expectedItems: 87, expectedCredits: 348 },
};

test('`tasks enrich-client` without --yes shows the estimate and refuses without a terminal', async () => {
  const r = await run(['tasks', 'enrich-client', '-c', 'acme', '--services', 'enrichment_1', '--limit', '100'], { responder: () => ok(ENRICH_ESTIMATE) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.equal(last(r).url, `${A}/tasks/enrich/client`);
  assert.deepEqual(last(r).body, { clientId: 'acme', serviceIds: ['enrichment_1'], limit: 100 });
  assert.match(r.stderr, /Estimate for Acme leads: 87 leads, 87 calls, at most 348 credits/);
  assert.match(r.stderr, /Company qualification: 87 calls x 4 credits/);
  assert.match(r.stderr, /Company owner's credits: 1200/);
  assert.match(r.stderr, /Epsimo AI credits of your company owner/);
  assert.match(r.stderr, /--yes/);
});

test('`tasks enrich-client --estimate-only` stops after the free estimate', async () => {
  const r = await run(['--format', 'json', 'tasks', 'enrich-client', '-c', 'acme', '--services', 'enrichment_1', '--estimate-only'], { responder: () => ok(ENRICH_ESTIMATE) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(JSON.parse(r.stdout).data.estimate.credits, 348);
});

test('`tasks enrich-client --yes` confirms with the estimate\'s items and credits', async () => {
  const r = await run(['tasks', 'enrich-client', '-c', 'acme', '--services', 'enrichment_1,prov_2', '--overwrite', '--only-empty', 'companyUrl', '--search-job', 'job-1', '--yes'], {
    responder: (q) => (q.body?.confirm ? ok({ jobId: 'job-9', runtime: 'aws', enqueued: 87 }, 202) : ok(ENRICH_ESTIMATE)),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 2);
  const scope = { clientId: 'acme', serviceIds: ['enrichment_1', 'prov_2'], overwrite: true, onlyEmptyField: 'companyUrl', searchJobId: 'job-1' };
  assert.deepEqual(r.requests[0].body, scope);
  assert.deepEqual(r.requests[1].body, { ...scope, confirm: true, expectedItems: 87, expectedCredits: 348 });
  assert.match(r.stderr, /lgp tasks status job-9/);
});

test('`tasks enrich-client --yes` resends once on a 409 with a lower cost, and stops on a higher one', async () => {
  const changed = (credits, items) => err(409, 'ENRICHMENT_RUN_COST_CHANGED', 'The scope or the cost of this run is not the one confirmed.', { ...ENRICH_ESTIMATE, estimate: { ...ENRICH_ESTIMATE.estimate, credits, items } });
  let r = await run(['tasks', 'enrich-client', '-c', 'acme', '--services', 'enrichment_1', '--yes'], {
    responder: (q, all) => (!q.body?.confirm ? ok(ENRICH_ESTIMATE) : all.length === 2 ? changed(300, 75) : ok({ jobId: 'job-9' }, 202)),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 3);
  assert.deepEqual([r.requests[2].body.expectedItems, r.requests[2].body.expectedCredits], [75, 300]);
  assert.match(r.stderr, /sending it again/);

  r = await run(['tasks', 'enrich-client', '-c', 'acme', '--services', 'enrichment_1', '--yes'], {
    responder: (q) => (!q.body?.confirm ? ok(ENRICH_ESTIMATE) : changed(400, 100)),
  });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 2);
  assert.match(r.stderr, /now at most 400 credits for 100 calls/);
  assert.match(r.stderr, /Run the command again/);
});

test('`tasks enrich-client` checks flags first, stops when the owner cannot pay, and explains RUN_NOTHING_TO_DO', async () => {
  let r = await run(['tasks', 'enrich-client', '-c', 'acme', '--services', 'a,b,c,d,e,f', '--yes']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  r = await run(['tasks', 'enrich-client', '-c', 'acme', '--services', 'a', '--limit', '501', '--yes']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);

  r = await run(['tasks', 'enrich-client', '-c', 'acme', '--services', 'enrichment_1', '--yes'], {
    responder: () => ok({ ...ENRICH_ESTIMATE, owner: { available: 12, sufficient: false, message: 'Not enough credits.' } }),
  });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /do not cover this run \(12 left\)/);
  assert.match(r.stderr, /chat2\.epsimoagents\.com/);

  r = await run(['tasks', 'enrich-client', '-c', 'acme', '--services', 'enrichment_1', '--yes'], { responder: () => err(409, 'RUN_NOTHING_TO_DO', 'No lead needs these services') });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /--overwrite/);
});

// --- Prompt tests ---

const TEST_ESTIMATE = { estimate: { testKind: 'score', changedKind: 'score', leads: 6, slots: [0], calls: 12, creditsPerCall: 0.05, maxCredits: 0.6, remaining: 182.5, checkUnavailable: false, variants: { a: 'default:2', b: 'v6b0c:3' } } };

test('`prompts test` estimates, refuses without a terminal, and with --yes confirms calls and credits', async () => {
  let r = await run(['prompts', 'test', 'score', 'v6b0c', '-c', 'acme', '--leads', '6'], { responder: () => ok(TEST_ESTIMATE) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.equal(last(r).url, `${A}/prompts/score/tests`);
  assert.deepEqual(last(r).body, { versionId: 'v6b0c', clientId: 'acme', leadCount: 6 });
  assert.match(r.stderr, /12 AI calls x 0\.05 credits = at most 0\.6 credits/);
  assert.match(r.stderr, /--yes/);

  r = await run(['prompts', 'test', 'score', 'v6b0c', '-c', 'acme', '--yes'], {
    responder: (q) => (q.body?.confirm ? ok({ testId: 'ptest_1', status: 'queued', estimate: TEST_ESTIMATE.estimate }, 202) : ok(TEST_ESTIMATE)),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 2);
  assert.deepEqual(r.requests[1].body, { versionId: 'v6b0c', clientId: 'acme', confirm: true, expectedCalls: 12, expectedCredits: 0.6 });
  assert.match(r.stderr, /lgp prompts test-result ptest_1/);

  r = await run(['prompts', 'test', 'score', 'v6b0c', '-c', 'acme', '--estimate-only'], { responder: () => ok(TEST_ESTIMATE) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
});

test('`prompts test` handles PROMPT_TEST_COST_CHANGED, a short balance and the sample size limits', async () => {
  const changed = (maxCredits, calls) => err(409, 'PROMPT_TEST_COST_CHANGED', 'The cost of this test changed since you saw it', { hint: 'Check the new cost, then confirm again.', estimate: { ...TEST_ESTIMATE.estimate, maxCredits, calls } });
  let r = await run(['prompts', 'test', 'score', 'v1', '-c', 'acme', '--yes'], {
    responder: (q, all) => (!q.body?.confirm ? ok(TEST_ESTIMATE) : all.length === 2 ? changed(0.5, 10) : ok({ testId: 'ptest_2', status: 'queued' }, 202)),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 3);
  assert.deepEqual([r.requests[2].body.expectedCalls, r.requests[2].body.expectedCredits], [10, 0.5]);

  r = await run(['prompts', 'test', 'score', 'v1', '-c', 'acme', '--yes'], { responder: (q) => (!q.body?.confirm ? ok(TEST_ESTIMATE) : changed(0.9, 18)) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 2);
  assert.match(r.stderr, /now at most 0\.9 credits for 18 calls/);

  r = await run(['prompts', 'test', 'score', 'v1', '-c', 'acme', '--yes'], { responder: () => ok({ estimate: { ...TEST_ESTIMATE.estimate, remaining: 0.1 } }) });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /do not cover this test/);

  r = await run(['prompts', 'test', 'score', 'v1', '-c', 'acme', '--leads', '11', '--yes']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  r = await run(['prompts', 'test', 'cold_email_1', 'v1', '-c', 'acme', '--leads', '6', '--yes']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);

  r = await run(['prompts', 'test', 'score', 'v1', '-c', 'acme'], { responder: () => err(409, 'PROMPT_TEST_NO_ICP', 'The client has no ICP') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /no ICP/);
});

test('`prompts test-result` reads the test; --wait polls until finished', async () => {
  let r = await run(['prompts', 'test-result', 'ptest_1']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/prompts/tests/ptest_1`);

  r = await run(['--format', 'json', 'prompts', 'test-result', 'ptest_1', '--wait', '--interval', '0.05'], {
    responder: (_q, all) => ok({ testId: 'ptest_1', status: all.length < 3 ? 'running' : 'done', finished: all.length >= 3, report: {} }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 3);
  assert.equal(JSON.parse(r.stdout).data.status, 'done');
  assert.match(r.stderr, /ptest_1: running/);

  r = await run(['prompts', 'test-result', 'ptest_x'], { responder: () => err(404, 'PROMPT_TEST_NOT_FOUND', 'This test was not found or has expired') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /only the creator of the key that started it/);
});

// --- Territory pipeline ---

test('`companies run-pipeline` posts client_id and batchSize and prints the counts', async () => {
  let r = await run(['companies', 'run-pipeline', 'acme', '--batch-size', '300'], {
    responder: () => ok({ companiesCreated: 12, companiesUpdated: 8, totalLeadsProcessed: 200, errors: [] }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).url, `${A}/companies/run-pipeline`);
  assert.deepEqual(last(r).body, { client_id: 'acme', batchSize: 300 });
  assert.match(r.stderr, /12 companies created, 8 updated from 200 leads/);

  r = await run(['companies', 'run-pipeline', 'acme']);
  assert.deepEqual(last(r).body, { client_id: 'acme' });

  r = await run(['companies', 'run-pipeline', 'acme', '--batch-size', '501']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);

  r = await run(['companies', 'run-pipeline', 'nope'], { responder: () => err(404, 'CLIENT_NOT_FOUND', 'Client not found') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /lgp clients list/);
});

// --- Sell ---

test('`sell campaigns assistant` reads the status and summarises it', async () => {
  let r = await run(['sell', 'campaigns', 'assistant'], {
    responder: () => ok({
      view: 'member', memberState: 'ready',
      target: { platform: 'smartlead', projectId: 'p', assistantId: 'a', assistantName: 'Epsimo AI Campaigns', custom: null },
      summary: { tokenHint: '7f2a', allowWrite: true, lastTestAt: '2026-12-17T10:42:00.000Z', lastTestOk: true, mailboxCount: 3, checkedByName: 'owner@example.com' },
      maxLeads: null,
    }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'GET');
  assert.equal(last(r).url, `${A}/sell/campaigns/assistant`);
  assert.match(r.stderr, /Campaign assistant on smartlead: ready/);
  assert.match(r.stderr, /Last test passed at 2026-12-17T10:42:00.000Z by owner@example.com, 3 sending mailboxes/);

  r = await run(['sell', 'campaigns', 'assistant'], { responder: () => ok({ view: 'member', memberState: 'unknown', target: null }) });
  assert.match(r.stderr, /No campaign assistant is set up/);

  r = await run(['--format', 'json', 'sell', 'campaigns', 'assistant'], { responder: () => ok({ target: null }) });
  assert.equal(JSON.parse(r.stdout).data.target, null);
  assert.equal(r.stderr, '');
});

// --- Shared ---

test('401 on the new commands prints the API key hint', async () => {
  for (const args of [['sell', 'campaigns', 'assistant'], ['enrichment-services', 'catalog', 'list'], ['prompts', 'test-result', 'ptest_1']]) {
    const r = await run(args, { responder: () => err(401, 'INVALID_API_KEY', 'Invalid API key') });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /Invalid API key/);
    assert.match(r.stderr, /settings-api-keys/);
  }
});

test('`--help` of the 3.3.0 commands names the credit rules, Epsimo AI, and no Perplexity', async () => {
  const groups = [
    ['source-leads', 'copy', '--help'], ['enrichment-services', '--help'], ['enrichment-services', 'provider', 'create', '--help'],
    ['enrichment-services', 'catalog', 'install', '--help'], ['tasks', 'enrich-client', '--help'], ['prompts', 'test', '--help'],
    ['companies', 'run-pipeline', '--help'], ['sell', 'campaigns', 'assistant', '--help'],
  ];
  for (const args of groups) {
    const r = await run(args);
    assert.equal(r.code, 0, args.join(' '));
    assert.doesNotMatch(r.stdout, /perplexity/i);
    assert.doesNotMatch(r.stdout, /EpsimoAI/);
  }
  let r = await run(['tasks', 'enrich-client', '--help']);
  assert.match(r.stdout, /each lead and catalog service pair that writes\s+data costs that service's price/);
  assert.match(r.stdout, /There is no extra charge per lead\./);
  assert.match(r.stdout, /already filled costs\s+nothing/);
  assert.doesNotMatch(r.stdout, /plus 1 LeadGenius credit/);
  assert.match(r.stdout, /Epsimo AI credits/);
  r = await run(['prompts', 'test', '--help']);
  assert.match(r.stdout, /one AI call per sample lead/);
});
