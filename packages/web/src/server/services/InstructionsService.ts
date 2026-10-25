import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { err, ok, type Result } from "neverthrow";

import type { InstructionsDto } from "@/definitions/instructions.defn";
import type { Cradle } from "@/server/cradle";

export type InstructionsError = { type: "INSTRUCTIONS_UNAVAILABLE" };

export class InstructionsService {
  constructor(private deps: Pick<Cradle, "paths" | "logger">) {}

  public get(): Result<InstructionsDto, InstructionsError> {
    try {
      return ok({
        text: readFileSync(this.deps.paths.instructionsFile, "utf8").trim(),
      });
    } catch (error) {
      if (isMissingFile(error)) return ok({ text: "" });
      this.deps.logger.error({ err: error }, "Could not read the instructions");
      return err({ type: "INSTRUCTIONS_UNAVAILABLE" });
    }
  }

  public set(text: string): Result<InstructionsDto, InstructionsError> {
    const destination = this.deps.paths.instructionsFile;
    const temporary = join(
      dirname(destination),
      `.${basename(destination)}.${process.pid}.${randomUUID()}.tmp`,
    );
    const value = text.trim();
    try {
      writeFileSync(temporary, value === "" ? "" : `${value}\n`, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      });
      renameSync(temporary, destination);
      return ok({ text: value });
    } catch (error) {
      this.deps.logger.error({ err: error }, "Could not save the instructions");
      rmSync(temporary, { force: true });
      return err({ type: "INSTRUCTIONS_UNAVAILABLE" });
    }
  }
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
