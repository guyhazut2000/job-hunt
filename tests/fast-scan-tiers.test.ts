import { describe, expect, it } from "vitest";
import type { AtsProvider } from "@prisma/client";
import {
  FAST_SCAN_STALE_MS,
  HEAVY_PROVIDERS,
  HOT_PROVIDERS,
  HOT_STALE_MS,
  OVERLAP_WINDOW_MS,
  STANDARD_STALE_MAX_MINUTES,
  STANDARD_STALE_MIN_MINUTES,
  boardsForTier,
  boardTier,
  companySlugsFromSavedQueries,
  isBoardDue,
  mergePriorityCompanyIds,
  parseScanTier,
  planTieredScan,
  prioritySignalsFromNotifications,
  standardStaleMs,
  unfinishedRunBlocks,
  type FastScanBoard,
} from "@/lib/ingestion/fast-scan";

const NOW = Date.parse("2026-10-30T10:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000);

function board(
  id: string,
  atsProvider: AtsProvider,
  last: Date | null,
  priority = false,
  syncFailures = 0,
): FastScanBoard {
  return { id, atsProvider, lastSyncedAt: last, syncFailures, priority };
}

describe("tier classification", () => {
  it("puts priority fast-API boards on the hot tier and leaves other fast boards standard", () => {
    for (const provider of HOT_PROVIDERS) {
      expect(boardTier(provider, true)).toBe("hot");
      expect(boardTier(provider, false)).toBe("standard");
    }
    expect(boardTier("WORKABLE", true)).toBe("standard");
    expect(boardTier("SMARTRECRUITERS", false)).toBe("standard");
    expect(boardTier("MANUAL", true)).toBe("exclude");
  });

  it("keeps heavy providers off the hot tier even when they are followed", () => {
    for (const provider of HEAVY_PROVIDERS) {
      expect(boardTier(provider, true)).toBe("exclude");
      expect(boardTier(provider, false)).toBe("exclude");
    }
  });

  it("scans stale hot boards before standard boards, stalest first inside each tier", () => {
    const plan = planTieredScan(
      [
        board("std-never", "COMEET", null, false),
        board("hot-recent", "GREENHOUSE", ago(6), true),
        board("hot-never", "LEVER", null, true),
        board("std-old", "ASHBY", ago(50), false),
        board("hot-older", "GREENHOUSE", ago(20), true),
        board("heavy", "WORKDAY", ago(500), true),
      ],
      { now: NOW },
    );
    expect(plan.hot.map((b) => b.id)).toEqual(["hot-never", "hot-older", "hot-recent"]);
    expect(plan.standard.map((b) => b.id)).toEqual(["std-never", "std-old"]);
    expect(plan.excludedHeavy).toBe(1);

    const scanned = [...boardsForTier(plan, "all").hot, ...boardsForTier(plan, "all").standard];
    const ids = scanned.map((b) => b.id);
    expect(ids.indexOf("hot-recent")).toBeLessThan(ids.indexOf("std-never"));
    expect(ids.slice(0, plan.hot.length).every((id) => id.startsWith("hot-"))).toBe(true);
  });

  it("keeps a failing hot board due even when it was synced inside the 5-minute window", () => {
    const plan = planTieredScan(
      [
        board("ok", "LEVER", ago(3), true),
        board("failing", "LEVER", ago(1), true, 2),
        board("old", "LEVER", ago(30), true),
      ],
      { now: NOW },
    );
    expect(plan.hot.map((b) => b.id)).toEqual(["old", "failing"]);
    expect(plan.hotFresh).toBe(1);
  });
});

describe("stale thresholds", () => {
  it("uses 5 minutes for hot boards and a 30–45 minute window for standard boards", () => {
    expect(HOT_STALE_MS).toBe(5 * 60 * 1000);
    expect(FAST_SCAN_STALE_MS).toBeGreaterThanOrEqual(STANDARD_STALE_MIN_MINUTES * 60_000);
    expect(FAST_SCAN_STALE_MS).toBeLessThanOrEqual(STANDARD_STALE_MAX_MINUTES * 60_000);
    expect(isBoardDue(board("b", "GREENHOUSE", new Date(NOW - HOT_STALE_MS)), HOT_STALE_MS, NOW)).toBe(false);
    expect(isBoardDue(board("b", "GREENHOUSE", new Date(NOW - HOT_STALE_MS - 1)), HOT_STALE_MS, NOW)).toBe(true);
  });

  it("treats a 6-minute-old priority board as hot and a 6-minute-old other board as fresh", () => {
    const plan = planTieredScan(
      [
        board("hot-6", "ASHBY", ago(6), true),
        board("std-6", "ASHBY", ago(6), false),
        board("std-50", "COMEET", ago(50), false),
        board("hot-3", "GREENHOUSE", ago(3), true),
      ],
      { now: NOW, hotStaleMs: HOT_STALE_MS, standardStaleMs: FAST_SCAN_STALE_MS },
    );
    expect(plan.hot.map((b) => b.id)).toEqual(["hot-6"]);
    expect(plan.standard.map((b) => b.id)).toEqual(["std-50"]);
    expect(plan.hotFresh).toBe(1);
    expect(plan.standardFresh).toBe(1);
  });

  it("clamps the standard window to 30–45 minutes", () => {
    expect(standardStaleMs(undefined)).toBe(FAST_SCAN_STALE_MS);
    expect(standardStaleMs("")).toBe(FAST_SCAN_STALE_MS);
    expect(standardStaleMs("nope")).toBe(FAST_SCAN_STALE_MS);
    expect(standardStaleMs("20")).toBe(30 * 60_000);
    expect(standardStaleMs("90")).toBe(45 * 60_000);
    expect(standardStaleMs("35")).toBe(35 * 60_000);
    expect(standardStaleMs("32.6")).toBe(33 * 60_000);
  });
});

describe("overlap lock", () => {
  const start = new Date("2026-10-30T10:00:00Z");

  it("blocks a concurrent unfinished run and lets the next 5-minute tick through after completion", () => {
    expect(OVERLAP_WINDOW_MS).toBeGreaterThanOrEqual(3 * 60 * 1000);
    expect(OVERLAP_WINDOW_MS).toBeLessThanOrEqual(4 * 60 * 1000);
    const unfinished = { startedAt: start, finishedAt: null };
    expect(unfinishedRunBlocks(unfinished, new Date(start.getTime() + 60_000))).toBe(true);
    expect(unfinishedRunBlocks(unfinished, new Date(start.getTime() + OVERLAP_WINDOW_MS - 1))).toBe(true);
    // Crashed row older than the lock: it must not swallow the following tick.
    expect(unfinishedRunBlocks(unfinished, new Date(start.getTime() + OVERLAP_WINDOW_MS + 1))).toBe(false);
    expect(unfinishedRunBlocks(unfinished, new Date(start.getTime() + 5 * 60_000))).toBe(false);

    const finished = { startedAt: start, finishedAt: new Date(start.getTime() + 50_000) };
    expect(unfinishedRunBlocks(finished, new Date(start.getTime() + 60_000))).toBe(false);
    expect(unfinishedRunBlocks(finished, new Date(start.getTime() + 5 * 60_000))).toBe(false);
  });
});

describe("tier=hot filtering", () => {
  const plan = planTieredScan([board("hot", "GREENHOUSE", ago(10), true), board("std", "LEVER", ago(50), false)], {
    now: NOW,
  });

  it("defaults to both queues and drops standard boards when the caller asks for hot only", () => {
    expect(parseScanTier(null)).toBe("all");
    expect(parseScanTier("")).toBe("all");
    expect(parseScanTier("ALL")).toBe("all");
    expect(parseScanTier("hot")).toBe("hot");
    expect(parseScanTier(" HOT ")).toBe("hot");
    expect(parseScanTier("standard")).toBe("invalid");

    expect(boardsForTier(plan, "all").standard.map((b) => b.id)).toEqual(["std"]);
    expect(boardsForTier(plan, "hot")).toEqual({ hot: [{ id: "hot", atsProvider: "GREENHOUSE" }], standard: [] });
    expect(plan.standardBacklog).toBe(1);
  });
});

describe("priority signals", () => {
  it("reads company slugs from saved searches and ids from recent match alerts", () => {
    expect(companySlugsFromSavedQueries(["company=acme&company=beta", "?company=acme", "q=react", ""])).toEqual([
      "acme",
      "beta",
    ]);
    expect(
      prioritySignalsFromNotifications([
        { data: { companyId: "c1", jobIds: ["j1", "j2"] } },
        { data: { jobIds: ["j2", 3, ""] } },
        { data: null },
        { data: ["nope"] },
      ]),
    ).toEqual({ companyIds: ["c1"], jobIds: ["j1", "j2"] });
    expect([...mergePriorityCompanyIds(["c1"], ["c1", "c2"], [])].sort()).toEqual(["c1", "c2"]);
  });
});
