CREATE TABLE blog_pairing (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pairing_id TEXT NOT NULL,
  issuer TEXT NOT NULL,
  resource TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_secret_enc TEXT NOT NULL,
  integration_token_enc TEXT NOT NULL,
  paired_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
