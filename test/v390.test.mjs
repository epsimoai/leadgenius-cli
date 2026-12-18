// lgp 3.9.0: Sell > Responses, Epsimo AI classify and suggested replies, against a local mock server.
//   POST /sell/responses/price               lgp sell responses price            (read, free)
//   POST /sell/responses/classify            lgp sell responses classify         (write, paid)
//   GET  /sell/responses/classify?batch=     lgp sell responses classify-status  (read; applies the labels)
//   POST /sell/responses/{id}/draft          lgp sell responses draft            (write, paid)
//   GET  /sell/responses/{id}/draft          lgp sell responses draft-get        (read)
// Server behaviour: docs/automation-api/26_Sell_Responses.md of the LeadGenius repo
// (src/lib/automation/sellRoutes.server.ts). The price first, then the start with
// confirmCredits; a changed price answers 409 CREDITS_CONFIRMATION_REQUIRED with details.quote.
// Nothing is sent to a prospect: a suggested reply is printed as text.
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
      const entry = { method: req.method, url: req.url, path: req.url.split('?')[0], query: new URL(req.url, 'http://x').searchParams, body: body ? JSON.parse(body) : undefined, apiKey: req.headers['x-api-key'] };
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

function run(args, { responder = null, input = '', cwd = mkdtempSync(join(tmpdir(), 'lgp-390-')) } = {}) {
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
    child.stdin.end(input);
  });
}

const ok = (data, status = 200) => ({ status, body: { success: true, data, requestId: 'req-1' } });
const err = (status, code, error, details) => ({ status, body: { success: false, code, error, ...(details ? { details } : {}), requestId: 'req-1' } });
const paths = (r) => r.requests.map((q) => `${q.method} ${q.path.replace(A, '')}`);

const QUOTE = { credits: 0.5, threads: 1, replies: 2, repliesPerThread: 25, creditsPerThread: 0.5, model: 'GPT-6.1 Terra', assistantName: 'Epsimo AI Responses', remaining: 42, checkUnavailable: false, insufficient: false, paidBy: 'owner' };
const PRICE = { kind: 'classify', eligible: 2, mode: 'batch', skipped: { notFound: 0, optedOut: 1, labelled: 0, teamLabel: 0, noText: 0 }, quote: QUOTE };
const INBOX = { conversations: [{ id: 'conv-1', intent: null }, { id: 'conv-2', intent: null }, { id: 'conv-3', intent: 'interested' }], nextCursor: null };
const BATCH = 'rai_b_' + 'c'.repeat(40);
const DONE = { done: true, batches: [{ id: BATCH, state: 'done', count: 2, applied: { updated: 1, optedOut: 1, skipped: 0, dropped: 0 } }] };
const DRAFT = {
  conversation: { id: 'conv-1' }, draft: { subject: 'Re: pricing', body: 'Hello Claire,\n\nHere is our pricing.\n\n[Your name]' }, unreadable: false,
  thread: { userMessages: 1, runsIncluded: 20, nextCharged: false }, pending: false, stalled: false, failed: null, charged: 0.5, revision: false,
};
const UNAVAILABLE = 'Epsimo AI could not answer right now. Try again in a moment.';

/** A classify server: inbox, price, start, status. `start` may answer a 409 first. */
function classifyServer({ startAnswers = [() => ok({ pending: true, batches: [{ id: BATCH, count: 2 }], replies: 2, charged: 0.5 }, 202)], status = () => ok(DONE), price = () => ok(PRICE) } = {}) {
  let starts = 0;
  return (q) => {
    if (q.method === 'GET' && q.path === `${A}/sell/responses`) return ok(INBOX);
    if (q.method === 'POST' && q.path === `${A}/sell/responses/price`) return price(q);
    if (q.method === 'POST' && q.path === `${A}/sell/responses/classify`) return startAnswers[Math.min(starts++, startAnswers.length - 1)](q);
    if (q.method === 'GET' && q.path === `${A}/sell/responses/classify`) return status(q);
    return undefined;
  };
}

// --- price ---

test('`sell responses price --client` prices the unlabelled conversations of the inbox; nothing starts', async () => {
  const r = await run(['sell', 'responses', 'price', '--client', 'c1'], { responder: classifyServer() });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(paths(r), ['GET /sell/responses', 'POST /sell/responses/price']);
  assert.equal(r.requests[0].query.get('intent'), 'none');
  assert.equal(r.requests[0].query.get('clientId'), 'c1');
  // Only the unlabelled ones of the page.
  assert.deepEqual(r.requests[1].body, { clientId: 'c1', conversationIds: ['conv-1', 'conv-2'] });
  assert.match(r.stderr, /2 replies to classify with Epsimo AI\. Left out: 1 opted out\./);
  assert.match(r.stderr, /Cost: 0\.5 credits \(1 Epsimo AI Responses thread, GPT-6\.1 Terra\), billed to the company owner\./);
  assert.match(r.stderr, /Company owner's credits left: 42\./);
});

test('`sell responses price --conversation` prices the next suggested reply, or says it is included', async () => {
  let r = await run(['sell', 'responses', 'price', '--conversation', 'conv-1'], {
    responder: (q) => (q.path === `${A}/sell/responses/price` ? ok({ kind: 'draft', conversationId: 'conv-1', quote: { ...QUOTE, reason: 'new_thread', runsIncluded: 20 } }) : undefined),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests[0].body, { conversationId: 'conv-1' });
  assert.match(r.stderr, /Cost: 0\.5 credits/);
  r = await run(['sell', 'responses', 'price', '--conversation', 'conv-1'], { responder: () => ok({ kind: 'draft', quote: null, included: true, userMessages: 3 }) });
  assert.equal(r.code, 0);
  assert.match(r.stderr, /included in this conversation's Epsimo AI thread: no charge/);
});

test('`sell responses price` needs --client or --conversation, not both, and checks --mode before any request', async () => {
  for (const args of [[], ['--client', 'c1', '--conversation', 'x'], ['--client', 'c1', '--mode', 'all']]) {
    const r = await run(['sell', 'responses', 'price', ...args]);
    assert.equal(r.code, 1, args.join(' '));
    assert.equal(r.requests.length, 0, args.join(' '));
  }
});

// --- classify ---

test('`sell responses classify --estimate-only` prints the price and starts nothing', async () => {
  const r = await run(['sell', 'responses', 'classify', '--client', 'c1', '--estimate-only'], { responder: classifyServer() });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(paths(r), ['GET /sell/responses', 'POST /sell/responses/price']);
  assert.match(r.stderr, /Classify 2 replies of client c1 with Epsimo AI/);
});

test('`sell responses classify` without --yes and without a terminal refuses: nothing is started', async () => {
  const r = await run(['sell', 'responses', 'classify', '--client', 'c1', '--ids', 'conv-1,conv-2'], { responder: classifyServer() });
  assert.equal(r.code, 1);
  assert.deepEqual(paths(r), ['POST /sell/responses/price']);
  assert.match(r.stderr, /Refusing to run without confirmation: This uses the Epsimo AI credits of your company owner: classify 2 replies with Epsimo AI for 0\.5 credits/);
});

test('`sell responses classify --yes` starts with the confirmed price, waits and prints the labels', async () => {
  const r = await run(['sell', 'responses', 'classify', '--client', 'c1', '--ids', 'conv-1,conv-2', '--yes', '--interval', '0.05', '--request-id', 'cli-classify-0001'], { responder: classifyServer() });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(paths(r), ['POST /sell/responses/price', 'POST /sell/responses/classify', 'GET /sell/responses/classify']);
  assert.deepEqual(r.requests[1].body, { clientId: 'c1', conversationIds: ['conv-1', 'conv-2'], requestId: 'cli-classify-0001', confirmCredits: 0.5 });
  assert.equal(r.requests[2].query.get('batch'), BATCH);
  assert.match(r.stderr, /Epsimo AI labelled 2 conversations\./);
  assert.match(r.stderr, /1 contact asked not to be contacted again and was opted out \(an owner or admin can undo it in the app\)\./);
});

test('a changed price: the 409 shows the new quote; --yes resends only when it is not higher', async () => {
  // Lower: resent at the new price.
  let r = await run(['sell', 'responses', 'classify', '--client', 'c1', '--ids', 'conv-1,conv-2', '--yes', '--no-wait'], {
    responder: classifyServer({
      startAnswers: [
        () => err(409, 'CREDITS_CONFIRMATION_REQUIRED', 'Check the cost of the Epsimo AI classification and confirm.', { quote: { ...QUOTE, credits: 0.25 } }),
        () => ok({ pending: true, batches: [{ id: BATCH, count: 2 }], replies: 2, charged: 0.25 }, 202),
      ],
    }),
  });
  assert.equal(r.code, 0, r.stderr);
  const starts = r.requests.filter((q) => q.path === `${A}/sell/responses/classify`);
  assert.deepEqual(starts.map((q) => q.body.confirmCredits), [0.5, 0.25]);
  assert.equal(starts[0].body.requestId, starts[1].body.requestId);
  assert.match(r.stderr, /The estimate is now 0\.25 credits \(not more than the 0\.5 credits accepted\): sending it again\./);
  assert.match(r.stderr, new RegExp(`classify-status ${BATCH} --wait`));

  // Higher: not resent, exit 1 with the server's message.
  r = await run(['sell', 'responses', 'classify', '--client', 'c1', '--ids', 'conv-1,conv-2', '--yes'], {
    responder: classifyServer({ startAnswers: [() => err(409, 'CREDITS_CONFIRMATION_REQUIRED', 'Check the cost of the Epsimo AI classification and confirm.', { quote: { ...QUOTE, credits: 1 } })] }),
  });
  assert.equal(r.code, 1);
  assert.equal(r.requests.filter((q) => q.path === `${A}/sell/responses/classify`).length, 1);
  assert.match(r.stdout + r.stderr, /CREDITS_CONFIRMATION_REQUIRED|Check the cost/);
});

test('`sell responses classify` stops before the start when nothing is eligible or the owner lacks credits', async () => {
  let r = await run(['sell', 'responses', 'classify', '--client', 'c1', '--ids', 'conv-3', '--yes'], { responder: classifyServer({ price: () => ok({ ...PRICE, eligible: 0, quote: null, skipped: { labelled: 1 } }) }) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Nothing to classify/);
  assert.equal(r.requests.some((q) => q.path === `${A}/sell/responses/classify`), false);
  r = await run(['sell', 'responses', 'classify', '--client', 'c1', '--ids', 'conv-1', '--yes'], { responder: classifyServer({ price: () => ok({ ...PRICE, quote: { ...QUOTE, insufficient: true, remaining: 0 } }) }) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /credits do not cover this classification \(0\.5 needed, 0 left\)\. Credits cannot be bought through LeadGenius or lgp/);
  assert.equal(r.requests.some((q) => q.path === `${A}/sell/responses/classify`), false);
});

test('a failed batch prints the Epsimo AI message and how to try again; classify-status reads several batches', async () => {
  const failed = { done: true, batches: [{ id: BATCH, state: 'failed', count: 2, code: 'EPSIMO_UNAVAILABLE', message: UNAVAILABLE, canRetry: true }] };
  let r = await run(['sell', 'responses', 'classify-status', BATCH], { responder: (q) => (q.path === `${A}/sell/responses/classify` ? ok(failed) : undefined) });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(UNAVAILABLE), r.stderr);
  assert.match(r.stderr, /Try again from the app \(Sell > Responses\): it resends the batch on the thread already charged, with no new charge\./);
  assert.deepEqual(paths(r), ['GET /sell/responses/classify']);

  // Five batch ids: two reads (the server takes 4 at a time).
  const ids = Array.from({ length: 5 }, (_, i) => `rai_b_${String(i).repeat(40)}`);
  r = await run(['sell', 'responses', 'classify-status', ids.join(',')], {
    responder: (q) => ok({ done: true, batches: q.query.get('batch').split(',').map((id) => ({ id, state: 'done', applied: { updated: 1, optedOut: 0 } })) }),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.requests.map((q) => q.query.get('batch').split(',').length), [4, 1]);
  assert.match(r.stderr, /Epsimo AI labelled 5 conversations\./);
});

// --- draft ---

test('`sell responses draft` without --yes refuses; with --yes it confirms the price and prints the text only', async () => {
  const responder = (q) => {
    if (q.path === `${A}/sell/responses/price`) return ok({ kind: 'draft', conversationId: 'conv-1', quote: { ...QUOTE, reason: 'new_thread', runsIncluded: 20 } });
    if (q.method === 'POST' && q.path === `${A}/sell/responses/conv-1/draft`) return ok(DRAFT);
    return undefined;
  };
  let r = await run(['sell', 'responses', 'draft', 'conv-1'], { responder });
  assert.equal(r.code, 1);
  assert.deepEqual(paths(r), ['POST /sell/responses/price']);
  assert.match(r.stderr, /Refusing to run without confirmation/);

  r = await run(['sell', 'responses', 'draft', 'conv-1', '--yes', '--instructions', 'Propose a call', '--request-id', 'cli-draft-00001'], { responder });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(paths(r), ['POST /sell/responses/price', 'POST /sell/responses/conv-1/draft']);
  assert.deepEqual(r.requests[1].body, { requestId: 'cli-draft-00001', confirmCredits: 0.5, instructions: 'Propose a call' });
  assert.equal(r.stdout, 'Subject: Re: pricing\n\nHello Claire,\n\nHere is our pricing.\n\n[Your name]\n');
  assert.match(r.stderr, /Nothing was sent: edit it, then copy it into the platform\./);
  assert.match(r.stderr, /19 requests left in this conversation's thread/);
});

test('`sell responses draft --estimate-only` prints the price and asks for nothing', async () => {
  const r = await run(['sell', 'responses', 'draft', 'conv-1', '--estimate-only'], {
    responder: (q) => (q.path === `${A}/sell/responses/price` ? ok({ kind: 'draft', quote: { ...QUOTE, reason: 'new_thread' } }) : undefined),
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(paths(r), ['POST /sell/responses/price']);
  assert.match(r.stderr, /opens conversation conv-1's Epsimo AI thread; the next 20 requests are included/);
});

test('an included request needs no confirmation; a pending answer is read with draft GET until ready', async () => {
  let reads = 0;
  const r = await run(['sell', 'responses', 'draft', 'conv-1', '--interval', '0.05'], {
    responder: (q) => {
      if (q.path === `${A}/sell/responses/price`) return ok({ kind: 'draft', quote: null, included: true, userMessages: 1 });
      if (q.method === 'POST') return ok({ pending: true, draft: null, charged: 0, revision: true }, 202);
      reads += 1;
      return ok(reads < 2 ? { ...DRAFT, pending: true, draft: null } : { ...DRAFT, thread: { userMessages: 2, runsIncluded: 20, nextCharged: false } });
    },
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(paths(r), ['POST /sell/responses/price', 'POST /sell/responses/conv-1/draft', 'GET /sell/responses/conv-1/draft', 'GET /sell/responses/conv-1/draft']);
  assert.equal(r.requests[1].body.confirmCredits, undefined);
  assert.match(r.stdout, /Hello Claire/);
  assert.match(r.stderr, /\(included\)/);
});

test('a failed suggested reply prints the Epsimo AI message and says asking again reuses the thread', async () => {
  const r = await run(['sell', 'responses', 'draft', 'conv-1'], {
    responder: (q) => {
      if (q.path === `${A}/sell/responses/price`) return ok({ kind: 'draft', quote: null, included: true });
      return err(503, 'EPSIMO_UNAVAILABLE', UNAVAILABLE, { charged: 0, retry: 'Ask again with a new requestId: the same thread, no new charge.' });
    },
  });
  assert.equal(r.code, 1);
  assert.ok((r.stdout + r.stderr).includes(UNAVAILABLE));
  assert.match(r.stderr, /Ask again: lgp sell responses draft conv-1 \(the same thread, no new charge\)\./);
});

test('`sell responses draft-get` prints the text, or the failure', async () => {
  let r = await run(['sell', 'responses', 'draft-get', 'conv-1'], { responder: () => ok(DRAFT) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(paths(r), ['GET /sell/responses/conv-1/draft']);
  assert.match(r.stdout, /^Subject: Re: pricing/);
  r = await run(['sell', 'responses', 'draft-get', 'conv-1'], { responder: () => ok({ ...DRAFT, draft: null, failed: { code: 'EPSIMO_UNAVAILABLE', message: UNAVAILABLE } }) });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(UNAVAILABLE));
  r = await run(['--format', 'json', 'sell', 'responses', 'draft-get', 'conv-1'], { responder: () => ok(DRAFT) });
  assert.equal(JSON.parse(r.stdout).data.draft.subject, 'Re: pricing');
});

test('the 3.9.0 commands call LeadGenius only, never a sending route', async () => {
  const r = await run(['sell', 'responses', 'classify', '--client', 'c1', '--yes', '--interval', '0.05'], { responder: classifyServer() });
  assert.equal(r.code, 0, r.stderr);
  for (const q of r.requests) {
    assert.ok(q.path.startsWith(`${A}/sell/responses`), q.path);
    assert.doesNotMatch(q.path, /send|reply|linkedin|woodpecker/i, q.path);
    assert.equal(q.apiKey, 'lgp_test_key');
  }
  const help = await run(['sell', 'responses', 'draft', '--help']);
  assert.match(help.stdout, /nothing is sent/i);
  assert.match(help.stdout, /Epsimo AI Responses/);
});

test('package version is 3.9.0, in package.json, package-lock.json and the plugin', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.9\.0\s*$/);
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf-8'));
  assert.equal(lock.version, '3.9.0');
  assert.equal(lock.packages[''].version, '3.9.0');
  assert.equal(JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf-8')).version, '3.9.0');
});
