"use client";

import { Copy, Mail, X } from "lucide-react";
import { useEffect, useState } from "react";

const FEEDBACK_EMAIL = "boredimpala@gmail.com";
const APP_VERSION_LABEL = "Beta 2 (0.3.0-beta.2)";

interface FeedbackSheetProps {
  open: boolean;
  trainNo: string;
  trainName: string;
  date: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function FeedbackSheet({
  open,
  trainNo,
  trainName,
  date,
  onClose,
  onToast,
}: FeedbackSheetProps) {
  const [kind, setKind] = useState<"issue" | "feedback">("issue");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const contextLine = `App: RailPulse ${APP_VERSION_LABEL} | Train: ${trainNo}${
    trainName ? ` (${trainName})` : ""
  } | Date: ${date}`;

  const subject =
    kind === "issue"
      ? `RailPulse Beta 2 Issue — Train ${trainNo}`
      : `RailPulse Beta 2 Feedback`;

  const body = `${message.trim() || (kind === "issue" ? "Describe what went wrong:" : "Share your thoughts or feature ideas:")}\n\n---\n${contextLine}`;
  const mailtoUrl = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(body)}`;

  const handleCopyEmail = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(FEEDBACK_EMAIL);
      } else {
        const ta = document.createElement("textarea");
        ta.value = FEEDBACK_EMAIL;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      onToast(`Copied ${FEEDBACK_EMAIL}`);
    } catch {
      onToast(`Email: ${FEEDBACK_EMAIL}`);
    }
  };

  return (
    <div
      className={`sheet-backdrop fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[4px] p-0 sm:p-4 ${
        open ? "open" : ""
      }`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-hidden={!open}
    >
      <div
        className="sheet-panel w-full max-w-md rounded-t-[30px] sm:rounded-[30px] max-h-[88vh] overflow-y-auto p-5 sm:p-6 shadow-2xl"
        style={{ background: "var(--surface-solid)", border: "1px solid var(--border-strong)" }}
      >
        <div
          className="w-10 h-1 rounded-full mx-auto mb-4 sm:hidden"
          style={{ background: "var(--border-strong)" }}
        />

        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-[19px] font-bold">Feedback &amp; Issues</h3>
            <p className="text-[12px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
              Help make RailPulse faster and more reliable
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="icon-btn w-8 h-8 rounded-full flex items-center justify-center shrink-0"
            aria-label="Close feedback sheet"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Two Pill Toggles */}
        <div
          className="grid grid-cols-2 p-1 rounded-full mb-4"
          style={{ background: "var(--surface-soft)", border: "1px solid var(--border)" }}
        >
          <button
            type="button"
            onClick={() => setKind("issue")}
            className="py-2 rounded-full text-[12.5px] font-semibold transition-all cursor-pointer"
            style={
              kind === "issue"
                ? { background: "var(--ink)", color: "var(--surface-solid)" }
                : { background: "transparent", color: "var(--ink-muted)" }
            }
          >
            Report an Issue
          </button>
          <button
            type="button"
            onClick={() => setKind("feedback")}
            className="py-2 rounded-full text-[12.5px] font-semibold transition-all cursor-pointer"
            style={
              kind === "feedback"
                ? { background: "var(--ink)", color: "var(--surface-solid)" }
                : { background: "transparent", color: "var(--ink-muted)" }
            }
          >
            Send Feedback
          </button>
        </div>

        {/* Message Box */}
        <textarea
          rows={4}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={
            kind === "issue"
              ? "What happened? (e.g., wrong platform, seat chart didn't load, timeout...)"
              : "Ideas, feature requests, or trains you'd like to see improved..."
          }
          className="w-full rounded-2xl p-3.5 text-[13.5px] leading-relaxed outline-none resize-none"
          style={{
            background: "var(--surface-soft)",
            border: "1px solid var(--border)",
            color: "var(--ink)",
          }}
        />

        {/* Auto App Context */}
        <div
          className="mt-3 px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-2 text-[11px]"
          style={{
            background: "var(--surface-soft)",
            border: "1px solid var(--border)",
            color: "var(--ink-muted)",
          }}
        >
          <span className="mono truncate">
            {APP_VERSION_LABEL} · #{trainNo} · {date}
          </span>
          <span className="mono text-[9.5px] uppercase tracking-wider shrink-0" style={{ color: "var(--ink-subtle)" }}>
            Attached
          </span>
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-2.5 mt-4">
          <a
            href={mailtoUrl}
            onClick={() => onToast("Opening email app...")}
            className="w-full py-3 px-4 rounded-full text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
            style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
          >
            <Mail className="w-4 h-4" />
            <span>Open Email App</span>
          </a>

          <button
            type="button"
            onClick={handleCopyEmail}
            className="w-full py-2.5 px-4 rounded-full text-[13px] font-medium inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
            style={{
              background: "var(--surface-soft)",
              color: "var(--ink)",
              border: "1px solid var(--border-strong)",
            }}
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy Email ({FEEDBACK_EMAIL})</span>
          </button>
        </div>
      </div>
    </div>
  );
}
