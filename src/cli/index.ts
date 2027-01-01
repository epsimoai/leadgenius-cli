#!/usr/bin/env node
import { Command } from 'commander';
import dotenv from 'dotenv';
import { ApiClient, DEFAULT_BASE_URL, RETIRED_BASE_URL, normalizeBaseUrl } from '../core/api.js';
import { loadSession, saveSession } from './session.js';
import { resolveCredential, warnSecretOnCommandLine } from './secrets.js';
import { packageVersion } from './utils.js';

dotenv.config();

const session = loadSession();
const program = new Command();

/** Saved base URL, with the retired api.leadgenius.app host moved to app.leadgenius.app. */
function savedBaseUrl(): string | undefined {
  const saved = normalizeBaseUrl(session.baseUrl ?? '');
  return saved === RETIRED_BASE_URL ? DEFAULT_BASE_URL : session.baseUrl;
}

program
  .name('lgp')
  .description('LeadGenius Automation CLI')
  .version(packageVersion());

program
  .option('-k, --api-key <key>', 'API key (prefer the LGP_API_KEY environment variable; a key passed here is visible in shell history)')
  .option('-u, --url <url>', 'Base URL of the LeadGenius API', process.env.LGP_URL || savedBaseUrl() || DEFAULT_BASE_URL)
  .option('-a, --admin-key <key>', 'Admin key for admin commands (prefer the LGP_ADMIN_KEY environment variable)')
  .option('-f, --format <format>', 'json prints the raw JSON response (default: formatted tables)');

let warnedFlagSecret = false;

/**
 * Client for /api/automation. The admin key (X-Admin-Key) is sent only when the
 * command asks for it with { admin: true } (cognito, users provision): with it the
 * server skips the API key's permission checks and rate limits.
 */
export function getClient(options: { epsimoToken?: string; admin?: boolean } = {}): ApiClient {
  const opts = program.opts();
  // Precedence: --api-key flag, then LGP_API_KEY, then the saved session.
  const apiKey = resolveCredential(opts.apiKey, process.env.LGP_API_KEY, session.apiKey);
  const adminKey = resolveCredential(opts.adminKey, process.env.LGP_ADMIN_KEY, session.adminKey);
  if (!apiKey.value) {
    console.error('Error: API key is required. Set the LGP_API_KEY environment variable, or run `lgp config set api-key` (it prompts for the key).');
    process.exit(1);
  }
  // Save connection info to the session. Values from the environment (LGP_URL,
  // LGP_API_KEY, LGP_ADMIN_KEY) and the built-in default URL are never written to
  // disk: a later run without LGP_URL must not keep using it. Values passed with a
  // flag (--url, --api-key, --admin-key) are saved for backward compatibility.
  const updates: Record<string, string | undefined> = {};
  if (program.getOptionValueSource('url') === 'cli') updates.baseUrl = opts.url;
  if (apiKey.source === 'flag') {
    if (!warnedFlagSecret) warnSecretOnCommandLine('--api-key', 'Set LGP_API_KEY in your environment instead.');
    updates.apiKey = apiKey.value;
  }
  if (adminKey.source === 'flag') {
    if (!warnedFlagSecret) warnSecretOnCommandLine('--admin-key', 'Set LGP_ADMIN_KEY in your environment instead.');
    updates.adminKey = adminKey.value;
  }
  if (apiKey.source === 'flag' || adminKey.source === 'flag') warnedFlagSecret = true;
  if (Object.keys(updates).length > 0) saveSession(updates);
  return new ApiClient({
    apiKey: apiKey.value,
    baseUrl: opts.url,
    adminKey: options.admin ? adminKey.value : undefined,
    epsimoToken: options.epsimoToken,
  });
}

/**
 * Client for the admin routes under /api/admin, which authenticate with the
 * X-Admin-Key header only. Exits with an error when no admin key is set.
 */
export function getAdminClient(): ApiClient {
  const opts = program.opts();
  const adminKey = resolveCredential(opts.adminKey, process.env.LGP_ADMIN_KEY, session.adminKey);
  if (!adminKey.value) {
    console.error('Error: this admin command needs an admin key. Set the LGP_ADMIN_KEY environment variable.');
    process.exit(1);
  }
  if (adminKey.source === 'flag' && !warnedFlagSecret) {
    warnSecretOnCommandLine('--admin-key', 'Set LGP_ADMIN_KEY in your environment instead.');
    warnedFlagSecret = true;
  }
  const apiKey = resolveCredential(opts.apiKey, process.env.LGP_API_KEY, session.apiKey);
  return new ApiClient({ apiKey: apiKey.value || '', baseUrl: opts.url, adminKey: adminKey.value });
}

import { smartFormat } from './smart-fmt.js';
import { explainError } from './error-hints.js';

/** True when the caller asked for raw JSON output (--format json). */
export function jsonOutput(): boolean {
  return program.opts().format === 'json';
}

/**
 * Print an API response. A failed response (success: false) sets exit code 1 and prints a hint when there is one.
 * `hints` replaces the shared hint of an error code for one command (an undefined value prints none).
 */
export function formatOutput(data: any, hints?: Record<string, string | undefined>) {
  const failed = !!data && typeof data === 'object' && data.success === false;
  if (failed) process.exitCode = 1;
  if (jsonOutput()) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    smartFormat(data);
  }
  if (failed) explainError(data, hints);
}

import { registerAuthCommands } from './commands/auth.js';
import { registerLeadsCommands } from './commands/leads.js';
import { registerFsdCommands } from './commands/fsd.js';
import { registerTasksCommands } from './commands/tasks.js';
import { registerTablesCommands } from './commands/tables.js';
import { registerUsersCommands } from './commands/users.js';
import { registerOrgCommands } from './commands/org.js';
import { registerWebhooksCommands } from './commands/webhooks.js';
import { registerCompaniesCommands } from './commands/companies.js';
import { registerEpsimoCommands } from './commands/epsimo.js';
import { registerAdminCommands } from './commands/admin.js';
import { registerMaintenanceCommands } from './commands/maintenance.js';
import { registerPipelineCommands } from './commands/pipeline.js';
import { registerCampaignsCommands } from './commands/campaigns.js';
import { registerClientsCommands } from './commands/clients.js';
import { registerGenerateCommands } from './commands/generate.js';
import { registerSharesCommands } from './commands/shares.js';
import { registerAccountAnalysisCommands } from './commands/account-analysis.js';
import { registerCognitoCommands } from './commands/cognito.js';
import { registerConfigCommands } from './commands/config.js';
import { registerWorkbenchCommands } from './commands/workbench.js';
import { registerPromptsCommands } from './commands/prompts.js';
import { registerCreditsCommands } from './commands/credits.js';
import { registerCompanyWorkbenchCommands } from './commands/company-workbench.js';
import { registerSourceLeadsCommands } from './commands/source-leads.js';
import { registerEnrichmentServicesCommands } from './commands/enrichment-services.js';
import { registerSellCommands } from './commands/sell.js';
import { registerTerritoriesCommands } from './commands/territories.js';
import { startTui } from './tui/index.js';

registerAuthCommands(program);
registerLeadsCommands(program);
registerFsdCommands(program);
registerTasksCommands(program);
registerTablesCommands(program);
registerUsersCommands(program);
registerOrgCommands(program);
registerWebhooksCommands(program);
registerCompaniesCommands(program);
registerEpsimoCommands(program);
registerAdminCommands(program);
registerMaintenanceCommands(program);
registerPipelineCommands(program);
registerCampaignsCommands(program);
registerClientsCommands(program);
registerGenerateCommands(program);
registerSharesCommands(program);
registerAccountAnalysisCommands(program);
registerCognitoCommands(program);
registerConfigCommands(program);
registerWorkbenchCommands(program);
registerPromptsCommands(program);
registerCreditsCommands(program);
registerCompanyWorkbenchCommands(program);
registerSourceLeadsCommands(program);
registerEnrichmentServicesCommands(program);
registerSellCommands(program);
registerTerritoriesCommands(program);

program
  .command('tui')
  .description('Launch interactive TUI mode')
  .action(() => startTui());

/** The text `lgp <path> --help` prints for this command, extra help text included. */
function helpText(cmd: Command): string {
  let text = '';
  cmd.configureOutput({ writeOut: (s) => { text += s; } });
  cmd.outputHelp();
  return text;
}

// Hidden: the command tree as JSON, read by the contract test (test/contract.test.mjs).
// With --help-text each entry also has `help` (read by test/v3101.test.mjs).
program
  .command('__commands', { hidden: true })
  .description('Print every command with its arguments and options as JSON')
  .option('--help-text', 'Add the help text of each command')
  .action((options: { helpText?: boolean }) => {
    const out: any[] = [];
    const walk = (cmd: Command, path: string[]) => {
      for (const sub of cmd.commands) {
        const p = [...path, sub.name()];
        out.push({
          path: p.join(' '),
          leaf: sub.commands.length === 0,
          hidden: !!(sub as any)._hidden,
          args: sub.registeredArguments.map((a) => ({ name: a.name(), required: a.required, variadic: a.variadic })),
          options: sub.options.map((o) => ({ flags: o.flags, long: o.long, required: o.required, mandatory: o.mandatory, negate: o.negate })),
          ...(options.helpText ? { help: helpText(sub) } : {}),
        });
        walk(sub, p);
      }
    };
    walk(program, []);
    if (options.helpText) out.unshift({ path: '', leaf: false, hidden: false, args: [], options: [], help: helpText(program) });
    console.log(JSON.stringify(out, null, 2));
  });

// Default to TUI when no args
if (process.argv.length <= 2) {
  startTui();
} else {
  program.parse(process.argv);
}
