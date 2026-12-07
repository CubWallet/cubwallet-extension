import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PASSWORD_REQUIRED, PASSWORD_WRONG, accountNameConfirmed, applyPasswordCheck, assessRiskAck, confirmedOwnerSubmit,
  type RiskAckInput,
} from '../src/lib/risk-ack';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

function owner(over: Partial<RiskAckInput> = {}): RiskAckInput {
  return {
    high: true,
    requiresOwner: true,
    typedName: 'alice',
    expectedName: 'alice',
    password: '',
    verifiedPassword: null,
    rejectedPassword: null,
    failure: null,
    ...over,
  };
}

describe('high-risk owner password', () => {
  it('keeps the wall up and approve disabled for a one-letter password that was not checked', () => {
    const gate = assessRiskAck(owner({ password: 'a' }));
    expect(gate.showWall).toBe(true);
    expect(gate.approveEnabled).toBe(false);
    expect(gate.passwordVerified).toBe(false);
    expect(gate.passwordError).toBeNull();
    expect(confirmedOwnerSubmit(gate, true)).toBeNull();
  });

  it('shows 密码错误 and stays on the wall when a one-letter password is rejected', () => {
    const checked = applyPasswordCheck({ password: 'a', ok: false, message: '密码错误' });
    const gate = assessRiskAck(owner({
      password: 'a',
      verifiedPassword: checked.verifiedPassword,
      rejectedPassword: checked.rejectedPassword,
      failure: checked.failure,
    }));
    expect(checked.verifiedPassword).toBeNull();
    expect(gate.passwordError).toBe(PASSWORD_WRONG);
    expect(gate.showWall).toBe(true);
    expect(gate.approveEnabled).toBe(false);
    expect(confirmedOwnerSubmit(gate, true)).toBeNull();
  });

  it('shows 密码错误 and does not enable approve for a wrong password', () => {
    const checked = applyPasswordCheck({ password: 'not-the-wallet-password', ok: false, message: '密码错误' });
    const gate = assessRiskAck(owner({
      password: 'not-the-wallet-password',
      verifiedPassword: checked.verifiedPassword,
      rejectedPassword: checked.rejectedPassword,
      failure: checked.failure,
    }));
    expect(gate.passwordError).toBe('密码错误');
    expect(gate.showWall).toBe(true);
    expect(gate.approveEnabled).toBe(false);
    expect(confirmedOwnerSubmit(gate, true)).toBeNull();
  });

  it('does not treat an empty password as verified', () => {
    const checked = applyPasswordCheck({ password: '', ok: true });
    const gate = assessRiskAck(owner({
      password: '',
      verifiedPassword: checked.verifiedPassword,
      rejectedPassword: checked.rejectedPassword,
      failure: checked.failure,
    }));
    expect(checked.failure).toBe(PASSWORD_REQUIRED);
    expect(checked.verifiedPassword).toBeNull();
    expect(gate.showWall).toBe(true);
    expect(gate.approveEnabled).toBe(false);
    expect(gate.passwordVerified).toBe(false);
  });

  it('lets the correct password proceed and submits the name the user typed', () => {
    const checked = applyPasswordCheck({ password: 'correct horse', ok: true });
    const gate = assessRiskAck(owner({
      typedName: 'Alice',
      expectedName: 'alice',
      password: 'correct horse',
      verifiedPassword: checked.verifiedPassword,
      rejectedPassword: checked.rejectedPassword,
      failure: checked.failure,
    }));
    expect(gate.passwordError).toBeNull();
    expect(gate.passwordVerified).toBe(true);
    expect(gate.showWall).toBe(false);
    expect(gate.approveEnabled).toBe(true);
    expect(gate.confirmName).toBe('Alice');
    expect(confirmedOwnerSubmit(gate, true)).toEqual({ ownerPassword: 'correct horse', confirmName: 'Alice' });
  });

  it('keeps the soft confirm disabled until the password is verified, even when the field is non-empty', () => {
    const gate = assessRiskAck(owner({ password: 'correct horse' }));
    expect(gate.passwordVerified).toBe(false);
    expect(gate.showWall).toBe(true);
    expect(gate.approveEnabled).toBe(false);
    expect(confirmedOwnerSubmit(gate, true)).toBeNull();
  });

  it('drops verification when the password changes after a successful check', () => {
    const gate = assessRiskAck(owner({ password: 'correct horse!', verifiedPassword: 'correct horse' }));
    expect(gate.passwordVerified).toBe(false);
    expect(gate.showWall).toBe(true);
    expect(gate.approveEnabled).toBe(false);
    expect(confirmedOwnerSubmit(gate, true)).toBeNull();
  });

  it('does not accept a prefix of the account name', () => {
    expect(accountNameConfirmed('ali', 'alice')).toBe(false);
    expect(accountNameConfirmed('alice', 'alice')).toBe(true);
    expect(accountNameConfirmed(' Alice ', 'alice')).toBe(true);
    const checked = applyPasswordCheck({ password: 'correct horse', ok: true });
    const gate = assessRiskAck(owner({
      typedName: 'ali',
      password: 'correct horse',
      verifiedPassword: checked.verifiedPassword,
    }));
    expect(gate.nameOk).toBe(false);
    expect(gate.showWall).toBe(true);
    expect(gate.approveEnabled).toBe(false);
    expect(confirmedOwnerSubmit(gate, true)).toBeNull();
  });

  it('keeps approve disabled when the transaction is already going to be refused', () => {
    const gate = assessRiskAck(owner({ password: 'correct horse', verifiedPassword: 'correct horse', txError: '权重不足' }));
    expect(gate.showWall).toBe(false);
    expect(gate.passwordVerified).toBe(true);
    expect(gate.approveEnabled).toBe(false);
    expect(confirmedOwnerSubmit(gate, true)).toBeNull();
  });

  it('keeps a non-password failure on the wall', () => {
    const checked = applyPasswordCheck({ password: 'correct horse', ok: false, message: '后台无响应' });
    const gate = assessRiskAck(owner({
      password: 'correct horse',
      verifiedPassword: checked.verifiedPassword,
      rejectedPassword: checked.rejectedPassword,
      failure: checked.failure,
    }));
    expect(gate.passwordError).toBe('后台无响应');
    expect(gate.showWall).toBe(true);
    expect(gate.approveEnabled).toBe(false);
  });
});

describe('high-risk name confirmation without an owner key', () => {
  it('stays on the wall until the full account name is typed', () => {
    const partial = assessRiskAck(owner({ requiresOwner: false, typedName: 'a', password: 'a' }));
    expect(partial.showWall).toBe(true);
    expect(partial.approveEnabled).toBe(false);
    const ready = assessRiskAck(owner({ requiresOwner: false, typedName: 'alice', password: '' }));
    expect(ready.showWall).toBe(false);
    expect(ready.approveEnabled).toBe(true);
    expect(ready.passwordVerified).toBe(false);
    expect(confirmedOwnerSubmit(ready, false)).toEqual({ confirmName: 'alice' });
    expect(confirmedOwnerSubmit(ready, false)).not.toHaveProperty('ownerPassword');
  });
});

describe('risk password surfaces', () => {
  const files = ['src/ui/ops-flow.tsx', 'src/ui/approval.tsx', 'src/ui/send.tsx', 'src/ui/security.tsx'];

  it('shares one gate and never treats a non-empty password as consent', () => {
    for (const file of files) {
      const src = read(file);
      expect(src, file).toContain('assessRiskAck(');
      expect(src, file).toContain('confirmedOwnerSubmit(');
      expect(src, file).toContain('useOwnerPassword(');
      expect(src, file).not.toMatch(/!!ownerPw|!!pw\)/);
    }
  });

  it('checks the password with verifyPassword only when the user asks, and the soft confirm still requires the flag', () => {
    const hook = read('src/ui/risk-password.tsx');
    expect(hook).toContain("type: 'verifyPassword'");
    expect(hook).not.toMatch(/useEffect\(/);
    expect(hook).toContain("e.key !== 'Enter'");
    expect(hook).toContain('e.preventDefault()');
    expect(hook).not.toContain('onSubmit');
    for (const file of ['src/ui/ops-flow.tsx', 'src/ui/approval.tsx', 'src/ui/send.tsx']) {
      const src = read(file);
      expect(src, file).toContain('disabled={!gate.approveEnabled}');
      expect(src, file).toContain('gate.showWall');
    }
    const security = read('src/ui/security.tsx');
    expect(security).toContain('gate.approveEnabled && phraseOk');
    expect(security).toContain('payload.confirmName');
    const ops = read('src/ui/ops-flow.tsx');
    expect(ops).not.toMatch(/onSubmit\(ownerPw|onSubmit\(pw\.password,\s*expectedName\)/);
    expect(ops).toContain('payload.confirmName');
  });

  it('leaves the paths that already call verifyPassword on submit', () => {
    const accounts = read('src/ui/accounts.tsx');
    expect(accounts).toContain("type: 'verifyPassword'");
    expect(accounts).toContain('data-testid="reveal-submit"');
    expect(accounts).toContain('data-testid="phrase-submit"');
    expect(accounts).toContain('data-testid="remove-owner-confirm"');
  });
});
