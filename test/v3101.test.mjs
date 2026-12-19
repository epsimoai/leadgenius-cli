// lgp 3.10.1: the enrichment price text matches what LeadGenius charges.
// Server behaviour (LeadGenius repo, PR #420): each lead x catalog service that
// writes data costs that service's price (creditsPerItem, cachedCreditsPerItem
// for a cached answer), charged once after the fields are written; there is no
// extra LeadGenius credit per lead, and failures, "no data" results and fields
// already filled cost nothing (src/lib/batch-runner/enrichmentAwsDispatch.ts,
// enrichmentItemRunner.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli', 'index.js');

/** The old enrichment price text, which charged 1 extra credit per lead. */
const OLD_PRICE_TEXT = [
  /plus 1 LeadGenius credit/i,
  /1 credit per lead per (enrichment )?service/i,
  /1 (LeadGenius )?credit per enriched lead/i,
];

function filesUnder(dir, ext) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p, ext));
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}

/** Docs and help text sources; the CHANGELOG keeps the history and is left out. */
const DOC_FILES = [
  join(ROOT, 'README.md'),
  ...filesUnder(join(ROOT, 'skills'), '.md'),
  ...filesUnder(join(ROOT, 'src'), '.ts'),
  join(ROOT, '.claude-plugin', 'plugin.json'),
];

/** Whitespace collapsed, so text wrapped over two lines still matches. */
const flat = (s) => s.replace(/\s+/g, ' ');

function run(args) {
  const cwd = mkdtempSync(join(tmpdir(), 'lgp-3101-'));
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('LGP_')) delete env[k];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...env, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LGP_URL: 'http://127.0.0.1:9', LGP_API_KEY: 'lgp_test_key' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end('');
  });
}

test('no doc or source file has the old "plus 1 LeadGenius credit" enrichment price', () => {
  assert.ok(DOC_FILES.length > 50, `found only ${DOC_FILES.length} files`);
  const hits = [];
  for (const file of DOC_FILES) {
    const text = flat(readFileSync(file, 'utf-8'));
    for (const re of OLD_PRICE_TEXT) {
      const m = text.match(re);
      if (m) hits.push(`${relative(ROOT, file)}: "${m[0]}"`);
    }
  }
  assert.deepEqual(hits, []);
});

test('the help of every command is free of the old enrichment price', () => {
  // The hidden `lgp __commands --help-text` gives the text `lgp <path> --help`
  // prints for every command (the root first), extra help text included.
  const cwd = mkdtempSync(join(tmpdir(), 'lgp-3101-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('LGP_')));
  const commands = JSON.parse(execFileSync(process.execPath, [CLI, '__commands', '--help-text'], {
    cwd, env: { ...env, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd }, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024,
  })).filter((c) => !c.hidden);
  assert.ok(commands.length > 100, `found only ${commands.length} commands`);
  const byPath = new Map(commands.map((c) => [c.path, flat(c.help ?? '')]));
  // The extra help text is included: the enrich-client cost note and the workbench note.
  assert.match(byPath.get('tasks enrich-client'), /There is no extra charge per lead\./);
  assert.match(byPath.get('workbench'), /catalog enrichment each service's own price/);
  assert.match(byPath.get(''), /Usage: lgp/);
  const hits = [];
  for (const [path, help] of byPath) {
    assert.ok(help.length > 0, `no help text for "${path}"`);
    for (const re of OLD_PRICE_TEXT) if (re.test(help)) hits.push(`lgp ${path} --help: ${re}`);
  }
  assert.deepEqual(hits, []);
});

test('the docs say each service costs its own price per lead it writes data to, with no extra charge per lead', () => {
  for (const file of ['README.md', 'skills/leadgenius-cli/SKILL.md', 'skills/leadgenius-cli/references/cli_reference.md',
    'skills/leadgenius-cli/references/api_endpoints.md', 'skills/leadgenius-cli/references/workflows.md']) {
    const text = flat(readFileSync(join(ROOT, file), 'utf-8'));
    assert.match(text, /no extra charge per lead/, file);
    assert.match(text, /catalog enrichment each service's own price for every lead it writes data to/, file);
  }
  for (const file of ['README.md', 'skills/leadgenius-cli/SKILL.md', 'skills/leadgenius-cli/references/cli_reference.md']) {
    assert.match(flat(readFileSync(join(ROOT, file), 'utf-8')), /already filled costs nothing/, file);
  }
});

test('`workbench --help` and `tasks enrich-client --help` give the per-service price', async () => {
  let r = await run(['workbench', '--help']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(flat(r.stdout), /catalog enrichment each service's own price for every lead it writes data to \(for example 4 credits for Company qualification, with no extra charge per lead\)/);
  r = await run(['tasks', 'enrich-client', '--help']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(flat(r.stdout), /each lead and catalog service pair that writes data costs that service's price \(creditsPerItem, or cachedCreditsPerItem/);
  assert.match(flat(r.stdout), /charged once to the company owner's Epsimo AI credits after the fields are written/);
});

test('package version is 3.10.1 or later (3.11.0 keeps the 3.10.1 price text)', async () => {
  const r = await run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^3\.(10\.([1-9]\d*)|1[1-9]\.\d+|[2-9]\d\.\d+|\d{3,}\.\d+)\s*$/);
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')).version;
  assert.equal(r.stdout.trim(), version);
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf-8'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf-8')).version, version);
  assert.match(readFileSync(join(ROOT, 'skills', 'leadgenius-cli', 'SKILL.md'), 'utf-8'), new RegExp(`version: "${version.replace(/\./g, '\\.')}"`));
});
