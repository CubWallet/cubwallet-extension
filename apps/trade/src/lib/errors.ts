/**
 * Turn wallet / chain / node failures into short bilingual trade-page messages.
 * Unknown errors stay generic so the page never shows a raw English snippet.
 */

export type Translate = (zh: string, en: string) => string;

export function rawErrorMessage(e: unknown): string {
  if (e instanceof Error) return e.message || String(e);
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') {
    return (e as { message: string }).message;
  }
  return String(e ?? '');
}

function errorEn(e: unknown): string {
  if (e && typeof e === 'object' && 'en' in e && typeof (e as { en: unknown }).en === 'string') {
    return (e as { en: string }).en.trim();
  }
  return '';
}

function has(raw: string, re: RegExp): boolean {
  return re.test(raw);
}

function punctuateZh(s: string): string {
  if (!/[\u4e00-\u9fff]/.test(s)) return s;
  return s
    .replace(/,/g, '，')
    .replace(/;/g, '；')
    .replace(/\(/g, '（')
    .replace(/\)/g, '）')
    .replace(/\?/g, '？')
    .replace(/!/g, '！')
    .replace(/([\u4e00-\u9fff]):/g, '$1：')
    .replace(/:([\u4e00-\u9fff])/g, '：$1');
}

const GENERIC_ZH = '操作失败，请稍后重试。';
const GENERIC_EN = 'Something went wrong. Please try again.';

/** Map a thrown value to a user-facing Chinese / English sentence. */
export function formatTradeError(e: unknown, t: Translate): string {
  const raw = rawErrorMessage(e).trim();
  const enRaw = errorEn(e);
  const blob = `${raw}\n${enRaw}`;
  if (!raw && !enRaw) return t(GENERIC_ZH, GENERIC_EN);

  if (has(blob, /用户拒绝了请求|The user rejected the request|user rejected|rejected the request|denied|cancell?ed|用户关闭了确认窗口|The user closed the confirmation window/i)
    && !has(blob, /已取消操作|operation was cancelled/i)) {
    return t('你已取消签名，交易未提交。', 'You cancelled the signature. Nothing was submitted.');
  }
  if (has(blob, /钱包已锁定|请先解锁|The wallet is locked|Unlock the wallet first|wallet is locked/i)) {
    return t('钱包已锁定，请先解锁。', 'The wallet is locked. Unlock it first.');
  }
  if (has(blob, /wallet not found|未检测到小熊钱包|扩展连接失败|CubWallet was not detected/i)) {
    return t('未检测到小熊钱包，请连接钱包后再试。', 'CubWallet was not detected. Connect your wallet and try again.');
  }
  if (has(blob, /未授权:请先调用 bts_requestAccounts|Not authorized: call bts_requestAccounts first|wallet network unknown|无法读取钱包网络|无法确认钱包网络|no account/i)) {
    return t('钱包未连接，或无法确认钱包网络。请重新连接后再试。', 'The wallet is not connected, or its network could not be confirmed. Reconnect and try again.');
  }
  if (has(blob, /wallet is on .+switch to mainnet|请将钱包切换到主网|请在钱包中切换网络/i)) {
    return t('请把钱包切换到 BitShares 主网。', 'Switch the wallet to BitShares mainnet.');
  }
  if (has(blob, /insufficient.*fee|fee.*insufficient|手续费不足|not enough BTS|BTS 余额不足以支付|Insufficient.*fee|fee.*Insufficient Balance/i)) {
    return t('BTS 余额不足以支付网络手续费。', 'Not enough BTS to pay the network fee.');
  }
  if (has(blob, /Insufficient Balance|insufficient[_\s-]?balance|余额不足|not enough balance/i)) {
    return t('余额不足，无法完成这笔交易。', 'There is not enough balance for this trade.');
  }
  if (has(blob, /滑点无效|Slippage is invalid/i)) {
    return t('滑点设置无效，请重新选择。', 'The slippage setting is not valid. Choose it again.');
  }
  if (has(blob, /最大跳数须为|Max hops must be/i)) {
    return t('路径步数只能选 1、2 或 3。', 'Route steps must be 1, 2 or 3.');
  }
  if (has(blob, /min_to_receive|amount_to_receive|\bslippage\b|最低获得|最少获得|未达到最低|price.*moved|价格已变动/i)) {
    return t('没有达到最少获得数量，价格可能已经变化。请提高滑点或减少数量后再试。', 'The minimum received amount was not met. The price may have moved. Raise slippage or reduce the amount and try again.');
  }

  const allow = /^(\S+) 不允许与 (\S+) 交易[\(（]市场白名单[\)）]$/.exec(raw);
  if (allow) return t(`${allow[1]} 不能和 ${allow[2]} 交易。`, `${allow[1]} cannot trade with ${allow[2]}.`);
  const deny = /^(\S+) 禁止与 (\S+) 交易[\(（]市场黑名单[\)）]$/.exec(raw);
  if (deny) return t(`${deny[1]} 不能和 ${deny[2]} 交易。`, `${deny[1]} cannot trade with ${deny[2]}.`);
  if (has(blob, /whitelist|blacklist|unauthorized|market_fee|不允许与|禁止与|市场白名单|市场黑名单|not authorized|not authorised/i)) {
    return t('这个资产或市场有限制，当前账户无法完成这笔交易。', 'This asset or market is restricted, so this account cannot complete the trade.');
  }

  if (has(blob, /节点地址|node url|Invalid node/i)) {
    if (has(blob, /过长|too long/i)) return t('节点地址太长。', 'That node address is too long.');
    if (has(blob, /用户名或密码|username or password/i)) return t('节点地址不能包含用户名或密码。', 'A node address cannot include a username or password.');
    if (has(blob, /不能包含 #|cannot contain #/i)) return t('节点地址不能包含 #。', 'A node address cannot contain #.');
    return t('节点地址不正确。公共节点请用 wss://，本机可以用 ws:// 或 http://。', 'That node address is not valid. Public nodes use wss://. This computer can use ws:// or http://.');
  }

  if (has(blob, /报价失败|Quote failed|报价超时|报价服务|报价请求过于频繁|rate-limited|quote timed out|quote service|Quotes are rate-limited/i)) {
    if (has(blob, /过于频繁|rate-limited|too often/i)) return t('报价请求过于频繁，请稍后再试。', 'Quotes are being requested too often. Try again shortly.');
    if (has(blob, /超时|timed out/i)) return t('获取报价超时，请稍后重试。', 'The quote timed out. Try again later.');
    return t('暂时无法获取报价，请稍后重试。', 'A quote is not available right now. Try again later.');
  }
  if (has(raw, /预计得到为 0|预计获得为 0|兑换路径|两跳|第一跳|第二跳|流动池尚未注资|该流动池不包含|缺少资产参数|市场手续费过高|无法报价/)) {
    return t('这条兑换路径暂时不可用，请减少数量或改用限价单。', 'This swap route is not available. Reduce the amount or use a limit order.');
  }
  if (has(blob, /聚合|aggregator|hop must|operation format|disallowed operation|no swap operations|fill-or-kill|全部成交否则取消|操作账户必须是|操作格式无效|不允许的操作|缺少兑换操作/i)) {
    return t('这笔兑换暂时无法完成，请重新获取报价后再试。', 'This swap cannot be completed right now. Get a new quote and try again.');
  }
  if (has(blob, /建池服务暂不可用|Pool creation is unavailable/i)) {
    return t('建池服务暂不可用', 'Pool creation is unavailable right now');
  }
  if (has(blob, /该流动池已存在|This liquidity pool already exists/i)) {
    return t('该流动池已存在', 'This liquidity pool already exists');
  }
  if (has(blob, /刚好有人先建了池子|Someone created a pool first/i)) {
    return t('刚好有人先建了池子，已为你重新生成交易，请再确认一次', 'Someone created a pool first. A new transaction was generated; please confirm again.');
  }
  if (has(blob, /交易可能已提交|may have been submitted/i)) {
    return t('交易可能已提交，请稍后在我的仓位查看', 'The transaction may have been submitted. Check My positions later.');
  }
  if (has(blob, /交易已过期，已为你重新生成|The transaction expired/i)) {
    return t('交易已过期，已为你重新生成交易，请再确认一次', 'The transaction expired. A new one was generated; please confirm again.');
  }
  if (has(blob, /建池费已变化，已为你重新生成|The pool creation fee changed/i)) {
    return t('建池费已变化，已为你重新生成交易，请再确认一次', 'The pool creation fee changed. A new transaction was generated; please confirm again.');
  }
  if (has(blob, /这笔交易已经提交|already submitted/i)) {
    return t('这笔交易已经提交，请稍后在我的仓位查看', 'This transaction was already submitted. Check My positions later.');
  }
  if (has(blob, /当前链上手续费偏高，暂停建池|On-chain fees are high/i)) {
    return t('当前链上手续费偏高，暂停建池', 'On-chain fees are high right now, so pool creation is paused.');
  }
  if (has(blob, /不支持的方法: bts_signActiveTransaction|Unsupported method: bts_signActiveTransaction/i)) {
    return t('请更新小熊钱包后再创建流动池。', 'Update CubWallet before creating a pool.');
  }
  if (has(blob, /此请求只允许使用活跃权限签名|may only be signed with the active authority/i)) {
    return t('这笔交易需要当前账户的活跃权限签名。', 'This transaction must be signed with the active authority.');
  }

  if (has(blob, /cannot connect|no node reachable|chain_id mismatch|get_chain_id failed|connection closed/i)) {
    return t('暂时连不上 BitShares 节点，请稍后重试。', 'Cannot reach a BitShares node right now. Try again later.');
  }
  if (has(blob, /timeout|timed out|请求超时|expired|交易已过期|交易过期|disconnected|WebSocket|websocket|closed|节点.*断开|无法连接/i)) {
    return t('网络超时或交易已过期，请检查节点后再试。', 'The network timed out or the transaction expired. Check the node and try again.');
  }

  if (has(blob, /^bad price$|价格格式/i)) {
    return t('价格格式不正确。', 'The price format is not valid.');
  }
  if (has(blob, /amount and price must be > 0/i)) {
    return t('数量和价格必须大于 0。', 'Amount and price must be greater than 0.');
  }
  if (has(raw, /止盈价差格式不正确/)) return t('止盈价差格式不正确。', 'The take-profit spread format is not valid.');
  if (has(raw, /止盈数量格式不正确/)) return t('止盈数量格式不正确。', 'The take-profit size format is not valid.');
  if (has(raw, /止盈价差必须大于 0/)) return t('止盈价差必须大于 0。', 'The take-profit spread must be greater than 0.');
  if (has(raw, /止盈数量必须大于 0/)) return t('止盈数量必须大于 0。', 'The take-profit size must be greater than 0.');
  if (has(raw, /止盈价差不能超过/)) return t('止盈价差超出允许范围。', 'The take-profit spread is outside the allowed range.');
  if (has(raw, /止盈数量不能超过/)) return t('止盈数量不能超过 100%。', 'The take-profit size cannot exceed 100%.');
  if (has(raw, /止盈数量须在/)) return t('止盈数量须在 0% 到 100% 之间。', 'The take-profit size must be between 0% and 100%.');
  if (has(raw, /止盈有效期必须大于 0/)) return t('止盈有效期必须大于 0。', 'The take-profit lifetime must be greater than 0.');

  if (enRaw && /[\u4e00-\u9fff]/.test(raw) && !/https?:|wss?:|Error:|\bat\s+\S+:\d+|hop|aggregator|fill-or-kill/i.test(blob)) {
    return t(punctuateZh(raw), enRaw);
  }
  if (/[\u4e00-\u9fff]/.test(raw) && raw.length <= 80 && !/https?:|wss?:|Error:|\bat\s+\S+:\d+|聚合|第一跳|第二跳/.test(raw)) {
    return t(punctuateZh(raw), GENERIC_EN);
  }

  return t(GENERIC_ZH, GENERIC_EN);
}
