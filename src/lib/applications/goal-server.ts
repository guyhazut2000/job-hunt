import "server-only";
import { db } from "@/lib/db";
import { APPLIED_STATUSES } from "@/lib/jobs/filters";
import { applyDay, appliedMoment, type ApplyDay } from "./goal";

export async function loadApplyDay(userId: string, now = new Date()): Promise<ApplyDay> {
  const [prefs, apps] = await Promise.all([
    db.applicationPrefs.findUnique({ where: { userId }, select: { dailyGoal: true } }),
    db.application.findMany({
      where: { userId, status: { in: [...APPLIED_STATUSES] } },
      select: { appliedAt: true, statusChangedAt: true, createdAt: true },
    }),
  ]);
  return applyDay(
    apps.map((a) => appliedMoment(a)),
    prefs?.dailyGoal ?? null,
    now,
  );
}
