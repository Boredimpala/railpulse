import { Suspense } from "react";
import { RailPulseApp } from "@/components/RailPulseApp";

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-lg mx-auto px-4 pt-12">
          <div className="hero-card p-6 h-64 animate-pulse" />
        </div>
      }
    >
      <RailPulseApp />
    </Suspense>
  );
}
