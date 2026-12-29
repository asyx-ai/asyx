export const SIGNING_KEYS = Object.freeze({
    release: Object.freeze({ pem: '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE+fwbgRuOMVyVhFesc881vIFrv1iv\npNdzMMB2SY3GYo6lFXyBH7hg/tAedtjZ0Iyaitq471ZHtlI1mlmuhCgxXA==\n-----END PUBLIC KEY-----\n', may: Object.freeze({ asyx: Object.freeze(['release', 'channel']), onty: Object.freeze(['release', 'channel']) }) }),
    spare: Object.freeze({ pem: '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEvuR+Y+91W0KI/T6Ohh94pbqY1iMZ\nq3SJ4UYA19h4u+Me//yz4qlfKSYqvgt5hVdtUV7KT/zCL1BXRG/tqxoQoQ==\n-----END PUBLIC KEY-----\n', may: Object.freeze({ asyx: Object.freeze(['replacement']), onty: Object.freeze(['replacement']) }) }),
});
export const ONTY_SIGNING_KEYS = Object.freeze(Object.fromEntries(Object.entries(SIGNING_KEYS).map(([name, k]) => [name, k.pem])));
