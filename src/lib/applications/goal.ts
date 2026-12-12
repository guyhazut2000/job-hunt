import { goalProgress } from "@/lib/outreach/assistant";

/** Applications counted toward the daily goal. Above this the field is rejected. */
export const APPLY_GOAL_MAX = 100;

export interface ApplyDay {
  today: number;
  goal: number | null;
  met: boolean;
  /** Applications still needed today. Null when no goal is set. */
  left: number | null;
  streak: number;
  /** Oldest first, today last. Israel calendar days. */
  week: { day: string; count: number; met: boolean }[];
}

/** The moment an application counts as submitted. */
export function appliedMoment(row: { appliedAt: Date | null; statusChangedAt: Date | null; createdAt: Date }): Date {
  return row.appliedAt ?? row.statusChangedAt ?? row.createdAt;
}

/**
 * Today's submission count (Israel time) and, when a goal is set, progress and streak.
 * `dates` are the moments applications were submitted.
 */
export function applyDay(dates: Date[], goal: number | null, now = new Date()): ApplyDay {
  if (goal != null && goal >= 1) {
    const p = goalProgress(dates, goal, now);
    return {
      today: p.today,
      goal,
      met: p.met,
      left: Math.max(0, goal - p.today),
      streak: p.streak,
      week: p.week,
    };
  }
  // No target: still bucket the week. A goal nothing can reach keeps `met` false.
  const open = goalProgress(dates, Number.MAX_SAFE_INTEGER, now);
  return {
    today: open.today,
    goal: null,
    met: false,
    left: null,
    streak: 0,
    week: open.week.map((d) => ({ ...d, met: false })),
  };
}

export function parseApplyGoal(raw: string): { goal: number | null } | { error: "invalid" } {
  const text = raw.trim();
  if (!text) return { goal: null };
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1 || n > APPLY_GOAL_MAX) return { error: "invalid" };
  return { goal: n };
}
