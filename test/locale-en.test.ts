import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_OPS, OPS_BY_NAME, normalizeOperations, type Operation } from '../src/lib/ops';
import { describeOperation, FIELD_LABELS, fieldLabel, type Resolved } from '../src/lib/describe';
import { confirmVisual } from '../src/lib/confirm-visual';
import { errorEnOf, localizeError } from '../src/lib/error-en';
import { wifToPrivateKey } from '../src/lib/keys';
import { normalizeBrainKey } from '../src/lib/brain-key';
import { shownError, type BiError } from '../src/lib/amount';
import { sampleOp } from './fixtures/op-samples';

const HAN = /[\u4e00-\u9fff]/;
const root = join(import.meta.dirname, '..');

const r: Resolved = {
  accounts: { '1.2.5': 'alice', '1.2.17': 'bob', '1.2.18': 'carol' },
  assets: {
    '1.3.0': { symbol: 'BTS', precision: 5 },
    '1.3.113': { symbol: 'CNY', precision: 4 },
    '1.3.1000': { symbol: 'TESTCOIN', precision: 0 },
    '1.3.1': { symbol: 'USD', precision: 4 },
  },
  myAccounts: ['1.2.5'],
  lang: 'en',
};

function op(name: string): Operation {
  const def = OPS_BY_NAME.get(name);
  const raw = sampleOp(name, '1.2.5');
  if (def?.virtual) return [OPS_BY_NAME.get(raw[0] as string)!.id, raw[1]] as Operation;
  return normalizeOperations([raw])[0] as Operation;
}

describe('English headlines', () => {
  for (const d of ALL_OPS) {
    it(d.name, () => {
      const v = confirmVisual(op(d.name), r);
      expect(v.headlineEn.length).toBeGreaterThan(0);
      expect(v.headlineEn).not.toMatch(HAN);
      expect(v.headlineZh).toMatch(HAN);
    });
  }

  it('names the feed and settlement operations', () => {
    expect(confirmVisual(op('asset_publish_feed'), r).headlineEn).toBe('Publish price feed');
    expect(confirmVisual(op('asset_update_bitasset'), r).headlineEn).toBe('Update smartcoin parameters');
    expect(confirmVisual(op('asset_update_feed_producers'), r).headlineEn).toBe('Update feed producers');
    expect(confirmVisual(op('asset_global_settle'), r).headlineEn).toBe('Globally settle asset');
  });
});

describe('English approval details', () => {
  it('every field label has English without Han', () => {
    for (const key of Object.keys(FIELD_LABELS)) {
      const en = fieldLabel(key, 'en');
      expect(en, key).not.toMatch(HAN);
      expect(fieldLabel(key, 'zh')).toContain(FIELD_LABELS[key]!);
    }
  });

  for (const d of ALL_OPS) {
    it(d.name, () => {
      const view = describeOperation(op(d.name), 0, r);
      expect(view.summary).not.toMatch(HAN);
      expect(view.headline).not.toMatch(HAN);
      expect(view.label).not.toMatch(HAN);
      for (const w of view.warnings) expect(w, view.name).not.toMatch(HAN);
      for (const [k, val] of view.rows) {
        expect(k, view.name).not.toMatch(HAN);
        if (typeof val === 'string' && !/[\u4e00-\u9fff]/.test(String((sampleOp(d.name, '1.2.5')[1] as { description?: string }).description ?? ''))) {
          expect(val, `${view.name} ${k}`).not.toMatch(HAN);
        }
      }
      if (view.nestedTitle) expect(view.nestedTitle).not.toMatch(HAN);
    });
  }
});

describe('bilingual import and background errors', () => {
  const tr = (zh: string, en: string) => en;

  it('import and key errors carry English', () => {
    expect(errorEnOf('链上不存在该账户')).toBe('This account does not exist on chain');
    expect(errorEnOf('该助记词或脑密钥没有关联任何链上账户')).toMatch(/not linked/);
    expect(errorEnOf('账户名或密码不正确(派生公钥与链上权限不匹配)')).toMatch(/incorrect/i);
    expect(localizeError('链上不存在该账户', 'zh')).toBe('链上不存在该账户');
    expect(() => normalizeBrainKey('   ')).toThrow(/空/);
    try { normalizeBrainKey('  '); } catch (e) { expect((e as BiError).en).toMatch(/empty/i); }
    try { wifToPrivateKey('not-a-wif'); } catch (e) {
      expect((e as BiError).message).toMatch(/WIF/);
      expect((e as BiError).en).toMatch(/WIF/);
      expect(shownError(e, tr)).toBe((e as BiError).en);
    }
  });

  it('dynamic and account-creation errors are English without the old wording', () => {
    expect(errorEnOf('节点地址格式不正确:ftp://x')).toBe('Invalid node URL: ftp://x');
    expect(errorEnOf('账户创建失败 (HTTP 503)')).toBe('Account creation failed (HTTP 503)');
    expect(errorEnOf('账户创建失败，请稍后再试')).toBe('Account creation failed, please try again later');
    expect(errorEnOf('该名称暂不能创建，请加入数字或连字符(-)')).toMatch(/hyphen/);
    expect(errorEnOf('owner:阈值必须是 ≥ 1 的整数')).toMatch(/threshold/);
    expect(errorEnOf('发行数量必须大于 0')).toMatch(/amount/i);
    expect(errorEnOf('无法连接任何节点: 超时')).toBe('Could not connect to any node: Timed out');
  });
});

describe('every static Chinese throw has English', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist' || name === 'dist-smoke') continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.ts') || name.endsWith('.tsx')) files.push(p);
    }
  };
  walk(join(root, 'src'));

  it('covers throw new Error literals', () => {
    const missing: string[] = [];
    const re = /throw new Error\(\s*(['"`])([\s\S]*?)\1\s*\)/g;
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(re)) {
        const body = m[2] ?? '';
        if (!HAN.test(body) || body.includes('${') || body.includes('t(')) continue;
        const en = errorEnOf(body);
        if (!en || HAN.test(en)) missing.push(`${file}: ${body}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
