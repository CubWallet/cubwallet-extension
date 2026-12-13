import React, { useRef, useState } from 'react';
import { send } from './common';
import { useT } from './prefs';
import { applyPasswordCheck } from '../lib/risk-ack';
import { shownError } from '../lib/amount';

/**
 * Wallet-password field for a high-risk confirm.
 * Verification runs only when the user presses the button or Enter — never on change.
 */
export function useOwnerPassword() {
  const [password, setPassword] = useState('');
  const [verifiedPassword, setVerifiedPassword] = useState<string | null>(null);
  const [rejectedPassword, setRejectedPassword] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const seq = useRef(0);

  const apply = (next: ReturnType<typeof applyPasswordCheck>) => {
    setVerifiedPassword(next.verifiedPassword);
    setRejectedPassword(next.rejectedPassword);
    setFailure(next.failure);
  };

  const verify = async (): Promise<boolean> => {
    const attempt = password;
    const id = ++seq.current;
    if (!attempt) {
      apply(applyPasswordCheck({ password: '', ok: false }));
      return false;
    }
    setChecking(true);
    try {
      await send({ type: 'verifyPassword', password: attempt });
      if (id !== seq.current) return false;
      apply(applyPasswordCheck({ password: attempt, ok: true }));
      return true;
    } catch (e) {
      if (id !== seq.current) return false;
      apply(applyPasswordCheck({ password: attempt, ok: false, message: (e as Error).message }));
      return false;
    } finally {
      if (id === seq.current) setChecking(false);
    }
  };

  const reset = () => {
    seq.current += 1;
    setPassword('');
    setVerifiedPassword(null);
    setRejectedPassword(null);
    setFailure(null);
    setChecking(false);
  };

  return { password, setPassword, verifiedPassword, rejectedPassword, failure, checking, verify, reset };
}

export function OwnerPasswordFields({
  password, onChange, onVerify, error, busy, canVerify, verified,
}: {
  password: string;
  onChange: (value: string) => void;
  onVerify: () => void;
  error: string | null;
  busy: boolean;
  canVerify: boolean;
  verified: boolean;
}) {
  const t = useT();
  const shown = error === '密码错误'
    ? t('密码错误', 'Incorrect password')
    : error === '请输入钱包密码'
      ? t('请输入钱包密码', 'Enter the wallet password')
      : error ? shownError({ message: error }, t) : error;
  return (
    <>
      <input
        className="risk-name"
        type="password"
        data-testid="owner-pw"
        autoComplete="current-password"
        value={password}
        placeholder={t('钱包密码', 'Wallet password')}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          e.stopPropagation();
          if (canVerify && !busy && !verified) onVerify();
        }}
      />
      {verified ? (
        <div className="ok" data-testid="owner-pw-ok">{t('密码已确认', 'Password confirmed')}</div>
      ) : (
        <button type="button" className="primary wide" data-testid="owner-pw-verify" disabled={!canVerify || busy} onClick={onVerify}>
          {busy ? t('验证中…', 'Checking…') : t('确认密码', 'Confirm password')}
        </button>
      )}
      {shown ? <div className="error" role="alert" data-testid="owner-pw-error">{shown}</div> : null}
    </>
  );
}
