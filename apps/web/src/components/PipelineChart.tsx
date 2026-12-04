import { useState } from "react";
import { motion } from "framer-motion";

export interface ChartDatum {
  label: string;
  value: number;
  hint?: string;
}

const RING_PALETTE = ["#8b5cf6", "#6366f1", "#f59e0b", "#c084fc", "#38bdf8", "#ec4899"];

export function PipelineChart({
  title,
  subtitle,
  data,
  accentColor = "#5B21B6",
}: {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  accentColor?: string;
}) {
  const [hovered, setHovered] = useState<ChartDatum | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const total = data.reduce((sum, d) => sum + d.value, 0);

  // Build SVG donut ring segments
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let cumulative = 0;
  const ringSegments = data.map((d, idx) => {
    const share = total > 0 ? d.value / total : 0;
    const dash = share * circumference;
    const offset = -cumulative * circumference;
    cumulative += share;
    return {
      ...d,
      share,
      dash,
      offset,
      color: RING_PALETTE[idx % RING_PALETTE.length],
    };
  });

  return (
    <div className="card saas-chart-card">
      <div className="saas-chart-header">
        <div>
          <h3 className="section-heading" style={{ margin: 0 }}>
            {title}
          </h3>
          {subtitle && (
            <p className="listing-meta" style={{ margin: "4px 0 0" }}>
              {subtitle}
            </p>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          {hovered ? (
            <div className="chart-tooltip-pill">
              <strong>{hovered.label}:</strong>{" "}
              <span className="tabular-nums">
                {hovered.hint ?? hovered.value} (
                {total > 0 ? Math.round((hovered.value / total) * 100) : 0}%)
              </span>
            </div>
          ) : (
            <div className="chart-total-pill tabular-nums">Total: {total}</div>
          )}
        </div>
      </div>

      {data.length === 0 ? (
        <div className="empty-state-inline">No activity data available yet.</div>
      ) : (
        <div className="pipeline-visual-grid">
          {/* Interactive SVG Donut Ring */}
          <div className="pipeline-donut-wrap">
            <svg width="140" height="140" viewBox="0 0 140 140" aria-hidden="true">
              <circle
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke="#e2e8f0"
                strokeWidth="14"
              />
              {ringSegments.map((seg) => (
                <motion.circle
                  key={seg.label}
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={hovered?.label === seg.label ? 18 : 14}
                  strokeDasharray={`${seg.dash} ${circumference}`}
                  strokeDashoffset={seg.offset}
                  strokeLinecap="round"
                  transform="rotate(-90 70 70)"
                  style={{ cursor: "pointer", transition: "stroke-width 0.18s ease" }}
                  onMouseEnter={() => setHovered(seg)}
                  onMouseLeave={() => setHovered(null)}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.45 }}
                />
              ))}
            </svg>
            <div className="pipeline-donut-center">
              <div className="pipeline-donut-val tabular-nums">
                {hovered ? hovered.value : total}
              </div>
              <div className="pipeline-donut-lbl">{hovered ? hovered.label : "Assets"}</div>
            </div>
          </div>

          {/* Animated Gradient Bar Columns */}
          <div className="pipeline-bars" role="img" aria-label={title}>
            {data.map((d, idx) => {
              const pct = Math.max(10, Math.round((d.value / max) * 100));
              const isHovered = hovered?.label === d.label;
              const segColor = RING_PALETTE[idx % RING_PALETTE.length];
              return (
                <div
                  key={d.label}
                  className={`pipeline-bar-col ${isHovered ? "is-hovered" : ""}`}
                  onMouseEnter={() => setHovered(d)}
                  onMouseLeave={() => setHovered(null)}
                >
                  <div className="pipeline-bar-value tabular-nums">{d.value}</div>
                  <div className="pipeline-bar-track">
                    <motion.div
                      className="pipeline-bar-fill"
                      style={{
                        background: `linear-gradient(180deg, ${segColor} 0%, ${accentColor} 100%)`,
                      }}
                      initial={{ height: "0%" }}
                      animate={{ height: `${pct}%` }}
                      transition={{ duration: 0.5, delay: idx * 0.05, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </div>
                  <div className="pipeline-bar-label" title={d.label}>
                    {d.label}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
