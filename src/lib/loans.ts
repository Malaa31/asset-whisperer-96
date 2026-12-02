import { mensualite } from "./calc";

export interface LoanScheduleRow {
  mois: number;
  date: string;
  echeance: number;
  interets: number;
  capital: number;
  restant: number;
}

/** Prochain prélèvement attendu sur le compte, découpé en intérêts et capital. */
export interface NextPayment {
  date: string;
  jour: number;
  echeance: number;
  interets: number;
  capital: number;
}

export interface LoanSummary {
  /** Capital restant dû après les prélèvements déjà passés. */
  restant: number;
  pctRembourse: number;
  dateFin: string | null;
  /** Intérêts des échéances encore à prélever, jusqu'au solde du crédit. */
  interetsRestants: number;
  /** Échéance du mois en cours, hors assurance emprunteur. */
  mensualiteActuelle: number;
  /** Part intérêts de l'échéance du mois. */
  interetsMois: number;
  /** Part capital de l'échéance du mois : ce qui enrichit le patrimoine. */
  capitalMois: number;
  prochainPrelevement: NextPayment | null;
  echeancesRestantes: number;
  /** Assurance emprunteur jusqu'à la dernière échéance. */
  assuranceRestante: number;
  /** Capital encore dû après la dernière échéance prévue : mensualité trop faible ou paliers incomplets. */
  soldeNonAmorti: number;
  /** Échéance déduite (annuité standard) faute de mensualité ou de paliers saisis. */
  mensualiteEstimee: boolean;
  /** Encours positif sans mensualité saisie ni calculable : le coût mensuel est inconnu. */
  mensualiteManquante: boolean;
  /** Assurance emprunteur mensuelle, comptée tant que le crédit court. */
  assuranceMensuelle: number;
  /** Date à laquelle le capital restant d'un crédit manuel a été saisi. */
  dateCapital: string | null;
}

export type LoanData = Record<string, unknown>;

interface PaymentTier {
  debutMois: number;
  mensualite: number;
}

interface ScheduleSeed {
  /** Mois de l'échéance n° 1. */
  debut: Date;
  /** Numéro de la dernière échéance prévue. */
  duree: number;
  /** Première échéance calculée (après une reprise sur relevé ou une saisie manuelle). */
  startIndex: number;
  /** Capital dû juste avant l'échéance `startIndex`. */
  capital: number;
  payment: (month: number) => number;
  estimated: boolean;
  manual: boolean;
}

/** Plafond de calcul : 60 ans d'échéances. */
const MAX_MONTHS = 720;

function numberValue(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = typeof value === "string" ? Number(value.replace(",", ".")) : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseMonth(value: unknown): Date | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(\d{4})-(0[1-9]|1[0-2])/.exec(value.trim());
  if (!match) return undefined;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function addMonths(date: Date, count: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1));
}

function monthOffset(start: Date, end: Date): number {
  return (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
}

function parseTiers(value: unknown): PaymentTier[] {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item) => ({
      debutMois: numberValue(item?.debutMois) ?? 0,
      mensualite: numberValue(item?.mensualite) ?? 0,
    }))
    .filter((item) => Number.isInteger(item.debutMois) && item.debutMois > 0 && item.mensualite >= 0)
    .sort((a, b) => a.debutMois - b.debutMois);
}

export function isAutomaticLoan(credit: LoanData): boolean {
  const capital = numberValue(credit["capitalInitial"]);
  const duration = numberValue(credit["dureeMois"]);
  return (
    capital !== undefined && capital >= 0 &&
    duration !== undefined && Number.isInteger(duration) && duration > 0 &&
    Boolean(parseMonth(credit["dateDebut"]))
  );
}

/** Jour du prélèvement mensuel (1 à 28). Par défaut le 1er : l'échéance du mois est réputée passée. */
export function debitDay(credit: LoanData): number {
  const day = Math.round(numberValue(credit["jourPrelevement"]) ?? 1);
  return Math.min(28, Math.max(1, day));
}

/** Date du jour au format AAAA-MM-JJ, en heure locale : sert d'horodatage du capital saisi. */
export function todayStamp(at: Date = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}

function parseStamp(value: unknown): { month: Date; day: number } | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(\d{4})-(0[1-9]|1[0-2])(?:-(\d{2}))?/.exec(value.trim());
  if (!match) return undefined;
  return {
    month: new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)),
    day: match[3] ? Math.min(31, Math.max(1, Number(match[3]))) : 1,
  };
}

function localMonth(at: Date): Date {
  return new Date(Date.UTC(at.getFullYear(), at.getMonth(), 1));
}

function paymentForMonth(credit: LoanData, month: number, duration: number): number {
  const tiers = parseTiers(credit["paliers"]);
  if (tiers.length) {
    let active: PaymentTier | undefined;
    for (const tier of tiers) {
      if (tier.debutMois > month) break;
      active = tier;
    }
    return active?.mensualite ?? 0;
  }
  const entered = numberValue(credit["mensualite"]);
  if (entered !== undefined) return Math.max(0, entered);
  const capital = Math.max(0, numberValue(credit["capitalInitial"]) ?? 0);
  const annualRate = numberValue(credit["taux"]) ?? 0;
  return mensualite(capital, annualRate, duration / 12);
}

function automaticSeed(credit: LoanData): ScheduleSeed | undefined {
  if (!isAutomaticLoan(credit)) return undefined;
  const debut = parseMonth(credit["dateDebut"]);
  const duree = Math.floor(numberValue(credit["dureeMois"]) ?? 0);
  if (!debut || duree <= 0) return undefined;

  let startIndex = 1;
  let capital = Math.max(0, numberValue(credit["capitalInitial"]) ?? 0);
  const refDate = parseMonth(credit["refDate"]);
  const refCapital = numberValue(credit["refCapital"]);
  if (refDate && refCapital !== undefined && monthOffset(debut, refDate) >= 0) {
    startIndex = monthOffset(debut, refDate) + 2;
    capital = Math.max(0, refCapital);
  }
  const hasEnteredPayment = numberValue(credit["mensualite"]) !== undefined || parseTiers(credit["paliers"]).length > 0;
  return {
    debut,
    duree,
    startIndex,
    capital,
    payment: (month) => paymentForMonth(credit, month, duree),
    estimated: !hasEnteredPayment,
    manual: false,
  };
}

/**
 * Mois de dernière échéance d'un crédit manuel, saisi librement :
 * « 2045-06 », « 06/2045 » ou « 2045 » (décembre retenu par défaut).
 */
function parseEndMonth(value: unknown): Date | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  const iso = parseMonth(text);
  if (iso) return iso;
  const slash = /^(0?[1-9]|1[0-2])\/(\d{4})$/.exec(text);
  if (slash) return new Date(Date.UTC(Number(slash[2]), Number(slash[1]) - 1, 1));
  const year = /^(\d{4})$/.exec(text);
  if (year) return new Date(Date.UTC(Number(year[1]), 11, 1));
  return undefined;
}

/** Nombre d'échéances pour solder `capital` avec un paiement fixe ; undefined si le paiement ne couvre pas les intérêts. */
function payoffMonths(capital: number, annualRate: number, payment: number): number | undefined {
  const rate = annualRate / 100 / 12;
  let balance = capital;
  for (let month = 1; month <= MAX_MONTHS; month++) {
    const interest = balance * rate;
    if (payment <= interest) return undefined;
    balance -= payment - interest;
    if (balance <= 0.005) return month;
  }
  return undefined;
}

/**
 * Crédit saisi à la main : le capital restant est daté (`capitalRestantDate`),
 * puis amorti à chaque prélèvement avec la mensualité saisie, ou estimée
 * depuis le taux et la durée restante. Sans date de saisie (anciennes
 * données), le capital est réputé dû aujourd'hui.
 */
function manualSeed(credit: LoanData, at: Date): ScheduleSeed | undefined {
  const capital = Math.max(0, numberValue(credit["capitalRestant"]) ?? 0);
  const stamp = parseStamp(credit["capitalRestantDate"]) ?? { month: localMonth(at), day: at.getDate() };
  const debut = stamp.day < debitDay(credit) ? stamp.month : addMonths(stamp.month, 1);
  const rate = numberValue(credit["taux"]) ?? 0;

  const enteredDuration = numberValue(credit["dureeRestante"]);
  const end = parseEndMonth(credit["dateFin"]);
  const months = enteredDuration !== undefined && enteredDuration > 0
    ? Math.round(enteredDuration)
    : end && monthOffset(debut, end) >= 0
      ? monthOffset(debut, end) + 1
      : undefined;

  const entered = numberValue(credit["mensualite"]);
  if (entered !== undefined) {
    const payment = Math.max(0, entered);
    const duree = months ?? payoffMonths(capital, rate, payment) ?? MAX_MONTHS;
    return { debut, duree, startIndex: 1, capital, payment: () => payment, estimated: false, manual: true };
  }
  if (!months) return undefined;
  const payment = mensualite(capital, rate, months / 12);
  return { debut, duree: months, startIndex: 1, capital, payment: () => payment, estimated: true, manual: true };
}

function seedFor(credit: LoanData, at: Date): ScheduleSeed | undefined {
  return isAutomaticLoan(credit) ? automaticSeed(credit) : manualSeed(credit, at);
}

function maxMonth(until: Date | string | number | undefined, seed: ScheduleSeed): number {
  if (until === undefined) return seed.duree;
  if (typeof until === "number") return Math.min(seed.duree, Math.floor(until));
  const date = until instanceof Date ? localMonth(until) : parseMonth(until);
  if (!date || date < seed.debut) return 0;
  return Math.min(seed.duree, monthOffset(seed.debut, date) + 1);
}

function scheduleFromSeed(seed: ScheduleSeed, annualRate: number, through: number): LoanScheduleRow[] {
  if (seed.capital <= 0 || seed.startIndex > seed.duree || through < seed.startIndex) return [];
  const monthlyRate = annualRate / 100 / 12;
  const rows: LoanScheduleRow[] = [];
  let balance = seed.capital;
  for (let month = seed.startIndex; month <= through && balance > 0.005; month++) {
    const interest = balance * monthlyRate;
    const payment = Math.min(seed.payment(month), balance + interest);
    const principal = Math.min(payment - interest, balance);
    balance = Math.max(0, balance - principal);
    if (balance < 0.005) balance = 0;
    rows.push({
      mois: month,
      date: monthKey(addMonths(seed.debut, month - 1)),
      echeance: payment,
      interets: interest,
      capital: principal,
      restant: balance,
    });
  }
  return rows;
}

/**
 * Échéancier mensuel : intérêts et capital de chaque prélèvement.
 * Crédits automatiques depuis leur début (ou leur reprise sur relevé),
 * crédits manuels depuis la date de saisie du capital restant.
 */
export function buildSchedule(credit: LoanData, until?: Date | string | number, at: Date = new Date()): LoanScheduleRow[] {
  const seed = seedFor(credit, at);
  if (!seed) return [];
  return scheduleFromSeed(seed, numberValue(credit["taux"]) ?? 0, maxMonth(until, seed));
}

/** Dernière échéance prélevée à la date `at`, selon le jour de prélèvement. */
function paidThrough(seed: ScheduleSeed, credit: LoanData, at: Date): number {
  const calendarIndex = monthOffset(seed.debut, localMonth(at)) + 1;
  return at.getDate() < debitDay(credit) ? calendarIndex - 1 : calendarIndex;
}

/** Encours à une date donnée, une fois passés les prélèvements échus. */
export function remainingCapital(credit: LoanData, at: Date = new Date()): number {
  const seed = seedFor(credit, at);
  if (!seed) return Math.max(0, numberValue(credit["capitalRestant"]) ?? 0);
  if (seed.capital <= 0 || seed.startIndex > seed.duree) return 0;
  const through = paidThrough(seed, credit, at);
  if (through < seed.startIndex) return seed.capital;
  const rows = scheduleFromSeed(seed, numberValue(credit["taux"]) ?? 0, Math.min(seed.duree, through));
  return rows.length ? rows[rows.length - 1]!.restant : seed.capital;
}

/** Résumé du crédit à la date `at` (aujourd'hui par défaut). */
export function loanSummary(credit: LoanData, at: Date = new Date()): LoanSummary {
  const capitalInitial = Math.max(0, numberValue(credit["capitalInitial"]) ?? 0);
  const dateCapital = typeof credit["capitalRestantDate"] === "string" ? credit["capitalRestantDate"] : null;
  const insurance = Math.max(0, numberValue(credit["assuranceMensuelle"]) ?? 0);
  const seed = seedFor(credit, at);

  if (!seed) {
    // Crédit manuel sans mensualité ni durée : rien à amortir, coût mensuel inconnu.
    const restant = Math.max(0, numberValue(credit["capitalRestant"]) ?? 0);
    return {
      restant,
      pctRembourse: capitalInitial > 0 ? Math.max(0, Math.min(100, ((capitalInitial - restant) / capitalInitial) * 100)) : 0,
      dateFin: typeof credit["dateFin"] === "string" ? credit["dateFin"] : null,
      interetsRestants: 0,
      mensualiteActuelle: 0,
      interetsMois: 0,
      capitalMois: 0,
      prochainPrelevement: null,
      echeancesRestantes: 0,
      assuranceRestante: 0,
      soldeNonAmorti: 0,
      mensualiteEstimee: false,
      mensualiteManquante: restant > 0,
      assuranceMensuelle: restant > 0 ? insurance : 0,
      dateCapital,
    };
  }

  const rows = scheduleFromSeed(seed, numberValue(credit["taux"]) ?? 0, seed.duree);
  const through = paidThrough(seed, credit, at);
  const paid = rows.filter((row) => row.mois <= through);
  const future = rows.filter((row) => row.mois > through);
  const restant = seed.capital <= 0 || seed.startIndex > seed.duree
    ? 0
    : paid.length ? paid[paid.length - 1]!.restant : seed.capital;

  // Échéance qui pèse sur le budget du mois. Juste après une saisie ou
  // une reprise, l'échéance du mois peut précéder l'échéancier : on
  // retient alors la prochaine, le crédit étant bien en cours.
  const calendarIndex = monthOffset(seed.debut, localMonth(at)) + 1;
  const budgetRow = rows.find((row) => row.mois === calendarIndex)
    ?? (restant > 0 && (calendarIndex >= 1 || seed.manual) ? future[0] : undefined);
  const next = future[0];
  const last = rows.at(-1);
  const assuranceMensuelle = restant > 0 ? insurance : 0;

  return {
    restant,
    pctRembourse: capitalInitial > 0 ? Math.max(0, Math.min(100, ((capitalInitial - restant) / capitalInitial) * 100)) : 0,
    dateFin: last?.date ?? (seed.manual ? null : monthKey(addMonths(seed.debut, seed.duree - 1))),
    interetsRestants: future.reduce((sum, row) => sum + row.interets, 0),
    mensualiteActuelle: budgetRow?.echeance ?? 0,
    interetsMois: budgetRow?.interets ?? 0,
    capitalMois: budgetRow?.capital ?? 0,
    prochainPrelevement: next
      ? { date: next.date, jour: debitDay(credit), echeance: next.echeance, interets: next.interets, capital: next.capital }
      : null,
    echeancesRestantes: future.length,
    assuranceRestante: insurance * future.length,
    soldeNonAmorti: last && last.restant > 0.5 ? last.restant : 0,
    mensualiteEstimee: seed.estimated && (budgetRow?.echeance ?? 0) > 0,
    mensualiteManquante: false,
    assuranceMensuelle,
    dateCapital,
  };
}

/** Coût mensuel réel du crédit : échéance du mois + assurance emprunteur. */
export function loanMonthlyCost(credit: LoanData, at: Date = new Date()): number {
  const summary = loanSummary(credit, at);
  return summary.mensualiteActuelle + summary.assuranceMensuelle;
}

/**
 * Anciens crédits manuels sans date de saisie du capital : on retient la
 * date de dernière modification, pour que les prélèvements suivants
 * l'amortissent. Renvoie null si rien n'est à migrer.
 */
export function stampLegacyManualCredits<T extends { type: string; data: Record<string, unknown>; updatedAt?: string; createdAt?: string }>(
  assets: T[],
): T[] | null {
  let changed = false;
  const next = assets.map((asset) => {
    if (asset.type !== "credit" || isAutomaticLoan(asset.data) || asset.data["capitalRestantDate"]) return asset;
    if ((numberValue(asset.data["capitalRestant"]) ?? 0) <= 0) return asset;
    const when = (asset.updatedAt || asset.createdAt || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(when)) return asset;
    changed = true;
    return { ...asset, data: { ...asset.data, capitalRestantDate: when } };
  });
  return changed ? next : null;
}
