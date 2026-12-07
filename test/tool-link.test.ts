import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOOL_SITE, openToolSite } from '../src/lib/tool-link';
import { PATHS } from '../src/ui/icon-paths';

const home = readFileSync(join(__dirname, '../src/ui/home.tsx'), 'utf8');

describe('BitShares tools site header button', () => {
  it('opens the tools site with the same new-tab helper as Trade', () => {
    expect(TOOL_SITE).toBe('https://bitshares-tool.deed.page/');
    const open = vi.fn();
    (globalThis as any).window = { open };
    delete (globalThis as any).chrome;
    openToolSite();
    expect(open).toHaveBeenCalledWith(TOOL_SITE, '_blank', 'noopener,noreferrer');
    const create = vi.fn();
    (globalThis as any).chrome = { tabs: { create } };
    openToolSite();
    expect(create).toHaveBeenCalledWith({ url: TOOL_SITE });
  });

  it('sits immediately to the right of the Trade icon and before the menu, with a wrench icon', () => {
    expect(PATHS.wrench).toMatch(/M14\.7 6\.3/);
    const right = home.split('topbar-right')[1] ?? '';
    expect(right).toMatch(/testid="trade-open"[\s\S]*?testid="tool-open"[\s\S]*?testid="menu"/);
    expect(right).toContain('icon="wrench"');
    expect(right).toContain("BitShares 工具");
    expect(right).toContain('BitShares Tools');
  });
});

afterEach(() => {
  delete (globalThis as any).chrome;
});
