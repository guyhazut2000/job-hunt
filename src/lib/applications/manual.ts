import { companySimilarity, titleSimilarity, urlKey } from "@/lib/email/match";
import { COMPANY_MATCH, JOB_MATCH } from "@/lib/email/score";

export const MANUAL_STATUSES = ["SAVED", "APPLIED"] as const;
export type ManualStatus = (typeof MANUAL_STATUSES)[number];

/** Missing or unknown values count as a submission (APPLIED). SAVED is the explicit "not sent yet" choice. */
export function parseManualStatus(value: unknown): ManualStatus {
  return value === "SAVED" ? "SAVED" : "APPLIED";
}

export type CatalogJob = {
  id: string;
  title: string;
  company: string;
  applyUrl: string | null;
  nameHe?: string | null;
  aliases?: string[] | null;
};

/**
 * The catalog job a hand-entered submission belongs to, when that's unambiguous:
 * the same posting URL, or a single strong company + title match.
 */
export function pickCatalogJob(
  input: { company: string; title: string; url: string | null },
  jobs: CatalogJob[],
): string | null {
  if (input.url) {
    const key = urlKey(input.url);
    if (key) {
      const hits = jobs.filter((j) => urlKey(j.applyUrl) === key);
      if (hits.length === 1) return hits[0].id;
    }
  }
  const ranked = jobs
    .map((j) => {
      const names = [j.company, j.nameHe, ...(j.aliases ?? [])].filter((n): n is string => !!n);
      const company = names.reduce((best, n) => Math.max(best, companySimilarity(input.company, n)), 0);
      return { id: j.id, company, title: titleSimilarity(input.title, j.title) };
    })
    .filter((x) => x.company >= COMPANY_MATCH && x.title >= JOB_MATCH)
    .sort((a, b) => b.title - a.title || b.company - a.company);
  if (ranked.length === 1) return ranked[0].id;
  if (ranked.length > 1 && ranked[0].title - ranked[1].title >= 0.15) return ranked[0].id;
  return null;
}

/** A few spellings of a URL so a trailing slash doesn't hide the catalog job. */
export function urlVariants(url: string): string[] {
  const trimmed = url.trim();
  const noSlash = trimmed.replace(/\/+$/, "");
  return [...new Set([trimmed, noSlash, `${noSlash}/`])];
}
