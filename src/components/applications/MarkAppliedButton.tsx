"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { markJobApplied } from "@/app/actions";
import { Button } from "@/components/ui/button";

export function MarkAppliedButton({
  jobId,
  applicationId,
  applied,
  label,
  doneLabel,
  cvText,
  cvCta,
  compact,
}: {
  jobId: string;
  /** Set when this job is already on the tracker past "saved". */
  applicationId?: string | null;
  applied: boolean;
  label: string;
  doneLabel: string;
  cvText: string;
  cvCta: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [blocked, setBlocked] = useState(false);

  if (applied && applicationId) {
    return (
      <Button asChild variant="secondary" size={compact ? "sm" : "lg"} className={compact ? undefined : "w-full"}>
        <Link href={`/dashboard#app-${applicationId}`} aria-pressed="true" data-testid="mark-applied">
          <Check data-icon={compact ? undefined : "inline-start"} aria-hidden />
          {doneLabel}
        </Link>
      </Button>
    );
  }

  return (
    <div className={compact ? undefined : "flex flex-col gap-2"}>
      <Button
        type="button"
        variant="outline"
        size={compact ? "sm" : "lg"}
        className={compact ? undefined : "w-full"}
        disabled={pending}
        data-testid="mark-applied"
        onClick={() =>
          start(async () => {
            const res = await markJobApplied(jobId);
            if (res?.blocked === "cv") setBlocked(true);
            else {
              setBlocked(false);
              router.refresh();
            }
          })
        }
      >
        <Check data-icon={compact ? undefined : "inline-start"} aria-hidden />
        {label}
      </Button>
      {blocked && (
        <p role="alert" data-testid="mark-applied-cv-gate" className="text-sm">
          {cvText}{" "}
          <a href="/cv/standard?from=applied" className="text-primary font-semibold underline">
            {cvCta}
          </a>
        </p>
      )}
    </div>
  );
}
