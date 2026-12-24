import React, { useEffect, useRef, useState } from 'react';
import { chain } from '../lib/chain';
import {
  HEAD_BLOCK_REFRESH_MS,
  applyHeadBlockOffline,
  applyHeadBlockSuccess,
  emptyHeadBlockView,
  fetchLatestHeadBlock,
  formatHeadBlockLabel,
  headBlockDocumentHidden,
  headBlockExplorerUrl,
  headBlockHoverTitle,
  shouldPollHeadBlock,
  shouldResetHeadBlock,
  visibleHeadBlockView,
  type HeadBlockView,
} from '../lib/head-block';
import { useLang, useT } from '../lib/i18n';
import { useSession } from '../lib/session';

export function useHeadBlock() {
  const { lang } = useLang();
  const s = useSession();
  const zh = lang !== 'en';
  const [view, setView] = useState<HeadBlockView>(() => emptyHeadBlockView({ network: s.network, node: s.node }));
  const scopeRef = useRef({ network: s.network, node: s.node });
  const inflightRef = useRef(false);
  const genRef = useRef(0);

  useEffect(() => {
    const next = { network: s.network, node: s.node };
    if (shouldResetHeadBlock(scopeRef.current, next)) {
      genRef.current += 1;
      inflightRef.current = false;
      setView(emptyHeadBlockView(next));
      scopeRef.current = next;
      return;
    }
    if (!s.chainReady) setView((cur) => applyHeadBlockOffline(cur));
    scopeRef.current = {
      network: s.network,
      node: s.node || scopeRef.current.node,
    };
  }, [s.network, s.node, s.chainReady]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const connected = s.chainReady && !!s.node && chain.network === s.network;
      if (!shouldPollHeadBlock({ connected, hidden: headBlockDocumentHidden() })) {
        if (!connected && alive) setView((cur) => applyHeadBlockOffline(cur));
        return;
      }
      if (inflightRef.current) return;
      inflightRef.current = true;
      const gen = genRef.current;
      const scope = { network: s.network, node: s.node };
      try {
        const info = await fetchLatestHeadBlock(chain);
        if (!alive || gen !== genRef.current) return;
        if (chain.network !== scope.network) return;
        if (info) setView((cur) => applyHeadBlockSuccess(cur, info, scope));
        else setView((cur) => applyHeadBlockOffline(cur));
      } catch {
        if (alive && gen === genRef.current) setView((cur) => applyHeadBlockOffline(cur));
      } finally {
        if (gen === genRef.current) inflightRef.current = false;
      }
    };
    void tick();
    const id = window.setInterval(() => { void tick(); }, HEAD_BLOCK_REFRESH_MS);
    const onVis = () => {
      if (!headBlockDocumentHidden()) void tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [s.chainReady, s.network, s.node, s.refreshKey]);

  const shown = visibleHeadBlockView(view, { network: s.network, node: s.node });
  const label = formatHeadBlockLabel(shown.number, zh);
  const href = headBlockExplorerUrl(s.network, shown.number);
  const title = headBlockHoverTitle({ time: shown.time, stale: shown.stale || !s.chainReady, zh });
  return { shown, label, href, title, stale: shown.stale || !s.chainReady };
}

export function HeadBlockCapsule() {
  const t = useT();
  const { shown, label, href, title, stale } = useHeadBlock();
  const className = `capsule head-block-capsule${stale ? ' stale' : ''}`;

  if (href) {
    return (
      <a
        className={className}
        data-testid="head-block"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={title}
        aria-label={label}
      >
        <span className="head-block-num">{label}</span>
      </a>
    );
  }

  return (
    <span className={className} data-testid="head-block" title={title || t('最新区块号', 'Latest block number')} aria-label={label}>
      <span className="head-block-num">{label}</span>
    </span>
  );
}

export { formatHeadBlockLabel };
