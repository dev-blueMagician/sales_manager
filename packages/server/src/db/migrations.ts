/**
 * Database migrations. Each entry runs once, in order, inside a transaction; PRAGMA user_version records how many
 * have run. Never edit a migration that has shipped: add a new one.
 */
export const migrations: string[] = [
  // 1: foundation (Phase 1)
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;

  CREATE TABLE currencies (
    code       TEXT PRIMARY KEY CHECK (length(code) = 3 AND code = upper(code)),
    name       TEXT NOT NULL CHECK (length(name) > 0),
    symbol     TEXT NOT NULL CHECK (length(symbol) > 0),
    decimals   INTEGER NOT NULL CHECK (decimals BETWEEN 0 AND 3),
    is_home    INTEGER NOT NULL DEFAULT 0 CHECK (is_home IN (0, 1)),
    active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX currencies_one_home ON currencies (is_home) WHERE is_home = 1;

  CREATE TABLE users (
    id                   INTEGER PRIMARY KEY,
    username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name         TEXT NOT NULL,
    role                 TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    password_hash        TEXT NOT NULL,
    pin_hash             TEXT,
    must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
    active               INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    failed_count         INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
    locked_until         INTEGER NOT NULL DEFAULT 0,
    created_at           TEXT NOT NULL,
    created_by           INTEGER REFERENCES users (id)
  ) STRICT;

  CREATE TABLE devices (
    id            INTEGER PRIMARY KEY,
    token_hash    TEXT UNIQUE,
    name          TEXT NOT NULL CHECK (length(name) > 0),
    is_main       INTEGER NOT NULL DEFAULT 0 CHECK (is_main IN (0, 1)),
    registered_at TEXT NOT NULL,
    registered_by INTEGER REFERENCES users (id),
    last_seen_at  TEXT,
    removed_at    TEXT,
    removed_by    INTEGER REFERENCES users (id),
    CHECK ((removed_at IS NULL) = (token_hash IS NOT NULL))
  ) STRICT;

  CREATE TABLE sessions (
    id                TEXT PRIMARY KEY,
    user_id           INTEGER NOT NULL REFERENCES users (id),
    device_id         INTEGER REFERENCES devices (id),
    device_token_hash TEXT NOT NULL,
    created_at        INTEGER NOT NULL,
    last_active_at    INTEGER NOT NULL,
    expires_at        INTEGER NOT NULL,
    locked            INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
    ended_at          INTEGER
  ) STRICT;
  CREATE INDEX sessions_user ON sessions (user_id) WHERE ended_at IS NULL;
  CREATE INDEX sessions_device ON sessions (device_id) WHERE ended_at IS NULL;

  CREATE TABLE reset_requests (
    id            INTEGER PRIMARY KEY,
    request       TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    used_at       INTEGER,
    superseded_at INTEGER
  ) STRICT;

  CREATE TABLE audit_log (
    id        INTEGER PRIMARY KEY,
    at        TEXT NOT NULL,
    user_id   INTEGER REFERENCES users (id),
    device_id INTEGER REFERENCES devices (id),
    action    TEXT NOT NULL,
    entity    TEXT,
    entity_id TEXT,
    details   TEXT NOT NULL DEFAULT '{}'
  ) STRICT;
  CREATE INDEX audit_log_at ON audit_log (at);
  CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'The audit log cannot be changed'); END;
  CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'The audit log cannot be changed'); END;
  `,
];
