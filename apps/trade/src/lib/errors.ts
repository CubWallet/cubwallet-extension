/**
 * Turn wallet / chain / node failures into short bilingual trade-page messages.
 * Unknown errors keep a brief original snippet for debugging, without a stack.
 */

export type Translate = (zh: string, en: string) => string;

const MAX_SNIPPET = 120;

export function rawErrorMessage(e: unknown): string {
  if (e instanceof Error) return e.message || String(e);
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') {
    return (e as { message: string }).message;
  }
  return String(e ?? '');
}

function snippet(raw: string): string {
  const line = raw.split(/\r?\n/)[0]!.replace(/\s+/g, ' ').trim();
  if (line.length <= MAX_SNIPPET) return line;
  return `${line.slice(0, MAX_SNIPPET - 1)}…`;
}

function has(raw: string, re: RegExp): boolean {
  return re.test(raw);
}

/** Map a thrown value to a user-facing Chinese / English sentence. */
export function formatTradeError(e: unknown, t: Translate): string {
  const raw = rawErrorMessage(e).trim();
  if (!raw) return t('操作失败,请稍后重试', 'The operation failed. Please try again.');

  if (has(raw, /用户拒绝了请求|The user rejected the request|user rejected|rejected the request|denied|cancell?ed|用户关闭了确认窗口|The user closed the confirmation window/i)
    && !has(raw, /已取消操作|operation was cancelled/i)) {
    return t('你已取消签名,交易未提交', 'You cancelled the signature; nothing was submitted.');
  }
  if (has(raw, /钱包已锁定|请先解锁|The wallet is locked|Unlock the wallet first|wallet is locked/i)) {
    return t('钱包已锁定,请先解锁小熊钱包', 'The wallet is locked. Unlock CubWallet first.');
  }
  if (has(raw, /wallet not found|未检测到小熊钱包|扩展连接失败|CubWallet was not detected/i)) {
    return t('未检测到小熊钱包,请先安装并刷新页面', 'CubWallet was not detected. Install the extension and refresh the page.');
  }
  if (has(raw, /未授权:请先调用 bts_requestAccounts|Not authorized: call bts_requestAccounts first|wallet network unknown|无法读取钱包网络|无法确认钱包网络/i)) {
    return t('钱包未连接或网络状态未知,请重新连接后再试', 'The wallet is not connected or its network is unknown. Reconnect and try again.');
  }
  if (has(raw, /wallet is on .+switch to mainnet|请将钱包切换到主网|请在钱包中切换网络/i)) {
    return t('请将小熊钱包切换到 BitShares 主网', 'Switch CubWallet to BitShares mainnet.');
  }
  if (has(raw, /insufficient.*fee|fee.*insufficient|手续费不足|not enough BTS|BTS 余额不足以支付手续费|Insufficient.*fee|fee.*Insufficient Balance/i)) {
    return t('BTS 余额不足以支付网络手续费', 'Not enough BTS to pay the network fee.');
  }
  if (has(raw, /Insufficient Balance|insufficient[_\s-]?balance|余额不足|not enough balance/i)) {
    return t('余额不足,无法完成这笔交易', 'Insufficient balance for this transaction.');
  }
  if (has(raw, /min_to_receive|amount_to_receive|slippage|最低获得|未达到最低|price.*moved|价格已变动/i)) {
    return t('未达到最低获得量,价格可能已变动。请提高滑点或减少数量后重试', 'The minimum received amount was not met. The price may have moved; raise slippage or reduce the amount and try again.');
  }
  if (has(raw, /whitelist|blacklist|unauthorized|market_fee|不允许与|禁止与|市场白名单|市场黑名单|not authorized|not authorised/i)) {
    return t('该资产或市场受限制,当前账户无法完成这笔交易', 'This asset or market is restricted, so this account cannot complete the trade.');
  }
  if (has(raw, /timeout|timed out|请求超时|expired|交易已过期|交易过期|disconnected|WebSocket|websocket|closed|节点.*断开|无法连接/i)) {
    return t('交易过期或网络超时,请检查节点连接后重试', 'The transaction expired or the network timed out. Check the node connection and try again.');
  }

  const short = snippet(raw);
  return t(`操作失败:${short}`, `The operation failed: ${short}`);
}
