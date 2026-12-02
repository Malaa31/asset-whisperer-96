import { mensualite } from "../calc";
import { effectiveIncomeMonthly, grossRentalYield, netRentalYieldBeforeTax, rentalCashFlowMonthly, rentalSummary } from "../rental";
import { bufferStatus } from "../plan";
import type { Asset, Profile } from "../types";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  console.log(`  ${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;
const asset = (id: string, type: string, data: Record<string, unknown>) =>
  ({ id, type, data, createdAt: "", updatedAt: "" }) as unknown as Asset;

const property = asset("bien-1", "immo", {
  name: "Appartement",
  valeurEstimee: 220_000,
  prixAchat: 200_000,
  loyer: 1_500,
  chargesCopro: 1_200,
  taxeFonciere: 900,
  assurancePNO: 180,
  autresCharges: 120,
  fraisGestionPct: 8,
  vacancePct: 5,
});
const credit = asset("credit-1", "credit", { bienId: "bien-1", capitalRestant: 100_000, mensualite: 1_000 });

console.log("\nRENDEMENT LOCATIF");
check("rendement brut sur prix d'achat", near(grossRentalYield(property), 9), `${grossRentalYield(property).toFixed(2)} %`);
check("rendement net de charges avant impôts et crédit", Math.abs(netRentalYieldBeforeTax(property) - 6.666) < 0.01, `${netRentalYieldBeforeTax(property).toFixed(2)} %`);
check("base de rendement annoncée", rentalSummary(property).baseRendement === "prix d'achat");
const withCosts = asset("bien-2", "immo", { prixAchat: 200_000, fraisAcquisition: 15_000, travaux: 5_000, loyer: 1_500 });
check("prix de revient = prix + frais + travaux", rentalSummary(withCosts).prixDeRevient === 220_000 && rentalSummary(withCosts).baseRendement === "prix de revient");
check("rendement brut sur prix de revient", near(grossRentalYield(withCosts), 1_500 * 12 / 220_000 * 100));
const noPrice = asset("bien-3", "immo", { valeurEstimee: 200_000, loyer: 900, provisionCharges: 50 });
check("sans prix d'achat : valeur estimée", rentalSummary(noPrice).baseRendement === "valeur estimée" && near(grossRentalYield(noPrice), 5.4));

console.log("\nLOYER PERÇU ET CHARGES");
check("loyer perçu = hors charges + provision", rentalSummary(noPrice).loyerPercu === 950);
check("la provision ne gonfle pas le cash-flow (reversée au syndic)", near(rentalCashFlowMonthly(noPrice), 900));
const moreCharges = asset("bien-4", "immo", { loyer: 1_000, cfe: 300, comptabilite: 360, entretien: 300 });
check("CFE, comptable et entretien comptés", near(rentalSummary(moreCharges).chargesMensuelles, 80) && near(rentalCashFlowMonthly(moreCharges), 920));

console.log("\nCRÉDITS LIÉS AU BIEN");
check("cash-flow après charges, gestion et crédit", near(rentalCashFlowMonthly(property, [credit]), 111), `${rentalCashFlowMonthly(property, [credit]).toFixed(2)} €`);
const insured = asset("credit-2", "credit", { bienId: "bien-1", capitalRestant: 100_000, mensualite: 1_000, assuranceMensuelle: 20 });
check("assurance emprunteur déduite du cash-flow", near(rentalCashFlowMonthly(property, [insured]), 91));
const otherProperty = asset("credit-3", "credit", { bienId: "autre-bien", capitalRestant: 50_000, mensualite: 400 });
check("un crédit d'un autre bien est ignoré", near(rentalCashFlowMonthly(property, [credit, otherProperty]), 111));
const estimated = asset("credit-4", "credit", { name: "Prêt", bienId: "bien-1", capitalRestant: 88_524, taux: 1.3, dureeRestante: 228 });
const estimatedSummary = rentalSummary(property, [estimated]);
check(
  "crédit sans mensualité : estimée et déduite",
  near(estimatedSummary.mensualitesCredits, mensualite(88_524, 1.3, 19)) && estimatedSummary.creditsEstimes.includes("Prêt"),
  `${estimatedSummary.mensualitesCredits.toFixed(2)} €`,
);
const missing = asset("credit-5", "credit", { name: "Prêt à 0 %", bienId: "bien-1", capitalRestant: 54_000 });
check("crédit incomplet signalé", rentalSummary(property, [missing]).creditsSansMensualite.includes("Prêt à 0 %"));

console.log("\nREVENUS MENSUELS EFFECTIFS");
const profile = {
  incomeMonthly: 2_000,
  incomes: [{ id: "salaire", kind: "salaire", label: "Salaire", amountMonthly: 2_000 }],
} as unknown as Profile;
check("revenu manuel + cash-flow du bien", near(effectiveIncomeMonthly(profile, [property]), 3_111));
check("le crédit lié réduit l'apport du bien", near(effectiveIncomeMonthly(profile, [property, credit]), 2_111));
check("profil ancien sans lignes de revenus reste compatible", effectiveIncomeMonthly({ incomeMonthly: 2_000 } as Profile, []) === 2_000);
const withManualRent = {
  incomeMonthly: 3_500,
  incomes: [
    { id: "salaire", kind: "salaire", label: "Salaire", amountMonthly: 2_000 },
    { id: "locatif", kind: "locatif", label: "Locatif", amountMonthly: 1_500 },
  ],
} as unknown as Profile;
check("loyer saisi une seule fois : la ligne Locatif manuelle est ignorée", near(effectiveIncomeMonthly(withManualRent, [property, credit]), 2_111));
check("sans bien loué, la ligne Locatif manuelle compte", effectiveIncomeMonthly(withManualRent, []) === 3_500);
const reserve = asset("livret", "livret", { amount: 1_000 });
const status = bufferStatus([property, credit, reserve], profile);
check("le buffer utilise le revenu effectif", near(status.months ?? 0, 1_000 / 2_111));

console.log(failures ? `\n${failures} test(s) en échec` : "\nTous les tests passent");
if (failures) process.exitCode = 1;
