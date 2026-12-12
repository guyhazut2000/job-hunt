"use client";

import { startTransition, useActionState } from "react";
import { addManualApplication, type ManualAppState } from "@/app/actions";
import { Button } from "@/components/ui/button";

export function ManualApplicationForm({
  titleLabel,
  companyLabel,
  urlLabel,
  urlHint,
  statusLabel,
  savedLabel,
  appliedLabel,
  addLabel,
  invalid,
  cvText,
  cvCta,
  added,
}: {
  titleLabel: string;
  companyLabel: string;
  urlLabel: string;
  urlHint: string;
  statusLabel: string;
  savedLabel: string;
  appliedLabel: string;
  addLabel: string;
  invalid: string;
  cvText: string;
  cvCta: string;
  added: string;
}) {
  const [state, action, pending] = useActionState<ManualAppState, FormData>(addManualApplication, undefined);
  return (
    <form
      className="grid gap-3 border-t p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto_auto] lg:items-end"
      data-testid="manual-application-form"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <div>
        <label className="label" htmlFor="manual-title">
          {titleLabel}
        </label>
        <input id="manual-title" name="title" required maxLength={150} className="input" />
      </div>
      <div>
        <label className="label" htmlFor="manual-company">
          {companyLabel}
        </label>
        <input id="manual-company" name="company" required maxLength={100} className="input" />
      </div>
      <div>
        <label className="label" htmlFor="manual-url">
          {urlLabel}
        </label>
        <input id="manual-url" name="url" type="url" className="input" dir="ltr" />
      </div>
      <div>
        <label className="label" htmlFor="manual-status">
          {statusLabel}
        </label>
        <select id="manual-status" name="status" className="select-native" defaultValue="APPLIED">
          <option value="APPLIED">{appliedLabel}</option>
          <option value="SAVED">{savedLabel}</option>
        </select>
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "…" : addLabel}
      </Button>
      <p className="text-muted-foreground text-xs sm:col-span-2 lg:col-span-5">{urlHint}</p>
      <p aria-live="polite" className="text-sm sm:col-span-2 lg:col-span-5">
        {state?.ok && <span className="text-fit font-semibold">{added}</span>}
        {state?.error === "invalid" && <span className="text-destructive">{invalid}</span>}
        {state?.error === "cv" && (
          <span role="alert" className="flex flex-wrap items-center gap-2" data-testid="manual-cv-gate">
            <span>{cvText}</span>
            <a href="/cv/standard?from=applied" className="text-primary font-semibold underline">
              {cvCta}
            </a>
          </span>
        )}
      </p>
    </form>
  );
}
