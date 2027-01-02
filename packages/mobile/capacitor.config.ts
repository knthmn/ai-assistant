import type { CapacitorConfig } from "@capacitor/cli";

const origin = process.env["ORIGIN"];
if (origin === undefined || !origin.startsWith("https://")) {
  throw new Error("Set ORIGIN to the HTTPS origin of the assistant server");
}

const config: CapacitorConfig = {
  appId: "app.knthmn.assistant",
  appName: "Assistant",
  webDir: "www",
  server: { url: origin, errorPath: "unreachable.html" },
  android: { appendUserAgent: "AssistantApp" },
  plugins: {
    PushNotifications: { presentationOptions: ["alert", "sound"] },
  },
};

export default config;
