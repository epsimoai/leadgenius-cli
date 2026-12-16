import { BUY_CREDITS_MESSAGE } from './utils.js';
import type { ApiResponse } from '../core/api.js';

// POST /lead-generation has two runtimes on the server (route.ts, startOnAws.ts):
// - AWS (BATCH_RUNTIME_LEADGEN=aws and the company enabled): an ICP run of an Apify
//   ICP is queued for the batch worker. No Epsimo AI token; the company owner is
//   billed 1 credit per 10 saved leads (minimum 1 per search). The response has
//   runtime: "aws". Direct provider runs and non-Apify ICPs get 409
//   LEAD_GENERATION_WORKFLOW_NOT_AVAILABLE.
// - Trigger.dev: needs an X-Epsimo-Token (402 EPSIMO_TOKEN_REQUIRED without one)
//   and bills 1 credit per saved lead to that token's account.

export const LEAD_GEN_COST_HELP = `
Cost and Epsimo AI token (set by how the site runs lead generation):
  AWS runtime (the response has "runtime": "aws"):
    from-icp  No Epsimo AI token needed. The company owner is billed 1 credit
              per 10 saved leads (minimum 1 per search). Apify ICPs only.
    direct    Not available: 409 LEAD_GENERATION_WORKFLOW_NOT_AVAILABLE.
  Trigger.dev runtime:
    from-icp and direct need an Epsimo AI token (run \`lgp epsimo activate -e <email>\`
    or set LGP_EPSIMO_TOKEN) and cost 1 credit per saved lead, charged to that
    token's account. Without a token: 402 EPSIMO_TOKEN_REQUIRED.
lgp sends the saved Epsimo AI token when there is one, so the same command works on both.
Credits are bought in Epsimo AI Agents, not through lgp.`;

/** Print a readable explanation of a POST /lead-generation result to stderr. */
export function explainLeadGenResult(res: ApiResponse, mode: 'from-icp' | 'direct'): void {
  if (res.success) {
    if (res.runtime === 'aws') {
      console.error('Queued on the AWS runtime: the company owner is billed 1 credit per 10 saved leads (minimum 1 per search).');
    }
    const runId = res.runId ?? res.data?.runId;
    if (runId) console.error(`Track it with: lgp generate status ${runId}`);
    return;
  }
  switch (res.code) {
    case 'LEAD_GENERATION_WORKFLOW_NOT_AVAILABLE':
      console.error(mode === 'direct'
        ? 'Direct provider runs are not available on this site (it runs lead searches on AWS). Generate from an Apify ICP instead: lgp generate from-icp --icp <id> -c <client_id>'
        : 'This site runs lead searches on AWS, which supports Apify ICPs only. Use an ICP with the Apify provider, or Find leads on the Generate Leads page of the web app.');
      break;
    case 'EPSIMO_TOKEN_REQUIRED':
      console.error('This site runs lead generation on Trigger.dev, which bills 1 credit per saved lead to an Epsimo AI token. Run `lgp epsimo activate -e <email>` (prompts for the password) or set LGP_EPSIMO_TOKEN, then try again.');
      break;
    case 'INSUFFICIENT_CREDITS':
      console.error(BUY_CREDITS_MESSAGE);
      break;
  }
}
