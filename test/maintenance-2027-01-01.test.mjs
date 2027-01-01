// LeadGenius maintenance records of 1 January 2027, against a local mock server:
//   0fcfbb5d, 7f2e994f, f02657be  `leads import` sends large lists in batches and resends unprocessed rows
//   8e2d7d62                      `maintenance ... list` reads every page, whatever the case of `type`
//   342448b1                      LGP_URL without https://
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeBaseUrl } from '../dist/core/api.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli', 'index.js');

let server;
let host; // 127.0.0.1:<port>, no scheme
let requests = [];
let respond = null;

before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://mock');
      const entry = { method: req.method, path: url.pathname, query: url.searchParams, body: body ? JSON.parse(body) : undefined };
      requests.push(entry);
      const out = respond(entry, requests.length);
      res.writeHead(out.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  host = `127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function run(args, responder, { url = `http://${host}` } = {}) {
  respond = responder;
  requests = [];
  const cwd = mkdtempSync(join(tmpdir(), 'lgp-maint-'));
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('LGP_')) delete env[k];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...env, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LGP_URL: url, LGP_API_KEY: 'lgp_test_key' },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code, stdout, stderr, requests }));
    child.stdin.end('');
  });
}

/** What the import route answers when it processes the first `capacity` rows of a request. */
function importAnswer(leads, capacity, { failName } = {}) {
  const results = leads.map((lead, index) => {
    if (index >= capacity) return { index, action: 'not_processed' };
    if (lead.firstName === failName) return { index, action: 'failed', error: 'bad row' };
    return { index, action: 'created', id: `id-${lead.firstName}` };
  });
  const created = results.filter((r) => r.action === 'created');
  const errors = results.filter((r) => r.action === 'failed').map((r) => ({ index: r.index, error: r.error }));
  const notProcessedIndexes = results.filter((r) => r.action === 'not_processed').map((r) => r.index);
  return {
    body: {
      success: true,
      data: {
        created: created.length, inserted: created.length, updated: 0, failed: errors.length,
        notProcessed: notProcessedIndexes.length, notProcessedIndexes, complete: notProcessedIndexes.length === 0,
        createdIds: created.map((r) => r.id), results, errors, warnings: [],
      },
    },
  };
}

const rows = (n) => Array.from({ length: n }, (_, i) => ({ firstName: `L${i}`, client_id: 'c1' }));
const importArgs = (leads, extra = {}) => ['--format', 'json', 'leads', 'import', '--data', JSON.stringify({ leads, ...extra })];
const names = (r) => r.body.leads.map((l) => l.firstName);

test('a large import is sent in batches of 50 and the unprocessed rows are sent again', async () => {
  const r = await run(importArgs(rows(120)), (req) => importAnswer(req.body.leads, 22, { failName: 'L70' }));
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.success, true);
  assert.equal(out.data.complete, true);
  assert.equal(out.data.created, 119);
  assert.equal(out.data.failed, 1);
  assert.deepEqual(out.data.notProcessedIndexes, []);
  assert.equal(out.data.requests, r.requests.length);
  assert.ok(r.requests.every((q) => q.body.leads.length <= 50));
  // indexes are those of the caller's list, not of a batch
  assert.deepEqual(out.data.errors, [{ index: 70, error: 'bad row' }]);
  assert.deepEqual(out.data.results.map((x) => x.index), Array.from({ length: 120 }, (_, i) => i));
  assert.equal(out.data.results[119].id, 'id-L119');
  // every row was processed exactly once
  const processed = r.requests.flatMap((q) => names(q).slice(0, 22));
  assert.deepEqual(processed, rows(120).map((l) => l.firstName));
  assert.match(r.stderr, /120 of 120 rows processed/);
});

test('a CSV import goes through the same batches', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lgp-csv-')), 'leads.csv');
  writeFileSync(file, `firstName\n${rows(60).map((l) => l.firstName).join('\n')}\n`);
  const r = await run(['--format', 'json', 'leads', 'import', '--file', file, '--client', 'c1'], (req) => importAnswer(req.body.leads, 100));
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => q.body.leads.length), [50, 10]);
  assert.equal(JSON.parse(r.stdout).data.created, 60);
});

test('an import that fits one request prints the response unchanged', async () => {
  const answer = importAnswer(rows(3), 3);
  const r = await run(importArgs(rows(3)), () => answer);
  assert.deepEqual(JSON.parse(r.stdout), answer.body);
  assert.equal(r.requests.length, 1);
});

test('a failed batch is not resent; the rows left are listed and lgp exits 1', async () => {
  const r = await run(importArgs(rows(120)), (req, n) => (n === 2
    ? { status: 500, body: { success: false, error: 'boom', code: 'INTERNAL' } }
    : importAnswer(req.body.leads, 50)));
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 2);
  const out = JSON.parse(r.stdout);
  assert.equal(out.success, false);
  assert.match(out.error, /70 of 120 rows not confirmed.*boom/);
  assert.equal(out.data.created, 50);
  assert.deepEqual(out.data.notProcessedIndexes, Array.from({ length: 70 }, (_, i) => i + 50));
});

test('a request the server processes nothing of stops the import', async () => {
  const r = await run(importArgs(rows(60)), (req, n) => importAnswer(req.body.leads, n === 1 ? 20 : 0));
  assert.equal(r.code, 1);
  assert.equal(r.requests.length, 2);
  const out = JSON.parse(r.stdout);
  assert.equal(out.code, 'IMPORT_NO_PROGRESS');
  assert.equal(out.data.notProcessed, 40);
});

test('a strict import keeps the whole batch in the first request; a refusal is printed unchanged', async () => {
  const resumed = await run(importArgs(rows(80), { strictMode: true }), (req) => importAnswer(req.body.leads, 60));
  assert.deepEqual(resumed.requests.map((q) => [q.body.leads.length, q.body.strictMode]), [[80, true], [20, true]]);

  const refusal = { success: false, error: 'Batch rejected: duplicate found at index 70', code: 'BATCH_DUPLICATE_DETECTED' };
  const rejected = await run(importArgs(rows(80), { strictMode: true }), () => ({ status: 409, body: refusal }));
  assert.equal(rejected.code, 1);
  assert.deepEqual(JSON.parse(rejected.stdout), refusal);
});

test('maintenance lists read every page and match the type in any case, newest first', async () => {
  const record = (id, type, day) => ({ id, type, createdAt: `2027-01-0${day}T00:00:00Z` });
  const responder = (req) => (req.query.get('nextToken')
    ? { body: { success: true, data: [record('c', 'bug', 3)] } }
    : { body: { success: true, data: [record('a', 'BUG', 1), record('b', 'enhancement', 2)], nextToken: 'p2' } });

  const bugs = await run(['--format', 'json', 'maintenance', 'bugs', 'list'], responder);
  const out = JSON.parse(bugs.stdout);
  assert.deepEqual(out.data.map((x) => x.id), ['c', 'a']);
  assert.equal(out.nextToken, undefined);
  assert.deepEqual(bugs.requests.map((q) => [q.query.get('limit'), q.query.get('nextToken')]), [['1000', null], ['1000', 'p2']]);

  const enhancements = await run(['--format', 'json', 'maintenance', 'enhancements', 'list'], responder);
  assert.deepEqual(JSON.parse(enhancements.stdout).data.map((x) => x.id), ['b']);
});

test('LGP_URL without a scheme is accepted', async () => {
  const r = await run(['maintenance', 'bugs', 'list'], () => ({ body: { success: true, data: [] } }), { url: host });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);

  assert.equal(normalizeBaseUrl('app.leadgenius.app'), 'https://app.leadgenius.app');
  assert.equal(normalizeBaseUrl(' app.leadgenius.app/ '), 'https://app.leadgenius.app');
  assert.equal(normalizeBaseUrl('localhost:3000'), 'http://localhost:3000');
  assert.equal(normalizeBaseUrl('http://example.test/base/'), 'http://example.test/base');
});
