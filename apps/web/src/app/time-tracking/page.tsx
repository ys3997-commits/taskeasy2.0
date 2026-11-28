"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  addCalendarDays,
  IST_TIME_ZONE,
  isLateLogin,
  istDateString,
  todayIst,
  weekdayOfCalendarDate,
  type LoginSession,
  type Profile,
} from "@rajshree/shared";
import { AppShell } from "@/components/app-shell";
import { Alert, Button, EmptyState, Input, Label, Select } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { downloadTimeTrackingPdf } from "@/lib/time-tracking-export";
import { cn, formatDate, fullName } from "@/lib/utils";

type Tab = "all" | "member";
type WorkDays = 6 | 7;

type DayAttendance = {
  date: string;
  loggedInAt: string | null;
  loggedOutAt: string | null;
};

type AllMemberRow = {
  id: string;
  name: string;
  loggedInAt: string | null;
  loggedOutAt: string | null;
  workDays: WorkDays;
};

/** No heartbeat for this long → treat last_seen as Log Out (crash / power cut). */
const STALE_MS = 60_000;
/** Drop only redirect noise where Log Out is essentially the same second as Log In. */
const REDIRECT_SPURIOUS_MS = 5_000;

/** 6-day week skips Sunday; 7-day week requires every day. */
function requiresLogin(dateStr: string, workDays: WorkDays): boolean {
  if (workDays !== 6) return true;
  return weekdayOfCalendarDate(dateStr) !== 0;
}

function normalizeWorkDays(value: number | null | undefined): WorkDays {
  return value === 7 ? 7 : 6;
}

/** Clock time in IST, e.g. 03:28 AM. */
function formatClock(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: IST_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const hour = read("hour").padStart(2, "0");
  const minute = read("minute").padStart(2, "0");
  const dayPeriod = read("dayPeriod").toUpperCase();
  return `${hour}:${minute} ${dayPeriod}`;
}

/**
 * Log Out time for a session:
 * 1) logged_out_at from Logout button or window/tab close
 * 2) else stale last_seen_at (power-off / crash)
 */
function effectiveLogoutAt(session: LoginSession, nowMs: number): string | null {
  const loginMs = new Date(session.logged_in_at).getTime();
  if (Number.isNaN(loginMs)) return null;

  if (session.logged_out_at) {
    const outMs = new Date(session.logged_out_at).getTime();
    if (!Number.isNaN(outMs) && outMs - loginMs >= REDIRECT_SPURIOUS_MS) {
      return session.logged_out_at;
    }
  }

  if (!session.last_seen_at) return null;
  const seenMs = new Date(session.last_seen_at).getTime();
  if (Number.isNaN(seenMs)) return null;
  if (seenMs - loginMs < REDIRECT_SPURIOUS_MS) return null;
  if (nowMs - seenMs >= STALE_MS) return session.last_seen_at;
  return null;
}

function attendanceByUserDay(sessions: LoginSession[], nowMs = Date.now()) {
  const firstLogin = new Map<string, string>();
  const lastLogout = new Map<string, string>();

  for (const session of sessions) {
    const loginDay = istDateString(new Date(session.logged_in_at));
    const loginKey = `${session.user_id}:${loginDay}`;
    const currentLogin = firstLogin.get(loginKey);
    if (
      !currentLogin ||
      new Date(session.logged_in_at).getTime() < new Date(currentLogin).getTime()
    ) {
      firstLogin.set(loginKey, session.logged_in_at);
    }

    const logoutAt = effectiveLogoutAt(session, nowMs);
    if (logoutAt) {
      const logoutDay = istDateString(new Date(logoutAt));
      const logoutKey = `${session.user_id}:${logoutDay}`;
      const currentLogout = lastLogout.get(logoutKey);
      if (
        !currentLogout ||
        new Date(logoutAt).getTime() > new Date(currentLogout).getTime()
      ) {
        lastLogout.set(logoutKey, logoutAt);
      }
    }
  }

  return { firstLogin, lastLogout };
}

function openWhatsApp(text: string) {
  const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

function buildAllMembersWhatsApp(date: string, rows: AllMemberRow[]) {
  const lines = [
    `Time Tracking - All members`,
    `Date: ${formatDate(date)}`,
    "",
    ...rows.map((row) => {
      const workDay = requiresLogin(date, row.workDays);
      const logIn = !workDay
        ? "Off"
        : row.loggedInAt
          ? formatClock(row.loggedInAt)
          : "Not Log In";
      const logOut = !workDay
        ? "—"
        : row.loggedOutAt
          ? formatClock(row.loggedOutAt)
          : "—";
      return `${row.name}\nLog In: ${logIn}\nLog Out: ${logOut}`;
    }),
  ];
  return lines.join("\n\n");
}

function buildMemberWhatsApp(
  memberName: string,
  startDate: string,
  endDate: string,
  rows: DayAttendance[]
) {
  const range =
    startDate && endDate
      ? `${formatDate(startDate)} to ${formatDate(endDate)}`
      : startDate
        ? `From ${formatDate(startDate)}`
        : endDate
          ? `Until ${formatDate(endDate)}`
          : "All dates";
  const lines = [
    `Time Tracking - ${memberName}`,
    `Range: ${range}`,
    "",
    ...rows.map((row) => {
      const logIn = row.loggedInAt ? formatClock(row.loggedInAt) : "Not Log In";
      const logOut = row.loggedOutAt ? formatClock(row.loggedOutAt) : "—";
      return `${formatDate(row.date)}\nLog In: ${logIn}\nLog Out: ${logOut}`;
    }),
  ];
  return lines.join("\n\n");
}

export default function TimeTrackingPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("all");
  const [staff, setStaff] = useState<Profile[]>([]);
  const [memberId, setMemberId] = useState("");
  const [sessions, setSessions] = useState<LoginSession[]>([]);
  const [error, setError] = useState("");
  const [loadingRows, setLoadingRows] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [allDate, setAllDate] = useState(() => todayIst());
  const [memberStartDate, setMemberStartDate] = useState("");
  const [memberEndDate, setMemberEndDate] = useState("");

  useEffect(() => {
    if (loading) return;
    if (!user) router.replace("/login");
  }, [user, loading, router]);

  useEffect(() => {
    if (user?.role !== "admin") return;
    api
      .listStaff()
      .then((res) => setStaff(res.data))
      .catch((err) =>
        setError(err instanceof ApiError ? err.message : "Failed to load team members")
      );
  }, [user]);

  useEffect(() => {
    if (loading || !user) return;
    const isAdmin = user.role === "admin";
    if (isAdmin && tab === "member" && !memberId) {
      setSessions([]);
      setLoadingRows(false);
      return;
    }
    let cancelled = false;
    setLoadingRows(true);
    setError("");
    api
      .loginSessions(isAdmin && tab === "member" ? memberId : undefined)
      .then((res) => {
        if (!cancelled) setSessions(res.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setSessions([]);
          setError(err instanceof ApiError ? err.message : "Failed to load time tracking");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRows(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, loading, tab, memberId]);

  const members = useMemo(
    () =>
      [...staff].sort((a, b) =>
        fullName(a).localeCompare(fullName(b), undefined, { sensitivity: "base" })
      ),
    [staff]
  );

  const { firstLogin, lastLogout } = useMemo(
    () => attendanceByUserDay(sessions),
    [sessions]
  );

  const allRows = useMemo(() => {
    const date = allDate || todayIst();
    return members
      .filter((member) => member.is_active)
      .map((member): AllMemberRow => {
        const key = `${member.id}:${date}`;
        return {
          id: member.id,
          name: fullName(member),
          loggedInAt: firstLogin.get(key) ?? null,
          loggedOutAt: lastLogout.get(key) ?? null,
          workDays: normalizeWorkDays(member.work_days),
        };
      });
  }, [allDate, firstLogin, lastLogout, members]);

  const selectedMember = useMemo(() => {
    if (user?.role === "admin" && tab === "member" && memberId) {
      return members.find((row) => row.id === memberId) ?? null;
    }
    return null;
  }, [user?.role, tab, memberId, members]);

  const selectedMemberName = useMemo(() => {
    if (selectedMember) return fullName(selectedMember);
    if (user && user.role !== "admin") return fullName(user);
    return "";
  }, [selectedMember, user]);

  const selectedWorkDays = useMemo((): WorkDays => {
    if (selectedMember) return normalizeWorkDays(selectedMember.work_days);
    return normalizeWorkDays(user?.work_days);
  }, [selectedMember, user?.work_days]);

  const dayGroups = useMemo(() => {
    const scopeUserId =
      user?.role === "admin" && tab === "member" && memberId
        ? memberId
        : user?.id ?? "";
    if (!scopeUserId) return [] as DayAttendance[];

    const dates = new Set<string>();
    for (const [key, at] of firstLogin) {
      if (!key.startsWith(`${scopeUserId}:`)) continue;
      dates.add(istDateString(new Date(at)));
    }
    for (const [key, at] of lastLogout) {
      if (!key.startsWith(`${scopeUserId}:`)) continue;
      dates.add(istDateString(new Date(at)));
    }

    const sorted = [...dates].sort();
    if (sorted.length === 0) return [] as DayAttendance[];

    const today = todayIst();
    const rangeStart = memberStartDate || sorted[0];
    const rangeEnd = memberEndDate || today;
    const from = rangeStart <= rangeEnd ? rangeStart : rangeEnd;
    const to = rangeStart <= rangeEnd ? rangeEnd : rangeStart;

    const rows: DayAttendance[] = [];
    for (let cursor = from; cursor <= to; cursor = addCalendarDays(cursor, 1)) {
      if (!requiresLogin(cursor, selectedWorkDays)) continue;
      const key = `${scopeUserId}:${cursor}`;
      rows.push({
        date: cursor,
        loggedInAt: firstLogin.get(key) ?? null,
        loggedOutAt: lastLogout.get(key) ?? null,
      });
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }, [
    firstLogin,
    lastLogout,
    selectedWorkDays,
    user,
    tab,
    memberId,
    memberStartDate,
    memberEndDate,
  ]);

  async function onDownloadPdf() {
    if (!selectedMemberName || dayGroups.length === 0) return;
    setExportingPdf(true);
    setError("");
    try {
      await downloadTimeTrackingPdf(
        selectedMemberName,
        dayGroups.map((row) => ({
          date: row.date,
          logIn: row.loggedInAt ? formatClock(row.loggedInAt) : "Not Log In",
          logOut: row.loggedOutAt ? formatClock(row.loggedOutAt) : "—",
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not download PDF");
    } finally {
      setExportingPdf(false);
    }
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-50 text-ink-500">
        Loading…
      </div>
    );
  }

  const isAdmin = user.role === "admin";
  const showMemberDetail = !isAdmin || (tab === "member" && !!memberId);
  const viewDate = allDate || todayIst();

  return (
    <AppShell>
      <h1 className="font-display text-3xl font-semibold text-ink-900">Time Tracking</h1>
      {isAdmin ? null : (
        <p className="mt-2 text-sm text-ink-500">Your first sign-in and last sign-out each day.</p>
      )}

      {isAdmin ? (
        <div className="mt-6 grid grid-cols-2 rounded-md border border-ink-200 bg-white p-1 sm:inline-flex">
          {(
            [
              ["all", "All members"],
              ["member", "One member"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={cn(
                "rounded px-4 py-2 text-sm font-medium",
                tab === value ? "bg-brand-600 text-white" : "text-ink-700 hover:bg-ink-50"
              )}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <div className="mt-4">
          <Alert>{error}</Alert>
        </div>
      ) : null}

      {isAdmin && tab === "all" ? (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="max-w-xs flex-1">
            <Label htmlFor="time-tracking-all-date">Date</Label>
            <Input
              id="time-tracking-all-date"
              type="date"
              value={allDate}
              max={todayIst()}
              onChange={(e) => setAllDate(e.target.value || todayIst())}
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            disabled={allRows.length === 0}
            onClick={() => openWhatsApp(buildAllMembersWhatsApp(viewDate, allRows))}
          >
            WhatsApp
          </Button>
        </div>
      ) : null}

      {isAdmin && tab === "member" ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
          <div className="sm:col-span-2 lg:col-span-1">
            <Label htmlFor="time-tracking-member">Member</Label>
            <Select
              id="time-tracking-member"
              value={memberId}
              onChange={(e) => setMemberId(e.target.value)}
            >
              <option value="">Select a member</option>
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {fullName(member)}
                  {member.is_active ? "" : " (inactive)"}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="time-tracking-start">Start Date</Label>
            <Input
              id="time-tracking-start"
              type="date"
              value={memberStartDate}
              max={memberEndDate || todayIst()}
              onChange={(e) => setMemberStartDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="time-tracking-end">End Date</Label>
            <Input
              id="time-tracking-end"
              type="date"
              value={memberEndDate}
              min={memberStartDate || undefined}
              max={todayIst()}
              onChange={(e) => setMemberEndDate(e.target.value)}
            />
          </div>
        </div>
      ) : null}

      <div className="mt-4">
        {loadingRows ? (
          <p className="text-sm text-ink-500">Loading…</p>
        ) : isAdmin && tab === "member" && !memberId ? (
          <EmptyState
            title="Choose a team member"
            description="Their first sign-in and last sign-out on each date are listed here."
          />
        ) : isAdmin && tab === "all" ? (
          allRows.length === 0 ? (
            <EmptyState
              title="No team members yet"
              description="Add staff to see sign-in and sign-out times here."
            />
          ) : (
            <>
              <p className="mb-3 text-sm text-ink-500">{formatDate(viewDate)}</p>
              <div className="space-y-3 md:hidden">
                {allRows.map((row) => {
                  const workDay = requiresLogin(viewDate, row.workDays);
                  const signedIn = row.loggedInAt !== null;
                  const late =
                    workDay && (!signedIn || isLateLogin(row.loggedInAt as string));
                  const loginLabel = !workDay
                    ? "Off"
                    : signedIn && row.loggedInAt
                      ? formatClock(row.loggedInAt)
                      : "Not Log In";
                  const logoutLabel = !workDay
                    ? "—"
                    : row.loggedOutAt
                      ? formatClock(row.loggedOutAt)
                      : "—";
                  return (
                    <article
                      key={row.id}
                      className={
                        late
                          ? "rounded-lg border border-red-200 bg-red-50 p-4"
                          : "rounded-lg border border-ink-200 bg-white p-4 shadow-sm"
                      }
                    >
                      <h2 className="break-words font-medium text-ink-900">{row.name}</h2>
                      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                        <div>
                          <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-500">
                            Log In
                          </dt>
                          <dd className="mt-0.5 text-ink-800">{loginLabel}</dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-500">
                            Log Out
                          </dt>
                          <dd className="mt-0.5 text-ink-800">{logoutLabel}</dd>
                        </div>
                      </dl>
                    </article>
                  );
                })}
              </div>
              <div className="hidden overflow-x-auto rounded-lg border border-ink-200 bg-white md:block">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-ink-50 text-ink-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">Member Name</th>
                      <th className="px-4 py-3 font-medium">Log In</th>
                      <th className="px-4 py-3 font-medium">Log Out</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allRows.map((row) => {
                      const workDay = requiresLogin(viewDate, row.workDays);
                      const signedIn = row.loggedInAt !== null;
                      const late =
                        workDay && (!signedIn || isLateLogin(row.loggedInAt as string));
                      const loginLabel = !workDay
                        ? "Off"
                        : signedIn && row.loggedInAt
                          ? formatClock(row.loggedInAt)
                          : "Not Log In";
                      const logoutLabel = !workDay
                        ? "—"
                        : row.loggedOutAt
                          ? formatClock(row.loggedOutAt)
                          : "—";
                      return (
                        <tr
                          key={row.id}
                          className={
                            late ? "border-t border-red-100 bg-red-50" : "border-t border-ink-100"
                          }
                        >
                          <td className="px-4 py-3 font-medium text-ink-900">{row.name}</td>
                          <td className="px-4 py-3 text-ink-700">{loginLabel}</td>
                          <td className="px-4 py-3 text-ink-700">{logoutLabel}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )
        ) : showMemberDetail && dayGroups.length === 0 ? (
          <EmptyState
            title={
              sessions.length === 0 ? "No sign-in activity yet" : "No rows in this date range"
            }
            description={
              sessions.length === 0
                ? "Times appear here after someone signs in."
                : "Try a different start or end date."
            }
          />
        ) : showMemberDetail ? (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="font-display text-2xl font-semibold text-ink-900">
                {selectedMemberName}
              </h2>
              {isAdmin && tab === "member" ? (
                <div className="grid grid-cols-2 gap-2 sm:flex sm:w-auto">
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full sm:w-auto"
                    disabled={dayGroups.length === 0}
                    onClick={() =>
                      openWhatsApp(
                        buildMemberWhatsApp(
                          selectedMemberName,
                          memberStartDate,
                          memberEndDate,
                          dayGroups
                        )
                      )
                    }
                  >
                    WhatsApp
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full sm:w-auto"
                    disabled={exportingPdf || dayGroups.length === 0}
                    onClick={() => void onDownloadPdf()}
                  >
                    {exportingPdf ? "Preparing PDF…" : "Download PDF"}
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="space-y-3 md:hidden">
              {dayGroups.map((group) => {
                const late = group.loggedInAt ? isLateLogin(group.loggedInAt) : true;
                return (
                  <article
                    key={group.date}
                    className={
                      late
                        ? "rounded-lg border border-red-200 bg-red-50 p-4"
                        : "rounded-lg border border-ink-200 bg-white p-4 shadow-sm"
                    }
                  >
                    <h3 className="font-medium text-ink-900">{formatDate(group.date)}</h3>
                    <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-500">
                          Log In
                        </dt>
                        <dd className="mt-0.5 text-ink-800">
                          {group.loggedInAt ? formatClock(group.loggedInAt) : "Not Log In"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-500">
                          Log Out
                        </dt>
                        <dd className="mt-0.5 text-ink-800">
                          {group.loggedOutAt ? formatClock(group.loggedOutAt) : "—"}
                        </dd>
                      </div>
                    </dl>
                  </article>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto rounded-lg border border-ink-200 bg-white md:block">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-ink-50 text-ink-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Log In</th>
                    <th className="px-4 py-3 font-medium">Log Out</th>
                  </tr>
                </thead>
                <tbody>
                  {dayGroups.map((group) => {
                    const late = group.loggedInAt ? isLateLogin(group.loggedInAt) : true;
                    return (
                      <tr
                        key={group.date}
                        className={
                          late ? "border-t border-red-100 bg-red-50" : "border-t border-ink-100"
                        }
                      >
                        <td className="px-4 py-3 font-medium text-ink-900">
                          {formatDate(group.date)}
                        </td>
                        <td className="px-4 py-3 text-ink-700">
                          {group.loggedInAt ? formatClock(group.loggedInAt) : "Not Log In"}
                        </td>
                        <td className="px-4 py-3 text-ink-700">
                          {group.loggedOutAt ? formatClock(group.loggedOutAt) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
