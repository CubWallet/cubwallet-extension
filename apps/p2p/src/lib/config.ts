/**
 * 主网已配置平台账户、托管登记账户、存档账户和仲裁人名单。
 * 基金会账户和评级发布账户仍为空，之后可由平台账户在链上发布 params 补充。
 * 委员会固定是 committee-account（1.2.0）。
 *
 * 平台账户是信任根：只有它发布的参数、仲裁人名单和仲裁规则才会被采用。
 * 平台账户为空时，不采用链上参数。任意账户发布的 params 不能当成基金会。
 * 这时用与订单广告哈希一致的广告里的基金会；对不上就无法核对。
 * 托管登记账户只负责创建和分配托管账户。代码里写了登记账户时优先用代码；没写时采用平台账户最新发布的 params.registrar。
 * 评级发布账户同样可以写在代码里，没写时采用 params.rating_publisher。登记账户不能发布这些全局记录。
 * 存档账户只在订单结束时接收托管权限。代码里的 archiveAccount 优先；和平台发布的 archive 不一致时两边都不用。
 */
import { ACCOUNT_RE, COMMITTEE_ACCOUNT, limitsFromParams, type ArbRulesRecord, type Limits, type ParamsRecord } from './protocol';

export interface P2pConfig {
  platformAccount: string | null;
  foundationAccount: string | null;
  /** 托管登记账户。为空时改用平台账户最新发布的 params.registrar。 */
  registrarAccount: string | null;
  /** 存档账户。为空时改用平台账户发布的 params.archive。 */
  archiveAccount: string | null;
  arbiterIds: string[];
  ratingPublisher: string | null;
  esUrl: string;
  apiUrls: string[];
  esLookbackMonths: number;
}

export const p2pConfig: P2pConfig = {
  platformAccount: '1.2.1865296',
  foundationAccount: null,
  registrarAccount: '1.2.1865297',
  archiveAccount: '1.2.1865298',
  arbiterIds: ['1.2.1865299', '1.2.1865300'],
  ratingPublisher: null,
  esUrl: 'https://es.bitshares.dev',
  apiUrls: ['https://api.bts.mobi'],
  esLookbackMonths: 6,
};

export const ES_URL = p2pConfig.esUrl;
export const API_URLS = p2pConfig.apiUrls;
export { COMMITTEE_ACCOUNT };

export interface PublishedConfig {
  params: { payer: string; record: ParamsRecord; at: number }[];
  arbiters: { payer: string; ids: string[]; at: number }[];
  rules: { payer: string; record: ArbRulesRecord; at: number }[];
}

export interface ResolvedConfig {
  platform: string | null;
  foundation: string | null;
  /** 托管登记账户。代码优先；平台账户未配置时不采用链上 params。 */
  registrar: string | null;
  /** 存档账户。代码和已发布的值冲突时为空，并把 archiveConflict 设为 true。 */
  archive: string | null;
  archiveConflict: boolean;
  arbiters: string[];
  ratingPublisher: string | null;
  limits: Limits;
  rules: ArbRulesRecord | null;
  /** 平台账户还没配置，链上参数没有被采用。 */
  unconfigured: boolean;
}

export function resolveConfig(config: P2pConfig, published: PublishedConfig): ResolvedConfig {
  const platform = accountOrNull(config.platformAccount);
  const configuredArbiters = config.arbiterIds.filter((id) => ACCOUNT_RE.test(id));
  if (!platform) {
    return {
      platform: null,
      foundation: accountOrNull(config.foundationAccount),
      registrar: accountOrNull(config.registrarAccount),
      archive: accountOrNull(config.archiveAccount),
      archiveConflict: false,
      arbiters: configuredArbiters,
      ratingPublisher: accountOrNull(config.ratingPublisher),
      limits: limitsFromParams(null),
      rules: null,
      unconfigured: true,
    };
  }
  const params = latest(published.params, platform)?.record ?? null;
  const list = latest(published.arbiters, platform)?.ids ?? null;
  const rules = latest(published.rules, platform)?.record ?? null;
  const fromParams = params?.foundation && ACCOUNT_RE.test(params.foundation) ? params.foundation : null;
  const archive = resolveArchive(config.archiveAccount, params?.archive);
  return {
    platform,
    foundation: accountOrNull(config.foundationAccount) ?? fromParams,
    registrar: accountOrNull(config.registrarAccount) ?? accountOrNull(params?.registrar),
    archive: archive.id,
    archiveConflict: archive.conflict,
    arbiters: list ?? configuredArbiters,
    ratingPublisher: accountOrNull(config.ratingPublisher) ?? accountOrNull(params?.rating_publisher),
    limits: limitsFromParams(params),
    rules,
    unconfigured: false,
  };
}

function resolveArchive(coded: string | null, published: string | null | undefined): { id: string | null; conflict: boolean } {
  const fromCode = accountOrNull(coded);
  const fromParams = accountOrNull(published);
  if (fromCode && fromParams && fromCode !== fromParams) return { id: null, conflict: true };
  return { id: fromCode ?? fromParams ?? null, conflict: false };
}

function latest<T extends { payer: string; at: number }>(rows: readonly T[], payer: string): T | undefined {
  return rows.filter((row) => row.payer === payer).sort((a, b) => a.at - b.at).at(-1);
}

function accountOrNull(id: string | null | undefined): string | null {
  return id && ACCOUNT_RE.test(id) ? id : null;
}
