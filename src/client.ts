import os from 'node:os';
import { Configuration } from './api/runtime.js';
import { AnalyticsModule, MonitoringModule, PlatformModule, TaxValidationModule, SDK_VERSION, API_VERSION } from './api/modules.js';
import { CaptchaModule } from './captcha.js';
import { createFetch } from './http.js';
import { TrustComponentError } from './errors.js';

const DEFAULT_HOST = 'https://api.trustcomponent.com';
const INTEGRATION = /^[a-z0-9][a-z0-9._-]{0,49}\/\S{1,32}$/;

interface Settings {
    host: string;
    timeoutMs: number;
    maxRetries: number;
    deprecationWarnings: boolean;
    integration?: string;
    fetch: typeof fetch;
    logger: Pick<Console, 'warn'>;
}

/**
 * Entry point of the SDK. `new TrustComponent('ak_…')` is all most integrations need;
 * `TrustComponent.builder('ak_…')` changes host, timeouts, retries and the rest.
 */
export class TrustComponent {
    readonly captcha: CaptchaModule;
    readonly analytics: AnalyticsModule;
    readonly monitoring: MonitoringModule;
    readonly taxValidation: TaxValidationModule;
    readonly platform: PlatformModule;

    constructor(apiKey: string, settings?: Settings) {
        if (!apiKey?.trim()) throw new Error('apiKey must not be empty');
        const s = settings ?? TrustComponent.builder(apiKey).settings();
        if (s.integration !== undefined && !INTEGRATION.test(s.integration)) throw new Error('integration must look like name/version, e.g. my-plugin/1.2.0');
        const configuration = new Configuration({
            basePath: s.host.replace(/\/+$/, ''),
            fetchApi: createFetch({
                apiKey: apiKey.trim(),
                timeoutMs: s.timeoutMs,
                maxRetries: s.maxRetries,
                deprecationWarnings: s.deprecationWarnings,
                sdkHeader: sdkHeaderOf(s.integration),
                userAgent: `trustcomponent-typescript/${SDK_VERSION}`,
                fetch: s.fetch,
                logger: s.logger,
            }),
            // The generated runtime wraps whatever fetch throws into its own FetchError; ours pass through unchanged.
            middleware: [{ onError: async ({ error }) => { if (error instanceof TrustComponentError) throw error; return undefined; } }],
        });
        this.captcha = new CaptchaModule(configuration);
        this.analytics = new AnalyticsModule(configuration);
        this.monitoring = new MonitoringModule(configuration);
        this.taxValidation = new TaxValidationModule(configuration);
        this.platform = new PlatformModule(configuration);
    }

    static builder(apiKey: string): TrustComponentBuilder {
        return new TrustComponentBuilder(apiKey);
    }

    static readonly version = SDK_VERSION;
}

export class TrustComponentBuilder {
    private readonly s: Settings = {
        host: DEFAULT_HOST,
        timeoutMs: 30_000,
        maxRetries: 2,
        deprecationWarnings: true,
        fetch: globalThis.fetch,
        logger: console,
    };

    constructor(private readonly apiKey: string) {}

    /** Another API host, e.g. a local stack for tests. */
    host(host: string): this { this.s.host = host; return this; }
    /** Time for one attempt, from sending until the whole answer arrived. */
    timeoutMs(timeoutMs: number): this { this.s.timeoutMs = timeoutMs; return this; }
    /** Retries after 429 with Retry-After, 502/503/504 and lost connections. 0 switches retries off. */
    maxRetries(maxRetries: number): this { this.s.maxRetries = Math.max(0, maxRetries); return this; }
    /** Logs a warning once per deprecated operation; off for quiet logs. */
    deprecationWarnings(enabled: boolean): this { this.s.deprecationWarnings = enabled; return this; }
    /** Name and version of the plugin or application built on the SDK, e.g. `wordpress-plugin/1.2.0`. */
    integration(integration: string): this { this.s.integration = integration; return this; }
    /** Own fetch implementation, e.g. one going through a proxy (`undici` ProxyAgent). */
    fetch(fetchImplementation: typeof fetch): this { this.s.fetch = fetchImplementation; return this; }
    logger(logger: Pick<Console, 'warn'>): this { this.s.logger = logger; return this; }

    settings(): Settings { return { ...this.s }; }

    build(): TrustComponent { return new TrustComponent(this.apiKey, this.settings()); }
}

function sdkHeaderOf(integration: string | undefined): string {
    const metadata = {
        sdk: 'typescript',
        version: SDK_VERSION,
        api: API_VERSION,
        runtime: `node/${process.versions.node}`,
        os: os.platform(),
        ...(integration ? { integration } : {}),
    };
    return Buffer.from(JSON.stringify(metadata), 'utf8').toString('base64');
}
