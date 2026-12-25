// Contract sync test: the lgp commands and the LeadGenius automation routes must agree.
// contract/automation-contract.json is a copy of the file the LeadGenius repo generates from
// src/lib/automation/contract.ts. Refresh it with `npm run sync-contract -- <path to that repo>`.
//
// 1. Every contract operation with a `cli` command whose `cliSince` is at most this
//    package's version (no `cliSince`: shipped before 3.2.0) has that command.
// 2. Every /api/automation request a command sends, run against a local mock server
//    with placeholder arguments, is a method + path of the contract.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli', 'index.js');
const contract = JSON.parse(readFileSync(join(ROOT, 'contract', 'automation-contract.json'), 'utf-8'));
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')).version;
const BASE = contract.basePath || '/api/automation';

/** -1, 0 or 1, comparing x.y.z versions numerically. */
function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  }
  return 0;
}

function pathRegex(template) {
  const escaped = template.split(/\{[^}]+\}/).map((s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('[^/]+');
  return new RegExp(`^${escaped}$`);
}
const OPERATIONS = contract.operations.map((op) => ({ ...op, regex: pathRegex(op.path) }));

function inContract(method, path) {
  return OPERATIONS.some((op) => op.method === method && op.regex.test(path));
}

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('LGP_')) delete env[k];
  return { ...env, ...extra };
}

function run(args, { home, env = {}, timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: home,
      env: cleanEnv({ HOME: home, USERPROFILE: home, APPDATA: home, ...env }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end('');
  });
}

let commands;

before(async () => {
  const home = mkdtempSync(join(tmpdir(), 'lgp-contract-'));
  const r = await run(['__commands'], { home });
  assert.equal(r.code, 0, r.stderr);
  commands = JSON.parse(r.stdout);
});

test('the contract copy is a LeadGenius automation contract', () => {
  assert.ok(Array.isArray(contract.operations) && contract.operations.length > 0);
  for (const op of contract.operations) {
    assert.match(op.method, /^(GET|POST|PUT|PATCH|DELETE)$/, op.id);
    assert.ok(op.path.startsWith('/'), op.id);
  }
});

test(`every contract command with cliSince <= ${version} exists in lgp`, () => {
  const paths = new Set(commands.map((c) => c.path));
  const due = contract.operations.filter((op) => op.cli && (!op.cliSince || compareVersions(op.cliSince, version) <= 0));
  assert.ok(due.length > 0);
  const missing = due.filter((op) => !paths.has(op.cli)).map((op) => `${op.method} ${op.path} -> lgp ${op.cli}`);
  assert.deepEqual(missing, [], `contract commands missing from lgp:\n${missing.join('\n')}`);
});

test('3.9.0 adds the Responses Epsimo AI operations: price (read, free), classify and draft (write, paid) and their two reads', () => {
  const new390 = contract.operations.filter((op) => op.cliSince === '3.9.0');
  const byId = new Map(new390.map((op) => [op.id, op]));
  assert.deepEqual([...byId.keys()].sort(), ['sell.responses.classify', 'sell.responses.classify.status', 'sell.responses.draft', 'sell.responses.draft.get', 'sell.responses.price']);
  const paths = new Set(commands.map((c) => c.path));
  for (const op of new390) assert.ok(paths.has(op.cli), `lgp ${op.cli}`);
  assert.deepEqual(
    [byId.get('sell.responses.price')].map((op) => [op.method, op.path, op.permission, !!op.paid, op.cli]),
    [['POST', '/sell/responses/price', 'read', false, 'sell responses price']],
  );
  for (const id of ['sell.responses.classify', 'sell.responses.draft']) {
    const op = byId.get(id);
    assert.equal(op.method, 'POST', id);
    assert.equal(op.permission, 'write', id);
    assert.equal(op.paid, true, id);
  }
  for (const id of ['sell.responses.classify.status', 'sell.responses.draft.get']) {
    const op = byId.get(id);
    assert.equal(op.method, 'GET', id);
    assert.equal(op.permission, 'read', id);
    assert.ok(!op.paid, id);
  }
  assert.equal(byId.get('sell.responses.classify').cli, 'sell responses classify');
  assert.equal(byId.get('sell.responses.draft').cli, 'sell responses draft');
  // Try again of a failed classification batch stays in the app; nothing sends a reply.
  const notExposed = new Set((contract.notExposed ?? []).map((e) => e.id));
  assert.ok(notExposed.has('sell.responses.classify.retry'));
  for (const c of commands) assert.doesNotMatch(c.path, /^sell responses (send|reply)/, c.path);
});

test('3.11.0 adds the LinkedIn identities import (write) and the Unipile accounts list (read), free, without MCP tools', () => {
  // LeadGenius maintenance 15dfc27e, gap analysis PRs 2 and 4.
  const new3110 = contract.operations.filter((op) => op.cliSince === '3.11.0');
  const byId = new Map(new3110.map((op) => [op.id, op]));
  assert.deepEqual([...byId.keys()].sort(), ['sell.linkedin.accounts', 'sell.linkedin.identities.import']);
  assert.deepEqual(
    ['sell.linkedin.identities.import', 'sell.linkedin.accounts'].map((id) => { const op = byId.get(id); return [op.method, op.path, op.permission, !!op.paid, op.cli, op.mcp]; }),
    [
      ['POST', '/sell/linkedin/identities', 'write', false, 'sell linkedin identities import', null],
      ['GET', '/sell/linkedin/accounts', 'read', false, 'sell linkedin accounts', null],
    ],
  );
  const paths = new Set(commands.map((c) => c.path));
  for (const op of new3110) assert.ok(paths.has(op.cli), `lgp ${op.cli}`);
  // Choosing the account and setting LinkedIn up stay in the app.
  const notExposed = new Map((contract.notExposed ?? []).map((e) => [e.id, e]));
  assert.match(notExposed.get('sell.linkedin.setup').webRoute, /GET \/api\/unipile\/linkedin\/accounts/);
  for (const c of commands) assert.doesNotMatch(c.path, /^sell linkedin (accounts|identities) (set|use|pick|delete|remove)/, c.path);
});

test('3.8.0 adds no operation: the 3 Sell LinkedIn operations stay, and choosing or switching the provider is web only', () => {
  // gtm-api design, decision 18: status gains provider and the gtm-api budget, queue rows gain provider; no new operation.
  assert.equal(contract.operations.filter((op) => op.cliSince === '3.8.0').length, 0, 'no operation with cliSince 3.8.0');
  const linkedinOps = contract.operations.filter((op) => op.id.startsWith('sell.linkedin.') && op.cliSince !== '3.11.0').map((op) => op.id).sort();
  assert.deepEqual(linkedinOps, ['sell.linkedin.queue.cancel', 'sell.linkedin.queue.list', 'sell.linkedin.status']);
  const paths = new Set(commands.map((c) => c.path));
  for (const cli of ['sell linkedin status', 'sell linkedin queue list', 'sell linkedin queue cancel']) assert.ok(paths.has(cli), `lgp ${cli}`);
  for (const c of commands) assert.doesNotMatch(c.path, /^sell linkedin (switch|send|invite|setup|pause|provider)/, c.path);
  const notExposed = new Map((contract.notExposed ?? []).map((e) => [e.id, e]));
  for (const id of ['sell.linkedin.send', 'sell.linkedin.setup', 'sell.linkedin.pause', 'sell.linkedin.history', 'sell.linkedin.switch']) assert.ok(notExposed.has(id), id);
  assert.equal(notExposed.get('sell.linkedin.switch').webRoute, 'GET|POST /api/linkedin/switch');
  assert.match(notExposed.get('sell.linkedin.setup').webRoute, /\/api\/linkedin\/gtm-api\/setup/);
  assert.match(notExposed.get('sell.linkedin.setup').webRoute, /\/api\/unipile\/linkedin\/setup/);
});

test('3.12.0 adds the 8 Engagement autopilot operations: 4 reads, pause and resume of a run or a lead (free); the rest is web only', () => {
  // Autopilot design decision 26 (LeadGenius PR #456): read runs, the sheet and Your actions; pause or resume a run or one lead.
  const new3120 = contract.operations.filter((op) => op.cliSince === '3.12.0');
  const rows = new3120.map((op) => [op.id, op.method, op.path, op.permission, !!op.paid, op.cli, op.mcp]).sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepEqual(rows, [
    ['sell.autopilot.actions.list', 'GET', '/sell/autopilot/actions', 'read', false, 'sell autopilot actions', 'list_autopilot_actions'],
    ['sell.autopilot.leads.list', 'GET', '/sell/autopilot/runs/{id}/leads', 'read', false, 'sell autopilot leads list', 'list_autopilot_leads'],
    ['sell.autopilot.leads.pause', 'POST', '/sell/autopilot/runs/{id}/leads/{leadId}/pause', 'write', false, 'sell autopilot leads pause', 'pause_autopilot_lead'],
    ['sell.autopilot.leads.resume', 'POST', '/sell/autopilot/runs/{id}/leads/{leadId}/resume', 'write', false, 'sell autopilot leads resume', 'resume_autopilot_lead'],
    ['sell.autopilot.runs.get', 'GET', '/sell/autopilot/runs/{id}', 'read', false, 'sell autopilot runs get', 'get_autopilot_run'],
    ['sell.autopilot.runs.list', 'GET', '/sell/autopilot/runs', 'read', false, 'sell autopilot runs list', 'list_autopilot_runs'],
    ['sell.autopilot.runs.pause', 'POST', '/sell/autopilot/runs/{id}/pause', 'write', false, 'sell autopilot runs pause', 'pause_autopilot_run'],
    ['sell.autopilot.runs.resume', 'POST', '/sell/autopilot/runs/{id}/resume', 'write', false, 'sell autopilot runs resume', 'resume_autopilot_run'],
  ]);
  const byPath = new Map(commands.map((c) => [c.path, c]));
  for (const op of new3120) assert.ok(byPath.has(op.cli), `lgp ${op.cli}`);
  // Arguments: <runId>, and <runId> <leadId> for one lead.
  const args = (cli) => byPath.get(cli).args.map((a) => [a.name, a.required]);
  for (const cli of ['sell autopilot runs get', 'sell autopilot runs pause', 'sell autopilot runs resume', 'sell autopilot leads list']) assert.deepEqual(args(cli), [['runId', true]], cli);
  for (const cli of ['sell autopilot leads pause', 'sell autopilot leads resume']) assert.deepEqual(args(cli), [['runId', true], ['leadId', true]], cli);
  // Starting runs, settings, Pause all, playbooks, step assistants, prompts, tests, approvals, the lead panel and the mailbox are web only.
  const notExposed = new Set((contract.notExposed ?? []).map((e) => e.id));
  for (const id of ['sell.autopilot.runs.start', 'sell.autopilot.settings', 'sell.autopilot.pause_all', 'sell.autopilot.playbooks', 'sell.autopilot.agents',
    'sell.autopilot.prompts', 'sell.autopilot.tests', 'sell.autopilot.approvals', 'sell.autopilot.leads.edit', 'sell.autopilot.mailbox']) assert.ok(notExposed.has(id), id);
  const autopilotLeaves = commands.filter((c) => c.leaf && c.path.startsWith('sell autopilot ')).map((c) => c.path).sort();
  assert.deepEqual(autopilotLeaves, new3120.map((op) => op.cli).sort());
});

test('3.13.0 adds the 11 Responses Epsimo AI analysis operations: settings, usage, instructions, free test and actions, all free, with their MCP tools', () => {
  // Inbound analysis design section 5 (LeadGenius contract: cliSince moved from 3.11.0 to 3.13.0).
  const new3130 = contract.operations.filter((op) => op.cliSince === '3.13.0');
  const rows = new3130.map((op) => [op.id, op.method, op.path, op.permission, !!op.paid, op.cli, op.mcp]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  assert.deepEqual(rows, [
    ['sell.responses.actions.apply', 'POST', '/sell/responses/{id}/actions/{actionId}/apply', 'write', false, 'sell responses action', 'apply_response_action'],
    ['sell.responses.actions.dismiss', 'POST', '/sell/responses/{id}/actions/{actionId}/dismiss', 'write', false, 'sell responses action-dismiss', 'dismiss_response_action'],
    ['sell.responses.actions.undo', 'POST', '/sell/responses/{id}/actions/{actionId}/undo', 'write', false, 'sell responses action-undo', 'undo_response_action'],
    ['sell.responses.ai.prompts.activate', 'POST', '/sell/responses/ai/prompts/activate', 'write', false, 'sell responses ai prompt-activate', 'activate_responses_prompt'],
    ['sell.responses.ai.prompts.create', 'POST', '/sell/responses/ai/prompts', 'write', false, 'sell responses ai prompt-save', 'save_responses_prompt'],
    ['sell.responses.ai.prompts.list', 'GET', '/sell/responses/ai/prompts', 'read', false, 'sell responses ai prompts', 'list_responses_prompts'],
    ['sell.responses.ai.prompts.reset', 'POST', '/sell/responses/ai/prompts/reset', 'write', false, 'sell responses ai prompt-reset', 'reset_responses_prompt'],
    ['sell.responses.ai.settings.get', 'GET', '/sell/responses/ai/settings', 'read', false, 'sell responses ai settings', 'get_responses_ai_settings'],
    ['sell.responses.ai.settings.update', 'PATCH', '/sell/responses/ai/settings', 'write', false, 'sell responses ai set', 'update_responses_ai_settings'],
    ['sell.responses.ai.test', 'POST', '/sell/responses/ai/test', 'write', false, 'sell responses ai test', 'test_responses_prompt'],
    ['sell.responses.ai.usage', 'GET', '/sell/responses/ai/usage', 'read', false, 'sell responses ai usage', 'get_responses_ai_usage'],
  ]);
  const byPath = new Map(commands.map((c) => [c.path, c]));
  for (const op of new3130) assert.ok(byPath.has(op.cli), `lgp ${op.cli}`);
  const args = (cli) => byPath.get(cli).args.map((a) => [a.name, a.required]);
  for (const cli of ['sell responses action', 'sell responses action-dismiss', 'sell responses action-undo']) assert.deepEqual(args(cli), [['conversationId', true], ['actionId', true]], cli);
  assert.deepEqual(args('sell responses ai prompt-activate'), [['versionId', true]]);
  for (const cli of ['sell responses ai prompts', 'sell responses ai prompt-save', 'sell responses ai prompt-reset', 'sell responses ai settings', 'sell responses ai set', 'sell responses ai test', 'sell responses ai usage']) {
    assert.deepEqual(args(cli), [], cli);
  }
  const aiLeaves = commands.filter((c) => c.leaf && c.path.startsWith('sell responses ai ')).map((c) => c.path).sort();
  assert.deepEqual(aiLeaves, new3130.map((op) => op.cli).filter((cli) => cli.startsWith('sell responses ai ')).sort());
  // The opt-out Undo, sources and Try again of a failed classification stay in the app; nothing sends.
  const notExposed = new Set((contract.notExposed ?? []).map((e) => e.id));
  for (const id of ['sell.responses.opt_out.undo', 'sell.responses.sources.manage', 'sell.responses.classify.retry']) assert.ok(notExposed.has(id), id);
  for (const c of commands) assert.doesNotMatch(c.path, /^sell responses (ai )?(send|reply|opt-out|rollback)/, c.path);
});

test('3.14.0 adds Find leads with Epsimo AI (start paid, read free) and the market territories list (read, free), with their MCP tools', () => {
  // LeadGenius contract: the agent lead search moved from 3.13.0 (a release without it) to 3.14.0; territories.list is new.
  const new3140 = contract.operations.filter((op) => op.cliSince === '3.14.0');
  const rows = new3140.map((op) => [op.id, op.method, op.path, op.permission, !!op.paid, op.cli, op.mcp]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  assert.deepEqual(rows, [
    ['lead_generation.agent.get', 'GET', '/lead-generation/agent/{searchId}', 'read', false, 'leads agent-search status', 'get_agent_lead_search'],
    ['lead_generation.agent.start', 'POST', '/lead-generation/agent', 'write', true, 'leads agent-search start', 'start_agent_lead_search'],
    ['territories.list', 'GET', '/territories', 'read', false, 'territories list', 'list_market_territories'],
  ]);
  const byPath = new Map(commands.map((c) => [c.path, c]));
  for (const op of new3140) assert.ok(byPath.has(op.cli), `lgp ${op.cli}`);
  const args = (cli) => byPath.get(cli).args.map((a) => [a.name, a.required]);
  assert.deepEqual(args('leads agent-search status'), [['searchId', true]]);
  assert.deepEqual(args('leads agent-search start'), []);
  assert.deepEqual(args('territories list'), []);
  const longs = (cli) => byPath.get(cli).options.map((o) => o.long);
  for (const flag of ['--icp', '--client', '--target', '--wait', '--yes']) assert.ok(longs('leads agent-search start').includes(flag), flag);
  assert.ok(byPath.get('leads agent-search start').options.find((o) => o.long === '--icp').mandatory, '--icp is required');
  assert.ok(longs('territories list').includes('--client'));
  // The territory filter is a query parameter of the shipped companies.list operation, not a new operation.
  const companiesList = contract.operations.find((op) => op.id === 'companies.list');
  assert.deepEqual([companiesList.method, companiesList.path, companiesList.cli], ['GET', '/companies', 'companies list']);
  assert.ok(longs('companies list').includes('--territory'));
  const agentLeaves = commands.filter((c) => c.leaf && c.path.startsWith('leads agent-search ')).map((c) => c.path).sort();
  assert.deepEqual(agentLeaves, ['leads agent-search start', 'leads agent-search status']);
  const territoryLeaves = commands.filter((c) => c.leaf && c.path.startsWith('territories ')).map((c) => c.path);
  assert.deepEqual(territoryLeaves, ['territories list']);
  // The chat, "Find 25 more", Stop, the assistant setups, Market Intelligence and the Territory Workbench session routes stay in the app.
  const notExposed = new Set((contract.notExposed ?? []).map((e) => e.id));
  for (const id of ['lead_generation.agent.chat', 'lead_generation.agent.setup', 'market_intelligence.workbench', 'market_intelligence.agent.setup', 'territory_workbench.session']) assert.ok(notExposed.has(id), id);
  for (const c of commands) assert.doesNotMatch(c.path, /^(leads agent-search (chat|more|stop|setup)|market( |$)|territories (create|update|delete|handoff))/, c.path);
});
test('the 3.7.0 commands of the contract are all present', () => {
  const paths = new Set(commands.map((c) => c.path));
  const new370 = contract.operations.filter((op) => op.cliSince === '3.7.0');
  assert.equal(new370.length, 3, `expected the 3 Sell LinkedIn operations in the contract, got ${new370.length}`);
  for (const op of new370) {
    assert.ok(paths.has(op.cli), `lgp ${op.cli}`);
    assert.equal(op.permission, op.method === 'GET' ? 'read' : 'write', `${op.method} ${op.path}`);
    assert.ok(!op.paid, `${op.method} ${op.path} is free`);
  }
  for (const cli of ['sell linkedin status', 'sell linkedin queue list', 'sell linkedin queue cancel']) {
    assert.ok(new370.some((op) => op.cli === cli), `contract entry for lgp ${cli}`);
  }
  // Sending, setup, pause and history import stay web only (LinkedIn v2 decision 20).
  const notExposed = new Set((contract.notExposed ?? []).map((e) => e.id));
  for (const id of ['sell.linkedin.send', 'sell.linkedin.setup', 'sell.linkedin.pause', 'sell.linkedin.history']) assert.ok(notExposed.has(id), id);
});

test('the 3.6.0 commands of the contract are all present', () => {
  const paths = new Set(commands.map((c) => c.path));
  const new360 = contract.operations.filter((op) => op.cliSince === '3.6.0');
  assert.ok(new360.length >= 17, `expected the 3.6.0 Sell Responses, radar, opt-out list and Engagement operations in the contract, got ${new360.length}`);
  for (const op of new360) {
    assert.ok(paths.has(op.cli), `lgp ${op.cli}`);
    assert.equal(op.permission, op.method === 'GET' ? 'read' : 'write', `${op.method} ${op.path}`);
    assert.ok(!op.paid, `${op.method} ${op.path} is free`);
  }
});

test('the 3.5.0 commands of the contract are all present', () => {
  const paths = new Set(commands.map((c) => c.path));
  const new350 = contract.operations.filter((op) => op.cliSince === '3.5.0');
  assert.ok(new350.length >= 3, `expected the 3.5.0 CRM sync estimate operations in the contract, got ${new350.length}`);
  for (const op of new350) assert.ok(paths.has(op.cli), `lgp ${op.cli}`);
  for (const cli of ['sell crm-sync retry-estimate', 'workbench runs crm-sync estimate-leads', 'company-workbench crm estimate']) {
    assert.ok(new350.some((op) => op.cli === cli && op.permission === 'read'), `contract entry for lgp ${cli} (read)`);
  }
});

test('the 3.4.0 commands of the contract are all present', () => {
  const paths = new Set(commands.map((c) => c.path));
  const new340 = contract.operations.filter((op) => op.cliSince === '3.4.0');
  assert.ok(new340.length >= 17, `expected the 3.4.0 CRM sync operations in the contract, got ${new340.length}`);
  for (const op of new340) assert.ok(paths.has(op.cli), `lgp ${op.cli}`);
});

test('the 3.3.0 commands of the contract are all present', () => {
  const paths = new Set(commands.map((c) => c.path));
  const new330 = contract.operations.filter((op) => op.cliSince === '3.3.0');
  assert.ok(new330.length >= 12, `expected the 3.3.0 operations in the contract, got ${new330.length}`);
  for (const op of new330) assert.ok(paths.has(op.cli), `lgp ${op.cli}`);
});

test('the 3.2.0 commands of the contract are all present', () => {
  const paths = new Set(commands.map((c) => c.path));
  const new320 = contract.operations.filter((op) => op.cliSince === '3.2.0');
  assert.ok(new320.length >= 30, `expected the 3.2.0 operations in the contract, got ${new320.length}`);
  for (const op of new320) assert.ok(paths.has(op.cli), `lgp ${op.cli}`);
});

// --- Dynamic check: requests sent by every command ---

let server;
let baseUrl;
// Each command gets its own base URL (/c/<n>), so a request names the command that sent it.
const seen = []; // { n, method, path }

const DEFAULT_DATA = {
  // Enough fields that commands with a second step (estimate then run, read then update) send it.
  estimate: 1, count: 1, creditsPerCompany: 1, withinLimit: true, done: true,
  definition: { id: 'd1', updatedAt: '2026-12-16T00:00:00.000Z', steps: [] },
  kinds: [], remaining: 10,
  // 3.4.0 CRM sync: estimates of the Sell, run, next-part and company syncs.
  counts: { total: 1, matched: 1, eligible: 1, excluded: {} }, cost: { credits: 1, remaining: 10 }, target: { assistantId: 'a1' },
  leads: 1, credits: 1, companies: 1, partCount: 2, partsStarted: 1, nextPart: 2,
  // 3.9.0 Responses Epsimo AI: a price, one unlabelled conversation, one batch.
  quote: { credits: 1, threads: 1, replies: 1 }, eligible: 1, conversations: [{ id: '1', intent: null }], batches: [{ id: '1', state: 'done' }],
};

before(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const m = /^\/c\/(\d+)(\/[^?]*)/.exec(req.url);
      const path = m ? m[2] : req.url.split('?')[0];
      seen.push({ n: m ? Number(m[1]) : -1, method: req.method, path });
      if (path.endsWith('/export')) {
        res.writeHead(200, { 'Content-Type': 'text/csv' });
        res.end('email\na@example.com\n');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: DEFAULT_DATA }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server?.close());

const SKIP = new Set(['tui', '__commands']);

/** Placeholder value of a required option or argument. */
function placeholder(name, home) {
  if (/file|csv|input/i.test(name)) return join(home, 'input.json');
  if (/^--?out$|--out/.test(name)) return join(home, 'out.csv');
  if (name === '--step') return 'icp';
  if (name === '--target') return 'b2b';
  if (name === '--preset') return 'hunter';
  if (name === '--fields') return 'email';
  if (/email/i.test(name)) return 'a@example.com';
  return '1';
}

function argvFor(cmd, home) {
  const argv = ['--format', 'json', ...cmd.path.split(' ')];
  for (const a of cmd.args) if (a.required) argv.push(placeholder(a.name, home));
  for (const o of cmd.options) {
    if (!o.mandatory || !o.long) continue;
    argv.push(o.long);
    if (o.required) argv.push(placeholder(o.long, home));
  }
  if (cmd.options.some((o) => o.long === '--yes')) argv.push('--yes');
  return argv;
}

test('every /api/automation request sent by an lgp command is in the contract', { timeout: 600000 }, async () => {
  const leaves = commands.filter((c) => c.leaf && !SKIP.has(c.path));
  assert.ok(leaves.length > 100, `expected the whole command tree, got ${leaves.length}`);
  const offending = [];
  const runOne = async (cmd, n) => {
    const home = mkdtempSync(join(tmpdir(), 'lgp-contract-'));
    writeFileSync(join(home, 'input.json'), '{}');
    await run(argvFor(cmd, home), {
      home,
      env: { LGP_API_KEY: 'lgp_contract_test', LGP_ADMIN_KEY: 'admin_contract_test', LGP_EPSIMO_TOKEN: 'eps_contract_test', LGP_URL: `${baseUrl}/c/${n}` },
    });
  };
  // A few at a time: each command is a separate node process.
  const queue = leaves.map((cmd, n) => [cmd, n]);
  const workers = Array.from({ length: 6 }, async () => {
    while (queue.length) await runOne(...queue.shift());
  });
  await Promise.all(workers);

  const automation = seen.filter((r) => r.path.startsWith(`${BASE}/`));
  assert.ok(automation.length > 50, `expected many automation requests, got ${automation.length}`);
  for (const r of automation) {
    const path = r.path.slice(BASE.length);
    if (!inContract(r.method, path)) offending.push(`${r.method} ${path} (lgp ${leaves[r.n]?.path ?? '?'})`);
  }
  assert.deepEqual([...new Set(offending)], [], `requests not in the contract:\n${[...new Set(offending)].join('\n')}`);

  // The new 3.2.0, 3.3.0, 3.4.0, 3.5.0, 3.6.0, 3.7.0, 3.9.0, 3.11.0, 3.12.0, 3.13.0 and 3.14.0 routes were actually exercised.
  for (const expected of ['POST /workbench/runs', 'POST /company-workbench/run', 'GET /credits', 'POST /clients', 'POST /tasks/enrich/estimate',
    // 3.3.0
    'POST /source-leads/copy', 'POST /tasks/enrich/client', 'POST /prompts/1/tests', 'GET /prompts/tests/1', 'GET /enrichment-credentials',
    'GET /enrichment-services/catalog', 'POST /enrichment-services/catalog', 'POST /enrichment-services/provider',
    'DELETE /enrichment-services/provider/1', 'GET /sell/campaigns/assistant', 'POST /companies/run-pipeline',
    // 3.4.0
    'GET /sell/crm-sync/context', 'POST /sell/crm-sync/estimate', 'GET /sell/crm-sync/preview', 'POST /sell/crm-sync', 'GET /sell/crm-sync/runs',
    'GET /sell/crm-sync/runs/1/status', 'POST /sell/crm-sync/runs/1/next', 'POST /sell/crm-sync/runs/1/retry',
    'GET /workbench/runs/1/crm-sync/estimate', 'GET /workbench/runs/1/crm-sync/preview', 'POST /workbench/runs/1/crm-sync',
    'GET /company-workbench/crm/settings', 'PUT /company-workbench/crm/settings', 'GET /company-workbench/crm/lead-settings',
    'PUT /company-workbench/crm/lead-settings', 'GET /company-workbench/crm/sync/preview', 'POST /company-workbench/crm/sync',
    // 3.5.0
    'GET /sell/crm-sync/runs/1/retry/estimate', 'POST /workbench/runs/1/crm-sync/estimate', 'POST /company-workbench/crm/sync/estimate',
    // 3.6.0 (the commands that run with placeholder arguments; set, log, notes and bulk need a valid choice and are covered by v360.test.mjs)
    'GET /sell/responses/context', 'GET /sell/responses', 'GET /sell/responses/1', 'GET /sell/signals/radar', 'GET /sell/signals/accounts/1',
    'GET /sell/signals/sources', 'GET /sell/suppressions', 'POST /sell/suppressions', 'GET /sell/engagement', 'GET /sell/engagement/changes',
    'GET /sell/engagement/leads/1', 'GET /sell/engagement/leads/1/activities',
    // 3.7.0
    'GET /sell/linkedin/status', 'GET /sell/linkedin/queue', 'POST /sell/linkedin/queue/1/cancel',
    // 3.9.0
    'POST /sell/responses/price', 'POST /sell/responses/classify', 'GET /sell/responses/classify', 'POST /sell/responses/1/draft',
    'GET /sell/responses/1/draft',
    // 3.11.0 (identities import reads GET /leads here; its POST is covered by v3110.test.mjs)
    'GET /sell/linkedin/accounts',
    // 3.12.0
    'GET /sell/autopilot/runs', 'GET /sell/autopilot/runs/1', 'GET /sell/autopilot/runs/1/leads', 'GET /sell/autopilot/actions',
    'POST /sell/autopilot/runs/1/pause', 'POST /sell/autopilot/runs/1/resume', 'POST /sell/autopilot/runs/1/leads/1/pause',
    'POST /sell/autopilot/runs/1/leads/1/resume',
    // 3.13.0 (action ids, version ids, samples and settings need valid values: covered by v3130.test.mjs)
    'GET /sell/responses/ai/settings', 'GET /sell/responses/ai/usage', 'GET /sell/responses/ai/prompts', 'POST /sell/responses/ai/prompts/reset',
    // 3.14.0 (territories list and companies list --territory need a client list: covered by v3140.test.mjs)
    'POST /lead-generation/agent', 'GET /lead-generation/agent/1']) {
    const [m, p] = expected.split(' ');
    assert.ok(automation.some((r) => r.method === m && r.path === `${BASE}${p}`), `${expected} was not sent by any command`);
  }
});
