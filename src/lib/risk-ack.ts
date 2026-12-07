/**
 * High-risk confirmation gate.
 *
 * A non-empty password is not consent. The wall stays up, and the later confirm
 * button stays disabled, until verifyPassword (or an equivalent owner unlock)
 * has accepted the exact string currently in the field. The name the user typed
 * is what gets submitted — never the prefilled expected name.
 */

export const PASSWORD_WRONG = '密码错误';
export const PASSWORD_REQUIRED = '请输入钱包密码';

export interface PasswordCheckResult {
  verifiedPassword: string | null;
  rejectedPassword: string | null;
  failure: string | null;
}

/** Result of one explicit password check. Keystrokes alone never call this. */
export function applyPasswordCheck(input: { password: string; ok: boolean; message?: string }): PasswordCheckResult {
  if (!input.password) {
    return { verifiedPassword: null, rejectedPassword: '', failure: PASSWORD_REQUIRED };
  }
  if (!input.ok) {
    const msg = input.message ?? '';
    const failure = !msg || msg.includes(PASSWORD_WRONG) ? PASSWORD_WRONG : msg;
    return { verifiedPassword: null, rejectedPassword: input.password, failure };
  }
  return { verifiedPassword: input.password, rejectedPassword: null, failure: null };
}

/** Full equality after trim and case-fold. A prefix is not a confirmation. */
export function accountNameConfirmed(typed: string, expected: string): boolean {
  return typed.trim().toLowerCase() === expected.trim().toLowerCase();
}

export interface RiskAckInput {
  /** Simulation marked the op high-risk, or the owner key is required. */
  high: boolean;
  requiresOwner: boolean;
  typedName: string;
  expectedName: string;
  /** Live password field. Never treated as proof by itself. */
  password: string;
  /** Exact password verifyPassword accepted, or null. */
  verifiedPassword: string | null;
  /** Exact password the last check rejected, or '' after an empty attempt, or null. */
  rejectedPassword: string | null;
  /** Message from that rejected attempt. */
  failure: string | null;
  txError?: string;
  busy?: boolean;
}

export interface RiskAck {
  nameOk: boolean;
  /** True only when requiresOwner and the current field is the verified password. */
  passwordVerified: boolean;
  /** The verified password when it is still the current field; otherwise null. */
  verifiedPassword: string | null;
  showWall: boolean;
  /** Soft confirm / approve. Requires passwordVerified when the owner key is needed. */
  approveEnabled: boolean;
  /** What the user typed. Not the prefilled expected name. */
  confirmName: string;
  passwordError: string | null;
}

export function assessRiskAck(input: RiskAckInput): RiskAck {
  const nameRequired = input.high || input.requiresOwner;
  const nameOk = nameRequired ? accountNameConfirmed(input.typedName, input.expectedName) : true;
  const passwordVerified = input.requiresOwner
    && input.verifiedPassword !== null
    && input.password.length > 0
    && input.password === input.verifiedPassword;
  const ownerOk = !input.requiresOwner || passwordVerified;
  const unlocked = nameOk && ownerOk;
  const showWall = (input.high || input.requiresOwner) && !unlocked;
  const rejectedNow = input.requiresOwner
    && !passwordVerified
    && input.rejectedPassword !== null
    && input.password === input.rejectedPassword;
  return {
    nameOk,
    passwordVerified,
    verifiedPassword: passwordVerified ? input.password : null,
    showWall,
    approveEnabled: unlocked && !showWall && !input.txError && !input.busy,
    confirmName: input.typedName,
    passwordError: rejectedNow ? (input.failure || PASSWORD_WRONG) : null,
  };
}

/**
 * Payload for the signed request. Null unless the gate is open.
 * ownerPassword is the string verifyPassword accepted, and confirmName is typed.
 */
export function confirmedOwnerSubmit(
  gate: RiskAck,
  requiresOwner: boolean,
): { ownerPassword?: string; confirmName: string } | null {
  if (!gate.approveEnabled) return null;
  if (requiresOwner) {
    if (!gate.passwordVerified || !gate.verifiedPassword) return null;
    return { ownerPassword: gate.verifiedPassword, confirmName: gate.confirmName };
  }
  return { confirmName: gate.confirmName };
}
