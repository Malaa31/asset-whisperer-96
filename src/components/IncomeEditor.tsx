import { useState } from "react";
import { useLockScroll } from "@/lib/useLockScroll";
import { useModalBack } from "@/hooks/useModalBack";
import { Briefcase, CirclePlus, Home, Plus, TrendingUp, Trash2, X, type LucideIcon } from "lucide-react";
import {
  INCOME_KIND_LABELS,
  type Income,
  type IncomeKind,
} from "@/lib/types";
import { eur } from "@/lib/format";
import { uid } from "@/lib/storage";
import { n } from "@/lib/calc";
import { rentalIncomeLines, resolveIncomes } from "@/lib/rental";
import type { Asset } from "@/lib/types";

const KINDS: IncomeKind[] = ["salaire", "locatif", "dividendes", "autre"];

const KIND_ICONS: Record<IncomeKind, LucideIcon> = {
  salaire: Briefcase,
  locatif: Home,
  dividendes: TrendingUp,
  autre: CirclePlus,
};

function KindIcon({ kind }: { kind: IncomeKind }) {
  const Icon = KIND_ICONS[kind];
  return <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />;
}

/** Loyer hors charges à reporter sur un bien depuis le profil. */
export interface RentUpdate {
  bienId: string;
  loyer: number;
}

/** Somme des revenus mensuels — source de vérité pour `incomeMonthly`. */
export function totalIncome(incomes: Income[] | undefined): number {
  return (incomes ?? []).reduce((s, i) => s + (Number.isFinite(i.amountMonthly) ? i.amountMonthly : 0), 0);
}

function propertyName(property: Asset): string {
  return String(property.data["name"] ?? property.data["type"] ?? "Bien immobilier");
}

function parseAmount(draft: string | undefined): number {
  const value = Number((draft ?? "").replace(",", "."));
  return Number.isFinite(value) ? value : 0;
}

/**
 * Éditeur des revenus récurrents. Une ligne « Locatif » peut être
 * rattachée à un bien : son montant devient le loyer hors charges du
 * bien, compté une seule fois, via le cash-flow du bien.
 */
export function IncomeEditor({
  incomes,
  legacyIncomeMonthly,
  assets,
  onClose,
  onSave,
}: {
  incomes: Income[] | undefined;
  legacyIncomeMonthly: number;
  assets: Asset[];
  onClose: () => void;
  onSave: (next: Income[], rents: RentUpdate[]) => void;
}) {
  useLockScroll(true);
  useModalBack(onClose);
  const properties = assets.filter((asset) => asset.type === "immo");
  const [rows, setRows] = useState<Income[]>(() => {
    if (incomes?.length) return incomes.map((income) => ({ ...income }));
    if (legacyIncomeMonthly > 0) {
      return [{ id: uid(), kind: "autre", label: "Revenu mensuel enregistré", amountMonthly: legacyIncomeMonthly }];
    }
    return [];
  });
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      rows.map((income) => {
        // Ligne rattachée : on affiche le loyer actuel du bien, qui fait foi.
        const property = income.bienId ? properties.find((p) => p.id === income.bienId) : undefined;
        const amount = property && n(property.data["loyer"]) > 0 ? n(property.data["loyer"]) : income.amountMonthly;
        return [income.id, amount ? String(amount) : ""];
      }),
    ),
  );

  // Aperçu en direct : les loyers saisis ici sont appliqués aux biens rattachés.
  const draftRows = rows.map((row) => ({ ...row, amountMonthly: parseAmount(drafts[row.id]) }));
  const linkedRents = new Map(
    draftRows
      .filter((row) => row.kind === "locatif" && row.bienId && row.amountMonthly > 0)
      .map((row) => [row.bienId!, row.amountMonthly]),
  );
  const previewAssets = assets.map((asset) =>
    linkedRents.has(asset.id) ? { ...asset, data: { ...asset.data, loyer: linkedRents.get(asset.id)! } } : asset,
  );
  const statuses = resolveIncomes(draftRows, previewAssets);
  const rentals = rentalIncomeLines(previewAssets);
  const manualTotal = draftRows
    .filter((row) => statuses.get(row.id)?.kind === "manual")
    .reduce((sum, row) => sum + row.amountMonthly, 0);
  const totalWithRents = manualTotal + rentals.reduce((sum, rent) => sum + rent.cashFlow, 0);

  const updateRow = (id: string, patch: Partial<Income>) =>
    setRows((rs) => rs.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  const linkTo = (row: Income, bienId: string) => {
    const property = properties.find((p) => p.id === bienId);
    setRows((rs) =>
      rs.map((item) => {
        if (item.id !== row.id) return item;
        if (!bienId) {
          const { bienId: _unlinked, ...rest } = item;
          return rest;
        }
        return { ...item, bienId, label: property ? `Loyer ${propertyName(property)}` : item.label };
      }),
    );
    if (property && n(property.data["loyer"]) > 0) setDrafts((d) => ({ ...d, [row.id]: String(n(property.data["loyer"])) }));
  };

  const add = (kind: IncomeKind) => {
    const taken = new Set(rows.map((row) => row.bienId).filter(Boolean));
    const free = kind === "locatif" ? properties.filter((p) => !taken.has(p.id)) : [];
    // Un seul bien sans ligne : on le propose d'office.
    const property = free.length === 1 ? free[0] : undefined;
    const row: Income = {
      id: uid(),
      kind,
      label: property ? `Loyer ${propertyName(property)}` : INCOME_KIND_LABELS[kind],
      amountMonthly: 0,
      ...(property ? { bienId: property.id } : {}),
    };
    setRows((rs) => [...rs, row]);
    setDrafts((d) => ({ ...d, [row.id]: property && n(property.data["loyer"]) > 0 ? String(n(property.data["loyer"])) : "" }));
  };

  const save = () => {
    const next: Income[] = draftRows
      .map(({ bienId, ...row }) => (bienId && row.kind === "locatif" ? { ...row, bienId } : row))
      .filter((row) => row.label.trim() && row.amountMonthly > 0);
    const rents = next
      .filter((row) => row.kind === "locatif" && row.bienId && properties.some((p) => p.id === row.bienId))
      .map((row) => ({ bienId: row.bienId!, loyer: row.amountMonthly }));
    onSave(next, rents);
  };

  return (
    <div className="mobile-sheet fixed inset-0 z-50 mx-auto flex h-[100dvh] max-w-[480px] flex-col overflow-hidden bg-background">
      <header className="flex items-center justify-between border-b border-border bg-card px-4 py-3">
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="tap flex size-9 items-center justify-center rounded-full bg-elevated"
        >
          <X className="size-4" />
        </button>
        <h2 className="font-display text-lg">Mes revenus</h2>
        <div className="size-9" />
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 pb-28">
        <p className="text-xs leading-relaxed text-muted-foreground">
          Tes revenus nets mensuels : salaire, primes, loyers, dividendes. Une ligne « Locatif » rattachée à un bien
          devient son loyer hors charges, compté une seule fois via le cash-flow du bien.
        </p>

        <ul className="mt-5 divide-y divide-border border-y border-border">
          {rows.map((r) => {
            const status = statuses.get(r.id);
            const rental = status && status.kind !== "manual" ? rentals.find((line) => line.id === status.bienId) : undefined;
            const matchedName = status?.kind === "matched" ? rental?.name : undefined;
            return (
              <li key={r.id} className="py-3">
                <div className="flex items-center gap-2">
                  <KindIcon kind={r.kind} />
                  <input
                    value={r.label}
                    onChange={(e) => updateRow(r.id, { label: e.target.value })}
                    placeholder="Intitulé"
                    aria-label="Intitulé du revenu"
                    className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-elevated px-3 text-sm outline-none focus:border-primary"
                  />
                  <div className="flex items-center gap-1">
                    <input
                      value={drafts[r.id] ?? ""}
                      inputMode="decimal"
                      aria-label={r.bienId ? "Loyer hors charges" : "Montant mensuel"}
                      onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: e.target.value }))}
                      className="h-10 w-24 rounded-xl border border-border bg-elevated px-2 text-right num text-sm outline-none focus:border-primary"
                    />
                    <span className="text-xs text-muted-foreground">€</span>
                  </div>
                  <button
                    type="button"
                    aria-label="Supprimer"
                    onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}
                    className="tap flex size-9 shrink-0 items-center justify-center rounded-full text-destructive"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>

                {r.kind === "locatif" && (
                  <div className="mt-2 pl-6">
                    {properties.length > 0 && (
                      <label className="block">
                        <span className="sr-only">Bien associé</span>
                        <select
                          value={r.bienId ?? ""}
                          onChange={(e) => linkTo(r, e.target.value)}
                          className="h-9 w-full rounded-xl border border-border bg-elevated px-2 text-xs outline-none focus:border-primary"
                        >
                          <option value="">Aucun bien associé (bien hors de l&apos;app)</option>
                          {properties.map((property) => (
                            <option key={property.id} value={property.id}>
                              Loyer de {propertyName(property)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                      {status?.kind === "linked" && rental ? (
                        <>
                          Loyer hors charges du bien. Compté via son cash-flow :{" "}
                          <span className={`num font-semibold ${rental.cashFlow < 0 ? "text-destructive" : "text-foreground"}`}>
                            {eur(rental.cashFlow)}/mois
                          </span>{" "}
                          après charges et crédit.
                        </>
                      ) : matchedName ? (
                        <>Même montant que le loyer de « {matchedName} » : compté une seule fois. Rattache-la pour confirmer.</>
                      ) : r.bienId ? (
                        <>Le montant saisi deviendra le loyer hors charges du bien à l&apos;enregistrement.</>
                      ) : rentals.length > 0 ? (
                        <span className="text-amber">Comptée en plus des loyers de tes biens. Si c&apos;est le loyer de l&apos;un d&apos;eux, rattache-la.</span>
                      ) : (
                        <>Comptée telle quelle. Rattache-la à un bien pour suivre son cash-flow.</>
                      )}
                    </p>
                  </div>
                )}
              </li>
            );
          })}
          {!rows.length && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aucun revenu enregistré.
            </p>
          )}
        </ul>

        {rentals.length > 0 && (
          <section className="mt-5" aria-label="Loyers des biens">
            <h3 className="text-[13px] font-semibold">Biens loués comptabilisés</h3>
            <p className="mb-2 mt-0.5 text-[11px] text-muted-foreground">
              Chaque bien compte pour son cash-flow : loyer − charges − crédit lié, assurance comprise.
            </p>
            <ul className="divide-y divide-border border-y border-border">
              {rentals.map((rent) => (
                <li key={rent.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <span className="min-w-0 truncate text-muted-foreground">
                    {rent.name}
                    <span className="ml-1 text-[10px]">(loyer {eur(rent.loyer)})</span>
                  </span>
                  <span className={`shrink-0 num font-semibold ${rent.cashFlow < 0 ? "text-destructive" : ""}`}>
                    {eur(rent.cashFlow)} / mois
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="mt-5">
          <p className="mb-2 text-[13px] font-semibold">
            Ajouter
          </p>
          <div className="grid grid-cols-2 gap-2">
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => add(k)}
                className="tap flex items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm font-semibold"
              >
                <KindIcon kind={k} />
                {INCOME_KIND_LABELS[k]}
                <Plus className="ml-auto size-3.5 text-muted-foreground" />
              </button>
            ))}
          </div>
        </div>

        <p className="mt-6 text-center text-sm">
          Total pris en compte :{" "}
          <span className="font-display text-lg">{eur(totalWithRents)}</span>
          <span className="text-muted-foreground"> / mois</span>
        </p>
      </div>

      <footer className="sticky bottom-0 border-t border-border bg-card px-5 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
        <button
          type="button"
          onClick={save}
          className="tap h-12 w-full rounded-xl bg-primary text-sm font-bold text-primary-foreground"
        >
          Enregistrer
        </button>
      </footer>
    </div>
  );
}
