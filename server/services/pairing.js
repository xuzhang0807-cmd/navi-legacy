import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { HttpError } from '../http/errors.js';
import { equalSecret } from './crypto.js';

export const PAIRING_SCHEMA_VERSION = 'xublog-pairing/v1';
export const PAIRING_BODY_MAX_BYTES = 8 * 1024;

const REDEEM_PATH = '/api/apps/pair/redeem';
const REDEEM_TIMEOUT_MS = 5000;
const REDEEM_MAX_BYTES = 64 * 1024;
const POST_RATE_WINDOW_MS = 15 * 60 * 1000;
const POST_MAX_ATTEMPTS = 10;
const DELETE_RATE_WINDOW_MS = 15 * 60 * 1000;
const DELETE_MAX_FAILURES = 5;
const RATE_CLEANUP_INTERVAL_MS = 60 * 1000;
const MAX_RATE_ENTRIES = 10_000;

const codePattern = /^[A-Za-z0-9._~+/-]{16,256}={0,2}$/;
const pairingIdPattern = /^[A-Za-z0-9._:-]{1,128}$/;
const clientIdPattern = /^[!-~]{1,256}$/;
const secretPattern = /^[!-~]{32,4096}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateResource(value, expectedIssuer) {
  if (typeof value !== 'string' || !value || value.length > 512 || /[\s\u0000-\u001f\u007f]/.test(value)) {
    return null;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.origin !== expectedIssuer || url.username || url.password || url.hash || !url.pathname.startsWith('/')) {
    return null;
  }
  if (url.href !== value && !(url.pathname === '/' && !url.search && url.origin === value)) return null;
  return value;
}

function fieldAad(appId, pairingId, issuer, resource, clientId, field) {
  return Buffer.from(JSON.stringify([PAIRING_SCHEMA_VERSION, appId, pairingId, issuer, resource, clientId, field]));
}

function encryptField(key, plaintext, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.');
}

function decryptField(key, value, aad) {
  if (typeof value !== 'string') throw new Error('Invalid ciphertext');
  const parts = value.split('.');
  if (parts.length !== 3) throw new Error('Invalid ciphertext');
  const [iv, tag, encrypted] = parts.map(part => Buffer.from(part, 'base64url'));
  if (iv.length !== 12 || tag.length !== 16 || encrypted.length === 0) throw new Error('Invalid ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

function createRateTracker(windowMs, maxCount, now) {
  const buckets = new Map();
  let nextCleanup = 0;

  function prune(time) {
    if (time < nextCleanup && buckets.size < MAX_RATE_ENTRIES) return;
    for (const [key, entry] of buckets) {
      if (entry.until <= time) buckets.delete(key);
    }
    if (buckets.size >= MAX_RATE_ENTRIES) {
      const excess = buckets.size - MAX_RATE_ENTRIES + 1;
      let removed = 0;
      for (const key of buckets.keys()) {
        buckets.delete(key);
        if (++removed >= excess) break;
      }
    }
    nextCleanup = time + RATE_CLEANUP_INTERVAL_MS;
  }

  function current(ip, time) {
    const existing = buckets.get(ip);
    return existing && existing.until > time ? existing : null;
  }

  function rejectIfLimited(ip) {
    const time = now();
    prune(time);
    const existing = current(ip, time);
    if (existing && existing.count >= maxCount) {
      const retryAfter = String(Math.max(1, Math.ceil((existing.until - time) / 1000)));
      throw new HttpError(429, 'PAIRING_RATE_LIMITED', '配对请求过于频繁，请稍后再试', { 'Retry-After': retryAfter });
    }
    return { time, existing };
  }

  return {
    consume(ip) {
      const { time, existing } = rejectIfLimited(ip);
      if (existing) {
        existing.count++;
      } else {
        buckets.set(ip, { count: 1, until: time + windowMs });
      }
    },
    check(ip) {
      rejectIfLimited(ip);
    },
    recordFailure(ip) {
      const time = now();
      prune(time);
      const existing = current(ip, time);
      if (existing) {
        existing.count++;
      } else {
        buckets.set(ip, { count: 1, until: time + windowMs });
      }
    },
    reset(ip) {
      buckets.delete(ip);
    },
  };
}

async function readBoundedJson(response, maxBytes, signal) {
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') {
    await response.body?.cancel().catch(() => {});
    throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '博客返回的配对响应格式无效');
  }
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '博客返回的配对响应过大');
  }
  if (!response.body) {
    throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '博客返回的配对响应为空');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '博客返回的配对响应过大');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
  } catch {
    throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '博客返回的配对响应不是有效 JSON');
  }
}

export function createPairingService(config, store, {
  appId = 'navi',
  now = Date.now,
  request = fetch,
  recheckInterval = 5 * 60 * 1000,
  redeemTimeoutMs = REDEEM_TIMEOUT_MS,
} = {}) {
  const hasEncryptionKey = config.authSecret.trim().length >= 32;
  const salt = JSON.stringify([appId, config.blogIssuer]);
  const keys = hasEncryptionKey ? {
    clientSecret: hkdfSync('sha256', config.authSecret, salt, 'navi:pairing-client-secret:v1', 32),
    integrationToken: hkdfSync('sha256', config.authSecret, salt, 'navi:pairing-integration-token:v1', 32),
  } : null;

  const postLimiter = createRateTracker(POST_RATE_WINDOW_MS, POST_MAX_ATTEMPTS, now);
  const deleteLimiter = createRateTracker(DELETE_RATE_WINDOW_MS, DELETE_MAX_FAILURES, now);
  let inFlight = false;
  let cachedSignature = null;
  let cachedDbPairing = null;

  function rowSignature(row) {
    return `${row.pairing_id}\0${row.issuer}\0${row.resource}\0${row.client_id}\0${row.client_secret_enc}\0${row.integration_token_enc}`;
  }

  function decodeRow(row) {
    if (!row || !keys) return null;
    if (row.issuer !== config.blogIssuer) return null;
    if (!pairingIdPattern.test(row.pairing_id || '') || !clientIdPattern.test(row.client_id || '')) return null;
    const resource = validateResource(row.resource, config.blogIssuer);
    if (!resource) return null;
    try {
      const clientSecret = decryptField(
        keys.clientSecret,
        row.client_secret_enc,
        fieldAad(appId, row.pairing_id, row.issuer, resource, row.client_id, 'clientSecret'),
      );
      const integrationToken = decryptField(
        keys.integrationToken,
        row.integration_token_enc,
        fieldAad(appId, row.pairing_id, row.issuer, resource, row.client_id, 'integrationToken'),
      );
      if (!secretPattern.test(clientSecret) || !secretPattern.test(integrationToken)) return null;
      if (clientSecret === integrationToken || clientSecret === config.authSecret || integrationToken === config.authSecret) {
        return null;
      }
      return {
        pairingId: row.pairing_id,
        oauth: {
          issuer: config.blogIssuer,
          internalOrigin: config.blogInternalOrigin,
          clientId: row.client_id,
          clientSecret,
          resource,
          redirectUri: `${config.publicOrigin}/api/v1/auth/blog/callback`,
        },
        integrationToken,
      };
    } catch {
      // Rotating AUTH_SECRET or tampering makes stored credentials unreadable; treat as unpaired.
      return null;
    }
  }

  function activeDbPairing() {
    const row = store.get();
    if (!row) {
      cachedSignature = null;
      cachedDbPairing = null;
      return null;
    }
    const signature = rowSignature(row);
    if (signature === cachedSignature) return cachedDbPairing;
    cachedSignature = signature;
    cachedDbPairing = decodeRow(row);
    return cachedDbPairing;
  }

  function activeCredentials() {
    const paired = activeDbPairing();
    if (paired) {
      return {
        state: 'paired',
        pairingId: paired.pairingId,
        oauth: paired.oauth,
        integrationToken: paired.integrationToken,
      };
    }
    if (config.oauth || config.blogNavigationToken) {
      return {
        state: 'env',
        pairingId: null,
        oauth: config.oauth,
        integrationToken: config.blogNavigationToken || '',
      };
    }
    return {
      state: 'unpaired',
      pairingId: null,
      oauth: null,
      integrationToken: '',
    };
  }

  function validateRedeemPayload(payload) {
    if (!isPlainObject(payload)) {
      throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '博客返回的配对凭据无效');
    }
    const { schemaVersion, pairingId, issuer, resource, clientId, clientSecret, integrationToken } = payload;
    const validResource = validateResource(resource, config.blogIssuer);
    const valid = schemaVersion === PAIRING_SCHEMA_VERSION
      && typeof pairingId === 'string' && pairingIdPattern.test(pairingId)
      && issuer === config.blogIssuer
      && validResource !== null
      && typeof clientId === 'string' && clientIdPattern.test(clientId)
      && typeof clientSecret === 'string' && secretPattern.test(clientSecret)
      && typeof integrationToken === 'string' && secretPattern.test(integrationToken)
      && clientSecret !== integrationToken
      && clientSecret !== clientId
      && clientSecret !== config.authSecret
      && integrationToken !== config.authSecret;
    if (!valid) {
      throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '博客返回的配对凭据无效');
    }
    return { pairingId, issuer, resource: validResource, clientId, clientSecret, integrationToken };
  }

  return {
    status() {
      return {
        schemaVersion: PAIRING_SCHEMA_VERSION,
        appId,
        issuer: config.blogIssuer,
        publicOrigin: config.publicOrigin,
        state: activeCredentials().state,
      };
    },
    oauthConfig() {
      return activeCredentials().oauth;
    },
    integrationToken() {
      return activeCredentials().integrationToken;
    },
    checkPostRateLimit(ip) {
      postLimiter.consume(ip);
    },
    checkDeleteRateLimit(ip) {
      deleteLimiter.check(ip);
    },
    async pair(body) {
      if (!isPlainObject(body)) {
        throw new HttpError(400, 'INVALID_INPUT', '配对请求格式无效');
      }
      if (body.schemaVersion !== PAIRING_SCHEMA_VERSION) {
        throw new HttpError(400, 'INVALID_INPUT', '不支持的配对协议版本');
      }
      if (typeof body.issuer !== 'string' || !body.issuer) {
        throw new HttpError(400, 'INVALID_INPUT', '缺少博客发行方地址');
      }
      if (body.issuer !== config.blogIssuer) {
        throw new HttpError(403, 'ISSUER_MISMATCH', '博客发行方与本实例配置不符');
      }
      if (typeof body.code !== 'string' || !codePattern.test(body.code)) {
        throw new HttpError(400, 'INVALID_INPUT', '配对授权码格式无效');
      }
      if (!keys) {
        throw new HttpError(503, 'PAIRING_UNAVAILABLE', '服务未配置有效加密密钥，暂无法配对');
      }
      if (inFlight) {
        throw new HttpError(409, 'PAIRING_IN_PROGRESS', '正在进行配对，请稍后重试');
      }

      inFlight = true;
      try {
        const signal = AbortSignal.timeout(redeemTimeoutMs);
        let response;
        try {
          response = await request(`${config.blogInternalOrigin}${REDEEM_PATH}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              schemaVersion: PAIRING_SCHEMA_VERSION,
              appId,
              code: body.code,
              publicOrigin: config.publicOrigin,
            }),
            redirect: 'error',
            signal,
          });
        } catch (error) {
          if (signal.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
            throw new HttpError(504, 'PAIRING_TIMEOUT', '向博客领取配对凭据超时');
          }
          throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '向博客领取配对凭据失败');
        }

        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel().catch(() => {});
          throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '拒绝跟随博客重定向响应');
        }
        if (response.status !== 200) {
          await response.body?.cancel().catch(() => {});
          throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '博客拒绝了本次配对请求');
        }

        let payload;
        try {
          payload = await readBoundedJson(response, REDEEM_MAX_BYTES, signal);
        } catch (error) {
          if (error instanceof HttpError) throw error;
          if (signal.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
            throw new HttpError(504, 'PAIRING_TIMEOUT', '向博客领取配对凭据超时');
          }
          throw new HttpError(502, 'PAIRING_REDEEM_FAILED', '读取博客配对响应失败');
        }

        const redeemed = validateRedeemPayload(payload);
        const time = now();
        const clientSecretEnc = encryptField(
          keys.clientSecret,
          redeemed.clientSecret,
          fieldAad(appId, redeemed.pairingId, redeemed.issuer, redeemed.resource, redeemed.clientId, 'clientSecret'),
        );
        const integrationTokenEnc = encryptField(
          keys.integrationToken,
          redeemed.integrationToken,
          fieldAad(appId, redeemed.pairingId, redeemed.issuer, redeemed.resource, redeemed.clientId, 'integrationToken'),
        );

        store.save({
          pairingId: redeemed.pairingId,
          issuer: redeemed.issuer,
          resource: redeemed.resource,
          clientId: redeemed.clientId,
          clientSecretEnc,
          integrationTokenEnc,
          pairedAt: time,
          updatedAt: time,
        }, time - recheckInterval);

        cachedSignature = null;
        cachedDbPairing = null;
        return { ok: true, state: 'paired', pairingId: redeemed.pairingId };
      } finally {
        inFlight = false;
      }
    },
    unpair(suppliedToken, ip) {
      deleteLimiter.check(ip);
      if (inFlight) {
        throw new HttpError(409, 'PAIRING_IN_PROGRESS', '正在进行配对，请稍后重试');
      }
      const paired = activeDbPairing();
      if (paired) {
        if (!suppliedToken || !equalSecret(suppliedToken, paired.integrationToken)) {
          deleteLimiter.recordFailure(ip);
          throw new HttpError(401, 'UNAUTHENTICATED', '无效的配对凭据');
        }
        deleteLimiter.reset(ip);
        store.clear(now() - recheckInterval);
        cachedSignature = null;
        cachedDbPairing = null;
        return { ok: true, state: activeCredentials().state };
      }
      if (suppliedToken && config.blogNavigationToken && equalSecret(suppliedToken, config.blogNavigationToken)) {
        deleteLimiter.reset(ip);
        throw new HttpError(409, 'ENV_CREDENTIALS_ACTIVE', '当前使用环境变量凭据，无法通过接口清除');
      }
      deleteLimiter.recordFailure(ip);
      throw new HttpError(401, 'UNAUTHENTICATED', '无效的配对凭据');
    },
  };
}
