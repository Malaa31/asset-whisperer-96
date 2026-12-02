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
              label="Rendement brut"
              value={rawPct(rent.rendementBrut, 1)}
              hint={rent.baseRendement ? `sur ${rent.baseRendement}` : undefined}
            />
            <Metric label="Net de charges, avant crédit" value={rawPct(rent.rendementNetCharges, 1)} />
            <Metric
              label="Loyer HC après vacance"
              value={`${eur(rent.loyerNetVacance)}/mois`}
              hint={rent.provisionCharges > 0 ? `perçu ${eur(rent.loyerPercu)} charges comprises` : undefined}
            />
            <Metric
              label="Charges non récupérables"
              value={`${eur(rent.chargesMensuelles + rent.fraisGestionMensuels)}/mois`}
              hint={rent.fraisGestionMensuels > 0 ? "gestion comprise" : undefined}
            />
            <Metric
              label="Crédits liés"
              value={`${eur(rent.mensualitesCredits + rent.assuranceCredits)}/mois`}
              hint={rent.assuranceCredits > 0 ? `dont ${eur(rent.assuranceCredits)} d'assurance` : undefined}
            />
          </dl>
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
