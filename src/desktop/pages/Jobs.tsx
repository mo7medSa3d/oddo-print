import { ClipboardList, Play, Printer as PrinterIcon, RefreshCw, Settings } from "lucide-react";
import { Button, Card, CardHeader, StatusBadge } from "../../components/ui";
import type { DesktopState } from "../types";
import { useI18n } from "../../i18n/react";
import { isProductionPrinter } from "../lib/printers";

/** Odoo is the only print-queue and job-history authority in Direct mode. */
export function JobsPage({ s }: { s: DesktopState }) {
  const { t } = useI18n();
  const productionPrinters = s.printers.filter(isProductionPrinter);
  const sharedCount = productionPrinters.filter(
    (p) => p.availableToOdoo !== false && p.sharedWithGateway !== false,
  ).length;
  const hasGatewayUrl = Boolean(s.gatewayUrl?.trim());
  const gatewayTone = !hasGatewayUrl ? "neutral" : s.gatewayConnected ? "ok" : "warn";
  const gatewayLabel = !hasGatewayUrl
    ? t("desktop.status.gatewayNotConfigured")
    : s.gatewayConnected
      ? t("desktop.status.gatewayConnected")
      : t("desktop.status.gatewayOffline");

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden rounded-2xl">
        <CardHeader
          title={t("desktop.jobs.odooTitle")}
          icon={<ClipboardList className="h-4 w-4 text-brand" />}
        />
        <div className="space-y-5 px-6 pb-6">
          <p className="max-w-2xl text-sm leading-relaxed text-ink-2 [text-wrap:pretty]">
            {t("desktop.jobs.odooBody")}
          </p>

          <div className="flex flex-wrap items-center gap-2.5 border-y border-edge-subtle py-4">
            <StatusBadge
              tone={s.isOnline ? "ok" : "bad"}
              label={t(s.isOnline ? "desktop.status.agentRunning" : "desktop.status.agentStopped")}
            />
            <StatusBadge tone={gatewayTone} label={gatewayLabel} />
            <span className="rounded-full border border-edge bg-surface-2 px-3 py-1 text-xs font-medium text-ink-2 tabular-nums">
              {t("desktop.printers.sharedWithOdooCount", {
                shared: sharedCount,
                total: productionPrinters.length,
              })}
            </span>
            {hasGatewayUrl && (
              <span className="ms-auto max-w-full truncate text-xs text-ink-3 tabular-nums">
                <bdi dir="ltr">{s.gatewayUrl}</bdi>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!s.isOnline && (
              <Button
                variant="primary"
                size="sm"
                loading={s.busy}
                disabled={s.busy}
                onClick={s.startAgent}
                icon={<Play className="h-4 w-4" />}
              >
                {t("desktop.overview.startAgent")}
              </Button>
            )}
            {hasGatewayUrl && !s.gatewayConnected && (
              <Button
                variant="secondary"
                size="sm"
                loading={s.gatewayChecking}
                onClick={s.checkHealth}
                icon={<RefreshCw className="h-4 w-4" />}
              >
                {t("desktop.overview.retryCheck")}
              </Button>
            )}
            <Button
              variant={s.isOnline ? "primary" : "secondary"}
              size="sm"
              onClick={() => s.navigate("printers")}
              icon={<PrinterIcon className="h-4 w-4" />}
            >
              {t("desktop.printers.title")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => s.navigate("settings")}
              icon={<Settings className="h-4 w-4" />}
            >
              {t("desktop.overview.configureGateway")}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
