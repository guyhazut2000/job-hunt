"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { defaultCvMode, parseCvMode, resolveCvChoice, type CvMode } from "@/lib/applications/cv-choice";
import { cn } from "@/lib/utils";

export type CvChoiceStrings = {
  cvChoiceLabel: string;
  cvChoiceExisting: string;
  cvChoiceTailored: string;
  cvChoiceFile: string;
  cvChoiceNoFile: string;
  cvChoiceUpload: string;
  cvChoiceTailoredHave: string;
  cvChoiceTailoredOpen: string;
  cvChoiceTailoredNone: string;
  cvChoiceTailoredCreate: string;
  cvChoicePageNote: string;
};

const storageKey = (jobId: string) => `cv-mode:${jobId}`;

/**
 * Job page and apply flow: existing uploaded CV, or an optional job-tailored CV.
 * Switching never disables "הגשתי".
 */
export function CvModeChoice({
  jobId,
  hasUploadedCv,
  uploadedName,
  tailoredId,
  pageCount,
  strings: s,
}: {
  jobId: string;
  hasUploadedCv: boolean;
  uploadedName: string | null;
  tailoredId: string | null;
  pageCount: number | null;
  strings: CvChoiceStrings;
}) {
  const [mode, setMode] = useState<CvMode>(defaultCvMode());

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey(jobId));
      if (saved) setMode(parseCvMode(saved));
    } catch {
      // Private mode: keep the default (existing CV).
    }
  }, [jobId]);

  const choose = (next: CvMode) => {
    setMode(next);
    try {
      sessionStorage.setItem(storageKey(jobId), next);
    } catch {
      // The choice still applies for this view.
    }
  };

  const choice = resolveCvChoice({
    mode,
    hasUploadedCv,
    hasTailoredCv: !!tailoredId,
    pageCount,
  });

  return (
    <div className="flex flex-col gap-2" data-testid="cv-mode">
      <div
        role="radiogroup"
        aria-label={s.cvChoiceLabel}
        className="bg-secondary grid grid-cols-1 gap-1 rounded-lg p-1 sm:grid-cols-2"
      >
        {(
          [
            ["existing", s.cvChoiceExisting],
            ["tailored", s.cvChoiceTailored],
          ] as const
        ).map(([id, label]) => {
          const on = choice.mode === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={on}
              data-testid={`cv-mode-${id}`}
              onClick={() => choose(id)}
              className={cn(
                "min-h-11 rounded-md px-2 py-2 text-center text-sm leading-snug font-semibold",
                on ? "bg-background shadow-sm" : "text-foreground/70 hover:text-foreground",
              )}
            >
              {label}
            </button>
          );
        })}
      </div>

      {choice.mode === "existing" ? (
        hasUploadedCv && uploadedName ? (
          <p className="text-muted-foreground text-xs" data-testid="cv-mode-existing-file">
            {s.cvChoiceFile.split("{name}")[0]}
            <bdi className="text-foreground font-semibold">{uploadedName}</bdi>
            {s.cvChoiceFile.split("{name}")[1] ?? ""}
          </p>
        ) : (
          <p className="text-muted-foreground text-xs" data-testid="cv-mode-existing-missing">
            {s.cvChoiceNoFile}{" "}
            <Link href="/profile?tab=documents" className="text-primary font-semibold underline">
              {s.cvChoiceUpload}
            </Link>
          </p>
        )
      ) : (
        <p className="text-muted-foreground text-xs" data-testid="cv-mode-tailored-note">
          {tailoredId ? s.cvChoiceTailoredHave : s.cvChoiceTailoredNone}{" "}
          <Link
            href={tailoredId ? `/cv/tailor/${tailoredId}` : `/cv/tailor?job=${jobId}`}
            className="text-primary font-semibold underline"
            data-testid="cv-mode-tailor-link"
          >
            {tailoredId ? s.cvChoiceTailoredOpen : s.cvChoiceTailoredCreate}
          </Link>
        </p>
      )}

      {choice.pageAdvisory && (
        <p role="status" data-testid="cv-mode-page-note" className="text-muted-foreground text-xs">
          {s.cvChoicePageNote}
        </p>
      )}
    </div>
  );
}
