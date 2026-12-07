import { Command } from 'commander';
import { fail } from '../utils.js';

// The automation API has no /campaigns route. `lgp campaigns` managed ABM
// campaigns, which are not the FSD pipeline campaigns of `lgp fsd campaigns`,
// so it is not an alias: the commands fail with a pointer to what does exist.
const HINT =
  'For FSD pipeline campaigns use `lgp fsd campaigns` / `lgp fsd create-campaign`. ' +
  'ABM campaign records are in the ABMCampaign table: `lgp tables list ABMCampaign`, `lgp tables create ABMCampaign -d <json>`.';

export function registerCampaignsCommands(program: Command) {
  const campaigns = program.command('campaigns').description('ABM campaigns (not available through the API: see `lgp fsd` and `lgp tables`)');

  campaigns.command('list').description('Not available: use `lgp fsd campaigns` or `lgp tables list ABMCampaign`').action(() => {
    fail('The LeadGenius API has no /campaigns route.', HINT);
  });

  campaigns
    .command('create')
    .description('Not available: use `lgp fsd create-campaign` or `lgp tables create ABMCampaign`')
    .option('-n, --name <name>', 'Campaign name')
    .option('--type <type>', 'Campaign type')
    .action(() => {
      fail('The LeadGenius API has no /campaigns route.', HINT);
    });
}
