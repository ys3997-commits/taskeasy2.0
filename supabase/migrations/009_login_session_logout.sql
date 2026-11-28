-- Record when a member signs out (last logout of the day on Time Tracking).

ALTER TABLE login_sessions
  ADD COLUMN IF NOT EXISTS logged_out_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_login_sessions_user_logout
  ON login_sessions (user_id, logged_out_at DESC)
  WHERE logged_out_at IS NOT NULL;

NOTIFY pgrst, 'reload schema';
