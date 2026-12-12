/**
 * Which CV a job uses, and what a one-page miss is allowed to stop.
 * Marking "הגשתי" and recording an application are never stopped.
 * A generated CV longer than one page is an advisory on export, not a block.
 */

export const CV_MODES = ["existing", "tailored"] as const;
export type CvMode = (typeof CV_MODES)[number];

/** Existing uploaded CV is the default: one click, no tailoring step. */
export function defaultCvMode(): CvMode {
  return "existing";
}

export function parseCvMode(value: unknown): CvMode {
  return value === "tailored" ? "tailored" : "existing";
}

/** Page count cached on Profile.cvStandard. 0 and garbage mean "not known". */
export function cachedPageCount(stored: unknown): number | null {
  if (!stored || typeof stored !== "object") return null;
  const pages = (stored as { pages?: unknown }).pages;
  if (typeof pages !== "number" || !Number.isFinite(pages) || pages < 1) return null;
  return pages;
}

export type CvChoiceInput = {
  mode?: CvMode | null;
  hasUploadedCv: boolean;
  hasTailoredCv: boolean;
  /** Rendered page count of the generated CV, when known. Never a reason to block. */
  pageCount?: number | null;
};

export type CvChoice = {
  mode: CvMode;
  /** Recording "הגשתי" is always allowed. */
  canMarkApplied: true;
  blocked: false;
  /** Tailored mode with nothing saved yet. A link, not a required step. */
  tailorOptional: boolean;
  /** The generated CV is longer than one page. Show a note; do not stop the user. */
  pageAdvisory: boolean;
  /** The uploaded file can be used immediately. */
  useUploadedCv: boolean;
};

export function resolveCvChoice(input: CvChoiceInput): CvChoice {
  const mode = parseCvMode(input.mode ?? defaultCvMode());
  const pages = input.pageCount ?? null;
  return {
    mode,
    canMarkApplied: true,
    blocked: false,
    tailorOptional: mode === "tailored" && !input.hasTailoredCv,
    pageAdvisory: pages != null && pages > 1,
    useUploadedCv: mode === "existing" && input.hasUploadedCv,
  };
}

type StandardSlice = {
  passed: boolean;
  contentPassed: boolean;
  blocking: string[];
};

/** The stored verdict fails only the one-page rule (every other required rule passed). */
export function onePageOnlyMiss(stored: StandardSlice | null | undefined): boolean {
  if (!stored || stored.passed) return false;
  return stored.contentPassed && stored.blocking.every((id) => id === "onePage");
}

/**
 * Export / tailor / print redirect only when a required rule other than length failed.
 * A one-page miss does not redirect — the file still downloads, with an advisory.
 */
export function blocksForCvStandard(gate: { ok: boolean; stored: StandardSlice | null | undefined }): boolean {
  if (gate.ok) return false;
  return !onePageOnlyMiss(gate.stored);
}

/** Header value for a download that is longer than one page. Null when there is nothing to say. */
export function pageAdvisoryHeader(pages: number, demo: boolean): string | null {
  if (demo || pages <= 1) return null;
  return String(pages);
}
