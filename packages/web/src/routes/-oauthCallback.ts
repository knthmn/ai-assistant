import { OAuthCompleteInput } from "@/definitions/oauth.defn";

export type OAuthCallbackCapture =
  | { kind: "complete"; input: OAuthCompleteInput; providerError: boolean }
  | { kind: "invalid" };

const callbackParams = ["state", "code", "error"] as const;

export function captureOAuthCallback(
  location: Pick<Location, "href" | "pathname" | "hash">,
  history: Pick<History, "replaceState">,
): OAuthCallbackCapture {
  const url = new URL(location.href);
  history.replaceState(null, "", `${location.pathname}${location.hash}`);

  const values: Partial<Record<(typeof callbackParams)[number], string>> = {};
  for (const name of callbackParams) {
    const all = url.searchParams.getAll(name);
    if (all.length > 1) return { kind: "invalid" };
    if (all[0] !== undefined) values[name] = all[0];
  }
  if ((values.code === undefined) === (values.error === undefined)) {
    return { kind: "invalid" };
  }
  if (
    values.error &&
    /^AADSTS90094(?:1)?:/u.test(url.searchParams.get("error_description") ?? "")
  )
    values.error = "admin_consent_required";
  const parsed = OAuthCompleteInput.safeParse(values);
  if (!parsed.success) return { kind: "invalid" };
  return {
    kind: "complete",
    input: parsed.data,
    providerError: parsed.data.error !== undefined,
  };
}
