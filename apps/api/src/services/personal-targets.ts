import {
  comparePersonalTargets,
  isBeforeTodayIst,
  istInstant,
  parseAsIst,
  personalTargetStatus,
  type PersonalTarget,
  type PersonalTargetCounts,
} from "@rajshree/shared";
import { AppError } from "../lib/errors";
import { getAdminClient } from "../lib/supabase";

type PersonalTargetRow = Omit<PersonalTarget, "display_status">;

const MISSING_TABLE =
  "Personal targets are not set up yet. Run supabase/migrations/008_personal_targets.sql in the Supabase SQL editor.";

function isMissingRelation(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    (error.message || "").toLowerCase().includes("personal_targets")
  );
}

function missingTableError(): AppError {
  return new AppError(503, MISSING_TABLE, "not_configured");
}

function deadlineInstant(value: string): Date {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return istInstant(trimmed, "23:59:59");
  return parseAsIst(trimmed);
}

function withStatus(row: PersonalTargetRow, now = new Date()): PersonalTarget {
  return {
    ...row,
    display_status: personalTargetStatus(row.deadline, row.completed_at, now),
  };
}

export async function personalTargetCounts(userId: string): Promise<PersonalTargetCounts> {
  const admin = getAdminClient();
  const { data, error } = await admin
    .from("personal_targets")
    .select("deadline")
    .eq("user_id", userId)
    .is("completed_at", null);
  if (error) {
    if (isMissingRelation(error)) return { pending: 0, overdue: 0 };
    throw error;
  }

  const now = Date.now();
  let overdue = 0;
  for (const row of data || []) {
    if (new Date(row.deadline).getTime() < now) overdue += 1;
  }
  return { pending: (data || []).length, overdue };
}

export async function listPersonalTargets(
  userId: string,
  status: "pending" | "overdue"
): Promise<PersonalTarget[]> {
  const admin = getAdminClient();
  const { data, error } = await admin
    .from("personal_targets")
    .select("id, user_id, title, deadline, priority, completed_at, created_at, updated_at")
    .eq("user_id", userId)
    .is("completed_at", null);
  if (error) {
    if (isMissingRelation(error)) throw missingTableError();
    throw error;
  }

  const now = new Date();
  const rows = ((data || []) as PersonalTargetRow[])
    .map((row) => withStatus(row, now))
    .filter((row) => (status === "overdue" ? row.display_status === "overdue" : true));
  rows.sort(comparePersonalTargets);
  return rows;
}

export async function createPersonalTargets(
  userId: string,
  tasks: { title: string; deadline: string; priority: boolean }[]
): Promise<PersonalTarget[]> {
  const prepared = tasks.map((task) => {
    const deadline = deadlineInstant(task.deadline);
    if (Number.isNaN(deadline.getTime())) {
      throw new AppError(400, "Invalid deadline", "validation_error");
    }
    if (isBeforeTodayIst(deadline)) {
      throw new AppError(400, "Deadline must be today or a future date", "validation_error");
    }
    return {
      user_id: userId,
      title: task.title.trim(),
      deadline: deadline.toISOString(),
      priority: task.priority,
    };
  });

  const admin = getAdminClient();
  const { data, error } = await admin
    .from("personal_targets")
    .insert(prepared)
    .select("id, user_id, title, deadline, priority, completed_at, created_at, updated_at");
  if (error) {
    if (isMissingRelation(error)) throw missingTableError();
    throw error;
  }

  const now = new Date();
  return ((data || []) as PersonalTargetRow[]).map((row) => withStatus(row, now));
}

export async function updatePersonalTarget(
  userId: string,
  id: string,
  patch: { title?: string; deadline?: string; priority?: boolean; completed?: boolean }
): Promise<PersonalTarget> {
  const changes: {
    title?: string;
    deadline?: string;
    priority?: boolean;
    completed_at?: string | null;
  } = {};
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (!title) throw new AppError(400, "Each row needs a task", "validation_error");
    changes.title = title;
  }
  if (patch.deadline !== undefined) {
    const deadline = deadlineInstant(patch.deadline);
    if (Number.isNaN(deadline.getTime())) {
      throw new AppError(400, "Invalid deadline", "validation_error");
    }
    changes.deadline = deadline.toISOString();
  }
  if (patch.priority !== undefined) changes.priority = patch.priority;
  if (patch.completed === true) changes.completed_at = new Date().toISOString();
  if (patch.completed === false) changes.completed_at = null;

  const admin = getAdminClient();
  const { data, error } = await admin
    .from("personal_targets")
    .update(changes)
    .eq("id", id)
    .eq("user_id", userId)
    .select("id, user_id, title, deadline, priority, completed_at, created_at, updated_at")
    .maybeSingle();
  if (error) {
    if (isMissingRelation(error)) throw missingTableError();
    throw error;
  }
  if (!data) throw new AppError(404, "Personal target not found", "not_found");
  return withStatus(data as PersonalTargetRow);
}
