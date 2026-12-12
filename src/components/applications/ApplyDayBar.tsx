"use client";

import { startTransition, useActionState } from "react";
import { saveApplyGoal, type ApplyGoalState } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { ApplyDay } from "@/lib/applications/goal";
import { APPLY_GOAL_MAX } from "@/lib/applications/goal";
import { fillApply, type ApplyDayStrings } from "@/lib/i18n/apply-day";
import { cn } from "@/lib/utils";

export function ApplyDayBar({ day, s }: { day: ApplyDay; s: ApplyDayStrings }) {
  const [state, action, pending] = useActionState<ApplyGoalState, FormData>(saveApplyGoal, undefined);
  const pct = day.goal ? Math.min(100, Math.round((day.today / day.goal) * 100)) : 0;
  const summary =
    day.goal != null ? fillApply(s.ofGoal, { n: day.today, goal: day.goal }) : fillApply(s.count, { n: day.today });
  const detail = day.goal == null ? null : day.met ? s.met : day.left ? fillApply(s.left, { n: day.left }) : s.met;

  return (
    <section
      aria-labelledby="apply-day-h"
      data-testid="apply-day"
      className="bg-card flex flex-col gap-3 rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="apply-day-h" className="kicker">
            {s.title}
          </h2>
          <p className="font-mono text-2xl font-bold" data-testid="apply-day-count">
            {day.goal != null ? (
              <>
                {day.today}
                <span className="text-muted-foreground text-base font-semibold">/{day.goal}</span>
              </>
            ) : (
              day.today
            )}
          </p>
          <p className="text-muted-foreground text-sm">
            <span className="sr-only">{summary}. </span>
            {detail}
            {day.streak > 1 && (
              <span className="text-fit font-semibold">
                {detail ? " · " : ""}
                {fillApply(s.streak, { n: day.streak })}
              </span>
            )}
          </p>
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          data-testid="apply-goal-form"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            startTransition(() => action(data));
          }}
        >
          <div>
            <label className="label text-xs" htmlFor="daily-apply-goal">
              {s.goalLabel}
            </label>
            <input
              id="daily-apply-goal"
              name="dailyGoal"
              type="number"
              inputMode="numeric"
              min={1}
              max={APPLY_GOAL_MAX}
              placeholder="30"
              defaultValue={day.goal ?? ""}
              className="input w-24 text-center"
              dir="ltr"
            />
          </div>
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "…" : s.save}
          </Button>
        </form>
      </div>
      {day.goal != null && <Progress value={pct} aria-label={summary} />}
      <p className="text-muted-foreground text-xs">{s.goalHint}</p>
      <div>
        <p className="sr-only">{s.week}</p>
        <ol className="flex gap-1" data-testid="apply-day-week">
          {day.week.map((d, i) => {
            const today = i === day.week.length - 1;
            return (
              <li key={d.day} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                <span
                  className={cn(
                    "grid h-8 w-full place-items-center rounded font-mono text-xs font-bold",
                    d.met ? "bg-fit/15 text-fit" : "bg-muted text-foreground",
                    today && "ring-primary ring-2",
                  )}
                  title={today ? s.today : d.day}
                >
                  {d.count}
                </span>
                <span className="text-muted-foreground font-mono text-[10px]">{d.day.slice(8)}</span>
              </li>
            );
          })}
        </ol>
      </div>
      <p aria-live="polite" className="text-sm">
        {state?.ok && <span className="text-fit font-semibold">{s.saved}</span>}
        {state?.error && <span className="text-destructive">{s.invalid}</span>}
      </p>
    </section>
  );
}
