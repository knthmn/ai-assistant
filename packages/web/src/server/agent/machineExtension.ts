import { defineExtension, section } from "@earendil-works/pi-durable";

function describeDuration(seconds: number): string {
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return minutes === 1 ? "a minute" : `${String(minutes)} minutes`;
  }
  return `${String(seconds)} seconds`;
}

export function createMachineExtension(options: { idleStopSeconds: number }) {
  const prompt = [
    "You have your own Linux machine (Debian 13) and you are root. The read, write, edit and bash tools work on it.",
    "Install what you need with apt, uv, mise or npm.",
    "Software and files outside /persist survive restarts but can be lost when the machine is reset. Keep anything that matters in /persist.",
    "/mounts holds the user's files: change them only when the user asks.",
    "/uploads holds the files from the chat and is read-only. Open images with read to see them.",
    `The machine stops after ${describeDuration(options.idleStopSeconds)} without use, so background processes do not keep running.`,
  ].join("\n");

  return defineExtension({
    name: "machine",
    sections: [section("environment", () => prompt)],
  });
}
