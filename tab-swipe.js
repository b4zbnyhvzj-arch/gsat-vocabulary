export const TAB_SWIPE_IGNORE =
  'input, textarea, select, option, [contenteditable="true"], [role="slider"], .segmented, .ios-switch, dialog, #tab-bar';

export const TAB_SWIPE_DEFAULTS = Object.freeze({
  edgeGuardPx: 28,
  minDistancePx: 56,
  maxDurationMs: 700,
  minRatio: 1.5,
  verticalCancelPx: 20,
});

export function isEdgeTouch(clientX, viewportWidth, edgeGuardPx = TAB_SWIPE_DEFAULTS.edgeGuardPx) {
  if (!Number.isFinite(clientX) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return false;
  return clientX < edgeGuardPx || clientX > viewportWidth - edgeGuardPx;
}

export function hasHorizontalScrollAncestor(target, boundary, getStyle = globalThis.getComputedStyle) {
  let node = target;
  while (node && node !== boundary) {
    const overflowX = typeof getStyle === "function" && node.nodeType === 1
      ? getStyle(node)?.overflowX
      : node.style?.overflowX;
    if ((overflowX === "auto" || overflowX === "scroll" || overflowX === "overlay") &&
        Number.isFinite(node.scrollWidth) && Number.isFinite(node.clientWidth) &&
        node.scrollWidth > node.clientWidth + 2) {
      return true;
    }
    node = node.parentElement ?? null;
  }
  return false;
}

export function resolveTabSwipe({ dx, dy, elapsedMs, currentIndex, totalTabs, options = TAB_SWIPE_DEFAULTS }) {
  const { minDistancePx, maxDurationMs, minRatio } = { ...TAB_SWIPE_DEFAULTS, ...options };
  if (!Number.isInteger(currentIndex) || currentIndex < 0 || currentIndex >= totalTabs) return null;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(elapsedMs)) return null;
  if (elapsedMs < 0 || elapsedMs >= maxDurationMs) return null;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < minDistancePx || absX < absY * minRatio) return null;
  const direction = dx < 0 ? 1 : -1;
  const nextIndex = currentIndex + direction;
  if (nextIndex < 0 || nextIndex >= totalTabs) return null;
  return { nextIndex, direction };
}

export function attachMainTabSwipe({
  tabs,
  getCurrentScreen,
  onSwitch,
  canSwipe = () => true,
  doc = document,
  win = window,
  options = TAB_SWIPE_DEFAULTS,
}) {
  const cfg = { ...TAB_SWIPE_DEFAULTS, ...options };
  let gesture = null;

  const cancel = () => { gesture = null; };

  const onTouchStart = event => {
    const screen = getCurrentScreen();
    const currentIndex = tabs.findIndex(tab => tab.screen === screen);
    if (currentIndex < 0 || !screen || screen.hidden || !canSwipe() || event.touches.length !== 1) {
      gesture = null;
      return;
    }
    if (doc.querySelector("dialog[open]")) {
      gesture = null;
      return;
    }
    const target = event.target?.nodeType === 1 ? event.target : event.target?.parentElement ?? null;
    const readStyle = typeof win.getComputedStyle === "function" ? node => win.getComputedStyle(node) : null;
    if (target?.closest?.(TAB_SWIPE_IGNORE) || hasHorizontalScrollAncestor(target, screen, readStyle)) {
      gesture = null;
      return;
    }
    const touch = event.touches[0];
    if (isEdgeTouch(touch.clientX, win.innerWidth, cfg.edgeGuardPx)) {
      gesture = null;
      return;
    }
    gesture = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
      screen,
      currentIndex,
    };
  };

  const onTouchMove = event => {
    if (!gesture || event.touches.length !== 1) {
      gesture = null;
      return;
    }
    const touch = event.touches[0];
    const dx = touch.clientX - gesture.x;
    const dy = touch.clientY - gesture.y;
    if (Math.abs(dy) > cfg.verticalCancelPx && Math.abs(dy) >= Math.abs(dx)) {
      gesture = null;
    }
  };

  const onTouchEnd = event => {
    if (!gesture || event.changedTouches.length !== 1) {
      gesture = null;
      return;
    }
    const { x, y, time, screen, currentIndex } = gesture;
    gesture = null;
    if (screen !== getCurrentScreen() || screen.hidden || !canSwipe() || doc.querySelector("dialog[open]")) return;
    const touch = event.changedTouches[0];
    const result = resolveTabSwipe({
      dx: touch.clientX - x,
      dy: touch.clientY - y,
      elapsedMs: Date.now() - time,
      currentIndex,
      totalTabs: tabs.length,
      options: cfg,
    });
    if (!result) return;
    const nextTab = tabs[result.nextIndex];
    if (nextTab.isDisabled?.()) return;
    onSwitch(nextTab, result.direction);
  };

  doc.addEventListener("touchstart", onTouchStart, { passive: true });
  doc.addEventListener("touchmove", onTouchMove, { passive: true });
  doc.addEventListener("touchend", onTouchEnd, { passive: true });
  doc.addEventListener("touchcancel", cancel, { passive: true });
  win.addEventListener("scroll", cancel, { passive: true });

  return () => {
    gesture = null;
    doc.removeEventListener("touchstart", onTouchStart);
    doc.removeEventListener("touchmove", onTouchMove);
    doc.removeEventListener("touchend", onTouchEnd);
    doc.removeEventListener("touchcancel", cancel);
    win.removeEventListener("scroll", cancel);
  };
}
