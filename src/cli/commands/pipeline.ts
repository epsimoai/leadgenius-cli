import { Command } from 'commander';
import { notAvailable } from '../utils.js';

// The automation API has no /pipeline route (pipeline analytics live under
// /api/agent/analytics/pipeline, which uses a different authentication scheme).
export function registerPipelineCommands(program: Command) {
  program
    .command('pipeline')
    .description('Pipeline analytics (not available through the API key)')
    .option('--start <date>', 'Start date (ISO)')
    .option('--end <date>', 'End date (ISO)')
    .action(() => {
      notAvailable('The LeadGenius automation API has no pipeline analytics route.');
    });
}
