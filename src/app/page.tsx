import { sessionCookieName } from "../lib/session-config";
import type { ReactNode } from "react";
import Link from "next/link";
import { cookies } from "next/headers";
import { db } from "../db";
import { plans, tenantSubscriptions, tenants } from "../db/schema";
import { eq } from "drizzle-orm";
import { requireActiveTenantInTransaction, TenantSuspendedError, TenantDeletedError } from "../lib/tenant-guard";
import { requireManagerActorInTransaction, ManagerMutationAuthorityChangedError } from "../lib/manager-mutation-authorization";
import { ThemeToggle } from "../components/ThemeToggle";
import { MobileNavigation } from "../components/marketing/MobileNavigation";
import { LandingMotion } from "../components/marketing/LandingMotion";
import { TaglineReveal } from "../components/marketing/TaglineReveal";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import {
  ArrowRight,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  PlugZap,
  Settings,
  ShieldCheck,
  Users,
  Zap,
} from "lucide-react";
import { BrandMark } from "../components/brand";
import {
  getManagerCookieName,
  verifyWorkspaceTokenFromCookieValues,
} from "../lib/manager-auth";
import { hasManagerPermission } from "../lib/authorization";
import { customerSubscriptionState } from "../lib/manual-subscriptions";
import { databaseNowMs } from "../lib/database-clock";
import { roleLabel } from "../lib/roles";
import { Button, StatusBadge, type Tone } from "../components/ui";
import { getServerLocale, makeT } from "../i18n/server";
import { formatManualCalendarDate } from "../lib/manual-calendar-date";
import type { Locale } from "../i18n/config";
import type { Translator } from "../i18n/translate";

export const dynamic = "force-dynamic";

export default async function Home() {
  const locale = await getServerLocale();
  const t = makeT(locale);
  const cookieStore = await cookies();
  const claims = await verifyWorkspaceTokenFromCookieValues(
    cookieStore.get(sessionCookieName("customer"))?.value ?? null,
    cookieStore.get(getManagerCookieName())?.value ?? null,
  );

  if (claims) {
    const view = await (async () => {
      try {
        const { tenant, subscription, canBilling, plan } = await db.transaction(async tx => {
          await requireActiveTenantInTransaction(tx, claims.tenantId);
          await requireManagerActorInTransaction(tx, claims, "tenant.read");
          const [tenant, subscription] = await Promise.all([
            tx.query.tenants.findFirst({
              where: eq(tenants.id, claims.tenantId),
              columns: { name: true, lifecycle: true },
            }),
            tx.query.tenantSubscriptions.findFirst({
              where: eq(tenantSubscriptions.tenantId, claims.tenantId),
              columns: { planId: true, status: true, currentPeriodStart: true, currentPeriodEnd: true, entitlementBlocked: true },
            }),
          ]);
          const canBilling = hasManagerPermission(claims, "billing.read");
          const plan = canBilling && subscription
            ? await tx.query.plans.findFirst({
                where: eq(plans.id, subscription.planId),
                columns: { name: true },
              })
            : null;
          return { tenant, subscription, canBilling, plan };
        });
        const subscriptionStatus = customerSubscriptionState(subscription, tenant?.lifecycle, await databaseNowMs());
        return { tenant, subscription, canBilling, plan, subscriptionStatus };
      } catch (error) {
        if (error instanceof TenantSuspendedError || error instanceof TenantDeletedError ||
            error instanceof ManagerMutationAuthorityChangedError) {
          return null;
        }
        throw error;
      }
    })();
    if (view) {
      const { tenant, subscription, canBilling, plan, subscriptionStatus } = view;
      return (
        <AuthenticatedHome
          t={t}
          locale={locale}
          tenantName={tenant?.name ?? t("home.authWorkspace")}
          role={claims.role}
          planName={plan?.name ?? null}
          subscriptionStatus={subscriptionStatus}
          periodEnd={canBilling ? subscription?.currentPeriodEnd ?? null : null}
          canBilling={canBilling}
          canTeam={hasManagerPermission(claims, "users.read")}
        />
      );
    }
  }

  return <PublicHome t={t} locale={locale} />;
}

/* ============================================================
   Public landing — Apple iOS 27 minimal Licensing-Only Gateway
   ============================================================ */

function PublicHome({ t, locale }: { t: Translator; locale: Locale }) {
  const isAr = locale === "ar";
  const pillars = [
    {
      icon: <ShieldCheck className="h-5 w-5 text-brand" aria-hidden="true" />,
      title: isAr ? "طباعة مستمرة بلا انقطاع" : "Offline resilient printing",
      lead: isAr
        ? "عملك يستمر مباشرة بين أودو وطابعاتك المحلية حتى عند انقطاع الاتصال بالسحابة."
        : "Your registers keep printing directly between Odoo and local printers even during cloud outages.",
    },
    {
      icon: <Zap className="h-5 w-5 text-brand" aria-hidden="true" />,
      title: isAr ? "سرعة محلية فورية" : "Direct native speed",
      lead: isAr
        ? "تصل أوامر الطباعة من أودو إلى طابعتك المحلية مباشرة دون أي وسيط سحابي."
        : "Print jobs travel directly from Odoo to your local printer with no cloud relay in the middle.",
    },
    {
      icon: <PlugZap className="h-5 w-5 text-brand" aria-hidden="true" />,
      title: isAr ? "إعداد وتشارك مرن للطابعات" : "Simple printer sharing",
      lead: isAr
        ? "ثبّت الوكيل، اربطه بكود واحد، وحدد الطابعات المشتركة مع أودو خلال دقائق."
        : "Install the local agent, pair with one code, and choose which printers share with Odoo in minutes.",
    },
  ];

  const steps = isAr
    ? [
        { title: "ثبّت الوكيل المحلي", body: "شغّل وكيل Yaseir على جهاز ويندوز المتصل بطابعاتك الحرارية أو المكتبية." },
        { title: "اربطه بأودو بكود واحد", body: "أنشئ كود اقتران داخل أودو وأدخله في تطبيق سطح المكتب لتفعيل الاتصال المباشر." },
        { title: "شارك الطابعات واطبع فوراً", body: "اختر الطابعات المتاحة لأودو واربط نقاط البيع والتقارير للطباعة الصامتة." },
      ]
    : [
        { title: "Install the local agent", body: "Run the Yaseir agent on the Windows workstation connected to your thermal or office printers." },
        { title: "Pair with Odoo in one code", body: "Create a pairing code in Odoo and paste it into the desktop manager to link directly." },
        { title: "Share printers and print silently", body: "Pick which local printers are shared with Odoo and bind POS terminals or reports." },
      ];

  const faqs = isAr
    ? [
        {
          q: "هل تمر فواتيري وإيصالاتي عبر خوادم خارجية؟",
          a: "لا. أوامر الطباعة تبقى داخل قاعدة بيانات أودو وتُسلّم مباشرة إلى الوكيل المحلي على جهازك.",
        },
        {
          q: "ماذا يحدث إذا انقطع الاتصال أثناء الطباعة؟",
          a: "يتتبع النظام حالة كل أمر طباعة بدقة؛ الأوامر التي لم تبدأ تُستأنف تلقائياً، والأوامر الغامضة تُعرض للمراجعة دون تكرار الإيصال.",
        },
        {
          q: "ما إصدارات أودو والطابعات المدعومة؟",
          a: "يدعم أودو 19 و20 مع طابعات Windows Spooler وRAW TCP 9100 وIPP وUSB وطابعات الإيصالات والباركود.",
        },
      ]
    : [
        {
          q: "Do receipts or invoices pass through external cloud servers?",
          a: "No. Print jobs stay inside your Odoo database and are delivered directly to your local agent.",
        },
        {
          q: "What happens if the machine or network drops mid print?",
          a: "Unstarted claims recover automatically, while interrupted physical prints are flagged for operator review so receipts never double print.",
        },
        {
          q: "Which Odoo versions and printers are supported?",
          a: "Odoo 19 and Odoo 20 are supported across Windows Spooler, RAW TCP 9100, IPP, USB, thermal receipt, and label printers.",
        },
      ];

  return (
    <div data-yw-marketing className="yw-marketing yw-public-site min-h-screen overflow-x-clip bg-app">
      <a href="#main-content" className="skip-link">
        {isAr ? "انتقل إلى المحتوى الرئيسي" : "Skip to main content"}
      </a>
      <LandingMotion />
      <PublicHeader t={t} />

      <main id="main-content">
        {/* Hero */}
        <section className="yw-hero relative isolate overflow-hidden pt-24 pb-16 sm:pt-32 sm:pb-20">
          <div className="yw-hero-inner mx-auto flex w-full max-w-[680px] flex-col items-center px-5 text-center sm:px-8">
            <h1
              data-yw-intro
              className="yw-hero-title text-[clamp(2.5rem,6vw,4rem)] font-semibold leading-[1.06] tracking-tight rtl:tracking-normal text-ink [text-wrap:balance]"
            >
              {isAr ? "طباعة أودو المباشرة. ببساطة." : "Direct Odoo printing, done right."}
            </h1>

            <p
              data-yw-intro
              className="mt-6 max-w-[600px] text-base leading-[1.7] text-ink-2 [text-wrap:pretty] sm:text-lg"
            >
              {isAr
                ? "اطبع إيصالات نقاط البيع والفواتير مباشرة من أودو إلى طابعاتك المحلية بسرعة فورية وبدون وسيط سحابي."
                : "Print POS receipts and invoices directly from Odoo to your local printers with no cloud relay."}
            </p>

            <div
              data-yw-intro
              className="mt-9 flex w-full items-center justify-center sm:w-auto"
            >
              <Button
                variant="primary"
                size="lg"
                href="/signup"
                icon={<ArrowRight className="h-4 w-4 rtl:-scale-x-100" />}
              >
                {t("home.ctaPrimary")}
              </Button>
            </div>
          </div>
        </section>

        {/* One film, one message */}
        <section className="py-16 sm:py-24">
          <div className="mx-auto grid w-full max-w-[1280px] items-center gap-10 px-5 sm:px-8 lg:grid-cols-2 lg:px-10">
            <figure data-yw-reveal className="overflow-hidden rounded-2xl border border-edge-subtle bg-surface/40 p-2">
              <video
                src="/videos/yaseir-pos-scrub-1080p.mp4"
                poster="/videos/yaseir-pos-poster.webp"
                aria-label={isAr ? "إيصال نقطة البيع" : "POS receipt"}
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                className="aspect-video w-full rounded-lg bg-surface-2 object-cover"
              />
            </figure>
            <div className="max-w-md">
              <h2 className="text-[clamp(1.75rem,3.6vw,2.5rem)] font-semibold leading-tight tracking-tight rtl:tracking-normal text-ink [text-wrap:balance]">
                {isAr ? "كل طلب، إيصال بين يديك." : "Every order, receipt in hand."}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-ink-2 [text-wrap:pretty]">
                {isAr
                  ? "يخرج إيصال المبيعات في لحظة تأكيد الطلب. جاهز للتسليم بدون خطوات إضافية."
                  : "The receipt prints the moment an order is confirmed. Ready to hand over with nothing else to do."}
              </p>
            </div>
          </div>
        </section>

        <section className="py-16 sm:py-24">
          <div className="mx-auto grid w-full max-w-[1280px] items-center gap-10 px-5 sm:px-8 lg:grid-cols-2 lg:px-10">
            <div className="max-w-md lg:order-1">
              <h2 className="text-[clamp(1.75rem,3.6vw,2.5rem)] font-semibold leading-tight tracking-tight rtl:tracking-normal text-ink [text-wrap:balance]">
                {isAr ? "فواتيرك، كما أعددتها." : "Invoices, exactly as prepared."}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-ink-2 [text-wrap:pretty]">
                {isAr
                  ? "وثائق كاملة تخرج من طابعتك بصياغتها النهائية، جاهزة للتوقيع والتسليم."
                  : "Full documents print with every detail intact, ready to sign and hand over."}
              </p>
            </div>
            <figure data-yw-reveal className="overflow-hidden rounded-2xl border border-edge-subtle bg-surface/40 p-2 lg:order-2">
              <video
                src="/videos/yaseir-a4-scrub-1080p.mp4"
                poster="/videos/yaseir-a4-poster.webp"
                aria-label={isAr ? "فاتورة A4" : "A4 invoice"}
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                className="aspect-video w-full rounded-lg bg-surface-2 object-cover"
              />
            </figure>
          </div>
        </section>

        {/* Tagline Statement */}
        <section className="py-16 sm:py-24">
          <div className="mx-auto max-w-[680px] px-5 text-center sm:px-8">
            <TaglineReveal
              text={
                isAr
                  ? "أودو يملك طابور الطباعة بالكامل، ووكيلك المحلي ينفذ بدقة وأمان."
                  : "Odoo owns the print queue. Your local agent delivers every job safely."
              }
            />
          </div>
        </section>

        {/* 3-Pillar Summary & How It Works */}
        <section id="how-it-works" className="scroll-mt-20 py-14 sm:py-20">
          <div className="mx-auto w-full max-w-[1120px] space-y-16 px-5 sm:px-8 lg:px-10">
            <div className="grid gap-6 md:grid-cols-3">
              {pillars.map((pillar) => (
                <PillarCard
                  key={pillar.title}
                  icon={pillar.icon}
                  title={pillar.title}
                  lead={pillar.lead}
                />
              ))}
            </div>

            <div className="border-t border-edge-subtle pt-12">
              <h2 className="text-2xl font-semibold tracking-tight rtl:tracking-normal text-ink [text-wrap:balance] sm:text-3xl">
                {isAr ? "ابدأ الطباعة في ثلاث خطوات" : "Start printing in three steps"}
              </h2>
              <ol className="mt-8 grid gap-6 md:grid-cols-3">
                {steps.map((step, index) => (
                  <li key={step.title} className="space-y-2">
                    <span className="text-sm font-semibold tabular-nums text-brand">
                      {index + 1}
                    </span>
                    <h3 className="text-lg font-semibold text-ink [text-wrap:balance]">
                      {step.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-ink-2 [text-wrap:pretty]">
                      {step.body}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="py-12 sm:py-16">
          <div className="mx-auto w-full max-w-[800px] px-5 sm:px-8">
            <h2 className="text-2xl font-semibold tracking-tight rtl:tracking-normal text-ink [text-wrap:balance]">
              {isAr ? "الأسئلة الشائعة" : "Common questions"}
            </h2>
            <div className="mt-6 divide-y divide-edge-subtle border-y border-edge-subtle">
              {faqs.map((item) => (
                <details key={item.q} className="group py-4">
                  <summary className="cursor-pointer list-none rounded-sm text-base font-medium text-ink focus-visible:outline-[3px] focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-[3px]">
                    {item.q}
                  </summary>
                  <p className="mt-2.5 text-sm leading-relaxed text-ink-2 [text-wrap:pretty]">
                    {item.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Minimal Closing CTA */}
        <section className="py-12 pb-20 sm:py-16 sm:pb-24">
          <div className="mx-auto w-full max-w-[1120px] px-5 sm:px-8 lg:px-10">
            <div
              data-yw-reveal
              className="flex flex-col items-start justify-between gap-6 border-t border-edge-subtle pt-10 lg:flex-row lg:items-center"
            >
              <div className="max-w-[560px]">
                <h2 className="text-2xl font-[500] leading-[1.18] text-ink">
                  {t("home.ctaTitle")}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  size="lg"
                  href="/signup"
                  icon={<ArrowRight className="h-4 w-4 rtl:-scale-x-100" />}
                >
                  {t("home.ctaPrimary")}
                </Button>
                <Button
                  variant="secondary"
                  size="lg"
                  href="/login"
                >
                  {t("auth.signIn.submit")}
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Minimal Footer */}
        <footer className="border-t border-edge-subtle py-10">
          <div className="mx-auto flex w-full max-w-[1120px] flex-col items-center justify-between gap-5 px-5 sm:flex-row sm:px-8 lg:px-10">
            <BrandMark title="Yaseir" subtitle="Print Manager" size="sm" showWordmark />
            <div className="flex flex-wrap items-center justify-center gap-6 text-xs text-ink-3">
              <Link
                href="/pricing"
                className="inline-flex min-h-11 items-center rounded-sm px-1 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-ink focus-visible:outline-[3px] focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-[3px]"
              >
                {t("home.navPricing")}
              </Link>
              <Link
                href="/login"
                className="inline-flex min-h-11 items-center rounded-sm px-1 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-ink focus-visible:outline-[3px] focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-[3px]"
              >
                {t("auth.signIn.submit")}
              </Link>
              <Link
                href="/signup"
                className="inline-flex min-h-11 items-center rounded-sm px-1 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-ink focus-visible:outline-[3px] focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-[3px]"
              >
                {t("home.ctaPrimary")}
              </Link>
              <span>© {new Date().getFullYear()} Yaseir</span>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}

function PublicHeader({ t }: { t: Translator }) {
  return (
    <header className="yw-public-header sticky top-0 z-40 border-b border-edge-subtle">
      <div className="mx-auto flex h-16 w-full max-w-[1120px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          aria-label={t("home.brandAria")}
          className="shrink-0 rounded-sm focus-visible:outline-[3px] focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-[3px]"
        >
          <BrandMark title="Yaseir" subtitle="Print Manager" size="sm" showWordmark className="yw-public-brand-mark" />
        </Link>
        <nav aria-label={t("home.primaryNavigation")} className="ms-auto hidden flex-nowrap items-center gap-0.5 xl:flex">
          <a href="#how-it-works" className="yw-public-nav-link">{t("home.navHowItWorks")}</a>
          <Link href="/pricing" className="yw-public-nav-link">{t("home.navPricing")}</Link>
        </nav>
        <div className="ms-auto hidden shrink-0 items-center gap-2 xl:flex">
          <Link href="/login" className="yw-public-nav-link">{t("auth.signIn.submit")}</Link>
          <LanguageSwitcher compact placement="below" />
          <ThemeToggle />
          <Button variant="primary" size="md" href="/signup" className="whitespace-nowrap">{t("home.ctaPrimary")}</Button>
        </div>
        <div className="ms-auto flex shrink-0 items-center gap-2 xl:hidden">
          <Button variant="primary" size="md" href="/signup" className="whitespace-nowrap">{t("home.ctaPrimary")}</Button>
          <MobileNavigation
            menuLabel={t("home.navMenu")}
            closeLabel={t("ui.closeDialog")}
            languageLabel={t("common.language")}
            items={[
              { href: "#how-it-works", label: t("home.navHowItWorks") },
              { href: "/pricing", label: t("home.navPricing") },
              { href: "/login", label: t("auth.signIn.submit") },
            ]}
          />
        </div>
      </div>
    </header>
  );
}

function PillarCard({
  icon,
  title,
  lead,
}: {
  icon: ReactNode;
  title: string;
  lead: string;
}) {
  return (
    <div className="rounded-2xl border border-edge-subtle bg-surface/40 p-6">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-subtle text-brand">
        {icon}
      </span>
      <h2 className="mt-4 text-lg font-[500] text-ink">{title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">{lead}</p>
    </div>
  );
}

/* ============================================================
   Signed-in landing — Apple iOS 27 minimal workspace overview
   ============================================================ */

function AuthenticatedHome({
  t,
  locale,
  tenantName,
  role,
  planName,
  subscriptionStatus,
  periodEnd,
  canBilling,
  canTeam,
}: {
  t: Translator;
  locale: Locale;
  tenantName: string;
  role: string;
  planName: string | null;
  subscriptionStatus: ReturnType<typeof customerSubscriptionState>;
  periodEnd: Date | null;
  canBilling: boolean;
  canTeam: boolean;
}) {
  const hasPlan = !!planName && subscriptionStatus === "active";
  const statusTone: Tone = subscriptionStatus === "active" ? "ok" : subscriptionStatus === "suspended" ? "bad" : "warn";
  const statusKey = {
    active: "v4.onboarding.active",
    awaiting_activation: "v4.onboarding.pending",
    expired: "v4.onboarding.expired",
    suspended: "v4.onboarding.suspended",
  } as const;

  return (
    <main id="main-content" className="mx-auto w-full max-w-[1040px] px-5 py-12 sm:px-8 sm:py-16">
      <section className="glass-card overflow-hidden">
        <div className="flex flex-col gap-5 p-6 sm:p-8">
          <div className="min-w-0">
            <p className="text-eyebrow">{t("home.authWorkspace")}</p>
            <h1 className="mt-2 text-[2rem] font-[500] text-ink">{tenantName}</h1>
            <p className="mt-1.5 text-sm text-ink-2">
              {t("home.authSignedInAs")} <span className="font-semibold text-ink">{roleLabel(role, t)}</span>
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2.5">
            <Button variant="primary" href="/dashboard" icon={<ArrowRight className="h-4 w-4 rtl:-scale-x-100" />}>
              {t("home.authOpenConsole")}
            </Button>
            {canBilling && (
              <Button variant="secondary" href="/billing" icon={<CreditCard className="h-4 w-4" />}>
                {t("v4.subscription.title")}
              </Button>
            )}
          </div>
        </div>

        <dl className={`grid gap-3 border-t border-edge-subtle bg-surface/30 p-4 sm:p-6 ${canBilling ? "sm:grid-cols-3" : ""}`}>
          {canBilling && (
            <div className="rounded-xl border border-edge-subtle bg-surface/60 px-5 py-4">
              <dt className="label-caps">{t("home.planLabel")}</dt>
              <dd className="mt-1.5 text-sm font-semibold text-ink">{hasPlan ? planName : t("billing.noPlanSelected")}</dd>
            </div>
          )}
          <div className="rounded-xl border border-edge-subtle bg-surface/60 px-5 py-4">
            <dt className="label-caps">{t("home.subscriptionLabel")}</dt>
            <dd className="mt-1.5">
              <StatusBadge tone={statusTone} label={t(statusKey[subscriptionStatus])} />
            </dd>
          </div>
          {canBilling && (
            <div className="rounded-xl border border-edge-subtle bg-surface/60 px-5 py-4">
              <dt className="label-caps">{t("v4.subscription.end")}</dt>
              <dd className="mt-1.5 text-sm font-semibold tabular-nums text-ink">
                {formatManualCalendarDate(periodEnd, locale) ?? t("common.notAvailable")}
              </dd>
            </div>
          )}
        </dl>
      </section>

      <section className="mt-5 grid gap-4 md:grid-cols-3">
        <QuickLink
          href="/dashboard"
          icon={<LayoutDashboard className="h-4 w-4" aria-hidden="true" />}
          title={t("nav.console")}
          text={t("home.quickDashboard")}
          meta={hasPlan ? planName ?? "" : t("home.quickDashboardMeta")}
          t={t}
        />
        <QuickLink
          href="/api-keys"
          icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
          title={t("home.quickOdooTitle")}
          text={t("home.quickOdooText")}
          meta={t("home.quickOdooMeta")}
          t={t}
        />
        {canTeam ? (
          <QuickLink
            href="/team"
            icon={<Users className="h-4 w-4" aria-hidden="true" />}
            title={t("home.quickTeamTitle")}
            text={t("home.quickTeamText")}
            meta={t("home.quickTeamMeta")}
            t={t}
          />
        ) : (
          <QuickLink
            href="/settings"
            icon={<Settings className="h-4 w-4" aria-hidden="true" />}
            title={t("home.quickSettingsTitle")}
            text={t("home.quickSettingsText")}
            meta={t("home.quickSettingsMeta")}
            t={t}
          />
        )}
      </section>
    </main>
  );
}

function QuickLink({
  href,
  icon,
  title,
  text,
  meta,
  t,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  text: string;
  meta: string;
  t: Translator;
}) {
  return (
    <Link
      href={href}
      className="group glass-card-interactive flex flex-col justify-between p-6 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-[3px] focus-visible:ring-offset-app"
    >
      <div>
        <div className="flex items-center justify-between">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-edge bg-surface-2 text-brand">
            {icon}
          </span>
          <ArrowRight
            className="h-4 w-4 text-ink-3 transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
            aria-hidden="true"
          />
        </div>
        <h2 className="mt-4 text-base font-[500] text-ink">{title}</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-ink-2">{text}</p>
      </div>
      <div className="mt-5 border-t border-edge-subtle pt-3">
        <p className="text-2xs text-ink-3">
          <span className="font-medium text-ink-2">{meta}</span>
          {" · "}
          {t("home.quickLinkOpen")}
        </p>
      </div>
    </Link>
  );
}
