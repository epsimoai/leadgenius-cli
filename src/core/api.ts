export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  /** A string, or an object with extra error fields (fieldErrors, runId, estimate, existingClient, ...). */
  details?: any;
  code?: string;
  requestId?: string;
  /** HTTP status of the response (absent on network errors). Not enumerable, so it is not printed. */
  httpStatus?: number;
  [key: string]: any;
}

export interface ApiClientConfig {
  apiKey: string;
  baseUrl: string;
  adminKey?: string;
  epsimoToken?: string;
  /** Retries for idempotent GET requests on connection errors (default 2). */
  retries?: number;
  /** Base delay between retries in milliseconds (default 500, doubled each retry). */
  retryDelayMs?: number;
  /** Fetch implementation (tests). Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

export interface RequestOptions {
  extraHeaders?: Record<string, string>;
  /** Path prefix of the route family. Default '/api/automation'. */
  apiPrefix?: string;
}

export const DEFAULT_BASE_URL = 'https://app.leadgenius.app';
/** Host that is being retired in favour of DEFAULT_BASE_URL. */
export const RETIRED_BASE_URL = 'https://api.leadgenius.app';

/** `app.leadgenius.app` becomes `https://app.leadgenius.app`; a bare local host gets http. */
export function normalizeBaseUrl(url: string): string {
  const value = url.trim().replace(/\/+$/, '');
  if (!value || /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(value);
  return `${local ? 'http' : 'https'}://${value}`;
}

// Connection errors after which a GET is retried.
const RETRYABLE_CODES = new Set([
  'ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT',
]);

/** Extract a code such as ECONNRESET from a fetch error (Node puts it on error.cause). */
export function networkErrorCode(error: any): string | undefined {
  let e = error;
  for (let i = 0; i < 4 && e; i++) {
    if (typeof e.code === 'string') return e.code;
    if (Array.isArray(e.errors)) {
      const inner = e.errors.find((x: any) => typeof x?.code === 'string');
      if (inner) return inner.code;
    }
    e = e.cause;
  }
  return undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ApiClient {
  private config: ApiClientConfig;

  constructor(config: ApiClientConfig) {
    this.config = config;
  }

  get baseUrl(): string {
    return normalizeBaseUrl(this.config.baseUrl);
  }

  public async request<T = any>(
    method: string,
    endpoint: string,
    body?: any,
    options: RequestOptions = {}
  ): Promise<ApiResponse<T>> {
    const prefix = options.apiPrefix ?? '/api/automation';
    const url = `${this.baseUrl}${prefix}${endpoint}`;
    const path = `${prefix}${endpoint}`.split('?')[0];

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.config.apiKey) headers['X-API-Key'] = this.config.apiKey;
    if (this.config.adminKey) headers['X-Admin-Key'] = this.config.adminKey;
    if (this.config.epsimoToken) headers['X-Epsimo-Token'] = this.config.epsimoToken;
    Object.assign(headers, options.extraHeaders || {});

    const doFetch = this.config.fetchImpl || fetch;
    const retries = method.toUpperCase() === 'GET' ? (this.config.retries ?? 2) : 0;
    const baseDelay = this.config.retryDelayMs ?? 500;

    let response: Response | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        response = await doFetch(url, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        break;
      } catch (error: any) {
        const code = networkErrorCode(error);
        if (attempt < retries && code && RETRYABLE_CODES.has(code)) {
          await sleep(baseDelay * 2 ** attempt);
          continue;
        }
        return {
          success: false,
          error: `Could not reach ${this.baseUrl}${code ? ` (${code})` : ''}. Check your network or LGP_URL.`,
          details: code ? undefined : (error?.cause?.message || (error?.message !== 'fetch failed' ? error?.message : undefined)),
          code: 'NETWORK_ERROR',
        };
      }
    }

    return parseResponse<T>(response, method.toUpperCase(), path);
  }

  public get<T = any>(endpoint: string, options?: RequestOptions) {
    return this.request<T>('GET', endpoint, undefined, options);
  }

  public post<T = any>(endpoint: string, body?: any, options?: RequestOptions) {
    return this.request<T>('POST', endpoint, body, options);
  }

  public put<T = any>(endpoint: string, body?: any, options?: RequestOptions) {
    return this.request<T>('PUT', endpoint, body, options);
  }

  public patch<T = any>(endpoint: string, body?: any, options?: RequestOptions) {
    return this.request<T>('PATCH', endpoint, body, options);
  }

  public delete<T = any>(endpoint: string, body?: any, options?: RequestOptions) {
    return this.request<T>('DELETE', endpoint, body, options);
  }
}

async function parseResponse<T>(response: Response, method: string, path: string): Promise<ApiResponse<T>> {
  const status = response.status;
  let text = '';
  try { text = await response.text(); } catch { /* empty body */ }

  const contentType = response.headers.get('content-type') || '';
  let json: any;
  let isJson = false;
  if (text && (contentType.includes('json') || /^\s*[{[]/.test(text))) {
    try { json = JSON.parse(text); isJson = true; } catch { isJson = false; }
  }

  if (!isJson) {
    if (response.ok) {
      // e.g. CSV export
      return withStatus({ success: true, data: text as any }, status);
    }
    if (status === 404 || status === 405) {
      return withStatus({
        success: false,
        error: `The LeadGenius API has no route ${method} ${path} (HTTP ${status}). Your lgp version may be out of date.`,
        code: 'ROUTE_NOT_FOUND',
      }, status);
    }
    return withStatus({
      success: false,
      error: `${method} ${path} failed with HTTP ${status}${response.statusText ? ` ${response.statusText}` : ''}.`,
      code: `HTTP_${status}`,
    }, status);
  }

  const isObject = json !== null && typeof json === 'object' && !Array.isArray(json);

  if (!response.ok) {
    const base = isObject ? json : {};
    return withStatus({
      ...base,
      success: false,
      error: base.error || base.message || `${method} ${path} failed with HTTP ${status}.`,
    }, status);
  }

  if (isObject && typeof json.success === 'boolean') {
    return withStatus({ ...json }, status);
  }

  // Routes outside /api/automation (e.g. /api/admin) return bare JSON.
  return withStatus({ success: true, data: json }, status);
}

function withStatus<T>(res: ApiResponse<T>, status: number): ApiResponse<T> {
  Object.defineProperty(res, 'httpStatus', { value: status, enumerable: false });
  return res;
}
