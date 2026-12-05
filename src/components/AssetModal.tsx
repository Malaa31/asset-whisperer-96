import { useEffect, useRef, useState } from "react";
import { useLockScroll } from "@/lib/useLockScroll";
import { useModalBack } from "@/hooks/useModalBack";
import { NaturalInput } from "./NaturalInput";
import {
  AmountTriangle,
  solveTriangle,
  type TriangleKey,
  type TriangleValues,
} from "./AmountTriangle";
import { X, Trash2, RefreshCw, ArrowLeft, ChevronDown, ChevronUp, ChevronRight } from "lucide-react";
import {
  Landmark,
  ShieldCheck,
  PiggyBank,
  Home,
  Bitcoin,
  Banknote,
  Package,
  CreditCard,
} from "lucide-react";
import type { Asset, AssetType } from "@/lib/types";
import { TYPE_LABELS } from "@/lib/types";
import { uid } from "@/lib/storage";
import { SymbolSearch, type SelectedSymbol } from "./SymbolSearch";
import { isAutomaticLoan, loanSummary, todayStamp } from "@/lib/loans";
import { CreditAmortizationSection } from "./CreditAmortizationSection";
import { PropertyDetails } from "./PropertyDetails";
import { fetchQuote } from "@/lib/market";

type Field = {
  key: string;
  label: string;
  type?: "text" | "number";
  placeholder?: string;
};

const FIELDS: Record<AssetType, Field[]> = {
  pea: [
    { key: "envelope", label: "Enveloppe", placeholder: "PEA / CTO / PEE / PER" },
    { key: "name", label: "Nom" },
    { key: "ticker", label: "Ticker" },
    { key: "isin", label: "ISIN" },
    { key: "quantity", label: "Quantité", type: "number" },
    { key: "pru", label: "PRU (prix moyen d'achat)", type: "number" },
    { key: "currentPrice", label: "Prix actuel", type: "number" },
    { key: "sector", label: "Secteur" },
    { key: "region", label: "Région", placeholder: "Monde / États-Unis / Europe / Émergents" },
    { key: "ter", label: "TER (%)", type: "number" },
    { key: "currency", label: "Devise" },
  ],
  av: [
    { key: "name", label: "Nom du contrat" },
    { key: "assureur", label: "Assureur" },
    { key: "dateOuverture", label: "Date d'ouverture", placeholder: "2019-04" },
    { key: "fondsEurosAmount", label: "Montant fonds €", type: "number" },
    { key: "fondsEurosRendement", label: "Rendement fonds € (%)", type: "number" },
    { key: "ucAmount", label: "Montant UC", type: "number" },
    { key: "ucDescription", label: "Support UC" },
  ],
  livret: [
    { key: "name", label: "Nom" },
    { key: "type", label: "Type", placeholder: "Livret A, LDDS, LEP, PEL…" },
    { key: "amount", label: "Montant", type: "number" },
    { key: "taux", label: "Taux (%)", type: "number" },
  ],
  immo: [
    { key: "type", label: "Type", placeholder: "Résidence principale, Locatif, SCPI…" },
    { key: "name", label: "Nom" },
    { key: "adresse", label: "Adresse" },
    { key: "surface", label: "Surface (m²)", type: "number" },
    { key: "dpe", label: "DPE" },
    { key: "annee", label: "Année", type: "number" },
    { key: "valeurEstimee", label: "Valeur estimée", type: "number" },
    { key: "prixAchat", label: "Prix d'achat", type: "number" },
    { key: "fraisAcquisition", label: "Frais d'acquisition (notaire, agence)", type: "number" },
    { key: "travaux", label: "Travaux et mobilier", type: "number" },
    { key: "loyer", label: "Loyer mensuel hors charges", type: "number", placeholder: "Ex. 900 pour 900 € + 50 € de charges" },
    { key: "provisionCharges", label: "Charges récupérables payées par le locataire / mois", type: "number" },
    { key: "chargesCopro", label: "Charges de copropriété non récupérables / an", type: "number" },
    { key: "taxeFonciere", label: "Taxe foncière / an", type: "number" },
    { key: "assurancePNO", label: "Assurance PNO / an", type: "number" },
    { key: "cfe", label: "CFE / an", type: "number" },
    { key: "comptabilite", label: "Comptable ou logiciel LMNP / an", type: "number" },
    { key: "entretien", label: "Entretien et petites réparations / an", type: "number" },
    { key: "autresCharges", label: "Autres charges / an", type: "number" },
    { key: "fraisGestionPct", label: "Frais de gestion (%)", type: "number" },
    { key: "vacancePct", label: "Vacance locative (%)", type: "number", placeholder: "8 ≈ un mois vide par an" },
  ],
  crypto: [
    { key: "name", label: "Nom" },
    { key: "ticker", label: "Ticker" },
    { key: "quantity", label: "Quantité", type: "number" },
    { key: "prixUnitaire", label: "Prix unitaire", type: "number" },
  ],
  cash: [
    { key: "name", label: "Nom du compte" },
    { key: "amount", label: "Montant", type: "number" },
  ],
  autre: [
    { key: "name", label: "Nom" },
    { key: "amount", label: "Valeur", type: "number" },
    { key: "description", label: "Description" },
  ],
  credit: [
    { key: "type", label: "Type", placeholder: "Prêt immobilier, conso, auto…" },
    { key: "name", label: "Nom" },
    { key: "preteur", label: "Prêteur" },
    { key: "dateFin", label: "Date de fin", placeholder: "2045-06" },
  ],
};

/** Champs affichés d'emblée ; les autres sont repliés sous « Plus d'options ». */
const ESSENTIAL: Record<AssetType, string[]> = {
  pea: ["name", "quantity", "pru", "currentPrice"],
  av: ["name", "fondsEurosAmount", "ucAmount"],
  livret: ["name", "type", "amount"],
  immo: ["type", "name", "valeurEstimee", "loyer"],
  crypto: ["name", "ticker", "quantity", "prixUnitaire"],
  cash: ["name", "amount"],
  autre: ["name", "amount"],
  credit: ["name", "type"],
};

/** Métadonnées sans champ dédié, conservées à l'enregistrement. */
const PRESERVED = ["envelope", "region", "sector", "currency", "isin", "lastPriceUpdate", "bienId", "dateDebut", "paliers", "refDate", "refCapital"];
const CREDIT_NUMBER_FIELDS = ["capitalInitial", "capitalRestant", "dureeMois", "dureeRestante", "taux", "mensualite", "assuranceMensuelle", "jourPrelevement", "refCapital"];
const CREDIT_TEXT_FIELDS = ["bienId", "dateDebut", "paliers", "refDate"];

/** Champs pris en charge par le trio quantité · prix · total. */
const TRIANGLE_KEYS: Record<string, string[] | undefined> = {
  pea: ["quantity", "pru"],
  crypto: ["quantity", "prixUnitaire"],
};

const TYPE_CARDS: Array<{ type: AssetType; Icon: typeof Home; color: string }> = [
  { type: "pea", Icon: Landmark, color: "text-primary" },
  { type: "av", Icon: ShieldCheck, color: "text-info" },
  { type: "livret", Icon: PiggyBank, color: "text-amber" },
  { type: "immo", Icon: Home, color: "text-orange" },
  { type: "crypto", Icon: Bitcoin, color: "text-violet" },
  { type: "cash", Icon: Banknote, color: "text-primary" },
  { type: "autre", Icon: Package, color: "text-muted-foreground" },
  { type: "credit", Icon: CreditCard, color: "text-destructive" },
];

export function AssetModal({
  asset,
  assets = [],
  onClose,
  onSave,
  onDelete,
}: {
  asset: Asset | null;
  assets?: Asset[];
  onClose: () => void;
  onSave: (a: Asset) => void;
  onDelete?: (id: string) => void;
}) {
  useLockScroll(true);
  useModalBack(onClose);
  const [type, setType] = useState<AssetType | null>(asset?.type ?? null);
  const [mode, setMode] = useState<"search" | "manual">(asset ? "manual" : "search");
  const [data, setData] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    if (asset) for (const [k, v] of Object.entries(asset.data)) init[k] = String(v ?? "");
    // Crédit manuel déjà amorti depuis sa saisie : le formulaire repart
    // du capital restant d'aujourd'hui, ré-horodaté à l'enregistrement.
    if (asset?.type === "credit" && !isAutomaticLoan(asset.data) && asset.data["capitalRestantDate"]) {
      const summary = loanSummary(asset.data);
      init["capitalRestant"] = String(Math.round(summary.restant * 100) / 100);
      if (init["dureeRestante"]) init["dureeRestante"] = String(summary.echeancesRestantes);
      delete init["capitalRestantDate"];
    }
    return init;
  });
  const [fetching, setFetching] = useState(false);
  const [marketPrice, setMarketPrice] = useState<number | undefined>(undefined);
  // Le trio porte sur le prix de revient, pas sur le cours du jour.
  const priceField = type === "crypto" ? "prixUnitaire" : "pru";
  const [totalDraft, setTotalDraft] = useState(() => {
    if (!asset) return "";
    const q = Number(asset.data["quantity"] ?? 0);
    const p = Number(asset.data[asset.type === "crypto" ? "prixUnitaire" : "pru"] ?? 0);
    return q > 0 && p > 0 ? String(Math.round(q * p * 100) / 100) : "";
  });
  /** Ordre de saisie du trio, pour savoir quelle valeur recalculer. */
  const triangleOrder = useRef<TriangleKey[]>([]);

  const applyTriangle = (next: TriangleValues, edited: TriangleKey) => {
    if (!triangleOrder.current.includes(edited)) triangleOrder.current.push(edited);
    setData((d) => ({ ...d, quantity: next.quantity, [priceField]: next.price }));
    setTotalDraft(next.total);
  };
  // Déplié d'office en modification si un champ avancé est déjà renseigné.
  const [showMore, setShowMore] = useState(() =>
    Boolean(
      asset &&
        FIELDS[asset.type].some(
          (f) => !ESSENTIAL[asset.type].includes(f.key) && asset.data[f.key] !== undefined && asset.data[f.key] !== "",
        ),
    ),
  );

  const searchable = type === "pea" || type === "crypto";
  const propertyPreview: Asset | null = type === "immo" && (asset || data["name"] || data["valeurEstimee"] || data["loyer"])
    ? {
        id: asset?.id ?? "__property_draft__",
        type: "immo",
        data: { ...(asset?.data ?? {}), ...data },
        createdAt: asset?.createdAt ?? "",
        updatedAt: asset?.updatedAt ?? "",
      }
    : null;

  const applySymbol = (s: SelectedSymbol) => {
    if (type === "crypto") {
      setData((d) => ({
        ...d,
        ticker: s.ticker,
        name: s.name,
        prixUnitaire: s.price ? String(s.price) : (d["prixUnitaire"] ?? ""),
      }));
    } else {
      setData((d) => ({
        ...d,
        envelope: d["envelope"] || (s.pea ? "PEA" : "CTO"),
        name: s.name,
        ticker: s.ticker,
        isin: s.isin ?? "",
        sector: s.sector,
        region: s.region,
        currency: s.currency,
        ter: s.ter ? String(s.ter) : "",
        currentPrice: s.price ? String(s.price) : (d["currentPrice"] ?? ""),
      }));
    }
    setMode("manual");
  };

  const refreshPrice = async () => {
    const ticker = data["ticker"];
    if (!ticker) return;
    setFetching(true);
    try {
      const q = await fetchQuote([ticker]);
      const price = q[ticker]?.price;
      if (price !== undefined) {
        setMarketPrice(price);
        setData((d) => ({
          ...d,
          [type === "crypto" ? "prixUnitaire" : "currentPrice"]: String(price),
          lastPriceUpdate: new Date().toISOString(),
        }));
      }
    } finally {
      // Sans ce finally, un échec réseau laissait l'indicateur tourner
      // indéfiniment et le bouton désactivé.
      setFetching(false);
    }
  };

  // Cours proposé dès l'ouverture d'une ligne cotée dont le ticker est
  // connu, pour éviter d'avoir à le chercher soi-même.
  useEffect(() => {
    if (!type || !TRIANGLE_KEYS[type]) return;
    if (!data["ticker"] || marketPrice !== undefined || fetching) return;
    void (async () => {
      try {
        const q = await fetchQuote([data["ticker"]!]);
        const price = q[data["ticker"]!]?.price;
        if (price !== undefined) setMarketPrice(price);
      } catch {
        // Cours indisponible : la saisie manuelle reste possible.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, data["ticker"]]);

  const save = () => {
    if (!type) return;
    const clean: Record<string, string | number> = {};
    for (const f of FIELDS[type]) {
      const v = data[f.key];
      if (v === undefined || v === "") continue;
      clean[f.key] = f.type === "number" ? Number(v.replace(",", ".")) : v;
    }
    if (type === "credit") {
      for (const key of CREDIT_NUMBER_FIELDS) {
        const value = data[key];
        if (value !== undefined && value !== "") clean[key] = Number(value.replace(",", "."));
      }
      for (const key of CREDIT_TEXT_FIELDS) {
        const value = data[key];
        if (value !== undefined && value !== "") clean[key] = value;
      }
      // Le capital restant manuel est daté : il sera amorti à chaque prélèvement suivant.
      if (!isAutomaticLoan(clean) && clean["capitalRestant"] !== undefined) clean["capitalRestantDate"] = todayStamp();
    }
    for (const k of PRESERVED) {
      const v = data[k];
      if (v !== undefined && v !== "" && clean[k] === undefined) clean[k] = v;
    }
    onSave({
      id: asset?.id ?? uid(),
      type,
      data: clean,
      createdAt: asset?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <div className="mobile-sheet fixed inset-0 z-50 mx-auto flex h-[100dvh] max-w-[480px] flex-col overflow-hidden bg-background">
      <header className="flex items-center justify-between border-b border-border px-4 py-3">
        <button
          type="button"
          onClick={() => (type && !asset ? setType(null) : onClose())}
          className="tap flex size-9 items-center justify-center rounded-full bg-elevated"
          aria-label="Retour"
        >
          {type && !asset ? <ArrowLeft className="size-4" /> : <X className="size-4" />}
        </button>
        <h2 className="font-display text-lg">
          {asset ? "Modifier" : type ? TYPE_LABELS[type] : "Ajouter un actif"}
        </h2>
        <div className="size-9" />
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 pb-28">
        {!type && (
          <div className="mb-5">
            <NaturalInput
              onParsed={(p) => {
                setType(p.type);
                setData(
                  Object.fromEntries(Object.entries(p.data).map(([k, v]) => [k, String(v)])),
                );
                setMode("manual");
                setShowMore(true);
              }}
            />
            <p className="mb-2 mt-5 text-xs text-muted-foreground">
              ou choisis une catégorie
            </p>
          </div>
        )}

        {!type && (
          <div className="divide-y divide-border border-y border-border">
            {TYPE_CARDS.map(({ type: t, Icon }) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setType(t);
                  setMode(t === "pea" || t === "crypto" ? "search" : "manual");
                }}
                className="tap flex w-full items-center gap-3 py-3.5 text-left"
              >
                <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="flex-1 text-sm font-semibold">{TYPE_LABELS[t]}</span>
                <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {type && searchable && (
          <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-elevated p-1">
            {(["search", "manual"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                  mode === m ? "bg-card text-foreground" : "text-muted-foreground"
                }`}
              >
                {m === "search" ? "Recherche" : "Manuel"}
              </button>
            ))}
          </div>
        )}

        {type && searchable && mode === "search" && (
          <SymbolSearch
            kind={type === "crypto" ? "crypto" : "titre"}
            onSelect={applySymbol}
            onManual={() => setMode("manual")}
          />
        )}

        {propertyPreview && (
          <PropertyDetails property={propertyPreview} assets={assets} />
        )}

        {type && (mode === "manual" || !searchable) && (
          <div className="space-y-3">
            {FIELDS[type]
              .filter(
                (f) =>
                  ESSENTIAL[type].includes(f.key) && !TRIANGLE_KEYS[type]?.includes(f.key),
              )
              .map((f) => (
                <FieldInput key={f.key} f={f} data={data} setData={setData} />
              ))}

            {type === "credit" && (
              <CreditAmortizationSection
                data={data}
                setData={setData}
                properties={assets.filter((item) => item.type === "immo")}
              />
            )}

            {TRIANGLE_KEYS[type] && (
              <AmountTriangle
                values={{
                  quantity: data["quantity"] ?? "",
                  price: data[priceField] ?? "",
                  total: totalDraft,
                }}
                quantityLabel={type === "crypto" ? "Quantité" : "Nombre de parts"}
                priceLabel={type === "crypto" ? "Prix unitaire (€)" : "PRU (€)"}
                marketPrice={marketPrice}
                fetching={fetching}
                onUseMarketPrice={
                  marketPrice !== undefined
                    ? () => {
                        const next = solveTriangle(
                          {
                            quantity: data["quantity"] ?? "",
                            price: String(marketPrice),
                            total: totalDraft,
                          },
                          "price",
                          triangleOrder.current,
                        );
                        applyTriangle(next, "price");
                      }
                    : undefined
                }
                onChange={(next, edited) => {
                  const solved = solveTriangle(next, edited, triangleOrder.current);
                  applyTriangle(solved, edited);
                }}
              />
            )}

            {FIELDS[type].some((f) => !ESSENTIAL[type].includes(f.key)) && (
              <button
                type="button"
                onClick={() => setShowMore((v) => !v)}
                className="tap flex w-full items-center justify-center gap-1 py-1 text-xs font-semibold text-muted-foreground"
              >
                {showMore ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                {showMore ? "Moins d'options" : "Plus d'options (ISIN, secteur, taux…)"}
              </button>
            )}

            {showMore &&
              FIELDS[type]
                .filter((f) => !ESSENTIAL[type].includes(f.key))
                .map((f) => (
                  <FieldInput key={f.key} f={f} data={data} setData={setData} />
                ))}

            {searchable && (
              <button
                type="button"
                onClick={() => void refreshPrice()}
                disabled={!data["ticker"] || fetching}
                aria-busy={fetching}
                className="tap flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-sm font-semibold disabled:opacity-40"
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                {fetching ? "Récupération du prix…" : "Récupérer le prix"}
              </button>
            )}

            {asset && onDelete && (
              <button
                type="button"
                onClick={() => onDelete(asset.id)}
                className="tap flex w-full items-center justify-center gap-2 rounded-xl border border-destructive/40 py-2.5 text-sm font-semibold text-destructive"
              >
                <Trash2 className="size-4" />
                Supprimer
              </button>
            )}
          </div>
        )}
      </div>

      {type && (mode === "manual" || !searchable) && (
        <div className="sticky bottom-0 border-t border-border bg-background px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
          <button
            type="button"
            onClick={save}
            className="tap w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground"
          >
            Enregistrer
          </button>
        </div>
      )}
    </div>
  );
}

function FieldInput({
  f,
  data,
  setData,
}: {
  f: { key: string; label: string; type?: string; placeholder?: string };
  data: Record<string, string>;
  setData: React.Dispatch<React.SetStateAction<Record<string, string>>>;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted-foreground">{f.label}</span>
      <input
        inputMode={f.type === "number" ? "decimal" : "text"}
        value={data[f.key] ?? ""}
        placeholder={f.placeholder ?? ""}
        onChange={(e) => setData((d) => ({ ...d, [f.key]: e.target.value }))}
        className="h-11 w-full rounded-xl border border-border bg-elevated px-3 num text-sm outline-none focus:border-primary"
      />
    </label>
  );
}
