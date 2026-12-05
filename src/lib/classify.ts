import { CATALOG } from "./catalog";
import type { Asset } from "./types";

/**
 * Identification de la région et du secteur d'une ligne.
 *
 * Une diversification ne vaut que si chaque support est correctement
 * situé. Trois sources, dans cet ordre : ce que l'utilisateur a saisi,
 * le catalogue interne, puis une déduction à partir du libellé et du
 * ticker. Les indices larges sont éclatés en transparence — un ETF
 * Monde n'est pas « une ligne monde », c'est une répartition.
 */

export const REGIONS = [
  "États-Unis",
  "Europe",
  "Japon",
  "Émergents",
  "Autres dév.",
] as const;
export type Region = (typeof REGIONS)[number];

export const SECTORS = [
  "Technologie",
  "Finance",
  "Santé",
  "Consommation",
  "Industrie",
  "Énergie",
  "Matériaux",
  "Services publics",
  "Immobilier",
  "Diversifié",
] as const;
export type Sector = (typeof SECTORS)[number];

type Split<T extends string> = Partial<Record<T, number>>;

/**
 * Répartitions sectorielles approchées des grands indices, à leur
 * pondération de capitalisation. Ce sont des ordres de grandeur stables
 * d'une année sur l'autre, suffisants pour mesurer une concentration.
 */
const SECTOR_MSCI_WORLD: Split<Sector> = {
  Technologie: 0.26,
  Finance: 0.16,
  Santé: 0.11,
  Consommation: 0.19,
  Industrie: 0.11,
  Énergie: 0.04,
  Matériaux: 0.04,
  "Services publics": 0.03,
  Immobilier: 0.02,
  Diversifié: 0.04,
};

const SECTOR_SP500: Split<Sector> = {
  Technologie: 0.33,
  Finance: 0.13,
  Santé: 0.11,
  Consommation: 0.2,
  Industrie: 0.08,
  Énergie: 0.03,
  Matériaux: 0.02,
  "Services publics": 0.025,
  Immobilier: 0.02,
  Diversifié: 0.035,
};

const SECTOR_EUROPE: Split<Sector> = {
  Technologie: 0.09,
  Finance: 0.21,
  Santé: 0.14,
  Consommation: 0.19,
  Industrie: 0.18,
  Énergie: 0.05,
  Matériaux: 0.06,
  "Services publics": 0.05,
  Immobilier: 0.01,
  Diversifié: 0.02,
};

const SECTOR_EMERGING: Split<Sector> = {
  Technologie: 0.26,
  Finance: 0.22,
  Consommation: 0.17,
  Industrie: 0.07,
  Énergie: 0.05,
  Matériaux: 0.07,
  Santé: 0.04,
  "Services publics": 0.03,
  Immobilier: 0.02,
  Diversifié: 0.07,
};

/**
 * Décomposition du MSCI World, exprimée dans le référentiel de la
 * capitalisation mondiale.
 *
 * La part émergente y figure explicitement à zéro : cet indice n'en
 * contient aucun. L'omettre créait un écart structurel permanent, la
 * zone émergente paraissant éternellement sous-pondérée face à une
 * cible qui, elle, en prévoit onze pour cent.
 */
const REGION_WORLD: Split<Region> = {
  "États-Unis": 0.697,
  Europe: 0.169,
  Japon: 0.067,
  "Autres dév.": 0.067,
  Émergents: 0,
};

/**
 * Motif « mot entier » qui tient compte des lettres accentuées.
 *
 * `\b` ne connaît que l'ASCII : « Émergents » ou « santé » n'y forment pas
 * de mot, et une ligne « Amundi PEA Emergents » passait pour un ETF Monde.
 * Ici une lettre ou un chiffre, accentué ou non, borne le mot ; le pluriel
 * et le féminin restent à la charge de chaque motif.
 */
function word(alternatives: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, "iu");
}

/** Motifs reconnus dans un libellé ou un ticker. */
const PATTERNS: Array<{
  re: RegExp;
  region: Split<Region>;
  sector: Split<Sector>;
}> = [
  {
    re: word(String.raw`msci\s*world|world|monde|acwi|全世界`),
    region: REGION_WORLD,
    sector: SECTOR_MSCI_WORLD,
  },
  {
    re: word(String.raw`s&?p\s*500|sp500|nasdaq|russell|us|usa|am[ée]rique|[ée]tats[- ]unis`),
    region: { "États-Unis": 1 },
    sector: SECTOR_SP500,
  },
  {
    re: word(String.raw`stoxx|euro\s*stoxx|europe|msci\s*europe|cac|dax|ftse`),
    region: { Europe: 1 },
    sector: SECTOR_EUROPE,
  },
  {
    re: word(String.raw`[ée]mergente?s?|emerging|em|asie|asia|chine|china|inde|india|br[ée]sil|latam`),
    region: { Émergents: 1 },
    sector: SECTOR_EMERGING,
  },
  { re: word(String.raw`japon|japan|topix|nikkei`), region: { Japon: 1 }, sector: SECTOR_EUROPE },
  {
    re: word(String.raw`tech|technolog|semi|software|informatique|nasdaq`),
    region: { "États-Unis": 0.8, Europe: 0.15, Japon: 0.05 },
    sector: { Technologie: 1 },
  },
  {
    re: word(String.raw`[ée]nergie|energy|p[ée]trole|oil|gas|gaz`),
    region: { "États-Unis": 0.55, Europe: 0.3, "Autres dév.": 0.15 },
    sector: { Énergie: 1 },
  },
  {
    re: word(String.raw`sant[ée]|health|pharma|biotech|m[ée]dical`),
    region: { "États-Unis": 0.65, Europe: 0.3, Japon: 0.05 },
    sector: { Santé: 1 },
  },
  {
    re: word(String.raw`agricult|agro|food|alimentaire|nutrition`),
    region: { "États-Unis": 0.5, Europe: 0.3, Émergents: 0.2 },
    sector: { Consommation: 1 },
  },
  {
    re: word(String.raw`banque|bank|financ|assur|insurance`),
    region: { "États-Unis": 0.5, Europe: 0.35, Émergents: 0.15 },
    sector: { Finance: 1 },
  },
  {
    re: word(String.raw`immobilier|reit|scpi|opci|foncier`),
    region: { "États-Unis": 0.5, Europe: 0.4, "Autres dév.": 0.1 },
    sector: { Immobilier: 1 },
  },
  {
    re: word(String.raw`or\b|gold|argent m[ée]tal|silver|mine|mati[èe]re|commodit`),
    region: { "Autres dév.": 1 },
    sector: { Matériaux: 1 },
  },
  {
    re: word(String.raw`utilit|services publics|eau|water|electric`),
    region: { "États-Unis": 0.5, Europe: 0.4, Japon: 0.1 },
    sector: { "Services publics": 1 },
  },
];

/** Normalise une répartition pour qu'elle somme à 1. */
function normalize<T extends string>(split: Split<T>): Split<T> {
  const total = Object.values(split).reduce<number>((s, v) => s + (Number(v) || 0), 0);
  if (total <= 0) return {};
  return Object.fromEntries(
    Object.entries(split).map(([k, v]) => [k, (v as number) / total]),
  ) as Split<T>;
}

/** Texte servant à l'identification : libellé, ticker, ISIN, champs saisis. */
function textOf(a: Asset): string {
  return [a.data["name"], a.data["ticker"], a.data["isin"], a.data["sector"], a.data["region"]]
    .filter(Boolean)
    .join(" ");
}

/** Entrée du catalogue correspondant au ticker ou à l'ISIN de la ligne. */
function catalogEntry(a: Asset) {
  const ticker = String(a.data["ticker"] ?? "").toUpperCase();
  const isin = String(a.data["isin"] ?? "").toUpperCase();
  return CATALOG.find(
    (c) => (ticker && c.ticker.toUpperCase() === ticker) || (isin && c.isin?.toUpperCase() === isin),
  );
}

/**
 * Répartition géographique d'une ligne, en parts sommant à 1.
 * Renvoie un objet vide pour un support sans exposition actions.
 */
export function regionSplit(a: Asset): Split<Region> {
  if (a.type === "crypto") return { "Autres dév.": 1 };
  if (a.type === "av") {
    const uc = Number(a.data["ucAmount"] ?? 0);
    return uc > 0 ? normalize(REGION_WORLD) : {};
  }
  if (a.type !== "pea") return {};

  // La région explicitement saisie fait foi, sauf « Monde » qui demande
  // justement à être éclaté.
  const declared = String(a.data["region"] ?? "").trim();
  const exact = REGIONS.find((r) => r.toLowerCase() === declared.toLowerCase());
  if (exact) return { [exact]: 1 } as Split<Region>;
  if (/monde|world/i.test(declared)) return normalize(REGION_WORLD);

  // Le catalogue connaît la zone des supports courants : elle prime sur
  // toute déduction tirée du libellé.
  const entry = catalogEntry(a);
  const listed = REGIONS.find((r) => r.toLowerCase() === (entry?.region ?? "").toLowerCase());
  if (listed) return { [listed]: 1 } as Split<Region>;
  if (entry && /monde|world/i.test(entry.region)) return normalize(REGION_WORLD);

  // Une action en direct est exposée à son pays, pas à un panier : la
  // traiter comme un indice sectoriel mondial la faisait passer pour un
  // doublon d'ETF Monde.
  const country = stockCountry(a);
  if (country) return { [country]: 1 } as Split<Region>;

  const text = `${textOf(a)} ${entry?.region ?? ""} ${entry?.sector ?? ""} ${entry?.name ?? ""}`;
  const hit = PATTERNS.find((p) => p.re.test(text));
  // Sans indice, on suppose une exposition mondiale : c'est le cas le
  // plus fréquent pour un ETF, et cela évite de fausser la mesure.
  return normalize(hit ? hit.region : REGION_WORLD);
}

/** Émetteurs et mots qui signalent un fonds indiciel plutôt qu'une action. */
const FUND_HINT = word(
  String.raw`etf|ucits|tracker|fonds|fund|sicav|fcp|pea|acc|dist|hedged|esg|sri|amundi|lyxor|ishares|xtrackers|spdr|vanguard|invesco|wisdomtree|ossiam|hsbc|franklin|bnp paribas easy|easy|msci|ftse|stoxx|s&?p\s*500|nasdaq|russell|topix|nikkei|index|indice|world|monde|acwi|europe|emerging|[ée]mergente?s?|japon|japan|asie|asia|usa|am[ée]rique`,
);

/**
 * Action détenue en direct, par opposition à un fonds. Le plan ne la
 * finance pas de lui-même : verser chaque mois sur un seul titre irait à
 * l'encontre de la diversification qu'il recherche.
 */
export function isSingleStock(a: Asset): boolean {
  if (a.type !== "pea") return false;
  const entry = catalogEntry(a);
  if (entry) return entry.kind === "action";
  return stockCountry(a) !== undefined;
}

/** Pays de l'Espace économique européen et assimilés, par préfixe d'ISIN. */
const EUROPE_ISIN = /^(FR|DE|NL|BE|LU|IT|ES|PT|IE|AT|FI|DK|SE|NO|GB|CH|PL|GR|CZ|HU)/;

/**
 * Zone d'une action détenue en direct, ou undefined si la ligne
 * ressemble à un fonds.
 *
 * L'ISIN d'une action donne son pays ; celui d'un ETF ne donne que son
 * domicile (Luxembourg, Irlande), d'où l'exclusion préalable des fonds.
 * Faute d'ISIN, une action logée dans un PEA est européenne : seules
 * les sociétés de l'Espace économique européen y sont éligibles.
 */
function stockCountry(a: Asset): Region | undefined {
  if (catalogEntry(a)?.kind === "etf") return undefined;
  if (FUND_HINT.test(textOf(a))) return undefined;
  const isin = String(a.data["isin"] ?? "").trim().toUpperCase();
  if (/^US/.test(isin)) return "États-Unis";
  if (/^JP/.test(isin)) return "Japon";
  if (EUROPE_ISIN.test(isin)) return "Europe";
  if (/\bpea\b/i.test(String(a.data["envelope"] ?? ""))) return "Europe";
  // À défaut, la place de cotation du ticker : Paris, Amsterdam,
  // Francfort… pour l'Europe, Tokyo pour le Japon. Un ticker sans
  // suffixe reste ambigu (valeur américaine ou ETF mal nommé) : on n'en
  // déduit rien.
  const ticker = String(a.data["ticker"] ?? "").trim().toUpperCase();
  if (/\.(PA|PAR|AS|AMS|DE|F|XETRA|MI|MC|BR|LS|L|LON|SW|VX|ST|HE|CO|OL|VI|IR)$/.test(ticker)) return "Europe";
  if (/\.(T|TYO)$/.test(ticker)) return "Japon";
  return undefined;
}

/**
 * Répartition sectorielle d'une ligne, en parts sommant à 1.
 *
 * `real` porte les compositions publiées par la source de données,
 * indexées par ticker. Quand elle en contient une, elle prime sur
 * l'estimation par indice : une pondération publiée vaut mieux qu'un
 * ordre de grandeur.
 */
export function sectorSplit(a: Asset, real?: Map<string, Split<Sector>>): Split<Sector> {
  const ticker = String(a.data["ticker"] ?? "").toUpperCase();
  const published = ticker ? real?.get(ticker) : undefined;
  if (published && Object.keys(published).length) return normalize(published);
  return estimatedSectorSplit(a);
}

function estimatedSectorSplit(a: Asset): Split<Sector> {
  if (a.type === "crypto") return { Diversifié: 1 };
  // Un bien détenu en direct n'a pas de secteur de cotation : l'inclure
  // écraserait la lecture, sa valeur dépassant de loin celle des lignes
  // financières. Il figure dans la répartition par classe, pas ici.
  if (a.type === "immo") return {};
  if (a.type === "av") {
    const uc = Number(a.data["ucAmount"] ?? 0);
    return uc > 0 ? normalize(SECTOR_MSCI_WORLD) : {};
  }
  if (a.type !== "pea") return {};

  const entry = catalogEntry(a);
  const text = `${textOf(a)} ${entry?.sector ?? ""} ${entry?.region ?? ""} ${entry?.name ?? ""}`;
  const hit = PATTERNS.find((p) => p.re.test(text));
  return normalize(hit ? hit.sector : SECTOR_MSCI_WORLD);
}

/** Exposition agrégée du portefeuille, en euros, par région puis par secteur. */
export function exposure(
  assets: Asset[],
  value: (a: Asset) => number,
  real?: Map<string, Split<Sector>>,
): { regions: Record<string, number>; sectors: Record<string, number> } {
  const regions: Record<string, number> = {};
  const sectors: Record<string, number> = {};
  for (const a of assets) {
    const v = value(a);
    if (v <= 0) continue;
    for (const [r, w] of Object.entries(regionSplit(a))) {
      regions[r] = (regions[r] ?? 0) + v * (w ?? 0);
    }
    for (const [s, w] of Object.entries(sectorSplit(a, real))) {
      sectors[s] = (sectors[s] ?? 0) + v * (w ?? 0);
    }
  }
  return { regions, sectors };
}

/**
 * Indice de référence d'une ligne, pour la mesure de surperformance.
 *
 * Comparer un fonds émergent à un indice mondial fausse l'alpha : la
 * différence mesurée reflète alors l'écart entre deux marchés, pas la
 * qualité du fonds.
 */
const BENCHMARKS: Array<{ re: RegExp; symbol: string; label: string }> = [
  { re: /\b(s&?p\s*500|sp500|nasdaq)\b/i, symbol: "^GSPC", label: "S&P 500" },
  { re: /\b(stoxx|euro\s*stoxx|msci\s*europe|cac|dax)\b/i, symbol: "^STOXX", label: "Stoxx Europe 600" },
  { re: word(String.raw`[ée]mergente?s?|emerging|em`), symbol: "EEM", label: "MSCI Émergents" },
  { re: /\b(japon|japan|topix|nikkei)\b/i, symbol: "^N225", label: "Nikkei 225" },
  { re: /\b(msci\s*world|world|monde|acwi)\b/i, symbol: "URTH", label: "MSCI World" },
];

/** Indice par défaut : actions monde. */
export const DEFAULT_BENCHMARK = { symbol: "URTH", label: "MSCI World" };

export function benchmarkFor(text: string): { symbol: string; label: string } {
  const hit = BENCHMARKS.find((b) => b.re.test(text));
  return hit ? { symbol: hit.symbol, label: hit.label } : DEFAULT_BENCHMARK;
}
