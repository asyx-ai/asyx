import { createRemoteJWKSet, jwtVerify } from 'jose';
import logger from './logger.js';
import { serverNow, clockErrorFor } from './server-clock.js';
const JWKS_URL = 'https://auth.asyx.ai/.well-known/jwks.json';
let keySourceForTests = null;
const EXPECTED_ISSUER = 'https://auth.asyx.ai';
const EXPECTED_AUDIENCE = 'tunnel-relay';
let jwksCache = null;
let jwksInitialized = false;
let jwksInitPromise = null;
async function initializeJWKS() {
    if (jwksInitialized) {
        return;
    }
    if (jwksInitPromise) {
        return jwksInitPromise;
    }
    jwksInitPromise = (async () => {
        try {
            const finalJwksUrl = keySourceForTests || JWKS_URL;
            logger.debug('jwt.jwks.initializing', { jwksUrl: finalJwksUrl });
            jwksCache = createRemoteJWKSet(new URL(finalJwksUrl));
            jwksInitialized = true;
            logger.info('jwt.jwks.initialized', { jwksUrl: finalJwksUrl });
        }
        catch (error) {
            jwksInitPromise = null;
            logger.error('jwt.jwks.init_failed', { error: error.message });
            throw error;
        }
    })();
    return jwksInitPromise;
}
export async function verifyAssignmentJWT(token, expectedClaims = ({})) {
    if (!jwksInitialized) {
        await initializeJWKS();
    }
    if (!jwksCache) {
        const error = (new Error('JWKS not available - cannot verify assignment JWT'));
        error.code = 'JWKS_UNAVAILABLE';
        logger.error('jwt.verification.jwks_unavailable', {
            tokenLength: token?.length || 0,
            expectedRelayId: expectedClaims.relayId
        });
        throw error;
    }
    try {
        const { payload, protectedHeader } = await jwtVerify(token, jwksCache, {
            issuer: EXPECTED_ISSUER,
            audience: EXPECTED_AUDIENCE,
            currentDate: new Date(serverNow()),
        });
        logger.debug('jwt.verification.signature_verified', {
            kid: protectedHeader.kid,
            alg: protectedHeader.alg,
            relayId: payload.relayId,
            protocol: payload.protocol,
            tunnelMode: payload.tunnelMode
        });
        if (expectedClaims.relayId && payload.relayId !== expectedClaims.relayId) {
            const error = (new Error(`JWT relayId mismatch: ${payload.relayId} !== ${expectedClaims.relayId}`));
            error.code = 'JWT_RELAYID_MISMATCH';
            logger.error('jwt.verification.relayid_mismatch', {
                expected: expectedClaims.relayId,
                actual: payload.relayId,
                leaseId: payload.leaseId
            });
            throw error;
        }
        if (expectedClaims.protocol && payload.protocol !== expectedClaims.protocol) {
            const error = (new Error(`JWT protocol mismatch: ${payload.protocol} !== ${expectedClaims.protocol}`));
            error.code = 'JWT_PROTOCOL_MISMATCH';
            logger.error('jwt.verification.protocol_mismatch', {
                expected: expectedClaims.protocol,
                actual: payload.protocol
            });
            throw error;
        }
        if (expectedClaims.tunnelMode && payload.tunnelMode !== expectedClaims.tunnelMode) {
            const error = (new Error(`JWT tunnelMode mismatch: ${payload.tunnelMode} !== ${expectedClaims.tunnelMode}`));
            error.code = 'JWT_TUNNELMODE_MISMATCH';
            logger.error('jwt.verification.tunnelmode_mismatch', {
                expected: expectedClaims.tunnelMode,
                actual: payload.tunnelMode
            });
            throw error;
        }
        if (expectedClaims.leaseId && payload.leaseId && payload.leaseId !== expectedClaims.leaseId) {
            const error = (new Error(`JWT leaseId mismatch: ${payload.leaseId} !== ${expectedClaims.leaseId}`));
            error.code = 'JWT_LEASEID_MISMATCH';
            logger.error('jwt.verification.leaseid_mismatch', {
                expected: expectedClaims.leaseId,
                actual: payload.leaseId
            });
            throw error;
        }
        if (!payload.relayId) {
            const error = (new Error('Missing relayId in JWT payload'));
            error.code = 'JWT_MISSING_RELAYID';
            throw error;
        }
        if (!payload.protocol) {
            const error = (new Error('Missing protocol in JWT payload'));
            error.code = 'JWT_MISSING_PROTOCOL';
            throw error;
        }
        if (!payload.tunnelMode) {
            const error = (new Error('Missing tunnelMode in JWT payload'));
            error.code = 'JWT_MISSING_TUNNELMODE';
            throw error;
        }
        logger.debug('jwt.verification.success', {
            relayId: payload.relayId,
            protocol: payload.protocol,
            tunnelMode: payload.tunnelMode,
            leaseId: payload.leaseId
        });
        return payload;
    }
    catch (error) {
        if (error.code === 'ERR_JWKS_TIMEOUT' || error.code === 'ERR_JWKS_MULTIPLE_MATCHING_KEYS') {
            const jwksError = (new Error(`JWKS error: ${error.message}`));
            jwksError.code = 'JWKS_ERROR';
            logger.error('jwt.verification.jwks_error', {
                error: error.message,
                code: error.code
            });
            throw jwksError;
        }
        if (error.code === 'ERR_JWT_EXPIRED') {
            const expiredError = (new Error('JWT expired'));
            expiredError.code = 'JWT_EXPIRED';
            logger.error('jwt.verification.expired', {
                exp: error.claims?.exp,
                now: Math.floor(serverNow() / 1000)
            });
            throw expiredError;
        }
        if (error.code === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
            const claimError = (new Error(`JWT claim validation failed: ${error.message}`));
            claimError.code = 'JWT_CLAIM_INVALID';
            logger.error('jwt.verification.claim_failed', {
                error: error.message,
                claim: error.claim
            });
            throw claimError;
        }
        if (error.code === 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED') {
            const sigError = (new Error('JWT signature verification failed'));
            sigError.code = 'JWT_SIGNATURE_INVALID';
            logger.error('jwt.verification.signature_failed', {
                error: error.message
            });
            throw sigError;
        }
        if (error.code && error.code.startsWith('JWT_') || error.code === 'JWKS_UNAVAILABLE' || error.code === 'JWKS_ERROR') {
            throw error;
        }
        const unknownError = (new Error(`JWT verification failed: ${error.message}`));
        unknownError.code = 'JWT_VERIFICATION_FAILED';
        unknownError.originalError = error;
        logger[clockErrorFor(error) ? 'debug' : 'error']('jwt.verification.unknown_error', {
            error: error.message,
            code: error.code
        });
        throw unknownError;
    }
}
export function isJWKSAvailable() {
    return jwksInitialized && jwksCache !== null;
}
export function resetJWKS() {
    jwksCache = null;
    jwksInitialized = false;
    jwksInitPromise = null;
}
export function setKeySourceForTests(url) {
    keySourceForTests = url || null;
    resetJWKS();
}
