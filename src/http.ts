import { errorOf, ConnectionError, TrustComponentError } from './errors.js';
import type { InitOverrideFunction } from './api/runtime.js';

export interface HttpOptions {
    apiKey: string;
    timeoutMs: number;
    maxRetries: number;
    deprecationWarnings: boolean;
    sdkHeader: string;
    userAgent: string;
    fetch: typeof fetch;
    logger: Pick<Console, 'warn'>;
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const MAX_RETRY_AFTER_SECONDS = 60;
const warnedOperations = new Set<string>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The single HTTP path of the SDK: adds key and metadata, retries what the API reserves for retries
 * (429 with Retry-After, 502/503/504, no response at all), warns once per deprecated operation and turns every
 * other non-2xx answer into a typed TrustComponentError before the generated code sees it. Every write carries an
 * Idempotency-Key (the caller's or a new one) that stays the same across the retries, so a retry never acts twice.
 */
export function createFetch(options: HttpOptions): typeof fetch {
    return async (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set('Authorization', `Bearer ${options.apiKey}`);
        headers.set('TrustComponent-Sdk', options.sdkHeader);
        headers.set('User-Agent', options.userAgent);
        if (WRITE_METHODS.has((init?.method ?? 'GET').toUpperCase()) && !headers.has('Idempotency-Key')) headers.set('Idempotency-Key', newIdempotencyKey());

        const callerSignal = init?.signal ?? undefined;
        for (let attempt = 0; ; attempt++) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), options.timeoutMs);
            const abortByCaller = () => controller.abort(callerSignal?.reason);
            callerSignal?.addEventListener('abort', abortByCaller);
            if (callerSignal?.aborted) abortByCaller();
            let response: Response;
            let body = '';
            try {
                response = await options.fetch(input, { ...init, headers, signal: controller.signal });
                // read inside the timeout, so a slow or broken answer is a timeout or a lost connection like one before it
                if (response.ok) body = await response.text();
            } catch (cause) {
                if (callerSignal?.aborted) throw new ConnectionError('TrustComponent API call aborted by its signal', 0, undefined, undefined, cause);
                if (attempt < options.maxRetries) {
                    await sleep(backoffMs(attempt));
                    continue;
                }
                throw new ConnectionError(`TrustComponent API not reachable: ${connectionReason(cause)}`, 0, undefined, undefined, cause);
            } finally {
                clearTimeout(timer);
                callerSignal?.removeEventListener('abort', abortByCaller);
            }

            warnIfDeprecated(response, String(input), init?.method ?? 'GET', options);
            if (response.ok) return new Response(body === '' ? null : body, { status: response.status, statusText: response.statusText, headers: response.headers });

            const retryAfter = retryAfterSeconds(response);
            const retryable = RETRYABLE_STATUS.has(response.status) || (response.status === 429 && retryAfter !== undefined);
            if (retryable && attempt < options.maxRetries && (retryAfter ?? 0) <= MAX_RETRY_AFTER_SECONDS) {
                await sleep(retryAfter !== undefined ? retryAfter * 1000 : backoffMs(attempt));
                continue;
            }
            throw errorOf(response.status, await problemOf(response), retryAfter);
        }
    };
}

/**
 * Sends one call with your own Idempotency-Key, e.g. your order number, instead of a new one:
 * `createValidation(params, withIdempotencyKey('order-4711'))`. It keeps the other headers of the call.
 */
export function withIdempotencyKey(key: string): InitOverrideFunction {
    return async ({ init }) => ({ headers: { ...(init.headers as Record<string, string>), 'Idempotency-Key': key } });
}

function newIdempotencyKey(): string {
    if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
    const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${'89ab'[Math.floor(Math.random() * 4)]}${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function backoffMs(attempt: number): number {
    return Math.min(500 * 2 ** attempt, 8000) + Math.floor(Math.random() * 250);
}

function retryAfterSeconds(response: Response): number | undefined {
    const value = response.headers.get('Retry-After');
    if (value == null) return undefined;
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return Math.max(0, seconds);
    const date = Date.parse(value);
    return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

async function problemOf(response: Response): Promise<{ code?: string; detail?: string } | undefined> {
    try {
        const text = await response.text();
        return text ? JSON.parse(text) : undefined;
    } catch {
        return undefined;
    }
}

function warnIfDeprecated(response: Response, url: string, method: string, options: HttpOptions) {
    if (!options.deprecationWarnings || !response.headers.has('Deprecation')) return;
    const operation = `${method.toUpperCase()} ${new URL(url).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '{id}')}`;
    if (warnedOperations.has(operation)) return;
    warnedOperations.add(operation);
    const sunset = response.headers.get('Sunset');
    options.logger.warn(`TrustComponent: ${operation} is deprecated${sunset ? ` and will be switched off on ${sunset}` : ''}. Update the TrustComponent SDK.`);
}

export { TrustComponentError };

function connectionReason(cause: unknown): string {
    const inner = (cause as { cause?: { message?: string; code?: string } })?.cause;
    return inner?.message || inner?.code || (cause as Error)?.message || String(cause);
}
