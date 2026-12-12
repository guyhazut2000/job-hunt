import type { ApplicationStatus } from "@prisma/client";
import {
  bestCompany,
  bestJob,
  careerHostLabel,
  companySimilarity,
  crossScript,
  distinctiveExternalId,
  titleSimilarity,
  tokenInText,
  urlKey,
  type CompanyLike,
  type JobLike,
} from "./match";
import { classify, companyFromDomain, extract, isAtsSender, parseFrom, statusForKind, type MailMessage } from "./parse";
import {
  COMPANY_MATCH,
  JOB_MATCH,
  REVIEW_FLOOR,
  isStaleEmail,
  nextStatus,
  scoreCandidate,
  shouldAutoApply,
  type AutoApply,
} from "./score";

export type AppLike = {
  id: string;
  jobId: string | null;
  company: string;
  title: string;
  status: ApplicationStatus;
  /** When the current status took effect (email date for email-driven changes); see isStaleEmail. */
  statusAt?: Date | null;
  /** Posting or careers URL the user saved. Used to reconcile a later email with this row. */
  url?: string | null;
};

/** Extra signals for linking an email to an application that was added by hand or from a listing. */
export type ReconcileHints = {
  /** Subject, snippet and body (bodies are transient and never stored). */
  text?: string | null;
  /** Employer label from a non-ATS sender domain ("tavor" from hr@tavor.example). */
  senderDomainLabel?: string | null;
  /** Employer label from the matched company's website. */
  companyDomainLabel?: string | null;
  /** Catalog job the email resolved to (title match or a posting URL / requisition id in the text). */
  job?: { id: string; externalId?: string | null; applyUrl?: string | null } | null;
  /**
   * When the email did not resolve to one catalog job: if the user tracks exactly one application
   * at that company and the titles are in different scripts (Hebrew email, English posting), treat
   * them as the same submission.
   */
  crossScriptFallback?: boolean;
};

export type AnalyzeContext = {
  autoApply: AutoApply;
  detectStatusUpdates: boolean;
  companies: CompanyLike[];
  jobs: JobLike[];
  applications: AppLike[];
};

export type Action =
  | "create" // new Application (auto), with newStatus (APPLIED, or the detected status for status emails)
  | "update" // existing Application status change (auto)
  | "review" // goes to the pending review queue
  | "duplicate" // already on the board, nothing to do
  | "skip"; // not relevant / too weak

export type Analysis = {
  kind: "APPLICATION" | "STATUS_UPDATE";
  detectedStatus: ApplicationStatus;
  company: string | null;
  title: string | null;
  matchedJobId: string | null;
  matchedCompanyId: string | null;
  applicationId: string | null;
  newStatus: ApplicationStatus | null;
  confidence: number;
  reasons: string[];
  action: Action;
};

function hardLink(apps: AppLike[], hints: ReconcileHints | undefined): { app: AppLike; score: number } | null {
  if (!hints) return null;
  const text = (hints.text ?? "").toLowerCase();
  const jobKey = urlKey(hints.job?.applyUrl);
  const ext = distinctiveExternalId(hints.job?.externalId);
  const hits: { app: AppLike; score: number }[] = [];
  for (const app of apps) {
    const appKey = urlKey(app.url);
    if (jobKey && appKey && jobKey === appKey) {
      hits.push({ app, score: 0.99 });
      continue;
    }
    if (appKey && appKey.length >= 12 && text.includes(appKey)) {
      hits.push({ app, score: 0.98 });
      continue;
    }
    if (ext && text && tokenInText(ext, text) && app.url?.toLowerCase().includes(ext)) {
      hits.push({ app, score: 0.97 });
    }
  }
  return hits.length === 1 ? hits[0] : null;
}

function domainHit(app: AppLike, hints: ReconcileHints | undefined): boolean {
  const label = careerHostLabel(app.url);
  if (!label || !hints) return false;
  return label === hints.senderDomainLabel || label === hints.companyDomainLabel;
}

/**
 * The application this email belongs to, if any.
 * Order: the catalog job already on the row, then the posting URL / requisition id, then
 * company + role, then the employer domain, then one cross-language application at that company.
 */
export function findApplication(
  apps: AppLike[],
  company: string | null,
  title: string | null,
  jobId: string | null,
  hints?: ReconcileHints,
): { app: AppLike; score: number } | null {
  if (jobId) {
    const byJob = apps.find((a) => a.jobId === jobId);
    if (byJob) return { app: byJob, score: 1 };
  }
  const linked = hardLink(apps, hints);
  if (linked) return linked;
  if (!company) return null;
  const sameCompany = apps
    .map((a) => ({ app: a, c: companySimilarity(company, a.company) }))
    .filter((x) => x.c >= COMPANY_MATCH);
  if (title && sameCompany.length) {
    const ranked = sameCompany
      .map((x) => ({ app: x.app, score: titleSimilarity(title, x.app.title) }))
      .sort((a, b) => b.score - a.score);
    if (ranked[0].score >= JOB_MATCH) return ranked[0];
  }
  if (!title && sameCompany.length === 1) return { app: sameCompany[0].app, score: 0.7 };
  const domainApps = (sameCompany.length ? sameCompany.map((x) => x.app) : apps).filter((a) => domainHit(a, hints));
  if (domainApps.length === 1 && (!title || !sameCompany.length || crossScript(title, domainApps[0].title))) {
    return { app: domainApps[0], score: 0.9 };
  }
  // Hebrew confirmation for an English posting (or the reverse), and this is the only tracked
  // application at the company. A confident catalog-job match disables this — that role stands alone.
  if (hints?.crossScriptFallback && title && sameCompany.length === 1 && crossScript(title, sameCompany[0].app.title)) {
    return { app: sameCompany[0].app, score: 0.75 };
  }
  return null;
}

/** A posting URL or a distinctive requisition id in the email points at exactly one catalog job. */
export function jobByReference(text: string, jobs: JobLike[], opts: { externalIds: boolean }): JobLike | null {
  const lower = text.toLowerCase();
  const keys = new Set<string>();
  if (/https?:\/\//i.test(text)) {
    for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) {
      const key = urlKey(m[0]);
      if (key) keys.add(key);
    }
  }
  if (!keys.size && !opts.externalIds) return null;
  const hits: JobLike[] = [];
  for (const j of jobs) {
    const key = urlKey(j.applyUrl);
    if (key && keys.has(key)) {
      hits.push(j);
      continue;
    }
    if (!opts.externalIds) continue;
    const ext = distinctiveExternalId(j.externalId);
    if (ext && tokenInText(ext, lower)) hits.push(j);
  }
  const uniq = [...new Map(hits.map((h) => [h.id, h])).values()];
  return uniq.length === 1 ? uniq[0] : null;
}

export function analyzeMessage(msg: MailMessage, ctx: AnalyzeContext): Analysis | null {
  const cls = classify(msg);
  if (!cls.kind) return null;
  const isStatus = cls.kind !== "APPLICATION";
  if (isStatus && !ctx.detectStatusUpdates) return null;

  const from = parseFrom(msg.from);
  const ex = extract(msg);
  const companyHit = bestCompany(ex.company, ctx.companies, companyFromDomain(from));
  let companyOk = companyHit && companyHit.score >= COMPANY_MATCH ? companyHit.company : null;
  const companyJobs = companyOk ? ctx.jobs.filter((j) => j.companyId === companyOk!.id) : [];
  const jobHit = bestJob(ex.title, companyJobs);
  const text = `${msg.subject}\n${msg.snippet}\n${msg.body ?? ""}`;
  let job = jobHit && jobHit.score >= JOB_MATCH ? jobHit.job : null;
  const referenced = !job
    ? jobByReference(text, companyOk ? companyJobs : ctx.jobs, { externalIds: !!companyOk })
    : null;
  if (referenced) job = referenced;
  if (!companyOk && job) companyOk = ctx.companies.find((c) => c.id === job!.companyId) ?? null;

  const company = companyOk?.name ?? ex.company;
  const title = jobHit && jobHit.score >= 0.75 ? jobHit.job.title : (ex.title ?? (job ? job.title : null));
  const existing = findApplication(ctx.applications, company, title, job?.id ?? null, {
    text,
    senderDomainLabel: companyFromDomain(from),
    companyDomainLabel: careerHostLabel(companyOk?.website),
    job: job ? { id: job.id, externalId: job.externalId, applyUrl: job.applyUrl } : null,
    // A resolved catalog job is a specific role. Cross-language fallback is only for when we can't
    // tell which posting the email is about, and the user tracks a single application there.
    crossScriptFallback: !job,
  });

  const { score, reasons } = scoreCandidate({
    strongPhrase: cls.strong,
    atsSender: isAtsSender(from),
    companySource: ex.companySource,
    companyMatch: companyHit?.score ?? (companyOk ? 1 : 0),
    hasTitle: Boolean(ex.title),
    jobMatch: Math.max(jobHit?.score ?? 0, referenced ? 0.95 : 0, isStatus && existing ? existing.score : 0),
  });
  if (referenced) reasons.push("job_reference");
  if (isStatus && existing) reasons.push("application_match");

  const detectedStatus = statusForKind(cls.kind);
  const base = {
    kind: isStatus ? ("STATUS_UPDATE" as const) : ("APPLICATION" as const),
    detectedStatus,
    company,
    title,
    matchedJobId: job?.id ?? null,
    matchedCompanyId: companyOk?.id ?? null,
    applicationId: existing?.app.id ?? null,
    confidence: score,
    reasons,
  };
  const auto = shouldAutoApply(score, ctx.autoApply);

  if (existing) {
    // "Applied" confirmation for something already saved on the board moves it to APPLIED.
    const target = nextStatus(existing.app.status, detectedStatus);
    if (!target) return { ...base, newStatus: null, action: "duplicate" };
    // An email older than the application's current (later-stage) status never overrides it automatically.
    if (msg.date && isStaleEmail(existing.app.status, existing.app.statusAt, msg.date)) {
      reasons.push("older_than_status");
      return { ...base, newStatus: target, action: "review" };
    }
    return { ...base, newStatus: target, action: auto ? "update" : "review" };
  }
  if (score < REVIEW_FLOOR || !company)
    return { ...base, newStatus: null, action: score < REVIEW_FLOOR ? "skip" : "review" };
  // A confident status email (e.g. a rejection) for something not on the board yet: add it with that status.
  return { ...base, newStatus: isStatus ? detectedStatus : "APPLIED", action: auto ? "create" : "review" };
}
