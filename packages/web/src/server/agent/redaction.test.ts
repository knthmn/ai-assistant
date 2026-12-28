import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vite-plus/test";

import {
  createRedactor,
  redactErrorForLog,
  redactResult,
  redactTool,
} from "./redaction";

function redactorFor(entries: Record<string, string>) {
  const values = new Map(Object.entries(entries));
  const source = { revision: 0, redactions: () => values };
  return {
    redactor: createRedactor(source),
    add: (value: string, name: string) => {
      values.set(value, name);
      source.revision++;
    },
  };
}

function collect(
  redactor: ReturnType<typeof createRedactor>,
  chunks: (string | Uint8Array)[],
) {
  const out: string[] = [];
  const stream = redactor.createStream((text) => out.push(text));
  for (const chunk of chunks) stream.push(chunk);
  stream.flush();
  return out;
}

describe("redactPartial", () => {
  const redactor = createRedactor({
    revision: 0,
    redactions: () => new Map([["hunter2-long", "door"]]),
  });

  it("holds back an unfinished secret at the end", () => {
    expect(redactor.redactPartial("key: hunter2")).toBe("key: ");
    expect(redactor.redactPartial("key: h")).toBe("key: ");
  });

  it("keeps other text and redacts complete secrets", () => {
    expect(redactor.redactPartial("hunter2 is fine")).toBe("hunter2 is fine");
    expect(redactor.redactPartial("key: hunter2-long")).toBe(
      "key: [secret door]",
    );
    expect(redactor.redactPartial("hunter2-long, hunt")).toBe(
      "[secret door], ",
    );
  });
});

describe("createRedactor", () => {
  it("replaces exact values with the secret key", () => {
    const { redactor } = redactorFor({ "tok-123": "notion" });

    expect(redactor.redact("a tok-123 b tok-123")).toBe(
      "a [secret notion] b [secret notion]",
    );
    expect(redactor.redact("tok-12")).toBe("tok-12");
  });

  it("prefers the longest overlapping value and escapes patterns", () => {
    const { redactor } = redactorFor({ "a.b": "short", "a.b+c": "long" });

    expect(redactor.redact("x a.b+c y a.b z aXb")).toBe(
      "x [secret long] y [secret short] z aXb",
    );
  });

  it("hides every value that overlaps another one", () => {
    const { redactor } = redactorFor({ abcd1234: "a", "1234efghij": "b" });

    expect(redactor.redact("x abcd1234efghij y")).toBe("x [secret a, b] y");
  });

  it("hides overlapping values split across stream chunks", () => {
    const { redactor } = redactorFor({
      aaaa1111: "a",
      "1111bbbb": "b",
      bbbbcccc: "c",
    });

    expect(collect(redactor, ["abcdaaaa1111bbbb", "cccc tail"]).join("")).toBe(
      "abcd[secret a, b, c] tail",
    );
  });

  it("streams the same text as one redaction of the whole output", () => {
    const { redactor } = redactorFor({
      abcd1234: "a",
      "1234efghij": "b",
      bab: "s",
    });
    const alphabet = "ab1234cdefghij x";
    let seed = 7;
    const next = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % limit;
    };
    for (let run = 0; run < 2000; run++) {
      const text = Array.from(
        { length: next(40) },
        () => alphabet[next(alphabet.length)],
      ).join("");
      const chunks: string[] = [];
      for (let at = 0; at < text.length;) {
        const size = 1 + next(6);
        chunks.push(text.slice(at, at + size));
        at += size;
      }
      expect(collect(redactor, chunks).join("")).toBe(redactor.redact(text));
    }
  });

  it("picks up values added later", () => {
    const { redactor, add } = redactorFor({});
    expect(redactor.redact("later")).toBe("later");

    add("later", "new");
    expect(redactor.redact("later")).toBe("[secret new]");

    add("later", "moved");
    expect(redactor.redact("later")).toBe("[secret moved]");
  });

  it("redacts a value split across stream chunks", () => {
    const { redactor } = redactorFor({ "secret-value": "s" });

    const out = collect(redactor, ["before secr", "et-va", "lue after"]);

    expect(out.join("")).toBe("before [secret s] after");
    expect(out.some((text) => /secr(?!et s\])/.test(text))).toBe(false);
  });

  it("redacts a value split inside a UTF-8 character", () => {
    const { redactor } = redactorFor({ pässwört: "p" });
    const bytes = new TextEncoder().encode("x pässwört y");

    const out = collect(redactor, [
      bytes.slice(0, 4),
      bytes.slice(4, 7),
      bytes.slice(7),
    ]);

    expect(out.join("")).toBe("x [secret p] y");
  });

  it("emits a held back tail on flush", () => {
    const { redactor } = redactorFor({ "long-secret-value": "s" });

    expect(collect(redactor, ["ok", "long-sec"]).join("")).toBe("oklong-sec");
  });

  it("passes text through without values", () => {
    const { redactor } = redactorFor({});

    expect(collect(redactor, ["a", "b"])).toEqual(["a", "b"]);
  });
});

describe("redactResult", () => {
  it("redacts text output, structured output, details and diagnostics", () => {
    const { redactor } = redactorFor({ hunter2: "pw" });

    const result = redactResult(redactor, {
      output: [{ type: "text", text: "pw=hunter2" }],
      structuredOutput: { output: "hunter2", nested: ["hunter2", 1] },
      details: { note: "hunter2" },
      diagnostics: [{ severity: "error", message: "bad hunter2" }],
      control: { terminate: true },
    });

    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(result.control).toEqual({ terminate: true });
    expect(result.structuredOutput).toEqual({
      output: "[secret pw]",
      nested: ["[secret pw]", 1],
    });
  });
});

describe("redactTool", () => {
  const { redactor } = redactorFor({ "hunter2-secret": "pw" });

  function fakeApi() {
    const calls: unknown[] = [];
    const api = {
      outputWindow: {
        maxBytes: 10,
        maxLines: 1,
        minIntervalMs: 0,
        bytesPerSecond: 1,
      },
      output: (chunk: string | Uint8Array) => {
        calls.push(["output", chunk]);
      },
      retainedOutput: () => ({ text: "", truncated: false }),
      diagnostic: (diagnostic: unknown) => {
        calls.push(["diagnostic", diagnostic]);
      },
      details: (value: unknown) => {
        calls.push(["details", value]);
        return Promise.resolve();
      },
    } as unknown as ToolExecutionApi;
    return { api, calls };
  }

  it("redacts progress and turns off the output window", async () => {
    let window: unknown = "unset";
    const tool = redactTool(
      defineTool({
        name: "t",
        description: "t",
        parameters: Type.Object({}),
        execute: async (_args, api, context) => {
          window = api.outputWindow;
          api.output("start hunt");
          api.output("er2-sec");
          api.output("ret end");
          api.diagnostic({ severity: "info", message: "hunter2-secret" });
          await api.details({ note: "hunter2-secret" }, context);
          return { structuredOutput: { text: "hunter2-secret" } };
        },
      }),
      redactor,
    );
    const { api, calls } = fakeApi();

    const result = await tool.execute({}, api, BACKGROUND_CONTEXT);

    expect(window).toBeUndefined();
    expect(JSON.stringify([calls, result])).not.toMatch(/hunt|er2-sec/);
    expect(
      calls
        .filter((call) => (call as unknown[])[0] === "output")
        .map((call) => (call as unknown[])[1])
        .join(""),
    ).toBe("start [secret pw] end");
  });

  it("redacts the message of a thrown error and flushes held output", async () => {
    const tool = redactTool(
      defineTool({
        name: "t",
        description: "t",
        parameters: Type.Object({}),
        execute: (_args, api) => {
          api.output("tail hunter2-secret");
          return Promise.reject(new Error("failed with hunter2-secret"));
        },
      }),
      redactor,
    );
    const { api, calls } = fakeApi();

    await expect(tool.execute({}, api, BACKGROUND_CONTEXT)).rejects.toThrow(
      "failed with [secret pw]",
    );
    expect(calls.map((call) => (call as unknown[])[1]).join("")).toBe(
      "tail [secret pw]",
    );
  });

  it("redacts an error for logging", () => {
    const logged = redactErrorForLog(redactor, new Error("x hunter2-secret"));

    expect(JSON.stringify(logged)).not.toContain("hunter2-secret");
    expect(logged.message).toBe("x [secret pw]");
  });
});
