import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { fail } from '../utils.js';
import { list } from '../cmd-helpers.js';

// Source leads (raw lead search results): POST /api/automation/source-leads/copy.
// Docs: docs/automation-api/23_Source_Leads.md in the LeadGenius repo. Free.

const MAX_COPY = 200;
const TARGETS = ['b2b', 'enrich'];

export function registerSourceLeadsCommands(program: Command) {
  const sourceLeads = program
    .command('source-leads')
    .description('Source leads (lead search results): copy them into your B2B leads or enriched leads');

  sourceLeads
    .command('copy <ids...>')
    .description(`Copy 1 to ${MAX_COPY} source leads, like "Copy to B2B" / "Copy to enrich" in the app (free). Duplicates are not created again`)
    .requiredOption('--target <target>', 'b2b: B2B leads only; enrich: B2B leads and enriched leads')
    .option('-c, --client <id>', "Target client (default: each lead's own client)")
    .addHelpText('after', `
Ids can be separate arguments or comma-separated. A lead that already exists in
the target client (same email; else LinkedIn profile; else name and company
domain) is not created again: only its empty fields are filled. Scores, AI
fields, emails and manual edits are never overwritten, so a repeated copy
creates nothing.`)
    .action(async (ids: string[], options) => {
      if (!TARGETS.includes(options.target)) { fail(`--target must be ${TARGETS.join(' or ')}.`); return; }
      const leadIds = [...new Set(ids.flatMap((id) => list(id)))];
      if (leadIds.length === 0) { fail('Give at least one source lead id.'); return; }
      if (leadIds.length > MAX_COPY) { fail(`${leadIds.length} ids: one call copies at most ${MAX_COPY}. Split the list.`); return; }
      const body: Record<string, any> = { leadIds, target: options.target };
      if (options.client) body.clientId = options.client;
      const res = await getClient().post('/source-leads/copy', body);
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const counts = res.data?.counts ?? {};
      for (const [target, c] of Object.entries<any>(counts)) {
        console.error(`${target}: ${c?.created ?? 0} created, ${c?.merged ?? 0} merged, ${c?.skipped ?? 0} skipped, ${c?.failed ?? 0} failed`);
      }
      const errors = Array.isArray(res.data?.errors) ? res.data.errors : [];
      if (errors.length) console.error(`${errors.length} leads were not copied (another company, or a client the key's creator cannot use): see errors (--format json).`);
    });
}
