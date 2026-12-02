import { assetValue, mensualite } from "../calc";
import { buildSchedule, loanMonthlyCost, loanSummary, remainingCapital } from "../loans";
import type { Asset } from "../types";

let failures = 0;
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;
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
check("date de fin AAAA-MM : 228 échéances (janv. 2027 → déc. 2045)", Math.abs(byIsoEnd.mensualiteActuelle - 54_000 / 228) < 1e-9, `${byIsoEnd.mensualiteActuelle.toFixed(2)} €`);
const bySlashEnd = loanSummary({ capitalRestant: 54_000, dateFin: "06/2045" }, at);
check("date de fin MM/AAAA : 222 échéances (janv. 2027 → juin 2045)", Math.abs(bySlashEnd.mensualiteActuelle - 54_000 / 222) < 1e-9);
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

console.log("\nPRÉLÈVEMENTS MENSUELS");
const dated = { capitalRestant: 10_000, taux: 0, mensualite: 1_000, capitalRestantDate: "2026-09-15", jourPrelevement: 5 };
check("crédit manuel amorti à chaque prélèvement (oct. et nov. passés)", remainingCapital(dated, new Date(2026, 11, 2)) === 8_000);
check("prélèvement de décembre passé le 5", remainingCapital(dated, new Date(2026, 11, 10)) === 7_000);
check("prochain prélèvement daté et au bon jour", loanSummary(dated, new Date(2026, 11, 2)).prochainPrelevement?.date === "2026-12" && loanSummary(dated, new Date(2026, 11, 2)).prochainPrelevement?.jour === 5);
const datedAsset = { id: "c", type: "credit", data: dated, createdAt: "", updatedAt: "" } as unknown as Asset;
check("la valeur du crédit manuel suit l'amortissement", assetValue(datedAsset) === -remainingCapital(dated));

const withRate = { capitalRestant: 100_000, taux: 1.2, mensualite: 1_000, capitalRestantDate: "2026-11-20", jourPrelevement: 10 };
const rateSummary = loanSummary(withRate, new Date(2026, 11, 15));
check("décembre : 100 € d'intérêts, 900 € de capital", near(rateSummary.interetsMois, 100) && near(rateSummary.capitalMois, 900));
check("capital restant après le prélèvement du 10", near(rateSummary.restant, 99_100));
check("janvier : intérêts sur le nouveau capital", near(rateSummary.prochainPrelevement?.interets ?? 0, 99.1) && near(rateSummary.prochainPrelevement?.capital ?? 0, 900.9));
const rateFuture = buildSchedule(withRate, undefined, new Date(2026, 11, 15)).filter((row) => row.date > "2026-12");
check(
  "intérêts restants = échéances restantes − capital restant",
  near(rateSummary.interetsRestants, rateFuture.reduce((sum, row) => sum + row.echeance, 0) - rateSummary.restant, 1e-6),
  `${rateSummary.interetsRestants.toFixed(2)} €`,
);
check("échéances restantes comptées jusqu'au solde", rateSummary.echeancesRestantes === rateFuture.length && rateFuture.at(-1)!.restant === 0);
check("date de fin calculée sans saisie", rateSummary.dateFin === rateFuture.at(-1)!.date);

const payoff = loanSummary({ capitalRestant: 12_000, taux: 0, mensualite: 1_000, capitalRestantDate: "2026-12-01" }, new Date(2026, 11, 2));
check("mensualité sans durée : fin déduite (12 échéances)", payoff.dateFin === "2027-12" && payoff.echeancesRestantes === 12);

const withDay = { ...standard, jourPrelevement: 10 };
const rowsWithDay = buildSchedule(withDay);
check("crédit automatique : prélèvement du mois pas encore passé le 5", near(remainingCapital(withDay, new Date(2026, 11, 5)), rowsWithDay[82]!.restant));
check("crédit automatique : prélèvement passé le 15", near(remainingCapital(withDay, new Date(2026, 11, 15)), rowsWithDay[83]!.restant));
const autoSummary = loanSummary(withDay, new Date(2026, 11, 15));
const autoFuture = rowsWithDay.filter((row) => row.mois > 84);
check("intérêts restants cohérents avec le capital restant", near(autoSummary.restant + autoSummary.interetsRestants, autoFuture.reduce((sum, row) => sum + row.echeance, 0), 1e-6));
check("échéance du mois = intérêts + capital", near(autoSummary.mensualiteActuelle, autoSummary.interetsMois + autoSummary.capitalMois));
check("assurance restante = assurance × échéances restantes", loanSummary({ ...withDay, assuranceMensuelle: 10 }, new Date(2026, 11, 15)).assuranceRestante === 10 * autoFuture.length);
const tooLow = { capitalInitial: 100_000, taux: 3, dureeMois: 120, dateDebut: "2020-01", mensualite: 500 };
check("mensualité trop faible : capital non amorti signalé", loanSummary(tooLow, new Date(2026, 11, 15)).soldeNonAmorti > 0);
check("crédit standard : rien de non amorti", loanSummary(standard, new Date(2026, 11, 15)).soldeNonAmorti === 0);

console.log(failures ? `\n${failures} test(s) en échec` : "\nTous les tests passent");
if (failures) process.exitCode = 1;
