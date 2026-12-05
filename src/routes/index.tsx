import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { BellRing, CalendarCheck, Check, ChevronRight, Eye, EyeOff, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/lib/storage";
import type { HistoryPoint } from "@/lib/storage";
import { totals } from "@/lib/calc";
import { profileGoals } from "@/lib/goals";
import { daysSinceBackup } from "@/lib/backup";
import { eur, pct, rawPct, signedEur, sinceLabel } from "@/lib/format";
import { GoalPanel } from "@/components/GoalPanel";
import { AllocationCard } from "@/components/AllocationCard";
import { Note } from "@/components/Note";
import { NetWorthChart } from "@/components/NetWorthChart";
import { contributionDue, currentMonth, maybeNotify } from "@/lib/reminder";
import { optimizePlan } from "@/lib/monthly-plan";
import { useAnalyses } from "@/lib/useAnalyses";
import { useSectors } from "@/lib/useSectors";
import { lastPriceUpdate, refreshPrices } from "@/lib/prices";
import type { Asset } from "@/lib/types";

const HISTORY_PERIODS = ["1S", "1M", "3M", "YTD", "1A", "Tout"] as const;
type HistoryPeriod = (typeof HISTORY_PERIODS)[number];

function periodStart(period: HistoryPeriod, now: Date): Date | null {
  if (period === "Tout") return null;
  if (period === "YTD") return new Date(now.getFullYear(), 0, 1);
  const days = period === "1S" ? 7 : period === "1M" ? 30 : period === "3M" ? 90 : 365;
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Accueil — Patrimoine" },
      {
        name: "description",
        content: "Votre patrimoine net, votre objectif et votre plan d'investissement du mois.",
      },
      { property: "og:title", content: "Accueil — Patrimoine" },
      {
        property: "og:description",
        content: "Votre patrimoine net, votre objectif et votre plan d'investissement du mois.",
      },
    ],
  }),
  component: Dashboard,
});

function Dashboard() {
  const { profile, assets, setAssets, saveProfile, history } = useApp();
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdate, setLastUpdate] = useState<string | undefined>(undefined);
  const [period, setPeriod] = useState<HistoryPeriod>("1M");

  const t = useMemo(() => totals(assets), [assets]);
  const periodHistory = useMemo(() => {
    const now = new Date();
    const start = periodStart(period, now)?.getTime();
    return [...history]
      .filter((point) => {
        const time = new Date(point.date).getTime();
        return Number.isFinite(time) && time <= now.getTime() && (start === null || start === undefined || time >= start);
      })
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  }, [history, period]);
  const chartHistory = useMemo(() => {
    if (!periodHistory.length) return [];
    const points = [...periodHistory];
    const today = new Date().toISOString().slice(0, 10);
    const last = points[points.length - 1]!;
    if (last.date.slice(0, 10) === today) points[points.length - 1] = { ...last, value: t.net };
    else points.push({ date: new Date().toISOString(), value: t.net });
    return points;
  }, [periodHistory, t.net]);
  const hasPeriodComparison =
    periodHistory.length > 1 ||
    (periodHistory.length === 1 && periodHistory[0]!.date.slice(0, 10) !== new Date().toISOString().slice(0, 10));
  const periodChange = hasPeriodComparison ? t.net - periodHistory[0]!.value : null;
  const periodChangePct =
    periodChange !== null && periodHistory[0]!.value !== 0
      ? (periodChange / Math.abs(periodHistory[0]!.value)) * 100
      : 0;
  const goals = useMemo(() => profileGoals(profile), [profile]);
  const activeGoal = goals.find((g) => g.id === profile?.activeGoalId) ?? goals[0];
  const dca = activeGoal?.dca ?? 0;
  const due = contributionDue(profile);
  const backupAge = daysSinceBackup(profile);
  const needsBackup = assets.length > 0 && (backupAge === undefined || backupAge > 30);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const next = await refreshPrices(assets);
      if (next) {
        setAssets(next);
        setLastUpdate(lastPriceUpdate(next));
      }
    } finally {
      setRefreshing(false);
    }
  };

  // Rappel du mois : notification si autorisée (au plus une fois par mois).
  useEffect(() => {
    maybeNotify(profile, dca);
  }, [profile, dca]);

  useEffect(() => {
    const stamps = assets
      .map((a) => a.data["lastPriceUpdate"])
      .filter(Boolean)
      .map(String)
      .sort();
    setLastUpdate(stamps[stamps.length - 1]);
  }, [assets]);

  const { analyses } = useAnalyses(assets, profile?.riskProfile ?? "equilibre");
  const realSectors = useSectors(assets);
  // Moteur d'allocation : budget de risque, cible, contraintes dures et
  // traçabilité de chaque montant.
  const outcome = useMemo(
    () =>
      optimizePlan(assets, analyses, profile, dca, {
        excluded: profile?.planExcluded ?? [],
        included: profile?.planIncluded ?? [],
        ...(profile?.planWeights ? { manual: profile.planWeights } : {}),
        realSectors,
        goal: activeGoal ?? null,
      }),
    [assets, analyses, profile, dca, realSectors, activeGoal],
  );

  const gainPct = (t.gain / Math.max(1, t.actifs - t.gain)) * 100;
  const bufferShort = outcome.buffer.months !== undefined && !outcome.buffer.sufficient;
  const showMonth = dca > 0 || bufferShort;

  return (
    <main className="flex flex-col gap-8 px-5 pb-6 pt-7">
      <header className="flex items-center justify-between gap-3">
        <h1 className="min-w-0 truncate font-display text-2xl leading-tight tracking-tight">
          Bonjour {profile?.name}
        </h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Mode discret"
            onClick={() => profile && saveProfile({ ...profile, hideAmounts: !profile.hideAmounts })}
            className="tap flex size-10 items-center justify-center rounded-full bg-elevated text-muted-foreground"
          >
            {profile?.hideAmounts ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
          <button
            type="button"
            aria-label={`Actualiser les cours — ${sinceLabel(lastUpdate)}`}
            aria-busy={refreshing}
            disabled={refreshing}
            onClick={() => void refresh()}
            className="tap flex size-10 items-center justify-center rounded-full bg-elevated text-muted-foreground disabled:opacity-40"
          >
            <RefreshCw className="size-4" />
          </button>
        </div>
      </header>

      {/* Le net, puis ce qui le compose : brut, dettes, plus-values. */}
      <section aria-labelledby="net-worth-title">
        <p id="net-worth-title" className="text-xs font-medium text-muted-foreground">Patrimoine net</p>
        <p className="mt-2 font-display text-[3.25rem] leading-none tracking-[-0.06em] sm:text-6xl">{eur(t.net)}</p>
        <dl className="mt-4 grid grid-cols-3 gap-3">
          <div><dt className="text-[11px] text-muted-foreground">Brut</dt><dd className="mt-1 num text-sm font-semibold">{eur(t.actifs)}</dd></div>
          <div><dt className="text-[11px] text-muted-foreground">Dettes</dt><dd className="mt-1 num text-sm font-semibold">{eur(t.dettes)}</dd></div>
          <div>
            <dt className="text-[11px] text-muted-foreground">Plus-values</dt>
            <dd className={`mt-1 num text-sm font-semibold ${t.gain > 0 ? "text-success" : t.gain < 0 ? "text-destructive" : ""}`}>
              {t.gain === 0 ? eur(0) : <>{signedEur(t.gain)} <span className="text-[11px] font-normal text-muted-foreground">{pct(gainPct)}</span></>}
            </dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-center gap-1 rounded-xl bg-elevated p-1" aria-label="Période d'évolution">
            {HISTORY_PERIODS.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={period === item}
                onClick={() => setPeriod(item)}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${period === item ? "bg-card text-foreground" : "text-muted-foreground"}`}
              >
                {item}
              </button>
            ))}
          </div>
          {periodChange !== null ? (
            <p className={`flex items-center gap-1 num text-xs font-semibold ${periodChange >= 0 ? "text-success" : "text-destructive"}`}>
              {periodChange < 0 ? <TrendingDown className="size-3.5" aria-hidden="true" /> : <TrendingUp className="size-3.5" aria-hidden="true" />}
              {signedEur(periodChange)} <span className="font-normal text-muted-foreground">{pct(periodChangePct)}</span>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">Variation de la période</p>
          )}
        </div>
        <div className="mt-3">
          <NetWorthChart data={chartHistory} />
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {refreshing ? "Actualisation des cours…" : sinceLabel(lastUpdate)}
        </p>
      </section>

      {/* Tout ce qui concerne le versement du mois, au même endroit. */}
      {showMonth && (
        <section aria-labelledby="month-title">
          <h2 id="month-title" className="text-sm font-semibold">Ce mois-ci</h2>
          <div className="mt-2 divide-y divide-border border-y border-border">
            {dca > 0 && (
              <Link to="/plan" className="tap flex w-full items-center justify-between gap-3 py-3.5 text-left">
                <span className="flex items-center gap-2.5 text-sm">
                  <CalendarCheck className="size-4 text-muted-foreground" aria-hidden="true" />
                  Plan du mois
                </span>
                <span className="flex items-center gap-1 num text-sm font-semibold">
                  {eur(dca)}
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                </span>
              </Link>
            )}
            {due && dca > 0 && (
              <div className="flex items-center justify-between gap-3 py-3.5">
                <span className="flex min-w-0 items-center gap-2.5 text-sm">
                  <BellRing className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  Versement pas encore fait
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (!profile) return;
                    saveProfile({ ...profile, lastContribution: currentMonth() });
                    toast.success("Versement noté pour ce mois");
                  }}
                  className="tap flex shrink-0 items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
                >
                  <Check className="size-3.5" aria-hidden="true" /> Fait
                </button>
              </div>
            )}
          </div>
          {bufferShort && (
            <Note tone="warning" className="mt-3">
              Épargne de précaution : {outcome.buffer.months!.toFixed(1)} mois sur{" "}
              {outcome.buffer.threshold} recommandés.
            </Note>
          )}
        </section>
      )}

      <GoalPanel />

      {assets.length > 0 && <AllocationCard assets={assets} realSectors={realSectors} />}

      {needsBackup && (
        <Link to="/profil" className="tap block">
          <Note tone="warning">
            {backupAge === undefined
              ? "Pense à exporter une sauvegarde (Profil, Tes données)."
              : `Dernière sauvegarde il y a ${backupAge} j : un export te met à l'abri (Profil).`}
          </Note>
        </Link>
      )}
    </main>
  );
}

