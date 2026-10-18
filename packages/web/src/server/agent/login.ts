import process from "node:process";
import { createInterface } from "node:readline/promises";

import { ensureDataDirectories, getPaths } from "../paths.ts";
import { CLAUDE_CODE_PROVIDER, claudeOAuth } from "./claudeSignIn.ts";
import { FileCredentialStore } from "./FileCredentialStore.ts";

const dataDir = process.env["DATA_DIR"];
if (dataDir === undefined || dataDir === "") {
  throw new Error("DATA_DIR must be set to log in");
}

const paths = getPaths(dataDir);
ensureDataDirectories(paths);
const credentials = new FileCredentialStore(paths.authFile);
const readline = createInterface({
  input: process.stdin,
  output: process.stdout,
});

function print(line: string) {
  process.stdout.write(`${line}\n`);
}

try {
  const credential = await claudeOAuth().login({
    signal: new AbortController().signal,
    prompt: async (prompt) => {
      const options =
        prompt.signal === undefined ? {} : { signal: prompt.signal };
      if (prompt.type !== "select") {
        return await readline.question(`${prompt.message} `, options);
      }
      print(prompt.message);
      prompt.options.forEach((option, index) => {
        print(`  ${String(index + 1)}. ${option.label}`);
      });
      const answer = await readline.question("Number: ", options);
      const chosen = prompt.options[Number(answer) - 1];
      if (chosen === undefined) {
        throw new Error(`No option ${answer}`);
      }
      return chosen.id;
    },
    notify: (event) => {
      switch (event.type) {
        case "auth_url":
          print(`Open this URL to log in:\n${event.url}`);
          if (event.instructions !== undefined) print(event.instructions);
          break;
        case "device_code":
          print(`Enter the code ${event.userCode} at ${event.verificationUri}`);
          break;
        case "info":
        case "progress":
          print(event.message);
          break;
      }
    },
  });
  await credentials.modify(CLAUDE_CODE_PROVIDER, () =>
    Promise.resolve(credential),
  );
  print(`Logged in. The credential is in ${paths.authFile}`);
} finally {
  readline.close();
}
