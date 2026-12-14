-- Shopping lists mirrored from Apple Reminders (one list per store).
--
-- Nothing here is the family's own content: Reminders is the record, and an
-- iPhone Shortcut re-sends the whole picture every run (shopping.ts). So both
-- tables are named in `NOT_IN_THE_EXPORT`, like the calendar mirror.
--
-- `sync` says where an item stands against Reminders:
--   synced    it is in Reminders and on the wall
--   create    added on the wall; the next Shortcut run puts it in Reminders
--   complete  ticked on the wall; the next Shortcut run ticks it in Reminders
--             (hidden from the wall in the meantime)

CREATE TABLE shopping_lists (
  name       TEXT PRIMARY KEY,
  position   INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE shopping_items (
  id         TEXT PRIMARY KEY,
  list_name  TEXT NOT NULL REFERENCES shopping_lists(name) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  norm_title TEXT NOT NULL,
  sync       TEXT NOT NULL CHECK (sync IN ('synced', 'create', 'complete')),
  -- The order Reminders listed it in; wall-added items wait at the end.
  position   INTEGER NOT NULL DEFAULT 1000000,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (list_name, norm_title)
);

CREATE INDEX shopping_items_list ON shopping_items (list_name, position, created_at);
