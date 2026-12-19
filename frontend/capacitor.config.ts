import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.railpulse.tracker",
  appName: "RailPulse",
  webDir: "out",
  server: {
    androidScheme: "http",
    cleartext: true,
  },
};

export default config;
