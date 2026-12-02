import { assetValue, mensualite } from "../calc";
import { buildSchedule, loanMonthlyCost, loanSummary, remainingCapital } from "../loans";
import type { Asset } from "../types";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  console.log(`  ${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

console.log("\nANNUITÉ STANDARD");
const standard = {
  capitalInitial: 200_000,
  taux: 1.3,
  dureeMois: 300,
  dateDebut: "2020-01",
};
const standardRows = buildSchedule(standard);
check("échéance conforme à calc.ts · mensualite (≈ 780,5 € indicatifs)", Math.abs(standardRows[0]!.echeance - mensualite(200_000, 1.3, 25)) < 1e-9, `${standardRows[0]!.echeance.toFixed(2)} €`);
check("fin à 300 mois", standardRows.length === 300 && standardRows[299]!.restant === 0);
check("CRD jamais négatif", standardRows.every((row) => row.restant >= 0));
const automaticAsset = {
  id: "credit-auto",
  type: "credit",
  data: { ...standard, capitalRestant: 1 },
  createdAt: "",
  updatedAt: "",
} as unknown as Asset;
check("valeur du crédit automatique = CRD calculé", assetValue(automaticAsset) === -remainingCapital(standard));

console.log("\nPTZ DIFFÉRÉ");
const ptz = {
  capitalInitial: 120_000,
  taux: 0,
  dureeMois: 240,
  dateDebut: "2020-01",
  paliers: JSON.stringify([
    { debutMois: 1, mensualite: 0 },
    { debutMois: 61, mensualite: 120_000 / 180 },
  ]),
};
const ptzRows = buildSchedule(ptz);
check("60 mois sans échéance", ptzRows.slice(0, 60).every((row) => row.echeance === 0 && row.restant === 120_000));
check("solde nul au terme", ptzRows.length === 240 && ptzRows.at(-1)!.restant === 0);

console.log("\nPRÊT À PALIERS");
const tiered = {
  capitalInitial: 180_000,
  taux: 3,
  dureeMois: 240,
  dateDebut: "2022-01",
  paliers: JSON.stringify([
    { debutMois: 1, mensualite: 500 },
    { debutMois: 61, mensualite: 1_000 },
  ]),
};
const tieredRows = buildSchedule(tiered);
check("paiement lissé avant changement", tieredRows[0]!.echeance === 500 && tieredRows[59]!.echeance === 500);
check("second palier appliqué", tieredRows[60]!.echeance === 1_000);
check("aucun solde négatif", tieredRows.every((row) => row.restant >= 0));

console.log("\nRECALIBRAGE BANCAIRE");
const recalibrated = {
  ...standard,
  refDate: "2022-06",
  refCapital: 175_000,
};
check("repart du capital du relevé", remainingCapital(recalibrated, new Date("2022-06-15T12:00:00Z")) === 175_000);
check("première échéance après le relevé", buildSchedule(recalibrated)[0]!.date === "2022-07");
check("baisse après échéance suivante", remainingCapital(recalibrated, new Date("2022-07-15T12:00:00Z")) < 175_000);

console.log("\nMODE MANUEL COMPATIBLE");
const manual = { capitalRestant: 42_500, mensualite: 390 };
check("solde manuel conservé", remainingCapital(manual) === 42_500);
const manualAsset = {
  id: "credit-manuel",
  type: "credit",
  data: manual,
  createdAt: "",
  updatedAt: "",
} as unknown as Asset;
check("valeur d'actif manuelle inchangée", assetValue(manualAsset) === -42_500);
check("résumé du crédit manuel", loanSummary(manual).mensualiteActuelle === 390);
check("mensualité saisie : ni estimée ni manquante", !loanSummary(manual).mensualiteEstimee && !loanSummary(manual).mensualiteManquante);

console.log("\nCRÉDIT MANUEL SANS MENSUALITÉ");
const at = new Date(Date.UTC(2026, 11, 15));
const byDuration = { capitalRestant: 88_524, taux: 1.3, dureeRestante: 228 };
const byDurationSummary = loanSummary(byDuration, at);
check(
  "mensualité reconstituée depuis capital, taux et durée restante",
  Math.abs(byDurationSummary.mensualiteActuelle - mensualite(88_524, 1.3, 19)) < 1e-9 && byDurationSummary.mensualiteEstimee,
  `${byDurationSummary.mensualiteActuelle.toFixed(2)} €`,
);
const byIsoEnd = loanSummary({ capitalRestant: 54_000, taux: 0, dateFin: "2045-12" }, at);
check("date de fin AAAA-MM : 229 échéances restantes", Math.abs(byIsoEnd.mensualiteActuelle - 54_000 / 229) < 1e-9, `${byIsoEnd.mensualiteActuelle.toFixed(2)} €`);
const bySlashEnd = loanSummary({ capitalRestant: 54_000, dateFin: "06/2045" }, at);
check("date de fin MM/AAAA : 223 échéances restantes", Math.abs(bySlashEnd.mensualiteActuelle - 54_000 / 223) < 1e-9);
const unknown = loanSummary({ capitalRestant: 54_000 }, at);
check("sans durée ni date : signalé manquant, pas inventé", unknown.mensualiteManquante && unknown.mensualiteActuelle === 0 && !unknown.mensualiteEstimee);
check("crédit soldé : rien de manquant", !loanSummary({ capitalRestant: 0 }, at).mensualiteManquante);

console.log("\nASSURANCE EMPRUNTEUR");
check("assurance comptée à part de l'échéance", loanSummary({ ...manual, assuranceMensuelle: 18 }, at).assuranceMensuelle === 18);
check("coût mensuel = échéance + assurance", loanMonthlyCost({ ...manual, assuranceMensuelle: 18 }, at) === 408);
const finished = { capitalInitial: 10_000, taux: 2, dureeMois: 60, dateDebut: "2010-01", assuranceMensuelle: 10 };
check("plus d'assurance une fois le crédit remboursé", loanSummary(finished, at).assuranceMensuelle === 0);
check("annuité standard signalée comme estimée", loanSummary(standard, at).mensualiteEstimee);
check("paliers saisis : mensualité non estimée", !loanSummary(tiered, at).mensualiteEstimee);

console.log(failures ? `\n${failures} test(s) en échec` : "\nTous les tests passent");
if (failures) process.exitCode = 1;
