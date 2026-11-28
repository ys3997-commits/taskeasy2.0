"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { comparePersonalTargets, istCalendarDay, istInstant, type PersonalTarget } from "@rajshree/shared";
import { AppShell } from "@/components/app-shell";
import { PrioritySwitch } from "@/components/priority-switch";
import { Button, EmptyState, Input, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, formatDate } from "@/lib/utils";

type EditDraft = {
  title: string;
  deadline: string;
  priority: boolean;
};

type GroupKey = "priority-overdue" | "overdue" | "pending";

const GROUP_LABEL: Record<GroupKey, string> = {
  "priority-overdue": "Priority overdue",
  overdue: "Overdue",
  pending: "Pending",
};

function PersonalTargetsInner() {
  const searchParams = useSearchParams();
  const status = searchParams.get("status") === "overdue" ? "overdue" : "pending";
  const [tasks, setTasks] = useState<PersonalTarget[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actingId, setActingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    api
      .personalTargets(status)
      .then((res) => {
        if (!cancelled) setTasks(res.data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load tasks");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status]);

  const ordered = useMemo(() => [...tasks].sort(comparePersonalTargets), [tasks]);
  const groups = useMemo(() => {
    const buckets: { key: GroupKey; tasks: PersonalTarget[] }[] = [
      {
        key: "priority-overdue",
        tasks: ordered.filter((task) => task.display_status === "overdue" && task.priority),
      },
      {
        key: "overdue",
        tasks: ordered.filter((task) => task.display_status === "overdue" && !task.priority),
      },
      {
        key: "pending",
        tasks: ordered.filter((task) => task.display_status === "pending"),
      },
    ];
    return buckets.filter((group) => group.tasks.length > 0);
  }, [ordered]);

  async function setPriority(task: PersonalTarget, priority: boolean) {
    const previous = tasks;
    setActingId(task.id);
    setError("");
    setTasks((current) =>
      current.map((item) => (item.id === task.id ? { ...item, priority } : item))
    );
    try {
      const res = await api.updatePersonalTarget(task.id, { priority });
      setTasks((current) => current.map((item) => (item.id === task.id ? res.target : item)));
    } catch (err) {
      setTasks(previous);
      setError(err instanceof Error ? err.message : "Failed to update priority");
    } finally {
      setActingId(null);
    }
  }

  function startEdit(task: PersonalTarget) {
    setError("");
    setEditingId(task.id);
    setDraft({
      title: task.title,
      deadline: istCalendarDay(task.deadline),
      priority: task.priority,
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(null);
  }

  async function saveEdit(task: PersonalTarget) {
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) {
      setError("Enter a task");
      return;
    }
    if (!draft.deadline) {
      setError("Enter a deadline");
      return;
    }
    setActingId(task.id);
    setError("");
    try {
      const res = await api.updatePersonalTarget(task.id, {
        title,
        deadline: istInstant(draft.deadline, "23:59:59").toISOString(),
        priority: draft.priority,
      });
      setTasks((current) => current.map((item) => (item.id === task.id ? res.target : item)));
      setEditingId(null);
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update task");
    } finally {
      setActingId(null);
    }
  }

  async function markDone(task: PersonalTarget) {
    setActingId(task.id);
    setError("");
    try {
      await api.updatePersonalTarget(task.id, { completed: true });
      setTasks((current) => current.filter((item) => item.id !== task.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to finish task");
    } finally {
      setActingId(null);
    }
  }

  const title = status === "overdue" ? "Overdue Personal Targets" : "Personal Targets";

  return (
    <AppShell>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold text-ink-900">{title}</h1>
        </div>
        <Link
          href="/personal-targets/new"
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-brand-600 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-brand-700 sm:min-h-10"
        >
          <Plus className="h-4 w-4" aria-hidden />
          New target
        </Link>
      </div>

      {error ? <p className="mb-4 text-sm text-red-700">{error}</p> : null}

      {loading ? (
        <p className="text-sm text-ink-500">Loading tasks…</p>
      ) : ordered.length === 0 ? (
        <EmptyState
          title={status === "overdue" ? "No overdue targets" : "No personal targets"}
          description="Use New target to add one."
        />
      ) : (
        <div className="space-y-6">
          {groups.map((group) => {
            const missed = group.key !== "pending";
            return (
              <section key={group.key}>
                <div className="mb-2 flex items-baseline justify-between gap-3">
                  <h2
                    className={cn(
                      "text-sm font-semibold",
                      missed ? "text-red-800" : "text-ink-700"
                    )}
                  >
                    {GROUP_LABEL[group.key]}
                  </h2>
                  <p className={cn("text-xs", missed ? "text-red-700" : "text-ink-500")}>
                    {group.tasks.length}
                  </p>
                </div>
                <div
                  className={cn(
                    "overflow-hidden rounded-lg border bg-white",
                    missed ? "border-red-300" : "border-ink-200"
                  )}
                >
                  <ul className={cn("md:hidden", missed ? "divide-y divide-red-300" : "divide-y divide-ink-100")}>
                    {group.tasks.map((task) => (
                      <li key={task.id}>
                        <TargetCard
                          task={task}
                          busy={actingId === task.id}
                          editing={editingId === task.id}
                          draft={editingId === task.id ? draft : null}
                          onDraft={setDraft}
                          onEdit={() => startEdit(task)}
                          onCancel={cancelEdit}
                          onSave={() => saveEdit(task)}
                          onPriority={(priority) => setPriority(task, priority)}
                          onDone={() => markDone(task)}
                        />
                      </li>
                    ))}
                  </ul>
                  <div className="hidden overflow-x-auto md:block">
                    <table className="min-w-full text-left text-sm">
                      <thead className={missed ? "bg-red-50 text-red-800" : "bg-ink-50 text-ink-500"}>
                        <tr>
                          <th className="px-4 py-2.5 text-xs font-medium uppercase tracking-wide">Task</th>
                          <th className="w-40 px-4 py-2.5 text-xs font-medium uppercase tracking-wide">
                            Deadline
                          </th>
                          <th className="w-36 px-4 py-2.5 text-xs font-medium uppercase tracking-wide">
                            Priority
                          </th>
                          <th className="w-44 px-4 py-2.5 text-right text-xs font-medium uppercase tracking-wide">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.tasks.map((task) => {
                          const overdue = task.display_status === "overdue";
                          const editing = editingId === task.id ? draft : null;
                          return (
                            <tr
                              key={task.id}
                              className={
                                overdue
                                  ? "border-t border-red-300 bg-red-200 text-red-950"
                                  : "border-t border-ink-100 bg-white text-ink-900"
                              }
                            >
                              <td className="max-w-xl px-4 py-3">
                                {editing ? (
                                  <Textarea
                                    aria-label={`Task for ${task.title}`}
                                    rows={3}
                                    value={editing.title}
                                    maxLength={200}
                                    disabled={actingId === task.id}
                                    onChange={(event) =>
                                      setDraft({ ...editing, title: event.target.value })
                                    }
                                    placeholder="Write the task as a full sentence"
                                    className="resize-none bg-white text-ink-900"
                                  />
                                ) : (
                                  <p className="whitespace-pre-line break-words leading-relaxed text-ink-900">
                                    {task.title}
                                  </p>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3 font-medium">
                                {editing ? (
                                  <Input
                                    aria-label={`Deadline for ${task.title}`}
                                    type="date"
                                    value={editing.deadline}
                                    disabled={actingId === task.id}
                                    onChange={(event) =>
                                      setDraft({ ...editing, deadline: event.target.value })
                                    }
                                    className="bg-white text-ink-900"
                                  />
                                ) : (
                                  formatDate(task.deadline)
                                )}
                              </td>
                              <td className="px-4 py-3">
                                {editing ? (
                                  <PrioritySwitch
                                    asSwitch
                                    checked={editing.priority}
                                    disabled={actingId === task.id}
                                    label={`Priority for ${task.title}`}
                                    onChange={(priority) => setDraft({ ...editing, priority })}
                                  />
                                ) : (
                                  <PrioritySwitch
                                    checked={task.priority}
                                    disabled={actingId === task.id}
                                    labelOnlyWhenSelected
                                    label={`Priority for ${task.title}`}
                                    onChange={(priority) => setPriority(task, priority)}
                                  />
                                )}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="flex justify-end gap-2">
                                  {editing ? (
                                    <>
                                      <Button
                                        type="button"
                                        className="px-3 py-1.5"
                                        disabled={actingId === task.id}
                                        onClick={() => saveEdit(task)}
                                      >
                                        Save
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        className="px-3 py-1.5"
                                        disabled={actingId === task.id}
                                        onClick={cancelEdit}
                                      >
                                        Cancel
                                      </Button>
                                    </>
                                  ) : (
                                    <>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        className="px-3 py-1.5"
                                        disabled={actingId === task.id}
                                        onClick={() => startEdit(task)}
                                      >
                                        Edit
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        className="px-3 py-1.5"
                                        disabled={actingId === task.id}
                                        onClick={() => markDone(task)}
                                      >
                                        Done
                                      </Button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}

function TargetCard({
  task,
  busy,
  editing,
  draft,
  onDraft,
  onEdit,
  onCancel,
  onSave,
  onPriority,
  onDone,
}: {
  task: PersonalTarget;
  busy: boolean;
  editing: boolean;
  draft: EditDraft | null;
  onDraft: (draft: EditDraft) => void;
  onEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
  onPriority: (priority: boolean) => void;
  onDone: () => void;
}) {
  const overdue = task.display_status === "overdue";
  return (
    <article className={cn("p-4", overdue ? "bg-red-200 text-red-950" : "bg-white text-ink-900")}>
      {editing && draft ? (
        <Textarea
          aria-label={`Task for ${task.title}`}
          rows={3}
          value={draft.title}
          maxLength={200}
          disabled={busy}
          onChange={(event) => onDraft({ ...draft, title: event.target.value })}
          placeholder="Write the task as a full sentence"
          className="resize-none bg-white text-ink-900"
        />
      ) : (
        <h3 className="whitespace-pre-line break-words text-base font-normal leading-relaxed">
          {task.title}
        </h3>
      )}
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className={cn("text-xs font-medium uppercase tracking-wide", overdue ? "text-red-800" : "text-ink-500")}>
            Deadline
          </dt>
          <dd className="mt-1 font-medium">
            {editing && draft ? (
              <Input
                aria-label={`Deadline for ${task.title}`}
                type="date"
                value={draft.deadline}
                disabled={busy}
                onChange={(event) => onDraft({ ...draft, deadline: event.target.value })}
                className="bg-white text-ink-900"
              />
            ) : (
              formatDate(task.deadline)
            )}
          </dd>
        </div>
        <div>
          <dt className={cn("text-xs font-medium uppercase tracking-wide", overdue ? "text-red-800" : "text-ink-500")}>
            Priority
          </dt>
          <dd className="mt-1">
            {editing && draft ? (
              <PrioritySwitch
                asSwitch
                checked={draft.priority}
                disabled={busy}
                label={`Priority for ${task.title}`}
                onChange={(priority) => onDraft({ ...draft, priority })}
              />
            ) : (
              <PrioritySwitch
                checked={task.priority}
                disabled={busy}
                labelOnlyWhenSelected
                label={`Priority for ${task.title}`}
                onChange={onPriority}
              />
            )}
          </dd>
        </div>
      </dl>
      {editing ? (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button type="button" disabled={busy} onClick={onSave}>
            Save
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onEdit}>
            Edit
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onDone}>
            Done
          </Button>
        </div>
      )}
    </article>
  );
}

export default function PersonalTargetsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-ink-500">Loading…</div>}>
      <PersonalTargetsInner />
    </Suspense>
  );
}
