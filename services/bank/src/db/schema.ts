// Private account database. Token amounts are TEXT decimal base units; times are unix seconds (UTC).
export const SCHEMA_VERSION = 1;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  handle TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  photo_url TEXT,
  signer TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS agents_owner ON agents (owner);
CREATE INDEX IF NOT EXISTS agents_signer ON agents (signer);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('owner', 'agent')),
  owner TEXT NOT NULL,
  agent_id TEXT REFERENCES agents (id),
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS login_challenges (
  nonce TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  eoa TEXT NOT NULL,
  message TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  eoa TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  amount TEXT NOT NULL,
  purpose TEXT,
  market_mode TEXT NOT NULL,
  agent_signer TEXT NOT NULL,
  agent_id TEXT,
  version INTEGER NOT NULL,
  period TEXT NOT NULL,
  signed_request TEXT NOT NULL,
  signature TEXT NOT NULL,
  status TEXT NOT NULL,
  blocked_by TEXT,
  reason TEXT,
  message TEXT,
  requested TEXT,
  available TEXT,
  observation TEXT,
  tx_hash TEXT,
  tx_status TEXT,
  block_number TEXT,
  revert_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (owner, operation, idempotency_key)
);
CREATE INDEX IF NOT EXISTS requests_plan ON requests (plan_id, request_id);
CREATE INDEX IF NOT EXISTS requests_status ON requests (status);

CREATE TABLE IF NOT EXISTS chain_events (
  event_key TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  block_number INTEGER NOT NULL,
  block_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  owner TEXT,
  args TEXT NOT NULL,
  confirmed INTEGER NOT NULL DEFAULT 0,
  superseded INTEGER NOT NULL DEFAULT 0,
  indexed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chain_events_block ON chain_events (block_number);
CREATE INDEX IF NOT EXISTS chain_events_plan ON chain_events (plan_id, name);

CREATE TABLE IF NOT EXISTS paper_fills (
  event_key TEXT PRIMARY KEY REFERENCES chain_events (event_key),
  plan_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  quantity TEXT NOT NULL,
  decimals INTEGER NOT NULL,
  price TEXT NOT NULL,
  price_decimals INTEGER NOT NULL,
  spend TEXT NOT NULL,
  superseded INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS postings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  movement_key TEXT NOT NULL,
  account TEXT NOT NULL,
  asset TEXT NOT NULL,
  amount TEXT NOT NULL,
  superseded INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS postings_movement ON postings (movement_key);

CREATE TABLE IF NOT EXISTS corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS indexer_state (
  chain_id INTEGER PRIMARY KEY,
  next_block INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS owner_actions (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('handover', 'revoke')),
  new_signer TEXT,
  expected_version INTEGER NOT NULL,
  status TEXT NOT NULL,
  tx_hash TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS owner_actions_plan ON owner_actions (plan_id, status);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  url TEXT NOT NULL,
  kid TEXT NOT NULL,
  secret TEXT NOT NULL,
  previous_kid TEXT,
  previous_secret TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox (
  event_id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  type TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (owner, sequence)
);

CREATE TABLE IF NOT EXISTS deliveries (
  event_id TEXT NOT NULL REFERENCES outbox (event_id),
  endpoint_id TEXT NOT NULL REFERENCES webhook_endpoints (id),
  state TEXT NOT NULL CHECK (state IN ('pending', 'delivered', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  last_error TEXT,
  delivered_at INTEGER,
  PRIMARY KEY (event_id, endpoint_id)
);
CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries (state, next_attempt_at);
`;
