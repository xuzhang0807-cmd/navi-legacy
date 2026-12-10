import { transaction } from './index.js';

const SITE_CONFIG_KEY = 'site_config';

export function createSiteConfigStore(database) {
  const select = database.prepare('SELECT value FROM configs WHERE key = ?');
  const upsert = database.prepare(`
    INSERT INTO configs (key, value, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT (key) DO UPDATE SET
      value = excluded.value,
      updated_at = CURRENT_TIMESTAMP
  `);

  return {
    transaction: operation => transaction(database, operation),
    get() {
      const row = select.get(SITE_CONFIG_KEY);
      if (!row || typeof row.value !== 'string') return null;
      try {
        const parsed = JSON.parse(row.value);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },
    set(value) {
      upsert.run(SITE_CONFIG_KEY, JSON.stringify(value));
      return value;
    },
  };
}
