export type UserRole = "admin" | "staff";

export type TaskLifecycle =
  | "active"
  | "awaiting_approval"
  | "completed"
  | "cancelled";

export type DisplayStatus =
  | "pending"
  | "completed"
  | "overdue"
  | "sent_for_approval"
  | "cancelled";

export type Frequency =
  | "daily"
  | "weekly"
  | "thrice_monthly"
  | "semi_monthly"
  | "monthly"
  | "quarterly"
  | "half_yearly"
  | "yearly";

/** Approximate period length used for “small → big” frequency ordering. */
export const FREQUENCY_PERIOD_DAYS: Record<Frequency, number> = {
  daily: 1,
  weekly: 7,
  thrice_monthly: 10,
  semi_monthly: 15,
  monthly: 30,
  quarterly: 90,
  half_yearly: 182,
  yearly: 365,
};

/** Frequencies ordered from shortest period to longest. */
export const FREQUENCY_ORDER = (
  Object.keys(FREQUENCY_PERIOD_DAYS) as Frequency[]
).sort((a, b) => FREQUENCY_PERIOD_DAYS[a] - FREQUENCY_PERIOD_DAYS[b]);

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  daily: "Daily",
  weekly: "Weekly",
  thrice_monthly: "Thrice Monthly",
  semi_monthly: "Semi-monthly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  half_yearly: "Half-yearly",
  yearly: "Yearly",
};

export type ApprovalDecision = "approved" | "rejected" | "pending";

export interface Profile {
  id: string;
  first_name: string;
  last_name: string;
  username: string;
  email: string;
  role: UserRole;
  work_days: 6 | 7;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
  updated_at: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  delegator_id: string;
  receiver_id: string;
  deadline: string;
  lifecycle: TaskLifecycle;
  approval_required: boolean;
  recurring_schedule_id: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  display_status?: DisplayStatus;
  delegator?: Pick<Profile, "id" | "first_name" | "last_name" | "username">;
  receiver?: Pick<Profile, "id" | "first_name" | "last_name" | "username">;
  recurring_schedules?:
    | { frequency: Frequency; start_date?: string }
    | { frequency: Frequency; start_date?: string }[]
    | null;
  task_occurrences?:
    | { occurrence_date: string }
    | { occurrence_date: string }[]
    | null;
}

export interface RecurringSchedule {
  id: string;
  title: string;
  description: string;
  delegator_id: string;
  receiver_id: string;
  approval_required: boolean;
  frequency: Frequency;
  interval: number;
  byweekday: number[] | null;
  bymonthday: number | null;
  time_of_day: string;
  start_date: string;
  end_date: string | null;
  next_occurrence_at: string | null;
  is_active: boolean;
  is_paused: boolean;
  /** True when the occurrence at next_occurrence_at was already finished. */
  current_occurrence_completed?: boolean;
  created_at: string;
  updated_at: string;
  receiver?: Pick<Profile, "id" | "first_name" | "last_name" | "username"> | null;
  delegator?: Pick<Profile, "id" | "first_name" | "last_name" | "username"> | null;
}

export interface TaskAttachment {
  id: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  url: string;
}

export interface TaskApproval {
  id: string;
  task_id: string;
  submitted_by: string;
  approver_id: string | null;
  decision: ApprovalDecision;
  comments: string | null;
  submitted_at: string;
  decided_at: string | null;
}

export interface TaskActivityLog {
  id: string;
  task_id: string;
  actor_id: string | null;
  action: string;
  previous_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  created_at: string;
}

export interface LoginSession {
  id: string;
  user_id: string;
  logged_in_at: string;
  /** Last logout on the same IST calendar day as logged_in_at, when known. */
  logged_out_at: string | null;
  /** Last activity while the browser session was open. */
  last_seen_at: string | null;
  user?: Pick<Profile, "id" | "first_name" | "last_name" | "username"> | null;
}

export interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  related_task_id: string | null;
  read_at: string | null;
  created_at: string;
}

export interface TaskStatusCounts {
  pending: number;
  completed: number;
  overdue: number;
  sent_for_approval: number;
}

/** Completion timing for tasks the user finished as receiver. */
export interface PunctualityStats {
  completed: number;
  on_time: number;
  late: number;
  on_time_percent: number;
  late_percent: number;
}

export type PersonalTargetStatus = "pending" | "overdue" | "completed";

export interface PersonalTarget {
  id: string;
  user_id: string;
  title: string;
  deadline: string;
  priority: boolean;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  display_status: PersonalTargetStatus;
}

/** Open personal targets. Pending includes overdue, matching the other dashboard boxes. */
export interface PersonalTargetCounts {
  pending: number;
  overdue: number;
}

export interface DashboardSummary {
  received: TaskStatusCounts;
  delegated: TaskStatusCounts;
  punctuality: PunctualityStats;
  /** First sign-in each working day. No sign-in, or a sign-in at 11:00 AM IST or later, is a delay. */
  login_punctuality: PunctualityStats;
  personal: PersonalTargetCounts;
}

export interface MemberDetailsSummary {
  id: string;
  first_name: string;
  last_name: string;
  username: string;
  role: UserRole;
  is_active: boolean;
  work_days: 6 | 7;
  received: TaskStatusCounts;
  delegated: TaskStatusCounts;
  punctuality: PunctualityStats;
}

export interface PaginatedResult<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}
