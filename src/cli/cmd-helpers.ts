import { readFileSync } from 'fs';
import { fail } from './utils.js';

/** Path segment, URL-encoded. */
export const seg = (value: string) => encodeURIComponent(value);

/** Query string from the defined, non-empty values ('' when there are none). */
export function query(values: Record<string, string | number | undefined | null>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) {
    if (v !== undefined && v !== null && v !== '') params.append(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

/** Read a text file (UTF-8, BOM removed). Prints an error and returns null when it cannot be read. */
export function readTextFile(path: string, flag: string): string | null {
  try {
    return readFileSync(path, 'utf-8').replace(/^\uFEFF/, '');
  } catch (e: any) {
    fail(`Cannot read ${flag} ${path}: ${e?.code || e?.message || 'unknown error'}.`);
    return null;
  }
}

/** Read a JSON object from a file. Prints an error and returns null when it is not a JSON object. */
export function readJsonObjectFile(path: string, flag = '--file'): Record<string, any> | null {
  const text = readTextFile(path, flag);
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    fail(`${flag} ${path} is not valid JSON.`);
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${flag} ${path} must contain a JSON object.`);
    return null;
  }
  return value as Record<string, any>;
}

/**
 * Parse an integer flag. Returns undefined when the flag is absent and null
 * (after printing an error) when it is not an integer in [min, max].
 */
export function intFlag(value: string | undefined, flag: string, min: number, max = Number.MAX_SAFE_INTEGER): number | undefined | null {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    fail(`${flag} must be a whole number from ${min}${max === Number.MAX_SAFE_INTEGER ? '' : ` to ${max}`}.`);
    return null;
  }
  return n;
}

/** Comma-separated list, trimmed, without empty entries. */
export function list(value: string | undefined): string[] {
  return (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Both stdin and stdout are terminals (prompts are possible). */
export function interactive(): boolean {
  return !!process.stdin.isTTY && !!process.stdout.isTTY;
}

export const PAID_NOTICE = 'This uses the Epsimo AI credits of your company owner';
