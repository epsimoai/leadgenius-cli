import { Command } from 'commander';
import { loadSession, saveSession, clearSession, sessionSummary, sessionPath } from '../session.js';
import { isSecretKey, maskSecret, readSecret, resolveCredential, warnSecretOnCommandLine } from '../secrets.js';

const KEY_MAP: Record<string, string> = {
  'api-key': 'apiKey', 'url': 'baseUrl', 'admin-key': 'adminKey',
  'epsimo-token': 'epsimoToken', 'company-id': 'companyId',
};

const ENV_FOR: Record<string, string> = {
  apiKey: 'LGP_API_KEY', adminKey: 'LGP_ADMIN_KEY', epsimoToken: 'LGP_EPSIMO_TOKEN', baseUrl: 'LGP_URL',
};

export function registerConfigCommands(program: Command) {
  const config = program.command('config').description('Manage saved credentials and session');

  config
    .command('show')
    .description('Show saved session (secrets masked) and where the API key comes from')
    .action(() => {
      const session = loadSession();
      const source = resolveCredential(undefined, process.env.LGP_API_KEY, session.apiKey).source;
      const sourceText: Record<string, string> = {
        env: 'LGP_API_KEY environment variable', session: 'saved session', none: 'not set', flag: '--api-key flag',
      };
      console.log(`\n  API key source: ${sourceText[source]}`);
      const summary = sessionSummary();
      if (Object.keys(summary).length === 0) {
        console.log('\n  \x1b[90mNo saved session. Set LGP_API_KEY, or run `lgp config set api-key` to save the key.\x1b[0m\n');
        return;
      }
      console.log(`\n  \x1b[1mSaved Session\x1b[0m  \x1b[90m${sessionPath()}\x1b[0m\n`);
      const maxK = Math.max(...Object.keys(summary).map(k => k.length));
      for (const [k, v] of Object.entries(summary)) {
        console.log(`  ${k.padEnd(maxK)}  ${v}`);
      }
      console.log();
    });

  config
    .command('set <key> [value]')
    .description('Save a value (api-key, url, admin-key, epsimo-token, ...). For secrets, omit the value: it is read from a hidden prompt or stdin')
    .action(async (key: string, value?: string) => {
      const mapped = KEY_MAP[key] || key;
      const secret = isSecretKey(mapped);
      if (value === undefined) {
        if (!secret) { console.error(`Error: a value is required for ${key}.`); process.exitCode = 1; return; }
        value = await readSecret(`Enter ${key}:`);
      } else if (secret) {
        warnSecretOnCommandLine(`Passing ${key} as an argument`, `Run \`lgp config set ${key}\` with no value to type it in a hidden prompt.`);
      }
      if (!value) { console.error(`Error: no value given for ${key}.`); process.exitCode = 1; return; }
      saveSession({ [mapped]: value });
      console.log(`\n  \x1b[32m✓\x1b[0m Saved ${key} to ${sessionPath()}${secret ? ' (owner-only file)' : ''}\n`);
      const envName = ENV_FOR[mapped];
      if (envName && process.env[envName]) {
        console.log(`  \x1b[90mNote: ${envName} is set and takes precedence over the saved value.\x1b[0m\n`);
      }
    });

  config
    .command('get <key>')
    .description('Get a saved value (secrets are masked unless --reveal)')
    .option('--reveal', 'Print a secret value in full', false)
    .action((key: string, options: { reveal: boolean }) => {
      const mapped = KEY_MAP[key] || key;
      const val = loadSession()[mapped];
      if (!val) { console.log(`\n  \x1b[90mNot set\x1b[0m\n`); return; }
      if (isSecretKey(mapped) && !options.reveal) {
        console.log(maskSecret(String(val)));
        return;
      }
      console.log(val);
    });

  config
    .command('reset')
    .description('Clear all saved credentials and session data')
    .action(() => {
      clearSession();
      console.log('\n  \x1b[32m✓\x1b[0m Session cleared\n');
    });
}
