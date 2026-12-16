import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';
import { fail, renderTable } from '../utils.js';
import { intFlag, readTextFile, seg } from '../cmd-helpers.js';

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
    .description('Scoring and cold email prompts: active text, versions, drafts, activation (lgp 3.2.0)')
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
}
