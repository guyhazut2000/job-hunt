import { ShowMoreList } from "@/components/density/ShowMoreList";
import { densityStrings } from "@/lib/i18n/density";
import { outreachAssistantStrings } from "@/lib/i18n/outreach-assistant";
import { BarChart3, MailCheck, MapPinned, Plus, Send } from "lucide-react";
import Link from "next/link";
import { ApplyDayBar } from "@/components/applications/ApplyDayBar";
import { ManualApplicationForm } from "@/components/applications/ManualApplicationForm";
import { AutoChangesPanel, type AutoLabels } from "@/components/email/AutoChanges";
import { ReviewQueue } from "@/components/email/ReviewQueue";
import { FollowUpRow } from "@/components/followup/FollowUp";
import { Kanban } from "@/components/Kanban";
import { ContactList } from "@/components/outreach/ContactList";
import { db } from "@/lib/db";
import { getStatusHistory } from "@/lib/email/history";
import { getReviewItems } from "@/lib/email/review";
import { formatAppliedDate } from "@/lib/followup/draft";
import { emailResponses } from "@/lib/followup/server";
import { followUpView } from "@/lib/followup/view";
import { getDictionary } from "@/lib/i18n";
import { autoApplyStrings } from "@/lib/i18n/auto-apply";
import { cvTailorStrings } from "@/lib/i18n/cv-tailor";
import { interviewStrings } from "@/lib/i18n/interview";
import { emailSyncStrings } from "@/lib/i18n/email-sync";
import { followUpStrings } from "@/lib/i18n/followup";
import { jobsMapStrings } from "@/lib/i18n/jobs-map";
import { reminderStrings } from "@/lib/i18n/reminders";
import { statsStrings } from "@/lib/i18n/stats";
import { formatInterviewTime } from "@/lib/notifications/interviews";
import { toIsraelLocalInput } from "@/lib/notifications/israel-time";
import { getPrefs } from "@/lib/notifications/prefs";
import { requireUser } from "@/lib/session";
import { salaryHubStrings } from "@/lib/i18n/salary-hub";
import { prepStrings } from "@/lib/i18n/prep";
import { closingStrings } from "@/lib/i18n/closing";
import { localizedTitle } from "@/lib/i18n/titles";
import { applyDayStrings } from "@/lib/i18n/apply-day";
import { loadApplyDay } from "@/lib/applications/goal-server";
import { cvStandardStrings } from "@/lib/i18n/cv-standard";

export const dynamic = "force-dynamic";
export const generateMetadata = localizedTitle("dashboard");

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ followup?: string }> }) {
  const user = await requireUser("/dashboard");
  const { followup: openFollowUp } = await searchParams;
  const { t, locale } = await getDictionary();
  const es = emailSyncStrings[locale];
  const ss = statsStrings(locale);
  const ms = jobsMapStrings(locale);
  const [apps, contacts, review, prefs, applyDay] = await Promise.all([
    db.application.findMany({
      where: { userId: user.id, archivedAt: null },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        title: true,
        company: true,
        url: true,
        jobId: true,
        status: true,
        interviewAt: true,
        interviewNote: true,
        askedSalaryMonthly: true,
        salaryNote: true,
        appliedAt: true,
        createdAt: true,
        statusChangedAt: true,
        followUpCount: true,
        lastFollowUpAt: true,
        followUpSnoozedUntil: true,
        followUpOff: true,
        noResponseAt: true,
      },
    }),
    db.contact.findMany({
      where: { userId: user.id, NOT: { insider: true, sentAt: null, status: "NOT_CONTACTED" } },
      orderBy: { updatedAt: "desc" },
      include: {
        job: { select: { id: true, title: true } },
        company: { select: { name: true, slug: true } },
      },
    }),
    getReviewItems(user.id, locale),
    getPrefs(user.id),
    loadApplyDay(user.id),
  ]);
  const byJob = new Map<string, { total: number; referred: number }>();
  for (const c of contacts) {
    if (!c.jobId) continue;
    const e = byJob.get(c.jobId) ?? { total: 0, referred: 0 };
    e.total++;
    if (c.status === "REFERRED") e.referred++;
    byJob.set(c.jobId, e);
  }
  const now = new Date();
  const [history, replied] = await Promise.all([
    getStatusHistory(user.id, apps, locale),
    emailResponses(apps.filter((a) => a.status === "APPLIED")),
  ]);
  const fs = followUpStrings(locale);
  const ds = densityStrings(locale);
  const fmt = (d: Date) => formatAppliedDate(d, locale === "en" ? "en" : "he");
  const autoLabels: AutoLabels = {
    badge: es.autoBadge,
    undo: es.undo,
    undone: es.undone,
    undoConflict: es.undoConflict,
    undoAria: es.undoAria,
    timeline: es.timeline,
    created: es.created,
    autoCreated: es.autoCreated,
    autoMoved: es.autoMoved,
    source: es.source,
    followUpSent: es.followUpSent,
  };
  const items = apps.map(
    ({
      interviewAt,
      interviewNote,
      appliedAt,
      createdAt,
      statusChangedAt,
      followUpCount,
      lastFollowUpAt,
      followUpSnoozedUntil,
      followUpOff,
      noResponseAt,
      ...a
    }) => ({
      ...a,
      followUp: followUpView(
        {
          id: a.id,
          status: a.status,
          appliedAt,
          createdAt,
          statusChangedAt,
          followUpCount,
          lastFollowUpAt,
          followUpSnoozedUntil,
          followUpOff,
          noResponseAt,
        },
        prefs,
        now,
        replied.has(a.id),
        fmt,
      ),
      history: history.timeline.get(a.id),
      auto: history.auto.get(a.id) ?? null,
      contacts: a.jobId ? byJob.get(a.jobId) : undefined,
      interview: interviewAt
        ? {
            value: toIsraelLocalInput(interviewAt),
            display: formatInterviewTime(interviewAt, locale),
            note: interviewNote,
          }
        : null,
    }),
  );
  const pendingFollowUps = items.filter((i) => i.followUp?.kind === "due" || i.followUp?.kind === "ghost");
  const rs = reminderStrings(locale);
  const contactRows = contacts.map((c) => ({
    id: c.id,
    name: c.name,
    title: c.title,
    linkedinUrl: c.linkedinUrl,
    category: c.category,
    status: c.status,
    notes: c.notes,
    context: c.job
      ? { label: `${c.job.title} · ${c.company?.name ?? ""}`, href: `/jobs/${c.job.id}` }
      : c.company
        ? { label: c.company.name, href: `/companies/${c.company.slug}` }
        : null,
  }));
  const active = items.filter((i) => !["SAVED", "REJECTED"].includes(i.status)).length;
  return (
    <div className="flex flex-col gap-6">
      <header className="rule-double flex flex-wrap items-end justify-between gap-3 pb-4">
        <div>
          <p className="kicker">{t.ui.tracker}</p>
          <h1 className="text-title mt-1 font-black">{t.dashboard.title}</h1>
        </div>
        <dl className="flex gap-5 text-sm">
          <div>
            <dt className="text-muted-foreground">{t.ui.total}</dt>
            <dd className="font-mono text-xl font-medium">{items.length}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t.ui.inProcess}</dt>
            <dd className="text-fit font-mono text-xl font-medium">{active}</dd>
          </div>
        </dl>
      </header>

      <ApplyDayBar day={applyDay} s={applyDayStrings(locale)} />

      <Link
        href="/stats"
        data-testid="dashboard-stats-link"
        className="bg-card hover:bg-muted/60 flex min-h-12 items-center gap-3 rounded-lg border px-4 py-2 transition-colors"
      >
        <BarChart3 className="text-primary size-5 shrink-0" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">{ss.dashboardLink}</span>
          <span className="text-muted-foreground truncate text-xs">{ss.dashboardHint}</span>
        </span>
      </Link>
      <Link
        href="/apply"
        data-testid="dashboard-apply-link"
        className="bg-card hover:bg-muted/60 flex min-h-12 items-center gap-3 rounded-lg border px-4 py-2 transition-colors"
      >
        <Send className="text-primary size-5 shrink-0" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">{autoApplyStrings(locale).dashboardLink}</span>
          <span className="text-muted-foreground truncate text-xs">{autoApplyStrings(locale).dashboardHint}</span>
        </span>
      </Link>
      <Link
        href="/settings/email"
        className="bg-card hover:bg-muted/60 flex min-h-12 items-center gap-3 rounded-lg border px-4 py-2 transition-colors"
      >
        <MailCheck className="text-primary size-5 shrink-0" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">{es.emailSettings}</span>
          <span className="text-muted-foreground truncate text-xs">{es.emailSettingsHint}</span>
        </span>
        {review.length > 0 && (
          <span className="bg-caution-soft text-caution ms-auto rounded-full px-2 py-0.5 font-mono text-xs font-bold">
            {review.length}
          </span>
        )}
      </Link>
      <Link
        href="/settings/places"
        className="bg-card hover:bg-muted/60 flex min-h-12 items-center gap-3 rounded-lg border px-4 py-2 transition-colors"
      >
        <MapPinned className="text-primary size-5 shrink-0" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">{ms.placesTitle}</span>
          <span className="text-muted-foreground truncate text-xs">{ms.setPlaceHint}</span>
        </span>
      </Link>

      {history.recent.length > 0 && (
        <AutoChangesPanel
          items={history.recent}
          labels={autoLabels}
          statusLabels={t.status}
          title={es.autoTitle}
          lead={es.autoLead}
          confidenceLabel={es.confidenceLabel}
          d={ds}
        />
      )}

      {review.length > 0 && (
        <section aria-labelledby="email-review-h" className="flex flex-col gap-3">
          <div>
            <h2 id="email-review-h" className="font-heading text-xl font-bold">
              {es.reviewTitle} <span className="text-caution font-mono text-base">({review.length})</span>
            </h2>
            <p className="text-muted-foreground text-sm">{es.reviewLead}</p>
          </div>
          <ReviewQueue items={review} s={es} statusLabels={t.status} d={ds} />
        </section>
      )}

      {pendingFollowUps.length > 0 && (
        <section aria-labelledby="followups-h" className="flex flex-col gap-3" data-testid="followup-section">
          <div>
            <h2 id="followups-h" className="font-heading text-xl font-bold">
              {fs.sectionTitle} <span className="text-caution font-mono text-base">({pendingFollowUps.length})</span>
            </h2>
            <p className="text-muted-foreground text-sm">{fs.sectionLead}</p>
          </div>
          <ShowMoreList initial={5} step={10} className="flex flex-col gap-2" s={ds} testId="followup-list">
            {pendingFollowUps.map((i) => (
              <FollowUpRow
                key={i.id}
                app={{ id: i.id, title: i.title, company: i.company }}
                view={i.followUp!}
                s={fs}
              />
            ))}
          </ShowMoreList>
        </section>
      )}

      <details className="group bg-card rounded-lg border" open={items.length === 0}>
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 font-semibold [&::-webkit-details-marker]:hidden">
          <Plus className="text-primary size-4 transition-transform group-open:rotate-45" aria-hidden />
          {t.dashboard.addManual}
        </summary>
        <ManualApplicationForm
          titleLabel={t.dashboard.jobTitle}
          companyLabel={t.dashboard.company}
          urlLabel={t.dashboard.url}
          urlHint={t.dashboard.addManualHint}
          statusLabel={t.dashboard.status}
          savedLabel={t.status.SAVED}
          appliedLabel={t.status.APPLIED}
          addLabel={t.dashboard.add}
          invalid={t.dashboard.manualInvalid}
          added={t.dashboard.manualAdded}
          cvText={cvStandardStrings(locale).kanbanGate.text}
          cvCta={cvStandardStrings(locale).kanbanGate.cta}
        />
      </details>

      {items.length === 0 && <p className="text-muted-foreground">{t.dashboard.empty}</p>}
      <Kanban
        items={items}
        labels={t.status}
        removeLabel={t.dashboard.remove}
        undoLabels={{ deleted: t.dashboard.deletedToast, undo: t.dashboard.undoDelete }}
        statusLabel={t.ui.status}
        emptyLabel={t.ui.emptyColumn}
        autoLabels={autoLabels}
        followUpLabels={fs}
        openFollowUp={openFollowUp}
        contactsLabel={{ count: t.people.trackerCount, referred: t.people.trackerReferred }}
        prepLabels={{
          cv: cvTailorStrings(locale).appCta,
          interview: interviewStrings(locale).practiceCta,
          prep: prepStrings[locale].prepCta,
          assignments: closingStrings[locale].kanbanAssignments,
        }}
        askedLabels={salaryHubStrings[locale].field}
        locale={locale}
        interviewLabels={{
          set: rs.interviewSet,
          date: rs.interviewDate,
          note: rs.interviewNote,
          save: rs.interviewSave,
          clear: rs.interviewClear,
          saved: rs.interviewSaved,
          invalid: rs.interviewInvalid,
          at: rs.interviewAt,
        }}
      />

      <section aria-labelledby="outreach-h" className="border-rule flex flex-col gap-3 border-t-2 pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="outreach-h" className="font-heading text-xl font-bold">
            {t.people.outreach}
          </h2>
          <Link
            href="/outreach"
            className="text-primary inline-flex min-h-11 items-center text-sm font-semibold underline-offset-4 hover:underline"
            data-testid="outreach-assistant-link"
          >
            {outreachAssistantStrings[locale].dashboardLink}
          </Link>
          {contacts.length > 0 && (
            <p className="text-muted-foreground text-sm">
              {t.people.trackerCount.replace("{n}", String(contacts.length))}
              {" · "}
              <span className="text-fit font-semibold">
                {contacts.filter((c) => c.status === "REFERRED").length} {t.people.trackerReferred}
              </span>
            </p>
          )}
        </div>
        {contacts.length === 0 ? (
          <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">{t.people.outreachEmpty}</p>
        ) : (
          <ContactList contacts={contactRows} t={t.people} d={ds} />
        )}
      </section>
    </div>
  );
}
