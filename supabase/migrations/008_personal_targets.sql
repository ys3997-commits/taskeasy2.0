-- Personal targets: tasks a person sets for themselves.
-- Dashboard pending/overdue boxes and the create page read this table.

CREATE TABLE personal_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  deadline TIMESTAMPTZ NOT NULL,
  priority BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_personal_targets_user_open
  ON personal_targets (user_id, deadline)
  WHERE completed_at IS NULL;

CREATE TRIGGER personal_targets_updated_at
  BEFORE UPDATE ON personal_targets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE personal_targets ENABLE ROW LEVEL SECURITY;

CREATE POLICY personal_targets_own ON personal_targets
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
