// lgp 3.10.0: `lgp leads update <id>`, PUT /leads/{id}, against a local mock server.
// Server behaviour: docs/automation-api/02_Leads.md of the LeadGenius repo
// (src/app/api/automation/leads/[id]/route.ts): the body is filtered through an
// allowlist, null clears a field, 400 NO_UPDATABLE_FIELDS / VALIDATION_ERROR, 404 NOT_FOUND.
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
      const out = custom ?? { body: { success: true, data: { id: 'lead-1' } } };
      res.writeHead(out.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function run(args, { responder = null, cwd = mkdtempSync(join(tmpdir(), 'lgp-3100-')) } = {}) {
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

const err = (status, code, error, details) => ({ status, body: { success: false, code, error, ...(details ? { details } : {}), requestId: 'req-1' } });

test('`leads update <id>` sends the documented flags as PUT /leads/{id}', async () => {
  const r = await run(['leads', 'update', 'lead-1', '--phone-validity', 'Valid', '--last-call-outcome', 'Callback Requested', '--format', 'json']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].method, 'PUT');
  assert.equal(r.requests[0].path, `${A}/leads/lead-1`);
  assert.equal(r.requests[0].apiKey, 'lgp_test_key');
  assert.deepEqual(r.requests[0].body, { phoneValidity: 'Valid', lastCallOutcome: 'Callback Requested' });
  assert.equal(JSON.parse(r.stdout).data.id, 'lead-1');
});

test('`leads update` sends --data as is (null clears a field) and the flags win over it', async () => {
  const r = await run(['leads', 'update', 'lead-1', '--data', '{"notes":"Asked for a demo","status":"new","title":null}', '--status', 'duplicate', '--employment-status', 'Left Company']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests[0].body, { notes: 'Asked for a demo', status: 'duplicate', title: null, employmentStatus: 'Left Company' });
});

test('`leads update` maps the calling flags of the CLI reference to their lead fields', async () => {
  const r = await run(['leads', 'update', 'lead-1', '--next-action-date', '2027-01-05T09:00:00Z', '--call-feedback', 'Wants pricing', '--persona-fit', 'Good fit', '--adjusted-score', '72.5']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests[0].body, { nextActionDate: '2027-01-05T09:00:00Z', callFeedbackSummary: 'Wants pricing', personaFitValidation: 'Good fit', adjustedLeadScore: 72.5 });
});

test('`leads update` encodes the lead id in the path', async () => {
  const r = await run(['leads', 'update', 'a/b c', '--status', 'new']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests[0].path, `${A}/leads/a%2Fb%20c`);
});

test('`leads update` refuses bad input before any request', async () => {
  for (const args of [
    ['leads', 'update', 'lead-1'],
    ['leads', 'update', 'lead-1', '--data', '{not json'],
    ['leads', 'update', 'lead-1', '--data', '["notes"]'],
    ['leads', 'update', 'lead-1', '--data', 'null'],
    ['leads', 'update', 'lead-1', '--data', '{}'],
    ['leads', 'update', 'lead-1', '--adjusted-score', 'high'],
  ]) {
    const r = await run(args);
    assert.equal(r.code, 1, args.join(' '));
    assert.ok(r.stderr.length > 0, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
  }
  const r = await run(['leads', 'update', 'lead-1']);
  assert.match(r.stderr, /Nothing to update/);
});

test('`leads update` shows the server errors and exits 1', async () => {
  let r = await run(['leads', 'update', 'nope', '--status', 'new'], { responder: () => err(404, 'NOT_FOUND', 'Lead not found', "No EnrichLead with id 'nope' found for your company") });
  assert.equal(r.code, 1);
  assert.match(r.stderr + r.stdout, /Lead not found/);

  r = await run(['leads', 'update', 'lead-1', '--phone-validity', 'Maybe'], { responder: () => err(400, 'VALIDATION_ERROR', 'Validation failed', 'phoneValidity must be one of: Valid, Wrong Number, Disconnected') });
  assert.equal(r.code, 1);
  assert.match(r.stderr + r.stdout, /Validation failed|phoneValidity must be one of/);

  r = await run(['leads', 'update', 'lead-1', '--data', '{"owner":"x"}'], { responder: () => err(400, 'NO_UPDATABLE_FIELDS', 'No updatable fields provided', 'Rejected fields: owner.') });
  assert.equal(r.code, 1);
  assert.match(r.stderr + r.stdout, /No updatable fields/);
});

test('`leads update --help` names the route and the field flags', async () => {
  const r = await run(['leads', 'update', '--help']);
  assert.equal(r.code, 0);
  for (const flag of ['--data', '--status', '--phone-validity', '--last-call-outcome', '--employment-status', '--next-action-date', '--call-feedback', '--persona-fit', '--adjusted-score']) assert.match(r.stdout, new RegExp(flag));
  assert.match(r.stdout, /PUT \/leads\/\{id\}/);
});

test('package version is 3.10.0, in package.json, package-lock.json, the plugin and the skill', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.10\.0\s*$/);
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf-8'));
  assert.equal(lock.version, '3.10.0');
  assert.equal(lock.packages[''].version, '3.10.0');
  assert.equal(JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf-8')).version, '3.10.0');
  assert.match(readFileSync(join(ROOT, 'skills', 'leadgenius-cli', 'SKILL.md'), 'utf-8'), /version: "3\.10\.0"/);
});
