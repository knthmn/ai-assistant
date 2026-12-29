export function gmailPushEndpoint(
  appOrigin: string,
  connectionId: string,
): string {
  return new URL(`/api/webhooks/gmail/${connectionId}`, appOrigin).href;
}
