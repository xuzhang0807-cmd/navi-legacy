import { HttpError } from '../http/errors.js';
import { deduplicateNewsItems, newestNewsFirst, newsQuality } from './news-dedup.js';
import { newsUnavailable } from './news-radar.js';
import { newsDay, newsRetention } from './news-sync.js';

const defaultSources = new Set([
  'rss-nodeseek', 'linuxdo-news', 'rss-nodeloc', 'rss-wallstreetcn', 'linuxdo-welfare', 'linuxdo-develop',
  'rss-tmtpost', 'rss-deepflood', 'rss-meta-appinn', 'rss-ghxi', 'rss-ifanr', 'rss-qbitai',
]);
const defaults = { minQuality: 4, blockWords: [], blockCategories: ['trade', 'carpool'] };
const sections = new Set(['free', 'deal', 'open', 'dev', 'x', 'news']);
const devCategories = new Set(['ai', 'dev', 'security', 'hardware', 'software', 'cloud', 'vps']);
const specialSections = new Map([['freebie', 'free'], ['deal', 'deal'], ['opensource', 'open']]);
const staleAfter = 15 * 60 * 1000;
const iso = value => value === null ? null : new Date(value).toISOString();
const xSource = source => source.startsWith('rss-x-');
const defaultEnabled = id => defaultSources.has(id) || xSource(id);
const comparable = value => value.normalize('NFKC').toLowerCase();

export function filterNewsItems(rows, settings = defaults) {
  const enabled = settings.enabledSources ? new Set(settings.enabledSources) : null;
  const blockedCategories = new Set(settings.blockCategories.map(comparable));
  const blockedWords = settings.blockWords.map(comparable);
  const items = [];
  for (const row of rows) {
    if (row.kind === 'noise' || !(enabled ? enabled.has(row.sourceId) : defaultEnabled(row.sourceId))) continue;
    const category = comparable(row.category);
    if (blockedCategories.has(category)) continue;
    const x = xSource(row.sourceId);
    if (x ? /^rt\s/i.test(row.title) || Array.from(row.title).length < 12 : newsQuality(row) < settings.minQuality) continue;
    if (blockedWords.length) {
      const content = comparable(`${row.title}\n${row.note}\n${row.summary}`);
      if (blockedWords.some(word => content.includes(word))) continue;
    }
    const section = x ? 'x' : specialSections.get(row.kind) ?? (devCategories.has(category) ? 'dev' : 'news');
    items.push({ ...row, section });
  }
  return items;
}

function publicItem(item, sources, time) {
  const { id, section, title, note, summary, url, publishedAt, firstSeenAt, expiresAt, obtain, hasImage } = item;
  const due = (section === 'free' || section === 'deal') && expiresAt !== null
    && expiresAt >= time && expiresAt <= time + 10 * newsDay;
  return {
    id, section, title, note, summary, source: sources.get(item.sourceId) || item.sourceId, url,
    publishedAt: iso(publishedAt), firstSeenAt: iso(firstSeenAt), dueAt: due ? iso(expiresAt) : null,
    obtain, hasImage: Boolean(hasImage),
  };
}

function focusItems(items) {
  const ranked = [...items].sort((a, b) => b.sourceCount - a.sourceCount
    || newsQuality(b) - newsQuality(a) || newestNewsFirst(a, b));
  const sectionCounts = new Map();
  const chosen = [];
  for (const item of ranked) {
    const count = sectionCounts.get(item.section) ?? 0;
    if (count >= 2) continue;
    sectionCounts.set(item.section, count + 1);
    chosen.push(item);
    if (chosen.length === 5) break;
  }
  return chosen.sort(newestNewsFirst).map(item => item.id);
}

const invalidWatch = () => new HttpError(400, 'INVALID_NEWS_WATCH', '关注项格式不正确');
const invalidSettings = () => new HttpError(400, 'INVALID_NEWS_SETTINGS', '资讯设置格式不正确');

function hasFields(body, fields) {
  return body && typeof body === 'object' && !Array.isArray(body)
    && Object.keys(body).length === fields.length && fields.every(field => Object.hasOwn(body, field));
}

function words(value, invalid, limit = Infinity, maxLength = Infinity) {
  if (!Array.isArray(value) || value.length > limit) throw invalid();
  const unique = new Set();
  for (const entry of value) {
    if (typeof entry !== 'string') throw invalid();
    const term = entry.trim();
    if (!term || (maxLength !== Infinity && Array.from(term).length > maxLength)) throw invalid();
    unique.add(term);
  }
  return Array.from(unique);
}

function listOptions(query) {
  const section = query.get('section');
  if (!sections.has(section) || query.getAll('section').length !== 1) {
    throw new HttpError(400, 'INVALID_NEWS_SECTION', '资讯栏目无效');
  }
  const rawLimit = query.get('limit') ?? '50';
  const rawCursor = query.get('before');
  const limit = Number(rawLimit);
  const match = rawCursor === null ? null : /^(\d+):([1-9]\d*)$/.exec(rawCursor);
  const cursor = match && { publishedAt: Number(match[1]), id: Number(match[2]) };
  if (query.getAll('limit').length > 1 || !/^\d+$/.test(rawLimit) || !Number.isSafeInteger(limit) || limit < 1
    || query.getAll('before').length > 1 || (rawCursor !== null
      && (!cursor || !Number.isSafeInteger(cursor.publishedAt) || !Number.isSafeInteger(cursor.id)))) {
    throw new HttpError(400, 'INVALID_INPUT', '资讯分页参数无效');
  }
  return { section, limit: Math.min(limit, 100), cursor };
}

export function createNewsService(store, sync, radar, publicUrl, now) {
  const snapshots = new Map();
  function available() {
    if (!sync) throw newsUnavailable();
  }

  function edition(window, time) {
    const snapshot = snapshots.get(window);
    if (snapshot?.revision === store.revision && snapshot.time <= time && time < snapshot.expiresAt) return snapshot.items;
    const settings = store.settings() ?? defaults;
    const candidates = filterNewsItems(store.items(time - window, {
      enabledSources: settings.enabledSources ?? Array.from(defaultSources),
      defaultX: settings.enabledSources === undefined,
      minQuality: settings.minQuality,
      // SQLite lower() folds ASCII only. The text filter also handles Unicode classifications.
      blockCategories: settings.blockCategories.map(comparable).filter(category => /^[a-z0-9_-]+$/.test(category)),
    }), settings);
    let expiresAt = Infinity;
    const current = candidates.filter(item => {
      const future = item.publishedAt > time;
      expiresAt = Math.min(expiresAt, future ? item.publishedAt : item.publishedAt + window + 1);
      return !future;
    });
    const items = deduplicateNewsItems(current, { countSources: window === newsDay });
    snapshots.set(window, { time, expiresAt, revision: store.revision, items });
    return items;
  }

  const sourcesById = state => new Map(state.sources.map(source => [source.id, source.name]));

  return {
    daily() {
      available();
      const time = now();
      const state = store.state();
      const sources = sourcesById(state);
      const items = edition(newsDay, time).slice(0, 600);
      return {
        updatedAt: iso(state.lastSuccessAt), stale: state.lastSuccessAt === null || time - state.lastSuccessAt > staleAfter,
        nextSyncAt: iso(sync.nextSyncAt), radarUrl: publicUrl,
        focus: focusItems(items), items: items.map(item => publicItem(item, sources, time)),
      };
    },
    list(query) {
      available();
      const { section, limit, cursor } = listOptions(query);
      const time = now();
      const sources = sourcesById(store.state());
      const items = edition(newsRetention, time).filter(item => item.section === section);
      const start = cursor ? items.findIndex(item => newestNewsFirst(item, cursor) > 0) : 0;
      const page = start === -1 ? [] : items.slice(start, start + limit);
      const last = page.at(-1);
      return {
        items: page.map(item => publicItem(item, sources, time)),
        next: last && start + page.length < items.length ? `${last.publishedAt}:${last.id}` : null,
        total: items.length,
      };
    },
    async radar() {
      available();
      return radar.get();
    },
    watch(viewer, body) {
      available();
      if (body === undefined) return store.watch(viewer.accountKey);
      if (!hasFields(body, ['selected', 'custom'])) throw invalidWatch();
      const saved = {
        selected: words(body.selected, invalidWatch, 20, 16),
        custom: words(body.custom, invalidWatch, 20, 16),
      };
      store.saveWatch(viewer.accountKey, saved);
      return saved;
    },
    settings(body) {
      available();
      const sources = store.state().sources;
      let settings = store.settings() ?? defaults;
      if (body !== undefined) {
        if (!hasFields(body, ['enabledSources', 'minQuality', 'blockWords', 'blockCategories'])
          || !Number.isInteger(body.minQuality) || body.minQuality < 0 || body.minQuality > 5) throw invalidSettings();
        const known = new Set(sources.map(source => source.id));
        const enabledSources = words(body.enabledSources, invalidSettings);
        if (enabledSources.some(id => !known.has(id))) throw invalidSettings();
        settings = {
          enabledSources, minQuality: body.minQuality,
          blockWords: words(body.blockWords, invalidSettings),
          blockCategories: words(body.blockCategories, invalidSettings),
        };
        store.saveSettings(settings);
      }
      const { enabledSources, minQuality, blockWords, blockCategories } = settings;
      const enabled = enabledSources ? new Set(enabledSources) : null;
      return {
        sources: sources.map(({ id, name }) => ({ id, name: name || id, enabled: enabled ? enabled.has(id) : defaultEnabled(id) })),
        minQuality, blockWords, blockCategories,
      };
    },
  };
}
