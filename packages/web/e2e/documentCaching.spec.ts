import test from "@playwright/test";

const expect = test.expect;

const ORIGIN = "http://localhost:3000";

test.describe("Document cacheability", () => {
  test("every document is no-store", async ({ request }) => {
    const urls = ["/"];

    for (const url of urls) {
      const response = await request.get(url, { maxRedirects: 0 });
      expect(response.status(), `${url} must be a document`).toBe(200);
      expect(
        response.headers()["cache-control"],
        `${url} must not be cacheable`,
      ).toBe("no-store");
    }
  });

  test("the service worker script is no-store", async ({ request }) => {
    const response = await request.get("/sw.js");
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("no-store");
  });

  test("refusals and redirects are no-store", async ({ request }) => {
    const cases = [
      { url: "/no-such-page", status: 404 },
      { url: `${ORIGIN}//example.com/`, status: 308 },
      { url: "/api/rpc/no-such-procedure", status: 404 },
    ];

    for (const { url, status } of cases) {
      const response = await request.get(url, { maxRedirects: 0 });
      expect(response.status(), `${url} must answer ${status.toString()}`).toBe(
        status,
      );
      expect(
        response.headers()["cache-control"],
        `${url} must not be cacheable`,
      ).toContain("no-store");
    }
  });
});
