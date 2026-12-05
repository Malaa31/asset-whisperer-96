import { assetValue } from "./calc";
import { diversificationFactor } from "./diversification";
import { suitabilityFactor } from "./riskMatrix";
import { isSingleStock, regionSplit, sectorSplit } from "./classify";
import { bufferStatus, horizonEquityCap, isDestination, type BufferStatus } from "./plan";
import { requiredReturn } from "./plan";
import {
  BASE_BUDGET,
  MAX_EM,
  MAX_ZONE,
  MAX_PLAN_MESSAGES,
  MIN_TICKET,
  SIGNAL_REDUCE,
  SIGNAL_REINFORCE,
  SRRI_CAP,
  ZONE_BASE,
} from "./policy";
import type { Analysis } from "./signals";
import type { Asset, Goal, Profile, RiskProfile } from "./types";

/**
 * Moteur du plan de versement mensuel.
 *
 * Il ne connaît aucun actif par son nom : il consomme les métriques
 * déjà calculées — volatilité, pire baisse, échelle réglementaire,
 * signal composite, composition géographique — et raisonne en
 * expositions. Un ETF monde compte donc partiellement dans chaque zone
 * qu'il contient, faute de quoi un portefeuille monde plus S&P 500
 * paraîtrait diversifié alors qu'il est massivement américain.
 *
 * L'enchaînement est fixe et aucune étape ne peut être sautée :
 *   profil → budget de risque → allocation cible → écart au réel
 *   → inclinaison par les signaux → contraintes dures → arrondis.
 */

// ─────────────────────────────────────────────────────────────────────
// 1. Budget de risque
// ─────────────────────────────────────────────────────────────────────

export interface RiskBudget {
  /** Volatilité de portefeuille visée, en pourcentage. */
  sigmaTarget: number;
  /** Pire baisse tolérée, en pourcentage. */
  ddTolerance: number;
  /** Horizon retenu, en années, si l'âge est connu. */
  horizon?: number;
}

/**
 * Budget de risque déduit du profil, modulé par l'horizon quand l'âge
 * est renseigné : un horizon long permet d'absorber davantage de
 * variations. Sans âge, aucune modulation n'est appliquée plutôt que
 * d'inventer une durée.
 */
export function riskBudgetFromProfile(profile: Profile | null): RiskBudget {
  const risk = profile?.riskProfile ?? "equilibre";
  const base = BASE_BUDGET[risk] ?? BASE_BUDGET.equilibre;
  const age = Number(profile?.age ?? 0);
  if (!age || age <= 0 || age >= 100) {
    return { sigmaTarget: base.sigma, ddTolerance: base.dd };
  }
  const horizon = Math.max(5, 65 - age);
  const factor = Math.min(1.2, 0.7 + horizon / 50);
  return { sigmaTarget: base.sigma * factor, ddTolerance: base.dd, horizon };
}

// ─────────────────────────────────────────────────────────────────────
// 2. Expositions agrégées
// ─────────────────────────────────────────────────────────────────────

export interface Exposures {
  byZone: Record<string, number>;
  bySector: Record<string, number>;
  /** Valeur totale servant de dénominateur. */
  total: number;
}

/**
 * Part actions d'une ligne, en euros. Pour une assurance vie, seules les
 * unités de compte sont exposées aux marchés : compter le fonds euros
 * comme un ETF Monde gonflait la poche actions du contrat entier.
 */
export function equityValue(a: Asset): number {
  // Une crypto n'appartient à aucune zone : la ranger en « autres pays
  // développés » faussait la cible géographique et, par sa volatilité,
  // poussait une part du versement vers le fonds euros.
  if (a.type === "crypto") return 0;
  if (a.type === "av") return Math.max(0, Number(a.data["ucAmount"] ?? 0));
  return Math.max(0, assetValue(a));
}

/** Part sécurisée d'une ligne investie, en euros. */
function safeValue(a: Asset, analyses: Map<string, Analysis>): number {
  if (a.type === "av") return Math.max(0, Number(a.data["fondsEurosAmount"] ?? 0));
  return classifyPocket(a, analyses) === "defensive" ? Math.max(0, assetValue(a)) : 0;
}

/** Expositions en transparence, en parts de la valeur totale. */
export function aggregateExposures(
  portfolio: Asset[],
  realSectors?: Map<string, Partial<Record<string, number>>>,
): Exposures {
  const byZone: Record<string, number> = {};
  const bySector: Record<string, number> = {};
  let total = 0;

  for (const a of portfolio) {
    const v = equityValue(a);
    if (v <= 0) continue;
    const zones = regionSplit(a);
    const sectors = sectorSplit(a, realSectors as never);
    if (!Object.keys(zones).length && !Object.keys(sectors).length) continue;
    total += v;
    for (const [z, w] of Object.entries(zones)) byZone[z] = (byZone[z] ?? 0) + v * (w ?? 0);
    for (const [s, w] of Object.entries(sectors)) bySector[s] = (bySector[s] ?? 0) + v * (w ?? 0);
  }

  if (total > 0) {
    for (const k of Object.keys(byZone)) byZone[k] = byZone[k]! / total;
    for (const k of Object.keys(bySector)) bySector[k] = bySector[k]! / total;
  }
  return { byZone, bySector, total };
}

// ─────────────────────────────────────────────────────────────────────
// 3. Allocation cible
// ─────────────────────────────────────────────────────────────────────

export interface TargetAllocation {
  /** Part visée en actions, entre 0 et 1. */
  equityShare: number;
  /** Répartition géographique visée à l'intérieur de la poche actions. */
  byZone: Record<string, number>;
  /** Volatilité moyenne des lignes actions détenues, en pourcentage. */
  equitySigma: number;
}

/**
 * Allocation cible.
 *
 * La part actions découle du budget de risque et de la volatilité
 * réellement observée sur les lignes détenues : viser 13 % de
 * volatilité avec des supports à 18 % impose de ne pas être investi à
 * cent pour cent en actions.
 */
export function targetAllocation(
  profile: Profile | null,
  portfolio: Asset[],
  analyses: Map<string, Analysis>,
  /** Horizon de l'objectif actif, en années, quand il est plus court. */
  horizon?: number,
): TargetAllocation {
  const budget = riskBudgetFromProfile(profile);

  const equities = portfolio.filter((a) => equityValue(a) > 0 && Object.keys(regionSplit(a)).length > 0);
  const sigmas = equities
    .map((a) => analyses.get(a.id)?.volatility)
    .filter((v): v is number => typeof v === "number" && v > 0);
  // Sans mesure disponible, une volatilité d'actions de référence.
  // Volatilité de la poche, non moyenne des volatilités : les lignes ne
  // varient pas ensemble, et la moyenne simple surestime le risque, ce
  // qui conduisait à un sous-investissement systématique en actions.
  const weighted = equities
    .map((a) => ({
      weight: equityValue(a),
      risk: analyses.get(a.id)?.volatility ?? 15,
      cls: corrClassOf(a, analyses),
    }))
    .filter((x) => x.weight > 0);
  const equitySigma = weighted.length
    ? portfolioRisk(weighted).value
    : sigmas.length
      ? sigmas.reduce((s, v) => s + v, 0) / sigmas.length
      : 15;

  // Glidepath : une somme attendue à date rapprochée ne se joue pas en
  // bourse. Le plafond d'horizon prime toujours sur le budget de risque.
  const cap = horizon && horizon > 0 ? horizonEquityCap(horizon) / 100 : 1;
  const equityShare = Math.max(0, Math.min(cap, budget.sigmaTarget / equitySigma));
  const sum = Object.values(ZONE_BASE).reduce((s, v) => s + v, 0);
  const byZone = Object.fromEntries(
    Object.entries(ZONE_BASE).map(([z, w]) => [z, w / sum]),
  );
  return { equityShare, byZone, equitySigma };
}

// ─────────────────────────────────────────────────────────────────────
// 4. Objectif et rendement requis
// ─────────────────────────────────────────────────────────────────────

export interface GoalInsight {
  kind: "none" | "reached" | "unrealistic" | "ok" | "incomplete";
  /** Rendement annuel requis, en pourcentage, si calculable et positif. */
  requiredReturn?: number;
  message?: string;
}

/**
 * Rendement requis pour atteindre l'objectif.
 *
 * Il n'est calculé que si l'objectif et l'horizon sont définis. Un
 * rendement négatif signifie que le capital couvre déjà la cible : on
 * le dit en toutes lettres plutôt que d'afficher un pourcentage négatif,
 * qui n'a aucun sens pour l'utilisateur.
 */
export function goalInsight(
  currentCapital: number,
  goal: Goal | null | undefined,
  budget: RiskBudget,
  /** Versement mensuel : sans lui, le rendement requis est surestimé. */
  dca = 0,
): GoalInsight {
  if (!goal?.amount || goal.amount <= 0) return { kind: "none" };
  const horizon = goal.horizon ?? budget.horizon;
  if (!horizon || horizon <= 0) {
    return {
      kind: "incomplete",
      message: "Complétez votre profil et votre horizon pour affiner le plan.",
    };
  }
  if (currentCapital <= 0) return { kind: "ok" };

  // Le rendement requis tient compte des versements à venir : les
  // ignorer conduisait à exiger du portefeuille ce que l'épargne
  // apporte déjà.
  const solved = requiredReturn(currentCapital, dca, { ...goal, horizon });
  if (solved === undefined) {
    return {
      kind: "unrealistic",
      message:
        "L'objectif reste hors d'atteinte à ce niveau de versement. Allongez l'horizon, relevez le versement ou baissez la cible.",
    };
  }
  const required = solved * 100;
  if (required <= 0) {
    return {
      kind: "reached",
      message:
        "Votre capital actuel couvre déjà l'objectif sur l'horizon défini. Vous pouvez réduire le risque ou relever l'objectif.",
    };
  }
  if (required > 10) {
    return {
      kind: "unrealistic",
      requiredReturn: required,
      message: `L'objectif suppose ${required.toFixed(1)} % par an, au-delà de ce qu'un portefeuille diversifié procure durablement. Allongez l'horizon ou augmentez le versement.`,
    };
  }
  return {
    kind: "ok",
    requiredReturn: required,
    message: `${required.toFixed(1)} % par an suffisent pour atteindre l'objectif : inutile de prendre plus de risque que nécessaire.`,
  };
}

// ─────────────────────────────────────────────────────────────────────
// 5. Optimisation et contraintes
// ─────────────────────────────────────────────────────────────────────

export type PlanIntent = "renforcer" | "maintenir" | "alleger";

/**
 * Décomposition d'un montant.
 *
 * Deux blocs, parce que le calcul lui-même en comporte deux : un poids
 * de base additif, puis des coefficients multiplicatifs. Prétendre que
 * quatre termes additifs restituent le montant reviendrait à cacher les
 * coefficients dans la ligne d'arrondi, qui deviendrait illisible.
 */
export interface WeightBreakdown {
  /** Bloc additif. */
  convergence: number;
  signal: number;
  risk: number;
  /** Plancher appliqué quand la somme des trois termes est trop faible. */
  floor: number;
  /** Somme des trois termes, plancher compris. */
  base: number;
  /** Coefficients appliqués ensuite, chacun autour de 1. */
  suitability: number;
  diversification: number;
  core: number;
  /** Poids après coefficients et bornage. */
  final: number;
  /** Part du versement, en pourcentage. */
  share: number;
  /** Montant avant arrondi. */
  gross: number;
  /** Écart d'arrondi, en euros. */
  rounding: number;
}

export interface PlanBreakdown {
  /** Rapprochement de la cible, en euros. */
  convergence: number;
  /** Inclinaison par le signal de marché, en euros. */
  signal: number;
  /** Pénalité de risque, en euros (négative). */
  risk: number;
  /** Ajustement d'arrondi et de frais, en euros. */
  rounding: number;
}

export interface PlanLine {
  assetId: string;
  /** Nom du support. */
  label: string;
  /** Libellé d'action, croisant signal et écart à la cible. */
  action: PlanLabel;
  amount: number;
  weight: number;
  intent: PlanIntent;
  /** Écart à la cible, en points de pourcentage. */
  gap: number;
  breakdown: PlanBreakdown;
  /** Décomposition en deux blocs : poids additif puis coefficients. */
  weights?: WeightBreakdown;
}

export interface Violation {
  code: string;
  message: string;
}

export interface PlanOutcome {
  lines: PlanLine[];
  /** Baisse projetée du portefeuille après versement. */
  projectedDrawdown?: RiskEstimate;
  /** État de la poche défensive. */
  defensive?: DefensiveStatus;
  /** Paires de supports se recouvrant nettement. */
  overlaps?: Array<{ a: string; b: string; rate: number }>;
  /** Concentration géographique des expositions. */
  zoneConcentration?: number;
  violations: Violation[];
  /** État de la réserve de précaution : message clé, jamais une destination. */
  buffer: BufferStatus;
  /** Une phrase disant pourquoi cette répartition. */
  rationale?: string;
  budget: RiskBudget;
  target: TargetAllocation;
  goal: GoalInsight;
  hhi: number;
  warnings: string[];
}

/** Intention autorisée par le signal composite de l'actif. */
export function intentFromSignal(score: number | undefined): PlanIntent {
  if (score === undefined) return "maintenir";
  if (score > SIGNAL_REINFORCE) return "renforcer";
  if (score < SIGNAL_REDUCE) return "alleger";
  return "maintenir";
}

/** Indice de concentration du plan, entre 0 et 1. */
export function herfindahl(lines: Array<{ amount: number }>): number {
  const total = lines.reduce((s, l) => s + l.amount, 0);
  if (total <= 0) return 0;
  return lines.reduce((s, l) => s + (l.amount / total) ** 2, 0);
}

export interface DiversificationImpact {
  hhi: number;
  level: "diversifie" | "modere" | "concentre";
  warnings: string[];
}

/**
 * Effet du plan sur la diversification.
 * On n'empêche jamais un choix : on en montre le coût.
 */
export function diversificationImpact(
  lines: PlanLine[],
  portfolio: Asset[],
  target: TargetAllocation,
  realSectors?: Map<string, Partial<Record<string, number>>>,
): DiversificationImpact {
  const hhi = herfindahl(lines);
  const level = hhi > 0.4 ? "concentre" : hhi > 0.25 ? "modere" : "diversifie";
  const warnings: string[] = [];

  // La concentration se juge sur ce qu'achète le versement, pas sur le
  // nombre de lignes : tout mettre sur un ETF Monde diversifie, tout
  // mettre sur un fonds d'une seule zone concentre.
  const total = lines.reduce((s, l) => s + l.amount, 0);
  const top = [...lines].sort((a, b) => b.amount - a.amount)[0];
  const topAsset = top ? portfolio.find((a) => a.id === top.assetId) : undefined;
  const topZones = topAsset
    ? Object.values(regionSplit(topAsset)).filter((w) => (w ?? 0) > 0.02).length
    : 0;
  if (top && topAsset && total > 0 && top.amount / total > 0.6 && topZones > 0 && topZones < 3) {
    warnings.push(
      `Concentration : ${Math.round((top.amount / total) * 100)} % du versement sur ${top.label}, exposé à ${topZones === 1 ? "une seule zone" : "deux zones"}.`,
    );
  }

  // Exposition projetée après versement, comparée à la cible.
  const after = portfolio.map((a) => {
    const add = lines.find((l) => l.assetId === a.id)?.amount ?? 0;
    return { ...a, data: { ...a.data, __add: add } } as Asset;
  });
  const current = aggregateExposures(portfolio, realSectors);
  const projected = aggregateExposures(after, realSectors);

  for (const [zone, want] of Object.entries(target.byZone)) {
    const now = current.byZone[zone] ?? 0;
    const next = projected.byZone[zone] ?? 0;
    if (want - next > 0.08 && next < now + 0.001) {
      warnings.push(
        `${zone} : ${(next * 100).toFixed(0)} % après versement, contre ${(want * 100).toFixed(0)} % visé.`,
      );
    }
  }
  return { hhi, level, warnings };
}

/**
 * Construit le plan.
 *
 * Chaque montant est décomposé en quatre termes dont la somme égale
 * exactement le montant affiché : convergence vers la cible, inclinaison
 * par le signal, pénalité de risque, ajustement d'arrondi.
 */
// ─────────────────────────────────────────────────────────────────────
// Poches de risque, chevauchement, libellés
// ─────────────────────────────────────────────────────────────────────

export type Pocket = "defensive" | "balanced" | "risky";

// ─────────────────────────────────────────────────────────────────────
// Corrélations et risque de portefeuille
// ─────────────────────────────────────────────────────────────────────

/** Grandes familles servant à la table de corrélations. */
export type CorrClass = "actions-dev" | "actions-em" | "obligataire" | "monetaire";

/**
 * Corrélations forfaitaires entre familles.
 *
 * Valeurs d'ordre de grandeur, tirées du comportement observé des
 * grandes classes. Elles tiennent lieu de mesure tant que les
 * corrélations réelles ne sont pas calculées : mieux vaut une hypothèse
 * explicite qu'une addition naïve des risques, qui les surestime.
 */
const CORRELATION: Record<CorrClass, Partial<Record<CorrClass, number>>> = {
  "actions-dev": { "actions-dev": 0.85, "actions-em": 0.7, obligataire: 0.2, monetaire: 0 },
  "actions-em": { "actions-em": 0.85, "actions-dev": 0.7, obligataire: 0.2, monetaire: 0 },
  obligataire: { obligataire: 0.6, "actions-dev": 0.2, "actions-em": 0.2, monetaire: 0 },
  monetaire: { monetaire: 1, "actions-dev": 0, "actions-em": 0, obligataire: 0 },
};

export function correlationOf(a: CorrClass, b: CorrClass): number {
  if (a === b) return 1;
  return CORRELATION[a]?.[b] ?? 0.5;
}

/** Famille de corrélation d'un actif, déduite de son exposition. */
export function corrClassOf(asset: Asset, analyses?: Map<string, Analysis>): CorrClass {
  const sigma = analyses?.get(asset.id)?.volatility;
  if (typeof sigma === "number" && sigma > 0 && sigma < 3) return "monetaire";
  const split = regionSplit(asset);
  if (!Object.keys(split).length) return "obligataire";
  return (split["Émergents"] ?? 0) > 0.5 ? "actions-em" : "actions-dev";
}

export interface RiskEstimate {
  value: number;
  /** Origine des corrélations employées. */
  method: "forfaitaire" | "mesurée";
}

/**
 * Agrégation d'un risque par la formule de portefeuille.
 *
 * Sert autant à la volatilité qu'à la pire baisse : additionner
 * naïvement les risques de plusieurs lignes surestime le risque total,
 * puisqu'elles ne baissent pas toutes en même temps.
 */
export function portfolioRisk(
  items: Array<{ weight: number; risk: number; cls: CorrClass }>,
): RiskEstimate {
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return { value: 0, method: "forfaitaire" };
  let sum = 0;
  for (const i of items) {
    for (const j of items) {
      const wi = i.weight / total;
      const wj = j.weight / total;
      sum += wi * wj * correlationOf(i.cls, j.cls) * Math.abs(i.risk) * Math.abs(j.risk);
    }
  }
  return { value: Math.sqrt(Math.max(0, sum)), method: "forfaitaire" };
}

/**
 * Poche d'un actif, déduite de sa volatilité et non de son nom ni de son
 * enveloppe. Un fonds euros et un livret réglementaire relèvent de la
 * même poche, quelle que soit l'étiquette commerciale du support.
 */
export function classifyPocket(asset: Asset, analyses?: Map<string, Analysis>): Pocket {
  const measured = analyses?.get(asset.id)?.volatility;
  if (typeof measured === "number" && measured > 0) {
    if (measured < 3) return "defensive";
    return measured < 8 ? "balanced" : "risky";
  }
  // Sans mesure : les supports à capital garanti sont défensifs par
  // construction, les lignes cotées sont risquées.
  if (asset.type === "livret" || asset.type === "cash") return "defensive";
  if (asset.type === "av") {
    const uc = Number(asset.data["ucAmount"] ?? 0);
    const fonds = Number(asset.data["fondsEurosAmount"] ?? 0);
    return uc > fonds ? "risky" : "defensive";
  }
  if (asset.type === "pea" || asset.type === "crypto") return "risky";
  return "balanced";
}

/** Un actif entre-t-il dans le patrimoine financier liquide ? */
export function isFinancial(asset: Asset): boolean {
  return asset.type !== "immo" && asset.type !== "credit" && asset.type !== "autre";
}

export interface DefensiveStatus {
  current: number;
  /** Montant visé après versement, en euros. */
  target: number;
  /** Part visée du patrimoine investi, entre 0 et 1. */
  share: number;
  /** Montant manquant, nul si la poche est déjà couverte. */
  gap: number;
  covered: boolean;
}

/**
 * En deçà de cette part visée, la poche sécurisée relève du bruit
 * d'estimation de la volatilité : on ne fractionne pas le versement pour
 * quelques euros de fonds euros.
 */
const DEFENSIVE_MATERIAL = 0.05;

/** Part du versement réservée à un support sécurisé ajouté à la main. */
const FORCED_DEFENSIVE_SHARE = 0.1;

/**
 * État de la poche défensive.
 *
 * Le patrimoine immobilier et les crédits en sont exclus : ils ne se
 * réallouent pas d'un mois sur l'autre et fausseraient la cible. Le
 * matelas de précaution aussi — livrets et comptes courants : il a sa
 * propre règle (des mois de revenus) et le compter ici le faisait servir
 * deux fois, au point de déclarer couverte une poche sécurisée vide.
 *
 * La cible tient compte de l'horizon de l'objectif (une somme attendue
 * dans trois ans ne se joue pas en bourse) et du versement du mois.
 */
export function defensiveGap(
  portfolio: Asset[],
  profile: Profile | null,
  analyses: Map<string, Analysis>,
  horizon?: number,
  dca = 0,
): DefensiveStatus {
  const invested = portfolio.filter(
    (a) => isFinancial(a) && a.type !== "livret" && a.type !== "cash",
  );
  const total = invested.reduce((s, a) => s + Math.max(0, assetValue(a)), 0);
  const current = invested.reduce((s, a) => s + safeValue(a, analyses), 0);

  const target = targetAllocation(profile, portfolio, analyses, horizon);
  const share = 1 - target.equityShare;
  const wanted = (total + Math.max(0, dca)) * share;
  const gap = Math.max(0, wanted - current);
  return { current, target: wanted, share, gap, covered: current >= wanted };
}

/** Prélèvements sociaux sur les produits de placement. */
const SOCIAL_TAX = 0.172;

/**
 * Rendement net annuel d'un support défensif, en pourcentage.
 * Le taux d'un livret réglementé est déjà net ; celui d'un fonds euros
 * s'entend brut de frais et avant prélèvements sociaux.
 */
export function netYield(asset: Asset): number | undefined {
  const rate = Number(asset.data["taux"] ?? 0);
  if (asset.type === "livret") return rate > 0 ? rate : undefined;
  if (asset.type === "av") {
    const gross = Number(asset.data["fondsEurosRendement"] ?? 0);
    if (gross <= 0) return undefined;
    const fees = Number(asset.data["fraisGestion"] ?? 0.6);
    return (gross - fees) * (1 - SOCIAL_TAX);
  }
  return undefined;
}

/** Exposition réelle, en parts, sur les seules lignes actions. */
export function realExposure(
  portfolio: Asset[],
  realSectors?: Map<string, Partial<Record<string, number>>>,
): Exposures {
  return aggregateExposures(portfolio, realSectors);
}

/**
 * Taux de recouvrement entre deux supports : somme des parts communes
 * zone par zone. Un ETF monde et un ETF américain se recouvrent à
 * hauteur de la part américaine du premier.
 */
export function overlap(a: Asset, b: Asset): number {
  const sa = regionSplit(a);
  const sb = regionSplit(b);
  const zones = new Set([...Object.keys(sa), ...Object.keys(sb)]);
  let common = 0;
  for (const z of zones) {
    const wa = (sa as Record<string, number | undefined>)[z] ?? 0;
    const wb = (sb as Record<string, number | undefined>)[z] ?? 0;
    common += Math.min(wa, wb);
  }
  return common;
}

export function overlapMatrix(assets: Asset[]): number[][] {
  return assets.map((a) => assets.map((b) => (a.id === b.id ? 1 : overlap(a, b))));
}

/**
 * Concentration d'une répartition, entre 0 et 1.
 * Mesurée sur les expositions et non sur le nombre de lignes : quatre
 * supports pointant vers les mêmes marchés ne diversifient rien.
 */
export function concentrationIndex(shares: Record<string, number>): number {
  const total = Object.values(shares).reduce((s, v) => s + v, 0);
  if (total <= 0) return 0;
  return Object.values(shares).reduce((s, v) => s + (v / total) ** 2, 0);
}

export type PlanLabel = "renforcer" | "rattraper" | "maintenir" | "reduire";

export const LABEL_TEXT: Record<PlanLabel, string> = {
  renforcer: "Renforcer",
  rattraper: "Rattraper",
  maintenir: "Maintenir",
  reduire: "Réduire",
};

/**
 * Libellé d'une ligne du plan, croisant le signal de marché et l'écart
 * à l'allocation cible.
 *
 * Un signal favorable ne suffit pas à justifier un renforcement : encore
 * faut-il que la ligne soit réellement sous-pondérée. À l'inverse, un
 * écart important se comble même sans signal, ce que dit « rattraper ».
 * Le score employé est celui de la fiche, jamais recalculé.
 */
export function planLabel(signalScore: number | undefined, gapPoints: number): PlanLabel {
  const s = signalScore ?? 0;
  const under = gapPoints > 3;
  const over = gapPoints < -3;
  if (s > 0.35) return under ? "renforcer" : "maintenir";
  if (s >= -0.15) return under ? "rattraper" : over ? "reduire" : "maintenir";
  return under ? "maintenir" : "reduire";
}

export function optimizePlan(
  portfolio: Asset[],
  analyses: Map<string, Analysis>,
  profile: Profile | null,
  dca: number,
  options: {
    excluded?: string[];
    /** Lignes ajoutées à la main, exemptées du filtre de redondance. */
    included?: string[];
    manual?: Record<string, number>;
    realSectors?: Map<string, Partial<Record<string, number>>>;
    goal?: Goal | null;
  } = {},
): PlanOutcome {
  const { excluded = [], included = [], manual, realSectors, goal } = options;
  const budget = riskBudgetFromProfile(profile);
  const horizon = goal?.horizon ?? budget.horizon;
  const target = targetAllocation(profile, portfolio, analyses, horizon);
  const totalValue = portfolio.reduce((s, a) => s + Math.max(0, assetValue(a)), 0);
  const insight = goalInsight(totalValue, goal, budget, dca);
  const risk = profile?.riskProfile ?? "equilibre";

  const buffer = bufferStatus(portfolio, profile);
  const empty: PlanOutcome = {
    lines: [],
    violations: [],
    buffer,
    budget,
    target,
    goal: insight,
    hhi: 0,
    warnings: [],
  };
  if (dca <= 0) return empty;

  // Un objectif d'enveloppe (« remplir le PEA ») ne finance que cette
  // enveloppe : verser ailleurs ne le rapprocherait pas de sa cible.
  const scope = goal?.kind === "enveloppe" ? goal.scope : undefined;
  const destinations = portfolio.filter(
    (a) =>
      !excluded.includes(a.id) &&
      // Le plan est un plan de placement : immobilier, livrets et
      // comptes courants ne sont pas des destinations de versement.
      isDestination(a) &&
      (!scope || a.type === scope),
  );
  // Poche sécurisée : fonds euros et assimilés. Un contrat d'assurance
  // vie surtout investi en fonds euros y est versé ; surtout en unités de
  // compte, il relève de la poche actions. Jamais les deux à la fois.
  const safeEligible = destinations.filter((a) =>
    a.type === "av"
      ? Number(a.data["fondsEurosAmount"] ?? 0) > 0 && classifyPocket(a, analyses) === "defensive"
      : !Object.keys(regionSplit(a)).length && classifyPocket(a, analyses) === "defensive",
  );
  // Poche actions : les supports exposés à une zone. Une crypto ou une
  // action en direct n'en font partie que si l'utilisateur les ajoute
  // lui-même au plan : le versement automatique va aux fonds diversifiés.
  const eligible = destinations.filter(
    (a) =>
      Object.keys(regionSplit(a)).length > 0 &&
      !safeEligible.includes(a) &&
      ((a.type !== "crypto" && !isSingleStock(a)) || included.includes(a.id)),
  );
  if (!eligible.length && !safeEligible.length) return empty;

  // Part sécurisée du versement : ce qui manque à la poche pour tenir la
  // part visée par le profil et l'horizon de l'objectif. Elle n'est
  // alimentée que si l'écart compte et si un support peut le recevoir.
  const defensive = defensiveGap(portfolio, profile, analyses, horizon, dca);
  const material = defensive.share >= DEFENSIVE_MATERIAL;
  // Le rattrapage est étalé : au plus deux fois la part visée du
  // versement chaque mois, pour ne pas suspendre les achats d'actions
  // pendant des mois au moindre changement d'horizon.
  let safeFlow =
    material && safeEligible.length
      ? Math.round(Math.min(defensive.gap, dca * Math.min(1, 2 * defensive.share)))
      : 0;
  if (safeEligible.some((a) => included.includes(a.id))) {
    safeFlow = Math.max(safeFlow, Math.min(dca, Math.max(MIN_TICKET, Math.round(dca * FORCED_DEFENSIVE_SHARE))));
  }
  if (safeFlow < MIN_TICKET) safeFlow = 0;
  if (!eligible.length || dca - safeFlow < MIN_TICKET) safeFlow = safeEligible.length ? dca : 0;
  const equityDca = dca - safeFlow;
  const safeLines = safeFlowLines(safeEligible, safeFlow);
  /**
   * Issue quand la poche actions ne peut rien recevoir : si une part
   * sécurisée était prévue, ou s'il n'existe aucun support actions, le
   * sécurisé reçoit tout le versement ; sinon le plan reste vide.
   */
  const finishSafe = (o: PlanOutcome): PlanOutcome => {
    if (!safeEligible.length || (safeFlow <= 0 && eligible.length)) return o;
    const all = safeFlowLines(safeEligible, dca);
    for (const l of all) l.weight = Math.round((l.amount / dca) * 100);
    return {
      ...o,
      lines: all,
      hhi: herfindahl(all),
      defensive,
      rationale: o.rationale ?? safeRationale(dca, defensive, goal?.horizon, risk),
    };
  };
  const safeNote =
    material && defensive.gap >= MIN_TICKET && !safeEligible.length
      ? `${horizonText(goal?.horizon, risk)}vise ${Math.round(defensive.share * 100)} % en sécurisé, mais aucune ligne sécurisée (fonds euros) ne peut le recevoir : tout le versement va en actions.`
      : undefined;

  // Répartition manuelle : elle prime, mais les contrôles s'appliquent.
  if (manual && Object.values(manual).some((v) => v > 0)) {
    const chosen = [...eligible, ...safeEligible].filter((a) => (manual[a.id] ?? 0) > 0);
    const sum = chosen.reduce((s, a) => s + (manual[a.id] ?? 0), 0);
    if (chosen.length && sum > 0) {
      const lines = chosen.map((a) => {
        const amount = Math.round((dca * (manual[a.id] ?? 0)) / sum);
        return {
          assetId: a.id,
          label: String(a.data["name"] ?? "Ligne"),
          amount,
          weight: Math.round((amount / dca) * 100),
          intent: intentFromSignal(analyses.get(a.id)?.composite?.score),
          action: "maintenir" as PlanLabel,
          gap: 0,
          breakdown: { convergence: amount, signal: 0, risk: 0, rounding: 0 },
        };
      });
      // C6 — baisse projetée du portefeuille après versement, comparée à la
  // tolérance du profil. On n'empêche jamais le versement : un
  // dépassement provient le plus souvent du portefeuille existant, que
  // le plan ne peut pas corriger à lui seul.
  const afterItems = portfolio
    .map((a) => {
      const add = lines.find((l) => l.assetId === a.id)?.amount ?? 0;
      const weight = Math.max(0, assetValue(a)) + add;
      const dd = analyses.get(a.id)?.maxDrawdown ?? 0;
      return { weight, risk: dd, cls: corrClassOf(a, analyses) };
    })
    .filter((x) => x.weight > 0 && x.risk !== 0);
  const projectedDrawdown = afterItems.length ? portfolioRisk(afterItems) : undefined;
  const ddViolations: Violation[] = [];
  if (projectedDrawdown && projectedDrawdown.value > budget.ddTolerance) {
    ddViolations.push({
      code: "drawdown_over",
      message: `Baisse projetée de ${projectedDrawdown.value.toFixed(0)} % contre ${budget.ddTolerance} % visés pour ce profil (estimation à corrélations forfaitaires). L'écart vient du portefeuille existant, que ce versement seul ne corrige pas.`,
    });
  }

  const impact = diversificationImpact(lines, portfolio, target, realSectors);
      return {
        ...empty,
        lines,
        hhi: impact.hhi,
        warnings: impact.warnings.slice(0, MAX_PLAN_MESSAGES),
        rationale: "Répartition personnalisée : les montants suivent vos pourcentages.",
      };
    }
  }

  // Sans support actions, tout le versement va au sécurisé.
  if (!eligible.length || equityDca <= 0) {
    return finishSafe({ ...empty, rationale: safeRationale(safeFlow, defensive, goal?.horizon, risk) });
  }

  // ── Écart à la cible, zone par zone, ramené à chaque ligne ──
  const tiltPref = profile?.tiltGeographique ?? "neutre";
  const current = aggregateExposures(portfolio, realSectors);
  // La cible géographique vit à l'intérieur de la poche actions, comme
  // l'exposition mesurée : les deux somment à un. La multiplier par la
  // part actions faisait paraître toutes les zones en excès dès qu'un
  // objectif imposait moins de cent pour cent d'actions, et le moteur
  // renonçait alors à rééquilibrer.
  const zoneTarget = tiltedTarget(target.byZone, tiltPref);
  const scored = eligible.map((a) => {
    const split = regionSplit(a);
    const an = analyses.get(a.id);
    // Écart pondéré : une ligne comble d'autant plus qu'elle est
    // exposée aux zones en retard.
    let gap = 0;
    for (const [zone, w] of Object.entries(split)) {
      const want = zoneTarget[zone] ?? 0;
      const now = current.byZone[zone] ?? 0;
      gap += (w ?? 0) * (want - now);
    }
    // L'écart est exprimé en points de pourcentage du portefeuille.
    const label = planLabel(an?.composite?.score, gap * 100);
    const intent: PlanIntent =
      label === "renforcer" ? "renforcer" : label === "reduire" ? "alleger" : "maintenir";
    return { asset: a, an, gap, intent, label, split };
  });

  // Une ligne en signal d'allègement ne reçoit rien, sauf si elle est
  // nettement sous-pondérée : on ne creuse pas un trou existant.
  // Seul un signal franchement négatif écarte une ligne. Un libellé
  // « réduire » né d'un simple excès de pondération la déprioriser suffit :
  // l'exclure viderait le plan d'un portefeuille pourtant investissable.
  const violationsPre: Violation[] = [];
  // Lignes écartées ce mois-ci, pour un message unique qui dit pourquoi.
  const twinNames: string[] = [];
  const overNames: string[] = [];
  let candidates = scored.filter(
    (c) => included.includes(c.asset.id) || (c.an?.composite?.score ?? 0) >= -0.15 || c.gap > 0.05,
  );

  // En l'absence d'inclinaison assumée, une seule ligne est financée par
  // zone : alimenter un fonds monde et un fonds américain revient à
  // surpondérer les États-Unis sans le décider. Entre deux supports qui
  // se recouvrent largement, on garde le plus large — celui qui couvre
  // le plus de zones —, et à couverture égale le moins chargé en frais.
  const tilt = profile?.tiltGeographique ?? "neutre";
  if (tilt === "neutre" && candidates.length > 1) {
    const dropped: string[] = [];
    const kept: typeof candidates = [];
    for (const c of [...candidates].sort(
      (a, b) => Object.keys(b.split).length - Object.keys(a.split).length,
    )) {
      // Une ligne ajoutée à la main est toujours conservée : le moteur
      // recalcule alors la répartition autour d'elle plutôt que de la
      // refuser. L'utilisateur assume l'inclinaison, le modèle en tire
      // les conséquences sur les autres lignes.
      const forced = included.includes(c.asset.id);
      const twin = forced ? undefined : kept.find((k) => overlap(k.asset, c.asset) > 0.6);
      if (twin) {
        dropped.push(String(c.asset.data["name"] ?? ""));
        continue;
      }
      kept.push(c);
    }
    if (dropped.length) {
      candidates = kept;
      twinNames.push(...dropped);
      violationsPre.push({
        code: "single_vehicle",
        message: `${dropped.join(", ")} : déjà couvert par un support plus large. Sans inclinaison assumée, une seule ligne est financée par zone.`,
      });
    }
  }
  if (!candidates.length) {
    return finishSafe({
      ...empty,
      violations: [
        { code: "no_candidate", message: "Toutes vos lignes sont en signal d'allègement." },
      ],
    });
  }

  const violations: Violation[] = [...violationsPre];

  // Quand aucune zone n'est en retard — un portefeuille déjà conforme à
  // sa cible —, le versement suit simplement l'allocation visée plutôt
  // que de se répartir à parts égales, ce qui diluerait le cœur du
  // portefeuille au profit des satellites.
  const anyGap = candidates.some((c) => c.gap > 0.005);
  const tiltZone =
    tiltPref === "US"
      ? "États-Unis"
      : tiltPref === "Europe"
        ? "Europe"
        : tiltPref === "EM"
          ? "Émergents"
          : null;

  const targetWeightOf = (
    split: Record<string, number | undefined>,
    isSatellite: boolean,
  ): number => {
    // Un satellite mono-zone d'une zone déjà couverte par un support
    // large ne reçoit que le supplément voulu par l'inclinaison, jamais
    // la cible entière : sinon il prendrait la place du cœur.
    if (isSatellite && tiltZone) return (target.byZone[tiltZone] ?? 0) * 0.25;
    let w = 0;
    for (const [zone, part] of Object.entries(split)) {
      w += (part ?? 0) * (target.byZone[zone] ?? 0);
    }
    return w;
  };

  // Rééquilibrage par les flux : quand une ligne comble un retard, celles
  // dont les zones sont déjà au-dessus de leur cible ne reçoivent rien ce
  // mois-ci. Un plancher uniforme leur donnait jusqu'à un sixième du
  // versement chacune, ce qui creusait l'excès au lieu de le résorber.
  if (anyGap) {
    const over = candidates.filter((c) => c.gap <= 0 && !included.includes(c.asset.id));
    if (over.length && over.length < candidates.length) {
      candidates = candidates.filter((c) => !over.includes(c));
      overNames.push(...over.map((c) => String(c.asset.data["name"] ?? "")));
      violations.push({
        code: "over_target",
        message: `${over.map((c) => String(c.asset.data["name"] ?? "")).join(", ")} : déjà au-dessus de la cible, rien ce mois-ci. Le versement va aux lignes qui rapprochent de la cible.`,
      });
    }
  }
  // Une ligne ajoutée à la main reçoit au moins l'écart moyen des lignes
  // en retard : le plan se recalcule autour d'elle au lieu de la réduire
  // à une miette aussitôt reportée.
  const behindGaps = candidates.filter((c) => c.gap > 0).map((c) => c.gap);
  const meanBehind = behindGaps.length ? behindGaps.reduce((s, g) => s + g, 0) / behindGaps.length : 0;

  // ── Poids bruts : convergence, signal, pénalité de risque ──
  const raw = candidates.map((c) => {
    const split = c.split as Record<string, number | undefined>;
    // Satellite : concentré sur la zone inclinée, alors qu'un support
    // plus large la couvre déjà.
    const isSatellite =
      tiltZone !== null &&
      (split[tiltZone] ?? 0) > 0.8 &&
      candidates.some((o) => o !== c && Object.keys(o.split).length >= 3);
    const forced = included.includes(c.asset.id);
    const convergence = anyGap
      ? Math.max(0, c.gap, forced ? meanBehind : 0)
      : targetWeightOf(split, isSatellite);
    const signalScore = c.an?.composite?.score ?? 0;
    // Une intention de maintien n'autorise pas de surpondération : le
    // signal ne peut alors que réduire, jamais augmenter.
    const signalBoost =
      c.intent === "renforcer" ? Math.max(0, signalScore) * 0.25 : Math.min(0, signalScore) * 0.25;
    const sigma = c.an?.volatility ?? target.equitySigma;
    // Au-delà du budget de risque, la ligne est pénalisée
    // proportionnellement à son excès de volatilité.
    const penalty = sigma > budget.sigmaTarget ? -((sigma - budget.sigmaTarget) / 100) * 0.5 : 0;
    // Bloc additif : le poids de base.
    // Le plancher reste à l'échelle des écarts, exprimés en fractions du
    // portefeuille : un point de pourcentage valait souvent le tiers de
    // l'écart de la ligne principale.
    const base = Math.max(anyGap ? convergence * 0.25 + 0.0005 : 0.01, convergence + signalBoost + penalty);
    // Bloc multiplicatif : adéquation au profil, effet sur la
    // diversification, ancrage du cœur de portefeuille.
    const suitability = suitabilityFactor(c.asset, risk);
    const diversification = diversificationFactor(c.asset, portfolio, realSectors);
    const zones = Object.values(c.split).filter((w) => (w ?? 0) > 0.02).length;
    const core = zones >= 4 ? 1.5 : zones === 3 ? 1.25 : 1;
    const weight = Math.min(2, Math.max(0.01, base * suitability * diversification * core));
    return {
      ...c,
      convergence,
      signalBoost,
      penalty,
      base,
      suitability,
      diversification,
      core,
      weight,
    };
  });

  const weights = new Map(raw.map((r) => [r.asset.id, r.weight]));

  // ── Contraintes dures ──
  const applyCap = (
    predicate: (r: (typeof raw)[number]) => boolean,
    cap: number,
    code: string,
    message: string,
  ) => {
    const total = [...weights.values()].reduce((s, w) => s + w, 0);
    if (total <= 0) return;
    // Quand toutes les lignes sont concernées, réduire chacune du même
    // facteur ne change rien : annoncer un plafond serait faux. La baisse
    // projetée, plus loin, dit alors ce qu'il en est du risque. Un
    // plafond nul, lui, reste une interdiction.
    if (cap > 0 && raw.every(predicate)) return;
    const share = raw.filter(predicate).reduce((s, r) => s + (weights.get(r.asset.id) ?? 0), 0) / total;
    if (share <= cap) return;
    violations.push({ code, message });
    const factor = cap / share;
    for (const r of raw.filter(predicate)) {
      weights.set(r.asset.id, (weights.get(r.asset.id) ?? 0) * factor);
    }
  };

  // C1 — plafond des supports les plus risqués selon le profil.
  const srriCap = SRRI_CAP[risk] ?? 0.15;
  applyCap(
    (r) => (r.an?.srri ?? 0) >= 6,
    srriCap,
    "srri_cap",
    srriCap === 0
      ? "Profil prudent : les supports les plus risqués sont écartés du versement."
      : `Profil ${risk} : les supports les plus risqués sont limités à ${Math.round(srriCap * 100)} % du versement.`,
  );

  // C2 — plafond par zone, et limite spécifique aux émergents.
  applyCap(
    (r) => (r.split["Émergents"] ?? 0) > 0.5,
    MAX_EM,
    "em_cap",
    `Émergents plafonnés à ${Math.round(MAX_EM * 100)} % du versement.`,
  );
  for (const zone of Object.keys(ZONE_BASE)) {
    applyCap(
      (r) => ((r.split as Record<string, number | undefined>)[zone] ?? 0) > 0.8,
      MAX_ZONE,
      `zone_cap:${zone}`,
      `${zone} plafonné à ${Math.round(MAX_ZONE * 100)} % du versement.`,
    );
  }

  // ── Montants, minimum par ligne, arrondis ──
  const totalWeight = [...weights.values()].reduce((s, w) => s + w, 0);
  if (totalWeight <= 0) return finishSafe({ ...empty, violations });

  let draft = raw
    .map((r) => ({ r, amount: (equityDca * (weights.get(r.asset.id) ?? 0)) / totalWeight }))
    .sort((a, b) => b.amount - a.amount);

  // Les miettes sont reportées sur la ligne la plus sous-pondérée.
  const kept = draft.filter((d) => d.amount >= MIN_TICKET);
  if (kept.length) {
    const dropped = draft.filter((d) => d.amount < MIN_TICKET);
    if (dropped.length) {
      const spill = dropped.reduce((s, d) => s + d.amount, 0);
      const receiver = [...kept].sort((a, b) => b.r.convergence - a.r.convergence)[0]!;
      receiver.amount += spill;
      violations.push({
        code: "min_ticket",
        message: `${dropped.length} ligne${dropped.length > 1 ? "s" : ""} sous ${MIN_TICKET} € reportée${dropped.length > 1 ? "s" : ""} : les frais d'ordre y dépasseraient un pour cent.`,
      });
    }
    draft = kept;
  }

  const lines: PlanLine[] = draft.map((d) => {
    // Sans écart à combler, le versement entretient la cible : parler de
    // réduction serait trompeur puisqu'on continue d'acheter.
    const action: PlanLabel = anyGap ? d.r.label : d.r.label === "reduire" ? "maintenir" : d.r.label;
    const exact = d.amount;
    const amount = Math.round(exact);
    const scale = totalWeight > 0 ? equityDca / totalWeight : 0;
    // Décomposition : chaque terme est ramené à l'échelle des montants,
    // l'arrondi absorbant l'écart pour que la somme soit exacte.
    const convergence = Math.round(d.r.convergence * scale);
    const signal = Math.round(d.r.signalBoost * scale);
    const riskPart = Math.round(d.r.penalty * scale);
    return {
      assetId: d.r.asset.id,
      label: String(d.r.asset.data["name"] ?? "Ligne"),
      amount,
      weight: 0,
      intent: d.r.intent,
      action,
      gap: d.r.gap * 100,
      weights: {
        convergence: d.r.convergence,
        signal: d.r.signalBoost,
        risk: d.r.penalty,
        // Rendu explicite : sans lui, le bloc additif ne restituerait pas
        // le poids de base dès que la somme tombe sous le plancher.
        floor: d.r.base - (d.r.convergence + d.r.signalBoost + d.r.penalty),
        base: d.r.base,
        suitability: d.r.suitability,
        diversification: d.r.diversification,
        core: d.r.core,
        final: d.r.weight,
        share: totalWeight > 0 ? (d.r.weight / totalWeight) * 100 : 0,
        gross: exact,
        rounding: amount - exact,
      },
      breakdown: {
        convergence,
        signal,
        risk: riskPart,
        rounding: amount - convergence - signal - riskPart,
      },
    };
  });

  // Le total doit retomber exactement sur la part actions du versement.
  const sum = lines.reduce((s, l) => s + l.amount, 0);
  if (lines[0] && sum !== equityDca) {
    const delta = equityDca - sum;
    lines[0].amount += delta;
    lines[0].breakdown.rounding += delta;
  }
  lines.push(...safeLines);
  for (const l of lines) l.weight = Math.round((l.amount / dca) * 100);

  // Chevauchements entre supports réellement alimentés : deux ETF qui se
  // recouvrent largement ne diversifient pas, ils inclinent.
  const funded = lines.map((l) => portfolio.find((a) => a.id === l.assetId)).filter(Boolean) as Asset[];
  const overlaps: Array<{ a: string; b: string; rate: number }> = [];
  for (let i = 0; i < funded.length; i++) {
    for (let j = i + 1; j < funded.length; j++) {
      const rate = overlap(funded[i]!, funded[j]!);
      if (rate > 0.3) {
        overlaps.push({
          a: String(funded[i]!.data["name"] ?? ""),
          b: String(funded[j]!.data["name"] ?? ""),
          rate,
        });
      }
    }
  }

  const exposure = realExposure(portfolio, realSectors);
  const zoneConcentration = concentrationIndex(exposure.byZone);

  // C6 — baisse projetée du portefeuille après versement, comparée à la
  // tolérance du profil. On n'empêche jamais le versement : un
  // dépassement provient le plus souvent du portefeuille existant, que
  // le plan ne peut pas corriger à lui seul.
  const afterItems = portfolio
    .map((a) => {
      const add = lines.find((l) => l.assetId === a.id)?.amount ?? 0;
      const weight = Math.max(0, assetValue(a)) + add;
      const dd = analyses.get(a.id)?.maxDrawdown ?? 0;
      return { weight, risk: dd, cls: corrClassOf(a, analyses) };
    })
    .filter((x) => x.weight > 0 && x.risk !== 0);
  const projectedDrawdown = afterItems.length ? portfolioRisk(afterItems) : undefined;
  if (projectedDrawdown && projectedDrawdown.value > budget.ddTolerance) {
    violations.push({
      code: "drawdown_over",
      message: `Baisse projetée de ${projectedDrawdown.value.toFixed(0)} % contre ${budget.ddTolerance} % visés pour ce profil (estimation à corrélations forfaitaires). L'écart vient du portefeuille existant, que ce versement seul ne corrige pas.`,
    });
  }

  const impact = diversificationImpact(lines, portfolio, target, realSectors);
  const extraWarnings = [...impact.warnings];
  if (safeNote) extraWarnings.unshift(safeNote);
  for (const o of overlaps) {
    extraWarnings.push(
      `${o.a} et ${o.b} se recouvrent à ${Math.round(o.rate * 100)} % : les alimenter tous deux surpondère une zone plutôt que de diversifier.`,
    );
  }
  if (zoneConcentration > 0.35) {
    const top = Object.entries(exposure.byZone).sort((a, b) => b[1] - a[1])[0];
    extraWarnings.push(
      `Concentration géographique élevée (${zoneConcentration.toFixed(2)})${top ? `, portée par ${top[0]}` : ""}.`,
    );
  }

  // Une seule phrase de justification : horizon, cible, et ce que le
  // versement corrige en priorité.
  const behind = Object.entries(zoneTarget)
    .map(([z, w]) => ({ z, gap: w - (exposure.byZone[z] ?? 0) }))
    .sort((a, b) => b.gap - a.gap)[0];
  // La zone citée doit être celle que le versement finance réellement.
  const fundsBehind =
    behind !== undefined &&
    behind.gap > 0.02 &&
    funded.some((a) => ((regionSplit(a) as Record<string, number | undefined>)[behind.z] ?? 0) > 0.3);
  const rationale = [
    `Cible ${Math.round(target.equityShare * 100)} % d'actions${
      horizon ? ` sur un horizon de ${Math.round(horizon)} an${horizon >= 2 ? "s" : ""}` : ""
    }`,
    fundsBehind ? `versement dirigé vers ${behind!.z}, en retard` : "versement réparti à la cible",
    ...(safeFlow > 0 ? [`${safeFlow} € vers le sécurisé`] : []),
  ].join(", ") + ".";

  return {
    lines,
    rationale,
    buffer,
    ...(projectedDrawdown ? { projectedDrawdown } : {}),
    defensive,
    overlaps,
    zoneConcentration,
    violations: byPriority(mergeExclusions(violations, twinNames, overNames)).slice(0, MAX_PLAN_MESSAGES),
    budget,
    target,
    goal: insight,
    hhi: impact.hhi,
    // Trop de messages tue le message : seuls les plus importants
    // restent, les contraintes passant avant les avertissements.
    warnings: extraWarnings.slice(0, Math.max(0, MAX_PLAN_MESSAGES - violations.length)),
  };
}

// ─────────────────────────────────────────────────────────────────────
// Aides du plan : cible inclinée, poche sécurisée
// ─────────────────────────────────────────────────────────────────────

/**
 * Cible géographique, relevée d'un quart sur la zone que l'utilisateur
 * a choisi d'incliner, puis renormalisée pour sommer à un.
 */
/**
 * Ordre d'affichage des contraintes : ce qui touche au risque du
 * portefeuille d'abord, puis ce qui explique qu'une ligne ne reçoive
 * rien, enfin les ajustements de montant.
 */
const VIOLATION_ORDER = [
  "no_candidate",
  "exclusions",
  "drawdown_over",
  "single_vehicle",
  "over_target",
  "srri_cap",
  "em_cap",
  "zone_cap",
  "min_ticket",
];

/**
 * Doublons et lignes déjà en excès réunis en une phrase : deux messages
 * pour dire « rien sur ces lignes » en évinçaient un troisième, plus utile.
 */
function mergeExclusions(list: Violation[], twins: string[], over: string[]): Violation[] {
  if (!twins.length || !over.length) return list;
  const rest = list.filter((v) => v.code !== "single_vehicle" && v.code !== "over_target");
  return [
    {
      code: "exclusions",
      message: `Rien ce mois-ci sur ${twins.join(", ")} (doublon d'un support plus large) ni sur ${over.join(", ")} (déjà au-dessus de la cible) : le versement va aux lignes qui rapprochent de la cible.`,
    },
    ...rest,
  ];
}

function byPriority(list: Violation[]): Violation[] {
  const rank = (v: Violation) => {
    const i = VIOLATION_ORDER.indexOf(v.code.split(":")[0]!);
    return i < 0 ? VIOLATION_ORDER.length : i;
  };
  return [...list].sort((a, b) => rank(a) - rank(b));
}

function tiltedTarget(base: Record<string, number>, tilt: string): Record<string, number> {
  const zone = tilt === "US" ? "États-Unis" : tilt === "Europe" ? "Europe" : tilt === "EM" ? "Émergents" : null;
  if (!zone) return base;
  const boosted = Object.fromEntries(
    Object.entries(base).map(([z, w]) => [z, z === zone ? w * 1.25 : w]),
  );
  const sum = Object.values(boosted).reduce((s, v) => s + v, 0);
  return Object.fromEntries(Object.entries(boosted).map(([z, w]) => [z, sum > 0 ? w / sum : 0]));
}

/** Sujet de la phrase : l'horizon de l'objectif s'il y en a un, sinon le profil. */
function horizonText(goalHorizon: number | undefined, risk: RiskProfile): string {
  return goalHorizon
    ? `Ton objectif à ${Math.round(goalHorizon)} an${goalHorizon >= 2 ? "s" : ""} `
    : `Ton profil ${RISK_WORDS[risk]} `;
}

const RISK_WORDS: Record<RiskProfile, string> = {
  prudent: "prudent",
  equilibre: "équilibré",
  dynamique: "dynamique",
  offensif: "offensif",
};

function safeRationale(flow: number, defensive: DefensiveStatus, goalHorizon: number | undefined, risk: RiskProfile): string {
  return `${horizonText(goalHorizon, risk)}vise ${Math.round(defensive.share * 100)} % en sécurisé : ${flow} € vers le sécurisé.`;
}

/**
 * Lignes de la part sécurisée. Réparties au prorata des encours, sauf
 * si une part tombait sous le minimum d'ordre : tout va alors au
 * support le plus important.
 */
function safeFlowLines(safe: Asset[], flow: number): PlanLine[] {
  if (flow <= 0 || !safe.length) return [];
  const sorted = [...safe].sort((a, b) => assetValue(b) - assetValue(a));
  const total = sorted.reduce((s, a) => s + Math.max(0, assetValue(a)), 0);
  let parts = sorted.map((a) => ({
    a,
    amount: total > 0 ? Math.round((flow * Math.max(0, assetValue(a))) / total) : 0,
  }));
  if (parts.some((p) => p.amount < MIN_TICKET)) parts = [{ a: sorted[0]!, amount: flow }];
  parts[0]!.amount += flow - parts.reduce((s, p) => s + p.amount, 0);
  return parts.map(({ a, amount }) => ({
    assetId: a.id,
    label: String(a.data["name"] ?? "Support sécurisé"),
    action: "rattraper" as PlanLabel,
    amount,
    weight: 0,
    intent: "maintenir" as PlanIntent,
    gap: 0,
    breakdown: { convergence: amount, signal: 0, risk: 0, rounding: 0 },
  }));
}

/** Vérifie qu'aucune contrainte dure n'est violée après construction. */
export function applyHardConstraints(
  outcome: PlanOutcome,
  analyses: Map<string, Analysis>,
  profile: Profile | null,
): { plan: PlanLine[]; violations: Violation[] } {
  const risk = profile?.riskProfile ?? "equilibre";
  const cap = SRRI_CAP[risk] ?? 0.15;
  const total = outcome.lines.reduce((s, l) => s + l.amount, 0);
  const violations = [...outcome.violations];

  if (total > 0) {
    const risky = outcome.lines
      .filter((l) => (analyses.get(l.assetId)?.srri ?? 0) >= 6)
      .reduce((s, l) => s + l.amount, 0);
    if (risky / total > cap + 0.01) {
      violations.push({
        code: "srri_cap_residual",
        message: "La part des supports les plus risqués dépasse encore le plafond du profil.",
      });
    }
    for (const l of outcome.lines) {
      const score = analyses.get(l.assetId)?.composite?.score;
      if (l.intent === "renforcer" && intentFromSignal(score) !== "renforcer") {
        violations.push({
          code: "intent_mismatch",
          message: `${l.label} : le plan et la fiche ne portent pas la même intention.`,
        });
      }
    }
  }
  return { plan: outcome.lines, violations };
}
