import { timingSafeEqual } from "node:crypto";
import type { AtsProvider } from "@prisma/client";
import { db } from "@/lib/db";
import { parseFilters } from "@/lib/jobs/filters";

/**
 * Fast scan (docs/notifications.md#fast-scan): small, frequent slices of the daily ingest.
 *
 * Two tiers share one time budget. Hot boards (fast APIs the user actually cares about) are scanned
 * first, once they are 5 minutes stale. Everything else that is safe to poll often waits 30–45
 * minutes and only runs with whatever budget is left. Heavy providers stay on the daily cron.
 */

/** Wall-clock budget for starting new boards. In-flight requests finish under `maxDuration` (120s). */
export const FAST_SCAN_BUDGET_MS = 45_000;

/** Hot tier: a board last read more than this long ago is due again. */
export const HOT_STALE_MS = 5 * 60 * 1000;

/**
 * Default standard-tier freshness window (inside the 30–45 minute band).
 * `FAST_SCAN_STANDARD_STALE_MIN` overrides it and is clamped to that band.
 */
export const FAST_SCAN_STALE_MS = 40 * 60 * 1000;
export const STANDARD_STALE_MIN_MINUTES = 30;
export const STANDARD_STALE_MAX_MINUTES = 45;

/**
 * An unfinished ingest run younger than this means another scan is in progress; skip this tick.
 * Older than this, the run is treated as crashed (the function's maxDuration is 120s) so a stuck
 * row cannot block the next 5-minute tick. A finished run never matches (`finishedAt` is set).
 */
export const OVERLAP_WINDOW_MS = 4 * 60 * 1000;

/** Fast public list APIs. Only these can enter the 5-minute hot tier. */
export const HOT_PROVIDERS = ["GREENHOUSE", "LEVER", "ASHBY", "COMEET"] as const satisfies readonly AtsProvider[];

/**
 * Paginated / detail-heavy providers. Daily ingest only (`vercel.json`); never the 5-minute scan.
 */
export const HEAVY_PROVIDERS = [
  "WORKDAY",
  "ORACLE_HCM",
  "SUCCESSFACTORS",
  "EIGHTFOLD",
  "JIBE",
  "AMAZON",
] as const satisfies readonly AtsProvider[];

const HOT_PROVIDER_SET = new Set<string>(HOT_PROVIDERS);
const HEAVY_PROVIDER_SET = new Set<string>(HEAVY_PROVIDERS);

/** How far back a JOB_MATCH / HIGH_MATCH / COMPANY_JOBS alert still marks its company as hot. */
export const RECENT_MATCH_MS = 7 * 24 * 60 * 60 * 1000;
const MATCH_KINDS = ["JOB_MATCH", "HIGH_MATCH", "COMPANY_JOBS"] as const;

export type ScanTierName = "hot" | "standard" | "exclude";
export type RequestedScanTier = "hot" | "all";

export interface FastScanBoard {
  id: string;
  atsProvider: AtsProvider;
  lastSyncedAt: Date | null;
  syncFailures: number;
  /** Followed, named by an active saved search, or tied to a recent match alert. */
  priority: boolean;
}

export interface PlannedBoard {
  id: string;
  atsProvider: AtsProvider;
}

export interface TierPlan {
  /** Stale hot boards, stalest first. Scanned before anything in `standard`. */
  hot: PlannedBoard[];
  /** Stale standard boards, stalest first. `boardsForTier` drops these when the request is `tier=hot`. */
  standard: PlannedBoard[];
  /** Stale standard boards waiting (`standard.length`). Reported even when this tick does not scan them. */
  standardBacklog: number;
  hotFresh: number;
  standardFresh: number;
  /** Heavy-provider boards left for the daily ingest. */
  excludedHeavy: number;
}

/** `?tier=hot` scans only the hot queue. Missing or `all` scans hot, then standard. */
export function parseScanTier(raw: string | null): RequestedScanTier | "invalid" {
  if (raw == null || raw.trim() === "") return "all";
  const v = raw.trim().toLowerCase();
  if (v === "all") return "all";
  if (v === "hot") return "hot";
  return "invalid";
}

/** Standard-tier stale window. Unset / non-numeric values keep the default; others clamp to 30–45 min. */
export function standardStaleMs(raw: string | undefined = process.env.FAST_SCAN_STANDARD_STALE_MIN): number {
  if (raw == null || raw.trim() === "") return FAST_SCAN_STALE_MS;
  const n = Number(raw);
  if (!Number.isFinite(n)) return FAST_SCAN_STALE_MS;
  const minutes = Math.min(STANDARD_STALE_MAX_MINUTES, Math.max(STANDARD_STALE_MIN_MINUTES, Math.round(n)));
  return minutes * 60_000;
}

/** Due when never synced, failing, or last synced strictly longer ago than `staleAfterMs`. */
export function isBoardDue(
  board: { lastSyncedAt: Date | null; syncFailures: number },
  staleAfterMs: number,
  now: number,
): boolean {
  if (board.syncFailures > 0 || !board.lastSyncedAt) return true;
  return board.lastSyncedAt.getTime() < now - staleAfterMs;
}

/** Hot = priority fast-API board. Standard = every other non-heavy AUTO board. Heavy = daily only. */
export function boardTier(provider: AtsProvider, priority: boolean): ScanTierName {
  if (provider === "MANUAL") return "exclude";
  if (HEAVY_PROVIDER_SET.has(provider)) return "exclude";
  if (priority && HOT_PROVIDER_SET.has(provider)) return "hot";
  return "standard";
}

function byStale(a: FastScanBoard, b: FastScanBoard): number {
  const ta = a.lastSyncedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const tb = b.lastSyncedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  if (ta !== tb) return ta - tb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function toPlanned(board: FastScanBoard): PlannedBoard {
  return { id: board.id, atsProvider: board.atsProvider };
}

/**
 * Split boards into the hot queue (scanned first, stalest first) and the standard queue.
 * Heavy providers are dropped from both. `?tier=hot` is applied by `boardsForTier`, not here, so
 * the caller can still report how many standard boards are waiting.
 */
export function planTieredScan(
  boards: FastScanBoard[],
  opts: {
    now?: number;
    hotStaleMs?: number;
    standardStaleMs?: number;
  } = {},
): TierPlan {
  const now = opts.now ?? Date.now();
  const hotStaleMs = opts.hotStaleMs ?? HOT_STALE_MS;
  const standardAfterMs = opts.standardStaleMs ?? FAST_SCAN_STALE_MS;
  const hot: FastScanBoard[] = [];
  const standard: FastScanBoard[] = [];
  let hotFresh = 0;
  let standardFresh = 0;
  let excludedHeavy = 0;
  for (const board of boards) {
    const kind = boardTier(board.atsProvider, board.priority);
    if (kind === "exclude") {
      if (HEAVY_PROVIDER_SET.has(board.atsProvider)) excludedHeavy++;
      continue;
    }
    const due = isBoardDue(board, kind === "hot" ? hotStaleMs : standardAfterMs, now);
    if (kind === "hot") {
      if (due) hot.push(board);
      else hotFresh++;
    } else if (due) standard.push(board);
    else standardFresh++;
  }
  hot.sort(byStale);
  standard.sort(byStale);
  return {
    hot: hot.map(toPlanned),
    standard: standard.map(toPlanned),
    standardBacklog: standard.length,
    hotFresh,
    standardFresh,
    excludedHeavy,
  };
}

/** Queues this tick will actually scan. `hot` never includes standard boards; `tier=hot` scans none of them. */
export function boardsForTier(
  plan: TierPlan,
  tier: RequestedScanTier,
): { hot: PlannedBoard[]; standard: PlannedBoard[] } {
  return { hot: plan.hot, standard: tier === "hot" ? [] : plan.standard };
}

/** Company slugs named by saved-search queries (`company=` filters). Free text does not count. */
export function companySlugsFromSavedQueries(queries: string[]): string[] {
  const slugs = new Set<string>();
  for (const query of queries) {
    const sp = new URLSearchParams(query.replace(/^\?/, ""));
    const params: Record<string, string[]> = {};
    for (const [k, v] of sp) (params[k] ??= []).push(v);
    for (const slug of parseFilters(params).company) slugs.add(slug);
  }
  return [...slugs];
}

/** Company ids and job ids stored on recent match / followed-company alerts. */
export function prioritySignalsFromNotifications(rows: { data: unknown }[]): {
  companyIds: string[];
  jobIds: string[];
} {
  const companyIds = new Set<string>();
  const jobIds = new Set<string>();
  for (const row of rows) {
    if (!row.data || typeof row.data !== "object" || Array.isArray(row.data)) continue;
    const data = row.data as { companyId?: unknown; jobIds?: unknown };
    if (typeof data.companyId === "string" && data.companyId) companyIds.add(data.companyId);
    if (!Array.isArray(data.jobIds)) continue;
    for (const id of data.jobIds) if (typeof id === "string" && id) jobIds.add(id);
  }
  return { companyIds: [...companyIds], jobIds: [...jobIds] };
}

export function mergePriorityCompanyIds(...groups: Iterable<string>[]): Set<string> {
  const ids = new Set<string>();
  for (const group of groups) for (const id of group) if (id) ids.add(id);
  return ids;
}

/**
 * Companies worth the 5-minute tier: follows, companies named by an active saved search, and
 * companies attached to a match alert from the last week. The caller still has to check the
 * provider — a followed Workday board stays on the daily ingest.
 */
export async function loadPriorityCompanyIds(now = new Date()): Promise<Set<string>> {
  const since = new Date(now.getTime() - RECENT_MATCH_MS);
  const [follows, searches, notes] = await Promise.all([
    db.companyFollow.findMany({ select: { companyId: true } }),
    db.savedSearch.findMany({ where: { active: true }, select: { query: true } }),
    db.notification.findMany({
      where: { kind: { in: [...MATCH_KINDS] }, createdAt: { gte: since } },
      select: { data: true },
      orderBy: { createdAt: "desc" },
      take: 400,
    }),
  ]);
  const signals = prioritySignalsFromNotifications(notes);
  const slugs = companySlugsFromSavedQueries(searches.map((s) => s.query));
  const jobIds = signals.jobIds.slice(0, 2000);
  const [bySlug, byJob] = await Promise.all([
    slugs.length ? db.company.findMany({ where: { slug: { in: slugs } }, select: { id: true } }) : Promise.resolve([]),
    jobIds.length
      ? db.job.findMany({ where: { id: { in: jobIds } }, select: { companyId: true } })
      : Promise.resolve([]),
  ]);
  return mergePriorityCompanyIds(
    follows.map((f) => f.companyId),
    signals.companyIds,
    bySlug.map((c) => c.id),
    byJob.map((j) => j.companyId),
  );
}

export function countByProvider(boards: { atsProvider: AtsProvider }[]): Partial<Record<AtsProvider, number>> {
  const out: Partial<Record<AtsProvider, number>> = {};
  for (const b of boards) out[b.atsProvider] = (out[b.atsProvider] ?? 0) + 1;
  return out;
}

export function mergeProviderCounts(
  ...parts: Partial<Record<AtsProvider, number>>[]
): Partial<Record<AtsProvider, number>> {
  const out: Partial<Record<AtsProvider, number>> = {};
  for (const part of parts) {
    for (const [k, n] of Object.entries(part)) {
      if (!n) continue;
      const key = k as AtsProvider;
      out[key] = (out[key] ?? 0) + n;
    }
  }
  return out;
}

/**
 * True when this run should make the fast scan skip. A completed run never blocks. An unfinished
 * run blocks only while it is younger than the stale-lock window (see `OVERLAP_WINDOW_MS`).
 * `scanInProgress` queries the same rule: `finishedAt` null and `startedAt` within the window.
 */
export function unfinishedRunBlocks(
  run: { startedAt: Date; finishedAt: Date | null },
  now = new Date(),
  windowMs = OVERLAP_WINDOW_MS,
): boolean {
  if (run.finishedAt) return false;
  return run.startedAt.getTime() >= now.getTime() - windowMs;
}

/** `Authorization: Bearer <secret>` against any of the configured secrets (constant-time). */
export function authorized(header: string | null, secrets: (string | undefined)[]): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7));
  let ok = false;
  for (const s of secrets) {
    if (!s || s.length < 16) continue;
    const want = Buffer.from(s);
    if (want.length === given.length && timingSafeEqual(want, given)) ok = true;
  }
  return ok;
}

/** True when another ingest (daily cron or an earlier fast scan) is still running. */
export async function scanInProgress(now = new Date()): Promise<boolean> {
  const running = await db.ingestionRun.findFirst({
    where: { finishedAt: null, startedAt: { gte: new Date(now.getTime() - OVERLAP_WINDOW_MS) } },
    select: { id: true },
  });
  return Boolean(running);
}
