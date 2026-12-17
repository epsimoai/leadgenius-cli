import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';
import { BUY_CREDITS_MESSAGE, fail, renderTable } from '../utils.js';
import { intFlag, readTextFile, seg, sleep } from '../cmd-helpers.js';
import { detailsEstimate, runPaidStart } from '../paid-start.js';

// Scoring and cold email prompt versions: /api/automation/prompts/*.
// Docs: docs/automation-api/20_Prompts.md in the LeadGenius repo. All calls are free.
// Reading one version and every change need the key's creator to be a company
// owner or admin (403 ADMIN_ROLE_REQUIRED); activate and rollback also need an
// admin (full access) key, because they change every later run of the company.

const KINDS_HELP = `
Prompt kinds: score (lead score instruction, 2,000 characters), cold_email (rules
for all emails, 1,150), cold_email_1, cold_email_2, cold_email_3 (800 each).
A kind with no active version uses the code default.`;

export function registerPromptsCommands(program: Command) {
  const prompts = program
    .command('prompts')
    .description('Scoring and cold email prompts: active text, versions, drafts, activation, side-by-side tests')
    .addHelpText('after', KINDS_HELP);

  prompts
    .command('list')
    .description('Every prompt kind with its active text, code default and versions')
    .option('--kind <kind>', 'Only this kind, with its versions')
    .action(async (options) => {
      const res = await getClient().get('/prompts');
      if (!res.success) { formatOutput(res); return; }
      const kinds: any[] = Array.isArray(res.data?.kinds) ? res.data.kinds : [];
      if (options.kind) {
        const one = kinds.find((k) => k?.kind === options.kind);
        if (!one) { fail(`No prompt kind "${options.kind}". Kinds: ${kinds.map((k) => k?.kind).join(', ')}.`); return; }
        formatOutput({ ...res, data: { canManage: res.data?.canManage, ...one } });
        return;
      }
      if (jsonOutput()) { formatOutput(res); return; }
      renderTable(['Kind', 'Title', 'Active', 'Source', 'Versions', 'Max chars'], kinds.map((k) => [
        k.kind, k.title ?? '', k.active?.label ?? '', k.active?.source ?? '', Array.isArray(k.versions) ? k.versions.length : 0, k.maxChars ?? '',
      ]));
      if (res.data?.canManage === false) console.error('The key\'s creator is not a company owner or admin: reading one version and changes are refused.');
      console.error('Details of one kind: lgp prompts list --kind <kind>');
    });

  prompts
    .command('get <kind> <versionId>')
    .description('One version with its text (owner or admin)')
    .action(async (kind, versionId) => {
      formatOutput(await getClient().get(`/prompts/${seg(kind)}/versions/${seg(versionId)}`));
    });

  prompts
    .command('create <kind>')
    .description('Save a draft version from a text file (owner or admin). Nothing changes for runs until it is activated')
    .requiredOption('--text-file <path>', 'File with the prompt text (UTF-8)')
    .option('--notes <text>', 'Notes, at most 1,000 characters')
    .option('--based-on <n>', 'The version number it starts from (0 = the code default)')
    .addHelpText('after', KINDS_HELP)
    .action(async (kind, options) => {
      const raw = readTextFile(options.textFile, '--text-file');
      if (raw === null) return;
      const text = raw.replace(/\s+$/, '');
      if (!text) { fail(`${options.textFile} is empty.`); return; }
      const basedOn = intFlag(options.basedOn, '--based-on', 0);
      if (basedOn === null) return;
      const body: Record<string, any> = { text };
      if (options.notes !== undefined) body.notes = options.notes;
      if (basedOn !== undefined) body.basedOnVersion = basedOn;
      const res = await getClient().post(`/prompts/${seg(kind)}/versions`, body);
      formatOutput(res);
      const id = res.data?.version?.id;
      if (res.success && id && !jsonOutput()) console.error(`Draft saved. Activate it with: lgp prompts activate ${kind} ${id}`);
    });

  prompts
    .command('activate <kind> <versionId>')
    .description('Make a version (or "default", the code default) the active prompt. Admin key; changes every later run')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .action(async (kind, versionId, options) => {
      if (!(await confirmDestructive(`Activate ${versionId} for the ${kind} prompt: every later run of the company uses it`, options.yes))) return;
      formatOutput(await getClient().post(`/prompts/${seg(kind)}/activate`, { versionId }));
    });

  prompts
    .command('rollback <kind>')
    .description('Make the previous active version (or the code default) active again. Admin key; changes every later run')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .action(async (kind, options) => {
      if (!(await confirmDestructive(`Roll back the ${kind} prompt to its previous version: every later run of the company uses it`, options.yes))) return;
      formatOutput(await getClient().post(`/prompts/${seg(kind)}/rollback`));
    });

  // --- lgp 3.3.0: side-by-side tests (docs/automation-api/20_Prompts.md "Side-by-side Tests") ---

  prompts
    .command('test <kind> <versionId>')
    .description('Test a saved version (B) against the active prompt (A) on sample leads of a client. Shows the estimate and asks first unless --yes. Uses Epsimo AI credits of the company owner')
    .requiredOption('-c, --client <id>', 'The client whose leads are the sample (it needs an ICP)')
    .option('--leads <n>', `Sample size: at most ${TEST_MAX_LEADS.score} for score, ${TEST_MAX_LEADS.cold_email} for the cold email kinds (default: the maximum)`)
    .option('--estimate-only', 'Print the estimate and stop (free)', false)
    .option('--wait', 'After the start, poll the result until the test is finished', false)
    .option('--interval <seconds>', 'Seconds between polls with --wait', String(TEST_POLL_SECONDS))
    .option('-y, --yes', 'Start without asking (the server still checks the estimate)', false)
    .addHelpText('after', `
Cost: one AI call per sample lead, variant and changed email slot, at the
assistant's thread price, charged to the company owner's Epsimo AI credits like
a scoring or copywriting run. No lead is changed. Only owners and admins can run
tests. Read the result with lgp prompts test-result <testId>.${KINDS_HELP}`)
    .action(async (kind, versionId, options) => {
      const max = kind === 'score' ? TEST_MAX_LEADS.score : TEST_MAX_LEADS.cold_email;
      const leadCount = intFlag(options.leads, '--leads', 1, max);
      if (leadCount === null) return;
      const interval = pollInterval(options.interval);
      if (interval === null) return;
      const body: Record<string, any> = { versionId, clientId: options.client };
      if (leadCount !== undefined) body.leadCount = leadCount;
      const c = getClient();
      const path = `/prompts/${seg(kind)}/tests`;
      const valid = (e: any) => (e && typeof e.calls === 'number' && typeof e.maxCredits === 'number' ? e : null);

      const res = await runPaidStart<Record<string, any>>({
        yes: options.yes,
        estimateOnly: options.estimateOnly,
        estimate: () => c.post(path, body),
        read: (r) => valid(r.data?.estimate),
        readChanged: (r) => valid(detailsEstimate(r)),
        changedCode: 'PROMPT_TEST_COST_CHANGED',
        credits: (e) => e.maxCredits,
        describe: (e) => {
          const lines = [`Estimate: ${e.leads ?? '?'} sample leads, ${e.calls} AI calls x ${e.creditsPerCall ?? '?'} credits = at most ${e.maxCredits} credits` +
            ` (A ${e.variants?.a ?? 'active'} vs B ${e.variants?.b ?? versionId}).`];
          if (e.checkUnavailable) lines.push("Note: the company owner's credits could not be checked; the start checks them again.");
          else if (typeof e.remaining === 'number') lines.push(`Company owner's credits: ${e.remaining}.`);
          return lines;
        },
        refuse: (e) => (!e.checkUnavailable && typeof e.remaining === 'number' && e.remaining < e.maxCredits
          ? `The company owner's credits (${e.remaining}) do not cover this test (${e.maxCredits}). ${BUY_CREDITS_MESSAGE}`
          : null),
        question: (e) => `test ${versionId} on ${e.leads ?? '?'} leads of ${options.client} (${e.calls} calls, at most ${e.maxCredits} credits)`,
        start: (e) => c.post(path, { ...body, confirm: true, expectedCalls: e.calls, expectedCredits: e.maxCredits }),
      });
      const testId = res?.success ? res.data?.testId : undefined;
      if (!testId) return;
      if (options.wait) { await waitForTest(testId, interval); return; }
      if (!jsonOutput()) console.error(`Test queued. Read the result with: lgp prompts test-result ${testId} --wait`);
    });

  prompts
    .command('test-result <testId>')
    .description('State and result of a side-by-side test: A and B outputs per sample lead, the report and the credits charged (only the creator who started it)')
    .option('--wait', 'Poll until the test is finished', false)
    .option('--interval <seconds>', 'Seconds between polls with --wait', String(TEST_POLL_SECONDS))
    .option('--timeout <seconds>', 'Stop waiting after this many seconds (default 600)', '600')
    .action(async (testId, options) => {
      if (!options.wait) { formatOutput(await getClient().get(`/prompts/tests/${seg(testId)}`)); return; }
      const timeout = intFlag(options.timeout, '--timeout', 1, 86400);
      if (timeout === null || timeout === undefined) return;
      const interval = pollInterval(options.interval);
      if (interval === null) return;
      await waitForTest(testId, interval, timeout);
    });
}

const TEST_MAX_LEADS = { score: 10, cold_email: 5 };
const TEST_POLL_SECONDS = 5;

/** --interval in seconds, or null (after an error) when it is not a positive number. */
function pollInterval(value: string): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) { fail('--interval must be a positive number of seconds.'); return null; }
  return n;
}

/** Poll GET /prompts/tests/{id} until `finished`, then print it. */
async function waitForTest(testId: string, intervalSeconds: number, timeoutSeconds = 600) {
  const c = getClient();
  const deadline = Date.now() + timeoutSeconds * 1000;
  let res = await c.get(`/prompts/tests/${seg(testId)}`);
  while (res.success && res.data?.finished !== true && Date.now() < deadline) {
    console.error(`Test ${testId}: ${res.data?.status ?? 'running'}...`);
    await sleep(intervalSeconds * 1000);
    res = await c.get(`/prompts/tests/${seg(testId)}`);
  }
  formatOutput(res);
  if (res.success && res.data?.finished !== true) {
    console.error(`Still ${res.data?.status ?? 'running'} after ${timeoutSeconds} seconds. Read it later with: lgp prompts test-result ${testId}`);
    process.exitCode = 1;
  }
}
