import { RadarError, parseRadarTaxonomy, radarText } from './news-radar.js';

export const newsDay = 24 * 60 * 60 * 1000;
export const newsRetention = 7 * newsDay;
const fullSyncWindow = 2 * newsDay;
const hour = newsDay / 24;
const syncInterval = 5 * 60 * 1000;
const overlap = 2 * hour;
const pageSize = 200;
const pageOverlap = 20;
const pageStride = pageSize - pageOverlap;
const maxItems = 20_000;
const maxPages = 120;
const maxRestarts = 2;

const positiveId = value => Number.isSafeInteger(value) && value > 0;

function timestamp(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

function webUrl(value) {
  if (typeof value !== 'string' || value.length > 4096 || !URL.canParse(value)) return null;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
}

function normalizeItem(row) {
  const occurredAt = timestamp(row.published_at);
  const discoveredAt = timestamp(row.first_seen_at);
  const publishedAt = occurredAt ?? discoveredAt;
  const url = webUrl(row.url);
  const title = radarText(row.title, 512);
  const sourceId = radarText(row.source_id, 160);
  if (publishedAt === null || !url || !title || !sourceId) return null;
  return {
    id: row.id, sourceId, url, title,
    urlKey: radarText(row.url_key, 4096),
    titleKey: radarText(row.title_key, 512),
    canonicalId: positiveId(row.canonical_id) ? row.canonical_id : null,
    note: radarText(row.ai?.reason, 1024),
    summary: radarText(row.summary, 4096),
    category: radarText(row.category, 64),
    kind: radarText(row.kind, 64),
    quality: Number.isInteger(row.ai_quality) ? row.ai_quality : null,
    obtain: radarText(row.obtain, 64),
    publishedAt,
    firstSeenAt: discoveredAt ?? publishedAt,
    expiresAt: timestamp(row.expires_at),
    hasImage: Number(Boolean(webUrl(row.image_url))),
  };
}

async function fetchItems(readRadar, since, signal) {
  const items = new Map();
  let offset = 0;
  let previous;
  let removeMissing = true;
  let restarts = 0;
  for (let pages = 0; pages < maxPages; pages++) {
    const page = await readRadar('api/items', {
      since: new Date(since).toISOString(), sort: 'oldest', merge: 0, limit: pageSize, offset,
    }, signal);
    const total = page?.total;
    if (!Number.isSafeInteger(total) || total < 0 || total > maxItems
      || page.offset !== offset || !Array.isArray(page.items)
      || page.items.length !== Math.min(pageSize, Math.max(0, total - offset))) {
      throw new RadarError('INCOMPLETE_ITEMS');
    }
    const ids = page.items.map(row => row?.id);
    const pageIds = new Set(ids);
    if (pageIds.size !== ids.length || !ids.every(positiveId)) throw new RadarError('INCOMPLETE_ITEMS');

    const connected = !previous || previous.ids.some(id => pageIds.has(id));
    if (connected) {
      if (previous && (previous.total !== total || !previous.ids.slice(-pageOverlap).every((id, i) => id === ids[i]))) {
        removeMissing = false;
      }
      for (const row of page.items) items.set(row.id, normalizeItem(row));
      if (offset + ids.length < total) {
        previous = { ids, total };
        offset += pageStride;
        continue;
      }
      if (items.size >= total) return { items, removeMissing: removeMissing && items.size === total };
    }

    // A large shift can detach adjacent pages or leave new rows behind the offset.
    // Start again to recover the gap and keep unobserved local rows for this run.
    if (++restarts > maxRestarts) break;
    items.clear();
    previous = null;
    offset = 0;
    removeMissing = false;
  }
  throw new RadarError('INCOMPLETE_ITEMS');
}

export function createNewsSync(store, readRadar, now) {
  let timer;
  let pending;
  let controller;
  let nextSyncAt = null;

  async function pull(cancel) {
    const startedAt = now();
    const deadline = AbortSignal.any([cancel, AbortSignal.timeout(60_000)]);
    try {
      const state = store.state();
      const fullSync = state.lastFullSyncAt === null || startedAt - state.lastFullSyncAt >= hour;
      const windowStart = startedAt - fullSyncWindow;
      const since = fullSync ? windowStart : Math.max(windowStart, state.cursorAt - overlap);
      const directory = await readRadar('api/sources', {}, deadline);
      if (!Array.isArray(directory?.sources)) throw new RadarError('INVALID_SOURCES');
      const sources = directory.sources.map(source => ({
        id: radarText(source?.id, 160), name: radarText(source?.name, 160),
      }));
      if (sources.some(source => !source.id)) throw new RadarError('INVALID_SOURCES');
      let taxonomy = null;
      if (fullSync || !store.taxonomy()) {
        try {
          taxonomy = parseRadarTaxonomy(await readRadar('api/taxonomy', {}, deadline));
        } catch (error) {
          if (deadline.aborted) throw error;
        }
      }
      const { items, removeMissing } = await fetchItems(readRadar, since, deadline);
      deadline.throwIfAborted();
      const finishedAt = now();
      store.synced(items, {
        since, startedAt, finishedAt, sources, taxonomy, removeMissing,
        fullSyncAt: fullSync ? startedAt : null,
        cleanupAt: state.lastCleanupAt === null || startedAt - state.lastCleanupAt >= newsDay ? startedAt : null,
        retentionCutoff: startedAt - newsRetention,
      });
      return true;
    } catch (error) {
      if (!cancel.aborted) {
        const reason = error instanceof RadarError ? error.message : error.name === 'TimeoutError' ? 'TIMEOUT' : 'UNAVAILABLE';
        try {
          store.failed(startedAt, reason);
        } catch {
          console.error('Navi news sync status could not be saved.');
        }
      }
      return false;
    }
  }

  function sync() {
    if (!pending) {
      controller = new AbortController();
      pending = pull(controller.signal).finally(() => { pending = null; });
    }
    return pending;
  }

  function tick() {
    nextSyncAt = now() + syncInterval;
    void sync();
  }

  return {
    sync,
    get nextSyncAt() { return nextSyncAt; },
    start() {
      if (timer) return;
      timer = setInterval(tick, syncInterval);
      timer.unref();
      tick();
    },
    stop() {
      clearInterval(timer);
      timer = null;
      nextSyncAt = null;
      controller?.abort();
    },
  };
}
