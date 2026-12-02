-- Custom lists. Adds a lists table (Business and Personal seeded with the
-- same ids and timestamps the app uses), and rebuilds tasks so a task's
-- list can be any list id, not just 'business' or 'personal'.
-- Existing rows are copied across unchanged.

CREATE TABLE IF NOT EXISTS lists (
  id         TEXT PRIMARY KEY,
  code       TEXT    NOT NULL,
  name       TEXT    NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT    NOT NULL
);

INSERT OR IGNORE INTO lists (id, code, name, deleted, updated_at) VALUES
  ('business', 'B', 'Business', 0, '2026-11-01T00:00:00.000Z'),
  ('personal', 'P', 'Personal', 0, '2026-11-01T00:00:00.000Z');

CREATE TABLE tasks_new (
  id         TEXT PRIMARY KEY,
  seq        INTEGER NOT NULL,
  list       TEXT    NOT NULL,
  title      TEXT    NOT NULL,
  priority   INTEGER NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 4),
  urgent     INTEGER NOT NULL DEFAULT 0,
  done       INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL,
  updated_at TEXT    NOT NULL
);

INSERT INTO tasks_new SELECT id, seq, list, title, priority, urgent, done, deleted, created_at, updated_at FROM tasks;

DROP TABLE tasks;

ALTER TABLE tasks_new RENAME TO tasks;

CREATE INDEX IF NOT EXISTS tasks_updated_at ON tasks (updated_at);
