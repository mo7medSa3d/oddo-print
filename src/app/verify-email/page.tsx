"use client";

import { useEffect, useState, Suspense } from "react";
import { useI18n } from "../../i18n/react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, ShieldAlert } from "lucide-react";
import { AuthShell } from "../../components/AuthShell";
import { Button, Callout, Field, Input, Skeleton } from "../../components/ui";
import { codeMessageKey } from "../../lib/api-error-keys";
import { fetchWithTimeout } from "../../lib/fetch-timeout";

const verificationRequests = new Map<string, Promise<{ ok: boolean; code?: string; next?: string; invitationJoined?: boolean }>>();
function verifyOnce(token: string, inviteToken: string) {
  const key = `${token}:${inviteToken}`;
  const existing = verificationRequests.get(key);
  if (existing) return existing;
  const request = fetchWithTimeout("/api/auth/verify-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, inviteToken }) }, 15_000)
    .then(async response => { const body = await response.json().catch(() => ({})); return { ok: response.ok, code: typeof body?.code === "string" ? body.code : undefined, next: typeof body?.next === "string" ? body.next : undefined, invitationJoined: body?.invitationJoined === true }; })
    .then(
      (result) => {
        if (!result.ok) verificationRequests.delete(key);
        return result;
      },
      (error) => {
        verificationRequests.delete(key);
        throw error;
      },
    );
  verificationRequests.set(key, request);
  if (verificationRequests.size > 64) verificationRequests.delete(verificationRequests.keys().next().value!);
  return request;
}

type OutcomeState = { kind: "code"; code?: string };

function VerifyEmailContent() {
  const params = useSearchParams();
  return <VerificationDetails key={params.toString()} params={params} />;
}

function VerificationDetails({ params }: { params: ReturnType<typeof useSearchParams> }) {
  const token = params.get("token");
  const initialEmail = params.get("email") ?? "";
  const planId = params.get("plan") ?? "";
  const term = params.get("term") ?? "";
  const inviteToken = params.get("invite") ?? "";
  const { t } = useI18n();
  const router = useRouter();
  const [state, setState] = useState<"loading" | "ok" | "error" | "pending">(
    token ? "loading" : initialEmail ? "pending" : "error",
  );
  const [verifyError, setVerifyError] = useState<OutcomeState | null>(null);
  const [resendEmail, setResendEmail] = useState(initialEmail);
  const [resending, setResending] = useState(false);
  const [resendOutcome, setResendOutcome] = useState<
    { kind: "sent" } | { kind: "error"; outcome: OutcomeState } | null
  >(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let redirectTimer: ReturnType<typeof setTimeout> | undefined;

    (async () => {
      try {
        const result = await verifyOnce(token, inviteToken);
        if (cancelled) return;
        if (!result.ok) {
          setVerifyError({ kind: "code", code: result.code });
          setState("error");
          return;
        }
        const destination = new URL(result.next ?? "/login", window.location.origin);
        if (destination.origin !== window.location.origin || !["/reset-password", "/login"].includes(destination.pathname)) {
          setVerifyError({ kind: "code" });
          setState("error");
          return;
        }
        if (destination.pathname === "/reset-password") {
          if (planId) destination.searchParams.set("plan", planId);
          if (term === "monthly" || term === "yearly") destination.searchParams.set("term", term);
          if (result.invitationJoined) destination.searchParams.set("joined", "1");
          else if (inviteToken) destination.searchParams.set("invite", inviteToken);
        }
        setVerifyError(null);
        setState("ok");
        redirectTimer = setTimeout(() => {
          if (cancelled) return;
          router.replace(destination.pathname + destination.search);
        }, 500);
      } catch {
        if (cancelled) return;
        setVerifyError({ kind: "code" });
        setState("error");
      }
    })();

    return () => {
      cancelled = true;
      if (redirectTimer !== undefined) clearTimeout(redirectTimer);
    };
  }, [token, planId, term, inviteToken, router]);

  async function handleResend(event: React.FormEvent) {
    event.preventDefault();
    if (!resendEmail || resending) return;
    setResending(true);
    setResendOutcome(null);
    try {
      const response = await fetchWithTimeout("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: resendEmail, planId, inviteToken }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setResendOutcome({
          kind: "error",
          outcome: { kind: "code", code: typeof data.code === "string" ? data.code : undefined },
        });
        return;
      }
      setResendOutcome({ kind: "sent" });
    } catch {
      setResendOutcome({
        kind: "error",
        outcome: { kind: "code" },
      });
    } finally {
      setResending(false);
    }
  }

  const msg =
    state === "loading"
      ? t("auth.verify.verifying")
      : state === "pending"
        ? t("auth.verify.checkInbox", { email: initialEmail })
        : state === "ok"
          ? t("auth.verify.verifiedBody")
          : !token
            ? t("auth.verify.missingLink")
            : t(codeMessageKey(verifyError?.code) ?? "auth.verify.failed");

  const resendMsg = !resendOutcome
    ? ""
    : resendOutcome.kind === "sent"
      ? t("auth.verify.resendSent")
      : t(codeMessageKey(resendOutcome.outcome.code) ?? "auth.verify.resendFailed");

  const title =
    state === "loading" || state === "pending"
      ? t("auth.verify.checkEmail")
      : state === "ok"
        ? t("auth.verify.verified")
        : t("auth.verify.failed");

  return (
    <AuthShell
      subtitle={t("auth.verify.eyebrowPending")}
      title={title}
      description={msg}
      footer={
        state !== "ok" ? (
          <Link href="/login" className="inline-flex min-h-11 items-center rounded-sm font-medium text-brand hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-app">
            {t("auth.verify.backToSignIn")}
          </Link>
        ) : undefined
      }
    >
      {state === "ok" ? (
        <Callout tone="ok" icon={<CheckCircle2 className="h-4 w-4" aria-hidden />} title={t("auth.verify.allSetTitle")}>
          {t("auth.verify.continuing")}
        </Callout>
      ) : (
        <div className="space-y-5">
          {state === "error" && !verifyError?.code?.startsWith("INVITATION_") && (
            <Callout
              tone="warn"
              icon={<ShieldAlert className="h-4 w-4" aria-hidden />}
              title={t("auth.verify.linkUnusable")}
            >
              {t("auth.verify.linkUnusableBody")}
            </Callout>
          )}

          <form onSubmit={handleResend} aria-busy={resending} className="space-y-4">
            <Field label={t("auth.verify.emailAddress")} htmlFor="resend-email">
              <Input
                id="resend-email"
                type="email"
                value={resendEmail}
                onChange={(e) => setResendEmail(e.target.value)}
                placeholder={t("auth.emailPlaceholder")}
                autoComplete="email"
                disabled={resending}
                aria-invalid={resendOutcome?.kind === "error" || undefined}
                aria-describedby={resendMsg ? "resend-feedback" : undefined}
                required
              />
            </Field>

            {resendMsg && (
              <p
                id="resend-feedback"
                role={resendOutcome?.kind === "error" ? "alert" : "status"}
                className="rounded-xl border border-edge-subtle bg-surface-2 px-3.5 py-2.5 text-sm leading-relaxed text-ink-2"
              >
                {resendMsg}
              </p>
            )}

            <Button
              type="submit"
              variant="secondary"
              className="w-full"
              size="lg"
              loading={resending}
              disabled={resending || !resendEmail}
            >
              {resending ? t("auth.verify.resending") : t("auth.verify.resend")}
            </Button>
          </form>
        </div>
      )}
    </AuthShell>
  );
}

export default function VerifyEmail() {
  const { t } = useI18n();
  return (
    <Suspense
      fallback={
        <AuthShell subtitle={t("auth.verify.eyebrowPending")}>
          <div className="space-y-4" role="status" aria-label={t("common.loading")}>
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="mt-6 h-20 w-full" />
            <span className="sr-only">{t("common.loading")}</span>
          </div>
        </AuthShell>
      }
    >
      <VerifyEmailContent />
    </Suspense>
  );
}
