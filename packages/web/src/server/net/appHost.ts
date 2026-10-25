import { hostHeaderHostname, urlHostname } from "./addresses.ts";

export function createAppHostCheck(origin: string) {
  const appHostname = urlHostname(new URL(origin));

  return (request: Request): boolean => {
    const header = request.headers.get("host");
    return header !== null && hostHeaderHostname(header) === appHostname;
  };
}

export function misdirectedRequest(): Response {
  return new Response("Misdirected Request", {
    status: 421,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
