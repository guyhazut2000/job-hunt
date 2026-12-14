import { describe, expect, it } from "vitest";
import { reconciledJobIds, type TrackedApplication } from "@/lib/applications/applied-match";
import type { CatalogJob } from "@/lib/applications/manual";

const jobs: CatalogJob[] = [
  {
    id: "j1",
    title: "Backend Engineer",
    company: "Wix",
    applyUrl: "https://www.wix.com/jobs/1",
    nameHe: "וויקס",
    aliases: ["Wix.com"],
  },
  { id: "j2", title: "Frontend Engineer", company: "Wix", applyUrl: "https://wix.com/jobs/2" },
  { id: "j3", title: "Data Scientist", company: "Monday", applyUrl: "https://monday.com/careers/3" },
];

const app = (over: Partial<TrackedApplication>): TrackedApplication => ({
  jobId: null,
  company: "Wix",
  title: "Backend Engineer",
  url: null,
  status: "APPLIED",
  ...over,
});

describe("reconciled applied jobs", () => {
  it("keeps every linked status from applied onward and skips saved", () => {
    const ids = reconciledJobIds(
      [
        app({ jobId: "j1", company: "Nope", title: "Nope", status: "INTERVIEW" }),
        app({ jobId: "j2", status: "SAVED" }),
        app({ jobId: "j3", company: "Monday", title: "Data Scientist", status: "REJECTED" }),
        app({ jobId: "j2", status: "OFFER" }),
      ],
      jobs,
      "applied",
    );
    expect(ids.sort()).toEqual(["j1", "j2", "j3"]);
    expect(reconciledJobIds([app({ jobId: "j2", status: "SAVED" })], jobs, "all")).toEqual(["j2"]);
  });

  it("matches an unlinked application by posting URL, ignoring a trailing slash", () => {
    expect(
      reconciledJobIds([app({ company: "Other", title: "Other", url: "https://wix.com/jobs/1/" })], jobs, "applied"),
    ).toEqual(["j1"]);
  });

  it("matches an unlinked application by company and role, including a Hebrew company name", () => {
    expect(reconciledJobIds([app({ company: "וויקס", status: "SCREENING" })], jobs, "applied")).toEqual(["j1"]);
  });

  it("does not guess when two roles at the company are the same title", () => {
    const twins: CatalogJob[] = [
      { id: "a", title: "Backend Engineer", company: "Wix", applyUrl: "https://wix.com/a" },
      { id: "b", title: "Backend Engineer", company: "Wix", applyUrl: "https://wix.com/b" },
    ];
    expect(reconciledJobIds([app({ title: "Backend Engineer" })], twins, "applied")).toEqual([]);
    expect(reconciledJobIds([app({ company: "X", title: "Y", url: "https://wix.com/a" })], twins, "applied")).toEqual([
      "a",
    ]);
  });

  it("does not fuzzy-match a second role once the application is already linked", () => {
    expect(
      reconciledJobIds(
        [app({ jobId: "j2", title: "Backend Engineer", url: "https://wix.com/jobs/1", status: "APPLIED" })],
        jobs,
        "applied",
      ),
    ).toEqual(["j2"]);
  });

  it("leaves a saved, unlinked row out of the applied scope", () => {
    const saved = app({ status: "SAVED", url: "https://wix.com/jobs/1" });
    expect(reconciledJobIds([saved], jobs, "applied")).toEqual([]);
    expect(reconciledJobIds([saved], jobs, "all")).toEqual(["j1"]);
  });
});
