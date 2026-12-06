// Helpers for handling credentials and confirming destructive actions.
// Secrets should come from the environment, a saved session (mode 0600) or a
// hidden prompt / stdin, never from a command-line argument.

export type CredentialSource = 'flag' | 'env' | 'session' | 'none';

export interface ResolvedCredential {
  value?: string;
  source: CredentialSource;
}

/**
 * Resolve a credential. Precedence: explicit flag, then environment variable,
 * then saved session. Empty strings are treated as unset.
 */
export function resolveCredential(
  flagValue?: string,
  envValue?: string,
  sessionValue?: string,
): ResolvedCredential {
  if (flagValue) return { value: flagValue, source: 'flag' };
  if (envValue) return { value: envValue, source: 'env' };
  if (sessionValue) return { value: sessionValue, source: 'session' };
  return { source: 'none' };
}

/** Mask a secret so it can be shown without revealing it. */
export function maskSecret(value: string): string {
  const v = String(value);
  if (v.length <= 12) return '****';
  return `${v.slice(0, 4)}…${v.slice(-4)}`;
}

/** True when a session/config key name holds a secret. */
export function isSecretKey(name: string): boolean {
  return /key|token|secret|password/i.test(name);
}

/** Print a warning (stderr) when a secret was passed as a command-line argument. */
export function warnSecretOnCommandLine(flag: string, alternative: string) {
  console.error(
    `\x1b[33mWarning:\x1b[0m ${flag} puts a secret on the command line, where it can be seen in shell history and the process list. ${alternative}`,
  );
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString('utf-8');
  // Use the first line only, without the trailing newline.
  return text.split(/\r?\n/)[0].trim();
}

/**
 * Read a secret without echoing it: a hidden prompt when stdin is a terminal,
 * otherwise the first line of stdin (e.g. piped from a password manager).
 */
export async function readSecret(message: string): Promise<string> {
  if (process.stdin.isTTY) {
    const { password } = await import('@inquirer/prompts');
    return (await password({ message, mask: '*' })).trim();
  }
  return readStdin();
}

/**
 * Gate a destructive or hard-to-reverse action. Passes when --yes was given.
 * Otherwise asks on a terminal, and refuses when there is no terminal.
 */
export async function confirmDestructive(summary: string, yes: boolean): Promise<boolean> {
  if (yes) return true;
  if (process.stdin.isTTY && process.stdout.isTTY) {
    const { confirm } = await import('@inquirer/prompts');
    return confirm({ message: `${summary}. Continue?`, default: false });
  }
  console.error(`Refusing to run without confirmation: ${summary}. Re-run with --yes to confirm.`);
  process.exitCode = 1;
  return false;
}
