import Table from 'cli-table3';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';

/** Version from package.json, read at runtime so it matches the installed package. */
export function packageVersion(): string {
  try {
    const path = fileURLToPath(new URL('../../package.json', import.meta.url));
    const version = JSON.parse(readFileSync(path, 'utf-8')).version;
    if (typeof version === 'string' && version) return version;
  } catch { /* bundled binary: no package.json next to the code */ }
  return process.env.npm_package_version || '0.0.0-unknown';
}

/** Print an error to stderr and set exit code 1. */
export function fail(message: string, hint?: string): void {
  console.error(`Error: ${message}`);
  if (hint) console.error(hint);
  process.exitCode = 1;
}

/** For commands that have no route the API key can call. */
export const NOT_AVAILABLE_MESSAGE = 'This command is not available through the API key. Use the LeadGenius web app.';

/**
 * Where credits are bought. POST /api/automation/epsimo/credits/purchase is
 * disabled on the server (403 CREDIT_PURCHASE_DISABLED); the LeadGenius web app
 * links to the Epsimo AI Agents platform for credits (src/config/agentsPlatform.ts).
 */
export const BUY_CREDITS_URL = 'https://chat2.epsimoagents.com';
export const BUY_CREDITS_MESSAGE =
  `Credits cannot be bought through LeadGenius or lgp. The company owner adds credits in Epsimo AI Agents: ${BUY_CREDITS_URL} (LeadGenius, ContentGenius and Epsimo AI Agents use the same credits).`;

export function notAvailable(detail?: string): void {
  console.error(NOT_AVAILABLE_MESSAGE);
  if (detail) console.error(detail);
  process.exitCode = 1;
}

export function renderTable(head: string[], rows: any[][]) {
  const table = new Table({
    head,
    chars: {
      'top': '─', 'top-mid': '┬', 'top-left': '┌', 'top-right': '┐',
      'bottom': '─', 'bottom-mid': '┴', 'bottom-left': '└', 'bottom-right': '┘',
      'left': '│', 'left-mid': '├', 'mid': '─', 'mid-mid': '┼',
      'right': '│', 'right-mid': '┤', 'middle': '│'
    }
  });

  table.push(...rows);
  console.log(table.toString());
}
