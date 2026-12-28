import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createNaviServer } from '../server/app.js';
import { DEFAULT_BLOG_ISSUER } from '../server/config.js';
import { MESSAGES } from '../src/shared/i18n/messages.ts';
import { navi, responseCookie, seedNavigation, serve } from './http-fixture.js';

const pairingPath = '/.well-known/xublog-pairing';
const integrationPath = '/api/integrations/blog/navigation';
const sessionPath = '/api/v1/session';
const navigationPath = '/api/v1/navigation';
const startPath = '/api/v1/auth/blog/start';
const callbackPath = '/api/v1/auth/blog/callback';
const schemaVersion = 'xublog-pairing/v1';

const publicIssuer = 'https://blog.example';
const publicOrigin = 'https://navi.example';

function makeCreds(suffix, overrides = {}) {
  return {
    schemaVersion,
    pairingId: `pair-${suffix}`,
    issuer: publicIssuer,
    resource: `${publicIssuer}/api/identity`,
    clientId: `client-${suffix}`,
    clientSecret: `client-secret-${suffix}-padding-to-exceed-32-chars`,
    integrationToken: `integration-token-${suffix}-padding-to-exceed-32-chars`,
    ...overrides,
  };
}

function respondJson(response, status, data, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  response.end(JSON.stringify(data));
}

async function fakePairingBlog(t) {
  const state = {
    codes: new Map(),
    redeemCalls: 0,
    redeemBodies: [],
    redeemHandler: null,
    activeClientId: null,
    activeClientSecret: null,
    scope: ['navi:use', 'navi:manage'],
    subject: 'blog-owner-1',
    name: 'Paired Owner',
    blogRole: 'owner',
    tokenCalls: 0,
    refreshCalls: 0,
    identityCalls: 0,
    revokeCalls: 0,
    challenge: null,
    redirectUri: `${publicOrigin}${callbackPath}`,
    authCode: 'oauth-auth-code-fixture',
    rejectRefresh: false,
  };
  let seq = 0;
  let currentAccess = null;
  let currentRefresh = null;

  const server = createServer(async (request, response) => {
    try {
      if (request.url === '/api/apps/pair/redeem' && request.method === 'POST') {
        state.redeemCalls++;
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        state.redeemBodies.push(body);
        if (state.redeemHandler) {
          await state.redeemHandler(body, request, response);
          return;
        }
        const entry = state.codes.get(body.code);
        if (!entry || entry.used || entry.appId !== body.appId || entry.publicOrigin !== body.publicOrigin) {
          return respondJson(response, 400, { error: 'invalid_code' });
        }
        entry.used = true;
        if (entry.delayMs) await delay(entry.delayMs);
        if (entry.raw) {
          response.writeHead(entry.status ?? 200, entry.headers ?? { 'Content-Type': 'application/json' });
          response.end(entry.raw);
          return;
        }
        if (entry.activate !== false && entry.payload?.clientId && entry.payload?.clientSecret) {
          state.activeClientId = entry.payload.clientId;
          state.activeClientSecret = entry.payload.clientSecret;
        }
        return respondJson(response, entry.status ?? 200, entry.payload);
      }

      if (request.url === '/api/identity/me' && request.method === 'GET') {
        state.identityCalls++;
        if (!currentAccess || request.headers.authorization !== `Bearer ${currentAccess}`) {
          return respondJson(response, 401, {});
        }
        return respondJson(response, 200, {
          sub: state.subject,
          name: state.name,
          role: state.blogRole,
          scopes: state.scope,
        });
      }

      if (request.method === 'POST' && ['/oauth/token', '/oauth/revoke'].includes(request.url)) {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        if (form.get('client_id') !== state.activeClientId || form.get('client_secret') !== state.activeClientSecret) {
          return respondJson(response, 401, { error: 'invalid_client' });
        }
        if (request.url === '/oauth/revoke') {
          state.revokeCalls++;
          return respondJson(response, 200, {});
        }
        state.tokenCalls++;
        const grant = form.get('grant_type');
        if (grant === 'authorization_code') {
          const verifier = form.get('code_verifier') || '';
          const challenge = createHash('sha256').update(verifier).digest('base64url');
          if (challenge !== state.challenge || form.get('code') !== state.authCode || form.get('redirect_uri') !== state.redirectUri) {
            return respondJson(response, 400, { error: 'invalid_grant' });
          }
        } else if (grant === 'refresh_token') {
          state.refreshCalls++;
          if (state.rejectRefresh || form.get('refresh_token') !== currentRefresh) {
            return respondJson(response, 400, { error: 'invalid_grant' });
          }
        } else {
          return respondJson(response, 400, { error: 'unsupported_grant_type' });
        }
        seq++;
        currentAccess = `paired-access-${seq}`;
        currentRefresh = `paired-refresh-${seq}`;
        return respondJson(response, 200, {
          access_token: currentAccess,
          refresh_token: currentRefresh,
          token_type: 'Bearer',
          scope: state.scope.join(' '),
          expires_in: 900,
        });
      }

      return respondJson(response, 404, {});
    } catch {
      if (!response.headersSent) respondJson(response, 500, {});
    }
  });

  const transport = await serve(t, server);
  function issueCode(code, payload, extra = {}) {
    state.codes.set(code, {
      appId: 'navi',
      publicOrigin,
      payload,
      used: false,
      ...extra,
    });
    return code;
  }
  return { ...transport, state, issueCode };
}

function unpairedEnv(blog, overrides = {}) {
  return {
    NODE_ENV: 'production',
    PUBLIC_ORIGIN: publicOrigin,
    AUTH_PASSWORD_LOGIN: 'false',
    AUTH_USERNAME: '',
    AUTH_PASSWORD: '',
    AUTH_SECRET: 'fixture-auth-secret-with-more-than-32-characters',
    BLOG_NAVIGATION_TOKEN: '',
    BLOG_OAUTH_ISSUER: publicIssuer,
    BLOG_OAUTH_INTERNAL_URL: blog.origin,
    BLOG_OAUTH_CLIENT_ID: '',
    BLOG_OAUTH_CLIENT_SECRET: '',
    ...overrides,
  };
}

function postPair(app, body, headers = {}) {
  return app.api(pairingPath, {
    method: 'POST',
    body,
    headers: { Origin: undefined, ...headers },
  });
}

function deletePair(app, token, headers = {}) {
  return app.api(pairingPath, {
    method: 'DELETE',
    headers: {
      Origin: undefined,
      ...(token === undefined ? {} : { Authorization: token }),
      ...headers,
    },
  });
}

async function loginPairedBlog(app, blog, scope = 'manage') {
  const start = await app.api(`${startPath}?returnTo=%2Fnavigation&scope=${scope}`);
  assert.equal(start.response.status, 302);
  const url = new URL(start.response.headers.get('location'));
  assert.equal(url.origin + url.pathname, `${publicIssuer}/oauth/authorize`);
  assert.equal(url.searchParams.get('client_id'), blog.state.activeClientId);
  blog.state.challenge = url.searchParams.get('code_challenge');
  const stateCookie = responseCookie(start.response, 'navi_oauth');
  const cb = await app.api(`${callbackPath}?${new URLSearchParams({
    state: url.searchParams.get('state'),
    code: blog.state.authCode,
  })}`, { headers: { Cookie: stateCookie } });
  assert.equal(cb.response.status, 302);
  assert.equal(cb.response.headers.get('location'), '/navigation');
  const sessionCookie = responseCookie(cb.response, 'navi_session');
  assert.ok(sessionCookie);
  return sessionCookie;
}

test('fresh production install starts with only PUBLIC_ORIGIN, auto-persists AUTH_SECRET (0600), and serves public navigation', async t => {
  const app = await navi(t, {
    env: {
      NODE_ENV: 'production',
      PUBLIC_ORIGIN: publicOrigin,
      AUTH_PASSWORD_LOGIN: '',
      AUTH_USERNAME: '',
      AUTH_PASSWORD: '',
      AUTH_SECRET: '',
      BLOG_NAVIGATION_TOKEN: '',
      BLOG_OAUTH_ISSUER: '',
      BLOG_OAUTH_INTERNAL_URL: '',
      BLOG_OAUTH_CLIENT_ID: '',
      BLOG_OAUTH_CLIENT_SECRET: '',
    },
  });
  seedNavigation(app.database);

  const secretPath = join(app.directory, '.auth-secret');
  const secretStat = await stat(secretPath);
  assert.equal(secretStat.mode & 0o777, 0o600);
  const firstSecret = (await readFile(secretPath, 'utf8')).trim();
  assert.match(firstSecret, /^[0-9a-f]{64}$/);

  const get = await app.api(pairingPath);
  assert.equal(get.response.status, 200);
  assert.equal(get.response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(get.data, {
    schemaVersion,
    appId: 'navi',
    issuer: DEFAULT_BLOG_ISSUER,
    publicOrigin,
    state: 'unpaired',
  });

  const head = await app.api(pairingPath, { method: 'HEAD' });
  assert.equal(head.response.status, 200);
  assert.equal(head.data, '');
  assert.equal(head.response.headers.get('cache-control'), 'private, no-store');

  // Sibling well-known paths stay 404 and unsupported methods return 405.
  for (const path of [`${pairingPath}/`, `${pairingPath}x`, '/.well-known/unknown']) {
    assert.equal((await app.api(path)).response.status, 404);
  }
  for (const method of ['PUT', 'PATCH', 'OPTIONS']) {
    const res = await app.api(pairingPath, { method, headers: { Origin: undefined } });
    assert.equal(res.response.status, 405);
    assert.equal(res.response.headers.get('allow'), 'GET, HEAD, POST, DELETE');
  }

  // Public navigation works; private navigation and blog login remain closed.
  const session = await app.api(sessionPath);
  assert.deepEqual(session.data, {
    authenticated: false,
    role: 'guest',
    user: null,
    loginMethods: { blog: false, password: false },
  });
  const nav = await app.api(navigationPath);
  assert.equal(nav.response.status, 200);
  assert.equal(nav.data.visibility, 'public');
  assert.deepEqual(nav.data.groups.map(group => group.id), [1, 3]);
  const integPublic = await app.api(integrationPath);
  assert.equal(integPublic.response.status, 200);
  assert.equal(integPublic.data.visibility, 'public');
  const integAuth = await app.api(integrationPath, { headers: { Authorization: 'Bearer any-token' } });
  assert.equal(integAuth.response.status, 401);

  // Reopening with empty AUTH_SECRET reuses the persisted secret file.
  const reopened = await app.reopen({ AUTH_SECRET: '' });
  assert.equal((await readFile(secretPath, 'utf8')).trim(), firstSecret);
  assert.equal((await reopened.api(pairingPath)).data.state, 'unpaired');

  // Header shows the waiting-for-blog-connection label when unpaired.
  const headerSource = await readFile(new URL('../src/app/layout/SiteHeader.tsx', import.meta.url), 'utf8');
  assert.match(headerSource, /header\.waitingBlogConnect/);
  assert.equal(MESSAGES.zh['header.waitingBlogConnect'], '等待在博客后台连接');
});

test('persisted .auth-secret rejects symlinks and corrupted short files', async t => {
  await mkdir('.tmp', { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(resolve('.tmp/navi-secret-check-'));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const outside = join(directory, 'outside');
  await writeFile(outside, `${'a'.repeat(64)}\n`);
  const linkDir = join(directory, 'link-case');
  await mkdir(linkDir);
  await symlink(outside, join(linkDir, '.auth-secret'));
  assert.throws(() => createNaviServer({
    databasePath: join(linkDir, 'navi.sqlite'),
    env: { NODE_ENV: 'production', PUBLIC_ORIGIN: publicOrigin },
  }), /ELOOP|regular file/);

  const badDir = join(directory, 'bad-case');
  await mkdir(badDir);
  await writeFile(join(badDir, '.auth-secret'), 'too-short\n', { mode: 0o600 });
  await chmod(join(badDir, '.auth-secret'), 0o600);
  assert.throws(() => createNaviServer({
    databasePath: join(badDir, 'navi.sqlite'),
    env: { NODE_ENV: 'production', PUBLIC_ORIGIN: publicOrigin },
  }), /Persisted AUTH_SECRET file is invalid/);
});

test('POST /.well-known/xublog-pairing redeems, encrypts at rest, activates immediately, persists across restart, and never leaks secrets', async t => {
  const blog = await fakePairingBlog(t);
  let now = 2_000_000;
  const authSecret = 'super-secret-auth-key-for-leak-detection-0123456789';
  const creds = makeCreds('v1');
  const pairCode = 'one-time-pairing-code-32-bytes-0123456789abcdef';
  blog.issueCode(pairCode, creds);

  const logs = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  console.log = (...args) => logs.push(args.join(' '));
  console.warn = (...args) => logs.push(args.join(' '));
  console.error = (...args) => logs.push(args.join(' '));
  t.after(() => {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
  });

  let seenFetchOptions;
  const trackedFetch = (url, options) => {
    if (String(url).endsWith('/api/apps/pair/redeem')) seenFetchOptions = options;
    return blog.fetch(url, options);
  };

  const app = await navi(t, {
    env: unpairedEnv(blog, { AUTH_SECRET: authSecret }),
    now: () => now,
    fetch: trackedFetch,
  });
  seedNavigation(app.database);

  const paired = await postPair(app, { schemaVersion, issuer: publicIssuer, code: pairCode });
  assert.equal(paired.response.status, 200);
  assert.equal(paired.response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(paired.data, { ok: true, state: 'paired', pairingId: creds.pairingId });

  assert.equal(seenFetchOptions.redirect, 'error');
  assert.ok(seenFetchOptions.signal instanceof AbortSignal);
  assert.deepEqual(blog.state.redeemBodies, [{
    schemaVersion,
    appId: 'navi',
    code: pairCode,
    publicOrigin,
  }]);

  // Encrypted at rest with AES-256-GCM (12-byte IV, 16-byte auth tag), no plaintext in DB row.
  const row = app.database.prepare('SELECT * FROM blog_pairing WHERE id = 1').get();
  assert.equal(row.pairing_id, creds.pairingId);
  assert.equal(row.client_id, creds.clientId);
  assert.equal(row.issuer, publicIssuer);
  assert.equal(row.resource, creds.resource);
  assert.equal(row.paired_at, now);
  for (const [col, plain] of [
    [row.client_secret_enc, creds.clientSecret],
    [row.integration_token_enc, creds.integrationToken],
  ]) {
    assert.ok(!col.includes(plain));
    const parts = col.split('.').map(part => Buffer.from(part, 'base64url'));
    assert.equal(parts.length, 3);
    assert.equal(parts[0].length, 12);
    assert.equal(parts[1].length, 16);
  }

  // Immediate activation without restart: GET pairing, integration API, session & full OAuth login.
  const statusAfter = await app.api(pairingPath);
  assert.deepEqual(statusAfter.data, {
    schemaVersion,
    appId: 'navi',
    issuer: publicIssuer,
    publicOrigin,
    state: 'paired',
  });

  const privNav = await app.api(integrationPath, { headers: { Authorization: `Bearer ${creds.integrationToken}` } });
  assert.equal(privNav.response.status, 200);
  assert.equal(privNav.data.visibility, 'private');
  assert.deepEqual(privNav.data.groups.map(group => group.id), [2, 1, 3]);

  // Integration token has no management permission on /api/v1/*.
  const deniedAdmin = await app.api('/api/v1/export', { headers: { Authorization: `Bearer ${creds.integrationToken}` } });
  assert.equal(deniedAdmin.response.status, 401);

  const sessionBefore = await app.api(sessionPath);
  assert.deepEqual(sessionBefore.data.loginMethods, { blog: true, password: false });
  assert.equal(sessionBefore.data.blogLogoutUrl, `${publicIssuer}/logout?return_to=${encodeURIComponent(publicOrigin)}`);

  const sessionCookie = await loginPairedBlog(app, blog);
  const authedSession = await app.api(sessionPath, { headers: { Cookie: sessionCookie } });
  assert.equal(authedSession.data.role, 'admin');
  assert.equal(authedSession.data.user.name, 'Paired Owner');

  // Reopen DB (restart) preserves pairing and active session.
  const reopened = await app.reopen();
  assert.equal((await reopened.api(pairingPath)).data.state, 'paired');
  const reopenedNav = await reopened.api(integrationPath, { headers: { Authorization: `Bearer ${creds.integrationToken}` } });
  assert.equal(reopenedNav.response.status, 200);
  assert.equal(reopenedNav.data.visibility, 'private');
  assert.equal((await reopened.api(sessionPath, { headers: { Cookie: sessionCookie } })).data.role, 'admin');

  // Verify zero secret leakage in responses and logs.
  const secrets = [pairCode, creds.clientSecret, creds.integrationToken, authSecret, row.client_secret_enc, row.integration_token_enc];
  const inspected = [
    JSON.stringify(paired.data),
    JSON.stringify([...paired.response.headers]),
    JSON.stringify(statusAfter.data),
    JSON.stringify(sessionBefore.data),
    JSON.stringify(authedSession.data),
    JSON.stringify(privNav.data),
    logs.join('\n'),
  ].join('\n');
  for (const secret of secrets) {
    assert.ok(!inspected.includes(secret), 'Secret material must never appear in responses, headers, or logs.');
  }
});

test('issuer mismatch, timeout, redirect, malformed redeem data, and DB errors all preserve old credentials without leaking secrets', async t => {
  const blog = await fakePairingBlog(t);
  let now = 3_000_000;
  const authSecret = 'preserve-old-credentials-auth-secret-more-than-32-chars';
  const oldCreds = makeCreds('old');
  const initCode = 'initial-good-code-0123456789abcdefghijklmno';
  blog.issueCode(initCode, oldCreds);

  const logs = [];
  const origError = console.error;
  console.error = (...args) => logs.push(args.join(' '));
  t.after(() => { console.error = origError; });

  const app = await navi(t, {
    env: unpairedEnv(blog, { AUTH_SECRET: authSecret }),
    now: () => now,
    fetch: blog.fetch,
    pairingTimeoutMs: 60,
  });
  seedNavigation(app.database);

  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: initCode })).response.status, 200);
  const oldRow = app.database.prepare('SELECT * FROM blog_pairing WHERE id = 1').get();

  async function assertOldCredentialsIntact() {
    assert.deepEqual(app.database.prepare('SELECT * FROM blog_pairing WHERE id = 1').get(), oldRow);
    assert.equal((await app.api(pairingPath)).data.state, 'paired');
    const nav = await app.api(integrationPath, { headers: { Authorization: `Bearer ${oldCreds.integrationToken}` } });
    assert.equal(nav.response.status, 200);
    assert.equal(nav.data.visibility, 'private');
    const start = await app.api(startPath);
    assert.equal(start.response.status, 302);
    assert.equal(new URL(start.response.headers.get('location')).searchParams.get('client_id'), oldCreds.clientId);
  }

  // 1. Issuer mismatch (including trailing slash and other host) → 403 ISSUER_MISMATCH, zero redeem calls.
  const callsBefore = blog.state.redeemCalls;
  for (const badIssuer of ['https://evil.example', `${publicIssuer}/`, 'http://blog.example']) {
    now += 16 * 60 * 1000; // reset rate window across test sub-cases
    const res = await postPair(app, { schemaVersion, issuer: badIssuer, code: 'arbitrary-code-0123456789abcdef' });
    assert.equal(res.response.status, 403);
    assert.equal(res.data.error.code, 'ISSUER_MISMATCH');
  }
  assert.equal(blog.state.redeemCalls, callsBefore);
  await assertOldCredentialsIntact();

  // 2. Timeout (fake blog hangs beyond pairingTimeoutMs).
  now += 16 * 60 * 1000;
  blog.state.redeemHandler = async (_body, _req, res) => {
    await delay(200);
    if (!res.writableEnded) respondJson(res, 200, makeCreds('late'));
  };
  const timedOut = await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'timeout-code-0123456789abcdefghi' });
  assert.equal(timedOut.response.status, 504);
  assert.equal(timedOut.data.error.code, 'PAIRING_TIMEOUT');
  await assertOldCredentialsIntact();

  // 3. Redirect (302 / 307 refused, never followed).
  for (const status of [301, 302, 307, 308]) {
    now += 16 * 60 * 1000;
    blog.state.redeemHandler = async (_body, _req, res) => {
      res.writeHead(status, { Location: 'https://evil.example/steal' });
      res.end();
    };
    const redir = await postPair(app, { schemaVersion, issuer: publicIssuer, code: `redirect-${status}-0123456789abcdef` });
    assert.equal(redir.response.status, 502);
    assert.equal(redir.data.error.code, 'PAIRING_REDEEM_FAILED');
  }
  await assertOldCredentialsIntact();

  // 3b. Bad POST request envelopes (non-JSON, malformed JSON, >8 KiB, bad schemaVersion/code, untrusted Origin).
  now += 16 * 60 * 1000;
  assert.equal((await app.request(pairingPath, {
    method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'plain',
  })).status, 415);
  assert.equal((await app.request(pairingPath, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  })).status, 400);
  assert.equal((await app.request(pairingPath, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pad: 'a'.repeat(9000) }),
  })).status, 413);
  assert.equal((await postPair(app, { schemaVersion: 'wrong/v1', issuer: publicIssuer, code: 'valid-code-0123456789abcdef' })).response.status, 400);
  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'short' })).response.status, 400);
  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'valid-code-0123456789abcdef' }, { Origin: 'https://evil.example' })).response.status, 403);
  await assertOldCredentialsIntact();

  // 4. Malformed / rejected Blog redeem responses.
  const malformedCases = [
    ['HTTP 400 rejection', (_b, _q, res) => respondJson(res, 400, { error: 'code_expired', secretLeak: 'do-not-echo-me' })],
    ['HTTP 500 error', (_b, _q, res) => respondJson(res, 500, { error: 'boom' })],
    ['Non-JSON content-type', (_b, _q, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); }],
    ['Invalid JSON syntax', (_b, _q, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{broken'); }],
    ['Oversized JSON body', (_b, _q, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...makeCreds('huge'), pad: 'x'.repeat(70 * 1024) }));
    }],
    ['Wrong schemaVersion', (_b, _q, res) => respondJson(res, 200, makeCreds('badver', { schemaVersion: 'xublog-pairing/v2' }))],
    ['Missing clientId', (_b, _q, res) => respondJson(res, 200, makeCreds('noid', { clientId: '' }))],
    ['Mismatched issuer', (_b, _q, res) => respondJson(res, 200, makeCreds('badiss', { issuer: 'https://evil.example' }))],
    ['Cross-origin resource', (_b, _q, res) => respondJson(res, 200, makeCreds('badres', { resource: 'https://evil.example/api/identity' }))],
    ['Short clientSecret', (_b, _q, res) => respondJson(res, 200, makeCreds('shortsec', { clientSecret: 'short' }))],
    ['Short integrationToken', (_b, _q, res) => respondJson(res, 200, makeCreds('shorttok', { integrationToken: 'short' }))],
    ['Duplicate clientSecret and integrationToken', (_b, _q, res) => {
      const same = 'duplicated-secret-value-exceeding-32-characters';
      respondJson(res, 200, makeCreds('dup', { clientSecret: same, integrationToken: same }));
    }],
    ['clientSecret collides with AUTH_SECRET', (_b, _q, res) => respondJson(res, 200, makeCreds('authcol', { clientSecret: authSecret }))],
    ['integrationToken collides with AUTH_SECRET', (_b, _q, res) => respondJson(res, 200, makeCreds('tokcol', { integrationToken: authSecret }))],
  ];

  for (const [label, handler] of malformedCases) {
    now += 16 * 60 * 1000;
    blog.state.redeemHandler = handler;
    const code = 'malformed-case-code-0123456789abcdef';
    const res = await postPair(app, { schemaVersion, issuer: publicIssuer, code });
    assert.equal(res.response.status, 502, `Expected 502 for ${label}`);
    assert.equal(res.data.error.code, 'PAIRING_REDEEM_FAILED', `Expected PAIRING_REDEEM_FAILED for ${label}`);
    assert.ok(!JSON.stringify(res.data).includes('do-not-echo-me'));
    assert.ok(!JSON.stringify(res.data).includes(code));
    await assertOldCredentialsIntact();
  }

  // 5. Database write failure rolls back and preserves old credentials.
  now += 16 * 60 * 1000;
  blog.state.redeemHandler = null;
  const dbFailCreds = makeCreds('dbfail');
  const dbFailCode = 'db-fail-pairing-code-0123456789abcdef';
  blog.issueCode(dbFailCode, dbFailCreds, { activate: false });
  app.database.exec(`CREATE TRIGGER abort_pairing_update BEFORE UPDATE ON blog_pairing
    BEGIN SELECT RAISE(ABORT, 'simulated disk error'); END;`);
  const dbFail = await postPair(app, { schemaVersion, issuer: publicIssuer, code: dbFailCode });
  assert.equal(dbFail.response.status, 500);
  assert.equal(dbFail.data.error.code, 'INTERNAL_ERROR');
  app.database.exec('DROP TRIGGER abort_pairing_update;');
  await assertOldCredentialsIntact();

  // Neither logs nor error bodies contain any credential from failed attempts.
  const combinedLogs = logs.join('\n');
  for (const secret of [oldCreds.clientSecret, oldCreds.integrationToken, dbFailCreds.clientSecret, dbFailCreds.integrationToken, authSecret, dbFailCode]) {
    assert.ok(!combinedLogs.includes(secret));
  }
});

test('concurrent pairings serialize cleanly with 409 conflict and leave consistent credentials', async t => {
  const blog = await fakePairingBlog(t);
  const creds1 = makeCreds('c1');
  const creds2 = makeCreds('c2');
  const code1 = 'concurrent-code-1-0123456789abcdefghijk';
  const code2 = 'concurrent-code-2-0123456789abcdefghijk';

  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  blog.state.redeemHandler = async (body, _req, res) => {
    if (body.code === code1) {
      started.resolve();
      await release.promise;
      blog.state.activeClientId = creds1.clientId;
      blog.state.activeClientSecret = creds1.clientSecret;
      return respondJson(res, 200, creds1);
    }
    blog.state.activeClientId = creds2.clientId;
    blog.state.activeClientSecret = creds2.clientSecret;
    return respondJson(res, 200, creds2);
  };

  const app = await navi(t, { env: unpairedEnv(blog), fetch: blog.fetch });
  seedNavigation(app.database);

  const first = postPair(app, { schemaVersion, issuer: publicIssuer, code: code1 });
  await started.promise;

  // Second concurrent POST and concurrent DELETE both get 409 without issuing a second redeem.
  const second = await postPair(app, { schemaVersion, issuer: publicIssuer, code: code2 });
  assert.equal(second.response.status, 409);
  assert.equal(second.data.error.code, 'PAIRING_IN_PROGRESS');

  const concurrentDelete = await deletePair(app, `Bearer ${creds1.integrationToken}`);
  assert.equal(concurrentDelete.response.status, 409);
  assert.equal(concurrentDelete.data.error.code, 'PAIRING_IN_PROGRESS');

  release.resolve();
  const firstResult = await first;
  assert.equal(firstResult.response.status, 200);
  assert.deepEqual(firstResult.data, { ok: true, state: 'paired', pairingId: creds1.pairingId });
  assert.equal(blog.state.redeemCalls, 1);

  // DB, integration token, and OAuth client all match creds1 consistently.
  const row = app.database.prepare('SELECT * FROM blog_pairing WHERE id = 1').get();
  assert.equal(row.pairing_id, creds1.pairingId);
  assert.equal(row.client_id, creds1.clientId);
  assert.equal((await app.api(integrationPath, { headers: { Authorization: `Bearer ${creds1.integrationToken}` } })).data.visibility, 'private');
  assert.equal((await app.api(integrationPath, { headers: { Authorization: `Bearer ${creds2.integrationToken}` } })).response.status, 401);
  assert.equal(new URL((await app.api(startPath)).response.headers.get('location')).searchParams.get('client_id'), creds1.clientId);
});

test('re-pairing forces existing blog sessions to re-verify immediately under existing rules', async t => {
  const blog = await fakePairingBlog(t);
  let now = 4_000_000;
  const creds1 = makeCreds('rot1');
  const creds2SameClient = makeCreds('rot2', { clientId: creds1.clientId });
  const creds3NewClient = makeCreds('rot3');
  blog.issueCode('code-rot1-0123456789abcdefghijklmnop', creds1);
  blog.issueCode('code-rot2-0123456789abcdefghijklmnop', creds2SameClient);
  blog.issueCode('code-rot3-0123456789abcdefghijklmnop', creds3NewClient);

  const app = await navi(t, { env: unpairedEnv(blog), now: () => now, fetch: blog.fetch });
  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'code-rot1-0123456789abcdefghijklmnop' })).response.status, 200);
  const sessionCookie = await loginPairedBlog(app, blog);
  assert.equal(blog.state.refreshCalls, 0);

  // Re-pair with SAME clientId but rotated clientSecret: immediately re-verifies on next request (without waiting 5 minutes).
  now += 10_000;
  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'code-rot2-0123456789abcdefghijklmnop' })).response.status, 200);
  const afterSameClient = await app.api(sessionPath, { headers: { Cookie: sessionCookie } });
  assert.equal(afterSameClient.data.role, 'admin');
  assert.equal(blog.state.refreshCalls, 1);

  // Re-pair with NEW clientId: old refresh ciphertext cannot decrypt under new clientId binding → session revoked immediately.
  now += 10_000;
  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'code-rot3-0123456789abcdefghijklmnop' })).response.status, 200);
  const afterNewClient = await app.api(sessionPath, { headers: { Cookie: sessionCookie } });
  assert.equal(afterNewClient.data.role, 'guest');
  assert.equal(app.database.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
});

test('rotating AUTH_SECRET or tampering with DB pairing fails closed to unpaired without crashing', async t => {
  const blog = await fakePairingBlog(t);
  const creds = makeCreds('sec1');
  blog.issueCode('code-sec1-0123456789abcdefghijklmnop', creds);

  const app = await navi(t, { env: unpairedEnv(blog), fetch: blog.fetch });
  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'code-sec1-0123456789abcdefghijklmnop' })).response.status, 200);

  // Tamper client_id in DB → AAD mismatch → treated as unpaired, no crash.
  app.database.prepare("UPDATE blog_pairing SET client_id = 'tampered-client' WHERE id = 1").run();
  assert.equal((await app.api(pairingPath)).data.state, 'unpaired');
  assert.equal((await app.api(integrationPath, { headers: { Authorization: `Bearer ${creds.integrationToken}` } })).response.status, 401);
  assert.deepEqual((await app.api(sessionPath)).data.loginMethods, { blog: false, password: false });
  // Restore original client_id so we can test AUTH_SECRET rotation next.
  app.database.prepare('UPDATE blog_pairing SET client_id = ? WHERE id = 1').run(creds.clientId);
  assert.equal((await app.api(pairingPath)).data.state, 'paired');

  // Reopen with rotated AUTH_SECRET → cannot decrypt → treated as unpaired, no crash, and re-pairing recovers.
  const rotated = await app.reopen({ AUTH_SECRET: 'brand-new-rotated-auth-secret-more-than-32-characters' });
  assert.equal((await rotated.api(pairingPath)).data.state, 'unpaired');
  assert.equal((await rotated.api(integrationPath, { headers: { Authorization: `Bearer ${creds.integrationToken}` } })).response.status, 401);
  assert.deepEqual((await rotated.api(sessionPath)).data.loginMethods, { blog: false, password: false });

  const recoveredCreds = makeCreds('sec2');
  blog.issueCode('code-sec2-0123456789abcdefghijklmnop', recoveredCreds);
  const repaired = await postPair(rotated, { schemaVersion, issuer: publicIssuer, code: 'code-sec2-0123456789abcdefghijklmnop' });
  assert.equal(repaired.response.status, 200);
  assert.equal((await rotated.api(pairingPath)).data.state, 'paired');
  assert.equal((await rotated.api(integrationPath, { headers: { Authorization: `Bearer ${recoveredCreds.integrationToken}` } })).data.visibility, 'private');
});

test('unauthenticated DELETE is rejected and authenticated DELETE clears pairing immediately', async t => {
  const blog = await fakePairingBlog(t);
  const creds = makeCreds('del1');
  blog.issueCode('code-del1-0123456789abcdefghijklmnop', creds);

  const app = await navi(t, { env: unpairedEnv(blog, { TRUST_PROXY: 'true' }), fetch: blog.fetch });
  seedNavigation(app.database);

  // Unauthenticated DELETE while unpaired is rejected.
  assert.equal((await deletePair(app, undefined, { 'X-Real-IP': '198.51.100.1' })).response.status, 401);

  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'code-del1-0123456789abcdefghijklmnop' })).response.status, 200);
  const sessionCookie = await loginPairedBlog(app, blog);

  // Missing, malformed, or wrong tokens are all rejected and preserve pairing.
  let idx = 2;
  for (const auth of [undefined, '', 'Basic abc', `bearer ${creds.integrationToken}`, 'Bearer wrong-token']) {
    const res = await deletePair(app, auth, { 'X-Real-IP': `198.51.100.${idx++}` });
    assert.equal(res.response.status, 401);
    assert.equal(res.data.error.code, 'UNAUTHENTICATED');
  }
  assert.equal((await app.api(pairingPath)).data.state, 'paired');

  // Cross-origin browser DELETE is rejected by Origin check.
  const crossOrigin = await deletePair(app, `Bearer ${creds.integrationToken}`, { Origin: 'https://evil.example' });
  assert.equal(crossOrigin.response.status, 403);
  assert.equal((await app.api(pairingPath)).data.state, 'paired');

  // Authenticated DELETE clears DB pairing immediately and invalidates token & blog session.
  const cleared = await deletePair(app, `Bearer ${creds.integrationToken}`);
  assert.equal(cleared.response.status, 200);
  assert.equal(cleared.response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(cleared.data, { ok: true, state: 'unpaired' });
  assert.equal(app.database.prepare('SELECT COUNT(*) AS n FROM blog_pairing').get().n, 0);
  assert.equal((await app.api(pairingPath)).data.state, 'unpaired');
  assert.equal((await app.api(integrationPath, { headers: { Authorization: `Bearer ${creds.integrationToken}` } })).response.status, 401);
  assert.equal((await app.api(sessionPath, { headers: { Cookie: sessionCookie } })).data.role, 'guest');
  assert.deepEqual((await app.api(sessionPath)).data.loginMethods, { blog: false, password: false });
  assert.equal((await deletePair(app, `Bearer ${creds.integrationToken}`)).response.status, 401);
});

test('POST and DELETE enforce per-IP rate limits with Retry-After and recover after the window', async t => {
  const blog = await fakePairingBlog(t);
  let now = 5_000_000;
  const creds = makeCreds('rl1');
  blog.issueCode('code-rl1-0123456789abcdefghijklmnopq', creds);

  const app = await navi(t, {
    env: unpairedEnv(blog, { TRUST_PROXY: 'true' }),
    now: () => now,
    fetch: blog.fetch,
  });

  // POST rate limit: 10 attempts per 15 min per IP; 11th returns 429 without calling Blog.
  const ipA = { 'X-Real-IP': '203.0.113.10' };
  const ipB = { 'X-Real-IP': '203.0.113.11' };
  for (let i = 0; i < 10; i++) {
    const res = await postPair(app, { schemaVersion, issuer: 'https://evil.example', code: 'rate-limit-code-0123456789abcdef' }, ipA);
    assert.equal(res.response.status, 403);
  }
  const limitedPost = await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'code-rl1-0123456789abcdefghijklmnopq' }, ipA);
  assert.equal(limitedPost.response.status, 429);
  assert.equal(limitedPost.data.error.code, 'PAIRING_RATE_LIMITED');
  assert.equal(limitedPost.response.headers.get('retry-after'), '900');
  assert.equal(blog.state.redeemCalls, 0);

  // Another IP is unaffected and can pair.
  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'code-rl1-0123456789abcdefghijklmnopq' }, ipB)).response.status, 200);

  // DELETE rate limit: 5 failed attempts per 15 min per IP; 6th returns 429 even with valid token.
  for (let i = 0; i < 5; i++) {
    assert.equal((await deletePair(app, 'Bearer wrong-token', ipA)).response.status, 401);
  }
  const limitedDelete = await deletePair(app, `Bearer ${creds.integrationToken}`, ipA);
  assert.equal(limitedDelete.response.status, 429);
  assert.equal(limitedDelete.data.error.code, 'PAIRING_RATE_LIMITED');
  assert.equal(limitedDelete.response.headers.get('retry-after'), '900');
  assert.equal((await app.api(pairingPath)).data.state, 'paired');

  // After advancing 15 minutes, both POST and DELETE recover for ipA.
  now += 15 * 60 * 1000;
  const recoveredDelete = await deletePair(app, `Bearer ${creds.integrationToken}`, ipA);
  assert.equal(recoveredDelete.response.status, 200);
  assert.equal(recoveredDelete.data.state, 'unpaired');
});

test('legacy environment credentials continue working, yield to DB pairing, and resume after DELETE', async t => {
  const blog = await fakePairingBlog(t);
  const envNavToken = 'env-navigation-token-with-more-than-32-characters';
  const envClientId = 'env-oauth-client';
  const envClientSecret = 'env-oauth-secret-with-more-than-32-characters';
  blog.state.activeClientId = envClientId;
  blog.state.activeClientSecret = envClientSecret;

  const app = await navi(t, {
    env: unpairedEnv(blog, {
      BLOG_NAVIGATION_TOKEN: envNavToken,
      BLOG_OAUTH_CLIENT_ID: envClientId,
      BLOG_OAUTH_CLIENT_SECRET: envClientSecret,
    }),
    fetch: blog.fetch,
  });
  seedNavigation(app.database);

  // Initial state is "env"; env OAuth and env navigation token both work.
  assert.deepEqual((await app.api(pairingPath)).data, {
    schemaVersion,
    appId: 'navi',
    issuer: publicIssuer,
    publicOrigin,
    state: 'env',
  });
  assert.equal((await app.api(integrationPath, { headers: { Authorization: `Bearer ${envNavToken}` } })).data.visibility, 'private');
  const envSession = await loginPairedBlog(app, blog);
  assert.equal((await app.api(sessionPath, { headers: { Cookie: envSession } })).data.role, 'admin');

  // DELETE with env token cannot remove immutable env vars (409), wrong token still gets 401.
  assert.equal((await deletePair(app, 'Bearer wrong')).response.status, 401);
  const envDelete = await deletePair(app, `Bearer ${envNavToken}`);
  assert.equal(envDelete.response.status, 409);
  assert.equal(envDelete.data.error.code, 'ENV_CREDENTIALS_ACTIVE');

  // Failed pairing while in "env" state keeps env credentials intact (including raw 302 defense-in-depth).
  const raw302App = await navi(t, {
    env: unpairedEnv(blog, {
      BLOG_NAVIGATION_TOKEN: envNavToken,
      BLOG_OAUTH_CLIENT_ID: envClientId,
      BLOG_OAUTH_CLIENT_SECRET: envClientSecret,
    }),
    fetch: async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/redirect' } }),
  });
  seedNavigation(raw302App.database);
  const raw302Res = await postPair(raw302App, { schemaVersion, issuer: publicIssuer, code: 'raw-302-code-0123456789abcdefghijk' });
  assert.equal(raw302Res.response.status, 502);
  assert.equal(raw302Res.data.error.code, 'PAIRING_REDEEM_FAILED');
  assert.equal((await raw302App.api(pairingPath)).data.state, 'env');
  assert.equal((await raw302App.api(integrationPath, { headers: { Authorization: `Bearer ${envNavToken}` } })).data.visibility, 'private');

  // Pairing overrides env credentials immediately; env token is rejected while paired.
  const dbCreds = makeCreds('override');
  blog.issueCode('code-override-0123456789abcdefghijkl', dbCreds);
  assert.equal((await postPair(app, { schemaVersion, issuer: publicIssuer, code: 'code-override-0123456789abcdefghijkl' })).response.status, 200);
  assert.equal((await app.api(pairingPath)).data.state, 'paired');
  assert.equal((await app.api(integrationPath, { headers: { Authorization: `Bearer ${dbCreds.integrationToken}` } })).data.visibility, 'private');
  assert.equal((await app.api(integrationPath, { headers: { Authorization: `Bearer ${envNavToken}` } })).response.status, 401);
  assert.equal((await deletePair(app, `Bearer ${envNavToken}`)).response.status, 401);

  // Clearing DB pairing via DELETE falls back to env credentials cleanly.
  const cleared = await deletePair(app, `Bearer ${dbCreds.integrationToken}`);
  assert.equal(cleared.response.status, 200);
  assert.deepEqual(cleared.data, { ok: true, state: 'env' });
  assert.equal((await app.api(pairingPath)).data.state, 'env');
  assert.equal((await app.api(integrationPath, { headers: { Authorization: `Bearer ${dbCreds.integrationToken}` } })).response.status, 401);
  assert.equal((await app.api(integrationPath, { headers: { Authorization: `Bearer ${envNavToken}` } })).data.visibility, 'private');
  assert.equal(new URL((await app.api(startPath)).response.headers.get('location')).searchParams.get('client_id'), envClientId);
});
