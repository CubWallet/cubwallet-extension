/** QR payload for the portfolio Receive dialog.
 *
 * CubWallet's send flow resolves a BitShares account name (the same payload
 * the wallet's own Receive screen encodes). There is no payment URI parser.
 */
export function receiveQrPayload(accountName: string): string {
  return accountName;
}
