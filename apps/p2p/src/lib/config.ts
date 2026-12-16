/**
 * 平台账户、基金会账户和仲裁人名单都还没有确定。
 * 这里留空。不要在代码里写死真实账户。委员会固定是 committee-account（1.2.0）。
 *
 * 平台账户是信任根：只有它发布的参数、仲裁人名单和仲裁规则才会被采用。
 * 平台账户为空时，这些链上记录一律不采用，时限退回已确定的暂定默认值。
 */
import { ACCOUNT_RE, COMMITTEE_ACCOUNT, limitsFromParams, type ArbRulesRecord, type Limits, type ParamsRecord } from './protocol';

export interface P2pConfig {
  platformAccount: string | null;
  foundationAccount: string | null;
  arbiterIds: string[];
  ratingPublisher: string | null;
  esUrl: string;
  apiUrls: string[];
  esLookbackMonths: number;
}

export const p2pConfig: P2pConfig = {
  platformAccount: null,
  foundationAccount: null,
  arbiterIds: [],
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
  arbiters: string[];
  ratingPublisher: string | null;
  limits: Limits;
  rules: ArbRulesRecord | null;
  /** 平台账户还没配置，链上参数没有被采用。 */
  unconfigured: boolean;
}

export function resolveConfig(config: P2pConfig, published: PublishedConfig): ResolvedConfig {
  const platform = accountOrNull(config.platformAccount);
  const ratingPublisher = accountOrNull(config.ratingPublisher);
  const configuredArbiters = config.arbiterIds.filter((id) => ACCOUNT_RE.test(id));
  if (!platform) {
    return {
      platform: null,
      foundation: accountOrNull(config.foundationAccount),
      arbiters: configuredArbiters,
      ratingPublisher,
      limits: limitsFromParams(null),
      rules: null,
      unconfigured: true,
    };
  }
  const params = latest(published.params, platform)?.record ?? null;
  const list = latest(published.arbiters, platform)?.ids ?? null;
  const rules = latest(published.rules, platform)?.record ?? null;
  const fromParams = params?.foundation && ACCOUNT_RE.test(params.foundation) ? params.foundation : null;
  return {
    platform,
    foundation: accountOrNull(config.foundationAccount) ?? fromParams,
    arbiters: list ?? configuredArbiters,
    ratingPublisher,
    limits: limitsFromParams(params),
    rules,
    unconfigured: false,
  };
}

function latest<T extends { payer: string; at: number }>(rows: readonly T[], payer: string): T | undefined {
  return rows.filter((row) => row.payer === payer).sort((a, b) => a.at - b.at).at(-1);
}

function accountOrNull(id: string | null | undefined): string | null {
  return id && ACCOUNT_RE.test(id) ? id : null;
}
