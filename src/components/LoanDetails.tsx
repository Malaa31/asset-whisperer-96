import { useMemo } from "react";
import { eur, rawPct } from "@/lib/format";
import { buildSchedule, isAutomaticLoan, loanSummary, type LoanData } from "@/lib/loans";

/**
 * Suivi d'un crédit, automatique ou saisi à la main : capital restant,
 * intérêts jusqu'au solde, prochain prélèvement découpé en intérêts et
 * capital, et échéancier complet.
 */
export function LoanDetails({ credit }: { credit: LoanData }) {
  const schedule = useMemo(() => buildSchedule(credit), [credit]);
  const summary = useMemo(() => loanSummary(credit), [credit]);
  if (!schedule.length && !summary.restant) return null;

  const automatic = isAutomaticLoan(credit);
  const groups = new Map<string, typeof schedule>();
  for (const row of schedule) {
    const year = row.date.slice(0, 4);
    groups.set(year, [...(groups.get(year) ?? []), row]);
  }
  const years = [...groups.entries()];
  const currentYear = String(new Date().getFullYear());
  const defaultOpenYear = years.some(([year]) => year === currentYear) ? currentYear : years.at(-1)?.[0];
  const next = summary.prochainPrelevement;

  return (
    <section className="rounded-xl border border-border bg-elevated/50 p-4">
      <h3 className="text-sm font-semibold">Suivi du crédit</h3>
      <dl className="mt-3 grid grid-cols-2 gap-3">
        <Summary label="Capital restant" value={eur(summary.restant)} accent />
        {summary.pctRembourse > 0 && <Summary label="Capital remboursé" value={rawPct(summary.pctRembourse, 1)} />}
        <Summary label="Date de fin estimée" value={formatMonth(summary.dateFin)} />
        <Summary label="Échéances restantes" value={String(summary.echeancesRestantes)} />
        <Summary label="Intérêts restants" value={eur(summary.interetsRestants)} />
        <Summary
          label="Coût restant"
          value={eur(summary.interetsRestants + summary.assuranceRestante)}
          hint={summary.assuranceRestante > 0 ? "intérêts + assurance" : "intérêts"}
        />
        <Summary label="Mensualité actuelle" value={`${eur(summary.mensualiteActuelle)}/mois`} />
        {summary.mensualiteActuelle > 0 && (
          <Summary
            label="Dont capital ce mois"
            value={eur(summary.capitalMois)}
            hint={`${eur(summary.interetsMois)} d'intérêts`}
          />
        )}
      </dl>

      {next && (
        <p className="mt-3 rounded-lg bg-card p-2.5 text-[11px] leading-relaxed text-muted-foreground">
          Prochain prélèvement le <span className="text-foreground">{formatDebit(next.date, next.jour)}</span> :{" "}
          <span className="num font-semibold text-foreground">{eur(next.echeance)}</span>, soit {eur(next.interets)} d&apos;intérêts et{" "}
          {eur(next.capital)} de capital
          {summary.assuranceMensuelle > 0 ? `, plus ${eur(summary.assuranceMensuelle)} d'assurance` : ""}.
        </p>
      )}
      {!automatic && summary.dateCapital && (
        <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
          Capital saisi le {formatDay(summary.dateCapital)}, amorti depuis à chaque prélèvement.
        </p>
      )}
      {summary.soldeNonAmorti > 0 && (
        <p role="note" className="mt-3 rounded-lg border border-amber/40 bg-amber/10 p-2.5 text-[11px] leading-relaxed text-amber">
          Il resterait {eur(summary.soldeNonAmorti)} à rembourser après la dernière échéance : vérifie la mensualité, le taux
          ou les paliers.
        </p>
      )}

      {years.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <h4 className="mb-2 text-xs font-semibold">Échéancier par année</h4>
          <div className="flex flex-col gap-2">
            {years.map(([year, rows]) => (
              <details key={year} className="overflow-hidden rounded-lg border border-border bg-card" open={year === defaultOpenYear}>
                <summary className="tap cursor-pointer px-3 py-2 text-xs font-semibold">
                  {year}{" "}
                  <span className="ml-1 font-normal text-muted-foreground">
                    ({rows.length} échéances · {eur(rows.reduce((sum, row) => sum + row.interets, 0))} d&apos;intérêts)
                  </span>
                </summary>
                <div className="max-h-64 overflow-auto border-t border-border">
                  <table className="w-full min-w-[420px] text-[10px]">
                    <thead className="sticky top-0 bg-card text-muted-foreground">
                      <tr>
                        <th className="px-2 py-2 text-left font-medium">Mois</th>
                        <th className="px-2 py-2 text-right font-medium">Échéance</th>
                        <th className="px-2 py-2 text-right font-medium">Intérêts</th>
                        <th className="px-2 py-2 text-right font-medium">Capital</th>
                        <th className="px-2 py-2 text-right font-medium">Restant</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={`${row.date}-${row.mois}`} className="border-t border-border/70">
                          <td className="px-2 py-2 capitalize">{formatMonth(row.date)}</td>
                          <td className="px-2 py-2 text-right num">{eur(row.echeance)}</td>
                          <td className="px-2 py-2 text-right num text-muted-foreground">{eur(row.interets)}</td>
                          <td className="px-2 py-2 text-right num">{eur(row.capital)}</td>
                          <td className="px-2 py-2 text-right num font-medium">{eur(row.restant)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function Summary({ label, value, accent = false, hint }: { label: string; value: string; accent?: boolean; hint?: string | undefined }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] text-muted-foreground">{label}</dt>
      <dd className={`mt-0.5 truncate num text-xs font-semibold ${accent ? "text-primary" : ""}`}>{value}</dd>
      {hint && <dd className="truncate text-[10px] text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function formatMonth(value: string | null): string {
  if (!value || !/^\d{4}-\d{2}$/.test(value)) return value ?? "—";
  return new Intl.DateTimeFormat("fr-FR", { month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${value}-01T00:00:00Z`));
}

function formatDebit(month: string, day: number): string {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${month}-${String(day).padStart(2, "0")}T00:00:00Z`));
}

function formatDay(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}
