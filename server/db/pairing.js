import { transaction } from './index.js';

export function createPairingStore(database) {
  const get = database.prepare('SELECT * FROM blog_pairing WHERE id = 1');
  const upsert = database.prepare(`
    INSERT INTO blog_pairing (
      id, pairing_id, issuer, resource, client_id,
      client_secret_enc, integration_token_enc, paired_at, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      pairing_id = excluded.pairing_id,
      issuer = excluded.issuer,
      resource = excluded.resource,
      client_id = excluded.client_id,
      client_secret_enc = excluded.client_secret_enc,
      integration_token_enc = excluded.integration_token_enc,
      paired_at = excluded.paired_at,
      updated_at = excluded.updated_at
  `);
  const remove = database.prepare('DELETE FROM blog_pairing WHERE id = 1');
  const forceBlogRecheck = database.prepare("UPDATE sessions SET verified_at = ? WHERE method = 'blog'");

  return {
    get: () => get.get() ?? null,
    save(record, recheckAt) {
      transaction(database, () => {
        upsert.run(
          record.pairingId,
          record.issuer,
          record.resource,
          record.clientId,
          record.clientSecretEnc,
          record.integrationTokenEnc,
          record.pairedAt,
          record.updatedAt,
        );
        forceBlogRecheck.run(recheckAt);
      });
    },
    clear(recheckAt) {
      return transaction(database, () => {
        const deleted = remove.run().changes > 0;
        forceBlogRecheck.run(recheckAt);
        return deleted;
      });
    },
  };
}
