// Brand and sign-up checks for the text people read: README, CHANGELOG, the skill and its
// references, the plugin and package descriptions, the Chrome extension pages, the CLI and
// TUI source strings, and the --help output of every lgp command.
//
// Names: "LeadGenius" (not "LeadGenius Pro"), "Epsimo AI" for the account, company and
// credits, "Epsimo AI Agents" for the agents app. Code identifiers, command names, env vars,
// headers (X-Epsimo-Token), error codes (EPSIMO_TOKEN_REQUIRED), URLs and file names
// (docs/automation-api/12_EpsimoAI.md) are not renamed, and "Epsimo LLM AI" is a model name.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli', 'index.js');

const OLD_NAMES = [
  { name: 'LeadGenius Pro', re: /LeadGenius Pro/g },
  { name: 'EpsimoAgents', re: /EpsimoAgents/g },
  { name: 'Epsimo Agents', re: /Epsimo Agents/g },
  { name: 'EpsimoAI', re: /EpsimoAI/g },
  { name: 'Epsimoai', re: /\bEpsimoai\b/g },
  // "Epsimo" alone: not followed by " AI" (or the model name " LLM AI"), not part of an
  // identifier or header such as formatEpsimo or X-Epsimo-Token.
  { name: 'Epsimo (alone)', re: /(?<![\w-])Epsimo(?! AI| LLM AI)(?![\w-])/g },
];

/** Allowed: file names of the LeadGenius server docs, e.g. docs/automation-api/12_EpsimoAI.md. */
function stripAllowed(text) {
  return text.replace(/\b\d+_EpsimoAI\.md\b/g, '');
}

/** Old-name hits in a text, as "label:line: name: text around the hit". */
export function findOldNames(text, label) {
  const hits = [];
  const lines = stripAllowed(text).split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const { name, re } of OLD_NAMES) {
      re.lastIndex = 0;
      const m = re.exec(line);
      if (m) hits.push(`${label}:${i + 1}: ${name}: ${line.slice(Math.max(0, m.index - 60), m.index + 80).trim()}`);
    }
  });
  return hits;
}

function walk(dir, exts) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
}

const DOC_FILES = [
  'README.md',
  'CHANGELOG.md',
  '.claude-plugin/plugin.json',
  ...walk(join(ROOT, 'skills'), ['.md']).map((p) => relative(ROOT, p)),
  ...walk(join(ROOT, 'src', 'extension'), ['.html', '.json']).map((p) => relative(ROOT, p)),
];
const SOURCE_FILES = [
  ...walk(join(ROOT, 'src', 'cli'), ['.ts']),
  ...walk(join(ROOT, 'src', 'core'), ['.ts']),
  ...walk(join(ROOT, 'src', 'extension'), ['.ts']),
].map((p) => relative(ROOT, p));

const read = (f) => readFileSync(join(ROOT, f), 'utf-8');

test('the old test patterns catch the old names and spare identifiers', () => {
  const bad = ['LeadGenius Pro', 'EpsimoAgents', 'Epsimo Agents', 'EpsimoAI Docs', 'an Epsimo account', 'Epsimo\'s checkout', 'Epsimoai'];
  for (const line of bad) assert.ok(findOldNames(line, 'x').length > 0, `not caught: ${line}`);
  const ok = 'Epsimo AI Agents, Epsimo AI credits, X-Epsimo-Token, EPSIMO_TOKEN_REQUIRED, formatEpsimo, '
    + 'lgp epsimo activate, LGP_EPSIMO_TOKEN, Epsimo LLM AI, docs/automation-api/12_EpsimoAI.md, '
    + 'leadgenius-cli@epsimoai, https://apps.epsimoai.com, https://chat2.epsimoagents.com';
  assert.deepEqual(findOldNames(ok, 'x'), []);
});

test('docs, skill and extension pages use LeadGenius, Epsimo AI and Epsimo AI Agents', () => {
  const hits = DOC_FILES.flatMap((f) => findOldNames(read(f), f));
  assert.deepEqual(hits, [], `old names in docs:\n${hits.join('\n')}`);
});

test('package.json description uses the LeadGenius name', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(findOldNames(pkg.description, 'package.json description'), []);
});

test('CLI and TUI source strings use LeadGenius, Epsimo AI and Epsimo AI Agents', () => {
  const hits = SOURCE_FILES.flatMap((f) => findOldNames(read(f), f));
  assert.deepEqual(hits, [], `old names in src:\n${hits.join('\n')}`);
});

test('README and SKILL.md give the shared Epsimo AI sign-up, the API key page and the shared credits', () => {
  for (const f of ['README.md', 'skills/leadgenius-cli/SKILL.md']) {
    const t = read(f);
    assert.ok(t.includes('https://apps.epsimoai.com/?signup=1'), `${f}: shared sign-up URL`);
    assert.match(t, /one account for LeadGenius, ContentGenius (\(https:\/\/app\.cgenius\.app\) )?and Epsimo AI Agents/, `${f}: one account for the three apps`);
    assert.ok(t.includes('https://app.leadgenius.app/settings-api-keys'), `${f}: API key page`);
    assert.match(t, /company owner (buys them|adds credits) in Epsimo AI Agents/, `${f}: credits bought by the company owner in Epsimo AI Agents`);
    assert.match(t, /LeadGenius, ContentGenius and Epsimo AI Agents use the same credits/, `${f}: shared credits`);
    assert.doesNotMatch(t, /Create a LeadGenius account/, `${f}: old LeadGenius-only sign-up`);
  }
});

test('docs give app.leadgenius.app as the default host, never api.leadgenius.app, and no typed prices', () => {
  const src = read('src/core/api.ts');
  assert.match(src, /DEFAULT_BASE_URL = 'https:\/\/app\.leadgenius\.app'/);
  for (const f of DOC_FILES.filter((f) => f.endsWith('.md'))) {
    const t = read(f);
    assert.doesNotMatch(t, /api\.leadgenius\.app/, `${f}: retired host api.leadgenius.app`);
    assert.doesNotMatch(t, /€|\bEUR\b|\bUSD\b|\$\d/, `${f}: a typed price`);
  }
  assert.match(read('README.md'), /\| `LGP_URL` \| API base URL \| `https:\/\/app\.leadgenius\.app` \|/);
  assert.match(read('skills/leadgenius-cli/SKILL.md'), /API base URL \(default: https:\/\/app\.leadgenius\.app\)/);
});

// --- help output of every command ---

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('LGP_')) delete env[k];
  return { ...env, ...extra };
}

function run(args, home) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: home,
      env: cleanEnv({ HOME: home, USERPROFILE: home, APPDATA: home, LGP_URL: 'http://127.0.0.1:9' }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), 20000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end('');
  });
}

let home;
let commands;

before(async () => {
  home = mkdtempSync(join(tmpdir(), 'lgp-brand-'));
  const r = await run(['__commands'], home);
  assert.equal(r.code, 0, r.stderr);
  commands = JSON.parse(r.stdout).filter((c) => c.path !== '__commands' && c.path !== 'tui');
});

test('--help of lgp and of every command uses LeadGenius, Epsimo AI and Epsimo AI Agents', async () => {
  assert.ok(commands.length > 50, `expected the full command tree, got ${commands.length}`);
  const targets = [[], ...commands.map((c) => c.path.split(' '))];
  const hits = [];
  const queue = [...targets];
  const worker = async () => {
    while (queue.length) {
      const args = queue.shift();
      const r = await run([...args, '--help'], home);
      const label = `lgp ${args.join(' ')} --help`.replace(/\s+/g, ' ');
      assert.equal(r.code, 0, `${label} exited ${r.code}: ${r.stderr}`);
      // Commander wraps descriptions at 80 columns, so "Epsimo AI" can be split over two
      // lines: scan the help with its whitespace collapsed.
      hits.push(...findOldNames((r.stdout + ' ' + r.stderr).replace(/\s+/g, ' '), label));
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  assert.deepEqual(hits, [], `old names in help output:\n${hits.join('\n')}`);
});

test('the root help names LeadGenius', async () => {
  const r = await run(['--help'], home);
  assert.match(r.stdout, /LeadGenius Automation CLI/);
});

test('the 3.9.0 Responses Epsimo AI commands say "Epsimo AI" and name the company owner\'s credits', async () => {
  for (const cmd of ['price', 'classify', 'classify-status', 'draft', 'draft-get']) {
    const r = await run(['sell', 'responses', cmd, '--help'], home);
    assert.equal(r.code, 0, `${cmd}: ${r.stderr}`);
    const text = r.stdout.replace(/\s+/g, ' ');
    assert.match(text, /Epsimo AI/, cmd);
    assert.deepEqual(findOldNames(text, cmd), [], cmd);
  }
  for (const cmd of ['classify', 'draft']) {
    const text = (await run(['sell', 'responses', cmd, '--help'], home)).stdout.replace(/\s+/g, ' ');
    assert.match(text, /company owner/, cmd);
    assert.match(text, /Epsimo AI Responses/, cmd);
  }
  // The source of the new commands has no emoji in its messages.
  assert.doesNotMatch(read('src/cli/commands/sell-responses-ai.ts'), /\p{Extended_Pictographic}/u);
});
