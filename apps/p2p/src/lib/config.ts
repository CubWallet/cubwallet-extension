/**
 * 平台账户、基金会账户和仲裁人名单都还没有确定。
 * 这里留空。不要在代码里写死真实账户。委员会固定是 committee-account（1.2.0）。
 *
 * 平台账户是信任根：只有它发布的参数、仲裁人名单和仲裁规则才会被采用。
 * 平台账户为空时，不采用链上的时限、仲裁人名单和规则，时限退回已确定的暂定默认值。
 * 最新一条 params 里的基金会账户仍然读取，方便平台账户还没填入时构造裁决。
 * 托管登记账户只负责创建和分配托管账户。它可以写在代码里，没写时采用平台账户最新发布的 params.registrar。
 * 评级发布账户同样可以写在代码里，没写时采用 params.rating_publisher。登记账户不能发布这些全局记录。
 */
import { ACCOUNT_RE, COMMITTEE_ACCOUNT, limitsFromParams, type ArbRulesRecord, type Limits, type ParamsRecord } from './protocol';

export interface P2pConfig {
  platformAccount: string | null;
  foundationAccount: string | null;
  /** 托管登记账户。为空时改用平台账户最新发布的 params.registrar。不要在这里写真实账户。 */
  registrarAccount: string | null;
  arbiterIds: string[];
  ratingPublisher: string | null;
  esUrl: string;
  apiUrls: string[];
  esLookbackMonths: number;
}

export const p2pConfig: P2pConfig = {
  platformAccount: null,
  foundationAccount: null,
  registrarAccount: null,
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
  /** 托管登记账户。代码优先；平台账户未配置时不采用链上 params。 */
  registrar: string | null;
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
    const newest = [...published.params].sort((a, b) => a.at - b.at).at(-1)?.record;
    return {
      platform: null,
      foundation: accountOrNull(config.foundationAccount) ?? accountOrNull(newest?.foundation),
      registrar: accountOrNull(config.registrarAccount),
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
  return {
    platform,
    foundation: accountOrNull(config.foundationAccount) ?? fromParams,
    registrar: accountOrNull(config.registrarAccount) ?? accountOrNull(params?.registrar),
    arbiters: list ?? configuredArbiters,
    ratingPublisher: accountOrNull(config.ratingPublisher) ?? accountOrNull(params?.rating_publisher),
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
