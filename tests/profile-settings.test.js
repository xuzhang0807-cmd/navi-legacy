import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MESSAGES } from '../src/shared/i18n/messages.ts';

const source = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const profile = await source('src/app/layout/ProfileSettingsDialog.tsx');
const session = await source('src/features/auth/SessionProvider.tsx');

test('only the latest valid file can be confirmed, including after invalid or canceled selections', async () => {
  const { createBackupSelection } = await import('../src/app/layout/backup-selection.ts');
  const states = [];
  const select = createBackupSelection((pending, error) => states.push([pending?.fileName, error]));
  const good = new File(['{"version":2,"groups":[],"sites":[],"favorites":[]}'], 'A');
  await select(good);
  assert.equal(states.at(-1)[0], 'A');
  for (const reject of [false, true]) {
    const slow = Promise.withResolvers();
    const oldRead = select({ name: 'old', size: 20, text: () => slow.promise });
    assert.equal(states.at(-1)[0], undefined);
    await select(new File(['invalid'], 'B'));
    assert.ok(states.at(-1)[1]);
    await select(good);
    const count = states.length;
    if (reject) slow.reject(new Error()); else slow.resolve(await good.text());
    await oldRead;
    assert.equal(states.length, count);
  }
  await select(undefined);
  assert.equal(states.at(-1)[0], undefined);
  await select({ name: 'large', size: 32 * 1024 ** 2 + 1 });
  assert.match(states.at(-1)[1], /32 MiB/);
  assert.match(profile, /blob.size/);
});

test('settings save only edited fields after loading the server baseline', async () => {
  const { changedFields } = await import('../src/shared/config/changed-fields.ts');
  assert.deepEqual(changedFields({ siteName: 'new', blogUrl: null }, { siteName: 'old', blogUrl: null }), { siteName: 'new' });
  assert.deepEqual(changedFields({ blogUrl: null }, { blogUrl: 'https://example.com' }), { blogUrl: null });
  assert.match(profile, /refreshSiteConfig/);
  assert.match(profile, /!loaded/);
  assert.match(profile, /changedFields\(/);
});

test('both login entry points distinguish checking, retry and explicit unconfigured state', async () => {
  const loginDialog = await source('src/features/auth/LoginDialog.tsx');
  assert.match(profile, /SessionCheck/);
  assert.match(profile, /settings\.guestUnconfiguredHint/);
  assert.match(profile, /settings\.guestBlogHint/);
  assert.match(loginDialog, /SessionCheck/);
  assert.match(loginDialog, /auth\.blogNotConfigured/);
  assert.match(loginDialog, /auth\.blogRedirectNote/);
  for (const key of ['settings.guestUnconfiguredHint', 'auth.blogNotConfigured']) {
    assert.match(MESSAGES.zh[key], /未配置|没有配置/);
  }
  for (const key of ['settings.guestBlogHint', 'auth.blogRedirectNote']) {
    assert.match(MESSAGES.zh[key], /博客.*打不开|Xublog.*打不开/);
  }
  assert.match(session, /next.blogUnavailable/);
});

test('callback notice survives reload and retry preserves anchors without replaying the error', async () => {
  const { loginNotice, loginReturnTo } = await import('../src/features/auth/urls.ts');
  const url = new URL('https://navi.example/navigation?q=1&loginError=ACCESS_DENIED&loginScope=manage#favorites');
  assert.deepEqual(loginNotice(url), loginNotice(new URL(url.href)));
  assert.equal(loginNotice(url).manage, true);
  assert.equal(loginReturnTo(url), '/navigation?q=1#favorites');
  url.searchParams.set('loginError', 'constructor');
  assert.equal(typeof loginNotice(url).message, 'string');
  assert.doesNotMatch(loginNotice(url).message, /constructor/);
  assert.match(session, /loginReturnTo\(/);
});

test('guest login label stays visible and signed-in header retains account trigger', async () => {
  const header = await source('src/app/layout/SiteHeader.tsx');
  assert.match(header, /<span>\{t\("header\.signIn"\)\}<\/span>/);
  assert.equal(MESSAGES.zh['header.signIn'], '登录');
  assert.match(header, /profile-trigger is-signed-in/);
});

test('logout closes only on success and exposes inline retry', () => {
  assert.match(profile, /if \(await logout\(\)\) onClose\(\)/);
  assert.match(profile, /settings\.retrySignOut/);
  assert.equal(MESSAGES.zh['settings.retrySignOut'], '重试退出');
});

test('settings routes close actions through the overlay draft guard', () => {
  assert.match(profile, /dirty=\{[^}]*isDirty/);
  assert.match(profile, /busy=\{/);
  assert.match(profile, /onClick=\{requestClose\}/);
});

test('profile tab keyboard navigation and native radio groups', () => {
  for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) assert.ok(profile.includes(key));
  for (const attr of ['aria-controls', 'aria-labelledby', 'tabIndex', 'type="radio"']) assert.ok(profile.includes(attr));
  assert.doesNotMatch(profile, /role="radio"/);
});
