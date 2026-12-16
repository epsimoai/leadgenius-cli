import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { BUY_CREDITS_MESSAGE } from '../utils.js';

// GET /api/automation/credits: the company owner's remaining Epsimo AI credits, with the
// API key alone (no Epsimo AI token). Docs: docs/automation-api/22_Credits.md.

export function registerCreditsCommands(program: Command) {
  program
    .command('credits')
    .description("Remaining Epsimo AI credits of your company owner, who pays for every AI or batch run of the company (lgp 3.2.0)")
    .action(async () => {
      const res = await getClient().get('/credits');
      if (!res.success || jsonOutput()) { formatOutput(res); return; }
      const d = res.data ?? {};
      console.log(`\n  Credits left: ${d.remaining ?? 'unknown'}`);
      if (d.retrievedAt) console.log(`  Read at:      ${d.retrievedAt}`);
      console.log();
      if (d.unavailable) {
        console.error(`Warning: Epsimo AI did not answer${d.message ? ` (${d.message})` : ''}. The value is the last known balance.`);
      }
      if (typeof d.remaining === 'number' && d.remaining <= 0) {
        console.error(d.buyCreditsUrl ? `No credits left. The company owner adds credits at ${d.buyCreditsUrl}` : BUY_CREDITS_MESSAGE);
      }
    });
}
