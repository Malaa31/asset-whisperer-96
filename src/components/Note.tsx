import type { ReactNode } from "react";
import { AlertTriangle, Info } from "lucide-react";

/**
 * Remarque en ligne : une icône et une phrase, sans encadré ni fond teinté.
 * Un avertissement se distingue par son icône ambrée et un texte plus
 * contrasté ; une simple information reste discrète.
 */
export function Note({
  tone = "info",
  className = "",
  children,
}: {
  tone?: "info" | "warning";
  className?: string;
  children: ReactNode;
}) {
  const warning = tone === "warning";
  const Icon = warning ? AlertTriangle : Info;
  return (
    <p
      role={warning ? "note" : undefined}
      className={`flex gap-2 text-[11px] leading-relaxed ${warning ? "text-foreground" : "text-muted-foreground"} ${className}`}
    >
      <Icon aria-hidden="true" className={`mt-px size-3.5 shrink-0 ${warning ? "text-amber" : ""}`} />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
