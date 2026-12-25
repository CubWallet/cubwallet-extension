/**
 * Backend high-risk confirmation. Preview and execute must use the same rule:
 * simulation high-risk, described risk, operation base risk, or owner authority.
 */
import { accountNameConfirmed } from './risk-ack';
import { OPS_BY_ID, type Operation, type Risk } from './ops';

export const HIGH_RISK_NAME_REQUIRED = '请输入账户名以确认高风险操作';
export const OWNER_NAME_REQUIRED = '请输入账户名以确认使用 owner 私钥';
export const OWNER_PASSWORD_REQUIRED = '请输入钱包密码以使用 owner 私钥';

export function operationsHaveHighBaseRisk(ops: Operation[], depth = 0): boolean {
  if (depth > 3) return false;
  for (const op of ops) {
    const def = OPS_BY_ID.get(op[0]);
    if ((def?.baseRisk ?? 'caution') === 'high') return true;
    if (def?.name === 'proposal_create') {
      const inner = ((op[1].proposed_ops as { op?: Operation }[] | undefined) ?? [])
        .map((w) => (w?.op ?? w) as Operation)
        .filter((x) => Array.isArray(x));
      if (operationsHaveHighBaseRisk(inner, depth + 1)) return true;
    }
  }
  return false;
}

export function transactionIsHighRisk(input: {
  simHighRisk?: boolean;
  simRisk?: Risk | string;
  descRisk?: Risk | string;
  ops?: Operation[];
  requiresOwner?: boolean;
}): boolean {
  if (input.requiresOwner) return true;
  if (input.simHighRisk) return true;
  if (input.simRisk === 'high' || input.descRisk === 'high') return true;
  if (input.ops && operationsHaveHighBaseRisk(input.ops)) return true;
  return false;
}

export function assertHighRiskConfirm(input: {
  high: boolean;
  requiresOwner: boolean;
  confirmName?: string;
  expectedName: string;
  ownerPassword?: string;
}): void {
  if (!input.high && !input.requiresOwner) return;
  if (!accountNameConfirmed(input.confirmName ?? '', input.expectedName)) {
    throw new Error(input.requiresOwner ? OWNER_NAME_REQUIRED : HIGH_RISK_NAME_REQUIRED);
  }
  if (input.requiresOwner && !input.ownerPassword) {
    throw new Error(OWNER_PASSWORD_REQUIRED);
  }
}

export function expectedSignerName(view: {
  ownerAccounts?: string[];
  signers?: { accountId: string }[];
  accounts?: Record<string, string>;
  simulation?: { confirmName?: string };
}): string {
  const simName = view.simulation?.confirmName?.trim();
  if (simName) return simName;
  const ownerId = view.ownerAccounts?.[0];
  if (ownerId) return view.accounts?.[ownerId] || ownerId;
  const signerId = view.signers?.[0]?.accountId;
  if (signerId) return view.accounts?.[signerId] || signerId;
  return '';
}
