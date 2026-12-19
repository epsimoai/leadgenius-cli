// lgp 3.11.1, against a local mock server: `lgp companies run-pipeline` follows the chunked
// LeadGenius pipeline. POST /api/automation/companies/run-pipeline answers one time-limited chunk per
// call: `done: false` and a `cursor` until the run is finished (`done: true`); a bad cursor is
// 400 INVALID_CURSOR; `batchSize` is the page size. The command sends the cursor back until done,
// prints "Saving companies: N of M" per call, adds up the counts, stops after 3 calls in a row
// without progress or on a failed call (with the companies done so far), treats a missing `done`
// as finished, and makes one call with --no-follow.
// Server behaviour: docs/automation-api/04_Territory_Companies.md of the LeadGenius repo
// (src/lib/territory/runPipeline.server.ts, src/lib/territory/runPipelineClient.ts).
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
const PATH = `${A}/companies/run-pipeline`;

let server;
let baseUrl;
let requests = [];
let respond = null;

before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const entry = { method: req.method, url: req.url, path: req.url.split('?')[0], body: body ? JSON.parse(body) : undefined };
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

function run(args, { responder = null } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'lgp-3111-'));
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

const ok = (data, requestId = 'req-1') => ({ body: { success: true, data, requestId } });
const err = (status, code, error) => ({ status, body: { success: false, error, code, requestId: 'req-err' } });

/** One chunk of a run of `total` companies: `processed` written so far, cursor `cur-<n>` unless done. */
function chunk(n, { created, updated, processed, total = 140, leads = 900, done = false, errors = [], leadLimitReached = false }) {
  return {
    companiesCreated: created, companiesUpdated: updated, totalLeadsProcessed: leads, totalEventsGenerated: 0,
    processingDurationMs: 19000 + n, errors, done, cursor: done ? null : `cur-${n}`,
    companiesTotal: total, companiesProcessed: processed, leadLimitReached,
  };
}

/** Answers the run-pipeline calls in order from `answers` (the last one repeats). */
const sequence = (answers) => (r, i) => (r.path === PATH ? answers[Math.min(i, answers.length) - 1] : undefined);

const pipelineCalls = (r) => r.requests.filter((q) => q.method === 'POST' && q.path === PATH);

test('several chunks: sends the cursor back with the same batchSize, prints progress per call and sums the counts', async () => {
  const answers = [
    ok(chunk(1, { created: 12, updated: 8, processed: 20 }), 'req-a'),
    ok(chunk(2, { created: 30, updated: 30, processed: 80, errors: [{ companyName: 'Acme', message: 'boom' }] }), 'req-b'),
    ok(chunk(3, { created: 10, updated: 49, processed: 139, leadLimitReached: true }), 'req-c'),
    ok(chunk(4, { created: 0, updated: 1, processed: 140, done: true }), 'req-d'),
  ];
  let r = await run(['companies', 'run-pipeline', 'acme', '--batch-size', '300'], { responder: sequence(answers) });
  assert.equal(r.code, 0, r.stderr);
  const calls = pipelineCalls(r);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[0].body, { client_id: 'acme', batchSize: 300 });
  assert.deepEqual(calls[1].body, { client_id: 'acme', batchSize: 300, cursor: 'cur-1' });
  assert.deepEqual(calls[2].body, { client_id: 'acme', batchSize: 300, cursor: 'cur-2' });
  assert.deepEqual(calls[3].body, { client_id: 'acme', batchSize: 300, cursor: 'cur-3' });
  assert.match(r.stderr, /Saving companies: 20 of 140\n/);
  assert.match(r.stderr, /Saving companies: 80 of 140\n/);
  assert.match(r.stderr, /Saving companies: 139 of 140\n/);
  assert.doesNotMatch(r.stderr, /Saving companies: 140 of 140/);
  assert.match(r.stderr, /52 companies created, 88 updated from 900 leads in 4 calls\./);
  assert.match(r.stderr, /1 errors: see the errors field/);
  assert.match(r.stderr, /Safety limit reached: only the 900 most recent leads/);

  r = await run(['--format', 'json', 'companies', 'run-pipeline', 'acme'], { responder: sequence(answers) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, '');
  const out = JSON.parse(r.stdout);
  assert.equal(out.success, true);
  assert.equal(out.requestId, 'req-d');
  assert.equal(out.data.companiesCreated, 52);
  assert.equal(out.data.companiesUpdated, 88);
  assert.equal(out.data.companiesProcessed, 140);
  assert.equal(out.data.companiesTotal, 140);
  assert.equal(out.data.totalLeadsProcessed, 900);
  assert.equal(out.data.processingDurationMs, 19001 + 19002 + 19003 + 19004);
  assert.equal(out.data.done, true);
  assert.equal(out.data.cursor, null);
  assert.equal(out.data.leadLimitReached, true);
  assert.equal(out.data.calls, 4);
  assert.deepEqual(out.data.errors, [{ companyName: 'Acme', message: 'boom' }]);
});

test('--cursor continues an earlier run', async () => {
  const r = await run(['companies', 'run-pipeline', 'acme', '--cursor', 'cur-7'], {
    responder: sequence([ok(chunk(8, { created: 1, updated: 2, processed: 140, done: true }))]),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(pipelineCalls(r)[0].body, { client_id: 'acme', cursor: 'cur-7' });
  assert.match(r.stderr, /1 companies created, 2 updated from 900 leads\./);
});

test('a missing done (older servers) is a finished run: one call, the answer as is', async () => {
  const old = ok({ companiesCreated: 12, companiesUpdated: 8, totalLeadsProcessed: 200, errors: [] });
  let r = await run(['companies', 'run-pipeline', 'acme'], { responder: sequence([old, old]) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(pipelineCalls(r).length, 1);
  assert.match(r.stderr, /12 companies created, 8 updated from 200 leads\./);
  assert.doesNotMatch(r.stderr, /Saving companies|calls/);

  r = await run(['--format', 'json', 'companies', 'run-pipeline', 'acme'], { responder: sequence([old, old]) });
  assert.equal(pipelineCalls(r).length, 1);
  assert.deepEqual(JSON.parse(r.stdout), old.body);
});

test('stops with an error after 3 calls in a row without progress, with the companies done and the cursor', async () => {
  const answers = [
    ok(chunk(1, { created: 15, updated: 5, processed: 20 })),
    ok(chunk(2, { created: 0, updated: 0, processed: 20 })),
    ok(chunk(3, { created: 0, updated: 0, processed: 20 })),
    ok(chunk(4, { created: 0, updated: 0, processed: 20 })),
    ok(chunk(5, { created: 9, updated: 9, processed: 40 })),
  ];
  let r = await run(['companies', 'run-pipeline', 'acme'], { responder: sequence(answers) });
  assert.equal(r.code, 1);
  assert.equal(pipelineCalls(r).length, 4);
  assert.match(r.stderr, /Error: The run is not making progress: 3 calls in a row saved no new company\. 20 of 140 companies done \(15 created, 5 updated\) in 4 calls\. Try again in a few minutes\./);
  assert.match(r.stderr, /To continue this run: lgp companies run-pipeline acme --cursor cur-4/);

  // Slow lead reads answer companiesProcessed: null and the same cursor: no progress either.
  const slow = ok({ companiesCreated: 0, companiesUpdated: 0, totalLeadsProcessed: 500, errors: [], done: false, cursor: 'cur-0', companiesTotal: null, companiesProcessed: null, leadLimitReached: false });
  r = await run(['--format', 'json', 'companies', 'run-pipeline', 'acme', '--cursor', 'cur-0'], { responder: sequence([slow]) });
  assert.equal(r.code, 1);
  assert.equal(pipelineCalls(r).length, 3);
  assert.equal(r.stderr, '');
  const out = JSON.parse(r.stdout);
  assert.equal(out.success, false);
  assert.equal(out.code, 'PIPELINE_STALLED');
  assert.equal(out.data.companiesProcessed, 0);
  assert.equal(out.data.calls, 3);
  assert.equal(out.data.cursor, 'cur-0');
});

test('a failed call stops the run with the companies done so far', async () => {
  let r = await run(['companies', 'run-pipeline', 'acme'], {
    responder: sequence([
      ok(chunk(1, { created: 12, updated: 8, processed: 20 })),
      ok(chunk(2, { created: 20, updated: 0, processed: 40 })),
      err(502, 'PIPELINE_FAILED', 'The company pipeline failed. Try again.'),
    ]),
  });
  assert.equal(r.code, 1);
  assert.equal(pipelineCalls(r).length, 3);
  assert.match(r.stderr, /The company pipeline failed\. Try again\./);
  assert.match(r.stderr, /Stopped: 40 of 140 companies done \(32 created, 8 updated\) in 3 calls\./);
  assert.match(r.stderr, /To continue this run: lgp companies run-pipeline acme --cursor cur-2/);

  r = await run(['companies', 'run-pipeline', 'acme', '--cursor', 'bad'], {
    responder: sequence([err(400, 'INVALID_CURSOR', 'Invalid cursor. Start a new run without a cursor.')]),
  });
  assert.equal(r.code, 1);
  assert.equal(pipelineCalls(r).length, 1);
  assert.match(r.stderr, /start a new run without --cursor/);
  assert.match(r.stderr, /Stopped: 0 companies done \(0 created, 0 updated\) in 1 call\./);
  assert.doesNotMatch(r.stderr, /To continue this run/);

  r = await run(['companies', 'run-pipeline', 'acme'], {
    responder: sequence([ok({ ...chunk(1, { created: 1, updated: 1, processed: 2 }), cursor: null })]),
  });
  assert.equal(r.code, 1);
  assert.equal(pipelineCalls(r).length, 1);
  assert.match(r.stderr, /done: false without a cursor\. 2 of 140 companies done/);

  r = await run(['companies', 'run-pipeline', 'acme', '--cursor', '  ']);
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 0);
});

test('--no-follow makes one call and prints the cursor to continue with', async () => {
  const answers = [ok(chunk(1, { created: 12, updated: 8, processed: 20 })), ok(chunk(2, { created: 1, updated: 1, processed: 140, done: true }))];
  let r = await run(['companies', 'run-pipeline', 'acme', '--no-follow', '--batch-size', '50'], { responder: sequence(answers) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(pipelineCalls(r).length, 1);
  assert.deepEqual(pipelineCalls(r)[0].body, { client_id: 'acme', batchSize: 50 });
  assert.match(r.stderr, /12 companies created, 8 updated from 900 leads\./);
  assert.match(r.stderr, /Not done: Saving companies: 20 of 140\./);
  assert.match(r.stderr, /To continue this run: lgp companies run-pipeline acme --cursor cur-1/);

  r = await run(['companies', 'run-pipeline', 'acme', '--no-follow', '--cursor', 'cur-1'], { responder: sequence([answers[1]]) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(pipelineCalls(r)[0].body, { client_id: 'acme', cursor: 'cur-1' });
  assert.doesNotMatch(r.stderr, /Not done/);

  r = await run(['--format', 'json', 'companies', 'run-pipeline', 'acme', '--no-follow'], { responder: sequence(answers) });
  assert.equal(pipelineCalls(r).length, 1);
  assert.deepEqual(JSON.parse(r.stdout), answers[0].body);
  assert.equal(r.stderr, '');
});

test('`companies run-pipeline --help` names --no-follow, --cursor and the chunks', async () => {
  const r = await run(['companies', 'run-pipeline', '--help']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /--no-follow/);
  assert.match(r.stdout, /--cursor <cursor>/);
  assert.match(r.stdout, /Leads read per page, 1 to 500/);
  assert.match(r.stdout, /Saving companies: N of M/);
  assert.doesNotMatch(r.stdout, /up to 20 territory companies per call/);
});

test('package version is 3.11.1 or later (3.12.0 keeps the 3.11.1 run-pipeline), the same in package-lock.json, the plugin and the skill', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.(11\.([1-9]|\d{2,})|1[2-9]\.\d+|[2-9]\d\.\d+|\d{3,}\.\d+)\s*$/);
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')).version;
  assert.equal(r.stdout.trim(), version);
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf-8'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf-8')).version, version);
  assert.match(readFileSync(join(ROOT, 'skills', 'leadgenius-cli', 'SKILL.md'), 'utf-8'), new RegExp(`version: "${version.replace(/\./g, '\\.')}"`));
});
