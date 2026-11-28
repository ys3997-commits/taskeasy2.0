"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { Profile } from "@rajshree/shared";
import {
  ApiError,
  api,
  beaconSessionEnd,
  clearSession,
  getCachedUser,
  markLoginJustHappened,
  setCachedUser,
  setSession,
  setSessionInvalidatedListener,
} from "./api";

interface AuthContextValue {
  user: Profile | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<Profile>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const PRESENCE_INTERVAL_MS = 15_000;
/** Let login redirect finish before arming close detection. */
const PAGEHIDE_ARM_MS = 2_500;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const forceLogout = useCallback(() => {
    clearSession();
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const { user: me } = await api.me();
      setUser(me);
      setCachedUser(me);
    } catch (err) {
      const authFailed =
        err instanceof ApiError &&
        (err.status === 401 || err.code === "unauthorized");
      if (authFailed) forceLogout();
    }
  }, [forceLogout]);

  useEffect(() => {
    setSessionInvalidatedListener(() => setUser(null));
    return () => setSessionInvalidatedListener(null);
  }, []);

  useEffect(() => {
    const cached = getCachedUser();
    if (cached) setUser(cached);
    const token =
      typeof window !== "undefined" ? sessionStorage.getItem("access_token") : null;
    if (!token) {
      setLoading(false);
      return;
    }
    refreshUser().finally(() => setLoading(false));
  }, [refreshUser]);

  /**
   * Presence model:
   * - Heartbeat → last_seen_at (power-off fallback)
   * - pagehide/beforeunload → Log Out at close time
   * - One resume on mount → undo refresh soft-unload only (server enforces window)
   */
  useEffect(() => {
    if (!user) return;

    let cancelled = false;
    let unloadSent = false;

    void api.sessionResume().catch(() => undefined);

    const beat = () => {
      if (cancelled || document.visibilityState === "hidden") return;
      void api.presence().catch(() => undefined);
    };
    const interval = window.setInterval(beat, PRESENCE_INTERVAL_MS);
    const firstBeat = window.setTimeout(beat, 1_500);

    const endSession = () => {
      if (cancelled || unloadSent) return;
      unloadSent = true;
      beaconSessionEnd();
    };

    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      endSession();
    };

    const onBeforeUnload = () => {
      endSession();
    };

    const arm = window.setTimeout(() => {
      if (cancelled) return;
      window.addEventListener("pagehide", onPageHide);
      window.addEventListener("beforeunload", onBeforeUnload);
    }, PAGEHIDE_ARM_MS);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.clearTimeout(firstBeat);
      window.clearTimeout(arm);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [user]);

  const login = useCallback(async (username: string, password: string) => {
    const result = await api.login(username, password);
    markLoginJustHappened();
    setSession({
      access_token: result.access_token,
      refresh_token: result.refresh_token,
    });
    setUser(result.user);
    setCachedUser(result.user);
    return result.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Still clear the local session if the network call fails.
    } finally {
      forceLogout();
    }
  }, [forceLogout]);

  const value = useMemo(
    () => ({ user, loading, login, logout, refreshUser }),
    [user, loading, login, logout, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
