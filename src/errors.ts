/** Every error the SDK raises. `status` is the HTTP status (0 when no response arrived), `code` the stable reason of the API. */
export class TrustComponentError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly code: string | undefined,
        readonly detail: string | undefined,
    ) {
        super(message);
        this.name = new.target.name;
    }
}

export class InvalidRequestError extends TrustComponentError {}
export class AuthenticationError extends TrustComponentError {}
export class PermissionError extends TrustComponentError {}
/** 402: the plan does not cover it; the customer lifts it with a plan, an add-on or a payment. */
export class PaymentRequiredError extends TrustComponentError {}
/** 423: TrustComponent locked the project; only support lifts it. */
export class LockedError extends TrustComponentError {}
export class NotFoundError extends TrustComponentError {}
export class ConflictError extends TrustComponentError {}
export class GoneError extends TrustComponentError {}
export class RateLimitError extends TrustComponentError {
    constructor(message: string, status: number, code: string | undefined, detail: string | undefined, readonly retryAfterSeconds: number | undefined) {
        super(message, status, code, detail);
    }
}
/** The operation was switched off after its sunset. A newer SDK calls its successor. */
export class OperationRetiredError extends TrustComponentError {}
export class ServerError extends TrustComponentError {}
/** No response arrived: timeout, DNS, connection refused. */
export class ConnectionError extends TrustComponentError {}

const PROXY_AUTHENTICATION_REQUIRED = 'The proxy answered 407 Proxy Authentication Required: check the proxy credentials';

export function errorOf(status: number, body: { code?: string; detail?: string; title?: string } | undefined, retryAfterSeconds: number | undefined): TrustComponentError {
    const code = body?.code;
    const detail = body?.detail;
    const message = status === 407 ? PROXY_AUTHENTICATION_REQUIRED : `TrustComponent API answered ${status}${code ? ` (${code})` : ''}${detail ? `: ${detail}` : ''}`;
    if (status === 410 && code === 'operation_retired') {
        return new OperationRetiredError(`${message}. Update the TrustComponent SDK.`, status, code, detail);
    }
    switch (status) {
        case 400:
        case 422:
            return new InvalidRequestError(message, status, code, detail);
        case 401:
            return new AuthenticationError(message, status, code, detail);
        case 402:
            return new PaymentRequiredError(message, status, code, detail);
        case 403:
            return new PermissionError(message, status, code, detail);
        case 404:
            return new NotFoundError(message, status, code, detail);
        case 409:
        case 412:
            return new ConflictError(message, status, code, detail);
        case 410:
            return new GoneError(message, status, code, detail);
        case 423:
            return new LockedError(message, status, code, detail);
        case 429:
            return new RateLimitError(message, status, code, detail, retryAfterSeconds);
        default:
            return status >= 500 ? new ServerError(message, status, code, detail) : new TrustComponentError(message, status, code, detail);
    }
}
