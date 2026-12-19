import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readConfig } from '../server/config.js';
import { manageScope, useScope } from '../server/services/blog-oauth.js';
import { navi } from './http-fixture.js';

const manifestPath = '/.well-known/xublog-app.json';
const manifestFile = new URL('../server/xublog-app.json', import.meta.url);
const packageFile = new URL('../package.json', import.meta.url);
const expectedCapabilities = [
  { id: 'navi:use', label: '使用导航', description: '用博客账号登录 Navi 并查看私密导航' },
  { id: 'navi:manage', label: '管理导航', description: '用博客账号登录 Navi 并编辑导航' },
];
const expectedAuth = { mode: 'oauth', callbackPath: '/api/v1/auth/blog/callback' };
const expectedManifest = {
  schemaVersion: 'xublog-app/v1',
  id: 'navi',
  name: '导航 Navi',
  version: JSON.parse(await readFile(packageFile, 'utf8')).version,
  icon: '/favicon.svg',
  runtime: 'server',
  capabilities: expectedCapabilities,
  auth: expectedAuth,
};

function assertManifestHeaders(response) {
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
}

test('GET /.well-known/xublog-app.json returns the exact Navi manifest and headers', async t => {
  const { request } = await navi(t);
  const response = await request(manifestPath);
  assert.equal(response.status, 200);
  assertManifestHeaders(response);

  const manifest = await response.json();
  assert.deepEqual(Object.keys(manifest).sort(), Object.keys(expectedManifest).sort());
  assert.equal(manifest.schemaVersion, 'xublog-app/v1');
  assert.equal(manifest.id, 'navi');
  assert.equal(manifest.name, '导航 Navi');
  assert.equal(manifest.version, expectedManifest.version);
  assert.equal(manifest.icon, '/favicon.svg');
  assert.equal(manifest.runtime, 'server');
  assert.equal(manifest.capabilities.length, 2);
  assert.deepEqual(manifest.capabilities[0], {
    id: 'navi:use', label: '使用导航', description: '用博客账号登录 Navi 并查看私密导航',
  });
  assert.deepEqual(manifest.capabilities[1], {
    id: 'navi:manage', label: '管理导航', description: '用博客账号登录 Navi 并编辑导航',
  });
  assert.equal(manifest.auth.mode, 'oauth');
  assert.equal(manifest.auth.callbackPath, '/api/v1/auth/blog/callback');
  assert.deepEqual(manifest, expectedManifest);
  assert.deepEqual(JSON.parse(await readFile(manifestFile, 'utf8')), expectedManifest);

  const oauth = readConfig({
    PUBLIC_ORIGIN: 'https://navi.example',
    AUTH_SECRET: 'fixture-auth-secret-with-more-than-32-characters',
    BLOG_OAUTH_ISSUER: 'https://blog.example',
    BLOG_OAUTH_CLIENT_ID: 'fixture-client',
    BLOG_OAUTH_CLIENT_SECRET: 'fixture-secret',
  }).oauth;
  assert.equal(new URL(oauth.redirectUri).pathname, manifest.auth.callbackPath);
});

test('HEAD /.well-known/xublog-app.json returns the same headers and no body', async t => {
  const { request } = await navi(t);
  const get = await request(manifestPath);
  const head = await request(manifestPath, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assertManifestHeaders(head);
  for (const name of ['content-type', 'cache-control', 'x-content-type-options']) {
    assert.equal(head.headers.get(name), get.headers.get(name));
  }
  assert.equal(await head.text(), '');
});

test('the manifest contains no credentials, tokens, environment names or internal addresses', async t => {
  const { request } = await navi(t);
  const response = await request(manifestPath);
  const raw = await response.text();
  const manifest = JSON.parse(raw);
  const keys = [];
  const visit = value => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      keys.push(key);
      visit(child);
    }
  };
  visit(manifest);
  for (const key of keys) {
    assert.doesNotMatch(key, /client[_-]?id|secret|token|password|env/i, `unexpected manifest key: ${key}`);
  }
  assert.doesNotMatch(raw, /client_id|client_secret|secret|token|password|[A-Z][A-Z0-9_]{2,}/);
  assert.doesNotMatch(raw, /https?:\/\/|localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\b(?:10|127)\.\d+\.\d+\.\d+\b/);
});

test('only the exact manifest path is served and similar or sibling paths stay 404', async t => {
  const { request } = await navi(t);
  for (const path of [
    `${manifestPath}/`,
    `${manifestPath}x`,
    '/.well-known/',
    '/.well-known/other',
    '/.well-known/other/',
  ]) {
    const response = await request(path);
    assert.equal(response.status, 404, `${path} must return 404`);
    const body = await response.text();
    assert.doesNotMatch(body, /xublog-app\/v1|schemaVersion|<!doctype html>/i, `${path} must not return the manifest or SPA HTML`);
  }
});

test('manifest capability IDs equal the scopes exported by blog-oauth', async t => {
  const { request } = await navi(t);
  const manifest = await (await request(manifestPath)).json();
  const ids = manifest.capabilities.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(new Set(ids), new Set([useScope, manageScope]));
});

test('non-read methods on the manifest route keep the existing 405 behavior', async t => {
  const { request } = await navi(t);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    const response = await request(manifestPath, { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
    assert.equal((await response.json()).error.code, 'METHOD_NOT_ALLOWED');
  }
});
