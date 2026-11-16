import {
  addCalendarDays,
  compareDelegatedTaskOrder,
  computeDisplayStatus,
  isLateLogin,
  istDateString,
  istInstant,
  matchesDisplayStatusFilter,
  recurringScheduleDisplayStatus,
  todayIst,
} from "@rajshree/shared";
import type { DisplayStatus, RecurringSchedule, Task } from "@rajshree/shared";
import { isWorkingDay } from "../lib/recurrence";
import { getAdminClient } from "../lib/supabase";
import { personalTargetCounts } from "./personal-targets";
import { completedCurrentOccurrenceIds } from "./recurring";

const PROFILE_SELECT = "id, first_name, last_name, username";

export function withDisplayStatus<T extends { lifecycle: Task["lifecycle"]; deadline: string }>(
  task: T,
  now = new Date()
): T & { display_status: DisplayStatus } {
  return {
    ...task,
    display_status: computeDisplayStatus(task.lifecycle, task.deadline, now),
  };
}

export async function getTaskById(id: string) {
  const admin = getAdminClient();
  const { data, error } = await admin
    .from("tasks")
    .select(
      `*, delegator:profiles!tasks_delegator_id_fkey(${PROFILE_SELECT}), receiver:profiles!tasks_receiver_id_fkey(${PROFILE_SELECT})`
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? withDisplayStatus(data as Task) : null;
}

export function canViewTask(
  task: { receiver_id: string; delegator_id: string },
  userId: string,
  role: string
): boolean {
  if (role === "admin") return true;
  return task.receiver_id === userId || task.delegator_id === userId;
}

export interface ListTasksParams {
  view?: "received" | "delegated" | "all" | "approvals";
  status?: DisplayStatus | "all";
  frequency?: string;
  delegator_id?: string;
  receiver_id?: string;
  from?: string;
  to?: string;
  q?: string;
  sort?: "deadline" | "created_at" | "status";
  order?: "asc" | "desc";
  page: number;
  pageSize: number;
  userId: string;
  role: string;
}

export async function listTasks(params: ListTasksParams) {
  const admin = getAdminClient();
  const nowIso = new Date().toISOString();
  const frequencyFilter =
    params.frequency && params.frequency !== "all" ? params.frequency : null;
  const scheduleSelect = frequencyFilter
    ? `recurring_schedules!inner(frequency, start_date)`
    : `recurring_schedules(frequency, start_date)`;

  let query = admin
    .from("tasks")
    .select(
      `*, delegator:profiles!tasks_delegator_id_fkey(${PROFILE_SELECT}), receiver:profiles!tasks_receiver_id_fkey(${PROFILE_SELECT}), ${scheduleSelect}, task_occurrences(occurrence_date)`,
      { count: "exact" }
    )
    // Cleared finished tasks stay stored for on-time stats, with cancelled_at set.
    .or("lifecycle.neq.completed,cancelled_at.is.null");

  const view = params.view || "received";
  if (view === "received") {
    query = query.eq("receiver_id", params.userId);
  } else if (view === "delegated") {
    query = query.eq("delegator_id", params.userId);
  } else if (view === "approvals") {
    query = query
      .eq("delegator_id", params.userId)
      .eq("lifecycle", "awaiting_approval");
  } else if (view === "all") {
    if (params.role !== "admin") {
      query = query.or(
        `receiver_id.eq.${params.userId},delegator_id.eq.${params.userId}`
      );
    }
  }

  if (params.delegator_id) query = query.eq("delegator_id", params.delegator_id);
  if (params.receiver_id) query = query.eq("receiver_id", params.receiver_id);
  if (params.from) query = query.gte("deadline", params.from);
  if (params.to) query = query.lte("deadline", params.to);
  if (params.q) {
    query = query.or(
      `title.ilike.%${params.q}%,description.ilike.%${params.q}%`
    );
  }

  if (frequencyFilter) {
    query = query
      .not("recurring_schedule_id", "is", null)
      .eq("recurring_schedules.frequency", frequencyFilter);
  }

  // Push display-status filters into SQL so count + page ranges stay accurate.
  if (params.status && params.status !== "all") {
    const pendingIncludesOverdue = view === "received" || view === "delegated";
    if (params.status === "cancelled") {
      query = query.eq("lifecycle", "cancelled");
    } else if (params.status === "completed") {
      query = query.eq("lifecycle", "completed");
    } else if (params.status === "sent_for_approval") {
      query = query.eq("lifecycle", "awaiting_approval");
    } else if (params.status === "overdue") {
      query = query.eq("lifecycle", "active").lt("deadline", nowIso);
    } else if (params.status === "pending") {
      query = query.eq("lifecycle", "active");
      if (!pendingIncludesOverdue) {
        query = query.gte("deadline", nowIso);
      }
    }
  }

  const ascending = (params.order || "asc") === "asc";
  if (view === "delegated") {
    // Approximate overdue-first ordering: soonest deadlines first among open work.
    query = query.order("deadline", { ascending: true });
  } else if (params.sort === "status") {
    query = query.order("lifecycle", { ascending }).order("deadline", { ascending: true });
  } else {
    const sortCol = params.sort === "created_at" ? "created_at" : "deadline";
    query = query.order(sortCol, { ascending });
  }

  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  const { data, error, count } = await query.range(from, to);
  if (error) throw error;

  let rows = (data || []).map((t) => withDisplayStatus(t as Task));

  // Safety net if a row still doesn't match (e.g. clock skew on overdue/pending).
  if (params.status && params.status !== "all") {
    const pendingIncludesOverdue = view === "received" || view === "delegated";
    rows = rows.filter((t) => {
      if (
        pendingIncludesOverdue &&
        params.status === "pending" &&
        (t.display_status === "pending" || t.display_status === "overdue")
      ) {
        return true;
      }
      return matchesDisplayStatusFilter(t.display_status, params.status);
    });
  }

  if (view === "delegated") {
    rows.sort((a, b) =>
      compareDelegatedTaskOrder(
        { status: a.display_status, deadline: a.deadline, title: a.title },
        { status: b.display_status, deadline: b.deadline, title: b.title }
      )
    );
  }

  return {
    data: rows,
    page: params.page,
    pageSize: params.pageSize,
    total: count ?? rows.length,
  };
}

/** Open tasks whose deadline is already past. Admin only. */
export async function listOverdueTasks() {
  const admin = getAdminClient();
  const now = new Date();
  const { data, error } = await admin
    .from("tasks")
    .select(
      `id, title, deadline, lifecycle, receiver_id, delegator_id, recurring_schedule_id, created_at,
       delegator:profiles!tasks_delegator_id_fkey(${PROFILE_SELECT}),
       receiver:profiles!tasks_receiver_id_fkey(${PROFILE_SELECT}),
       recurring_schedules(frequency),
       task_occurrences(occurrence_date)`
    )
    .eq("lifecycle", "active")
    .lt("deadline", now.toISOString());
  if (error) throw error;

  const person = (
    value:
      | { first_name: string; last_name: string; username: string; id: string }
      | { first_name: string; last_name: string; username: string; id: string }[]
      | null
  ) => (Array.isArray(value) ? value[0] : value) ?? undefined;

  return (data || [])
    .map((task) =>
      withDisplayStatus(
        {
          ...task,
          receiver: person(task.receiver),
          delegator: person(task.delegator),
        } as unknown as Task,
        now
      )
    )
    .sort((a, b) => {
      const receiverA = a.receiver
        ? `${a.receiver.first_name} ${a.receiver.last_name}`
        : "";
      const receiverB = b.receiver
        ? `${b.receiver.first_name} ${b.receiver.last_name}`
        : "";
      const byReceiver = receiverA.localeCompare(receiverB, undefined, { sensitivity: "base" });
      if (byReceiver !== 0) return byReceiver;
      const byDeadline = a.deadline.localeCompare(b.deadline);
      if (byDeadline !== 0) return byDeadline;
      return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    });
}

function emptyStatusCounts() {
  return {
    pending: 0,
    completed: 0,
    overdue: 0,
    sent_for_approval: 0,
  };
}

function addStatus(
  summary: ReturnType<typeof emptyStatusCounts>,
  status: string
) {
  if (status === "pending") summary.pending += 1;
  else if (status === "completed") summary.completed += 1;
  else if (status === "overdue") {
    summary.overdue += 1;
    summary.pending += 1;
  }
  else if (status === "sent_for_approval") summary.sent_for_approval += 1;
}

function countByDisplayStatus(
  rows: { lifecycle: Task["lifecycle"]; deadline: string }[],
  schedules: {
    id?: string;
    is_active: boolean;
    is_paused: boolean;
    start_date?: string | null;
    next_occurrence_at: string | null;
    current_occurrence_completed?: boolean;
  }[],
  blockedScheduleIds: Set<string>,
  now: Date
) {
  const summary = emptyStatusCounts();
  for (const row of rows) {
    addStatus(summary, computeDisplayStatus(row.lifecycle, row.deadline, now));
  }
  for (const schedule of schedules) {
    const status = countedScheduleStatus(schedule, blockedScheduleIds, now);
    if (status) addStatus(summary, status);
  }
  return summary;
}

/** Same inclusion rules as the Members Details box counts. Null means not counted. */
function countedScheduleStatus(
  schedule: {
    id?: string;
    is_active: boolean;
    is_paused: boolean;
    start_date?: string | null;
    next_occurrence_at: string | null;
    current_occurrence_completed?: boolean;
  },
  blockedScheduleIds: Set<string>,
  now: Date
): DisplayStatus | null {
  if (schedule.id && blockedScheduleIds.has(schedule.id)) return null;
  if (schedule.is_active && !schedule.is_paused) {
    const opens = schedule.start_date
      ? String(schedule.start_date).slice(0, 10)
      : schedule.next_occurrence_at
        ? istDateString(new Date(schedule.next_occurrence_at))
        : "";
    if (!opens || opens > istDateString(now)) return null;
  }
  if (schedule.is_active && schedule.is_paused && schedule.current_occurrence_completed) {
    return null;
  }
  return recurringScheduleDisplayStatus(schedule, now);
}

function emptyPunctuality() {
  return punctualityFromCounts(0, 0);
}

/** Working days from account creation through today. A day with no sign-in counts as late. */
async function loginPunctualityForUser(userId: string) {
  const admin = getAdminClient();
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("created_at, work_days")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) throw profileError;

  const sessions: { logged_in_at: string }[] = [];
  const pageSize = 1000;
  for (let page = 0; page < 20; page += 1) {
    const { data, error } = await admin
      .from("login_sessions")
      .select("logged_in_at")
      .eq("user_id", userId)
      .order("logged_in_at", { ascending: true })
      .range(page * pageSize, page * pageSize + pageSize - 1);
    if (error) {
      const missing =
        error.code === "PGRST205" ||
        error.code === "42P01" ||
        error.message.includes("login_sessions");
      if (missing) return emptyPunctuality();
      throw error;
    }
    sessions.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }

  const earliest = new Map<string, number>();
  for (const session of sessions) {
    const at = new Date(session.logged_in_at);
    if (Number.isNaN(at.getTime())) continue;
    const day = istDateString(at);
    const current = earliest.get(day);
    if (current === undefined || at.getTime() < current) earliest.set(day, at.getTime());
  }

  const workDays = profile?.work_days === 6 ? 6 : 7;
  const created = profile?.created_at ? new Date(profile.created_at) : null;
  const start =
    created && !Number.isNaN(created.getTime()) ? istDateString(created) : [...earliest.keys()].sort()[0];
  const end = todayIst();
  if (!start || start > end) return emptyPunctuality();

  let onTime = 0;
  let late = 0;
  let day = start;
  for (let guard = 0; guard < 4000 && day <= end; guard += 1) {
    if (isWorkingDay(istInstant(day, "12:00:00"), workDays)) {
      const at = earliest.get(day);
      if (at === undefined || isLateLogin(new Date(at))) late += 1;
      else onTime += 1;
    }
    day = addCalendarDays(day, 1);
  }
  return punctualityFromCounts(onTime, late);
}

function punctualityFromCounts(onTime: number, late: number) {
  const completed = onTime + late;
  const onTimePercent = completed === 0 ? 0 : Math.round((onTime / completed) * 100);
  return {
    completed,
    on_time: onTime,
    late,
    on_time_percent: onTimePercent,
    late_percent: completed === 0 ? 0 : 100 - onTimePercent,
  };
}

function punctualityFromCompleted(
  rows: { lifecycle: string; deadline: string; completed_at: string | null }[]
) {
  let onTime = 0;
  let late = 0;
  for (const row of rows) {
    if (row.lifecycle !== "completed" || !row.completed_at) continue;
    if (new Date(row.completed_at).getTime() <= new Date(row.deadline).getTime()) {
      onTime += 1;
    } else {
      late += 1;
    }
  }
  return punctualityFromCounts(onTime, late);
}

function withArchivedPunctuality(
  live: ReturnType<typeof punctualityFromCounts>,
  archived: { on_time: number; late: number } | undefined
) {
  if (!archived || (archived.on_time === 0 && archived.late === 0)) return live;
  return punctualityFromCounts(live.on_time + archived.on_time, live.late + archived.late);
}

let warnedMissingPunctualityArchive = false;

/** Totals for completed tasks already removed by Clear Finished Tasks. */
async function loadPunctualityArchive(receiverIds: string[]) {
  const totals = new Map<string, { on_time: number; late: number }>();
  const ids = [...new Set(receiverIds.filter(Boolean))];
  if (!ids.length) return totals;

  const admin = getAdminClient();
  const { data, error } = await admin
    .from("punctuality_archive")
    .select("receiver_id, on_time, late")
    .in("receiver_id", ids);
  if (error) {
    const missing =
      error.code === "PGRST205" ||
      error.code === "42P01" ||
      error.message.includes("punctuality_archive");
    if (missing) {
      if (!warnedMissingPunctualityArchive) {
        warnedMissingPunctualityArchive = true;
        console.warn(
          "punctuality_archive is missing. Run supabase/migrations/007_punctuality_archive.sql so cleared tasks keep on-time percentages."
        );
      }
      return totals;
    }
    throw error;
  }
  for (const row of data || []) {
    totals.set(row.receiver_id, {
      on_time: Number(row.on_time) || 0,
      late: Number(row.late) || 0,
    });
  }
  return totals;
}

export async function dashboardSummary(userId: string, _role: string) {
  const admin = getAdminClient();
  const involved = `receiver_id.eq.${userId},delegator_id.eq.${userId}`;
  const [tasksRes, schedulesRes] = await Promise.all([
    admin
      .from("tasks")
      .select(
        "lifecycle, deadline, completed_at, cancelled_at, receiver_id, delegator_id, recurring_schedule_id"
      )
      .or(involved)
      .neq("lifecycle", "cancelled"),
    admin
      .from("recurring_schedules")
      .select(
        "id, is_active, is_paused, start_date, next_occurrence_at, receiver_id, delegator_id"
      )
      .or(involved),
  ]);
  if (tasksRes.error) throw tasksRes.error;
  if (schedulesRes.error) throw schedulesRes.error;

  const tasks = tasksRes.data || [];
  const schedules = schedulesRes.data || [];
  const open = tasks.filter(
    (task) => task.lifecycle === "active" || task.lifecycle === "awaiting_approval"
  );
  const receivedOpen = open.filter((task) => task.receiver_id === userId);
  const delegatedOpen = open.filter((task) => task.delegator_id === userId);
  const receivedCompleted = tasks.filter(
    (task) => task.receiver_id === userId && task.lifecycle === "completed"
  );
  const delegatedCompleted = tasks.filter(
    (task) => task.delegator_id === userId && task.lifecycle === "completed"
  );
  const blockedScheduleIds = new Set(
    open
      .map((task) => task.recurring_schedule_id)
      .filter((id): id is string => Boolean(id))
  );
  const receivedSchedules = schedules.filter((schedule) => schedule.receiver_id === userId);
  const delegatedSchedules = schedules.filter((schedule) => schedule.delegator_id === userId);
  const paused = schedules.filter((schedule) => schedule.is_active && schedule.is_paused);
  const finished = await completedCurrentOccurrenceIds(paused);
  const withFinished = <
    T extends {
      id: string;
      is_active: boolean;
      is_paused: boolean;
      start_date?: string | null;
      next_occurrence_at: string | null;
    },
  >(
    rows: T[]
  ) =>
    rows.map((schedule) => ({
      ...schedule,
      current_occurrence_completed: finished.has(schedule.id),
    }));
  const now = new Date();
  const received = countByDisplayStatus(
    receivedOpen,
    withFinished(receivedSchedules),
    blockedScheduleIds,
    now
  );
  const delegated = countByDisplayStatus(
    delegatedOpen,
    withFinished(delegatedSchedules),
    blockedScheduleIds,
    now
  );
  const stillListed = (task: { cancelled_at: string | null }) => !task.cancelled_at;
  received.completed = receivedCompleted.filter(stillListed).length;
  delegated.completed = delegatedCompleted.filter(stillListed).length;
  const archive = await loadPunctualityArchive([userId]);
  const personal = await personalTargetCounts(userId);
  const loginPunctuality = await loginPunctualityForUser(userId);
  return {
    received,
    delegated,
    punctuality: withArchivedPunctuality(
      punctualityFromCompleted(receivedCompleted),
      archive.get(userId)
    ),
    login_punctuality: loginPunctuality,
    personal,
  };
}

export async function membersDetailsSummary() {
  const admin = getAdminClient();
  const [profilesRes, tasksRes, schedulesRes, openRes] = await Promise.all([
    admin
      .from("profiles")
      .select("id, first_name, last_name, username, role, is_active, work_days")
      .order("last_name", { ascending: true }),
    admin
      .from("tasks")
      .select(
        "lifecycle, deadline, completed_at, cancelled_at, receiver_id, delegator_id, recurring_schedule_id"
      )
      .neq("lifecycle", "cancelled"),
    admin
      .from("recurring_schedules")
      .select("id, is_active, is_paused, start_date, next_occurrence_at, receiver_id, delegator_id"),
    admin
      .from("tasks")
      .select("recurring_schedule_id, receiver_id, delegator_id")
      .eq("lifecycle", "active")
      .not("recurring_schedule_id", "is", null),
  ]);
  if (profilesRes.error) throw profilesRes.error;
  if (tasksRes.error) throw tasksRes.error;
  if (schedulesRes.error) throw schedulesRes.error;
  if (openRes.error) throw openRes.error;

  const profiles = profilesRes.data || [];
  const tasks = tasksRes.data || [];
  const schedules = schedulesRes.data || [];
  const paused = schedules.filter((s) => s.is_active && s.is_paused);
  const finished = await completedCurrentOccurrenceIds(paused);
  const now = new Date();

  const openByUser = new Map<string, Set<string>>();
  for (const row of openRes.data || []) {
    const scheduleId = row.recurring_schedule_id;
    if (!scheduleId) continue;
    for (const userId of [row.receiver_id, row.delegator_id]) {
      if (!userId) continue;
      let set = openByUser.get(userId);
      if (!set) {
        set = new Set();
        openByUser.set(userId, set);
      }
      set.add(scheduleId);
    }
  }

  const receivedTasks = new Map<string, typeof tasks>();
  const delegatedTasks = new Map<string, typeof tasks>();
  for (const task of tasks) {
    if (task.receiver_id) {
      const list = receivedTasks.get(task.receiver_id) || [];
      list.push(task);
      receivedTasks.set(task.receiver_id, list);
    }
    if (task.delegator_id) {
      const list = delegatedTasks.get(task.delegator_id) || [];
      list.push(task);
      delegatedTasks.set(task.delegator_id, list);
    }
  }

  type ScheduleRow = (typeof schedules)[number];
  const receivedSchedules = new Map<string, ScheduleRow[]>();
  const delegatedSchedules = new Map<string, ScheduleRow[]>();
  for (const schedule of schedules) {
    if (schedule.receiver_id) {
      const list = receivedSchedules.get(schedule.receiver_id) || [];
      list.push(schedule);
      receivedSchedules.set(schedule.receiver_id, list);
    }
    if (schedule.delegator_id) {
      const list = delegatedSchedules.get(schedule.delegator_id) || [];
      list.push(schedule);
      delegatedSchedules.set(schedule.delegator_id, list);
    }
  }

  const withFinished = (rows: ScheduleRow[]) =>
    rows.map((schedule) => ({
      ...schedule,
      current_occurrence_completed: finished.has(schedule.id),
    }));

  const archive = await loadPunctualityArchive(profiles.map((profile) => profile.id));

  return profiles.map((profile) => {
    const blocked = openByUser.get(profile.id) || new Set<string>();
    const receivedAll = receivedTasks.get(profile.id) || [];
    const delegatedAll = delegatedTasks.get(profile.id) || [];
    const stillListed = (task: { lifecycle: string; cancelled_at: string | null }) =>
      !(task.lifecycle === "completed" && task.cancelled_at);
    const received = receivedAll.filter(stillListed);
    const delegated = delegatedAll.filter(stillListed);
    return {
      id: profile.id,
      first_name: profile.first_name,
      last_name: profile.last_name,
      username: profile.username,
      role: profile.role,
      is_active: profile.is_active,
      work_days: profile.work_days,
      received: countByDisplayStatus(
        received,
        withFinished(receivedSchedules.get(profile.id) || []),
        blocked,
        now
      ),
      delegated: countByDisplayStatus(
        delegated,
        withFinished(delegatedSchedules.get(profile.id) || []),
        blocked,
        now
      ),
      punctuality: withArchivedPunctuality(
        punctualityFromCompleted(receivedAll),
        archive.get(profile.id)
      ),
    };
  });
}

function boxStatusMatches(
  display: DisplayStatus | undefined,
  status: "pending" | "overdue" | "sent_for_approval"
) {
  if (!display) return false;
  // Overdue rows are included in the Pending box total.
  if (status === "pending") return display === "pending" || display === "overdue";
  return display === status;
}

function personName(person?: { first_name?: string; last_name?: string } | null) {
  return `${person?.first_name || ""} ${person?.last_name || ""}`.trim();
}

function oneProfile<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] || null : value;
}

/** Tasks and schedules that make up one Members Details status box. */
export async function listBoxTasks(params: {
  side: "assigned" | "delegated";
  status: "pending" | "overdue" | "sent_for_approval";
  memberId?: string;
}) {
  const admin = getAdminClient();
  const now = new Date();
  const personColumn = params.side === "assigned" ? "receiver_id" : "delegator_id";

  let taskQuery = admin
    .from("tasks")
    .select(
      `*, delegator:profiles!tasks_delegator_id_fkey(${PROFILE_SELECT}), receiver:profiles!tasks_receiver_id_fkey(${PROFILE_SELECT}), recurring_schedules(frequency, start_date), task_occurrences(occurrence_date)`
    )
    .in("lifecycle", ["active", "awaiting_approval"]);
  if (params.memberId) taskQuery = taskQuery.eq(personColumn, params.memberId);

  let scheduleQuery = admin
    .from("recurring_schedules")
    .select(
      `id, title, frequency, interval, start_date, end_date, is_active, is_paused, next_occurrence_at, delegator_id, receiver_id, created_at,
       delegator:profiles!recurring_schedules_delegator_id_fkey(${PROFILE_SELECT}),
       receiver:profiles!recurring_schedules_receiver_id_fkey(${PROFILE_SELECT})`
    )
    .eq("is_active", true);
  if (params.memberId) scheduleQuery = scheduleQuery.eq(personColumn, params.memberId);

  let openQuery = admin
    .from("tasks")
    .select("recurring_schedule_id, receiver_id, delegator_id")
    .eq("lifecycle", "active")
    .not("recurring_schedule_id", "is", null);
  if (params.memberId) {
    openQuery = openQuery.or(
      `receiver_id.eq.${params.memberId},delegator_id.eq.${params.memberId}`
    );
  }

  const profilePromise = params.memberId
    ? admin
        .from("profiles")
        .select("id, first_name, last_name")
        .eq("id", params.memberId)
        .maybeSingle()
    : Promise.resolve({ data: null, error: null });

  const [tasksRes, schedulesRes, openRes, profileRes] = await Promise.all([
    taskQuery,
    scheduleQuery,
    openQuery,
    profilePromise,
  ]);
  if (tasksRes.error) throw tasksRes.error;
  if (schedulesRes.error) throw schedulesRes.error;
  if (openRes.error) throw openRes.error;
  if (profileRes.error) throw profileRes.error;

  const openByUser = new Map<string, Set<string>>();
  for (const row of openRes.data || []) {
    const scheduleId = row.recurring_schedule_id;
    if (!scheduleId) continue;
    for (const userId of [row.receiver_id, row.delegator_id]) {
      if (!userId) continue;
      let set = openByUser.get(userId);
      if (!set) {
        set = new Set();
        openByUser.set(userId, set);
      }
      set.add(scheduleId);
    }
  }

  const scheduleRows = (schedulesRes.data || []) as unknown as RecurringSchedule[];
  const paused = scheduleRows.filter((schedule) => schedule.is_active && schedule.is_paused);
  const finished = await completedCurrentOccurrenceIds(paused);
  const schedules: RecurringSchedule[] =
    params.status === "sent_for_approval"
      ? []
      : scheduleRows
          .map((schedule) => ({
            ...schedule,
            receiver: oneProfile(schedule.receiver),
            delegator: oneProfile(schedule.delegator),
            description: schedule.description || "",
            approval_required: schedule.approval_required ?? false,
            byweekday: schedule.byweekday ?? null,
            bymonthday: schedule.bymonthday ?? null,
            time_of_day: schedule.time_of_day || "",
            updated_at: schedule.updated_at || schedule.created_at,
            current_occurrence_completed: finished.has(schedule.id),
          }))
          .filter((schedule) => {
            const ownerId = schedule[personColumn];
            const blocked = (ownerId && openByUser.get(ownerId)) || new Set<string>();
            const status = countedScheduleStatus(schedule, blocked, now);
            return status ? boxStatusMatches(status, params.status) : false;
          })
          .sort((a, b) => {
            const personA = params.side === "assigned" ? a.receiver : a.delegator;
            const personB = params.side === "assigned" ? b.receiver : b.delegator;
            const byName = personName(personA).localeCompare(personName(personB), undefined, {
              sensitivity: "base",
            });
            if (byName !== 0) return byName;
            return String(a.next_occurrence_at || "").localeCompare(
              String(b.next_occurrence_at || "")
            );
          });

  const tasks = (tasksRes.data || [])
    .map((task) => withDisplayStatus(task as Task, now))
    .filter((task) => boxStatusMatches(task.display_status, params.status))
    .sort((a, b) => {
      const personA = params.side === "assigned" ? a.receiver : a.delegator;
      const personB = params.side === "assigned" ? b.receiver : b.delegator;
      const byName = personName(personA).localeCompare(personName(personB), undefined, {
        sensitivity: "base",
      });
      if (byName !== 0) return byName;
      return a.deadline.localeCompare(b.deadline);
    });

  return {
    tasks,
    schedules,
    member: profileRes.data,
  };
}
