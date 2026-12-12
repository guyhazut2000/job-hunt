import { SkillChipList } from "@/components/skills/SkillChipList";
import { Suspense } from "react";
import { GapPlan } from "@/components/learning/GapPlan";
import Link from "next/link";
import type { AtsProvider } from "@prisma/client";
import { notFound } from "next/navigation";
import { ArrowRight, ExternalLink, MapPin, Sparkles } from "lucide-react";
import { prepareApply } from "@/app/apply/actions";
import { auth } from "@/auth";
import { BackToTop } from "@/components/BackToTop";
import { CollapsibleText } from "@/components/CollapsibleText";
import { CvTips } from "@/components/CvTips";
import { DomainBadge } from "@/components/DomainBadge";
import { LinkedinCompanyButton } from "@/components/LinkedinCompanyLink";
import { LinkedinJobButton, type LinkedinLink } from "@/components/LinkedinJobLink";
import { OutboundLink } from "@/components/OutboundLink";
import { MatchMeter } from "@/components/MatchMeter";
import { People } from "@/components/outreach/People";
import { SalarySection } from "@/components/salary/SalarySection";
import { HiringProcessSection } from "@/components/hiring/HiringProcessSection";
import { JobPrepLinks } from "@/components/JobPrepLinks";
import { MarkAppliedButton } from "@/components/applications/MarkAppliedButton";
import { CvModeChoice } from "@/components/applications/CvModeChoice";
import { SaveJobButton } from "@/components/SaveJobButton";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { getDictionary } from "@/lib/i18n";
import { JobCommute } from "@/components/map/JobCommute";
import { linkedinStrings, type LinkedinStrings } from "@/lib/i18n/linkedin";
import { linkedinLinkFor, needsLinkedinCheck } from "@/lib/linkedin/jobs";
import { resolveLinkedinJob } from "@/lib/linkedin/resolve";
import { MatchReasons } from "@/components/profile/MatchReasons";
import { autoApplyStrings } from "@/lib/i18n/auto-apply";
import { cachedPageCount } from "@/lib/applications/cv-choice";
import { isAppliedStatus } from "@/lib/jobs/filters";
import { hasScorableProfile, scoreMatch, toCandidate } from "@/lib/profile/score";

export const dynamic = "force-dynamic";

function hostOf(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** Waits (streamed, inside Suspense) for the lazy LinkedIn lookup started by the page. */
async function LinkedinSlot(props: {
  pending: Promise<LinkedinLink>;
  jobId: string;
  s: LinkedinStrings;
  placement: "page" | "bar";
  className?: string;
}) {
  return <LinkedinJobButton link={await props.pending} {...props} />;
}

/** Brave lookups are paced; never hold the LinkedIn slot longer than this on a first view. */
const LINKEDIN_WAIT_MS = 4000;

const SOURCE_LABELS: Record<AtsProvider, string> = {
  GREENHOUSE: "Greenhouse",
  LEVER: "Lever",
  COMEET: "Comeet",
  ASHBY: "Ashby",
  WORKABLE: "Workable",
  SMARTRECRUITERS: "SmartRecruiters",
  WORKDAY: "Workday",
  RECRUITEE: "Recruitee",
  WORDPRESS: "WordPress",
  EIGHTFOLD: "Eightfold",
  ORACLE_HCM: "Oracle Recruiting",
  JIBE: "iCIMS",
  AMAZON: "amazon.jobs",
  SUCCESSFACTORS: "SuccessFactors",
  MANUAL: "",
};

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const job = await db.job.findUnique({ where: { id: (await params).id }, include: { company: true } });
  return { title: job ? `${job.title} @ ${job.company.name}` : "Job" };
}

export default async function JobPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const fromParam = (await searchParams).from;
  const from = typeof fromParam === "string" ? fromParam.slice(0, 40) : undefined;
  const [{ t, locale }, session, job] = await Promise.all([
    getDictionary(),
    auth(),
    db.job.findUnique({ where: { id }, include: { company: true } }),
  ]);
  if (!job) notFound();
  const userId = session?.user?.id;
  const [profile, application, uploadedCv, tailoredCv] = userId
    ? await Promise.all([
        db.profile.findUnique({ where: { userId } }),
        db.application.findUnique({ where: { userId_jobId: { userId, jobId: id } } }),
        db.resume.findFirst({
          where: { userId, file: { isNot: null } },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "desc" }],
          select: { fileName: true, label: true },
        }),
        db.tailoredCv.findFirst({
          where: { userId, jobId: id },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        }),
      ])
    : [null, null, null, null];
  const match = hasScorableProfile(profile) ? scoreMatch(toCandidate(profile), job) : null;
  track("job_view", { jobId: id, source: job.source });

  // Lazy exact-posting lookup (Brave, cached on the Job, capped). One promise shared by both slots.
  const li = linkedinStrings(locale);
  const known = linkedinLinkFor(job);
  const pendingLinkedin: Promise<LinkedinLink> = needsLinkedinCheck(job)
    ? Promise.race([
        resolveLinkedinJob(job.id, "view")
          .then((r) => linkedinLinkFor({ ...job, linkedinUrl: r.url }))
          .catch(() => known),
        new Promise<LinkedinLink>((r) => setTimeout(() => r(known), LINKEDIN_WAIT_MS)),
      ])
    : Promise.resolve(known);
  const linkedinSlot = (placement: "page" | "bar", className?: string) => (
    <Suspense
      fallback={<LinkedinJobButton link={known} jobId={job.id} s={li} placement={placement} className={className} />}
    >
      <LinkedinSlot pending={pendingLinkedin} jobId={job.id} s={li} placement={placement} className={className} />
    </Suspense>
  );

  const applyCopy = autoApplyStrings(locale);
  const applied = !!application && isAppliedStatus(application.status);
  const viaEmail = !!application && (application.source === "EMAIL" || !!application.emailMessageId);
  const applyButton = (placement: "page" | "bar") => (
    <Button asChild size="lg" variant={applied ? "outline" : "default"} className="w-full">
      <OutboundLink href={job.applyUrl} event="job_apply_click" kind="company" jobId={job.id} placement={placement}>
        {applied ? t.jobs.openPosting : t.jobs.apply}
        <ExternalLink data-icon="inline-end" aria-hidden />
      </OutboundLink>
    </Button>
  );
  const appliedNotice = applied && application && (
    <p className="bg-fit/10 text-fit rounded-md px-3 py-2 text-sm font-semibold" data-testid="already-applied">
      {t.jobs.alreadyApplied} <span className="font-bold">{t.status[application.status]}</span>
      <span className="text-foreground/80 mt-0.5 block text-xs font-medium">
        {viaEmail ? t.jobs.appliedViaEmail : t.jobs.appliedViaManual}
      </span>
    </p>
  );
  const markApplied = userId && (
    <MarkAppliedButton
      jobId={job.id}
      applicationId={application?.id}
      applied={applied}
      label={t.jobs.markApplied}
      doneLabel={t.jobs.markedApplied}
    />
  );
  const cvChoice = userId && (
    <CvModeChoice
      jobId={job.id}
      hasUploadedCv={!!uploadedCv}
      uploadedName={uploadedCv?.label || uploadedCv?.fileName || null}
      tailoredId={tailoredCv?.id ?? null}
      pageCount={cachedPageCount(profile?.cvStandard)}
      strings={t.jobs}
    />
  );
  const prepareForm = () => (
    <form action={prepareApply}>
      <input type="hidden" name="jobId" value={job.id} />
      <Button type="submit" variant="outline" className="w-full" data-testid="prepare-apply">
        {applyCopy.prepare}
      </Button>
    </form>
  );

  const matchPanel = match ? (
    <section className="bg-card flex flex-col gap-4 rounded-lg border p-4" aria-label={t.jobs.match}>
      <div className="flex items-center gap-4">
        <MatchMeter score={match.score} label={t.jobs.match} size="lg" />
      </div>
      <MatchReasons t={t.match} reasons={match.reasons} />
      {match.matchedSkills.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-sm font-bold">
            {t.jobs.matchedSkills}{" "}
            <span className="text-muted-foreground font-mono text-xs font-normal">{match.matchedSkills.length}</span>
          </h3>
          <SkillChipList
            testId="job-matched-skills"
            label={t.jobs.matchedSkills}
            more={t.jobs.moreSkills}
            less={t.jobs.lessSkills}
            items={match.matchedSkills.map((s) => ({ label: s, tone: "have" as const }))}
          />
        </div>
      )}
      {match.missingSkills.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-sm font-bold">
            {t.jobs.missingSkills}{" "}
            <span className="text-muted-foreground font-mono text-xs font-normal">{match.missingSkills.length}</span>
          </h3>
          <SkillChipList
            testId="job-missing-skills"
            label={t.jobs.missingSkills}
            more={t.jobs.moreSkills}
            less={t.jobs.lessSkills}
            items={match.missingSkills.map((s) => ({ label: s, tone: "missing" as const }))}
          />
        </div>
      )}
    </section>
  ) : (
    <p className="bg-card text-muted-foreground rounded-lg border p-4 text-sm">
      {userId ? (
        <Link href="/profile" className="text-foreground underline underline-offset-4">
          {t.pv2.matchProfileHint}
        </Link>
      ) : (
        t.jobs.matchLoginHint
      )}
    </p>
  );

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/jobs"
        className="text-muted-foreground hover:text-foreground inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-semibold"
      >
        <ArrowRight className="size-4 ltr:rotate-180" aria-hidden />
        {t.ui.allJobs}
      </Link>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <article className="flex min-w-0 flex-col gap-6">
          <header className="rule-double flex flex-col gap-3 pb-6">
            <Link
              href={`/companies/${job.company.slug}`}
              className="kicker hover:text-foreground inline-flex min-h-11 w-fit items-center"
            >
              {job.company.name}
            </Link>
            <h1 className="text-title font-black">{job.title}</h1>
            <div className="flex min-w-0">
              <DomainBadge domain={job.domain} locale={locale} />
            </div>
            <p className="text-foreground/80 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-4" aria-hidden />
                {job.location}
              </span>
              <span>{t.workMode[job.workMode]}</span>
              <span>{t.seniority[job.seniority]}</span>
              <span>{t.roles[job.roleCategory]}</span>
              <span className="text-muted-foreground font-mono text-sm">
                {t.jobs.posted} {formatDate(job.postedAt, t.dateLocale, { year: "numeric" })}
              </span>
            </p>
            <Suspense fallback={null}>
              <JobCommute job={job} userId={userId} from={from} locale={locale} />
            </Suspense>
            {job.techStack.length > 0 && (
              <SkillChipList
                testId="job-tech"
                label={t.jobs.tech}
                more={t.jobs.moreSkills}
                less={t.jobs.lessSkills}
                items={job.techStack.map((s) => ({
                  label: s,
                  tone: match?.matchedSkills.includes(s) ? ("have" as const) : ("neutral" as const),
                }))}
              />
            )}
            {/* mobile: the action bar keeps only the primary apply button */}
            <div className="flex flex-col gap-2 pt-1 sm:max-w-sm lg:hidden">
              {cvChoice}
              {appliedNotice}
              {markApplied}
              {prepareForm()}
              {linkedinSlot("page")}
              <LinkedinCompanyButton company={job.company} jobId={job.id} s={li} />
            </div>
          </header>

          {/* Mobile: match + AI suggestions right after the header instead of below the whole description. */}
          <div className="flex flex-col gap-4 lg:hidden" data-testid="job-insights-mobile">
            {userId && <JobPrepLinks jobId={job.id} locale={locale} />}
            {userId && <CvTips jobId={job.id} label={t.jobs.generate} title={t.jobs.cvTips} id="cv-tips-m" />}
            {matchPanel}
          </div>

          <SalarySection job={job} company={job.company} profile={profile} loggedIn={!!userId} locale={locale} />

          {match && profile && userId && <GapPlan job={job} profile={profile} userId={userId} locale={locale} />}

          <section aria-labelledby="role-details" className="flex flex-col gap-3">
            <h2 id="role-details" className="kicker">
              {t.ui.roleDetails}
            </h2>
            <CollapsibleText
              moreLabel={t.ui.showMore}
              lessLabel={t.ui.showLess}
              className="text-foreground/90 max-w-[68ch] text-[1.02rem] leading-relaxed wrap-anywhere whitespace-pre-line"
            >
              <div dir="auto">{job.description}</div>
            </CollapsibleText>
          </section>

          {job.source !== "MANUAL" && (
            <p className="text-muted-foreground border-t pt-4 text-sm">
              {t.jobs.sourcedFrom.replace("{source}", SOURCE_LABELS[job.source])}{" "}
              <a
                href={job.applyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground inline-flex min-h-11 items-center underline underline-offset-4"
                dir="ltr"
              >
                {hostOf(job.applyUrl)}
              </a>
            </p>
          )}

          <HiringProcessSection
            companyId={job.companyId}
            companyName={job.company.name}
            jobId={job.id}
            techStack={job.techStack}
            userId={userId}
            locale={locale}
            application={application ? { id: application.id, currentStage: application.currentStage } : null}
          />

          <div className="border-rule border-t-2 pt-6">
            <People company={job.company} job={job} userId={userId} t={t} />
          </div>
        </article>

        {/* Desktop: the sidebar sticks below the header and scrolls on its own when taller than the viewport,
            so the AI suggestions never wait for the end of the page. Mobile gets its own copy under the header. */}
        <aside
          data-testid="job-sidebar"
          className="scroll-thin sticky top-[calc(var(--header-h)+1rem)] -mx-1 hidden max-h-[calc(100dvh-var(--header-h)-2rem)] flex-col gap-4 self-start overflow-y-auto px-1 pb-1 lg:flex"
        >
          <div className="bg-card flex flex-col gap-2 rounded-lg border p-4">
            {cvChoice}
            {appliedNotice}
            {applyButton("page")}
            {markApplied}
            {prepareForm()}
            {linkedinSlot("page")}
            <LinkedinCompanyButton company={job.company} jobId={job.id} s={li} />
            {userId && (
              <SaveJobButton jobId={job.id} saved={!!application} label={t.jobs.save} savedLabel={t.jobs.saved} />
            )}
            {userId && <JobPrepLinks jobId={job.id} locale={locale} />}
          </div>

          {userId && <CvTips jobId={job.id} label={t.jobs.generate} title={t.jobs.cvTips} id="cv-tips" />}
          {matchPanel}
        </aside>
      </div>

      {/* mobile action bar — sits above the bottom nav */}
      <div className="bg-background/95 fixed inset-x-0 bottom-[calc(var(--bottom-nav-h)+env(safe-area-inset-bottom))] z-30 flex gap-2 border-t px-4 py-3 backdrop-blur-md md:bottom-0 lg:hidden">
        <div className="flex-1">{applyButton("bar")}</div>
        {userId && (
          <MarkAppliedButton
            jobId={job.id}
            applicationId={application?.id}
            applied={applied}
            label={t.jobs.markApplied}
            doneLabel={t.jobs.markedApplied}
            compact
          />
        )}
        {userId && (
          <Button asChild variant="outline" size="icon-lg">
            <a href="#cv-tips-m" aria-label={t.jobs.cvTips} title={t.jobs.cvTips}>
              <Sparkles aria-hidden />
            </a>
          </Button>
        )}
        {userId && (
          <SaveJobButton jobId={job.id} saved={!!application} label={t.jobs.save} savedLabel={t.jobs.saved} compact />
        )}
      </div>
      <div aria-hidden className="h-16 lg:hidden" />
      <BackToTop label={t.ui.backToTop} placement="action-bar" />
    </div>
  );
}
