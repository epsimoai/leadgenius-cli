import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { formatEpsimo } from '../epsimo-fmt.js';
import { loadSession, saveSession } from '../session.js';
import { readSecret, resolveCredential, warnSecretOnCommandLine } from '../secrets.js';
import { BUY_CREDITS_MESSAGE, fail } from '../utils.js';

// Epsimo AI token: -t flag, then LGP_EPSIMO_TOKEN, then the token saved by `epsimo activate` or the TUI.
function epsimoToken(flagValue?: string): string | null {
  const t = resolveCredential(flagValue, process.env.LGP_EPSIMO_TOKEN, loadSession().epsimoToken);
  if (t.source === 'flag') warnSecretOnCommandLine('--token', 'Run `lgp epsimo activate` once; the token is then saved to the session.');
  if (!t.value) {
    console.error('Error: no Epsimo AI token. Run `lgp epsimo activate -e <email>` (prompts for the password), or set LGP_EPSIMO_TOKEN.');
    process.exitCode = 1;
    return null;
  }
  return t.value;
}

function out(action: string, program: Command) {
  return (res: any) => {
    if (res && res.success === false) process.exitCode = 1;
    if (program.opts().format === 'json') { formatOutput(res); return; }
    formatEpsimo(action, res);
  };
}

export function registerEpsimoCommands(program: Command) {
  const epsimo = program.command('epsimo').description('Epsimo AI commands');

  epsimo
    .command('activate')
    .description('Activate Epsimo AI user')
    .option('-e, --email <email>')
    .option('-p, --password <pwd>', 'Password. Omit it: the CLI then reads it from a hidden prompt or stdin')
    .option('--cognito-token <token>', 'Cognito ID token')
    .action(async (options) => {
      const body: any = {};
      if (options.cognitoToken) {
        warnSecretOnCommandLine('--cognito-token', 'Use `-e <email>` and type the password in the hidden prompt instead.');
        body.cognitoIdToken = options.cognitoToken;
      } else if (options.email) {
        let password: string = options.password;
        if (password) warnSecretOnCommandLine('--password', 'Omit --password to type it in a hidden prompt.');
        else password = await readSecret(`Password for ${options.email}:`);
        if (!password) { console.error('Error: a password is required.'); process.exitCode = 1; return; }
        body.email = options.email; body.password = password;
      }
      else { console.error('Error: --email (password is then prompted) or --cognito-token required.'); process.exitCode = 1; return; }
      const res = await getClient().post('/epsimo/users/activate', body);
      const token = res.success ? (res.data?.epsimoToken || res.data?.token) : undefined;
      if (token) saveSession({ epsimoToken: token, ...(res.data?.email ? { cognitoEmail: res.data.email } : {}) });
      out('activate', program)(res);
    });

  epsimo
    .command('info')
    .description('Get user profile and plan')
    .option('-t, --token <token>', 'Epsimo AI token (default: LGP_EPSIMO_TOKEN or the saved session)')
    .action(async (options) => {
      const token = epsimoToken(options.token); if (!token) return;
      out('info', program)(await getClient().get('/epsimo/users/info', { extraHeaders: { 'X-Epsimo-Token': token } }));
    });

  epsimo
    .command('credits')
    .description('Check the credit balance (credits are bought in Epsimo AI Agents, not through lgp)')
    .option('-t, --token <token>', 'Epsimo AI token (default: LGP_EPSIMO_TOKEN or the saved session)')
    .action(async (options) => {
      const token = epsimoToken(options.token); if (!token) return;
      out('credits', program)(await getClient().get('/epsimo/credits/balance', { extraHeaders: { 'X-Epsimo-Token': token } }));
    });

  // Removed in 3.1.0: the server refuses POST /epsimo/credits/purchase with 403
  // CREDIT_PURCHASE_DISABLED. Hidden, and kept only to explain where to buy credits.
  epsimo
    .command('purchase', { hidden: true })
    .description('Removed: credits are bought in Epsimo AI Agents')
    .allowUnknownOption()
    .allowExcessArguments()
    .action(() => {
      fail('`lgp epsimo purchase` was removed.', BUY_CREDITS_MESSAGE);
    });

  epsimo
    .command('threads')
    .description('Thread usage and percentage')
    .option('-t, --token <token>', 'Epsimo AI token (default: LGP_EPSIMO_TOKEN or the saved session)')
    .action(async (options) => {
      const token = epsimoToken(options.token); if (!token) return;
      out('threads', program)(await getClient().get('/epsimo/threads', { extraHeaders: { 'X-Epsimo-Token': token } }));
    });
}
