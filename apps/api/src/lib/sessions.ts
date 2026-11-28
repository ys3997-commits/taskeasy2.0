import { getAdminClient } from "./supabase";

/** Ignore unload during login→app redirect only. */
const UNLOAD_LOGIN_GRACE_MS = 12_000;
/**
 * Refresh / HMR remounts fire session-end then resume within seconds.
 * Only those soft unloads may clear Log Out. Real closes stay forever.
 */
const SOFT_UNLOAD_RESUME_MS = 45_000;

export async function recordLogin(userId: string): Promise<void> {
  const admin = getAdminClient();
  const now = new Date().toISOString();
  const { error } = await admin.from("login_sessions").insert({
    user_id: userId,
    last_seen_at: now,
  });
  if (error) console.error("Failed to record login", error.message);
}

async function latestSession(userId: string) {
  const admin = getAdminClient();
  const { data, error } = await admin
    .from("login_sessions")
    .select("id, logged_in_at, logged_out_at, last_seen_at")
    .eq("user_id", userId)
    .order("logged_in_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("Failed to load latest login session", error.message);
    return null;
  }
  return data as {
    id: string;
    logged_in_at: string;
    logged_out_at: string | null;
    last_seen_at: string | null;
  } | null;
}

function pickLogoutAt(
  loginAt: string,
  closedAt: string | undefined,
  nowIso: string
): string {
  const loginMs = new Date(loginAt).getTime();
  const nowMs = new Date(nowIso).getTime();
  let atMs = nowMs;
  if (closedAt) {
    const closedMs = new Date(closedAt).getTime();
    if (!Number.isNaN(closedMs)) atMs = closedMs;
  }
  if (!Number.isNaN(loginMs) && atMs < loginMs) atMs = nowMs;
  if (atMs > nowMs + 120_000) atMs = nowMs;
  return new Date(atMs).toISOString();
}

function isSoftUnload(loggedOutAt: string | null): boolean {
  if (!loggedOutAt) return true;
  const outMs = new Date(loggedOutAt).getTime();
  if (Number.isNaN(outMs)) return false;
  return Date.now() - outMs < SOFT_UNLOAD_RESUME_MS;
}

/**
 * Stamp Log Out on the latest open session.
 * Unload path skips only the immediate post-login redirect.
 */
export async function recordLogout(
  userId: string,
  options: { fromUnload?: boolean; closedAt?: string } = {}
): Promise<void> {
  const admin = getAdminClient();
  const session = await latestSession(userId);
  if (!session) return;

  // Allow re-stamp when a soft unload was cleared; skip if a committed logout exists.
  if (session.logged_out_at && !isSoftUnload(session.logged_out_at)) {
    return;
  }

  if (options.fromUnload) {
    const loginMs = new Date(session.logged_in_at).getTime();
    if (!Number.isNaN(loginMs) && Date.now() - loginMs < UNLOAD_LOGIN_GRACE_MS) {
      return;
    }
  }

  const now = new Date().toISOString();
  const loggedOutAt = pickLogoutAt(session.logged_in_at, options.closedAt, now);
  const { error } = await admin
    .from("login_sessions")
    .update({ logged_out_at: loggedOutAt, last_seen_at: loggedOutAt })
    .eq("id", session.id);
  if (error) console.error("Failed to record logout", error.message);
}

/**
 * Undo a soft unload (refresh / fast refresh) only.
 * Never clears a real Log Out after the soft window.
 */
export async function resumeSession(userId: string): Promise<void> {
  const admin = getAdminClient();
  const session = await latestSession(userId);
  if (!session) return;

  if (session.logged_out_at && !isSoftUnload(session.logged_out_at)) {
    return;
  }

  const now = new Date().toISOString();
  const { error } = await admin
    .from("login_sessions")
    .update({ logged_out_at: null, last_seen_at: now })
    .eq("id", session.id);
  if (error) console.error("Failed to resume login session", error.message);
}

/** Heartbeat while the app is open. Does not clear a committed Log Out. */
export async function touchPresence(userId: string): Promise<void> {
  const admin = getAdminClient();
  const session = await latestSession(userId);
  if (!session) return;

  if (session.logged_out_at) {
    if (isSoftUnload(session.logged_out_at)) {
      await resumeSession(userId);
    }
    return;
  }

  const now = new Date().toISOString();
  const { error } = await admin
    .from("login_sessions")
    .update({ last_seen_at: now })
    .eq("id", session.id);
  if (error) console.error("Failed to touch login presence", error.message);
}
