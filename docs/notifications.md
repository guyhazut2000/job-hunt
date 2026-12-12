# Notifications

In-app notification center (bell + `/notifications`), saved searches and followed companies that
alert on new jobs, scan-failure alerts, follow-up reminders, and two optional outbound channels: **web push** and **Telegram**. Settings live at
`/settings/notifications`.

## What triggers a notification

| Kind                | When                                                                                                                                                                    | Dedupe key                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `JOB_MATCH`         | A saved search has new jobs (`Job.createdAt` after the search's `lastCheckedAt`).                                                                                       | `search:<id>:<iso>`                                                                                       |
| `COMPANY_JOBS`      | A company you follow published new jobs (not already sent to you by a saved search).                                                                                    | `company:<followId>:<iso>`                                                                                |
| `SCAN_FAILED`       | A company's feed failed 3 scans in a row — once per outage. Push off by default.                                                                                        | `scanfail:<companyId>:<streak>`                                                                           |
| `SAVED_JOB_CLOSED`  | A job you saved or applied to (`SAVED`/`APPLIED`/`SCREENING`/`INTERVIEW`) became inactive in the last 3 days.                                                           | `closed:<applicationId>`                                                                                  |
| `SAVED_JOB_UPDATED` | The employer edited such a job (title, location, work mode, pay or description) in the last 3 days.                                                                     | `updated:<applicationId>:<iso>`                                                                           |
| `STAGE_CHANGE`      | An application moved to `SCREENING`/`INTERVIEW`/`OFFER`, or you marked a new hiring stage; adds the next stage of the company's published process. Push off by default. | `stage:<applicationId>:<status                                                                            | stage>:<key>` |
| `WHATS_NEW`         | A `src/lib/whats-new.ts` entry flagged `announce`, within 7 days of its date. In-site only by default.                                                                  | `whatsnew:<entryId>`                                                                                      |
| `FOLLOW_UP`         | An application is still `APPLIED` with no response for N days (default **10**, 1–60); up to 2 rounds, then a "no response?" nudge. See below.                           | `followup:<id>:<date>` / `followup:<id>:r<n>:<anchorDay>[:s<snooze>]` / `followup:<id>:ghost:<anchorDay>` |
| `INTERVIEW`         | ~24h and ~2h before an `Application.interviewAt` you set on the tracker.                                                                                                | `interview:<id>:<iso>:<stage>`                                                                            |
| `DEADLINE`          | A home assignment ~a day and a few hours before it is due, and "brief your referee" within 48h of an expected reference call. See [closing.md](closing.md).             | `assignment:<id>:<iso>:<stage>` / `referee-brief:<linkId>:<iso>`                                          |
| `LEARNING`          | In your study slot, if you haven't studied today: streak, reviews, stalled stage.                                                                                       | `learning:<day>`                                                                                          |
| `DIGEST`            | Once a day after your digest hour — see [digest.md](digest.md). Telegram only by default.                                                                               | `digest:<day>`                                                                                            |
| `SYSTEM`            | Test notifications from the settings page. In-site only by default.                                                                                                     | —                                                                                                         |

Saved searches with a "match ≥" / fit filter only alert on jobs scoring at or above it (default 65)
when the user has a scorable profile. One new job links straight to the job; several are grouped
into one notification that links to the search sorted by newest.

Kinds and channels are stored as strings, so adding a new kind needs no enum migration.

### Saved-job updates (`SAVED_JOB_CLOSED`, `SAVED_JOB_UPDATED`)

Every ingest computes `Job.contentHash` (`src/lib/jobs/content-hash.ts`): a short per-field SHA-1 of
the normalized title, location, work mode, pay and description, so whitespace/case-only edits don't
count and no old text is stored. When a re-scan sees a different hash, `upsertJob` stamps
`Job.contentChangedAt` and `Job.changedFields`; the notify cron (`runSavedJobUpdated`) then tells
everyone with that job saved or in progress, naming the fields ("pay, description"). The first hash
on an existing row is a baseline, not a change. List-only sources (Workday, SmartRecruiters…) only
re-read details for new postings, so their edits are not detected — closures are.

### Hiring-stage changes (`STAGE_CHANGE`)

The hourly cron (`runStageChanges`, `src/lib/notifications/stage-change.ts`) looks back 26h at
`ApplicationStatusChange` rows to `SCREENING`/`INTERVIEW`/`OFFER` that still hold (not undone or
overwritten) and at applications whose `currentStage` was set. The body says what comes next in the
company's official hiring process (job-level, else company-level; `nextStage()`) and points at the job
page to prepare. Changes made by the email scan (`EMAIL_AUTO`) already get an `EMAIL_UPDATE` notice, so
they are not repeated.

### What's new (`WHATS_NEW`)

The changelog itself is the "מה חדש" section of `/features` (from `src/features/registry.ts`, see
[features.md](features.md)); `/notifications` links to it. For a change worth a notification, also add an
entry with `announce: true` to `src/lib/whats-new.ts`. The notify cron sends each announced entry once per
user within 7 days of its date (skipping users who joined after it); the notice links to the changelog.

### Referral follow-ups (`FOLLOW_UP`, #92)

`runReferralFollowUps` (`src/lib/notifications/referrals.ts`, same notify cron) reminds you once per referral
and status: ביקשתי with no change for 4 days → "ask again", הסכים for 3 days → "send the CV / posting",
הוגש דרכו for 10 days → "ask if there's an answer". Dedupe `referral:<id>:<status>:<statusDay>`;
"הזכרתי" on the row (`followedUpAt`) silences it until the status changes. Link: `/referrals#referral-<id>`.

### Follow-up reminders and drafts (`FOLLOW_UP`)

Code: `src/lib/followup/` (`timing.ts` pure rules, `draft.ts` templates/links, `server.ts` DB + AI),
cron `runFollowUpReminders` (`src/lib/notifications/reminders.ts`, hourly notify cron), actions in
`src/app/followup-actions.ts`, UI `src/components/followup/FollowUp.tsx`.

- **When:** status `APPLIED` and N days (`NotificationPreference.followUpDays`, default 10, clamped 1–60;
  `followUpEnabled` turns it off) since the latest of: applied date (else created), last status change,
  last follow-up sent. Old rows that still hold the previous default 7 keep it (only the column default changed).
- **Rounds:** after "I sent it" (`markFollowUpSent`) an `ApplicationFollowUp` row is logged (shown in the
  card's status timeline), `followUpCount` +1 and the timer restarts. Round 2 comes N days later; after 2
  sent follow-ups and N more days the reminder becomes "no response after 2 follow-ups — mark it?"
  (`noResponseAt`, undoable). Max 2 follow-ups.
- **Per application:** snooze 3 / 7 days (`followUpSnoozedUntil`; when it ends the reminder re-arms with a new
  key), "don't remind" (`followUpOff`, covers withdrawn — there is no withdrawn status), "no response".
- **Stops on:** any status other than `APPLIED` (screening, interview, offer, rejected — including changes made
  automatically by the email scan), a status-update email from the Gmail scan about the application received
  after it was applied (`EmailCandidate` kind `STATUS_UPDATE`, not dismissed), don't-remind, no-response, or
  follow-ups disabled. The application-confirmation email itself doesn't count as a response.
- **Idempotent:** the dedupe key is per application × round × anchor day (× snooze end); the first round keeps the
  pre-existing `followup:<id>:<appliedDay>` key so nobody gets a duplicate after the upgrade. Running the cron
  again creates nothing (`notify` swallows the unique-key error).
- **Delivery:** through `notify()`, so the per-kind instant/digest mode and quiet hours apply; the daily digest
  lists due follow-ups too. The notification links to `/dashboard?followup=<id>#app-<id>`, which opens the
  draft. The dashboard shows a "follow-ups waiting" section and a badge on each card.
- **The draft:** Hebrew or English (posting language, else title/company; switchable), short and polite, with the
  job title, company, application date and one line from the tailored CV for that application (or the profile)
  when it is in the same language. One guarded AI call per application × round × language (feature
  `follow_up`, cached), stored in `Application.followUpDraft`; template fallback when AI is off, limited or
  invalid (labelled in the UI). Editable; the To address comes from the Gmail scan when the sender looks like a
  person (not no-reply/ATS), or is typed in (`followUpTo`).
- **The app never sends email.** The user copies the text, opens a prefilled `mailto:` link, or opens Gmail's
  compose window (`https://mail.google.com/mail/?view=cm&fs=1&to=&su=&body=`) and sends it himself. Gmail
  access stays `gmail.readonly`.

### Instant or daily digest, per kind

Each kind has an "instant / in the daily digest" select in `/settings/notifications`
(`NotificationPreference.modes`, `{ "<KIND>": "digest" }`; default instant). A kind set to digest is
still written in-site at once, but gets no push/Telegram delivery (`data.delivery = "digest"`); the next
daily digest lists it in a "🔔 Held for the digest" section. New-job kinds (`JOB_MATCH`, `COMPANY_JOBS`)
are already summed in the digest's jobs section, so they are not listed twice. `INTERVIEW` and `DIGEST`
are always instant. If the digest itself is off, held kinds are only in-site (the settings page warns).

**No email digest.** The app's Gmail access is read-only (`gmail.readonly`, for status detection), and
sending mail would need an SMTP/transactional provider (an extra account, domain verification/DNS,
and a sender reputation to maintain) — not "free and simple". The digest goes to the site and Telegram
(and web push) instead.

### Followed companies (`COMPANY_JOBS`)

"Follow" / "Following" on a company page (signed-in users; up to 100 companies) creates a
`CompanyFollow` row. Following starts **now**: only jobs whose `Job.createdAt` is after the follow's
`lastCheckedAt` are alerted. After each scan, `runFollowedCompanyAlerts()` sends one grouped
notification per followed company (one job → links to the job, several → links to the company page),
then moves `lastCheckedAt`. Jobs the user already got in a `JOB_MATCH` alert in the same window are
left out, so one job never alerts twice. The list (with unfollow) is under "Companies I follow" in
`/settings/notifications`; channels per kind are in the usual table. The daily digest counts both
kinds as "new jobs".

### Scan failures (`SCAN_FAILED`)

`ingestCompany` already counts consecutive failures per company (`Company.syncFailures`, reset on
success). `runScanFailureAlerts()` picks AUTO companies with `syncFailures >= 3` whose last error is
from the last 2 days and records a `ScanFailureAlert(companyId, streakKey)` — the streak key is the
company's last successful sync (`lastSyncedAt` or `never`), which stays the same for the whole outage.
The unique key makes it race-safe and **one alert per outage, not per scan**: a company failing for a
week is reported once; if it recovers and breaks again, that's a new streak and a new alert.

- **Admins** (`User.role = ADMIN`) get one grouped notification per run listing the newly failing
  companies and their errors (links to `/admin`, which lists failing feeds).
- **Followers** of a failing company get one notification each ("we can't read their jobs right now —
  check their careers page"), linking to the company page, which shows the careers link and the
  failing-feed notice. Admins who follow it are covered by the grouped one.
- Push is off by default for this kind (Telegram + in-site on); the hourly cap and quiet hours apply.
- If the whole fast-scan request fails (app down, 5xx, bad secret), the GitHub Actions run fails and
  GitHub emails the repo owner — that is the "scanner itself is broken" alert.

## Delivery

`notify()` always writes the in-site row, then queues a `NotificationDelivery` per enabled external
channel with `nextAttemptAt` pushed past quiet hours. `processDeliveries()`:

- re-checks quiet hours (Israel time, `22:00–07:00` by default, optional Shabbat Fri 16:00 → Sat 20:00);
- skips rows older than 2 days and anything over the per-user hourly cap (default 6) — `INTERVIEW`
  and `DIGEST` are exempt from the cap;
- skips rows whose `data.expiresAt` has passed (an interview reminder deferred by quiet hours past the
  interview itself is never sent; if the deferral already lands after it, only the in-site row is written);
- sends `data.telegramHtml` verbatim to Telegram when present (the daily digest);
- retries with backoff 5 → 10 → 20 → 40 min, marking `FAILED` after 5 attempts;
- deletes a channel on a permanent error (push 404/410, Telegram 403 / chat not found).

## Schedule (Vercel Hobby: daily crons only)

- `/api/cron/ingest` — after ingest, runs saved-search, followed-company and scan-failure alerts and
  flushes deliveries.
- `/api/cron/scan` — the **fast scan**. An external scheduler calls it every 5 minutes in the daytime;
  GitHub Actions is the 15-minute fallback (below).
- `/api/cron/notify` at `30 5 * * *` and `0 15 * * *` UTC (07:30 / 17:00 Israel in winter) — runs
  searches, followed companies, scan failures, follow-ups, saved-job closed/updated alerts, what's-new
  announcements, flushes deliveries deferred by quiet hours, and purges expired AI cache rows plus AI
  usage older than the rolling windows (see [ai.md](ai.md#cache-and-usage-cleanup)).

- `/api/cron/hourly` — listed 24 times in `vercel.json` (`0 H * * *` for each hour; a Hobby cron may
  run once a day, so one entry per hour). Runs interview reminders, hiring-stage changes, study reminders, daily digests and
  flushes deliveries.

All require `Authorization: Bearer $CRON_SECRET` (`/api/cron/scan` also accepts
`$SCAN_TRIGGER_SECRET`).

## Fast scan

Vercel Hobby crons run at most once a day each, so new jobs used to wait up to a day. A 5-minute
external scheduler calls the app during the day; GitHub Actions remains a slower fallback.

### External 5-minute schedule

Point cron-job.org, Upstash QStash, or any HTTPS cron at the production app. Daytime only
(`*/5 5-19 * * *` UTC ≈ 07:00–21:55 Israel in winter, 08:00–22:55 in summer), same window as the
GitHub fallback:

```
POST https://job-hunt-nine-orcin.vercel.app/api/cron/scan
Authorization: Bearer $SCAN_TRIGGER_SECRET
```

`CRON_SECRET` is accepted in that header too. Optional query:

- `?tier=all` (default) — hot boards first, then standard boards with whatever budget is left
- `?tier=hot` — hot boards only

QStash signs requests with its own `Authorization` header. Set
`Upstash-Forward-Authorization: Bearer $SCAN_TRIGGER_SECRET` on the publish; QStash delivers that
value to the app as `Authorization`.

The JSON body reports `hotScanned`, `standardScanned`, `hotRemaining`, `standardRemaining`,
`newJobs` and `durationMs` (the same counts are repeated under `summary`, which is what the GitHub
workflow prints). `401` means the bearer secret was missing or wrong; `400` means `tier` was not
`hot` or `all`.

### Tiers

`/api/cron/scan` (`maxDuration` 120 s) spends `FAST_SCAN_BUDGET_MS` (45 s) starting boards, then runs
saved-search, followed-company, high-match and scan-failure alerts and flushes the send queue. It
does not sync the source catalog. Two tiers share that budget:

- **Hot (5 min, `HOT_STALE_MS`).** `GREENHOUSE`, `LEVER`, `ASHBY` and `COMEET` boards that someone
  follows, that an active saved search names (`company=` slug), or that showed up in a `JOB_MATCH`,
  `HIGH_MATCH` or `COMPANY_JOBS` alert in the last 7 days. Due hot boards are scanned first, stalest
  first. A failing board is due even if it was read a minute ago.
- **Standard (30–45 min, default 40, `FAST_SCAN_STALE_MS`).** Every other AUTO board that is safe to
  poll often (the fast APIs above when they are not hot, plus Workable, SmartRecruiters, Recruitee
  and WordPress). Scanned only with the time left after the hot queue.
  `FAST_SCAN_STANDARD_STALE_MIN` overrides the window and is clamped to 30–45.
- **Heavy providers stay on the daily ingest** (`vercel.json`): Workday, Oracle HCM, SuccessFactors,
  Eightfold, Jibe and Amazon. They are counted as `excludedHeavy` and are not part of either queue,
  even when the company is followed.

Never-synced boards and boards past their tier's window are due. Boards read more recently are
`fresh` and skipped, so a tick does not re-read the catalog. `remaining` / `hotRemaining` /
`standardRemaining` count due boards this tick did not reach (per provider in
`remainingByProvider`). On `?tier=hot`, `standardRemaining` is still the standard backlog.

Comeet (~170 boards, one shared host) is usually the provider with a standard backlog; a tick still
gets through a few dozen of those after the hot queue.

### Overlap

A tick is skipped (`{"skipped":"scan in progress"}`) only when an ingest run has **no** `finishedAt`
and started within the last 4 minutes (`OVERLAP_WINDOW_MS`). That covers a scan that is actually in
flight (the function limit is 120 s) without letting a crashed row block the next 5-minute tick.
A run that already finished does not block the following tick.

Hot boards are typically on the phone within 5–10 minutes of being posted in the daytime. Standard
boards wait for their 30–45 minute window plus rotation. Overnight only the daily crons run; quiet
hours hold push/Telegram until morning anyway.

### GitHub Actions fallback

`.github/workflows/fast-scan.yml` runs `*/15 5-19 * * *` UTC plus a manual "Run workflow" button.
It sends one `POST /api/cron/scan` with `Authorization: Bearer $SCAN_TRIGGER_SECRET` and fails
(→ GitHub email) on a non-200 response. The runner never gets database credentials. GitHub may delay
scheduled runs, which is why the 5-minute path is the external cron.

### Free-tier budget (daytime only)

| Resource                    | Free limit                       | Fast scan cost (estimate)                                                                                                                                                                       |
| --------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub Actions              | Unlimited on a **public** repo   | Fallback only: ~60 runs/day × <1 min (`*/15`). The 5-minute cron is external and spends no Actions minutes. If the repo goes private, ~60 billed min/day — reduce the workflow to `*/30`.       |
| Vercel function duration    | 300 s max (Hobby)                | Each tick stops starting boards after 45 s (`FAST_SCAN_BUDGET_MS`); `maxDuration` 120 s. Hot boards go first, so a tick with an empty standard backlog is shorter.                              |
| Vercel active CPU           | 4 CPU-h/month                    | The scan is mostly waiting on HTTP. A 5-minute daytime cron is ~180 invocations/day; watch the Usage page and narrow the hours if CPU climbs.                                                   |
| Vercel memory / invocations | 360 GB-h, 1M invocations         | Invocations stay far under 1M. Memory scales with how long each tick actually runs (45 s only while a backlog remains).                                                                         |
| Neon compute                | 100 CU-h/month (0.25 CU ≈ 400 h) | A tick every 5 minutes leaves little idle time, so the database stays warm through the daytime window (it suspends after 5 idle minutes). Narrow the cron hours if compute approaches 100 CU-h. |

Tuning: narrow the external cron's hours, raise `FAST_SCAN_STANDARD_STALE_MIN` (30–45), or lower
`FAST_SCAN_BUDGET_MS`. The GitHub workflow's `cron:` line only affects the fallback. To pause the
fallback, disable the workflow in the GitHub Actions tab (or remove the repo secret — the job then
exits with a warning). Scheduled workflows are paused by GitHub after 60 days without repo activity;
re-enable them in the Actions tab. Pause the external cron on its own dashboard.

Not chosen: running the scan on the Actions runner itself (would need `DATABASE_URL` as a GitHub
secret — more exposure) and Vercel Pro crons (paid).

### Timing honesty (Hobby crons)

Hobby crons fire **somewhere inside** the scheduled hour, not on the minute, so two "hourly" runs can
be up to ~2h apart. The reminders are built around that:

- Interview: the "24h" reminder is sent on the first run 3–27h before, the "2h" one on the first run
  0–3h before — so expect it **1–3h** before, never after the interview.
- Study: sent on the first run between your hour and +3h on a scheduled weekday (Israel time).
- Digest: generated on the first run at/after your digest hour, so it arrives up to ~1h late.

If an hourly run is missed entirely (platform hiccup), the next one catches up within those windows.
For minute-precise reminders you would need an external scheduler calling `/api/cron/hourly` more
often — not set up (new-job alerts use the fast scan above).

### Study / interview / digest settings

`/settings/notifications` has per-feature on/off: study reminders (hour, weekdays, idle-days
threshold), interview reminders, and the daily digest (hour). Channels per kind are in the same
table as the other kinds. Interview dates are entered on the tracker card (`/dashboard`) in Israel time.

## Environment

| Variable                       | Purpose                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `VAPID_PUBLIC_KEY`             | Web push public key (sent to the browser).                                                                                      |
| `VAPID_PRIVATE_KEY`            | Web push private key — server only, mark **sensitive**.                                                                         |
| `VAPID_SUBJECT`                | `mailto:` contact for push services (default `mailto:notifications@job-hunt.local`).                                            |
| `TELEGRAM_BOT_TOKEN`           | Enables the Telegram channel. Without it the UI says "not configured".                                                          |
| `TELEGRAM_BOT_USERNAME`        | Bot username without `@`, used for the one-tap `t.me/<bot>?start=CODE` link.                                                    |
| `TELEGRAM_WEBHOOK_SECRET`      | Shared secret Telegram sends in `X-Telegram-Bot-Api-Secret-Token`.                                                              |
| `APP_URL`                      | Public base URL for links in push/Telegram (falls back to the Vercel production URL).                                           |
| `SCAN_TRIGGER_SECRET`          | Bearer secret for `/api/cron/scan`; the same value is the GitHub Actions repo secret `SCAN_TRIGGER_SECRET`. Mark **sensitive**. |
| `FAST_SCAN_STANDARD_STALE_MIN` | Optional. Standard-tier stale window in minutes, clamped to 30–45. Default 40. Hot tier stays at 5 minutes.                     |

Generate VAPID keys once with `npx web-push generate-vapid-keys` and store them in Vercel
(Production + Preview). Never commit them.

## Setting up Telegram

1. In Telegram, open **@BotFather** → `/newbot` → pick a name and a username ending in `bot`.
2. Copy the token BotFather gives you.
3. In Vercel → Project → Settings → Environment Variables add `TELEGRAM_BOT_TOKEN` (sensitive),
   `TELEGRAM_BOT_USERNAME`, and a random `TELEGRAM_WEBHOOK_SECRET` (e.g. `openssl rand -hex 24`,
   letters/digits/`_`/`-` only). Redeploy.
4. Register the webhook (once):

   ```
   https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://job-hunt-nine-orcin.vercel.app/api/telegram/webhook&secret_token=<SECRET>
   ```

5. In the app: **Notification settings → Connect Telegram**, tap the link (or send `/start CODE`
   to the bot). Codes are 8 characters, stored hashed, and expire after 15 minutes. `/stop` in the
   chat disconnects.

The webhook returns 404 when Telegram isn't configured, 401 on a bad secret, and otherwise always
200 so Telegram doesn't retry. Only private chats are accepted.
