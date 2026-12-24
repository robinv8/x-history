-- A new epoch invalidates every offline device after an explicit cloud erase.
CREATE TABLE libraries (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  epoch TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE history (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES libraries(user_id) ON DELETE CASCADE,
  post_id TEXT NOT NULL,
  payload TEXT, -- null is a deletion marker
  UNIQUE(user_id,post_id)
);
CREATE INDEX history_changes ON history(user_id,seq);
