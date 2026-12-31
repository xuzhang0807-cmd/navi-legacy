import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { readConfig } from '../server/config.js';
import { deduplicateNewsItems } from '../server/services/news-dedup.js';
import { navi } from './http-fixture.js';

const apiPath = '/api/v1/news';
const epoch = Date.parse('2026-12-31T10:00:00Z');
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const iso = value => new Date(value).toISOString();
const sources = [
  { id: 'linuxdo-news', name: 'Linux DO 资讯' },
  { id: 'rss-nodeseek', name: 'NodeSeek' },
  { id: 'rss-x-example', name: 'X 示例' },
  { id: 'optional', name: '待启用来源' },
];

function item(id, time, fields = {}) {
  return {
    id, source_id: 'linuxdo-news', title: `条目 ${id}`, summary: '',
    url: `https://example.test/${id}`, url_key: '', title_key: '',
    category: 'news', kind: 'info', ai_quality: 4, obtain: 'free',
    published_at: iso(time), first_seen_at: iso(time + 1000), ...fields,
  };
}

async function newsApp(t, options = {}) {
  const { items = [], env, ...extra } = options;
  const radar = { now: epoch, items, calls: [], intercept: () => null };
  const fetch = async (url, { signal }) => {
    const request = { path: url.pathname, query: url.searchParams, signal };
    radar.calls.push(request);
    const override = await radar.intercept(request);
    if (override) return override;
    if (url.pathname === '/api/sources') return Response.json({ sources });
    if (url.pathname === '/api/items') {
      const since = Date.parse(url.searchParams.get('since'));
      const offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      const time = row => Date.parse(row.published_at ?? row.first_seen_at);
      const matches = radar.items.filter(row => time(row) >= since).sort((a, b) => time(a) - time(b));
      return Response.json({ total: matches.length, offset, limit, items: matches.slice(offset, offset + limit) });
    }
    if (url.pathname === '/api/taxonomy') {
      return Response.json({
        categories: [
          { key: 'ai', label: 'AI 额度' },
          { key: 'finance', label: '经济/商业' },
          { key: 'tech', label: '科技动态' },
          { key: 'trade', label: '二手与交易' },
          { key: 'other', label: '其它' },
          { key: 'noise', label: '噪音' },
        ],
        groups: [{ key: 'freebie', label: '福利与交易', categories: ['ai', 'trade'] }],
      });
    }
    if (url.pathname === '/api/stats') {
      return Response.json({ totals: { last24h: 21, total: 9000 }, byCategory: [{ category: 'ai', n: 18 }] });
    }
    throw new Error('Unexpected radar request');
  };
  const app = await navi(t, {
    env: { NEWS_RADAR_URL: 'http://radar.example.test', NEWS_RADAR_PUBLIC_URL: 'https://radar.example.test/board', ...env },
    now: () => radar.now, fetch, ...extra,
  });
  return { app, radar };
}

function expectError(result, status, code) {
  assert.equal(result.response.status, status);
  assert.equal(result.data.error?.code, code);
}

function blogSession(database, subject, name = '同名账号') {
  const session = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(session).digest('hex');
  database.prepare(`
    INSERT INTO sessions (id_hash, method, user_name, role, expires_at, subject, refresh_token, verified_at)
    VALUES (?, 'blog', ?, 'viewer', ?, ?, ?, ?)
  `).run(hash, name, epoch + day, subject, 'unused-fixture', epoch);
  return { Cookie: `navi_session=${session}` };
}

test('news pulls only overlapping items, retires reclassified or withdrawn entries, and preserves the cache offline', async t => {
  const { app, radar } = await newsApp(t, {
    items: [item(1, epoch - hour), item(2, epoch - hour), item(3, epoch - 3 * hour), item(4, epoch - hour)],
  });
  await app.login();
  const daily = async () => (await app.api(apiPath, { authenticated: true })).data;
  assert.deepEqual(await daily(), {
    updatedAt: null, stale: true, nextSyncAt: null, radarUrl: 'https://radar.example.test/board',
    columns: ['free', 'deal', 'open', 'dev', 'x', 'news'], categories: [], focus: [], items: [],
  });
  assert.equal(await app.newsSync.sync(), true);
  assert.deepEqual(radar.calls.find(call => call.path === '/api/items').query.toString(),
    new URLSearchParams({ since: iso(epoch - 2 * day), sort: 'oldest', merge: 0, limit: 200, offset: 0 }).toString());
  assert.deepEqual((await daily()).items.map(row => row.id), [4, 2, 1, 3]);

  radar.now += 5 * minute;
  radar.items = [
    item(1, epoch - hour, { title: '分类已更新', kind: 'freebie', ai: { reason: '来自 AI 的理由' } }),
    item(2, epoch - hour, { kind: 'noise' }),
    item(5, radar.now - 1000, { kind: 'deal' }),
  ];
  assert.equal(await app.newsSync.sync(), true);
  assert.equal(radar.calls.at(-1).query.get('since'), iso(epoch - 2 * hour));
  const current = await daily();
  assert.equal(current.updatedAt, iso(radar.now));
  assert.equal(current.stale, false);
  assert.deepEqual(current.items.map(({ id, section, note }) => [id, section, note]), [
    [5, 'deal', ''], [1, 'free', '来自 AI 的理由'], [3, 'news', ''],
  ]);

  radar.now += 15 * minute;
  radar.intercept = () => new Response(null, { status: 502 });
  assert.equal(await app.newsSync.sync(), false);
  assert.equal((await daily()).stale, false);
  radar.now += 1;
  assert.deepEqual(await daily(), { ...current, stale: true });
  assert.equal((await app.api('/healthz')).response.status, 200);

  radar.intercept = () => null;
  radar.now = epoch + hour;
  assert.equal(await app.newsSync.sync(), true);
  assert.equal(radar.calls.at(-1).query.get('since'), iso(radar.now - 2 * day));
  assert.deepEqual((await daily()).items.map(row => row.id), [5, 1]);
  assert.equal(app.database.prepare('SELECT count(*) AS n FROM news_items WHERE id IN (3, 4)').get().n, 0);
});

test('full sync reaches the end while new radar rows keep increasing the total', async t => {
  const { app, radar } = await newsApp(t, {
    items: Array.from({ length: 405 }, (_, index) => item(index + 1, epoch - hour + index)),
  });
  radar.intercept = ({ path, query }) => {
    if (path === '/api/items' && Number(query.get('offset')) > 0) {
      radar.items.push(item(radar.items.length + 1, epoch - minute + radar.items.length));
    }
    return null;
  };
  assert.equal(await app.newsSync.sync(), true);
  assert.equal(radar.items.length, 407);
  assert.deepEqual(app.database.prepare('SELECT id FROM news_items ORDER BY id').all().map(row => row.id),
    radar.items.map(row => row.id));
  assert.equal(radar.calls.filter(call => call.path === '/api/items' && call.query.get('offset') === '0').length, 1);
});

test('full sync recovers late arrivals behind the current offset', async t => {
  const { app, radar } = await newsApp(t, {
    items: Array.from({ length: 405 }, (_, index) => item(index + 1, epoch - hour + index)),
  });
  let changed = false;
  radar.intercept = ({ path, query }) => {
    if (path === '/api/items' && Number(query.get('offset')) > 0 && !changed) {
      changed = true;
      radar.items.push(item(501, epoch - hour - 1), item(502, epoch - minute));
    }
    return null;
  };
  assert.equal(await app.newsSync.sync(), true);
  assert.deepEqual(app.database.prepare('SELECT id FROM news_items ORDER BY id').all().map(row => row.id),
    [...Array.from({ length: 405 }, (_, index) => index + 1), 501, 502]);
  const starts = radar.calls.filter(call => call.path === '/api/items' && call.query.get('offset') === '0');
  assert.equal(starts.length, 2, 'the second scan recovered the newly published older item');
});

test('deleted radar rows cannot shift pagination past unseen items or trigger removal from an unstable scan', async t => {
  for (const removedCount of [3, 35]) {
    await t.test(`${removedCount} radar rows disappear between pages`, async t => {
      const original = Array.from({ length: 405 }, (_, index) => item(index + 1, epoch - hour + index));
      const { app, radar } = await newsApp(t, { items: original });
      assert.equal(await app.newsSync.sync(), true);
      radar.now += hour;
      radar.items = [...original, ...Array.from({ length: 40 }, (_, index) => item(501 + index, epoch - hour + 165 + index))];
      let changed = false;
      radar.intercept = ({ path, query }) => {
        if (path === '/api/items' && Number(query.get('offset')) > 0 && !changed) {
          changed = true;
          radar.items = radar.items.filter(row => row.id > removedCount);
        }
        return null;
      };
      assert.equal(await app.newsSync.sync(), true);
      const savedIds = () => app.database.prepare('SELECT id FROM news_items ORDER BY id').all().map(row => row.id);
      assert.deepEqual(savedIds(), [...original.map(row => row.id), ...Array.from({ length: 40 }, (_, index) => 501 + index)]);

      radar.now += hour;
      assert.equal(await app.newsSync.sync(), true);
      assert.deepEqual(savedIds(), radar.items.map(row => row.id));
    });
  }
});

test('sync rejects incomplete pagination and oversized responses without committing part of a radar snapshot', async t => {
  const { app, radar } = await newsApp(t, { items: [item(1, epoch - minute)] });
  await app.login();
  assert.equal(await app.newsSync.sync(), true);
  radar.now += 5 * minute;
  radar.items = Array.from({ length: 201 }, (_, index) => item(index + 1, epoch + index * 1000, { title: `更新 ${index}` }));
  radar.intercept = ({ query }) => Number(query.get('offset')) > 0
    ? Response.json({ total: 201, offset: Number(query.get('offset')), items: [] }) : null;
  assert.equal(await app.newsSync.sync(), false);
  assert.ok(Number(radar.calls.at(-1).query.get('offset')) > 0);
  assert.equal(app.database.prepare('SELECT count(*) AS n FROM news_items').get().n, 1);
  assert.equal(app.database.prepare('SELECT title FROM news_items WHERE id = 1').get().title, '条目 1');

  radar.intercept = () => new Response(new Uint8Array(4 * 1024 * 1024 + 1));
  assert.equal(await app.newsSync.sync(), false);
  const state = app.database.prepare('SELECT last_error, last_success_at FROM news_sync_state').get();
  assert.equal(state.last_error, 'RESPONSE_TOO_LARGE');
  assert.equal(state.last_success_at, epoch);
  radar.intercept = () => null;
  assert.equal(await app.newsSync.sync(), true);
  assert.equal(app.database.prepare('SELECT count(*) AS n FROM news_items').get().n, 201);
});

test('the scheduler coalesces concurrent syncs, aborts a pending request on stop and enforces the request deadline', async t => {
  const { app, radar } = await newsApp(t, { newsTimeoutMs: 20 });
  radar.intercept = ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  app.newsSync.start();
  const first = app.newsSync.sync();
  assert.equal(app.newsSync.sync(), first);
  assert.equal(radar.calls.length, 1);
  assert.equal(app.newsSync.nextSyncAt, epoch + 5 * minute);
  app.newsSync.stop();
  assert.equal(app.newsSync.nextSyncAt, null);
  assert.equal(await first, false);
  assert.equal(radar.calls[0].signal.aborted, true);
  assert.equal(app.database.prepare('SELECT last_attempt_at FROM news_sync_state').get().last_attempt_at, null);

  // Node's deadline timer is unref'ed. Keep the test alive while the simulated request waits for it.
  const keepAlive = setTimeout(() => {}, 2000);
  try {
    assert.equal(await app.newsSync.sync(), false);
    assert.equal(app.database.prepare('SELECT last_error FROM news_sync_state').get().last_error, 'TIMEOUT');
  } finally {
    clearTimeout(keepAlive);
  }
});

test('edition applies the new default score, covers all six sections and serves only the last 24 hours', async t => {
  const { app, radar } = await newsApp(t, { items: [
    item(1, epoch - 20 * minute, { kind: 'freebie', ai_quality: 5, expires_at: iso(epoch + 3 * day), image_url: 'https://example.test/image.png' }),
    item(2, epoch - 25 * minute, { kind: 'freebie', ai_quality: 5, expires_at: iso(epoch + 11 * day) }),
    item(3, epoch - 12 * minute, { kind: 'deal', ai_quality: 5, expires_at: iso(epoch + 10 * day) }),
    item(4, epoch - 11 * minute, { kind: 'opensource', ai_quality: 4, expires_at: iso(epoch + 3 * day) }),
    item(5, epoch - 13 * minute, { category: 'security', ai_quality: 4 }),
    item(6, epoch - 2 * minute, { source_id: 'rss-x-example', ai_quality: null, title: '一条足够长的独立消息用来验证分栏', kind: 'freebie' }),
    item(7, epoch - 9 * minute, { published_at: null, ai_quality: 4, image_url: 'data:,unsafe-for-news' }),
    item(8, epoch - 2 * day + hour, { category: 'ai', ai_quality: 5 }),
    item(9, epoch, { source_id: 'rss-x-example', title: 'RT 一条足够长的转发用于验证' }),
    item(10, epoch, { source_id: 'rss-x-example', title: '太短' }),
    item(11, epoch, { category: 'trade' }), item(12, epoch, { category: 'carpool' }),
    item(13, epoch, { ai_quality: 3 }), item(14, epoch, { source_id: 'optional' }),
    item(15, epoch, { url: 'ftp://example.test/news' }), item(16, epoch - 2 * day - 1),
    item(17, epoch, { category: 'ＴＲＡＤＥ' }), item(18, epoch - day, { category: 'ai' }),
    item(19, epoch - day - 1, { category: 'ai' }),
  ] });
  await app.login();
  assert.equal(await app.newsSync.sync(), true);
  const { response, data } = await app.api(apiPath, { authenticated: true });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(data.items.map(({ id, section }) => [id, section]), [
    [6, 'x'], [7, 'news'], [4, 'open'], [3, 'deal'], [5, 'dev'], [1, 'free'], [2, 'free'], [18, 'dev'],
  ]);
  assert.deepEqual((await app.api(`${apiPath}/list?section=dev`, { authenticated: true })).data.items.map(row => row.id),
    [5, 18, 19, 8]);
  const result = id => data.items.find(row => row.id === id);
  assert.equal(result(1).source, 'Linux DO 资讯');
  assert.equal(result(1).dueAt, iso(epoch + 3 * day));
  assert.equal(result(1).hasImage, true);
  assert.equal(result(2).dueAt, null);
  assert.equal(result(3).dueAt, iso(epoch + 10 * day));
  assert.equal(result(4).dueAt, null);
  assert.equal(result(7).publishedAt, result(7).firstSeenAt);
  assert.equal(result(7).hasImage, false);
  radar.now++;
  assert.ok(!(await app.api(apiPath, { authenticated: true })).data.items.some(row => row.id === 18));
});

test('focus ranks by distinct sources, then score and time, with a maximum of two per section', async t => {
  const reporters = ['linuxdo-news', 'rss-nodeseek', 'rss-deepflood', 'rss-tmtpost'];
  const reports = (id, title, age, sources, fields) => sources.map((source_id, index) =>
    item(id + index, epoch - age * minute + index, { ...fields, source_id, title, title_key: title }));
  const { app } = await newsApp(t, { items: [
    ...reports(100, '事件甲', 120, reporters, { category: 'ai' }),
    ...reports(200, '事件乙', 110, reporters.slice(0, 3), { category: 'ai', ai_quality: 5 }),
    ...reports(300, '事件丙', 1, reporters.slice(0, 3), { category: 'ai' }),
    ...reports(400, '事件丁', 50, reporters.slice(0, 2), { kind: 'freebie' }),
    item(402, epoch - 51 * minute, { category: 'ai', title: '事件丁', title_key: '事件丁' }),
    ...reports(500, '事件戊', 40, reporters.slice(0, 2), { kind: 'deal' }),
    ...reports(600, '事件己', 30, reporters.slice(0, 2), { kind: 'opensource' }),
    ...reports(700, '事件庚', 60, reporters.slice(0, 2), {}),
    ...reports(800, '事件辛', 4, Array(6).fill(reporters[0]), { ai_quality: 5 }),
  ] });
  await app.login();
  assert.equal(await app.newsSync.sync(), true);
  const { data } = await app.api(apiPath, { authenticated: true });
  assert.deepEqual(data.items.map(row => row.id), [300, 800, 600, 500, 400, 700, 200, 100]);
  assert.deepEqual(data.focus, [600, 500, 400, 200, 100]);
  assert.ok(data.items.every(row => !Object.hasOwn(row, 'sourceCount')));
  assert.deepEqual((await app.api(`${apiPath}/list?section=free`, { authenticated: true })).data.items.map(row => row.id), [400]);
});

test('deduplication follows canonical links, URL and title keys and recognizes sample event paraphrases', () => {
  const titles = [
    ['qwen', 'Qwen-Audio-4-Live / Qwen-Audio-4-TTS / Qwen-Audio-4-ASR'],
    ['qwen', '千问发布 Qwen-Audio-4 系列语音模型，含 Live、TTS、ASR 三款'],
    ['qwen', '千问发布 Qwen-Audio-4 系列语音模型，含 Live、TTS、ASR 三款'],
    ['grok', '马斯克：新模型将被命名为 Grok5。'],
    ['grok', '马斯克宣布新一代模型定名 Grok 5，已向特定客户开放测试'],
    ['grok', '马斯克称新 Grok 模型部分基准超过所有公开前沿模型，命名为 Grok 5'],
    ['grok', '埃隆 · 马斯克：SpaceXSI 下代模型为 Grok 5，（部分）测试表现超越所有已公开发布前沿模型'],
    ['grok', '震惊瘫坐！ Grok 5 灰测实测，Claude 指纹？'],
    ['grok', '马斯克：我们已经向部分用户开放了 Grok 5的使用权限！'],
    ['workbuddy', 'workbuddy国内版，限免ds flash和glm flash模型'],
    ['workbuddy', '【快讯】workbuddy限免模型增加，12月1日–1月31日，Hy、DeepSeek、GLM 最新 Flash 模型限时免费随心用'],
    ['workbuddy', 'workbuddy中三个Flash模型限免了，速蹬！'],
    ['workbuddy', '国内Workbuddy的deepseek、hy4.1f、glm-5.3f开启限时免费，半个月-1个月'],
    ['workbuddy', 'workbuddy cn deepseek-v4.1f 26.12.31-27.1.14每日免费额度限免'],
    ['adaption', '白嫖 1,250 Credits！利用 New API 协议转换，将 Adaption 接入 Kiss Translator 实现 AI 整页翻译'],
    ['adaption', 'Adaption Labs注册送1000 credits，免绑卡，可调DeepSeek/GLM API'],
    ['adaption', 'Adaption Labs — 现在注册送 $1250 开源模型 API 额度，无需绑卡'],
    ['distinct', 'WorkBuddy 与 Midasbuy 举办 Mira 造型挑战，优胜者可获 credits 和礼品卡'],
    ['distinct', '马斯克宣布新一代模型定名 Grok 6，已向特定客户开放测试'],
    ['similar', '旧城蒸汽机展览本周六开放预约参观'],
    ['similar', '旧城蒸汽机展览本周六开放预约参观啦'],
    ['workbuddy', 'workbuddy 国内版本的 dsv4.1f 也免费半个月了'],
  ];
  const raw = (id, title, group, extra = {}) => ({
    id, title, group, quality: 3, sourceId: 'source-a', publishedAt: epoch - id * minute, firstSeenAt: epoch - id * minute,
    url: `https://example.test/${id}`, urlKey: '', titleKey: '', canonicalId: null, ...extra,
  });
  const rows = titles.map(([group, title], index) => raw(index + 1, title, group));
  rows.push(
    raw(100, '首份报道', 'keys', { quality: 5, urlKey: 'shared-url' }),
    raw(101, '第二份消息', 'keys', { sourceId: 'source-b', canonicalId: 100, titleKey: 'same-title' }),
    raw(102, '补充信息', 'keys', { sourceId: 'source-c', titleKey: 'same-title' }),
    raw(103, '消息概述', 'keys', { urlKey: 'shared-url', quality: 4 }),
  );
  const deduplicated = deduplicateNewsItems(rows, { countSources: true });
  const groups = deduplicated.reduce((out, row) => ({ ...out, [row.group]: [...(out[row.group] ?? []), row.id] }), {});
  assert.deepEqual(groups, {
    qwen: [3], grok: [9], workbuddy: [22], adaption: [17], distinct: [18, 19], similar: [21], keys: [100],
  });
  assert.equal(deduplicated.find(row => row.id === 100).sourceCount, 3);
  assert.equal(deduplicated.find(row => row.id === 21).sourceCount, 1);
});

test('news authorization, stable account-scoped watches, settings validation and navigation-only export', async t => {
  const { app } = await newsApp(t, {
    env: { BLOG_OAUTH_ISSUER: 'https://blog.example.test', BLOG_OAUTH_CLIENT_ID: 'fixture-client',
      BLOG_OAUTH_CLIENT_SECRET: 'fixture-blog-client-secret-longer-than-32' },
    items: [item(1, epoch - minute), item(2, epoch - minute, { source_id: 'optional', ai_quality: 5, title: '<b>第三方文字</b>' }),
      item(3, epoch - minute, { source_id: 'optional', ai_quality: 5, ai: { reason: '含 SPAＭ 的理由' } }),
      item(4, epoch - minute, { source_id: 'optional', ai_quality: null }),
      item(5, epoch - minute, { source_id: 'optional', ai_quality: 3 })],
  });
  for (const suffix of ['', '/list?section=free', '/radar', '/watch', '/columns', '/settings']) {
    expectError(await app.api(apiPath + suffix), 401, 'UNAUTHENTICATED');
  }
  assert.equal((await app.api('/news')).response.status, 200);
  assert.equal(await app.newsSync.sync(), true);
  const firstDevice = blogSession(app.database, 'account-a');
  const secondDevice = blogSession(app.database, 'account-a', '改过的昵称');
  const otherAccount = blogSession(app.database, 'account-b');
  const empty = { selected: [], custom: [] };
  const saved = { selected: ['最新', 'Codex'], custom: ['值得读'] };
  const putWatch = (body, headers = firstDevice) => app.api(`${apiPath}/watch`, { method: 'PUT', body, headers });
  assert.deepEqual((await app.api(`${apiPath}/watch`, { headers: firstDevice })).data, empty);
  assert.deepEqual((await putWatch({ selected: [' 最新 ', 'Codex', '最新'], custom: [' 值得读 '] })).data, saved);
  assert.deepEqual((await app.api(`${apiPath}/watch`, { headers: secondDevice })).data, saved);
  assert.deepEqual((await app.api(`${apiPath}/watch`, { headers: otherAccount })).data, empty);
  expectError(await putWatch(saved, { ...firstDevice, Origin: 'https://other.example.test' }), 403, 'ORIGIN_FORBIDDEN');
  for (const invalid of [null, { selected: [] }, { ...saved, accountKey: 'account-b' },
    { ...saved, custom: ['   '] }, { ...saved, custom: ['字'.repeat(17)] },
    { ...saved, selected: Array.from({ length: 21 }, (_, index) => `${index}`) }, { ...saved, selected: [1] }]) {
    expectError(await putWatch(invalid), 400, 'INVALID_NEWS_WATCH');
  }

  const settingsPath = `${apiPath}/settings`;
  const settings = { enabledSources: ['optional'], minQuality: 3, blockWords: ['spam'], blockCategories: [] };
  const initial = await app.api(settingsPath, { headers: firstDevice });
  assert.deepEqual(initial.data, { sources: sources.map(source => ({ ...source, enabled: source.id !== 'optional' })),
    minQuality: 4, blockWords: [], blockCategories: ['trade', 'carpool'] });
  expectError(await app.api(settingsPath, { method: 'PUT', body: settings, headers: firstDevice }), 403, 'FORBIDDEN');
  await app.login();
  assert.deepEqual((await app.api(`${apiPath}/watch`, { authenticated: true })).data, empty);
  const putSettings = body => app.api(settingsPath, { method: 'PUT', body, authenticated: true });
  for (const invalid of [{ ...settings, enabledSources: ['unknown'] }, { ...settings, minQuality: 6 },
    { ...settings, minQuality: '3' }, { ...settings, blockWords: [null] }, { ...settings, sources }]) {
    expectError(await putSettings(invalid), 400, 'INVALID_NEWS_SETTINGS');
  }
  assert.equal((await putSettings(settings)).response.status, 200);
  const ordered = await app.api(apiPath, { headers: firstDevice });
  assert.deepEqual(ordered.data.items.map(row => [row.id, row.title]), [[5, '条目 5'], [2, '<b>第三方文字</b>']]);
  const restarted = await app.reopen();
  assert.deepEqual((await restarted.api(`${apiPath}/watch`, { headers: secondDevice })).data, saved);
  assert.equal((await restarted.api(settingsPath, { headers: firstDevice })).data.minQuality, 3);
  assert.deepEqual((await restarted.api(`${apiPath}/list?section=news`, { headers: firstDevice })).data.items.map(row => row.id), [5, 2]);
  const backup = await app.api('/api/v1/export', { authenticated: true });
  assert.equal(backup.response.status, 200);
  assert.doesNotMatch(JSON.stringify(backup.data), /值得读|第三方文字|news_(settings|watch|items)/);
  assert.equal((await putSettings({ ...settings, minQuality: 0 })).response.status, 200);
  assert.deepEqual((await app.api(apiPath, { headers: firstDevice })).data.items.map(row => row.id), [5, 4, 2]);
});

test('unconfigured news returns NEWS_UNAVAILABLE for signed-in users and rejects unsafe URL configuration', async t => {
  const app = await navi(t);
  await app.login();
  for (const suffix of ['', '/list?section=free', '/radar', '/watch', '/columns', '/settings']) {
    expectError(await app.api(apiPath + suffix, { authenticated: true }), 503, 'NEWS_UNAVAILABLE');
  }
  expectError(await app.api(`${apiPath}/columns`, {
    method: 'PUT', body: { columns: ['free', 'deal', 'open', 'dev', 'x', 'news'] }, authenticated: true,
  }), 503, 'NEWS_UNAVAILABLE');
  expectError(await app.api(`${apiPath}/watch`, {
    method: 'PUT', body: { selected: [], custom: [] }, authenticated: true,
  }), 503, 'NEWS_UNAVAILABLE');
  assert.throws(() => readConfig({ NEWS_RADAR_URL: 'file:///tmp/radar' }), /NEWS_RADAR_URL/);
  assert.throws(() => readConfig({ NEWS_RADAR_PUBLIC_URL: 'data:,unexpected' }), /NEWS_RADAR_PUBLIC_URL/);
});

test('the daily cap and cursor pagination preserve timestamp ties and reach the 7-day retention boundary', async t => {
  const { app, radar } = await newsApp(t);
  radar.now = epoch - 6 * day;
  radar.items = [item(901, epoch - 7 * day, { kind: 'freebie' }), item(902, epoch - 7 * day - 1, { kind: 'freebie' })];
  assert.equal(await app.newsSync.sync(), true);
  radar.now = epoch;
  radar.items = [item(903, epoch - 2 * day, { kind: 'freebie' })];
  assert.equal(await app.newsSync.sync(), true);
  radar.now = epoch;
  radar.items = Array.from({ length: 615 }, (_, index) => item(index + 1, epoch - minute, { kind: 'freebie' }));
  assert.equal(await app.newsSync.sync(), true);
  await app.login();
  const daily = await app.api(apiPath, { authenticated: true });
  assert.deepEqual(daily.data.items.map(row => row.id), Array.from({ length: 600 }, (_, index) => 615 - index));
  const list = params => app.api(`${apiPath}/list?${new URLSearchParams(params)}`, { authenticated: true });
  assert.equal((await list({ section: 'free' })).data.items.length, 50);
  expectError(await list({ section: 'bad' }), 400, 'INVALID_NEWS_SECTION');
  expectError(await list({ section: 'free', before: 'broken' }), 400, 'INVALID_INPUT');
  expectError(await list({ section: 'free', limit: '0' }), 400, 'INVALID_INPUT');
  const ids = [];
  let before;
  do {
    const result = await list({ section: 'free', limit: '150', ...(before ? { before } : {}) });
    assert.equal(result.response.status, 200);
    assert.equal(result.data.total, 617);
    assert.ok(result.data.items.length <= 100);
    ids.push(...result.data.items.map(row => row.id));
    before = result.data.next;
  } while (before);
  assert.deepEqual(ids, [...Array.from({ length: 615 }, (_, index) => 615 - index), 903, 901]);
  assert.equal(app.database.prepare('SELECT id FROM news_items WHERE id = 902').get(), undefined);
  radar.now++;
  assert.equal((await list({ section: 'free' })).data.total, 616);
  assert.deepEqual((await list({ section: 'dev' })).data, { items: [], next: null, total: 0 });
});

test('radar overview includes uncounted categories and caches the 24-hour result across requests, outages and restarts', async t => {
  const { app, radar } = await newsApp(t);
  await app.login();
  const get = () => app.api(`${apiPath}/radar`, { authenticated: true });
  const [first, second] = await Promise.all([get(), get()]);
  assert.equal(first.response.status, 200);
  assert.equal(first.data.total, 21);
  assert.equal(first.data.updatedAt, iso(epoch));
  assert.deepEqual(second.data, first.data);
  assert.deepEqual(first.data.groups, [{ key: 'freebie', label: '福利与交易', categories: [
    { key: 'ai', label: 'AI 额度', count: 18, url: 'https://radar.example.test/board/?preset=all&category=ai' },
    { key: 'trade', label: '二手与交易', count: 0, url: 'https://radar.example.test/board/?preset=all&category=trade' },
  ] }]);
  assert.deepEqual(radar.calls.map(call => call.path), ['/api/taxonomy', '/api/stats']);
  assert.equal(radar.calls[1].query.get('since'), iso(epoch - day));
  radar.now += 5 * minute - 1;
  assert.deepEqual((await get()).data, first.data);
  assert.equal(radar.calls.length, 2);

  radar.now++;
  radar.intercept = () => new Response(null, { status: 503 });
  assert.deepEqual((await get()).data, first.data);
  assert.deepEqual((await get()).data, first.data);
  assert.equal(radar.calls.length, 4);
  const reopened = await app.reopen({ NEWS_RADAR_PUBLIC_URL: '' });
  await reopened.login();
  const previous = await reopened.api(`${apiPath}/radar`, { authenticated: true });
  assert.equal(previous.data.total, 21);
  assert.equal(previous.data.updatedAt, iso(epoch));
  assert.deepEqual(previous.data.groups[0].categories.map(category => category.url), [null, null]);

  radar.now += 5 * minute;
  radar.intercept = () => null;
  assert.equal((await get()).data.updatedAt, iso(radar.now));
  const { app: fresh, radar: freshRadar } = await newsApp(t);
  freshRadar.intercept = () => new Response(null, { status: 503 });
  await fresh.login();
  expectError(await fresh.api(`${apiPath}/radar`, { authenticated: true }), 503, 'NEWS_UNAVAILABLE');
});

test('non-admin members never receive radarUrl and receive 403 on /news/radar while admins get both', async t => {
  const { app } = await newsApp(t, {
    env: {
      BLOG_OAUTH_ISSUER: 'https://blog.example.test',
      BLOG_OAUTH_CLIENT_ID: 'fixture-client',
      BLOG_OAUTH_CLIENT_SECRET: 'fixture-blog-client-secret-longer-than-32',
    },
    items: [item(1, epoch - minute, { category: 'ai', kind: 'freebie' })],
  });
  assert.equal(await app.newsSync.sync(), true);

  const memberHeaders = blogSession(app.database, 'member-no-radar', '普通成员');
  const memberDaily = await app.api(apiPath, { headers: memberHeaders });
  assert.equal(memberDaily.response.status, 200);
  assert.equal(Object.hasOwn(memberDaily.data, 'radarUrl'), false);
  assert.equal(memberDaily.data.radarUrl, undefined);
  assert.equal(memberDaily.data.items[0].category, 'ai');
  expectError(await app.api(`${apiPath}/radar`, { headers: memberHeaders }), 403, 'FORBIDDEN');

  await app.login();
  const adminDaily = await app.api(apiPath, { authenticated: true });
  assert.equal(adminDaily.response.status, 200);
  assert.equal(adminDaily.data.radarUrl, 'https://radar.example.test/board');
  const adminRadar = await app.api(`${apiPath}/radar`, { authenticated: true });
  assert.equal(adminRadar.response.status, 200);
  assert.equal(adminRadar.data.total, 21);
});

test('per-account custom 6 columns validate inputs, isolate accounts, backfill blocked categories, and align list total/pagination with deduplication', async t => {
  const { app } = await newsApp(t, {
    env: {
      BLOG_OAUTH_ISSUER: 'https://blog.example.test',
      BLOG_OAUTH_CLIENT_ID: 'fixture-client',
      BLOG_OAUTH_CLIENT_SECRET: 'fixture-blog-client-secret-longer-than-32',
    },
    items: [
      item(1, epoch - 10 * minute, { category: 'finance', kind: 'info' }),
      item(2, epoch - 20 * minute, { category: 'finance', kind: 'freebie' }),
      item(3, epoch - 30 * minute, { category: 'tech', kind: 'info' }),
      item(4, epoch - 40 * minute, { category: 'news', kind: 'info' }),
      item(5, epoch - 50 * minute, { category: 'ai', kind: 'freebie' }),
      item(6, epoch - 60 * minute, { source_id: 'rss-x-example', category: 'finance', ai_quality: null, title: '一条关于财经的 X 平台动态消息' }),
      item(7, epoch - 2 * day + hour, { category: 'finance', kind: 'info' }),
      item(8, epoch - 2 * day + 2 * hour, { category: 'news', kind: 'info' }),
      item(9, epoch - 2 * day + 3 * hour, { category: 'ai', kind: 'freebie' }),
    ],
  });
  assert.equal(await app.newsSync.sync(), true);

  const userA = blogSession(app.database, 'user-cols-a', '小林');
  const userADevice2 = blogSession(app.database, 'user-cols-a', '小林改名');
  const userB = blogSession(app.database, 'user-cols-b', '小王');

  // Available categories exclude blocked (trade), other, and noise
  const initialDailyA = await app.api(apiPath, { headers: userA });
  assert.deepEqual(initialDailyA.data.columns, ['free', 'deal', 'open', 'dev', 'x', 'news']);
  assert.deepEqual(initialDailyA.data.categories, [
    { key: 'ai', label: 'AI 额度' },
    { key: 'finance', label: '经济/商业' },
    { key: 'tech', label: '科技动态' },
  ]);
  assert.equal(initialDailyA.data.items.find(row => row.id === 1).category, 'finance');

  // Invalid column saves return 400 INVALID_NEWS_COLUMNS
  const putCols = (body, headers = userA) => app.api(`${apiPath}/columns`, { method: 'PUT', body, headers });
  for (const invalid of [
    null,
    {},
    { columns: ['free', 'deal', 'open', 'dev', 'x'] }, // only 5
    { columns: ['free', 'deal', 'open', 'dev', 'x', 'news', 'c-ai'] }, // 7
    { columns: ['free', 'free', 'open', 'dev', 'x', 'news'] }, // duplicate
    { columns: ['c-trade', 'deal', 'open', 'dev', 'x', 'news'] }, // admin-blocked
    { columns: ['c-other', 'deal', 'open', 'dev', 'x', 'news'] }, // excluded other
    { columns: ['c-noise', 'deal', 'open', 'dev', 'x', 'news'] }, // excluded noise
    { columns: ['c-unknown', 'deal', 'open', 'dev', 'x', 'news'] }, // unknown
    { columns: ['free', 'deal', 'open', 'dev', 'x', 123] }, // wrong type
    { columns: ['free', 'deal', 'open', 'dev', 'x', 'news'], extra: true }, // unexpected field
  ]) {
    expectError(await putCols(invalid), 400, 'INVALID_NEWS_COLUMNS');
  }
  expectError(await putCols({ columns: ['free', 'deal', 'open', 'dev', 'x', 'news'] }, { ...userA, Origin: 'https://evil.example' }), 403, 'ORIGIN_FORBIDDEN');

  // Save custom 6 columns for userA (c-finance and c-ai promoted to standalone columns)
  const customA = ['news', 'c-finance', 'c-ai', 'dev', 'x', 'free'];
  const savedA = await putCols({ columns: customA });
  assert.equal(savedA.response.status, 200);
  assert.deepEqual(savedA.data, { columns: customA });

  // Same account on another device gets the same columns; userB still has defaults
  assert.deepEqual((await app.api(`${apiPath}/columns`, { headers: userADevice2 })).data, { columns: customA });
  assert.deepEqual((await app.api(`${apiPath}/columns`, { headers: userB })).data, { columns: ['free', 'deal', 'open', 'dev', 'x', 'news'] });

  // List pagination & total for userA obey deduplication rules:
  // - c-finance gets items 1, 2, 7 (NOT X item 6!)
  // - x gets item 6
  // - news excludes finance items 1 and 7, leaving tech (3) + news (4, 8)
  // - free excludes finance (2) and ai (5, 9), leaving []
  const listA = params => app.api(`${apiPath}/list?${new URLSearchParams(params)}`, { headers: userA });
  const listB = params => app.api(`${apiPath}/list?${new URLSearchParams(params)}`, { headers: userB });

  const finPage1 = await listA({ section: 'c-finance', limit: '2' });
  assert.equal(finPage1.response.status, 200);
  assert.equal(finPage1.data.total, 3);
  assert.deepEqual(finPage1.data.items.map(r => r.id), [1, 2]);
  assert.ok(finPage1.data.next);
  const finPage2 = await listA({ section: 'c-finance', limit: '2', before: finPage1.data.next });
  assert.equal(finPage2.data.total, 3);
  assert.deepEqual(finPage2.data.items.map(r => r.id), [7]);
  assert.equal(finPage2.data.next, null);

  // X item stays strictly in x
  const xListA = await listA({ section: 'x' });
  assert.equal(xListA.data.total, 1);
  assert.deepEqual(xListA.data.items.map(r => r.id), [6]);

  // userA's news column excludes c-finance (1, 7) and paginates consistently with total = 3 (items 3, 4, 8)
  const newsA1 = await listA({ section: 'news', limit: '2' });
  assert.equal(newsA1.data.total, 3);
  assert.deepEqual(newsA1.data.items.map(r => r.id), [3, 4]);
  const newsA2 = await listA({ section: 'news', limit: '2', before: newsA1.data.next });
  assert.equal(newsA2.data.total, 3);
  assert.deepEqual(newsA2.data.items.map(r => r.id), [8]);
  assert.equal(newsA2.data.next, null);

  // userA's free column excludes c-finance (2) and c-ai (5, 9) -> total = 0
  assert.deepEqual((await listA({ section: 'free' })).data, { items: [], next: null, total: 0 });

  // userB has default columns, so userB's news STILL includes finance items (1, 3, 4, 8, 7) and free includes (2, 5, 9)
  const newsB = await listB({ section: 'news' });
  assert.equal(newsB.data.total, 5);
  assert.deepEqual(newsB.data.items.map(r => r.id), [1, 3, 4, 8, 7]);
  const freeB = await listB({ section: 'free' });
  assert.equal(freeB.data.total, 3);
  assert.deepEqual(freeB.data.items.map(r => r.id), [2, 5, 9]);

  // Invalid / blocked fine category on /news/list returns 400 INVALID_NEWS_SECTION
  for (const bad of ['c-trade', 'c-other', 'c-noise', 'c-nope']) {
    expectError(await listA({ section: bad }), 400, 'INVALID_NEWS_SECTION');
  }

  // Persistence across server restart & backfill when admin blocks 'finance'
  const reopened = await app.reopen();
  assert.deepEqual((await reopened.api(`${apiPath}/columns`, { headers: userA })).data, { columns: customA });
  await reopened.login();
  const currentSettings = (await reopened.api(`${apiPath}/settings`, { authenticated: true })).data;
  await reopened.api(`${apiPath}/settings`, {
    method: 'PUT',
    authenticated: true,
    body: {
      enabledSources: currentSettings.sources.filter(s => s.enabled).map(s => s.id),
      minQuality: currentSettings.minQuality,
      blockWords: currentSettings.blockWords,
      blockCategories: ['trade', 'carpool', 'finance'],
    },
  });
  // 'c-finance' in slot 1 is now invalid -> backfilled with first unused default ('deal')!
  const backfilled = (await reopened.api(`${apiPath}/columns`, { headers: userA })).data.columns;
  assert.deepEqual(backfilled, ['news', 'deal', 'c-ai', 'dev', 'x', 'free']);
  assert.equal(new Set(backfilled).size, 6);
  const dailyAfterBlock = (await reopened.api(apiPath, { headers: userA })).data;
  assert.deepEqual(dailyAfterBlock.columns, backfilled);
  assert.ok(!dailyAfterBlock.categories.some(c => c.key === 'finance'));
});
