"use client";

import { FormEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { istInstant, isBeforeTodayIst, todayIst } from "@rajshree/shared";
import { AppShell } from "@/components/app-shell";
import { PrioritySwitch } from "@/components/priority-switch";
import { Alert, Button, Input, Label, Textarea } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

type Draft = {
  key: string;
  title: string;
  deadline: string;
  priority: boolean;
};

const MAX_ROWS = 20;

export default function NewPersonalTargetPage() {
  const router = useRouter();
  const nextKey = useRef(2);
  const [rows, setRows] = useState<Draft[]>([
    { key: "row-1", title: "", deadline: "", priority: false },
  ]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function blankRow(): Draft {
    const key = `row-${nextKey.current}`;
    nextKey.current += 1;
    return { key, title: "", deadline: "", priority: false };
  }

  function update(key: string, patch: Partial<Draft>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    const filled = rows.filter((row) => row.title.trim() || row.deadline);
    if (!filled.length) {
      setError("Enter a task and a deadline");
      return;
    }
    for (const row of filled) {
      if (!row.title.trim()) {
        setError("Each row needs a task");
        return;
      }
      if (!row.deadline) {
        setError("Each row needs a deadline");
        return;
      }
      if (isBeforeTodayIst(row.deadline)) {
        setError("Deadline must be today or a future date");
        return;
      }
    }

    setSaving(true);
    try {
      await api.createPersonalTargets(
        filled.map((row) => ({
          title: row.title.trim(),
          deadline: istInstant(row.deadline, "23:59:59").toISOString(),
          priority: row.priority,
        }))
      );
      router.push("/personal-targets?status=pending");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create tasks");
      setSaving(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl">
        <h1 className="font-display text-3xl font-semibold text-ink-900">Create Personal Targets</h1>

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          {error ? <Alert>{error}</Alert> : null}

          <ol className="space-y-3">
            {rows.map((row, index) => (
              <li key={row.key} className="rounded-lg border border-ink-200 bg-white p-4 shadow-sm">
                {rows.length > 1 ? (
                  <div className="mb-3 flex justify-end">
                    <button
                      type="button"
                      aria-label={`Remove task ${index + 1}`}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm text-ink-500 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-50"
                      onClick={() =>
                        setRows((current) => current.filter((item) => item.key !== row.key))
                      }
                      disabled={saving}
                    >
                      <X className="h-4 w-4" />
                      Remove
                    </button>
                  </div>
                ) : null}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Label htmlFor={`${row.key}-title`}>Task</Label>
                    <Textarea
                      id={`${row.key}-title`}
                      rows={3}
                      value={row.title}
                      onChange={(event) => update(row.key, { title: event.target.value })}
                      maxLength={200}
                      disabled={saving}
                      placeholder="Write the task as a full sentence"
                      className="resize-none"
                    />
                  </div>
                  <div>
                    <Label htmlFor={`${row.key}-deadline`}>Deadline</Label>
                    <Input
                      id={`${row.key}-deadline`}
                      type="date"
                      min={todayIst()}
                      value={row.deadline}
                      onChange={(event) => update(row.key, { deadline: event.target.value })}
                      disabled={saving}
                    />
                  </div>
                  <div>
                    <Label>Priority</Label>
                    <div className="flex min-h-11 items-center sm:min-h-10">
                      <PrioritySwitch
                        asSwitch
                        checked={row.priority}
                        disabled={saving}
                        label={`Priority for task ${index + 1}`}
                        onChange={(priority) => update(row.key, { priority })}
                      />
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ol>

          <button
            type="button"
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-ink-200 bg-white px-4 py-3 text-sm font-medium text-ink-700 transition hover:border-brand-500 hover:text-brand-700 disabled:opacity-50"
            disabled={saving || rows.length >= MAX_ROWS}
            onClick={() => setRows((current) => [...current, blankRow()])}
          >
            <Plus className="h-4 w-4" />
            {rows.length >= MAX_ROWS ? "20 tasks is the maximum" : "Add another task"}
          </button>

          <div className="flex flex-col-reverse gap-2 border-t border-ink-200 pt-4 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              className="w-full sm:w-auto"
              disabled={saving}
              onClick={() => router.push("/dashboard")}
            >
              Cancel
            </Button>
            <Button type="submit" className="w-full sm:w-auto" disabled={saving}>
              {saving ? "Creating…" : "Create tasks"}
            </Button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
