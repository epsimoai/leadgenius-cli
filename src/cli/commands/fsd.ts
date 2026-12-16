import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { resolveClient } from '../client-picker.js';
import { fail } from '../utils.js';

function parseBool(value: string | undefined, flag: string): boolean | undefined | null {
  if (value === undefined) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  fail(`${flag} must be true or false.`);
  return null;
}

/** Campaign settings read by POST /fsd/campaigns and PUT /fsd/campaigns/{id}. Null when a value is invalid. */
function campaignSettings(options: any): Record<string, any> | null {
  const out: Record<string, any> = {};
  const enrich = parseBool(options.enrich, '--enrich');
  const score = parseBool(options.score, '--score');
  const active = parseBool(options.active, '--active');
  if (enrich === null || score === null || active === null) return null;
  if (active !== undefined) out.isActive = active;
  if (enrich !== undefined) out.enrichAfterGeneration = enrich;
  if (score !== undefined) out.scoreAfterEnrichment = score;
  if (options.threshold !== undefined) {
    const n = Number(options.threshold);
    if (!Number.isFinite(n) || n < 0 || n > 100) { fail('--threshold must be a number from 0 to 100.'); return null; }
    out.qualificationThreshold = n;
  }
  if (options.sendTo) out.sendToEmailPlatform = options.sendTo;
  if (options.emailCampaign) out.emailCampaignId = options.emailCampaign;
  if (options.actor) out.apifyActorId = options.actor;
  if (options.input) {
    try { out.apifyInput = JSON.parse(options.input); } catch { fail('Invalid JSON for --input.'); return null; }
  }
  return out;
}

export function registerFsdCommands(program: Command) {
  const fsd = program.command('fsd').description('FSD Pipeline commands');

  fsd.command('campaigns').description('List FSD campaigns').action(async () => {
    formatOutput(await getClient().get('/fsd/campaigns'));
  });

  fsd.command('campaign <id>').description('Get campaign detail').action(async (id) => {
    formatOutput(await getClient().get(`/fsd/campaigns/${encodeURIComponent(id)}`));
  });

  fsd
    .command('create-campaign')
    .description('Create FSD campaign')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .requiredOption('-n, --name <name>', 'Campaign name')
    .option('--icp <id>', 'ICP ID')
    .option('--frequency <f>', 'Frequency: once|daily|weekly|monthly', 'once')
    .option('--target <n>', 'Target lead count', '100')
    .option('--actor <id>', 'Apify actor ID (instead of --icp)')
    .option('--input <json>', 'Apify input JSON (with --actor)')
    .option('--enrich <bool>', 'Auto-enrich after generation: true|false')
    .option('--score <bool>', 'Auto-score after enrichment: true|false')
    .option('--threshold <n>', 'Qualification threshold (0-100)')
    .option('--send-to <platform>', 'Email platform that receives qualified leads')
    .option('--email-campaign <id>', 'Campaign ID on the email platform')
    .action(async (options) => {
      const settings = campaignSettings(options);
      if (!settings) return;
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      formatOutput(await c.post('/fsd/campaigns', {
        client_id: clientId,
        name: options.name,
        icpId: options.icp,
        frequency: options.frequency,
        targetLeadCount: parseInt(options.target),
        ...settings,
      }));
    });

  fsd
    .command('update-campaign <id>')
    .description('Update campaign settings')
    .option('-n, --name <name>')
    .option('--target <n>', 'Target lead count')
    .option('--frequency <f>')
    .option('--icp <id>', 'ICP ID')
    .option('--active <bool>', 'Set the campaign active: true|false')
    .option('--actor <id>', 'Apify actor ID (instead of --icp)')
    .option('--input <json>', 'Apify input JSON (with --actor)')
    .option('--enrich <bool>', 'Auto-enrich after generation: true|false')
    .option('--score <bool>', 'Auto-score after enrichment: true|false')
    .option('--threshold <n>', 'Qualification threshold (0-100)')
    .option('--send-to <platform>', 'Email platform that receives qualified leads')
    .option('--email-campaign <id>', 'Campaign ID on the email platform')
    .action(async (id, options) => {
      const settings = campaignSettings(options);
      if (!settings) return;
      const body: any = { ...settings };
      if (options.name) body.name = options.name;
      if (options.target) body.targetLeadCount = parseInt(options.target);
      if (options.frequency) body.frequency = options.frequency;
      if (options.icp) body.icpId = options.icp;
      if (Object.keys(body).length === 0) { fail('Nothing to update: give at least one option.'); return; }
      formatOutput(await getClient().put(`/fsd/campaigns/${encodeURIComponent(id)}`, body));
    });

  fsd.command('deactivate-campaign <id>').description('Soft-delete campaign').action(async (id) => {
    formatOutput(await getClient().delete(`/fsd/campaigns/${encodeURIComponent(id)}`));
  });

  fsd
    .command('run')
    .description('Start pipeline run (values not given come from --campaign, then the server defaults)')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('--campaign <id>', 'FSD campaign ID: its ICP/actor, target, enrichment, scoring and sending settings are the defaults')
    .option('--icp <id>', 'ICP ID')
    .option('--actor <id>', 'Apify actor ID')
    .option('--input <json>', 'Apify input JSON')
    .option('--target <n>', 'Target lead count (default: the campaign, then the ICP maxLeads, then 100)')
    .option('--enrich', 'Auto-enrich')
    .option('--enrichment-services <ids>', 'Comma-separated enrichment service IDs')
    .option('--score', 'Auto-score')
    .option('--qualification-threshold <n>', 'Minimum score (0-100) for a lead to count as qualified')
    .option('--send-to <platform>', 'Email platform that receives qualified leads')
    .option('--email-campaign <id>', 'Campaign ID on the email platform')
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const body: any = { client_id: clientId };
      if (options.campaign) body.campaignId = options.campaign;
      if (options.target !== undefined) body.targetLeadCount = parseInt(options.target);
      if (options.enrich) body.enrichAfterGeneration = true;
      if (options.score) body.scoreAfterEnrichment = true;
      if (options.icp) body.icpId = options.icp;
      if (options.actor) body.apifyActorId = options.actor;
      if (options.input) { try { body.apifyInput = JSON.parse(options.input); } catch { console.error('Error: Invalid JSON for --input.'); process.exitCode = 1; return; } }
      if (options.enrichmentServices) body.enrichmentServiceIds = options.enrichmentServices.split(',').map((s: string) => s.trim()).filter(Boolean);
      if (options.qualificationThreshold !== undefined) body.qualificationThreshold = Number(options.qualificationThreshold);
      if (options.sendTo) body.sendToEmailPlatform = options.sendTo;
      if (options.emailCampaign) body.emailCampaignId = options.emailCampaign;
      formatOutput(await c.post('/fsd/run', body));
    });

  fsd.command('status <pipelineId>').description('Get pipeline status').action(async (id) => {
    formatOutput(await getClient().get(`/fsd/run/${encodeURIComponent(id)}`));
  });
}
