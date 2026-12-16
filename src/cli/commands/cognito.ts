import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { readSecret, warnSecretOnCommandLine } from '../secrets.js';

async function passwordFrom(flagValue: string | undefined, prompt: string): Promise<string | null> {
  if (flagValue) {
    warnSecretOnCommandLine('--password', 'Omit --password to type it in a hidden prompt.');
    return flagValue;
  }
  const value = await readSecret(prompt);
  if (!value) { console.error('Error: a password is required.'); process.exitCode = 1; return null; }
  return value;
}

export function registerCognitoCommands(program: Command) {
  const cognito = program.command('cognito').description('Cognito user pool commands');

  cognito
    .command('list')
    .description('List Cognito users (requires admin key)')
    .option('-l, --limit <n>', 'Maximum users (max 60)', '20')
    .action(async (options) => {
      formatOutput(await getClient({ admin: true }).get(`/users/cognito?limit=${options.limit}`));
    });

  cognito
    .command('get')
    .description('Get Cognito user by email')
    .requiredOption('-e, --email <email>', 'User email')
    .action(async (options) => {
      formatOutput(await getClient({ admin: true }).get(`/users/cognito?email=${encodeURIComponent(options.email)}`));
    });

  cognito
    .command('create')
    .description('Create Cognito user with permanent password')
    .requiredOption('-e, --email <email>', 'User email')
    .option('-p, --password <pwd>', 'Password (min 8 chars). Omit it: the CLI then reads it from a hidden prompt or stdin')
    .option('-n, --name <name>', 'Display name')
    .action(async (options) => {
      const password = await passwordFrom(options.password, `Password for ${options.email} (min 8 chars):`);
      if (!password) return;
      const body: any = { email: options.email, password };
      if (options.name) body.name = options.name;
      formatOutput(await getClient({ admin: true }).post('/users/cognito', body));
    });

  cognito
    .command('enable')
    .description('Enable a Cognito user')
    .requiredOption('-e, --email <email>', 'User email')
    .action(async (options) => {
      formatOutput(await getClient({ admin: true }).put('/users/cognito', { email: options.email, action: 'enable' }));
    });

  cognito
    .command('disable')
    .description('Disable a Cognito user')
    .requiredOption('-e, --email <email>', 'User email')
    .action(async (options) => {
      formatOutput(await getClient({ admin: true }).put('/users/cognito', { email: options.email, action: 'disable' }));
    });

  cognito
    .command('set-password')
    .description('Set a new password for a Cognito user')
    .requiredOption('-e, --email <email>', 'User email')
    .option('-p, --password <pwd>', 'New password. Omit it: the CLI then reads it from a hidden prompt or stdin')
    .action(async (options) => {
      const password = await passwordFrom(options.password, `New password for ${options.email}:`);
      if (!password) return;
      formatOutput(await getClient({ admin: true }).put('/users/cognito', { email: options.email, action: 'set-password', password }));
    });

  cognito
    .command('set-attributes')
    .description('Set custom attributes on a Cognito user')
    .requiredOption('-e, --email <email>', 'User email')
    .requiredOption('--attributes <json>', 'JSON object of attributes')
    .action(async (options) => {
      let attributes: any;
      try { attributes = JSON.parse(options.attributes); } catch { console.error('Error: Invalid JSON for --attributes.'); process.exitCode = 1; return; }
      formatOutput(await getClient({ admin: true }).put('/users/cognito', { email: options.email, action: 'set-attributes', attributes }));
    });
}
