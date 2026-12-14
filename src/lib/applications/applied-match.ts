import { db } from "@/lib/db";
import { APPLIED_STATUSES } from "@/lib/jobs/filters";
import { pickCatalogJob, type CatalogJob } from "./manual";

export interface TrackedApplication {
  jobId: string | null;
  company: string;
  title: string;
  url: string | null;
  status: string;
}

const APPLIED = new Set<string>(APPLIED_STATUSES);

/**
 * Catalog job ids for applications in `scope`.
 * A linked `jobId` always counts. An unlinked row counts only when `pickCatalogJob` — the same
 * posting-URL, then company + role, reconciliation used for a manual add — names one job.
 * A linked row is not fuzzy-matched again, so a similar second role at that company stays visible.
 */
export function reconciledJobIds(apps: TrackedApplication[], jobs: CatalogJob[], scope: "applied" | "all"): string[] {
  const ids = new Set<string>();
  for (const app of apps) {
    if (scope === "applied" && !APPLIED.has(app.status)) continue;
    if (app.jobId) {
      ids.add(app.jobId);
      continue;
    }
    const picked = pickCatalogJob({ company: app.company, title: app.title, url: app.url }, jobs);
    if (picked) ids.add(picked);
  }
  return [...ids];
}

export interface UserHideIds {
  /** Statuses from APPLIED onward (interview, offer, rejected). */
  applied: string[];
  /** Every tracker row, including SAVED. */
  all: string[];
}

/** One pass over the users' applications and (only if something is unlinked) the open catalog. */
export async function loadReconciledJobIdsForUsers(userIds: string[]): Promise<Map<string, UserHideIds>> {
  const out = new Map<string, UserHideIds>(userIds.map((id) => [id, { applied: [], all: [] }]));
  if (!userIds.length) return out;
  const apps = await db.application.findMany({
    where: { userId: { in: userIds } },
    select: { userId: true, jobId: true, company: true, title: true, url: true, status: true },
  });
  if (!apps.length) return out;
  const byUser = new Map<string, TrackedApplication[]>();
  for (const a of apps) {
    const list = byUser.get(a.userId) ?? [];
    list.push(a);
    byUser.set(a.userId, list);
  }
  const jobs = apps.some((a) => !a.jobId) ? await catalogJobs() : [];
  for (const [userId, list] of byUser) {
    out.set(userId, {
      applied: reconciledJobIds(list, jobs, "applied"),
      all: reconciledJobIds(list, jobs, "all"),
    });
  }
  return out;
}

export async function loadReconciledJobIds(userId: string, scope: "applied" | "all"): Promise<string[]> {
  const row = (await loadReconciledJobIdsForUsers([userId])).get(userId);
  return scope === "all" ? (row?.all ?? []) : (row?.applied ?? []);
}

async function catalogJobs(): Promise<CatalogJob[]> {
  const [jobs, companies] = await Promise.all([
    db.job.findMany({
      where: { isActive: true },
      select: { id: true, title: true, applyUrl: true, companyId: true },
    }),
    db.company.findMany({ select: { id: true, name: true, nameHe: true, aliases: true } }),
  ]);
  const byId = new Map(companies.map((c) => [c.id, c]));
  return jobs.map((j) => {
    const c = byId.get(j.companyId);
    return {
      id: j.id,
      title: j.title,
      company: c?.name ?? "",
      applyUrl: j.applyUrl,
      nameHe: c?.nameHe,
      aliases: c?.aliases,
    };
  });
}
