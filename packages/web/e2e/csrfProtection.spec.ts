import test from "@playwright/test";

const expect = test.expect;

test.describe("CSRF protection", () => {
  test("rejects a cross-site form post to a procedure", async ({ request }) => {
    const response = await request.post("/api/rpc/chat/send", {
      multipart: {
        data: JSON.stringify({ json: { text: "from a form" }, meta: [] }),
      },
    });

    expect(response.status()).toBe(403);
  });

  test("accepts a procedure call with the CSRF header", async ({ request }) => {
    const response = await request.post("/api/rpc/chat/list", {
      headers: { "x-csrf-token": "orpc" },
      data: { json: {}, meta: [] },
    });

    expect(response.status()).toBe(200);
  });
});
