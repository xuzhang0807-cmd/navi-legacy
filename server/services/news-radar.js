import { HttpError } from '../http/errors.js';

const maxResponseBytes = 4 * 1024 * 1024;
const overviewLifetime = 5 * 60 * 1000;
const day = 24 * 60 * 60 * 1000;

export class RadarError extends Error {}

export function newsUnavailable() {
  return new HttpError(503, 'NEWS_UNAVAILABLE', '资源雷达暂时不可用');
}

export function radarText(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

export function createRadarClient(baseUrl, request, timeoutMs = 8000) {
  const base = new URL(baseUrl);
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/`;
  return async (path, query, signal) => {
    const url = new URL(path, base);
    url.search = new URLSearchParams(query);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const response = await request(url, { headers: { Accept: 'application/json' }, redirect: 'error', signal: deadline });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxResponseBytes) {
      await response.body?.cancel();
      throw new RadarError(response.ok ? 'INVALID_RESPONSE' : 'BAD_STATUS');
    }
    const parts = [];
    let bytes = 0;
    for await (const part of response.body) {
      deadline.throwIfAborted();
      bytes += part.byteLength;
      if (bytes > maxResponseBytes) throw new RadarError('RESPONSE_TOO_LARGE');
      parts.push(part);
    }
    deadline.throwIfAborted();
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts, bytes)));
    } catch {
      throw new RadarError('INVALID_RESPONSE');
    }
  };
}

export function parseRadarTaxonomy(taxonomy) {
  if (!Array.isArray(taxonomy?.categories)) throw new RadarError('INVALID_TAXONOMY');
  const seen = new Set();
  const categories = [];
  for (const row of taxonomy.categories) {
    if (!row || typeof row.key !== 'string') throw new RadarError('INVALID_TAXONOMY');
    const key = radarText(row.key, 64);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    categories.push({ key, label: radarText(row.label, 160) || key });
  }
  return categories;
}

function radarOverview(taxonomy, stats, updatedAt) {
  const validCount = count => Number.isSafeInteger(count) && count >= 0;
  if (!Array.isArray(taxonomy?.groups) || !Array.isArray(taxonomy.categories)
    || !Array.isArray(stats?.byCategory) || !validCount(stats.totals?.last24h)) {
    throw new RadarError('INVALID_OVERVIEW');
  }
  const counts = new Map(stats.byCategory.map(row => [row.category, row.n]));
  const labels = new Map(taxonomy.categories.map(row => [row.key, radarText(row.label, 160)]));
  const groups = taxonomy.groups.map(row => {
    if (typeof row.key !== 'string' || !Array.isArray(row.categories)) throw new RadarError('INVALID_OVERVIEW');
    const categories = row.categories.map(key => {
      if (typeof key !== 'string' || !labels.has(key)) throw new RadarError('INVALID_OVERVIEW');
      const count = counts.get(key) ?? 0;
      if (!validCount(count)) throw new RadarError('INVALID_OVERVIEW');
      return { key, label: labels.get(key) || key, count };
    });
    return { key: row.key, label: radarText(row.label, 160) || row.key, categories };
  });
  return { total: stats.totals.last24h, updatedAt, groups };
}

function categoryLink(publicUrl, category) {
  if (!publicUrl) return null;
  const url = new URL(publicUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/`;
  url.search = new URLSearchParams({ preset: 'all', category });
  url.hash = '';
  return url.href;
}

export function createRadarOverview(store, readRadar, publicUrl, now) {
  const controller = new AbortController();
  let pending;
  let pendingTaxonomy;
  let attemptedAt = -Infinity;

  async function refresh(previous, time) {
    const { signal } = controller;
    try {
      const [taxonomy, stats] = await Promise.all([
        readRadar('api/taxonomy', {}, signal),
        readRadar('api/stats', { since: new Date(time - day).toISOString() }, signal),
      ]);
      signal.throwIfAborted();
      const snapshot = radarOverview(taxonomy, stats, now());
      store.saveRadarOverview(snapshot);
      try {
        store.saveTaxonomy(parseRadarTaxonomy(taxonomy));
      } catch {
        /* taxonomy list is best-effort alongside overview */
      }
      return snapshot;
    } catch {
      return previous;
    }
  }

  return {
    async loadTaxonomy() {
      const existing = store.taxonomy();
      if (existing) return existing;
      if (!pendingTaxonomy) {
        pendingTaxonomy = (async () => {
          try {
            const raw = await readRadar('api/taxonomy', {}, controller.signal);
            controller.signal.throwIfAborted();
            const parsed = parseRadarTaxonomy(raw);
            store.saveTaxonomy(parsed);
            return parsed;
          } catch {
            return null;
          }
        })().finally(() => { pendingTaxonomy = null; });
      }
      return pendingTaxonomy;
    },
    async get() {
      const time = now();
      let snapshot = store.radarOverview();
      if (!snapshot || time - snapshot.updatedAt >= overviewLifetime) {
        if (!pending && time - attemptedAt >= overviewLifetime) {
          attemptedAt = time;
          pending = refresh(snapshot, time).finally(() => { pending = null; });
        }
        if (pending) snapshot = await pending;
      }
      if (!snapshot) throw newsUnavailable();
      return {
        total: snapshot.total,
        updatedAt: new Date(snapshot.updatedAt).toISOString(),
        groups: snapshot.groups.map(group => ({
          ...group,
          categories: group.categories.map(category => ({ ...category, url: categoryLink(publicUrl, category.key) })),
        })),
      };
    },
    stop: () => controller.abort(),
  };
}
