import { CaptchaModuleBase } from './generated/modules.js';
import type { CaptchaVerificationResult } from './generated/models/index.js';
import { TrustComponentError } from './errors.js';

/** The token the TrustCaptcha widget writes into the form: base64 of `{"verificationId": "…", "clientFailover": false, …}`. */
export class VerificationTokenInvalidError extends TrustComponentError {}

export class CaptchaModule extends CaptchaModuleBase {
    /**
     * Returns the result of the verification behind a widget token, the one call a form handler needs.
     * When the widget could not reach TrustCaptcha (`clientFailover` in the token), the public gateway decides
     * whether the visitor may pass.
     */
    async getVerificationResult(verificationToken: string): Promise<CaptchaVerificationResult> {
        const token = parseVerificationToken(verificationToken);
        return this.verifications.getResult({ verificationId: token.verificationId, clientFailover: token.clientFailover || undefined });
    }
}

export function parseVerificationToken(verificationToken: string): { verificationId: string; clientFailover: boolean } {
    try {
        const token = JSON.parse(Buffer.from(verificationToken.trim(), 'base64').toString('utf8'));
        if (typeof token?.verificationId === 'string' && token.verificationId.length > 0) {
            return { verificationId: token.verificationId, clientFailover: token.clientFailover === true };
        }
    } catch {
        // falls through to the error below
    }
    throw new VerificationTokenInvalidError('The verification token is not a TrustCaptcha token', 0, 'verification_token_invalid', undefined);
}
