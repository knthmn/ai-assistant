import { call } from "@orpc/server";
import { ok } from "neverthrow";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { secretRouter } from "@/server/endpoints/secret.router";
import { useTestDependencies } from "@/server/testUtils";

describe("secretRouter", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function context(cradle: Cradle = getContainer().cradle) {
    return { context: { headers: signedInHeaders(), cradle } };
  }

  function declare() {
    return getContainer()
      .cradle.secret.declare({ key: "a", mode: "reveal", hosts: [] })
      ._unsafeUnwrap().secret;
  }

  it("sets a value and never returns it", async () => {
    const secret = declare();

    const updated = await call(
      secretRouter.setValue,
      { id: secret.id, revision: secret.revision, value: "never-shown" },
      context(),
    );
    const list = await call(secretRouter.list, undefined, context());

    expect(updated).toMatchObject({ key: "a", valueSet: true });
    expect(list).toHaveLength(1);
    expect(JSON.stringify([updated, list])).not.toContain("never-shown");
  });

  it("strips undeclared service fields from output", async () => {
    const cradle = {
      ...getContainer().cradle,
      secret: {
        list: () => [
          {
            id: "1",
            revision: 1,
            key: "a",
            description: "",
            group: "",
            mode: "reveal",
            hosts: [],
            valueSet: true,
            valueSetAt: new Date(),
            pending: null,
            value: "must-not-leak",
            encryptedValue: "v1.x",
          },
        ],
        deleteValue: () =>
          ok({
            id: "1",
            revision: 2,
            key: "a",
            description: "",
            group: "",
            mode: "reveal",
            hosts: [],
            valueSet: false,
            valueSetAt: null,
            pending: null,
            placeholder: "AIA_SECRET_x",
          }),
      },
    } as unknown as Cradle;

    const list = await call(secretRouter.list, undefined, context(cradle));
    const deleted = await call(
      secretRouter.deleteValue,
      { id: "1", revision: 1 },
      context(cradle),
    );

    expect(JSON.stringify([list, deleted])).not.toMatch(
      /must-not-leak|v1\.x|AIA_SECRET/,
    );
  });

  it("maps stale revisions and missing proposals to errors", async () => {
    const secret = declare();

    await expect(
      call(
        secretRouter.setValue,
        { id: secret.id, revision: secret.revision + 1, value: "valid-value" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "SECRET_CHANGED", status: 409 });
    await expect(
      call(
        secretRouter.approve,
        { id: secret.id, revision: secret.revision },
        context(),
      ),
    ).rejects.toMatchObject({ code: "NO_PENDING_CHANGE", status: 409 });
    await expect(
      call(secretRouter.reject, { id: "missing", revision: 1 }, context()),
    ).rejects.toMatchObject({ code: "SECRET_NOT_FOUND", status: 404 });
  });

  it("rejects signed-out access", async () => {
    await expect(
      call(secretRouter.list, undefined, {
        context: { headers: new Headers(), cradle: getContainer().cradle },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });

  it("does not log a rejected value", async () => {
    const lines: string[] = [];
    const logger = pino(
      { level: "debug" },
      { write: (line: string) => lines.push(line) },
    );
    const cradle = { ...getContainer().cradle, logger };
    const secret = declare();
    const value = "rejected-super-secret\0";

    await expect(
      call(
        secretRouter.setValue,
        { id: secret.id, revision: secret.revision, value },
        context(cradle),
      ),
    ).rejects.toMatchObject({
      code: "INVALID_SECRET_VALUE",
      status: 400,
      data: { problem: "nul" },
    });
    await expect(
      call(
        secretRouter.setValue,
        {
          id: secret.id,
          revision: secret.revision,
          value: `rejected-super-secret${"x".repeat(9000)}`,
        },
        context(cradle),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(lines.join("\n")).not.toContain("rejected-super-secret");
  });
});
