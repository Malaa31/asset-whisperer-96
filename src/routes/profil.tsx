import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { ChevronRight, Download, RotateCcw, Upload } from "lucide-react";
import { toast } from "sonner";
import { eur } from "@/lib/format";
import { effectiveIncomeMonthly, resolveIncomes } from "@/lib/rental";
import { n } from "@/lib/calc";
import { IncomeEditor, totalIncome } from "@/components/IncomeEditor";
import { INCOME_KIND_LABELS } from "@/lib/types";
import {
  notificationsGranted,
  notificationsSupported,
  requestNotifications,
} from "@/lib/reminder";
import { useApp } from "@/lib/storage";
import { BUILD_VERSION } from "@/lib/version";
import {
  RISK_LABELS,
  TARGET_ALLOCATIONS,
  type Profile,
  type RiskProfile,
} from "@/lib/types";

import { daysSinceBackup, exportBackup, restoreBackup } from "@/lib/backup";
import { useVault } from "@/lib/vault-sync";
import { VaultSection } from "@/components/VaultSection";
import { Note } from "@/components/Note";

export const Route = createFileRoute("/profil")({
  head: () => ({
    meta: [
      { title: "Profil — Patrimoine" },
      {
        name: "description",
        content: "Vos informations, votre profil de risque et votre objectif d'investissement.",
      },
      { property: "og:title", content: "Profil — Patrimoine" },
      {
        property: "og:description",
        content: "Vos informations, votre profil de risque et votre objectif d'investissement.",
      },
    ],
  }),
  component: ProfilPage,
});

function ProfilPage() {
  const { profile, assets, saveProfile, setAssets, reset } = useApp();
  const vault = useVault();
  const [importMsg, setImportMsg] = useState("");
  const [editingIncome, setEditingIncome] = useState(false);
  const [notifState, setNotifState] = useState<"granted" | "other">(
    () => (notificationsGranted() ? "granted" : "other"),
  );
  const fileRef = useRef<HTMLInputElement>(null);

  // Profil absent (premier lancement ou après réinitialisation) :
  // la page d'accueil affiche l'onboarding, rien à montrer ici.
  if (!profile) return null;

  const update = (patch: Partial<Profile>) => saveProfile({ ...profile, ...patch });

  const onImport = async (file: File) => {
    try {
      const lines = JSON.parse(await file.text())?.assets?.length ?? 0;
      if (!window.confirm(`Remplacer les données actuelles par cette sauvegarde (${lines} ligne${lines > 1 ? "s" : ""}) ?`)) return;
      await restoreBackup(file);
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : "Import impossible.");
    }
  };

  const incomes = profile.incomes ?? [];
  const rented = assets.filter((asset) => asset.type === "immo" && n(asset.data["loyer"]) > 0);
  const incomeStatuses = resolveIncomes(incomes, assets);
  const incomeLabels = [
    // Une ligne « Locatif » qui représente le loyer d'un bien apparaît sous le nom du bien.
    ...incomes
      .filter((income) => incomeStatuses.get(income.id)?.kind === "manual")
      .map((income) => INCOME_KIND_LABELS[income.kind]),
    ...rented.map((property) => `Loyer ${String(property.data["name"] ?? property.data["type"] ?? "Bien immobilier")}`),
  ];

  /** Active le rappel et tente d'obtenir la permission système. */
  const toggleReminder = async () => {
    if (profile.monthlyReminder) {
      update({ monthlyReminder: false });
      return;
    }
    update({ monthlyReminder: true });
    if (notificationsSupported() && !notificationsGranted()) {
      const ok = await requestNotifications();
      setNotifState(ok ? "granted" : "other");
    }
  };

  const backupAge = daysSinceBackup(profile);

  return (
    <main className="flex flex-col gap-8 px-5 pb-8 pt-7">
      <header>
        <h1 className="font-display text-2xl leading-tight tracking-tight">Profil</h1>
      </header>

      {/* Qui tu es et ce que tu gagnes. */}
      <section className="space-y-4" aria-labelledby="me-title">
        <h2 id="me-title" className="text-sm font-semibold">Toi</h2>
        <Row label="Prénom" value={profile.name} onChange={(v) => update({ name: v })} />
        <Row
          label="Âge"
          value={String(profile.age || "")}
          numeric
          onChange={(v) => update({ age: Number(v) || 0 })}
        />
        <Row
          label="Profession"
          value={profile.profession}
          onChange={(v) => update({ profession: v })}
        />
        <button
          type="button"
          onClick={() => setEditingIncome(true)}
          className="tap flex w-full items-center justify-between gap-3 border-y border-border py-3.5 text-left"
        >
          <span className="min-w-0">
            <span className="block text-sm font-semibold">Mes revenus</span>
            <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
              {incomeLabels.length ? incomeLabels.join(", ") : "Salaire, locatif, dividendes…"}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1 num text-xs text-muted-foreground">
            {eur(effectiveIncomeMonthly(profile, assets))}/mois
            <ChevronRight className="size-4" aria-hidden="true" />
          </span>
        </button>
      </section>

      {/* Comment tu investis. */}
      <section className="space-y-4" aria-labelledby="invest-title">
        <h2 id="invest-title" className="text-sm font-semibold">Investissement</h2>
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Profil de risque</p>
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-elevated p-1">
            {(Object.keys(TARGET_ALLOCATIONS) as RiskProfile[]).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={profile.riskProfile === r}
                onClick={() => update({ riskProfile: r })}
                className={`tap rounded-lg px-1 py-2 text-xs font-semibold transition-colors ${
                  profile.riskProfile === r ? "bg-card text-foreground" : "text-muted-foreground"
                }`}
              >
                {RISK_LABELS[r]}
              </button>
            ))}
          </div>
        </div>

        <div className="border-y border-border py-3.5">
          <div className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-semibold">Rappel de versement</span>
              <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                Un rappel en début de mois pour placer ton versement.
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(profile.monthlyReminder)}
              onClick={() => void toggleReminder()}
              className={`tap relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                profile.monthlyReminder ? "bg-primary" : "bg-elevated"
              }`}
            >
              <span
                className={`absolute top-0.5 size-6 rounded-full bg-foreground transition-[left] ${
                  profile.monthlyReminder ? "left-[1.375rem]" : "left-0.5"
                }`}
              />
            </button>
          </div>
          {profile.monthlyReminder && (
            <Note className="mt-3">
              {notifState === "granted"
                ? "Notification activée. Sur iPhone, elle n'arrive que si l'app est installée sur l'écran d'accueil (Partager → Sur l'écran d'accueil)."
                : "Le rappel s'affiche dans l'app. Pour une notification système, autorise-la ci-dessus depuis ton navigateur."}
            </Note>
          )}
        </div>
      </section>

      {/* Sauvegarde fichier, coffre chiffré et remise à zéro : tout ce qui touche aux données. */}
      <section className="space-y-6" aria-labelledby="data-title">
        <div>
          <div className="flex items-baseline justify-between">
            <h2 id="data-title" className="text-sm font-semibold">Tes données</h2>
            <span className="text-[10px] text-muted-foreground">{BUILD_VERSION}</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            {vault.identity
              ? "Stocké sur cet appareil, avec une copie chiffrée dans ton coffre. "
              : "Tout est stocké sur cet appareil. "}
            {backupAge === undefined
              ? "Aucune sauvegarde exportée pour l'instant."
              : `Dernier export il y a ${backupAge} jour${backupAge > 1 ? "s" : ""}.`}{" "}
            Exporte un fichier pour changer d'appareil ou te prémunir d'une perte.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => exportBackup()}
              className="tap flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-sm font-semibold"
            >
              <Download className="size-4" aria-hidden="true" /> Exporter
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="tap flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-sm font-semibold"
            >
              <Upload className="size-4" aria-hidden="true" /> Importer
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImport(f);
              e.target.value = "";
            }}
          />
          {importMsg && <p className="mt-2 text-[11px] text-destructive">{importMsg}</p>}
        </div>

        <VaultSection />

        <button
          type="button"
          onClick={() => {
            if (window.confirm("Effacer toutes les données de cet appareil ? Pense à exporter une sauvegarde avant.")) reset();
          }}
          className="tap flex w-full items-center justify-center gap-2 rounded-xl border border-destructive/40 py-3 text-sm font-semibold text-destructive"
        >
          <RotateCcw className="size-4" aria-hidden="true" /> Tout réinitialiser
        </button>
      </section>

      {editingIncome && (
        <IncomeEditor
          incomes={profile.incomes}
          legacyIncomeMonthly={profile.incomeMonthly}
          assets={assets}
          onClose={() => setEditingIncome(false)}
          onSave={(next, rents) => {
            update({ incomes: next, incomeMonthly: totalIncome(next) });
            // Le loyer saisi sur une ligne rattachée devient celui du bien.
            const stamp = new Date().toISOString();
            const changed = assets.map((asset) => {
              const rent = rents.find((item) => item.bienId === asset.id);
              return rent && n(asset.data["loyer"]) !== rent.loyer
                ? { ...asset, data: { ...asset.data, loyer: rent.loyer }, updatedAt: stamp }
                : asset;
            });
            if (changed.some((asset, index) => asset !== assets[index])) setAssets(changed);
            setEditingIncome(false);
          }}
        />
      )}
    </main>
  );
}

/**
 * Champ d'édition. Les champs numériques gardent la saisie en local :
 * on peut vider le champ ou taper une virgule sans que "0" s'impose.
 */
function Row({
  label,
  value,
  onChange,
  numeric,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  numeric?: boolean;
}) {
  const [text, setText] = useState(value);
  // Pas de resynchronisation nécessaire : les changements externes
  // (import, réinitialisation) rechargent ou démontent la page.

  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      <input
        value={text}
        inputMode={numeric ? "decimal" : "text"}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          if (!numeric || t === "" || Number.isFinite(Number(t.replace(",", ".")))) {
            if (!(numeric && t === "")) onChange(t);
          }
        }}
        onBlur={() => {
          if (numeric && text === "") {
            onChange("0");
            setText("");
          }
        }}
        className="h-11 w-full rounded-xl border border-border bg-elevated px-3 num text-sm outline-none focus:border-primary"
      />
    </label>
  );
}
