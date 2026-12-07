/**
 * Small user-facing decisions shared by the popup screens: header layout,
 * connection wording, receive-route asset note, and registration-service status.
 * Pure so tests can lock the copy without rendering React.
 */

export type UiLang = 'zh' | 'en';
export type HeaderAccountLayout = 'empty' | 'name' | 'nickname';

/** No local nickname: one header row. A nickname gets its own first line. */
export function headerAccountLayout(account: { label?: string } | null): HeaderAccountLayout {
  if (!account) return 'empty';
  return account.label?.trim() ? 'nickname' : 'name';
}

/** First header line: the local nickname when set, otherwise the on-chain name. */
export function headerPrimaryName(account: { name: string; label?: string }): string {
  const nick = account.label?.trim();
  return nick || account.name;
}

export function siteHost(origin: string): string {
  return origin.replace(/^https?:\/\//, '');
}

/** Account-list legend. Natural status, not a "green dot:" key. */
export function connectedSiteLine(origin: string, lang: UiLang): string {
  const host = siteHost(origin);
  return lang === 'zh' ? `已连接到 ${host}` : `Connected to ${host}`;
}

export function disconnectedSiteLine(origin: string, lang: UiLang): string {
  const host = siteHost(origin);
  return lang === 'zh' ? `未连接到 ${host}` : `Not connected to ${host}`;
}

export function siteFollowNote(accountName: string, lang: UiLang): string {
  return lang === 'zh'
    ? `账户 ${accountName} 已连接此站点。切换到此站点已连接的其它账户时，网页会跟着切换。`
    : `${accountName} is connected to this site. Switching to another account connected to it makes the page follow.`;
}

export function watchOnlyNote(lang: UiLang): string {
  return lang === 'zh' ? '观察账户：只能查看，不能签名' : 'Watch-only: view only, cannot sign';
}

/** `#/receive/<asset id>|<symbol>` so the receive page can name the asset without another lookup. */
export function receiveRouteArg(assetId: string, symbol: string): string {
  return `${assetId}|${symbol}`;
}

export function parseReceiveRouteArg(arg?: string): { assetId?: string; symbol?: string } {
  if (!arg) return {};
  const pipe = arg.indexOf('|');
  if (pipe > 0) {
    const assetId = arg.slice(0, pipe);
    const symbol = arg.slice(pipe + 1);
    if (/^1\.3\.\d+$/.test(assetId) && symbol) return { assetId, symbol };
  }
  if (/^1\.3\.\d+$/.test(arg)) return { assetId: arg };
  return {};
}

export function receiveAssetNote(symbol: string, lang: UiLang): string {
  return lang === 'zh'
    ? `当前资产：${symbol}。对方转到此账户名即可。`
    : `Asset: ${symbol}. The sender pays this account name.`;
}

/**
 * Whether a registration service is set for the network.
 * The address itself is never part of the label.
 */
export function registrationServiceStatus(configured: boolean, lang: UiLang): string {
  if (lang === 'en') return configured ? 'Configured' : 'Not configured';
  return configured ? '已配置' : '未配置';
}
