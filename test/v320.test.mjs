// lgp 3.2.0 commands against a local mock server: paths, methods, bodies,
// confirmation of paid and destructive commands, and error messages.
// Server behaviour: docs/automation-api/19-22, 03 and 08 of the LeadGenius repo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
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
      const custom = respond && respond(entry);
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
  return mkdtempSync(join(tmpdir(), 'lgp-320-'));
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
const posts = (r) => r.requests.filter((q) => q.method !== 'GET');

// --- Workbench definitions ---

test('`workbench definitions list|get|delete` and `options` use the Workbench routes', async () => {
  let r = await run(['workbench', 'definitions', 'list', '-c', 'client a', '--cursor', 'cur1']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/workbench/definitions?clientId=client+a&cursor=cur1`);

  r = await run(['workbench', 'definitions', 'get', 'wbdef/1']);
  assert.equal(last(r).url, `${A}/workbench/definitions/wbdef%2F1`);

  r = await run(['workbench', 'definitions', 'delete', 'wbdef-1']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--yes/);
  assert.equal(r.requests.length, 0);

  r = await run(['workbench', 'definitions', 'delete', 'wbdef-1', '--yes']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'DELETE');
  assert.equal(last(r).url, `${A}/workbench/definitions/wbdef-1`);

  r = await run(['workbench', 'options', '-c', 'client-a']);
  assert.equal(last(r).url, `${A}/workbench/options?clientId=client-a`);
  r = await run(['workbench', 'options', '--client-mode', 'create']);
  assert.equal(last(r).url, `${A}/workbench/options?clientMode=create`);
});

test('`workbench definitions create` sends the file and adds a formSessionId when absent', async () => {
  const dir = home();
  const file = join(dir, 'def.json');
  writeFileSync(file, '\uFEFF' + JSON.stringify({ name: 'Weekly', clientId: 'client-a', billingProjectId: 'p-1', steps: [{ step: 'icp', enabled: true }] }));
  let r = await run(['workbench', 'definitions', 'create', '--file', file], { cwd: dir, responder: () => ok({ definition: { id: 'wbdef-1' }, warnings: [] }, 201) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).url, `${A}/workbench/definitions`);
  const sent = last(r).body;
  assert.equal(sent.name, 'Weekly');
  assert.match(sent.formSessionId, /^[0-9a-f-]{36}$/);
  assert.ok(r.stderr.includes(`Using formSessionId ${sent.formSessionId}`));

  writeFileSync(file, JSON.stringify({ formSessionId: 'abcdefgh-12345678', name: 'Weekly' }));
  r = await run(['workbench', 'definitions', 'create', '--file', file], { cwd: dir });
  assert.equal(last(r).body.formSessionId, 'abcdefgh-12345678');
  assert.doesNotMatch(r.stderr, /Using formSessionId/);

  writeFileSync(file, 'not json');
  r = await run(['workbench', 'definitions', 'create', '--file', file], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not valid JSON/);
  assert.equal(r.requests.length, 0);
});

test('`workbench definitions create` prints the field errors of a 422 DEFINITION_INVALID', async () => {
  const dir = home();
  writeFileSync(join(dir, 'def.json'), '{"name":"x"}');
  const r = await run(['workbench', 'definitions', 'create', '--file', join(dir, 'def.json')], {
    cwd: dir,
    responder: () => err(422, 'DEFINITION_INVALID', 'The workflow has invalid fields.', { fieldErrors: [{ field: 'steps.generation.targetCount', code: 'OUT_OF_RANGE', message: 'Between 1 and 200' }] }),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /The workflow has invalid fields/);
  assert.match(r.stderr, /steps\.generation\.targetCount \(OUT_OF_RANGE\): Between 1 and 200/);
  assert.doesNotMatch(r.stderr, /\[object Object\]/);
});

test('`workbench definitions update` reads updatedAt first when the file has none', async () => {
  const dir = home();
  const file = join(dir, 'def.json');
  writeFileSync(file, JSON.stringify({ name: 'Renamed', steps: [] }));
  let r = await run(['workbench', 'definitions', 'update', 'wbdef-1', '--file', file], {
    cwd: dir,
    responder: (q) => (q.method === 'GET' ? ok({ definition: { id: 'wbdef-1', updatedAt: '2026-12-16T08:00:00.000Z' } }) : ok({ definition: {} })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => `${q.method} ${q.path}`), [`GET ${A}/workbench/definitions/wbdef-1`, `PUT ${A}/workbench/definitions/wbdef-1`]);
  assert.deepEqual(last(r).body, { name: 'Renamed', steps: [], updatedAt: '2026-12-16T08:00:00.000Z' });

  writeFileSync(file, JSON.stringify({ name: 'Renamed', updatedAt: 'u1' }));
  r = await run(['workbench', 'definitions', 'update', 'wbdef-1', '--file', file], {
    cwd: dir,
    responder: () => err(409, 'DEFINITION_CHANGED', 'The workflow was changed by someone else.'),
  });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1, 'no read when the file has updatedAt');
  assert.match(r.stderr, /Read it again \(lgp workbench definitions get <id>\)/);
});

// --- Workbench runs ---

test('`workbench runs list` sends the filters', async () => {
  const r = await run(['workbench', 'runs', 'list', '-c', 'client-a', '-s', 'running', '-d', 'wbdef-1', '--cursor', 'c2']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/workbench/runs?clientId=client-a&status=running&definitionId=wbdef-1&cursor=c2`);
});

test('`workbench runs start` without --yes shows the workflow and balance, then refuses without a terminal', async () => {
  const r = await run(['workbench', 'runs', 'start', 'wbdef-1'], {
    responder: (q) => {
      if (q.path === `${A}/credits`) return ok({ remaining: 182.5, retrievedAt: '2026-12-16T09:00:00.000Z', unavailable: false });
      if (q.method === 'GET') return ok({ definition: { id: 'wbdef-1', name: 'Weekly', client_id: 'client-a', steps: [{ step: 'icp', enabled: true }, { step: 'generation', enabled: true, targetCount: 20 }, { step: 'sdr', enabled: false }] } });
      return ok({ run: { id: 'run-1' } }, 201);
    },
  });
  assert.equal(r.code, 1);
  assert.equal(posts(r).length, 0, 'nothing is started');
  assert.match(r.stderr, /Workflow: Weekly \(client client-a\)/);
  assert.match(r.stderr, /Steps on: icp, generation \(20 leads\)/);
  assert.match(r.stderr, /credits left: 182\.5/);
  assert.match(r.stderr, /Epsimo AI credits of your company owner/);
  assert.match(r.stderr, /--yes/);
});

test('`workbench runs start --yes` posts definitionId and points to the watch command', async () => {
  const r = await run(['workbench', 'runs', 'start', 'wbdef-1', '--yes'], {
    responder: () => ok({ run: { id: 'run-1', status: 'queued', definitionId: 'wbdef-1', monitorPath: '/workflows/workbench/runs/run-1' } }, 201),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).url, `${A}/workbench/runs`);
  assert.deepEqual(last(r).body, { definitionId: 'wbdef-1' });
  assert.match(r.stderr, /lgp workbench runs get run-1 --watch/);
});

test('`workbench runs start` explains 402 NO_CREDITS and 409 RUN_ACTIVE', async () => {
  let r = await run(['workbench', 'runs', 'start', 'wbdef-1', '--yes'], {
    responder: () => err(402, 'NO_CREDITS', 'Not enough credits to start this run.', { balance: 0, buyCreditsUrl: 'https://chat2.epsimoagents.com' }),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Not enough credits/);
  assert.match(r.stderr, /Credits left: 0\. Credits cannot be bought through LeadGenius or lgp/);

  r = await run(['--format', 'json', 'workbench', 'runs', 'start', 'wbdef-1', '--yes'], {
    responder: () => err(409, 'RUN_ACTIVE', 'A run of this workflow is active.', { runId: 'run-9', monitorPath: '/x' }),
  });
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.stdout).details.runId, 'run-9');
  assert.match(r.stderr, /lgp workbench runs get run-9/);
});

test('`workbench runs get --watch` polls /changes with the cursor until a final status', async () => {
  let n = 0;
  const r = await run(['workbench', 'runs', 'get', 'run-1', '--watch', '--interval', '0.05', '--format', 'json'], {
    responder: (q) => {
      if (q.path === `${A}/workbench/runs/run-1`) return ok({ run: { id: 'run-1', status: 'running', definitionName: 'Weekly' }, cursor: 'c0', feed: { events: [] } });
      n++;
      if (n === 1) return ok({ cursor: 'c1', events: [{ step: 'generation', summary: 'Saved 20 leads' }], run: { id: 'run-1', status: 'running' } });
      return ok({ cursor: 'c2', events: [], run: { id: 'run-1', status: 'completed' } });
    },
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => q.url), [
    `${A}/workbench/runs/run-1`,
    `${A}/workbench/runs/run-1/changes?cursor=c0`,
    `${A}/workbench/runs/run-1/changes?cursor=c1`,
  ]);
  assert.match(r.stderr, /\[generation\] Saved 20 leads/);
  assert.match(r.stderr, /Run run-1: completed/);
  const out = JSON.parse(r.stdout);
  assert.equal(out.data.run.status, 'completed');
  assert.equal(out.data.cursor, 'c2');
});

test('`workbench runs get --watch` stops at awaiting_approval and names the next command', async () => {
  const r = await run(['workbench', 'runs', 'get', 'run-1', '--watch', '--interval', '0.05'], {
    responder: () => ok({ run: { id: 'run-1', status: 'awaiting_approval' }, cursor: 'c0' }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /lgp workbench runs approve run-1/);
});

test('`workbench runs leads|changes` use their routes', async () => {
  let r = await run(['workbench', 'runs', 'leads', 'run-1']);
  assert.equal(last(r).url, `${A}/workbench/runs/run-1/leads`);
  r = await run(['workbench', 'runs', 'changes', 'run-1', '--cursor', 'abc']);
  assert.equal(last(r).url, `${A}/workbench/runs/run-1/changes?cursor=abc`);
  r = await run(['workbench', 'runs', 'changes', 'run-1']);
  assert.equal(last(r).url, `${A}/workbench/runs/run-1/changes`);
});

test('the six run control verbs post { action, step? } to /control', async () => {
  for (const [args, body] of [
    [['pause', 'run-1'], { action: 'pause' }],
    [['resume', 'run-1'], { action: 'resume' }],
    [['cancel', 'run-1', '--yes'], { action: 'cancel' }],
    [['retry', 'run-1', '--step', 'enrichment'], { action: 'retry', step: 'enrichment' }],
    [['approve', 'run-1', '--yes'], { action: 'approve' }],
    [['reject', 'run-1', '--yes'], { action: 'reject' }],
  ]) {
    const r = await run(['workbench', 'runs', ...args]);
    assert.equal(r.code, 0, args.join(' ') + r.stderr);
    assert.equal(last(r).method, 'POST');
    assert.equal(last(r).url, `${A}/workbench/runs/run-1/control`);
    assert.deepEqual(last(r).body, body, args.join(' '));
  }
  for (const verb of ['cancel', 'approve', 'reject']) {
    const r = await run(['workbench', 'runs', verb, 'run-1']);
    assert.equal(r.code, 1, verb);
    assert.equal(r.requests.length, 0, verb);
  }
  let r = await run(['workbench', 'runs', 'retry', 'run-1', '--step', 'nope']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  r = await run(['workbench', 'runs', 'retry', 'run-1']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--step/);
});

test('`workbench runs export` writes the CSV to --out', async () => {
  const dir = home();
  const out = join(dir, 'run.csv');
  let r = await run(['workbench', 'runs', 'export', 'run-1', '--fields', 'firstName, email', '--header-format', 'capitalize', '--out', out], {
    cwd: dir,
    responder: () => ({ type: 'text/csv; charset=utf-8', body: 'First Name,Email\nAda,ada@example.com\nAlan,alan@example.com\n' }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/workbench/runs/run-1/export`);
  assert.deepEqual(last(r).body, {
    selectedFields: ['firstName', 'email'], headerFormatting: 'capitalize', dateFormatting: 'original',
    expandJSONFields: false, flattenJSON: false, cleanJSON: false, mergeNames: false,
  });
  assert.equal(readFileSync(out, 'utf-8'), 'First Name,Email\nAda,ada@example.com\nAlan,alan@example.com\n');
  assert.match(r.stderr, /Wrote 2 lead rows/);

  const out2 = join(dir, 'none.csv');
  r = await run(['workbench', 'runs', 'export', 'run-1', '--fields', 'email', '-o', out2], {
    cwd: dir,
    responder: () => err(409, 'NO_RUN_LEADS', 'This run has no leads to export.'),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /no leads to export/);
  assert.equal(existsSync(out2), false);

  r = await run(['workbench', 'runs', 'export', 'run-1', '--fields', 'email'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--out/);
  assert.equal(r.requests.length, 0);
});

// --- Prompts ---

const PROMPTS = {
  canManage: true,
  kinds: [
    { kind: 'score', title: 'Lead score instruction', maxChars: 2000, active: { source: 'version', label: 'v6b0c:3' }, versions: [{ id: '6b0c', version: 3, status: 'active' }] },
    { kind: 'cold_email', title: 'Cold email rules', maxChars: 1150, active: { source: 'default', label: 'default:1' }, versions: [] },
  ],
};

test('`prompts list` shows each kind; --kind narrows to one', async () => {
  let r = await run(['prompts', 'list'], { responder: () => ok(PROMPTS) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/prompts`);
  assert.match(r.stdout, /score/);
  assert.match(r.stdout, /v6b0c:3/);
  assert.match(r.stdout, /default:1/);

  r = await run(['prompts', 'list', '--kind', 'score', '--format', 'json'], { responder: () => ok(PROMPTS) });
  const out = JSON.parse(r.stdout);
  assert.equal(out.data.kind, 'score');
  assert.equal(out.data.versions[0].id, '6b0c');

  r = await run(['prompts', 'list', '--kind', 'nope'], { responder: () => ok(PROMPTS) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Kinds: score, cold_email/);
});

test('`prompts get|create|activate|rollback` use the prompt routes', async () => {
  let r = await run(['prompts', 'get', 'score', '6b0c']);
  assert.equal(last(r).url, `${A}/prompts/score/versions/6b0c`);

  const dir = home();
  writeFileSync(join(dir, 'p.txt'), 'Score the lead from 0 to 100.\n\n');
  r = await run(['prompts', 'create', 'score', '--text-file', join(dir, 'p.txt'), '--notes', 'Stricter', '--based-on', '2'], {
    cwd: dir, responder: () => ok({ version: { id: 'v9', version: 4 } }, 201),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/prompts/score/versions`);
  assert.deepEqual(last(r).body, { text: 'Score the lead from 0 to 100.', notes: 'Stricter', basedOnVersion: 2 });
  assert.match(r.stderr, /lgp prompts activate score v9/);

  r = await run(['prompts', 'create', 'score', '--text-file', join(dir, 'missing.txt')], { cwd: dir });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);

  r = await run(['prompts', 'activate', 'score', 'v9']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  r = await run(['prompts', 'activate', 'score', 'default', '--yes']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/prompts/score/activate`);
  assert.deepEqual(last(r).body, { versionId: 'default' });

  r = await run(['prompts', 'rollback', 'cold_email']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  r = await run(['prompts', 'rollback', 'cold_email', '--yes']);
  assert.equal(last(r).method, 'POST');
  assert.equal(last(r).url, `${A}/prompts/cold_email/rollback`);
});

test('prompt changes explain ADMIN_ROLE_REQUIRED and INSUFFICIENT_PERMISSIONS', async () => {
  let r = await run(['prompts', 'get', 'score', 'v1'], { responder: () => err(403, 'ADMIN_ROLE_REQUIRED', 'Only a company owner or admin can do this.') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /A key acts as the person who created it/);

  r = await run(['prompts', 'rollback', 'score', '--yes'], {
    responder: () => err(403, 'INSUFFICIENT_PERMISSIONS', 'This API key does not have the "admin" permission needed for POST /api/automation/prompts/score/rollback.'),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /"admin" permission/);
  assert.match(r.stderr, /access level is too low/);
  assert.match(r.stderr, /settings-api-keys/);
});

// --- Credits ---

test('`credits` reads GET /credits without an Epsimo AI token', async () => {
  let r = await run(['credits'], { responder: () => ok({ remaining: 182.5, retrievedAt: '2026-12-16T09:00:00.000Z', unavailable: false }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/credits`);
  assert.match(r.stdout, /Credits left: 182\.5/);

  r = await run(['credits', '--format', 'json'], { responder: () => ok({ remaining: null, unavailable: true }) });
  assert.equal(JSON.parse(r.stdout).data.unavailable, true);

  r = await run(['credits'], { responder: () => ok({ remaining: 12, unavailable: true, message: 'timeout' }) });
  assert.match(r.stderr, /last known balance/);

  r = await run(['credits'], { responder: () => err(403, 'COMPANY_MISMATCH', 'The key creator belongs to another company.') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /now works in another company/);
});

// --- Company Workbench ---

test('`company-workbench settings get|set`', async () => {
  let r = await run(['company-workbench', 'settings', 'get']);
  assert.equal(last(r).url, `${A}/company-workbench/settings`);

  const dir = home();
  writeFileSync(join(dir, 's.json'), JSON.stringify({ settings: { targetCountries: ['FR'] } }));
  r = await run(['company-workbench', 'settings', 'set', '--file', join(dir, 's.json')], { cwd: dir });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  r = await run(['company-workbench', 'settings', 'set', '--file', join(dir, 's.json'), '--yes'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).method, 'PUT');
  assert.deepEqual(last(r).body, { settings: { targetCountries: ['FR'] } });
});

test('`company-workbench import` repeats until done and shows each round', async () => {
  let n = 0;
  const r = await run(['company-workbench', 'import', '--format', 'json'], {
    responder: () => {
      n++;
      return ok({ clients: 2, leadsRead: 100, companies: 30, created: 10, updated: 1, failed: 0, pending: 30 - 10 * n, done: n === 3, truncated: false });
    },
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 3);
  assert.ok(r.requests.every((q) => q.method === 'POST' && q.url === `${A}/company-workbench/import`));
  assert.match(r.stderr, /Round 1: 10 created, 1 updated, 0 failed, 20 pending/);
  assert.match(r.stderr, /Round 3: .* 0 pending/);
  const out = JSON.parse(r.stdout);
  assert.equal(out.data.rounds, 3);
  assert.deepEqual(out.data.totals, { created: 30, updated: 3, failed: 0 });
});

test('`company-workbench import` stops at --max-rounds and on an error', async () => {
  let r = await run(['company-workbench', 'import', '--max-rounds', '2'], { responder: () => ok({ created: 1, pending: 5, done: false }) });
  assert.equal(r.requests.length, 2);
  assert.match(r.stderr, /Stopped after 2 rounds with 5 companies pending/);

  r = await run(['company-workbench', 'import'], { responder: () => err(403, 'ADMIN_ROLE_REQUIRED', 'Only a company owner or admin can import companies.') });
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /owner or admin/);
});

test('`company-workbench companies list|get` and `estimate`', async () => {
  let r = await run(['company-workbench', 'companies', 'list', '--tier', 'A', '-l', '50', '--cursor', 'c1']);
  assert.equal(last(r).url, `${A}/company-workbench/companies?tier=A&limit=50&cursor=c1`);
  r = await run(['company-workbench', 'companies', 'list', '--tier', 'D']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
  r = await run(['company-workbench', 'companies', 'get', 'tca-x/1']);
  assert.equal(last(r).url, `${A}/company-workbench/companies/tca-x%2F1`);
  r = await run(['company-workbench', 'estimate', '--count', '12']);
  assert.equal(last(r).url, `${A}/company-workbench/run/estimate?count=12`);
  r = await run(['company-workbench', 'estimate']);
  assert.equal(last(r).url, `${A}/company-workbench/run/estimate`);
});

const EST = { count: 3, creditsPerCompany: 8, estimate: 24, maxCompaniesPerRun: 2000, withinLimit: true };

test('`company-workbench run` without --yes shows the estimate and refuses without a terminal', async () => {
  const r = await run(['company-workbench', 'run'], { responder: (q) => (q.method === 'GET' ? ok(EST) : ok({ jobId: 'cabm-1' })) });
  assert.equal(r.code, 1);
  assert.equal(posts(r).length, 0);
  assert.match(r.stderr, /Estimate: 3 companies x 8 credits = 24 credits/);
  assert.match(r.stderr, /Epsimo AI credits of your company owner/);
});

test('`company-workbench run --yes` sends confirmCredits from the estimate', async () => {
  let r = await run(['company-workbench', 'run', '--yes'], {
    responder: (q) => (q.method === 'GET' ? ok(EST) : ok({ jobId: 'cabm-1', companies: 3, enqueued: 3, failed: 0, estimate: 24 })),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => `${q.method} ${q.url}`), [`GET ${A}/company-workbench/run/estimate`, `POST ${A}/company-workbench/run`]);
  assert.deepEqual(last(r).body, { confirmCredits: 24 });
  assert.match(r.stderr, /lgp tasks status cabm-1/);

  r = await run(['company-workbench', 'run', '--companies', 'tca-1, tca-2', '--yes'], {
    responder: (q) => (q.method === 'GET' ? ok({ ...EST, count: 2, estimate: 16 }) : ok({ jobId: 'cabm-2' })),
  });
  assert.equal(r.requests[0].url, `${A}/company-workbench/run/estimate?count=2`);
  assert.deepEqual(last(r).body, { companyIds: ['tca-1', 'tca-2'], confirmCredits: 16 });
});

test('`company-workbench run --yes` resends once on a 409 with a lower estimate, and stops on a higher one', async () => {
  let n = 0;
  let r = await run(['company-workbench', 'run', '--yes'], {
    responder: (q) => {
      if (q.method === 'GET') return ok(EST);
      n++;
      return n === 1
        ? err(409, 'CREDITS_CONFIRMATION_REQUIRED', 'Confirm the credit estimate to start the run', { estimate: 16, companies: 2 })
        : ok({ jobId: 'cabm-3' });
    },
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(posts(r).map((q) => q.body.confirmCredits), [24, 16]);
  assert.match(r.stderr, /now 16 credits/);

  r = await run(['company-workbench', 'run', '--yes'], {
    responder: (q) => (q.method === 'GET' ? ok(EST) : err(409, 'CREDITS_CONFIRMATION_REQUIRED', 'Confirm the credit estimate to start the run', { estimate: 40, companies: 5 })),
  });
  assert.equal(r.code, 1);
  assert.equal(posts(r).length, 1, 'a higher estimate is not sent without a new confirmation');
  assert.match(r.stderr, /The credit estimate is now 40 for 5 companies/);
});

test('`company-workbench run` refuses a run over the limit or with no company, before any POST', async () => {
  let r = await run(['company-workbench', 'run', '--yes'], { responder: () => ok({ ...EST, count: 2500, estimate: 20000, withinLimit: false }) });
  assert.equal(r.code, 1);
  assert.equal(posts(r).length, 0);
  assert.match(r.stderr, /more than the 2000 of one run/);

  r = await run(['company-workbench', 'run', '--yes'], { responder: () => ok({ ...EST, count: 0, estimate: 0 }) });
  assert.equal(r.code, 1);
  assert.equal(posts(r).length, 0);
  assert.match(r.stderr, /lgp company-workbench import/);
});

// --- Tasks ---

test('`tasks estimate` posts serviceIds and leadCount; result routes use the job id', async () => {
  let r = await run(['tasks', 'estimate', '--services', 'svc-1, svc-2', '--leads', '250']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/tasks/enrich/estimate`);
  assert.deepEqual(last(r).body, { serviceIds: ['svc-1', 'svc-2'], leadCount: 250 });

  r = await run(['tasks', 'estimate', '--services', 'svc-1', '--leads', '0']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);

  r = await run(['tasks', 'estimate', '--services', 'svc-1', '--leads', '10'], { responder: () => ok({ items: 10, code: 'ENRICHMENT_INSUFFICIENT_CREDITS' }) });
  assert.match(r.stderr, /A start would stop at once: ENRICHMENT_INSUFFICIENT_CREDITS/);

  for (const sub of ['items', 'updated-fields', 'failures']) {
    r = await run(['tasks', sub, 'job/1']);
    assert.equal(r.code, 0, sub + r.stderr);
    assert.equal(last(r).url, `${A}/tasks/job%2F1/${sub}`);
  }
});

// --- Clients ---

test('`clients create` with a taken name prints the existing client id', async () => {
  const r = await run(['clients', 'create', '-n', 'Acme Corp'], {
    responder: () => err(409, 'CLIENT_NAME_TAKEN', 'A client with this name already exists', { existingClient: { id: 'cln-1', client_id: 'cid-7', clientName: 'Acme Corp' } }),
  });
  assert.equal(r.code, 1);
  assert.equal(last(r).url, `${A}/clients`);
  assert.match(r.stderr, /client_id cid-7 \(Acme Corp\)/);
});

test('`clients list` ignores the old paging flags with a note', async () => {
  const r = await run(['clients', 'list', '-l', '10']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r).url, `${A}/clients`);
  assert.match(r.stderr, /ignored/);
});

// --- Shared refusals ---

test('401, API_KEY_REQUIRED and 404 get readable messages, also with --format json', async () => {
  let r = await run(['workbench', 'runs', 'list'], { responder: () => err(401, 'INVALID_API_KEY', 'Invalid API key') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Invalid API key/);
  assert.match(r.stderr, /Set LGP_API_KEY to a key from Settings > API keys \(https:\/\/app\.leadgenius\.app\/settings-api-keys\)/);

  r = await run(['--format', 'json', 'credits'], { responder: () => err(403, 'API_KEY_REQUIRED', 'An API key is required.') });
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.stdout).code, 'API_KEY_REQUIRED');
  assert.match(r.stderr, /An admin key alone has no company/);

  r = await run(['workbench', 'definitions', 'get', 'x'], { responder: () => err(404, 'NOT_FOUND_OR_ACCESS_DENIED', 'Not found.') });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /client that the key's creator cannot access/);
});

test('`--help` of the new groups names the credit rules and no Perplexity', async () => {
  for (const args of [['workbench', '--help'], ['workbench', 'runs', 'start', '--help'], ['company-workbench', '--help'], ['prompts', '--help']]) {
    const r = await run(args);
    assert.equal(r.code, 0, args.join(' '));
    assert.doesNotMatch(r.stdout, /perplexity/i);
    assert.doesNotMatch(r.stdout, /EpsimoAI/);
  }
  const r = await run(['workbench', 'runs', 'start', '--help']);
  assert.match(r.stdout, /1 LeadGenius credit per 10 saved leads/);
});
