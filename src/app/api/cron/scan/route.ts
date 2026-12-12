import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  FAST_SCAN_BUDGET_MS,
  HOT_STALE_MS,
  type PlannedBoard,
  authorized,
  boardsForTier,
  countByProvider,
  loadPriorityCompanyIds,
  mergeProviderCounts,
  parseScanTier,
  planTieredScan,
  scanInProgress,
  standardStaleMs,
} from "@/lib/ingestion/fast-scan";
import { LAST_SCAN_TAG } from "@/lib/ingestion/last-scan";
import { ingestAllDetailed, type IngestionResult } from "@/lib/ingestion/run";
import { runFollowedCompanyAlerts } from "@/lib/notifications/company-follow";
import { processDeliveries } from "@/lib/notifications/deliver";
import { runSavedSearchAlerts } from "@/lib/notifications/saved-search";
import { runHighMatchAlerts } from "@/lib/notifications/high-match";
import { runScanFailureAlerts } from "@/lib/notifications/scan-failures";

export const dynamic = "force-dynamic";
/** The scan stops starting boards after FAST_SCAN_BUDGET_MS; the rest is headroom for in-flight ones. */
export const maxDuration = 120;

/**
 * Fast scan for an external 5-minute daytime scheduler (cron-job.org, Upstash QStash) with
 * `.github/workflows/fast-scan.yml` as the 15-minute fallback. See docs/notifications.md#fast-scan.
 *
 * `?tier=all` (default) scans stale hot boards first, then standard boards with the leftover budget.
 * `?tier=hot` scans only the hot queue. Heavy providers are not touched (daily ingest).
 * Auth: `Authorization: Bearer $SCAN_TRIGGER_SECRET` (or `$CRON_SECRET`).
 */
async function handle(req: Request) {
  if (!authorized(req.headers.get("authorization"), [process.env.SCAN_TRIGGER_SECRET, process.env.CRON_SECRET])) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const tier = parseScanTier(new URL(req.url).searchParams.get("tier"));
  if (tier === "invalid") return NextResponse.json({ error: "unknown tier" }, { status: 400 });
  if (await scanInProgress()) return NextResponse.json({ skipped: "scan in progress" });

  const started = Date.now();
  const [priority, companies] = await Promise.all([
    loadPriorityCompanyIds(new Date(started)),
    db.company.findMany({
      where: { syncMode: "AUTO", atsBoardId: { not: null }, atsProvider: { not: "MANUAL" } },
      select: { id: true, atsProvider: true, lastSyncedAt: true, syncFailures: true },
    }),
  ]);
  const standardAfterMs = standardStaleMs();
  const plan = planTieredScan(
    companies.map((c) => ({ ...c, priority: priority.has(c.id) })),
    { now: started, hotStaleMs: HOT_STALE_MS, standardStaleMs: standardAfterMs },
  );
  const queues = boardsForTier(plan, tier);

  const hot = await scanQueue(queues.hot, FAST_SCAN_BUDGET_MS, HOT_STALE_MS);
  const standardBudget = tier === "hot" ? 0 : FAST_SCAN_BUDGET_MS - (Date.now() - started);
  const standard = await scanQueue(queues.standard, standardBudget, standardAfterMs);

  try {
    revalidateTag(LAST_SCAN_TAG);
  } catch {
    // outside a Next request context — nothing to revalidate
  }
  const safe = <T>(p: Promise<T>) => p.catch((e: unknown) => ({ error: e instanceof Error ? e.message : "error" }));
  const searches = await safe(runSavedSearchAlerts());
  const highMatch = await safe(runHighMatchAlerts());
  const companiesAlert = await safe(runFollowedCompanyAlerts());
  const failures = await safe(runScanFailureAlerts());
  const deliveries = await safe(processDeliveries());

  const results = [...hot.results, ...standard.results];
  const totals = sumResults(results);
  const durationMs = Date.now() - started;
  const hotScanned = hot.results.length;
  const standardScanned = standard.results.length;
  const hotRemaining = hot.skipped;
  const standardRemaining = tier === "hot" ? plan.standardBacklog : standard.skipped;
  const summary = {
    ms: durationMs,
    durationMs,
    tier,
    companies: results.length,
    hotScanned,
    standardScanned,
    /** Stale boards this tick didn't reach. Hot is always tried first. */
    remaining: hotRemaining + standardRemaining,
    hotRemaining,
    standardRemaining,
    remainingByProvider: mergeProviderCounts(
      hot.skippedByProvider,
      tier === "hot" ? countByProvider(plan.standard) : standard.skippedByProvider,
    ),
    /** Boards skipped because they were synced inside their tier's freshness window. */
    fresh: plan.hotFresh + plan.standardFresh,
    /** Heavy-provider boards left for the daily ingest (not part of `remaining`). */
    excludedHeavy: plan.excludedHeavy,
    ...totals,
    newJobs: totals.created,
  };
  return NextResponse.json({
    tier,
    hotScanned,
    standardScanned,
    hotRemaining,
    standardRemaining,
    newJobs: totals.created,
    durationMs,
    summary,
    notifications: { searches, highMatch, companies: companiesAlert, failures, deliveries },
  });
}

/**
 * Scan one tier's queue. A non-positive budget does not start a board (`timeBudgetMs: 0` would
 * otherwise mean "no deadline"). An empty queue scans nothing.
 */
async function scanQueue(boards: PlannedBoard[], budgetMs: number, staleAfterMs: number) {
  if (!boards.length || budgetMs <= 0) {
    return {
      results: [] as IngestionResult[],
      skipped: boards.length,
      skippedByProvider: countByProvider(boards),
      fresh: 0,
    };
  }
  return ingestAllDetailed({
    companyIds: boards.map((b) => b.id),
    timeBudgetMs: budgetMs,
    staleAfterMs,
    syncSources: false,
  });
}

function sumResults(results: IngestionResult[]) {
  return {
    failed: results.filter((r) => r.error).length,
    created: results.reduce((n, r) => n + r.created, 0),
    updated: results.reduce((n, r) => n + r.updated, 0),
    deactivated: results.reduce((n, r) => n + r.deactivated, 0),
  };
}

export const GET = handle;
export const POST = handle;
