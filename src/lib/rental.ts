import { loanSummary } from "./loans";
import { n } from "./calc";
import type { Asset, Profile } from "./types";

/** Base retenue pour les rendements : la plus proche de l'argent réellement engagé. */
export type YieldBase = "prix de revient" | "prix d'achat" | "valeur estimée";

export interface RentalSummary {
  /** Loyer hors charges saisi, avant vacance. */
  loyerHorsCharges: number;
  /** Provision pour charges récupérables versée par le locataire, reversée au syndic. */
  provisionCharges: number;
  /** Ce que verse le locataire chaque mois : loyer hors charges + provision. */
  loyerPercu: number;
  /** Loyer hors charges après vacance. */
  loyerNetVacance: number;
  fraisGestionMensuels: number;
  /** Charges non récupérables ramenées au mois. */
  chargesMensuelles: number;
  /** Échéances des crédits liés, hors assurance. */
  mensualitesCredits: number;
  assuranceCredits: number;
  cashFlowMensuel: number;
  rendementBrut: number;
  rendementNetCharges: number;
  baseRendement: YieldBase | null;
  prixDeRevient: number;
  /** Crédits liés dont la mensualité n'est ni saisie ni calculable. */
  creditsSansMensualite: string[];
  /** Crédits liés dont la mensualité est une estimation. */
  creditsEstimes: string[];
}

function percentage(value: unknown): number {
  return Math.max(0, Math.min(100, n(value))) / 100;
}

function positive(value: unknown): number {
  return Math.max(0, n(value));
}

/** Champs de charges annuelles non récupérables, dans l'ordre du formulaire. */
export const ANNUAL_CHARGE_KEYS = [
  "chargesCopro",
  "taxeFonciere",
  "assurancePNO",
  "cfe",
  "comptabilite",
  "entretien",
  "autresCharges",
] as const;

export function annualCharges(property: Asset): number {
  return ANNUAL_CHARGE_KEYS.reduce((sum, key) => sum + positive(property.data[key]), 0);
}

function creditName(credit: Asset): string {
  return String(credit.data["name"] ?? credit.data["type"] ?? "Crédit");
}

/** Crédits rattachés au bien, parmi une liste d'actifs quelconque. */
export function creditsForProperty(property: Asset, assets: Asset[]): Asset[] {
  return assets.filter((asset) => asset.type === "credit" && asset.data["bienId"] === property.id);
}

/**
 * Loyer hors charges après vacance. La provision pour charges récupérables
 * n'y entre pas : le propriétaire la reverse au syndic, elle ne lui
 * rapporte rien.
 */
export function rentAfterVacancy(property: Asset): number {
  return positive(property.data["loyer"]) * (1 - percentage(property.data["vacancePct"]));
}

function rentAfterManagement(property: Asset): number {
  return rentAfterVacancy(property) * (1 - percentage(property.data["fraisGestionPct"]));
}

/** Prix de revient (prix + frais d'acquisition + travaux) ou, à défaut, valeur estimée. */
export function yieldBase(property: Asset): { base: YieldBase | null; amount: number } {
  const prixAchat = positive(property.data["prixAchat"]);
  if (prixAchat > 0) {
    const extras = positive(property.data["fraisAcquisition"]) + positive(property.data["travaux"]);
    return extras > 0
      ? { base: "prix de revient", amount: prixAchat + extras }
      : { base: "prix d'achat", amount: prixAchat };
  }
  const valeur = positive(property.data["valeurEstimee"]);
  return valeur > 0 ? { base: "valeur estimée", amount: valeur } : { base: null, amount: 0 };
}

/** Coût mensuel des crédits liés : échéances, assurance, et crédits incomplets. */
function linkedCreditCosts(property: Asset, assets: Asset[]) {
  let mensualites = 0;
  let assurance = 0;
  const sansMensualite: string[] = [];
  const estimes: string[] = [];
  for (const credit of creditsForProperty(property, assets)) {
    const summary = loanSummary(credit.data);
    mensualites += summary.mensualiteActuelle;
    assurance += summary.assuranceMensuelle;
    if (summary.mensualiteManquante) sansMensualite.push(creditName(credit));
    else if (summary.mensualiteEstimee) estimes.push(creditName(credit));
  }
  return { mensualites, assurance, sansMensualite, estimes };
}

/** Cash-flow avant impôt : loyer net de vacance et de gestion − charges − crédits liés (assurance comprise). */
export function rentalCashFlowMonthly(property: Asset, assets: Asset[] = []): number {
  const credits = linkedCreditCosts(property, assets);
  return rentAfterManagement(property) - annualCharges(property) / 12 - credits.mensualites - credits.assurance;
}

export function grossRentalYield(property: Asset): number {
  const { amount } = yieldBase(property);
  return amount > 0 ? (positive(property.data["loyer"]) * 12 / amount) * 100 : 0;
}

export function netRentalYieldBeforeTax(property: Asset): number {
  const { amount } = yieldBase(property);
  if (amount <= 0) return 0;
  const annualNetRent = rentAfterManagement(property) * 12 - annualCharges(property);
  return (annualNetRent / amount) * 100;
}

export function rentalSummary(property: Asset, assets: Asset[] = []): RentalSummary {
  const credits = linkedCreditCosts(property, assets);
  const loyerHorsCharges = positive(property.data["loyer"]);
  const provisionCharges = positive(property.data["provisionCharges"]);
  const { base, amount } = yieldBase(property);
  return {
    loyerHorsCharges,
    provisionCharges,
    loyerPercu: loyerHorsCharges + provisionCharges,
    loyerNetVacance: rentAfterVacancy(property),
    fraisGestionMensuels: rentAfterVacancy(property) - rentAfterManagement(property),
    chargesMensuelles: annualCharges(property) / 12,
    mensualitesCredits: credits.mensualites,
    assuranceCredits: credits.assurance,
    cashFlowMensuel: rentalCashFlowMonthly(property, assets),
    rendementBrut: grossRentalYield(property),
    rendementNetCharges: netRentalYieldBeforeTax(property),
    baseRendement: base,
    prixDeRevient: amount,
    creditsSansMensualite: credits.sansMensualite,
    creditsEstimes: credits.estimes,
  };
}

/** Biens loués : ceux qui portent un loyer. */
export function rentedProperties(assets: Asset[]): Asset[] {
  return assets.filter((asset) => asset.type === "immo" && n(asset.data["loyer"]) > 0);
}

/** Apport mensuel de chaque bien loué au budget : son cash-flow avant impôt. */
export function rentalIncomeLines(assets: Asset[]) {
  return rentedProperties(assets).map((property) => ({
    id: property.id,
    name: String(property.data["name"] ?? property.data["type"] ?? "Bien immobilier"),
    loyer: rentAfterVacancy(property),
    cashFlow: rentalCashFlowMonthly(property, assets),
  }));
}

/**
 * Revenus mensuels effectifs. Le loyer n'est saisi qu'une fois, sur le
 * bien : chaque bien loué apporte son cash-flow (loyer − charges −
 * crédit lié), et les lignes manuelles « Locatif » sont ignorées dès
 * qu'un bien porte un loyer, pour ne pas compter deux fois le même loyer.
 */
export function effectiveIncomeMonthly(profile: Profile | null, assets: Asset[]): number {
  const lines = rentalIncomeLines(assets);
  const manualIncome = !profile
    ? 0
    : profile.incomes?.length
      ? profile.incomes
        .filter((income) => !(lines.length > 0 && income.kind === "locatif"))
        .reduce((sum, income) => sum + Math.max(0, n(income.amountMonthly)), 0)
      : Math.max(0, n(profile.incomeMonthly));
  const rentalIncome = lines.reduce((sum, line) => sum + line.cashFlow, 0);
  return manualIncome + rentalIncome;
}
