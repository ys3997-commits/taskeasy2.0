-- Last activity while the browser session is open (fallback logout if power cuts off).

ALTER TABLE login_sessions
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

UPDATE login_sessions
SET last_seen_at = logged_in_at
WHERE last_seen_at IS NULL;

NOTIFY pgrst, 'reload schema';
