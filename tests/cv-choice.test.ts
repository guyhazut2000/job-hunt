import { describe, expect, it } from "vitest";
import {
  blocksForCvStandard,
  cachedPageCount,
  defaultCvMode,
  onePageOnlyMiss,
  pageAdvisoryHeader,
  parseCvMode,
  resolveCvChoice,
} from "@/lib/applications/cv-choice";

const stored = (over: Partial<{ passed: boolean; contentPassed: boolean; blocking: string[] }> = {}) => ({
  passed: false,
  contentPassed: true,
  blocking: ["onePage"],
  ...over,
});

describe("CV choice", () => {
  it("defaults to the existing uploaded CV", () => {
    expect(defaultCvMode()).toBe("existing");
    expect(parseCvMode(null)).toBe("existing");
    expect(parseCvMode("nope")).toBe("existing");
    expect(parseCvMode("tailored")).toBe("tailored");
  });

  it("lets the user switch to a tailored CV without blocking, even when none exists", () => {
    const choice = resolveCvChoice({
      mode: "tailored",
      hasUploadedCv: true,
      hasTailoredCv: false,
      pageCount: 2,
    });
    expect(choice).toMatchObject({
      mode: "tailored",
      canMarkApplied: true,
      blocked: false,
      tailorOptional: true,
      pageAdvisory: true,
      useUploadedCv: false,
    });
  });

  it("treats an uploaded CV as ready, including when the generated CV is longer than one page", () => {
    const choice = resolveCvChoice({
      mode: "existing",
      hasUploadedCv: true,
      hasTailoredCv: false,
      pageCount: 3,
    });
    expect(choice.canMarkApplied).toBe(true);
    expect(choice.blocked).toBe(false);
    expect(choice.useUploadedCv).toBe(true);
    expect(choice.tailorOptional).toBe(false);
    expect(choice.pageAdvisory).toBe(true);
  });

  it("does not nag when the page count is unknown or already one page", () => {
    expect(
      resolveCvChoice({ mode: "existing", hasUploadedCv: false, hasTailoredCv: false, pageCount: null }).pageAdvisory,
    ).toBe(false);
    expect(
      resolveCvChoice({ mode: "existing", hasUploadedCv: true, hasTailoredCv: true, pageCount: 1 }).pageAdvisory,
    ).toBe(false);
    expect(resolveCvChoice({ hasUploadedCv: true, hasTailoredCv: true }).mode).toBe("existing");
  });

  it("reads a cached page count and ignores junk", () => {
    expect(cachedPageCount({ pages: 2 })).toBe(2);
    expect(cachedPageCount({ pages: 0 })).toBeNull();
    expect(cachedPageCount({ pages: "2" })).toBeNull();
    expect(cachedPageCount(null)).toBeNull();
  });
});

describe("one-page miss is advisory", () => {
  it("does not block export, tailor, or print when length is the only miss", () => {
    expect(onePageOnlyMiss(stored())).toBe(true);
    expect(blocksForCvStandard({ ok: false, stored: stored() })).toBe(false);
    expect(pageAdvisoryHeader(2, false)).toBe("2");
  });

  it("still blocks when another required rule failed", () => {
    const both = stored({ contentPassed: false, blocking: ["onePage", "email"] });
    expect(onePageOnlyMiss(both)).toBe(false);
    expect(blocksForCvStandard({ ok: false, stored: both })).toBe(true);
    expect(blocksForCvStandard({ ok: true, stored: stored({ passed: true, blocking: [] }) })).toBe(false);
  });

  it("does not attach a page advisory to a one-page or demo file", () => {
    expect(pageAdvisoryHeader(1, false)).toBeNull();
    expect(pageAdvisoryHeader(2, true)).toBeNull();
  });
});
