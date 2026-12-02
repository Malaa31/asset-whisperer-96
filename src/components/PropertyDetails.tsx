import { eur, rawPct } from "@/lib/format";
import { isAutomaticLoan, loanSummary } from "@/lib/loans";
import { n } from "@/lib/calc";
import { creditsForProperty, rentalSummary } from "@/lib/rental";
import type { Asset } from "@/lib/types";

export function PropertyDetails({
  property,
  assets,
  compact = false,
}: {
  property: Asset;
  assets: Asset[];
  compact?: boolean;
}) {
  const linkedCredits = creditsForProperty(property, assets);
  const summaries = linkedCredits.map((credit) => ({ credit, summary: loanSummary(credit.data) }));
  const valeur = Math.max(0, n(property.data["valeurEstimee"]));
  const creditsRestants = summaries.reduce((sum, { summary }) => sum + summary.restant, 0);
  const mensualites = summaries.reduce((sum, { summary }) => sum + summary.mensualiteActuelle, 0);
  const assurance = summaries.reduce((sum, { summary }) => sum + summary.assuranceMensuelle, 0);
  const tauxEndettement = valeur > 0 ? (creditsRestants / valeur) * 100 : 0;
  const rent = n(property.data["loyer"]) > 0 ? rentalSummary(property, linkedCredits) : null;
  const propertyName = String(property.data["name"] ?? property.data["type"] ?? "Bien immobilier");
  const missing = summaries.filter(({ summary }) => summary.mensualiteManquante).map(({ credit }) => creditName(credit));
  const estimated = summaries
    .filter(({ credit, summary }) => summary.mensualiteEstimee && !isAutomaticLoan(credit.data))
    .map(({ credit }) => creditName(credit));

  return (
    <section
      aria-label={`Détails du bien ${propertyName}`}
      className={`rounded-xl border border-border bg-elevated/50 ${compact ? "mt-3 p-3" : "mt-1 p-4"}`}
    >
      <h3 className="text-xs font-semibold text-muted-foreground">Situation du bien</h3>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3">
        <Metric label="Valeur estimée" value={eur(valeur)} />
        <Metric label="Crédit restant" value={eur(creditsRestants)} />
        <Metric label="Valeur nette" value={eur(valeur - creditsRestants)} accent />
        <Metric label="Endettement du bien" value={rawPct(tauxEndettement, 1)} />
        <Metric
          label={assurance > 0 ? "Mensualités + assurance" : "Mensualités totales"}
          value={missing.length ? "À compléter" : `${eur(mensualites + assurance)}/mois`}
          tone={missing.length ? "warning" : undefined}
        />
      </dl>

      {missing.length > 0 && (
        <p role="note" className="mt-3 rounded-lg border border-amber/40 bg-amber/10 p-2.5 text-[11px] leading-relaxed text-amber">
          Mensualité inconnue pour {quoteList(missing)} : ouvre le crédit et saisis la mensualité (ou la durée restante et le taux).
          En attendant, le cash-flow ci-dessous est surestimé.
        </p>
      )}
      {estimated.length > 0 && (
        <p role="note" className="mt-3 rounded-lg bg-elevated p-2.5 text-[11px] leading-relaxed text-muted-foreground">
          Mensualité estimée pour {quoteList(estimated)} à partir du capital restant, du taux et de la durée. Saisis la vraie
          mensualité pour un cash-flow exact.
        </p>
      )}

      {rent && (
        <div className="mt-4 border-t border-border pt-3">
          <h4 className="text-xs font-semibold">Rentabilité <span className="font-normal text-muted-foreground">(avant impôts)</span></h4>
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3">
            <Metric
              label="Cash-flow mensuel"
              value={`${eur(rent.cashFlowMensuel)}/mois`}
              tone={rent.cashFlowMensuel >= 0 ? "success" : "destructive"}
              hint="loyer − charges − crédit"
            />
            <Metric
              label="Enrichissement mensuel"
              value={`${eur(rent.enrichissementMensuel)}/mois`}
              accent
              hint="cash-flow + capital"
            />
            <Metric
              label="Rendement brut"
              value={rawPct(rent.rendementBrut, 1)}
              hint={rent.baseRendement ? `sur ${rent.baseRendement}` : undefined}
            />
            <Metric label="Net de charges, avant crédit" value={rawPct(rent.rendementNetCharges, 1)} />
          </dl>

          <h4 className="mt-4 text-xs font-semibold">Le mois en détail</h4>
          <dl className="mt-2 flex flex-col gap-1.5 text-xs" aria-label="Décomposition mensuelle du cash-flow">
            <Line label="Loyer hors charges, après vacance" value={rent.loyerNetVacance} />
            {rent.provisionCharges > 0 && (
              <p className="-mt-1 text-[10px] text-muted-foreground">
                Le locataire verse {eur(rent.loyerPercu)} : les {eur(rent.provisionCharges)} de charges récupérables repartent au syndic.
              </p>
            )}
            {rent.fraisGestionMensuels > 0 && <Line label="Frais de gestion" value={-rent.fraisGestionMensuels} />}
            <Line label="Charges non récupérables" value={-rent.chargesMensuelles} />
            {(rent.mensualitesCredits > 0 || linkedCredits.length > 0) && (
              <>
                <Line label="Intérêts du crédit" value={-rent.interetsCredits} />
                <Line label="Capital remboursé" value={-rent.capitalCredits} />
              </>
            )}
            {rent.assuranceCredits > 0 && <Line label="Assurance emprunteur" value={-rent.assuranceCredits} />}
            <Line label="Cash-flow" value={rent.cashFlowMensuel} total />
            {rent.capitalCredits > 0 && (
              <>
                <Line label="Capital remboursé, gardé dans le bien" value={rent.capitalCredits} />
                <Line label="Enrichissement" value={rent.enrichissementMensuel} total />
              </>
            )}
          </dl>
          {(rent.interetsRestantsCredits > 0 || rent.finCredits) && (
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              Intérêts restant à payer jusqu&apos;au solde :{" "}
              <span className="num font-semibold text-foreground">{eur(rent.interetsRestantsCredits)}</span>
              {rent.finCredits ? <> · fin des crédits en {formatMonth(rent.finCredits)}</> : null}.
            </p>
          )}
        </div>
      )}

      {linkedCredits.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <h4 className="text-xs font-semibold">Crédits liés</h4>
          <ul className="mt-2 flex flex-col gap-2">
            {summaries.map(({ credit, summary }) => (
              <li key={credit.id} className="flex items-center justify-between gap-3 text-xs">
                <span className="min-w-0 truncate text-muted-foreground">{creditName(credit)}</span>
                <span className="shrink-0 text-right num">
                  {eur(summary.restant)}
                  <span className={`ml-1 ${summary.mensualiteManquante ? "text-amber" : "text-muted-foreground"}`}>
                    ({summary.mensualiteManquante ? "mensualité ?" : `${eur(summary.mensualiteActuelle)}/mois${summary.mensualiteEstimee ? " estimée" : ""}`})
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function creditName(credit: Asset): string {
  return String(credit.data["name"] ?? credit.data["type"] ?? "Crédit");
}

function Line({ label, value, total = false }: { label: string; value: number; total?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 ${total ? "border-t border-border pt-1.5 font-semibold" : ""}`}>
      <dt className={total ? "" : "text-muted-foreground"}>{label}</dt>
      <dd className={`num ${total ? (value >= 0 ? "text-success" : "text-destructive") : ""}`}>
        {value > 0 ? "+" : value < 0 ? "−" : ""}
        {eur(Math.abs(value))}
      </dd>
    </div>
  );
}

function formatMonth(value: string): string {
  if (!/^\d{4}-\d{2}$/.test(value)) return value;
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
}

function quoteList(names: string[]): string {
  return names.map((name) => `« ${name} »`).join(", ");
}

function Metric({
  label,
  value,
  accent = false,
  tone,
  hint,
}: {
  label: string;
  value: string;
  accent?: boolean;
  tone?: "success" | "destructive" | "warning" | undefined;
  hint?: string | undefined;
}) {
  const toneClass = tone === "success"
    ? "text-success"
    : tone === "destructive"
      ? "text-destructive"
      : tone === "warning"
        ? "text-amber"
        : "";
  return (
    <div className="min-w-0">
      <dt className="truncate text-[10px] text-muted-foreground">{label}</dt>
      <dd className={`mt-0.5 truncate num text-xs font-semibold ${accent ? "text-primary" : toneClass}`}>{value}</dd>
      {hint && <dd className="truncate text-[10px] text-muted-foreground">{hint}</dd>}
    </div>
  );
}
