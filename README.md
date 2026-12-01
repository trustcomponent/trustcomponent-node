# TrustComponent SDK for Node.js / TypeScript

The official SDK for the TrustComponent API: TrustCaptcha, TrustAnalytics, TrustMonitoring, Trust VAT Checker and the
platform API, in one package. Developed and hosted in the EU.

Requires Node.js 18 or newer (ESM, types included).

## Install

```sh
npm install @trustcomponent/sdk
```

## Check a TrustCaptcha result

The widget writes a verification token into your form. One call turns it into the result:

```ts
import { TrustComponent } from '@trustcomponent/sdk';

const tc = new TrustComponent('ak_…');
const result = await tc.captcha.getVerificationResult(request.body['tc-verification-token']);
if (result.isVerificationPassed) { /* … */ }
```

Create the API key (`ak_…`) in the dashboard under the project's API keys, or under the agency's API keys to reach its client projects. The key decides which projects and modules the client can use.

## Every module

The client is `module → resource → operation`, with the same names in every language:

```ts
const { content: [project] } = await tc.platform.projects.getProjects();
await tc.analytics.websites.getWebsites({ projectId: project.id });
await tc.taxValidation.validations.createValidation({ projectId: project.id, taxValidationValidationCreateParams: { countryCode: 'DE', rawValue: 'DE811569869' } });
await tc.monitoring.monitors.pingHeartbeat({ monitorId });
await tc.platform.events.getEventsOfProject({ projectId: project.id });
```

The full reference of every operation is at https://docs.trustcomponent.com/api/overview/. Guides per module:
[TrustCaptcha](https://docs.trustcomponent.com/captcha/server/overview/), [TrustAnalytics](https://docs.trustcomponent.com/api/analytics/),
[TrustMonitoring](https://docs.trustcomponent.com/api/monitoring/), [Trust VAT Checker](https://docs.trustcomponent.com/api/tax-validation/) (`taxValidation` in the client),
[platform](https://docs.trustcomponent.com/api/platform/). Changes of every release: https://docs.trustcomponent.com/api/release-notes/.

## Configuration

```ts
const tc = TrustComponent.builder('ak_…').timeoutMs(5000).maxRetries(1).integration('my-plugin/1.0').build();
```

Options: `host`, `timeoutMs`, `maxRetries`, `deprecationWarnings`, `integration`, `logger`, `fetch` (an own `fetch`, e.g. with a proxy agent).

The SDK retries only what the API reserves for retries: `429` with `Retry-After`, `502`, `503`, `504` and a lost
connection (2 retries by default). When the API marks an operation as deprecated, it logs one warning per operation.

Every write (`POST`, `PUT`, `PATCH`, `DELETE`) carries an `Idempotency-Key`, a new one per call and the same one on each of
its retries. The VAT Checker answers a retried write with the stored first answer (`Idempotent-Replayed: true`), so a retry
after a lost answer never creates or deletes twice; a server event batch is deduplicated by the id of each event, and a
repeated heartbeat ping does no harm. Pass your own key to make a call idempotent beyond one process, e.g. with your order number:
`createValidation({ projectId, taxValidationValidationCreateParams }, withIdempotencyKey('order-4711'))`.
Every request names the SDK in `User-Agent` and `TrustComponent-Sdk`, together with the integration you set.

## Errors

Every error is a `TrustComponentError` carrying the HTTP status and the stable `code` of the API:
`InvalidRequestError`, `AuthenticationError`, `PermissionError`, `PaymentRequiredError`, `LockedError`, `NotFoundError`, `ConflictError`, `GoneError`, `RateLimitError`, `ServerError`, `ConnectionError`, `OperationRetiredError`, `VerificationTokenInvalidError`.
`ConnectionError` means no usable answer arrived (timeout, DNS, connection refused, TLS failure, or an answer that is not one of the API, e.g. the page of a proxy); the original error is its `cause`.

```ts
import { ConnectionError, ServerError, TrustComponentError } from '@trustcomponent/sdk';

try {
    const result = await tc.captcha.getVerificationResult(token);
    // evaluate the result
} catch (e) {
    if (e instanceof ConnectionError || e instanceof ServerError) {
        // TrustCaptcha unreachable: apply your failover decision
    } else if (e instanceof TrustComponentError) {
        // not verified: reject (e.status and e.code tell why)
    } else {
        throw e;
    }
}
```

`OperationRetired` means the operation was switched off after its sunset: update the SDK.

## Support

The GitHub repository of this SDK is a read-only mirror of the released source, so pull requests and
issues are not processed there. For questions and bug reports, write to mail@trustcomponent.com or contact support
through https://www.trustcomponent.com.

## License

MIT
