/** Payload encoded into the pairing QR code. The phone parses this JSON and redeems `token`. */
export function pairingPayload(token: string): string {
  return JSON.stringify({ v: 1, app: 'nexora', token });
}

/** Pairing tokens are 32-128 url-safe characters on the backend. Used to reject malformed input early. */
export function isPlausiblePairingToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{32,128}$/.test(token);
}
