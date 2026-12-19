import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { registerSellCrmSyncCommands } from './crm-sync.js';
import { registerSellResponsesCommands } from './sell-responses.js';
import { registerSellEngagementCommands } from './sell-engagement.js';
import { registerSellLinkedinCommands } from './sell-linkedin.js';
import { registerSellAutopilotCommands } from './sell-autopilot.js';

// Sell: GET /api/automation/sell/campaigns/assistant (docs/automation-api/24_Sell.md
// in the LeadGenius repo). Read-only and free. Setting the campaign assistant up
// (platform key, assistant, connection test) is done in the web app only.
// lgp 3.4.0: `sell crm-sync ...` (Sell > Sync with CRM), in crm-sync.ts.
// lgp 3.6.0: `sell responses|radar|signals|suppressions ...` (sell-responses.ts) and
// `sell engagement ...` (sell-engagement.ts).
// lgp 3.7.0: `sell linkedin status|queue list|queue cancel` (sell-linkedin.ts): own LinkedIn status and queue.
// lgp 3.8.0: the same commands show the provider (Unipile or gtm-api) and gtm-api's daily budget.
// lgp 3.9.0: sell responses price|classify|classify-status|draft|draft-get (sell-responses-ai.ts): Epsimo AI, paid.
// lgp 3.12.0: sell autopilot runs list|get|pause|resume, leads list|pause|resume, actions (sell-autopilot.ts):
// Engagement autopilot, free; starting runs, settings, playbooks, step assistants and approvals stay in the app.

export function registerSellCommands(program: Command) {
  const sell = program.command('sell').description('Sell: campaign assistant status, Sync with CRM, Responses, Signal radar, opt-out list, Engagement workbench, Engagement autopilot and your LinkedIn queue');
  const campaigns = sell.command('campaigns').description('Campaigns of Sell > Campaigns');

  campaigns
    .command('assistant')
    .description('Status of the company\'s campaign assistant: platform, Epsimo AI assistant, last connection test (free)')
    .addHelpText('after', `
Setting the assistant up is web only: in the app, Sell > Campaigns > Campaign
assistant (it needs the Epsimo AI project owner signed in). The platform key is
never returned; summary.tokenHint is its last 4 characters.`)
    .action(async () => {
      const res = await getClient().get('/sell/campaigns/assistant');
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const d = res.data ?? {};
      if (!d.target) {
        console.error('No campaign assistant is set up. Set it up in the app: Sell > Campaigns > Campaign assistant.');
        return;
      }
      const s = d.summary ?? {};
      const state: Record<string, string> = {
        ready: 'ready',
        not_ready: 'not ready (changes are off or the last connection test failed)',
        unknown: 'unknown (no saved connection test)',
      };
      console.error(`Campaign assistant on ${d.target.platform ?? '?'}${d.target.custom === 'mcp' ? ' (through an MCP server, send only)' : ''}: ${state[d.memberState] ?? d.memberState ?? '?'}.`);
      if (s.lastTestAt) console.error(`Last test ${s.lastTestOk ? 'passed' : 'failed'} at ${s.lastTestAt}${s.checkedByName ? ` by ${s.checkedByName}` : ''}${typeof s.mailboxCount === 'number' ? `, ${s.mailboxCount} sending mailboxes` : ''}.`);
      if (d.maxLeads === 1) console.error('The first send of an MCP assistant is limited to 1 lead.');
    });

  registerSellCrmSyncCommands(sell);
  registerSellResponsesCommands(sell);
  registerSellEngagementCommands(sell);
  registerSellLinkedinCommands(sell);
  registerSellAutopilotCommands(sell);
}
