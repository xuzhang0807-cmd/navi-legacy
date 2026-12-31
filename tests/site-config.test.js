import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MESSAGES } from '../src/shared/i18n/messages.ts';
import { navi } from './http-fixture.js';

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('GET /api/v1/site-config returns defaults for guests with private no-store header', async t => {
  const app = await navi(t);
  const { response, data } = await app.api('/api/v1/site-config');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(data.siteName, 'KazeRush');
  assert.equal(data.siteTitle, '导航');
  assert.equal(data.siteIcon, null);
  assert.equal(data.defaultTheme, 'system');
  assert.equal(data.backgroundImage, '/backgrounds/beach.webp');
  assert.equal(data.backgroundOpacity, 1);
});

test('PATCH /api/v1/site-config enforces owner auth, origin check, validation, and persists across reopen', async t => {
  const app = await navi(t);

  // Guest cannot update
  const guestWrite = await app.api('/api/v1/site-config', {
    method: 'PATCH',
    body: { siteName: 'Hack' },
  });
  assert.equal(guestWrite.response.status, 401);

  await app.login();

  // Cross-origin rejected
  const badOrigin = await app.api('/api/v1/site-config', {
    method: 'PATCH',
    authenticated: true,
    headers: { Origin: 'https://evil.example' },
    body: { siteName: 'Cross' },
  });
  assert.equal(badOrigin.response.status, 403);

  // Validation rejections
  const invalidPayloads = [
    [{}, 'INVALID_INPUT'],
    [{ unknownField: true }, 'INVALID_INPUT'],
    [{ siteName: '   ' }, 'SITE_CONFIG_NAME_REQUIRED'],
    [{ siteTitle: '' }, 'SITE_CONFIG_TITLE_REQUIRED'],
    [{ defaultTheme: 'solarized' }, 'INVALID_THEME'],
    [{ blogUrl: 'javascript:alert(1)' }, 'URL_SCHEME_UNSUPPORTED'],
    [{ siteIcon: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }, 'ICON_FORMAT_INVALID'],
    [{ siteIcon: '/backgrounds/bad\u0007.webp' }, 'ICON_PATH_INVALID'],
    [{ backgroundImage: 'plain-text-not-an-image' }, 'BACKGROUND_IMAGE_INVALID'],
    [{ backgroundImage: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }, 'BACKGROUND_IMAGE_INVALID'],
    [{ backgroundImage: '/backgrounds/bad\u0000.webp' }, 'BACKGROUND_IMAGE_INVALID'],
    [{ backgroundImage: `data:image/png;base64,${Buffer.alloc(256 * 1024 + 1).toString('base64')}` }, 'BACKGROUND_IMAGE_TOO_LARGE'],
    [{ backgroundOpacity: 1.5 }, 'INVALID_OPACITY'],
    [{ backgroundOpacity: -0.1 }, 'INVALID_OPACITY'],
    [{ siteIcon: `data:image/png;base64,${Buffer.alloc(256 * 1024 + 1).toString('base64')}` }, 'ICON_TOO_LARGE'],
  ];
  for (const [body, code] of invalidPayloads) {
    const res = await app.api('/api/v1/site-config', { method: 'PATCH', authenticated: true, body });
    assert.equal(res.response.status, 400, `Expected 400 for ${JSON.stringify(body).slice(0, 60)}`);
    assert.equal(res.data.error.code, code, `Expected ${code} for ${JSON.stringify(body).slice(0, 60)}`);
    assert.equal(typeof res.data.error.message, 'string');
  }

  // Valid update
  const updated = await app.api('/api/v1/site-config', {
    method: 'PATCH',
    authenticated: true,
    body: {
      siteName: '再续导航',
      siteTitle: '工作台入口',
      siteDescription: '常用工具与内部服务合集',
      siteIcon: TINY_PNG,
      blogUrl: 'zxublog.com',
      defaultTheme: 'dark',
      backgroundImage: TINY_PNG,
      backgroundOpacity: 0.24,
    },
  });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.data.siteName, '再续导航');
  assert.equal(updated.data.siteTitle, '工作台入口');
  assert.equal(updated.data.siteDescription, '常用工具与内部服务合集');
  assert.equal(updated.data.siteIcon, TINY_PNG);
  assert.equal(updated.data.blogUrl, 'https://zxublog.com/');
  assert.equal(updated.data.defaultTheme, 'dark');
  assert.equal(updated.data.backgroundImage, TINY_PNG);
  assert.equal(updated.data.backgroundOpacity, 0.24);

  // Reopen SQLite and verify persistence for guests
  const reopened = await app.reopen();
  const afterReopen = await reopened.api('/api/v1/site-config');
  assert.equal(afterReopen.response.status, 200);
  assert.deepEqual(afterReopen.data, updated.data);

  // Partial update clears nullable fields
  await reopened.login();
  const cleared = await reopened.api('/api/v1/site-config', {
    method: 'PATCH',
    authenticated: true,
    body: { siteIcon: null, blogUrl: '', backgroundImage: null },
  });
  assert.equal(cleared.response.status, 200);
  assert.equal(cleared.data.siteName, '再续导航');
  assert.equal(cleared.data.siteIcon, null);
  assert.equal(cleared.data.blogUrl, null);
  assert.equal(cleared.data.backgroundImage, null);

  // Corrupted stored fields gracefully fall back to defaults without breaking valid fields
  reopened.database.prepare("UPDATE configs SET value = ? WHERE key = 'site_config'").run(JSON.stringify({
    siteName: '保留名称',
    defaultTheme: 'invalid-theme',
    backgroundImage: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    backgroundOpacity: 99,
  }));
  const recovered = await reopened.api('/api/v1/site-config');
  assert.equal(recovered.response.status, 200);
  assert.equal(recovered.data.siteName, '保留名称');
  assert.equal(recovered.data.defaultTheme, 'system');
  assert.equal(recovered.data.backgroundImage, '/backgrounds/beach.webp');
  assert.equal(recovered.data.backgroundOpacity, 1);
});

test('SiteHeader opens ProfileSettingsDialog and excludes password login inputs', async () => {
  const [header, dialog, searchForm, navCard] = await Promise.all([
    readFile(new URL('../src/app/layout/SiteHeader.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/app/layout/ProfileSettingsDialog.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/search/SearchForm.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/navigation/NavCard.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(header, /ProfileSettingsDialog/);
  assert.match(header, /LocaleMenu/);
  assert.match(header, /header\.settings/);
  assert.match(dialog, /settings\.title/);
  assert.match(dialog, /settings\.tabPreferences/);
  assert.match(dialog, /settings\.tabSite/);
  assert.match(dialog, /settings\.bgLabel/);
  assert.match(dialog, /settings\.signInWithBlog/);
  assert.equal(MESSAGES.zh['header.settings'], '个人配置');
  assert.equal(MESSAGES.zh['settings.title'], '个人与站点配置');
  assert.equal(MESSAGES.zh['settings.tabPreferences'], '外观与偏好');
  assert.equal(MESSAGES.zh['settings.tabSite'], '站点配置');
  assert.equal(MESSAGES.zh['settings.bgLabel'], '场景背景');
  assert.equal(MESSAGES.zh['settings.signInWithBlog'], '使用 Xublog 登录');
  assert.match(searchForm, /EngineLogo/);
  assert.match(searchForm, /formatSearchDate/);
  assert.doesNotMatch(searchForm, /EnginePoster|search-engine-pill/);
  assert.match(navCard, /launchCard/);
  assert.doesNotMatch(navCard, /nav-card-chroma|--rx/);
  assert.equal(/type=["']password["']|loginWithPassword|\/auth\/login/.test(dialog), false);
});

test('built-in four scene wallpapers exist in src/public/backgrounds', async () => {
  for (const name of ['beach.webp', 'cosmos.webp', 'portrait.webp', 'supercar.webp']) {
    const file = await readFile(new URL(`../src/public/backgrounds/${name}`, import.meta.url));
    assert.ok(file.length > 50_000, `Expected high-detail wallpaper for ${name}`);
  }
});
