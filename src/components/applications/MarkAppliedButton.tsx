"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { markJobApplied } from "@/app/actions";
import { Button } from "@/components/ui/button";

export function MarkAppliedButton({
  jobId,
  applicationId,
  applied,
  label,
  doneLabel,
  compact,
}: {
  jobId: string;
  /** Set when this job is already on the tracker past "saved". */
  applicationId?: string | null;
  applied: boolean;
  label: string;
  doneLabel: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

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
    <Button
      type="button"
      variant="outline"
      size={compact ? "sm" : "lg"}
      className={compact ? undefined : "w-full"}
      disabled={pending}
      data-testid="mark-applied"
      onClick={() =>
        start(async () => {
          await markJobApplied(jobId);
          router.refresh();
        })
      }
    >
      <Check data-icon={compact ? undefined : "inline-start"} aria-hidden />
      {label}
    </Button>
  );
}
