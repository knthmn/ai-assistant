export const SERVER_PORT = 3000;
export const SERVER_URL = `http://localhost:${String(SERVER_PORT)}`;
export const PLAYWRIGHT_OUTPUT_DIR = "test-results/playwright/results";
export const DATA_DIR_FILE = "test-results/playwright/data-dir.txt";
export const AUTH_STATE_FILE = "test-results/playwright/auth-state.json";
export const E2E_ANDROID_APP = {
  packageName: "app.example.assistant",
  sha256CertFingerprints: [Array.from({ length: 32 }, () => "AB").join(":")],
};
