import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { TrustComponent, withIdempotencyKey, OperationRetiredError, RateLimitError, NotFoundError, VerificationTokenInvalidError, ConflictError, LockedError, ConnectionError } from '../src/index.js';

type Answer = { status: number; headers?: Record<string, string>; body?: unknown };

async function withServer(answers: Answer[], run: (host: string, requests: http.IncomingMessage[]) => Promise<void>) {
    const requests: http.IncomingMessage[] = [];
    const server = http.createServer((req, res) => {
        requests.push(req);
        const answer = answers[Math.min(requests.length - 1, answers.length - 1)];
        res.writeHead(answer.status, { 'Content-Type': 'application/json', ...answer.headers });
        res.end(answer.body === undefined ? '' : JSON.stringify(answer.body));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests);
    } finally {
        server.close();
    }
}

const RESULT = {
    captchaId: 'cc2e2d5e-d1ef-4a7f-a7bd-dec5b37df47a', verificationId: 'cc2e2d5e-d1ef-4a7f-a7bd-dec5b37df47a', isVerificationPassed: true, score: 0.3,
    decisionType: 'STANDARD', decisionAction: 'ALLOW', isGatewayFailoverActive: false, isRiskScoringEnabled: true, isMinimalDataModeEnabled: false,
    origin: 'https://example.com', ipAddress: '1.2.3.4', countryCode: 'DE', deviceFamily: 'Desktop', operatingSystem: 'Linux', browser: 'Firefox',
    verificationStartedAt: '2020-01-01T13:30:05.941Z', verificationFinishedAt: '2020-01-01T13:30:05.941Z', resultExpiresAt: '2020-01-01T13:30:05.941Z',
    resultFirstFetchedAt: '2020-01-01T13:30:05.941Z', resultLastFetchedAt: '2020-01-01T13:30:05.941Z',
};
const token = (body: object) => Buffer.from(JSON.stringify(body)).toString('base64');
const client = (host: string, warnings: string[] = []) =>
    TrustComponent.builder('ak_test').host(host).integration('test-suite/1.0').logger({ warn: (m: string) => warnings.push(m) }).build();

test('sends key, readable user agent and sdk metadata, and decodes the widget token', async () => {
    await withServer([{ status: 200, body: RESULT }], async (host, requests) => {
        const result = await client(host).captcha.getVerificationResult(token({ verificationId: RESULT.verificationId, clientFailover: true }));
        assert.equal(result.isVerificationPassed, true);
        assert.equal(requests[0].url, `/captcha/v3/verifications/${RESULT.verificationId}/results?clientFailover=true`);
        assert.equal(requests[0].headers.authorization, 'Bearer ak_test');
        assert.match(String(requests[0].headers['user-agent']), /^trustcomponent-typescript\//);
        const metadata = JSON.parse(Buffer.from(String(requests[0].headers['trustcomponent-sdk']), 'base64').toString());
        assert.equal(metadata.sdk, 'typescript');
        assert.equal(metadata.integration, 'test-suite/1.0');
    });
});

test('an invalid widget token fails before any request', async () => {
    await withServer([{ status: 200, body: RESULT }], async (host, requests) => {
        await assert.rejects(client(host).captcha.getVerificationResult('not-a-token'), VerificationTokenInvalidError);
        assert.equal(requests.length, 0);
    });
});

test('retries 503 and 429 with Retry-After, then succeeds', async () => {
    await withServer([{ status: 503 }, { status: 429, headers: { 'Retry-After': '0' } }, { status: 200, body: RESULT }], async (host, requests) => {
        await client(host).captcha.verifications.getResult({ verificationId: RESULT.verificationId });
        assert.equal(requests.length, 3);
    });
});

test('every write carries one idempotency key, the same on every retry; reads carry none; a key of the caller wins', async () => {
    const created = { validationRequestId: RESULT.verificationId, taxIdentifierId: RESULT.verificationId, status: 'PENDING', input: { countryCode: 'DE', rawValue: 'DE123456789' } };
    const params = { projectId: RESULT.verificationId, taxValidationValidationCreateParams: { countryCode: 'DE', rawValue: 'DE123456789' } };
    await withServer([{ status: 503 }, { status: 502 }, { status: 201, body: created }], async (host, requests) => {
        await client(host).taxValidation.validations.createValidation(params);
        const keys = requests.map((r) => r.headers['idempotency-key']);
        assert.equal(requests.length, 3);
        assert.match(String(keys[0]), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        assert.deepEqual(keys, [keys[0], keys[0], keys[0]]);
    });
    await withServer([{ status: 201, body: created }], async (host, requests) => {
        await client(host).taxValidation.validations.createValidation(params);
        await client(host).taxValidation.validations.createValidation(params);
        await client(host).taxValidation.validations.createValidation(params, withIdempotencyKey('order-4711'));
        assert.notEqual(requests[0].headers['idempotency-key'], requests[1].headers['idempotency-key']);
        assert.equal(requests[2].headers['idempotency-key'], 'order-4711');
        assert.equal(requests[2].headers['content-type'], 'application/json');
    });
    await withServer([{ status: 200, body: RESULT }], async (host, requests) => {
        await client(host).captcha.verifications.getResult({ verificationId: RESULT.verificationId });
        assert.equal(requests[0].headers['idempotency-key'], undefined);
    });
});

test('429 without Retry-After is final (the captcha retrieval limit) and not retried', async () => {
    await withServer([{ status: 429 }], async (host, requests) => {
        await assert.rejects(client(host).captcha.verifications.getResult({ verificationId: RESULT.verificationId }), RateLimitError);
        assert.equal(requests.length, 1);
    });
});

test('problem details become typed errors with the code of the API', async () => {
    await withServer([{ status: 404, body: { status: 404, code: 'validation_result_not_found', detail: 'ValidationResult not found' } }], async (host) => {
        await assert.rejects(client(host).taxValidation.validationResults.getValidationResult({ validationResultId: RESULT.verificationId }), (e: NotFoundError) => {
            assert.ok(e instanceof NotFoundError);
            assert.equal(e.code, 'validation_result_not_found');
            return true;
        });
    });
});

test('a project locked by TrustComponent (423) is its own error, apart from a plan limit and a conflict', async () => {
    await withServer([{ status: 423, body: { status: 423, code: 'project_locked', detail: 'locked' } }], async (host) => {
        await assert.rejects(client(host).taxValidation.validationResults.getValidationResult({ validationResultId: RESULT.verificationId }), (e: LockedError) => {
            assert.ok(e instanceof LockedError && !(e instanceof ConflictError));
            assert.equal(e.code, 'project_locked');
            return true;
        });
    });
});

test('client failover rejected by the gateway (412) is a conflict, not a crash', async () => {
    await withServer([{ status: 412, body: { reason: 'CLIENT_FAILOVER_REJECTED' } }], async (host) => {
        await assert.rejects(client(host).captcha.getVerificationResult(token({ verificationId: RESULT.verificationId, clientFailover: true })), ConflictError);
    });
});

test('a deprecated operation warns once per process, a retired one asks for an update', async () => {
    const warnings: string[] = [];
    await withServer([{ status: 200, headers: { Deprecation: '@1799971200', Sunset: 'Thu, 15 Jul 2027 00:00:00 GMT' }, body: RESULT }], async (host) => {
        const tc = client(host, warnings);
        await tc.captcha.verifications.getResult({ verificationId: RESULT.verificationId });
        await tc.captcha.verifications.getResult({ verificationId: RESULT.verificationId });
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /deprecated.*15 Jul 2027/);
    });
    await withServer([{ status: 410, body: { status: 410, code: 'operation_retired', detail: 'retired' } }], async (host) => {
        await assert.rejects(client(host).platform.projects.getProjects(), OperationRetiredError);
    });
});

test('an integration that is not name/version fails when the client is built', () => {
    assert.throws(() => TrustComponent.builder('ak_test').integration('My Plugin').build(), /integration must look like name\/version/);
    assert.doesNotThrow(() => TrustComponent.builder('ak_test').integration('trustcomponent-wordpress-plugin/1.2.3').build());
});

test('a TLS failure is retried and then a ConnectionError with the original as cause', async () => {
    let connections = 0;
    const plain = net.createServer((socket) => {
        connections++;
        socket.once('data', () => socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n'));
    });
    await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve));
    try {
        const tc = TrustComponent.builder('ak_test').host(`https://127.0.0.1:${(plain.address() as AddressInfo).port}`).maxRetries(1).build();
        const error = await tc.captcha.verifications.getResult({ verificationId: RESULT.verificationId }).catch((e) => e);
        assert.ok(error instanceof ConnectionError, String(error));
        assert.ok(error.cause);
        assert.equal(connections, 2);
    } finally {
        plain.close();
    }
});

test('an unreachable host is a ConnectionError', async () => {
    const closed = net.createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    const tc = TrustComponent.builder('ak_test').host(`http://127.0.0.1:${port}`).maxRetries(0).build();
    const error = await tc.captcha.verifications.getResult({ verificationId: RESULT.verificationId }).catch((e) => e);
    assert.ok(error instanceof ConnectionError, String(error));
    assert.ok(error.cause);
});

test('an answer that cannot be read is a ConnectionError and not retried', async () => {
    const requests: http.IncomingMessage[] = [];
    const server = http.createServer((req, res) => {
        requests.push(req);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('<html>proxy login</html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const error = await client(`http://127.0.0.1:${(server.address() as AddressInfo).port}`).captcha.verifications.getResult({ verificationId: RESULT.verificationId }).catch((e) => e);
        assert.ok(error instanceof ConnectionError, String(error));
        assert.ok(error.cause instanceof SyntaxError);
        assert.equal(requests.length, 1);
    } finally {
        server.close();
    }
});

test('the timeout covers an answer whose body never ends, and an abort through the own signal is not retried', async () => {
    const requests: http.IncomingMessage[] = [];
    const server = http.createServer((req, res) => {
        requests.push(req);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const slow = TrustComponent.builder('ak_test').host(host).timeoutMs(200).maxRetries(1).build();
        const timedOut = await slow.captcha.verifications.getResult({ verificationId: RESULT.verificationId }).catch((e) => e);
        assert.ok(timedOut instanceof ConnectionError, String(timedOut));
        assert.equal(requests.length, 2);

        const controller = new AbortController();
        setTimeout(() => controller.abort(), 100);
        const aborted = await client(host).captcha.verifications.getResult({ verificationId: RESULT.verificationId }, { signal: controller.signal }).catch((e) => e);
        assert.ok(aborted instanceof ConnectionError, String(aborted));
        assert.match(aborted.message, /aborted/);
        assert.equal(requests.length, 3);
    } finally {
        server.closeAllConnections();
        server.close();
    }
});
