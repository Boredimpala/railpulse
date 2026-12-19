"use client";

import type { CoachInfo } from "@/lib/types";

interface CoachPositionStripProps {
  coachOrder?: string[];
  bookableCoaches?: CoachInfo[];
  selectedCoach?: string | null;
  onSelectCoach?: (coachCode: string) => void;
  label?: string;
}

const NON_BOOKABLE_LABELS: Record<string, string> = {
  ENG: "LOCO",
  LOCO: "LOCO",
  EOG: "EOG",
  LPR: "LPR",
  SLR: "SLR",
  SLRD: "SLR",
  VP: "VP",
  PC: "PC",
  GEN: "GEN",
  GS: "GEN",
  UR: "GEN",
};

export function CoachPositionStrip({
  coachOrder = [],
  bookableCoaches = [],
  selectedCoach,
  onSelectCoach,
  label = "Coach Position",
}: CoachPositionStripProps) {
  const bookableSet = new Set(bookableCoaches.map((c) => c.coach.toUpperCase()));
  const selectedUpper = (selectedCoach || "").toUpperCase();

  // Prefer live/NTES physical order (LOCO -> GEN -> S1 ... B3 ... A1); fall back to IRCTC coach list
  const items: Array<{ raw: string; display: string; clickable: boolean }> =
    coachOrder.length > 0
      ? coachOrder.map((raw) => {
          const upper = raw.trim().toUpperCase();
          const isSpecial = upper in NON_BOOKABLE_LABELS;
          const isBookable =
            bookableSet.size > 0
              ? bookableSet.has(upper)
              : !isSpecial && /^[A-Z]+\d+$/.test(upper);
          return {
            raw: upper,
            display: NON_BOOKABLE_LABELS[upper] || upper,
            clickable: Boolean(onSelectCoach) && isBookable,
          };
        })
      : bookableCoaches.length > 0
        ? [
            { raw: "LOCO", display: "LOCO", clickable: false },
            ...bookableCoaches.map((c) => ({
              raw: c.coach.toUpperCase(),
              display: c.coach.toUpperCase(),
              clickable: Boolean(onSelectCoach),
            })),
          ]
        : [];

  if (items.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between px-0.5">
        <span
          className="mono text-[9.5px] uppercase tracking-wider font-medium"
          style={{ color: "var(--ink-subtle)" }}
        >
          {label}
        </span>
        {onSelectCoach && (
          <span className="text-[10px]" style={{ color: "var(--ink-subtle)" }}>
            Tap coach to switch
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {items.map((item, idx) => {
          const isSelected = Boolean(selectedUpper) && item.raw === selectedUpper;
          const isLoco = item.display === "LOCO";
          const commonClass =
            "mono text-[10.5px] font-semibold px-2.5 py-1 rounded-full shrink-0 whitespace-nowrap transition-all";

          if (item.clickable) {
            return (
              <button
                key={`${item.raw}-${idx}`}
                type="button"
                onClick={() => onSelectCoach?.(item.raw)}
                className={`${commonClass} cursor-pointer active:scale-95`}
                style={
                  isSelected
                    ? {
                        background: "var(--ink)",
                        color: "var(--surface-solid)",
                        border: "1px solid var(--ink)",
                      }
                    : {
                        background: "var(--surface-solid)",
                        color: "var(--ink)",
                        border: "1px solid var(--border-strong)",
                      }
                }
              >
                {item.display}
              </button>
            );
          }

          return (
            <span
              key={`${item.raw}-${idx}`}
              className={commonClass}
              style={{
                background: isLoco ? "var(--surface-hover)" : "var(--surface-soft)",
                color: "var(--ink-subtle)",
                border: "1px solid var(--border)",
              }}
            >
              {item.display}
            </span>
          );
        })}
      </div>
    </div>
  );
}
