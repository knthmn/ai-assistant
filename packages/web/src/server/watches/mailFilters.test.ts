import { describe, expect, it } from "vite-plus/test";

import { matchesMail, normalizeSender, addresses } from "./mailFilters";

const none = { from: [], to: [], subject: [] };
const mail = {
  from: '"billing@bank.example" <ada@mail.shop.example>',
  to: "Sam <sam@example.com>",
  cc: "Team <team@work.example>",
  subject: "Your  INVOICE for\n December",
};

describe("matchesMail", () => {
  it.each([
    [none, true],
    [{ ...none, from: ["shop.example"] }, true],
    [{ ...none, from: ["ada@mail.shop.example"] }, true],
    [{ ...none, from: ["other.example", "mail.shop.example"] }, true],
    [{ ...none, from: ["hop.example"] }, false],
    [{ ...none, from: ["bank.example"] }, false],
    [{ ...none, to: ["work.example"] }, true],
    [{ ...none, to: ["shop.example"] }, false],
    [{ ...none, subject: ["invoice for december"] }, true],
    [{ ...none, subject: ["receipt"] }, false],
    [{ from: ["shop.example"], to: [], subject: ["receipt"] }, false],
  ])("matches %j: %s", (filters, expected) => {
    expect(matchesMail(filters, mail)).toBe(expected);
  });
});

describe("addresses", () => {
  it.each([
    ["ada@example.com", "ada@example.com"],
    [
      '"Doe, Ada \\"x\\" <fake@evil.example>" <Ada@Example.com>',
      "ada@example.com",
    ],
    ["Ada (fake@evil.example) <ada@example.com>", "ada@example.com"],
    ["", ""],
  ])("reads the sender of %s", (header, expected) => {
    expect(addresses(header)).toEqual(expected ? [expected] : []);
  });

  it("matches whole subject words and phrases", () => {
    const filters = { ...none, subject: ["paid"] };
    for (const subject of ["unpaid", "paidly", "repAID later"])
      expect(matchesMail(filters, { ...mail, subject })).toBe(false);
    expect(matchesMail(filters, { ...mail, subject: "Order PAID!" })).toBe(
      true,
    );
  });
  it("matches quoted local parts and any author, but not bare domain text", () => {
    const filters = { ...none, from: ["billing@example.com"] };
    expect(
      matchesMail(filters, {
        ...mail,
        from: '"billing"@example.com, other@else.com',
      }),
    ).toBe(true);
    expect(
      matchesMail(
        { ...none, from: ["example.com"] },
        { ...mail, from: "example.com" },
      ),
    ).toBe(false);
  });
  it("does not parse angle brackets inside a quoted mailbox as another address", () => {
    expect(
      matchesMail(
        { ...none, from: ["trusted.example"] },
        {
          ...mail,
          from: 'Example <"<billing@trusted.example>"@other.example>',
        },
      ),
    ).toBe(false);
  });
  it("reads lists and groups", () => {
    expect(addresses('"A, B" <a@example.com>, Team: b@example.com;')).toEqual([
      "a@example.com",
      "b@example.com",
    ]);
  });

  it.each([
    ["Ada@Example.com", "ada@example.com"],
    ["@example.com", "example.com"],
    ["Example.com", "example.com"],
  ])("normalizes %s", (value, expected) => {
    expect(normalizeSender(value)._unsafeUnwrap()).toBe(expected);
  });

  it.each(["example", "a b@example.com", "Ada <ada@example.com>", "*.com", ""])(
    "refuses %j",
    (value) => {
      expect(normalizeSender(value).isErr()).toBe(true);
    },
  );
});
