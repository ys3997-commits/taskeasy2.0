"use client";

import { cn } from "@/lib/utils";

export function PrioritySwitch({
  checked,
  onChange,
  disabled,
  label = "Priority",
  labelOnlyWhenSelected = false,
  asSwitch = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
  labelOnlyWhenSelected?: boolean;
  asSwitch?: boolean;
}) {
  if (asSwitch) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-50",
          checked ? "bg-brand-600" : "bg-ink-200"
        )}
      >
        <span
          className={cn(
            "inline-block h-5 w-5 rounded-full bg-white shadow transition",
            checked ? "translate-x-5" : "translate-x-0.5"
          )}
        />
      </button>
    );
  }

  if (checked && labelOnlyWhenSelected) {
    return <span className="text-sm font-semibold text-amber-800">Priority</span>;
  }

  if (checked) {
    return (
      <button
        type="button"
        aria-pressed
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(false)}
        className="border-0 bg-transparent p-0 text-sm font-semibold text-amber-800 disabled:opacity-50"
      >
        Priority
      </button>
    );
  }

  return (
    <button
      type="button"
      aria-pressed={false}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(true)}
      className={cn(
        "inline-flex items-center rounded-md border border-ink-200 bg-white px-3 py-1.5 text-sm font-medium text-ink-800 transition hover:bg-ink-50 disabled:opacity-50"
      )}
    >
      Priority
    </button>
  );
}
