/**
 * Popup only: the 15px classic scrollbar pushed the fixed-width (360px) body wider than the viewport,
 * which drew a horizontal scrollbar on every long page. The native bar is hidden (see styles.css) and a
 * thin indicator is shown only while the page is scrolling, like a phone / macOS overlay scrollbar.
 */
export function thumbGeometry(scrollTop: number, scrollHeight: number, clientHeight: number): { top: number; height: number } | null {
  if (scrollHeight <= clientHeight + 1) return null;
  const height = Math.max(28, Math.round((clientHeight * clientHeight) / scrollHeight));
  const room = clientHeight - height;
  const maxScroll = scrollHeight - clientHeight;
  const top = Math.round((Math.min(Math.max(scrollTop, 0), maxScroll) / maxScroll) * room);
  return { top, height };
}

export function installOverlayScroll(): void {
  const html = document.documentElement;
  html.classList.add('overlay-scroll');
  const thumb = document.createElement('div');
  thumb.className = 'os-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  document.body.appendChild(thumb);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    const g = thumbGeometry(html.scrollTop, html.scrollHeight, html.clientHeight);
    if (!g) { html.classList.remove('is-scrolling'); return; }
    thumb.style.top = `${g.top}px`;
    thumb.style.height = `${g.height}px`;
    html.classList.add('is-scrolling');
    clearTimeout(timer);
    timer = setTimeout(() => html.classList.remove('is-scrolling'), 900);
  };
  window.addEventListener('scroll', update, { passive: true });
}
