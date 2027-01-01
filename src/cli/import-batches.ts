import type { ApiClient, ApiResponse } from '../core/api.js';

/** Rows per POST /leads/import request (the size the server suggests for large batches). */
export const IMPORT_BATCH_SIZE = 50;

type Row = { index: number } & Record<string, any>;

/**
 * POST /leads/import for a body with a `leads` array, in as many requests as it takes.
 *
 * The server stops at a time budget and answers with `notProcessedIndexes` (rows it did not start):
 * those rows are sent again. A strict import is not split up front, so the server can still reject the
 * whole batch on a duplicate before writing anything.
 *
 * A failed request is never resent: its rows may or may not have been written.
 * When one request is enough, its response is returned unchanged.
 */
export async function importLeads(
  client: ApiClient,
  body: any,
  progress: (message: string) => void = () => {},
): Promise<ApiResponse> {
  if (!Array.isArray(body?.leads)) return client.post('/leads/import', body);

  const all: any[] = body.leads;
  const batchSize = body.strictMode === true ? all.length : IMPORT_BATCH_SIZE;
  let pending = all.map((_, i) => i); // row numbers still to send, in file order

  const total = {
    created: 0, inserted: 0, updated: 0, failed: 0,
    createdIds: [] as string[], results: [] as Row[], errors: [] as Row[], warnings: [] as Row[],
  };
  let requests = 0;

  const summary = () => ({
    ...total,
    notProcessed: pending.length,
    notProcessedIndexes: pending,
    complete: pending.length === 0,
    requests,
    results: [...total.results].sort((a, b) => a.index - b.index),
  });

  do {
    const sent = pending.slice(0, batchSize);
    const response = await client.post('/leads/import', { ...body, leads: sent.map((i) => all[i]) });
    requests++;

    if (!response.success) {
      if (requests === 1 && sent.length === all.length) return response;
      return {
        ...response,
        error: `Import stopped with ${pending.length} of ${all.length} rows not confirmed (see notProcessedIndexes): ${response.error}`,
        data: summary(),
      };
    }

    const data: any = response.data ?? {};
    const skipped: number[] = data.notProcessedIndexes ?? [];
    if (requests === 1 && sent.length === all.length && skipped.length === 0) return response;

    const row = <T extends { index: number }>(item: T): T => ({ ...item, index: sent[item.index] });
    total.created += data.created ?? 0;
    total.inserted += data.inserted ?? 0;
    total.updated += data.updated ?? 0;
    total.failed += data.failed ?? 0;
    total.createdIds.push(...(data.createdIds ?? []));
    total.results.push(...(data.results ?? []).filter((r: Row) => r.action !== 'not_processed').map(row));
    total.errors.push(...(data.errors ?? []).map(row));
    total.warnings.push(...(data.warnings ?? []).map(row));

    pending = [...skipped.map((i) => sent[i]), ...pending.slice(sent.length)];
    progress(`  ${all.length - pending.length} of ${all.length} rows processed`);

    if (skipped.length === sent.length) {
      return {
        success: false,
        error: `Import stopped: the server processed none of the last ${sent.length} rows. ${pending.length} of ${all.length} rows were not imported (see notProcessedIndexes).`,
        code: 'IMPORT_NO_PROGRESS',
        data: summary(),
      };
    }
  } while (pending.length > 0);

  return { success: true, message: `Imported ${total.created} of ${all.length} leads in ${requests} requests`, data: summary() };
}
