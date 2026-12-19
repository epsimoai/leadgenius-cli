// lgp 3.11.0 (LeadGenius maintenance 15dfc27e, gap analysis PRs 2 and 4), against a local mock server:
// - `lgp sell linkedin identities import --client <id> --from-notes [--dry-run] [--yes]`: GET /leads
//   (client_id, fields id,notes,status, every page), the first provider id of each lead's notes,
//   leads with status duplicate skipped, POST /sell/linkedin/identities 100 items at a time, totals
//   only (never a provider id), the bulk-change confirmation (refused without a terminal and --yes).
// - `lgp sell linkedin accounts`: GET /sell/linkedin/accounts as a table (name, type, status, Sell
//   account, linked by another user, id …last6, webhooks), JSON passthrough.
// Server behaviour: docs/automation-api/28_Sell_LinkedIn.md of the LeadGenius repo
// (src/lib/linkedin/linkedinIdentityImport.server.ts, src/lib/linkedin/linkedinAccounts.server.ts).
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
const CLIENT = '879a8585-fe6d-48b7-8648-d658153ea960';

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
      const entry = { method: req.method, url: req.url, path: url.pathname, query: url.searchParams, body: body ? JSON.parse(body) : undefined };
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
  const cwd = mkdtempSync(join(tmpdir(), 'lgp-3110-'));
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

/** A 39-character LinkedIn provider id (ACoAA or ADoAA, then 34 characters). */
const pid = (n, prefix = 'ACoAA') => `${prefix}${'GKGVYQBZJKpDBtK2HsOji-Zk0_iw-'}${String(n).padStart(5, '0')}`;

/**
 * The client's leads: 200 with an id in notes (lead-0 has two: the first one counts), 30 with
 * status duplicate (also with an id), 10 without an id. Pages of 50 with an empty page in the middle.
 */
function clientLeads({ withId = 200, duplicates = 30, noId = 10 } = {}) {
  const leads = [];
  for (let i = 0; i < withId; i += 1) {
    const notes = i === 0
      ? `Tier A | LinkedIn provider_id: ${pid(0)} | also ${pid(99999, 'ADoAA')}`
      : `Tier ${i % 2 ? 'A' : 'B'} | LinkedIn provider_id: ${pid(i, i % 7 === 0 ? 'ADoAA' : 'ACoAA')} | ${i % 3} post(s)`;
    leads.push({ id: `lead-${i}`, notes, status: i % 5 === 0 ? 'qualified' : 'new' });
  }
  for (let i = 0; i < duplicates; i += 1) leads.push({ id: `dup-${i}`, notes: `Tier A | LinkedIn provider_id: ${pid(50000 + i)}`, status: 'duplicate' });
  for (let i = 0; i < noId; i += 1) leads.push({ id: `noid-${i}`, notes: i % 2 ? null : 'Tier C | no LinkedIn id', status: 'new' });
  return leads;
}

function pages(leads) {
  const out = [];
  for (let i = 0; i < leads.length; i += 50) out.push(leads.slice(i, i + 50));
  out.splice(2, 0, []); // an empty page that still has a nextToken
  return out;
}

/** Answers GET /leads page by page and POST /sell/linkedin/identities with created counts. */
function importResponder(leads, { onPost = null } = {}) {
  const all = pages(leads);
  return (r) => {
    if (r.method === 'GET' && r.path === `${A}/leads`) {
      const token = r.query.get('nextToken');
      const n = token ? Number(token.replace('tok-', '')) : 0;
      const next = n + 1 < all.length ? `tok-${n + 1}` : undefined;
      return { body: { success: true, data: all[n] ?? [], ...(next ? { nextToken: next } : {}), requestId: 'req-1' } };
    }
    if (r.method === 'POST' && r.path === `${A}/sell/linkedin/identities`) {
      if (onPost) {
        const custom = onPost(r);
        if (custom) return custom;
      }
      const items = r.body.items;
      const counts = { created: items.length, unchanged: 0, conflict: 0, invalid: 0, notFound: 0, duplicateItem: 0 };
      return { body: { success: true, data: { dryRun: !!r.body.dryRun, items: items.length, counts, results: items.map((it, index) => ({ index, leadId: it.leadId, outcome: 'created' })) }, requestId: 'req-2' } };
    }
    return undefined;
  };
}

const posts = (r) => r.requests.filter((q) => q.method === 'POST' && q.path === `${A}/sell/linkedin/identities`);
const leadReads = (r) => r.requests.filter((q) => q.method === 'GET' && q.path === `${A}/leads`);

function expectNoProviderIds(text, where) {
  assert.doesNotMatch(text, /A[CD]oAA/, `${where} holds a provider id`);
}

test('identities import reads every page of the client leads with client_id, limit 50 and fields id,notes,status', async () => {
  const r = await run(['sell', 'linkedin', 'identities', 'import', '--client', CLIENT, '--from-notes', '--yes'], { responder: importResponder(clientLeads()) });
  assert.equal(r.code, 0, r.stderr);
  const reads = leadReads(r);
  // 240 leads: 5 pages of 50 (the last has 40) plus the empty page.
  assert.equal(reads.length, 6);
  for (const q of reads) {
    assert.equal(q.query.get('client_id'), CLIENT);
    assert.equal(q.query.get('limit'), '50');
    assert.equal(q.query.get('fields'), 'id,notes,status');
  }
  assert.deepEqual(reads.map((q) => q.query.get('nextToken')), [null, 'tok-1', 'tok-2', 'tok-3', 'tok-4', 'tok-5']);
});

test('identities import sends the first provider id of each lead, skips duplicates and leads without one, 100 per request', async () => {
  const r = await run(['sell', 'linkedin', 'identities', 'import', '--client', CLIENT, '--from-notes', '--yes'], { responder: importResponder(clientLeads()) });
  assert.equal(r.code, 0, r.stderr);
  const sent = posts(r);
  assert.deepEqual(sent.map((q) => q.body.items.length), [100, 100]);
  for (const q of sent) assert.equal('dryRun' in q.body, false);
  const items = sent.flatMap((q) => q.body.items);
  assert.equal(items.length, 200);
  assert.deepEqual(items[0], { leadId: 'lead-0', providerId: pid(0) });
  assert.deepEqual(items[7], { leadId: 'lead-7', providerId: pid(7, 'ADoAA') });
  for (const it of items) {
    assert.match(it.providerId, /^A[CD]oAA[A-Za-z0-9_-]+$/);
    assert.equal(it.providerId.length, 39);
    assert.doesNotMatch(it.leadId, /^(dup|noid)-/);
  }
  // Totals only, and no provider id anywhere in the output.
  assert.match(r.stderr, /240 leads read, 200 with a provider id in notes, 30 skipped \(status duplicate\), 10 skipped \(no provider id\)/);
  assert.match(r.stderr, /Done: .*Created 200, unchanged 0, conflict 0, invalid 0, not found 0\./);
  expectNoProviderIds(r.stdout + r.stderr, 'output');
});

test('identities import with 201 ids sends 100, 100 and 1; the totals add the server counts', async () => {
  const leads = clientLeads({ withId: 201, duplicates: 0, noId: 0 });
  let n = 0;
  const r = await run(['--format', 'json', 'sell', 'linkedin', 'identities', 'import', '--client', CLIENT, '--from-notes', '--yes'], {
    responder: importResponder(leads, {
      onPost: (q) => {
        n += 1;
        if (n !== 2) return null;
        const counts = { created: 90, unchanged: 5, conflict: 3, invalid: 1, notFound: 1, duplicateItem: 0 };
        return { body: { success: true, data: { dryRun: false, items: 100, counts, results: [] } } };
      },
    }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(posts(r).map((q) => q.body.items.length), [100, 100, 1]);
  const out = JSON.parse(r.stdout);
  assert.equal(out.success, true);
  assert.deepEqual(out.data, {
    clientId: CLIENT,
    dryRun: false,
    leadsRead: 201,
    withProviderId: 201,
    skippedDuplicate: 0,
    skippedNoProviderId: 0,
    requests: 3,
    counts: { created: 191, unchanged: 5, conflict: 3, invalid: 1, notFound: 1, duplicateItem: 0 },
  });
  assert.match(r.stderr, /3 leads already have another provider id; they were not changed/);
  expectNoProviderIds(r.stdout + r.stderr, 'json output');
});

test('identities import --dry-run asks nothing, sends dryRun true and says nothing was written', async () => {
  const r = await run(['sell', 'linkedin', 'identities', 'import', '--client', CLIENT, '--from-notes', '--dry-run'], { responder: importResponder(clientLeads()) });
  assert.equal(r.code, 0, r.stderr);
  const sent = posts(r);
  assert.equal(sent.length, 2);
  for (const q of sent) assert.equal(q.body.dryRun, true);
  assert.match(r.stderr, /Dry run, nothing written: .*Would create 200/);
  assert.doesNotMatch(r.stderr, /Refusing/);
  expectNoProviderIds(r.stdout + r.stderr, 'dry-run output');
});

test('identities import without --yes and without a terminal refuses after reading, and writes nothing', async () => {
  const r = await run(['sell', 'linkedin', 'identities', 'import', '--client', CLIENT, '--from-notes'], { responder: importResponder(clientLeads()) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Refusing to run without confirmation: Store 200 LinkedIn provider ids as lead identities for client 879a8585-fe6d-48b7-8648-d658153ea960 \(2 requests of up to 100/);
  assert.match(r.stderr, /--yes/);
  assert.equal(leadReads(r).length, 6);
  assert.equal(posts(r).length, 0);
  expectNoProviderIds(r.stdout + r.stderr, 'refusal output');
});

test('identities import needs --client and --from-notes, before any request', async () => {
  for (const args of [
    ['sell', 'linkedin', 'identities', 'import', '--from-notes', '--yes'],
    ['sell', 'linkedin', 'identities', 'import', '--client', CLIENT, '--yes'],
  ]) {
    const r = await run(args, { responder: importResponder(clientLeads()) });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /--client|--from-notes/, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
  }
});

test('identities import: nothing to send when no lead has an id; a failed lead page stops before any write', async () => {
  let r = await run(['sell', 'linkedin', 'identities', 'import', '--client', CLIENT, '--from-notes', '--yes'], { responder: importResponder(clientLeads({ withId: 0, duplicates: 3, noId: 4 })) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /7 leads read, 0 with a provider id in notes, 3 skipped \(status duplicate\), 4 skipped \(no provider id\)/);
  assert.match(r.stderr, /Nothing to import\./);
  assert.equal(posts(r).length, 0);

  const base = importResponder(clientLeads());
  r = await run(['sell', 'linkedin', 'identities', 'import', '--client', CLIENT, '--from-notes', '--yes'], {
    responder: (q) => (q.method === 'GET' && q.query.get('nextToken') === 'tok-3'
      ? { status: 403, body: { success: false, code: 'CLIENT_FORBIDDEN', error: "client_id does not exist or belongs to a different company" } }
      : base(q)),
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Nothing was imported: the leads could not be read/);
  assert.equal(posts(r).length, 0);
});

test('identities import: a failed request stops the batches, prints the totals so far and exits 1', async () => {
  let n = 0;
  const r = await run(['sell', 'linkedin', 'identities', 'import', '--client', CLIENT, '--from-notes', '--yes'], {
    responder: importResponder(clientLeads(), {
      onPost: () => {
        n += 1;
        if (n === 2) {
          return { status: 503, body: { success: false, code: 'IDENTITY_IMPORT_UNAVAILABLE', error: 'The import stopped because a read or write failed.', details: { counts: { created: 40, unchanged: 0, conflict: 0, invalid: 0, notFound: 0, duplicateItem: 0 } } } };
        }
        return null;
      },
    }),
  });
  assert.equal(r.code, 1);
  assert.equal(posts(r).length, 2);
  assert.match(r.stderr, /The import stopped because a read or write failed/);
  assert.match(r.stderr, /Stopped after 1 of 2 requests: .*Created 140/);
  expectNoProviderIds(r.stdout + r.stderr, 'failure output');
});

test('identities import --help names the routes, the duplicate skip, the confirmation and the totals-only output', async () => {
  const r = await run(['sell', 'linkedin', 'identities', 'import', '--help']);
  assert.equal(r.code, 0);
  for (const s of ['--client', '--from-notes', '--dry-run', '--yes', 'GET /leads', 'POST /sell/linkedin/identities', 'status duplicate', 'never a provider id', 'never overwritten']) {
    assert.ok(r.stdout.replace(/\s+/g, ' ').includes(s), s);
  }
});

const ACCOUNTS = {
  keySaved: true,
  webhooksChecked: true,
  accounts: [
    { name: 'Gregoire Guillet', type: 'LINKEDIN', status: 'OK', sellAccount: true, linkedByOtherUser: false, accountIdLast6: 'U4EBLA', leadgeniusWebhooks: 2 },
    { name: 'T Teisseire', type: 'LINKEDIN', status: 'CREDENTIALS', sellAccount: false, linkedByOtherUser: true, accountIdLast6: 'J-QbYg', leadgeniusWebhooks: 0 },
    { name: 'ann@example.com', type: 'MAIL', status: 'OK', sellAccount: false, linkedByOtherUser: false, accountIdLast6: '000001', leadgeniusWebhooks: null },
  ],
};

test('`sell linkedin accounts` prints a table: name, type, status, Sell account, linked by another user, id …last6, webhooks', async () => {
  const r = await run(['sell', 'linkedin', 'accounts'], {
    responder: (q) => (q.path === `${A}/sell/linkedin/accounts` ? { body: { success: true, data: ACCOUNTS, requestId: 'r' } } : undefined),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].method, 'GET');
  for (const s of ['Gregoire Guillet', 'T Teisseire', 'ann@example.com', 'LINKEDIN', 'MAIL', 'CREDENTIALS', '…U4EBLA', '…J-QbYg', '…000001']) assert.ok(r.stdout.includes(s), s);
  for (const col of ['Name', 'Type', 'Status', 'Sell Account', 'Linked By Other User', 'Id', 'Webhooks']) assert.ok(r.stdout.includes(col), col);
  assert.doesNotMatch(r.stdout + r.stderr, /DGVgsk|ew87SW|A[CD]oAA/);
  assert.match(r.stderr, /3 Unipile accounts, 2 LinkedIn\. Sell uses "Gregoire Guillet" \(…U4EBLA\)\./);
});

test('`sell linkedin accounts --format json` passes the answer through; no key saved says where to add one', async () => {
  let r = await run(['--format', 'json', 'sell', 'linkedin', 'accounts'], {
    responder: () => ({ body: { success: true, data: ACCOUNTS, requestId: 'r' } }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).data, ACCOUNTS);

  r = await run(['sell', 'linkedin', 'accounts'], { responder: () => ({ body: { success: true, data: { keySaved: false, accounts: [], webhooksChecked: false } } }) });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /No Unipile key saved\. Add your own key in the app: Settings > Unipile\./);

  r = await run(['sell', 'linkedin', 'accounts'], { responder: () => ({ status: 409, body: { success: false, code: 'UNIPILE_KEY_REJECTED', error: 'Unipile refused your API key. Check the key in Settings > Unipile.' } }) });
  assert.equal(r.code, 1);
  assert.match(r.stderr + r.stdout, /Unipile refused your API key/);
});

test('package version is 3.11.0 or later (3.11.1 keeps the 3.11.0 commands)', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.(11\.\d+|1[2-9]\.\d+|[2-9]\d\.\d+|\d{3,}\.\d+)\s*$/);
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')).version;
  assert.equal(r.stdout.trim(), version);
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf-8'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf-8')).version, version);
  assert.match(readFileSync(join(ROOT, 'skills', 'leadgenius-cli', 'SKILL.md'), 'utf-8'), new RegExp(`version: "${version.replace(/\./g, '\\.')}"`));
});
