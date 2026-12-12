import { describe, expect, it } from "vitest";
import { applyDay, appliedMoment, parseApplyGoal } from "@/lib/applications/goal";
import { pickCatalogJob } from "@/lib/applications/manual";
import { israelDay } from "@/lib/outreach/assistant";

describe("daily application goal", () => {
  const now = new Date("2026-12-12T12:00:00Z");
  const on = (iso: string) => new Date(iso);

  it("counts submissions on the Israel calendar day and tracks a goal", () => {
    expect(israelDay(now)).toBe("2026-12-12");
    const dates = [on("2026-12-12T08:00:00Z"), on("2026-12-12T15:00:00Z"), on("2026-12-11T08:00:00Z")];
    const day = applyDay(dates, 30, now);
    expect(day.today).toBe(2);
    expect(day.goal).toBe(30);
    expect(day.met).toBe(false);
    expect(day.left).toBe(28);
    expect(day.week.at(-1)).toMatchObject({ day: "2026-12-12", count: 2, met: false });
    expect(
      applyDay(
        Array.from({ length: 30 }, () => on("2026-12-12T08:00:00Z")),
        30,
        now,
      ).met,
    ).toBe(true);
  });

  it("still counts when no goal is set", () => {
    const day = applyDay([on("2026-12-12T08:00:00Z")], null, now);
    expect(day).toMatchObject({ today: 1, goal: null, met: false, left: null, streak: 0 });
  });

  it("uses appliedAt, then the status change, then creation", () => {
    const created = on("2026-12-01T00:00:00Z");
    expect(
      appliedMoment({ appliedAt: on("2026-12-12T00:00:00Z"), statusChangedAt: created, createdAt: created }),
    ).toEqual(on("2026-12-12T00:00:00Z"));
    expect(appliedMoment({ appliedAt: null, statusChangedAt: on("2026-12-11T00:00:00Z"), createdAt: created })).toEqual(
      on("2026-12-11T00:00:00Z"),
    );
  });

  it("accepts an empty goal and integers from 1 to 100", () => {
    expect(parseApplyGoal("")).toEqual({ goal: null });
    expect(parseApplyGoal(" 30 ")).toEqual({ goal: 30 });
    expect(parseApplyGoal("0")).toEqual({ error: "invalid" });
    expect(parseApplyGoal("101")).toEqual({ error: "invalid" });
    expect(parseApplyGoal("1.5")).toEqual({ error: "invalid" });
  });
});

describe("pickCatalogJob", () => {
  const jobs = [
    {
      id: "fe",
      title: "Senior Frontend Engineer",
      company: "Orion Payments",
      nameHe: "אוריון",
      applyUrl: "https://jobs.orionpay.example/roles/senior-frontend",
    },
    {
      id: "be",
      title: "Backend Engineer, Payments",
      company: "Orion Payments",
      applyUrl: "https://jobs.orionpay.example/roles/backend",
    },
  ];

  it("prefers the posting URL, including a trailing slash", () => {
    expect(
      pickCatalogJob(
        { company: "מישהו", title: "אחר", url: "https://jobs.orionpay.example/roles/senior-frontend/" },
        jobs,
      ),
    ).toBe("fe");
  });

  it("matches a Hebrew company name to one role", () => {
    expect(pickCatalogJob({ company: "אוריון", title: "Senior Frontend Engineer", url: null }, jobs)).toBe("fe");
  });

  it("leaves two close titles unmatched", () => {
    expect(pickCatalogJob({ company: "Orion Payments", title: "Engineer", url: null }, jobs)).toBeNull();
  });
});
