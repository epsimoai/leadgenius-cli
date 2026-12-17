import type { ApiResponse } from '../core/api.js';
import { formatOutput } from './index.js';
import { confirmDestructive } from './secrets.js';
import { fail } from './utils.js';
import { PAID_NOTICE, interactive } from './cmd-helpers.js';

// The estimate-then-confirm flow of the paid routes that take an estimate back
// (lgp 3.3.0: POST /prompts/{kind}/tests, POST /tasks/enrich/client; lgp 3.4.0:
// the CRM syncs, see commands/crm-sync.ts). The first
// call, without `confirm`, is free and answers the estimate. The start sends the
// estimate's numbers back; when the cost changed in between the server answers
// 409 with the current estimate in `details.estimate`.

export interface PaidStart<E> {
  /** --yes: start without asking. */
  yes: boolean;
  /** --estimate-only: print the estimate and stop (exit 0). */
  estimateOnly?: boolean;
  /** The free estimate call. */
  estimate: () => Promise<ApiResponse>;
  /** The estimate of a successful estimate response, or null when it has none. */
  read: (res: ApiResponse) => E | null;
  /** The current estimate of a refused start (409 `changedCode`), or null. */
  readChanged: (res: ApiResponse) => E | null;
  /** The code (or codes) of the 409 "cost changed" refusal. */
  changedCode: string | string[];
  /** Credits of an estimate (upper bound). With --yes a changed estimate is resent only when this is not higher. */
  credits: (e: E) => number;
  /** The estimate in words for the messages (default: "<credits> credits"). */
  amount?: (e: E) => string;
  /** Lines printed (stderr) before the question. */
  describe: (e: E, res: ApiResponse) => string[];
  /** What is started, for the question: "<PAID_NOTICE>: <text>. Continue?" */
  question: (e: E) => string;
  /** A reason to stop before asking (printed as an error), or null. */
  refuse?: (e: E, res: ApiResponse) => string | null;
  /** The start call with the accepted estimate. */
  start: (e: E) => Promise<ApiResponse>;
  /** false: do not print a successful start (the caller prints it, e.g. after --wait). Failures are always printed. */
  printSuccess?: boolean;
}

/**
 * Runs the flow and prints the final answer. Returns the start's response, or
 * null when nothing was started (estimate failed, --estimate-only, refused).
 */
export async function runPaidStart<E>(p: PaidStart<E>): Promise<ApiResponse | null> {
  const est = await p.estimate();
  if (!est.success) { formatOutput(est); return null; }
  const e = p.read(est);
  if (!e) { fail('The server returned no estimate.'); return null; }
  for (const line of p.describe(e, est)) console.error(line);
  if (p.estimateOnly) { formatOutput(est); return null; }
  const refusal = p.refuse?.(e, est);
  if (refusal) { fail(refusal); return null; }

  if (!(await confirmDestructive(`${PAID_NOTICE}: ${p.question(e)}`, p.yes))) return null;

  const codes = Array.isArray(p.changedCode) ? p.changedCode : [p.changedCode];
  const amount = p.amount ?? ((x: E) => `${p.credits(x)} credits`);
  let accepted = e;
  let res = await p.start(accepted);
  const changed = !res.success && codes.includes(res.code ?? '') ? p.readChanged(res) : null;
  if (changed) {
    let again = false;
    if (p.yes) {
      // --yes accepted the first estimate: resend only when the new one is not higher.
      if (p.credits(changed) <= p.credits(accepted)) {
        console.error(`The estimate is now ${amount(changed)} (not more than the ${amount(accepted)} accepted): sending it again.`);
        again = true;
      }
    } else if (interactive()) {
      for (const line of p.describe(changed, res)) console.error(line);
      again = await confirmDestructive(`The estimate changed to ${amount(changed)}. ${PAID_NOTICE}`, false);
    }
    if (again) {
      accepted = changed;
      res = await p.start(accepted);
    }
  }
  if (!(res.success && p.printSuccess === false)) formatOutput(res);
  return res;
}

/** `details.estimate` of a refusal, when it is an object. */
export function detailsEstimate(res: ApiResponse): Record<string, any> | null {
  const d = res.details;
  const e = d && typeof d === 'object' && !Array.isArray(d) ? d.estimate : undefined;
  return e && typeof e === 'object' && !Array.isArray(e) ? e : null;
}
