import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { eur } from "@/lib/format";
import type { HistoryPoint } from "@/lib/storage";

export function NetWorthChart({ data }: { data: HistoryPoint[] }) {
  if (data.length < 2) {
    return (
      <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-border px-6 text-center text-xs leading-relaxed text-muted-foreground">
        L&apos;historique se construit au fil de vos mises à jour
      </div>
    );
  }

  const chartData = data.map((point) => ({
    date: point.date,
    label: new Date(point.date).toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "short",
    }),
    value: point.value,
  }));

  return (
    <div className="h-44 w-full" aria-label="Évolution du patrimoine net">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 8, right: 2, bottom: 0, left: 2 }}>
          <XAxis
            dataKey="label"
            tick={{ fill: "#8E8E93", fontSize: 10 }}
            axisLine={false}
            tickLine={false}
            minTickGap={36}
          />
          {/* Sans remplissage, l'axe part du minimum de la période pour que
              la courbe occupe la hauteur au lieu de flotter en haut. */}
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Tooltip
            contentStyle={{
              background: "#141416",
              border: "1px solid #26262A",
              borderRadius: 12,
              color: "#F5F5F7",
              fontSize: 12,
            }}
            labelStyle={{ color: "#8E8E93", marginBottom: 4 }}
            formatter={(value) => [eur(Number(value)), "Patrimoine net"]}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke="#C9A45C"
            strokeWidth={2}
            fill="none"
            activeDot={{ r: 4, fill: "#C9A45C", stroke: "#0A0A0B", strokeWidth: 2 }}
            dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
