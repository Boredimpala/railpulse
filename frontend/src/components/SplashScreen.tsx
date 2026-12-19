"use client";

import { ArrowRight, Share2, TrainFront } from "lucide-react";
import { useEffect, useState } from "react";

interface SplashScreenProps {
  onShare: () => void;
}

const ONBOARDED_KEY = "railpulse_onboarded";

export function SplashScreen({ onShare }: SplashScreenProps) {
  // "init" prevents flash before reading localStorage; "full" = first launch, "quick" = ~1.2s returning splash
  const [mode, setMode] = useState<"init" | "full" | "quick" | "closing" | "done">("init");

  useEffect(() => {
    let seen = false;
    try {
      seen = localStorage.getItem(ONBOARDED_KEY) === "1";
    } catch {
      seen = false;
    }

    if (seen) {
      setMode("quick");
      const closeTimer = setTimeout(() => setMode("closing"), 1200);
      const doneTimer = setTimeout(() => setMode("done"), 1550);
      return () => {
        clearTimeout(closeTimer);
        clearTimeout(doneTimer);
      };
    }

    setMode("full");
  }, []);

  const handleStart = () => {
    try {
      localStorage.setItem(ONBOARDED_KEY, "1");
    } catch {
      // ignore storage restrictions
    }
    setMode("closing");
    setTimeout(() => setMode("done"), 350);
  };

  if (mode === "done") return null;

  const isClosing = mode === "closing";

  return (
    <div
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center px-6 transition-opacity duration-300 ${
        isClosing ? "opacity-0 pointer-events-none" : "opacity-100"
      }`}
      style={{
        backgroundColor: "var(--bg)",
        backgroundImage:
          "radial-gradient(ellipse 80% 45% at 50% -10%, var(--bg-glow-1), transparent 70%), radial-gradient(circle at 85% 18%, var(--bg-glow-2), transparent 46%)",
      }}
      aria-label="RailPulse Launch Screen"
    >
      <div
        className={`w-full max-w-sm flex flex-col items-center text-center transition-all duration-300 ${
          isClosing ? "scale-[0.97] translate-y-1" : "scale-100 translate-y-0"
        }`}
      >
        {/* Rounded jet-black badge with train icon */}
        <div
          className="w-16 h-16 rounded-[22px] flex items-center justify-center shadow-lg mb-5"
          style={{
            background: "var(--ink)",
            color: "var(--surface-solid)",
            boxShadow: "0 18px 36px -14px rgba(17, 17, 19, 0.45)",
          }}
        >
          <TrainFront className="w-7 h-7" />
        </div>

        {/* App name + Beta 1 pill */}
        <div className="flex items-center gap-2.5">
          <h1 className="display text-[30px] font-bold leading-none tracking-[-0.03em]">
            RailPulse
          </h1>
          <span
            className="mono text-[10.5px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full"
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border-strong)",
              color: "var(--accent)",
            }}
          >
            Beta 2
          </span>
        </div>

        {/* Full onboarding copy & CTAs only on first launch */}
        {mode === "full" && (
          <>
            <p
              className="text-[14px] leading-relaxed mt-5 max-w-[320px]"
              style={{ color: "var(--ink-muted)" }}
            >
              Track live trains, past station delays, and empty seats next to you—fast, open-source,
              and completely ad-free. Share it with friends, or send feedback to{" "}
              <a
                href="mailto:boredimpala@gmail.com?subject=RailPulse%20Beta%202%20Feedback"
                className="font-medium underline underline-offset-2"
                style={{ color: "var(--ink)" }}
              >
                boredimpala@gmail.com
              </a>
              .
            </p>

            <div className="w-full flex flex-col gap-2.5 mt-8">
              <button
                type="button"
                onClick={handleStart}
                className="w-full py-3.5 px-5 rounded-full text-[14px] font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer shadow-md"
                style={{
                  background: "var(--ink)",
                  color: "var(--surface-solid)",
                }}
              >
                <span>Start Tracking</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onShare}
                className="w-full py-3 px-5 rounded-full text-[13.5px] font-medium inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
                style={{
                  background: "var(--surface)",
                  color: "var(--ink)",
                  border: "1px solid var(--border-strong)",
                }}
              >
                <Share2 className="w-4 h-4" />
                <span>Share App</span>
              </button>
            </div>
          </>
        )}

        {/* Minimal returning launch subtle indicator */}
        {mode === "quick" && (
          <div className="mt-6 flex items-center gap-1.5" aria-hidden="true">
            <span
              className="w-1.5 h-1.5 rounded-full live-pulse"
              style={{ background: "var(--accent)" }}
            />
            <span className="mono text-[10px] uppercase tracking-widest" style={{ color: "var(--ink-subtle)" }}>
              Loading live tracker
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
