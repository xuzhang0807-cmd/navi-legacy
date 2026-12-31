import { transaction } from './index.js';

export function createNewsStore(database) {
  const state = database.prepare(`
    SELECT cursor_at AS cursorAt, last_success_at AS lastSuccessAt, last_attempt_at AS lastAttemptAt,
      last_full_sync_at AS lastFullSyncAt, last_cleanup_at AS lastCleanupAt, last_error AS lastError, sources
    FROM news_sync_state WHERE id = 1
  `);
  const success = database.prepare(`
    UPDATE news_sync_state SET cursor_at = :startedAt, last_success_at = :finishedAt, last_attempt_at = :startedAt,
      last_full_sync_at = COALESCE(:fullSyncAt, last_full_sync_at),
      last_cleanup_at = COALESCE(:cleanupAt, last_cleanup_at), last_error = NULL, sources = :sources WHERE id = 1
  `);
  const failure = database.prepare('UPDATE news_sync_state SET last_attempt_at = ?, last_error = ? WHERE id = 1');
  const upsert = database.prepare(`
    INSERT INTO news_items (
      id, source_id, title, note, summary, url, url_key, title_key, canonical_id, category, kind,
      quality, obtain, published_at, first_seen_at, expires_at, has_image
    ) VALUES (
      :id, :sourceId, :title, :note, :summary, :url, :urlKey, :titleKey, :canonicalId, :category, :kind,
      :quality, :obtain, :publishedAt, :firstSeenAt, :expiresAt, :hasImage
    ) ON CONFLICT (id) DO UPDATE SET
      source_id = excluded.source_id, title = excluded.title, note = excluded.note,
      summary = excluded.summary, url = excluded.url, url_key = excluded.url_key,
      title_key = excluded.title_key, canonical_id = excluded.canonical_id, category = excluded.category,
      kind = excluded.kind, quality = excluded.quality, obtain = excluded.obtain,
      published_at = excluded.published_at, first_seen_at = excluded.first_seen_at,
      expires_at = excluded.expires_at, has_image = excluded.has_image
  `);
  const windowIds = database.prepare('SELECT id FROM news_items WHERE published_at >= ?');
  const remove = database.prepare('DELETE FROM news_items WHERE id = ?');
  const clean = database.prepare('DELETE FROM news_items WHERE published_at < ?');
  const recent = database.prepare(`
    SELECT id, source_id AS sourceId, title, note, summary, url, url_key AS urlKey, title_key AS titleKey,
      canonical_id AS canonicalId, category, kind, quality, obtain, published_at AS publishedAt,
      first_seen_at AS firstSeenAt, expires_at AS expiresAt, has_image AS hasImage
    FROM news_items
    WHERE published_at >= :since AND kind <> 'noise'
      AND (:enabledSources IS NULL OR source_id IN (SELECT value FROM json_each(:enabledSources))
        OR (:defaultX AND source_id GLOB 'rss-x-*'))
      AND (:minQuality IS NULL OR COALESCE(quality, 0) >= :minQuality OR source_id GLOB 'rss-x-*')
      AND lower(category) NOT IN (SELECT value FROM json_each(:blockCategories))
    ORDER BY published_at DESC, id DESC
  `);
  const watch = database.prepare('SELECT selected, custom FROM news_watch WHERE account_key = ?');
  const saveWatch = database.prepare(`
    INSERT INTO news_watch (account_key, selected, custom) VALUES (?, ?, ?)
    ON CONFLICT (account_key) DO UPDATE SET selected = excluded.selected, custom = excluded.custom
  `);
  const columns = database.prepare('SELECT columns FROM news_columns WHERE account_key = ?');
  const saveColumns = database.prepare(`
    INSERT INTO news_columns (account_key, columns) VALUES (?, ?)
    ON CONFLICT (account_key) DO UPDATE SET columns = excluded.columns
  `);
  const config = database.prepare('SELECT value FROM configs WHERE key = ?');
  const saveConfig = database.prepare(`
    INSERT INTO configs (key, value) VALUES (?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
  `);
  let revision = 0;

  return {
    get revision() { return revision; },
    state() {
      const row = state.get();
      return { ...row, sources: JSON.parse(row.sources) };
    },
    items(since, { enabledSources = null, defaultX = false, minQuality = null, blockCategories = [] } = {}) {
      return recent.iterate({
        since, minQuality, defaultX: Number(defaultX),
        enabledSources: enabledSources === null ? null : JSON.stringify(enabledSources),
        blockCategories: JSON.stringify(blockCategories),
      });
    },
    synced(items, { since, startedAt, finishedAt, fullSyncAt, cleanupAt, retentionCutoff, sources, taxonomy, removeMissing }) {
      transaction(database, () => {
        for (const [id, item] of items) {
          if (item) upsert.run(item);
          else remove.run(id);
        }
        if (removeMissing) {
          for (const { id } of windowIds.all(since)) {
            if (!items.has(id)) remove.run(id);
          }
        }
        if (cleanupAt !== null) clean.run(retentionCutoff);
        if (taxonomy) saveConfig.run('news_taxonomy', JSON.stringify(taxonomy));
        success.run({ startedAt, finishedAt, fullSyncAt, cleanupAt, sources: JSON.stringify(sources) });
      });
      revision++;
    },
    failed: (startedAt, reason) => failure.run(startedAt, reason),
    watch(accountKey) {
      const row = watch.get(accountKey);
      return row ? { selected: JSON.parse(row.selected), custom: JSON.parse(row.custom) } : { selected: [], custom: [] };
    },
    saveWatch(accountKey, { selected, custom }) {
      saveWatch.run(accountKey, JSON.stringify(selected), JSON.stringify(custom));
    },
    columns(accountKey) {
      const row = columns.get(accountKey);
      return row ? JSON.parse(row.columns) : null;
    },
    saveColumns(accountKey, list) {
      saveColumns.run(accountKey, JSON.stringify(list));
    },
    taxonomy: () => JSON.parse(config.get('news_taxonomy')?.value ?? 'null'),
    saveTaxonomy: categories => saveConfig.run('news_taxonomy', JSON.stringify(categories)),
    settings: () => JSON.parse(config.get('news_settings')?.value ?? 'null'),
    saveSettings(settings) {
      saveConfig.run('news_settings', JSON.stringify(settings));
      revision++;
    },
    radarOverview: () => JSON.parse(config.get('news_radar_overview')?.value ?? 'null'),
    saveRadarOverview: snapshot => saveConfig.run('news_radar_overview', JSON.stringify(snapshot)),
  };
}
