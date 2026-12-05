import { Check, X } from "lucide-react";
import { deriveOutcome, jobLabel, jobTone } from "../lib/printers";
import { useI18n } from "../../i18n/react";

type TimelineProps = {
  status: string;
  error?: string | null;
  claimedAt?: string | null;
  deliveredAt?: string | null;
  ackedAt?: string | null;
};

/**
 * Queued → Claimed → Printing → Outcome pipeline for a print job.
 *
 * Steps are marked reached from EVIDENCE (delivery timestamps, the status,
 * and unknown-outcome markers), not from the terminal state alone:
 * a job that failed pre-dispatch never shows "Claimed [done] Printing [done]" like a
 * job that really printed. In particular an ambiguous failure (e.g.
 * UNKNOWN_PARTIAL_DELIVERY from a delivery attempt alone) marks later steps
 * reached only when delivery evidence exists — otherwise the stages stay
 * unreached and the outcome reads uncertain (C039).
 */
export function JobTimeline({ status, error = null, claimedAt = null, deliveredAt = null, ackedAt = null }: TimelineProps) {
  const { t, locale } = useI18n();
  const s = String(status).toLowerCase();
  const outcome = deriveOutcome(s, error);
  const done = s === "success";
  const failed = s === "failed" || s === "expired";
  const canceled = s === "canceled";
  // Physical output is unverified during active work as well. Only an explicit
  // unknown status or terminal unknown outcome needs attention; active stages
  // remain progress, and canceled stays neutral.
  const unknown = s === "unknown" || ((done || failed) && outcome === "unknown");
  const terminal = done || failed || unknown || canceled;
  const delivered = Boolean(deliveredAt ?? ackedAt);

  const reachedQueued = true;
  const reachedClaimed = Boolean(claimedAt) || ["claimed", "printing", "success"].includes(s) || (unknown && delivered);
  const reachedPrinting = ["printing", "success"].includes(s) || (unknown && delivered);

  // `id` is the stable identity the logic compares against; `label` is what
  // the operator reads, so it follows the active language.
  const steps = [
    { id: "queued", label: t("desktop.timeline.queued"), reached: reachedQueued },
    { id: "claimed", label: t("desktop.timeline.claimed"), reached: reachedClaimed },
    { id: "printing", label: t("desktop.timeline.printing"), reached: reachedPrinting },
  ].map((step, i) => {
    const current =
      (step.id === "queued" && s === "queued") ||
      (step.id === "claimed" && s === "claimed") ||
      (step.id === "printing" && s === "printing");
    return {
      ...step,
      current,
      state: current && !terminal ? "current" : step.reached ? "done" : "todo",
      n: i + 1,
    } as const;
  });

  const terminalLabel = terminal ? jobLabel(s, outcome, locale) : t("desktop.timeline.outcome");
  const terminalTone = done ? jobTone(s, outcome) : unknown ? "warn" : failed ? "bad" : canceled ? "neutral" : "todo";

  const fullSteps = [
    ...steps.map((step) => ({
      label: step.label,
      state: step.state as string,
    })),
    { label: terminalLabel, state: terminalTone === "todo" ? "todo" : done || canceled ? "done" : "attention" },
  ];
  const srSummary = fullSteps
    .map((step, i) =>
      t("desktop.timeline.step", {
        index: i + 1,
        total: fullSteps.length,
        label: step.label,
        state:
          step.state === "done"
            ? t("desktop.timeline.state.completed")
            : step.state === "current"
              ? t("desktop.timeline.state.inProgress")
              : step.state === "todo"
                ? t("desktop.timeline.state.notReached")
                : t("desktop.timeline.state.needsAttention"),
      }),
    )
    .join(". ");

  return (
    <div
      className="rounded-md border border-edge bg-surface-2 px-4 py-4"
      role="group"
      aria-label={t("desktop.timeline.aria", { summary: srSummary })}
    >
      <ol className="flex items-start" aria-hidden="true">
        {steps.map((step, i) => (
          <li key={step.label} className="flex flex-1 items-start">
            {i > 0 && (
              <span
                aria-hidden
                className={`mt-[13px] h-0.5 flex-1 ${steps[i - 1].reached && step.reached ? "bg-ok-solid/50" : "bg-edge-strong"}`}
              />
            )}
            <span className="flex flex-col items-center gap-2 px-1" aria-hidden>
              <span
                className={`flex h-[26px] w-[26px] items-center justify-center rounded-sm border text-xs font-bold tabular-nums transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  step.state === "current"
                    ? "border-brand bg-brand text-brand-contrast shadow-[var(--focus-ring-shadow)]"
                    : step.state === "done"
                    ? "border-ok-edge bg-ok-solid text-on-solid"
                    : "border-edge-strong bg-surface text-ink-4"
                }`}
              >
                {step.state === "done" ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden /> : step.n}
              </span>
              <span
                className={`min-w-max text-center text-xs font-semibold ${
                  step.state === "current"
                    ? "text-ink"
                    : step.state === "done"
                    ? "text-ok"
                    : "text-ink-3"
                }`}
              >
                {step.label}
              </span>
            </span>
          </li>
        ))}
        <li className="flex flex-1 items-start">
          <span
            aria-hidden
            className={`mt-[13px] h-0.5 flex-1 ${terminal && !canceled ? "bg-ok-solid/50" : "bg-edge-strong"}`}
          />
          <span className="flex flex-col items-center gap-2 px-1" aria-hidden>
            <span
              className={`flex h-[26px] w-[26px] items-center justify-center rounded-sm border text-xs font-bold tabular-nums transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                terminalTone === "ok"
                  ? "border-ok-edge bg-ok-solid text-on-solid"
                  : terminalTone === "info"
                  ? "border-info-edge bg-info-solid text-on-solid"
                  : terminalTone === "warn"
                  ? "border-warn-edge bg-warn-solid text-on-solid"
                  : terminalTone === "bad"
                  ? "border-bad-edge bg-bad-solid text-on-solid"
                  : terminalTone === "neutral"
                  ? "border-edge-strong bg-surface-3 text-ink-2"
                  : "border-edge-strong bg-surface text-ink-4"
              }`}
            >
              {done ? (unknown ? "i" : <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />) : unknown ? "?" : failed || canceled ? <X className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden /> : ""}
            </span>
            <span
              className={`min-w-max text-center text-xs font-semibold ${
                terminalTone === "ok" ? "text-ok" : terminalTone === "info" ? "text-info" : terminalTone === "bad" ? "text-bad" : terminalTone === "warn" ? "text-warn" : terminalTone === "neutral" ? "text-ink-2" : "text-ink-3"
              }`}
            >
              {terminalLabel}
            </span>
          </span>
        </li>
      </ol>
    </div>
  );
}
