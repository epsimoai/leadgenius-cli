import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { isSecretKey, maskSecret } from './secrets.js';

const DIR = join(homedir(), '.leadgenius-cli');
const FILE = join(DIR, 'session.json');

export interface Session {
  apiKey?: string;
  baseUrl?: string;
  adminKey?: string;
  epsimoToken?: string;
  cognitoIdToken?: string;
  cognitoAccessToken?: string;
  cognitoEmail?: string;
  companyId?: string;
  owner?: string;
  lastClientId?: string;
  lastClientName?: string;
  [key: string]: any;
}

let cached: Session | null = null;

// The session can hold API keys and tokens: keep the folder 0700 and the file 0600.
function tightenPermissions() {
  try { if (existsSync(DIR)) chmodSync(DIR, 0o700); } catch { /* not supported on this platform */ }
  try { if (existsSync(FILE)) chmodSync(FILE, 0o600); } catch { /* not supported on this platform */ }
}

export function loadSession(): Session {
  if (cached) return cached;
  try {
    if (existsSync(FILE)) {
      tightenPermissions();
      cached = JSON.parse(readFileSync(FILE, 'utf-8'));
      return cached!;
    }
  } catch { /* corrupt file, start fresh */ }
  cached = {};
  return cached;
}

export function saveSession(updates: Partial<Session>) {
  const session = loadSession();
  Object.assign(session, updates);
  // Remove null/undefined values
  for (const k of Object.keys(session)) { if (session[k] === null || session[k] === undefined) delete session[k]; }
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true, mode: 0o700 });
  tightenPermissions();
  writeFileSync(FILE, JSON.stringify(session, null, 2), { mode: 0o600 });
  tightenPermissions();
  cached = session;
}

export function getSessionValue(key: keyof Session): string | undefined {
  return loadSession()[key];
}

export function clearSession() {
  try { if (existsSync(FILE)) unlinkSync(FILE); } catch { /* ignore */ }
  cached = {};
}

export function sessionPath(): string { return FILE; }

export function sessionSummary(): Record<string, string> {
  const s = loadSession();
  const summary: Record<string, string> = {};
  for (const [k, v] of Object.entries(s)) {
    if (!v) continue;
    if (isSecretKey(k)) {
      summary[k] = maskSecret(String(v));
    } else {
      summary[k] = String(v);
    }
  }
  return summary;
}
