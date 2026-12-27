import React, { useEffect, useState } from 'react';
import { useT } from './prefs';
import { parsePasswordCooldownSeconds, passwordCooldownLabel } from '../lib/password-cooldown';
import type { Lang } from './prefs';

export function PasswordField({
  value, onChange, testid, placeholder, autoFocus, disabled, autoComplete = 'current-password',
}: {
  value: string;
  onChange: (v: string) => void;
  testid?: string;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  autoComplete?: string;
}) {
  const t = useT();
  const [show, setShow] = useState(false);
  return (
    <div className="input-eye">
      <input
        type={show ? 'text' : 'password'}
        data-testid={testid}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoFocus={autoFocus}
        disabled={disabled}
        autoComplete={autoComplete}
      />
      <button type="button" className="link" data-testid={testid ? `${testid}-toggle` : 'pw-toggle'} onClick={() => setShow((v) => !v)}>
        {show ? t('隐藏', 'Hide') : t('显示', 'Show')}
      </button>
    </div>
  );
}

/** Parse the limiter message and tick the remaining seconds down to zero. */
export function usePasswordCooldown(error: string | null): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const sec = parsePasswordCooldownSeconds(error);
    if (sec) setLeft(sec);
  }, [error]);
  useEffect(() => {
    if (left <= 0) return;
    const id = window.setTimeout(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [left]);
  return left;
}

export function cooldownErrorText(error: string | null, left: number, lang: Lang): string | null {
  if (left > 0) return passwordCooldownLabel(left, lang);
  return error;
}
