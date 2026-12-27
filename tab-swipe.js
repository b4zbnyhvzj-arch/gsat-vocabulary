export const TAB_SWIPE_IGNORE =
  'input, textarea, select, option, [contenteditable="true"], [role="slider"], .segmented, .ios-switch, dialog, #tab-bar, #update-banner';

export const TAB_SWIPE_DEFAULTS = Object.freeze({
  edgeGuardPx: 28,
  lockDistancePx: 8,
  lockRatio: 1.25,
  minDistancePx: 56,
  commitFraction: 0.28,
  velocityThreshold: 0.35,
  minFlickDistancePx: 28,
  maxDurationMs: 700,
  minRatio: 1.5,
  verticalCancelPx: 14,
  settleMinMs: 180,
  settleMaxMs: 300,
  settleEasing: "cubic-bezier(0.22, 1, 0.36, 1)",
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

export function rubberBandOffset(dx, viewportWidth) {
  if (!Number.isFinite(dx) || dx === 0) return 0;
  const w = Math.max(1, Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390);
  const abs = Math.abs(dx);
  const maxPull = Math.min(w * 0.28, 96);
  const damped = (abs * 0.55 * maxPull) / (abs * 0.55 + maxPull);
  return Math.sign(dx) * damped;
}

export function shouldCommitSwipe({
  offset,
  velocityPxPerMs = 0,
  viewportWidth = 390,
  hasNeighbor = true,
  options = TAB_SWIPE_DEFAULTS,
}) {
  if (!hasNeighbor || !Number.isFinite(offset) || offset === 0) return false;
  const cfg = { ...TAB_SWIPE_DEFAULTS, ...options };
  const w = Math.max(1, Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390);
  const vx = Number.isFinite(velocityPxPerMs) ? velocityPxPerMs : 0;
  if (vx !== 0 && Math.sign(vx) !== Math.sign(offset) && Math.abs(vx) >= 0.25) return false;
  const distThreshold = Math.max(cfg.minDistancePx, w * cfg.commitFraction);
  const fastFlick = Math.abs(vx) >= cfg.velocityThreshold && Math.abs(offset) >= cfg.minFlickDistancePx;
  return Math.abs(offset) >= distThreshold || fastFlick;
}

export function computeSettleDuration(remainingPx, velocityPxPerMs = 0, options = TAB_SWIPE_DEFAULTS) {
  const cfg = { ...TAB_SWIPE_DEFAULTS, ...options };
  const dist = Math.max(0, Math.abs(remainingPx || 0));
  const speed = Math.max(0.6, Math.abs(velocityPxPerMs || 0));
  const raw = dist / speed;
  return Math.round(Math.max(cfg.settleMinMs, Math.min(cfg.settleMaxMs, raw)));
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

function prefersReducedMotion(win) {
  try {
    return Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

export function attachMainTabSwipe({
  tabs,
  getCurrentScreen,
  onSwitch,
  onPrepare,
  onPreviewTab,
  onDragEnd,
  getSavedScrollY = () => 0,
  canSwipe = () => true,
  doc = document,
  win = window,
  options = TAB_SWIPE_DEFAULTS,
}) {
  const cfg = { ...TAB_SWIPE_DEFAULTS, ...options };
  let gesture = null;
  let settling = null;
  let bannerObserver = null;

  const stopBannerObserver = () => {
    if (!bannerObserver) return;
    bannerObserver.disconnect();
    bannerObserver = null;
  };

  const bannerElements = () => (typeof doc.querySelectorAll === "function"
    ? [...doc.querySelectorAll("#load-status, #storage-warning, #update-banner")]
    : []);

  const bannerVisibilityKey = () => bannerElements().map(el => (el?.hidden ? "0" : "1")).join("");

  const setScreenTransform = (el, x, y = 0) => {
    if (!el?.style) return;
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };

  const clearScreenStyles = el => {
    if (!el) return;
    el.classList?.remove?.("tab-swipe-active", "tab-swipe-neighbor");
    if (el.style) {
      el.style.transform = "";
      el.style.transition = "";
      el.style.willChange = "";
      el.style.clipPath = "";
    }
  };

  const measureBannerOverlay = screen => {
    const scrollY = Number(win.scrollY) || 0;
    const rect = typeof screen?.getBoundingClientRect === "function" ? screen.getBoundingClientRect() : null;
    const contentTop = rect ? rect.top + scrollY : 0;
    let bannerBottom = 0;
    for (const el of bannerElements()) {
      if (!el || el.hidden || typeof el.getBoundingClientRect !== "function") continue;
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.bottom > bannerBottom) bannerBottom = r.bottom;
    }
    return { contentTop, bannerBottom };
  };

  const applyNeighborVertical = (state, neighborX) => {
    if (!state?.neighbor) return;
    const screen = state.active ?? state.screen;
    const layout = measureBannerOverlay(screen);
    state.contentTop = layout.contentTop;
    state.bannerBottom = layout.bannerBottom;
    state.bannerKey = bannerVisibilityKey();
    const neighborY = layout.contentTop - (state.neighborScrollY || 0);
    state.neighborY = neighborY;
    if (state.neighbor.style) {
      const clipTop = layout.bannerBottom > neighborY ? Math.ceil(layout.bannerBottom - neighborY) : 0;
      state.neighbor.style.clipPath = clipTop > 0 ? `inset(${clipTop}px 0 0 0)` : "";
    }
    if (Number.isFinite(neighborX)) setScreenTransform(state.neighbor, neighborX, neighborY);
  };

  const startBannerObserver = () => {
    stopBannerObserver();
    if (typeof win.MutationObserver !== "function") return;
    const targets = bannerElements();
    if (!targets.length) return;
    bannerObserver = new win.MutationObserver(() => {
      if (gesture && gesture.locked === "x" && gesture.neighbor) {
        const neighborX = gesture.neighborDirection > 0 ? gesture.width + gesture.offset : -gesture.width + gesture.offset;
        applyNeighborVertical(gesture, neighborX);
      } else if (settling && bannerVisibilityKey() !== settling.bannerKey) {
        // Moving the target would still animate the old gap or overlap away, so end here.
        finalizeSettling({ invokeCommit: true });
      }
    });
    for (const el of targets) {
      bannerObserver.observe(el, { attributes: true, attributeFilter: ["hidden", "class", "style"] });
    }
  };

  const hideNeighbor = state => {
    if (!state?.neighbor) return;
    const prev = state.neighbor;
    state.neighbor = null;
    state.neighborTab = null;
    state.neighborDirection = 0;
    state.neighborScrollY = 0;
    clearScreenStyles(prev);
    prev.hidden = true;
  };

  const finalizeSettling = ({ invokeCommit = true } = {}) => {
    if (!settling) return;
    const s = settling;
    settling = null;
    stopBannerObserver();
    if (s.timer) clearTimeout(s.timer);
    if (s.onEnd && s.active?.removeEventListener) {
      s.active.removeEventListener("transitionend", s.onEnd);
    }
    const didCommit = Boolean(s.commit && invokeCommit);
    doc.body?.classList?.remove?.("is-tab-swiping");
    clearScreenStyles(s.active);
    if (s.neighbor) {
      clearScreenStyles(s.neighbor);
      if (!didCommit) s.neighbor.hidden = true;
    }
    if (didCommit) {
      onSwitch(s.neighborTab, s.direction, { interactive: true });
    } else {
      if (s.active) s.active.hidden = false;
      onPreviewTab?.(s.activeTab);
    }
    onDragEnd?.({ committed: didCommit });
  };

  const cancelActiveDrag = () => {
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    stopBannerObserver();
    if (g.locked === "x") {
      doc.body?.classList?.remove?.("is-tab-swiping");
      clearScreenStyles(g.screen);
      hideNeighbor(g);
      onPreviewTab?.(g.activeTab);
      onDragEnd?.({ committed: false });
    }
  };

  const ensureNeighbor = (g, direction) => {
    if (g.neighborDirection === direction) return g.neighbor;
    hideNeighbor(g);
    const nextIndex = g.currentIndex + direction;
    if (nextIndex < 0 || nextIndex >= tabs.length) return null;
    const nextTab = tabs[nextIndex];
    if (!nextTab || nextTab.isDisabled?.()) return null;
    onPrepare?.(nextTab);
    const el = nextTab.screen;
    if (!el) return null;
    const scrollY = Math.max(0, Number(getSavedScrollY(el)) || 0);
    const neighborY = g.contentTop - scrollY;
    el.hidden = false;
    el.classList?.remove?.("nav-enter-forward", "nav-enter-back", "nav-enter-tab");
    el.classList?.add?.("tab-swipe-neighbor");
    if (el.style) {
      el.style.transition = "none";
      el.style.willChange = "transform";
      const clipTop = g.bannerBottom > neighborY ? Math.ceil(g.bannerBottom - neighborY) : 0;
      el.style.clipPath = clipTop > 0 ? `inset(${clipTop}px 0 0 0)` : "";
    }
    g.neighbor = el;
    g.neighborTab = nextTab;
    g.neighborDirection = direction;
    g.neighborScrollY = scrollY;
    g.neighborY = neighborY;
    return el;
  };

  const applyDragOffset = (g, rawDx) => {
    const direction = rawDx < 0 ? 1 : -1;
    const neighbor = ensureNeighbor(g, direction);
    const offset = neighbor ? rawDx : rubberBandOffset(rawDx, g.width);
    g.offset = offset;
    setScreenTransform(g.screen, offset, 0);
    if (neighbor) {
      const neighborX = direction > 0 ? g.width + offset : -g.width + offset;
      if (bannerVisibilityKey() !== g.bannerKey) {
        applyNeighborVertical(g, neighborX);
      } else {
        setScreenTransform(neighbor, neighborX, g.neighborY);
      }
    }
  };

  const computeVelocity = samples => {
    if (!samples || samples.length < 2) return 0;
    const last = samples[samples.length - 1];
    let first = samples[0];
    for (let i = samples.length - 2; i >= 0; i--) {
      if (last.t - samples[i].t >= 45) {
        first = samples[i];
        break;
      }
      first = samples[i];
    }
    const dt = last.t - first.t;
    if (dt <= 0) return 0;
    return (last.x - first.x) / dt;
  };

  const onTouchStart = event => {
    if (event.touches.length !== 1) {
      onInterrupt();
      return;
    }
    if (settling) finalizeSettling({ invokeCommit: true });
    const screen = getCurrentScreen();
    const currentIndex = tabs.findIndex(tab => tab.screen === screen);
    if (currentIndex < 0 || !screen || screen.hidden || !canSwipe()) {
      cancelActiveDrag();
      return;
    }
    if (doc.querySelector("dialog[open]")) {
      cancelActiveDrag();
      return;
    }
    const target = event.target?.nodeType === 1 ? event.target : event.target?.parentElement ?? null;
    const readStyle = typeof win.getComputedStyle === "function" ? node => win.getComputedStyle(node) : null;
    if (target?.closest?.(TAB_SWIPE_IGNORE) || hasHorizontalScrollAncestor(target, screen, readStyle)) {
      cancelActiveDrag();
      return;
    }
    const touch = event.touches[0];
    const width = Number.isFinite(win.innerWidth) && win.innerWidth > 0 ? win.innerWidth : 390;
    if (isEdgeTouch(touch.clientX, width, cfg.edgeGuardPx)) {
      cancelActiveDrag();
      return;
    }
    const now = Date.now();
    gesture = {
      x: touch.clientX,
      y: touch.clientY,
      time: now,
      width,
      screen,
      activeTab: tabs[currentIndex],
      currentIndex,
      locked: null, // null | "x" | "y"
      offset: 0,
      neighbor: null,
      neighborTab: null,
      neighborDirection: 0,
      neighborScrollY: 0,
      neighborY: 0,
      contentTop: 0,
      bannerBottom: 0,
      bannerKey: "",
      samples: [{ x: touch.clientX, t: now }],
    };
  };

  const onTouchMove = event => {
    if (!gesture || event.touches.length !== 1) {
      cancelActiveDrag();
      return;
    }
    const touch = event.touches[0];
    const dx = touch.clientX - gesture.x;
    const dy = touch.clientY - gesture.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (gesture.locked === null) {
      if (absY >= cfg.verticalCancelPx && absY >= absX) {
        gesture.locked = "y";
        gesture = null;
        return;
      }
      if (absX < cfg.lockDistancePx) return;
      if (absX < absY * cfg.lockRatio) {
        gesture.locked = "y";
        gesture = null;
        return;
      }
      gesture.locked = "x";
      const layout = measureBannerOverlay(gesture.screen);
      gesture.contentTop = layout.contentTop;
      gesture.bannerBottom = layout.bannerBottom;
      gesture.bannerKey = bannerVisibilityKey();
      startBannerObserver();
      doc.body?.classList?.add?.("is-tab-swiping");
      gesture.screen.classList?.remove?.("nav-enter-forward", "nav-enter-back", "nav-enter-tab");
      gesture.screen.classList?.add?.("tab-swipe-active");
      if (gesture.screen.style) {
        gesture.screen.style.transition = "none";
        gesture.screen.style.willChange = "transform";
      }
    }

    if (gesture.locked !== "x") return;
    if (event.cancelable) event.preventDefault();
    const now = Date.now();
    gesture.samples.push({ x: touch.clientX, t: now });
    if (gesture.samples.length > 8) gesture.samples.shift();
    applyDragOffset(gesture, dx);
  };

  const onTouchEnd = event => {
    if (!gesture || event.changedTouches.length !== 1) {
      cancelActiveDrag();
      return;
    }
    const g = gesture;
    gesture = null;
    if (g.screen !== getCurrentScreen() || g.screen.hidden || !canSwipe() || doc.querySelector("dialog[open]")) {
      if (g.locked === "x") {
        doc.body?.classList?.remove?.("is-tab-swiping");
        clearScreenStyles(g.screen);
        hideNeighbor(g);
      }
      return;
    }
    const touch = event.changedTouches[0];

    // Non-dragged quick synthetic swipe fallback (touchstart -> touchend without touchmove)
    if (g.locked !== "x") {
      const result = resolveTabSwipe({
        dx: touch.clientX - g.x,
        dy: touch.clientY - g.y,
        elapsedMs: Date.now() - g.time,
        currentIndex: g.currentIndex,
        totalTabs: tabs.length,
        options: cfg,
      });
      if (!result) return;
      const nextTab = tabs[result.nextIndex];
      if (nextTab.isDisabled?.()) return;
      onSwitch(nextTab, result.direction, { interactive: false });
      return;
    }

    const now = Date.now();
    g.samples.push({ x: touch.clientX, t: now });
    const vx = computeVelocity(g.samples);
    const hasNeighbor = Boolean(g.neighbor && g.neighborTab && !g.neighborTab.isDisabled?.());
    const commit = shouldCommitSwipe({
      offset: g.offset,
      velocityPxPerMs: vx,
      viewportWidth: g.width,
      hasNeighbor,
      options: cfg,
    });
    const direction = g.neighborDirection || (g.offset < 0 ? 1 : -1);
    const reduced = prefersReducedMotion(win);

    if (commit) onPreviewTab?.(g.neighborTab);

    if (reduced || !g.screen.style) {
      stopBannerObserver();
      doc.body?.classList?.remove?.("is-tab-swiping");
      clearScreenStyles(g.screen);
      if (g.neighbor) {
        clearScreenStyles(g.neighbor);
        if (!commit) g.neighbor.hidden = true;
      }
      if (commit) onSwitch(g.neighborTab, direction, { interactive: true });
      else onPreviewTab?.(g.activeTab);
      onDragEnd?.({ committed: commit });
      return;
    }

    const remainingPx = commit ? g.width - Math.abs(g.offset) : Math.abs(g.offset);
    const duration = computeSettleDuration(remainingPx, vx, cfg);
    const transition = `transform ${duration}ms ${cfg.settleEasing}`;
    g.screen.style.transition = transition;
    if (g.neighbor?.style) g.neighbor.style.transition = transition;

    const targetActiveX = commit ? -direction * g.width : 0;
    const targetNeighborX = commit ? 0 : direction * g.width;
    if (g.neighbor && bannerVisibilityKey() !== g.bannerKey) {
      applyNeighborVertical(g, targetNeighborX);
    } else if (g.neighbor) {
      setScreenTransform(g.neighbor, targetNeighborX, g.neighborY);
    }
    setScreenTransform(g.screen, targetActiveX, 0);

    const onEnd = ev => {
      if (ev && ev.target !== g.screen) return;
      finalizeSettling({ invokeCommit: true });
    };
    const timer = setTimeout(() => finalizeSettling({ invokeCommit: true }), duration + 40);
    settling = {
      active: g.screen,
      activeTab: g.activeTab,
      neighbor: g.neighbor,
      neighborTab: g.neighborTab,
      neighborScrollY: g.neighborScrollY,
      neighborY: g.neighborY,
      bannerKey: g.bannerKey,
      direction,
      commit,
      onEnd,
      timer,
    };
    g.screen.addEventListener?.("transitionend", onEnd);
  };

  const onScroll = () => {
    if (gesture && gesture.locked !== "x") gesture = null;
  };

  const onInterrupt = () => {
    cancelActiveDrag();
    finalizeSettling({ invokeCommit: false });
  };

  const onVisibilityChange = () => {
    if (doc.visibilityState === "hidden") onInterrupt();
  };

  doc.addEventListener("touchstart", onTouchStart, { passive: true });
  doc.addEventListener("touchmove", onTouchMove, { passive: false });
  doc.addEventListener("touchend", onTouchEnd, { passive: true });
  doc.addEventListener("touchcancel", onInterrupt, { passive: true });
  doc.addEventListener("visibilitychange", onVisibilityChange);
  win.addEventListener("scroll", onScroll, { passive: true });
  win.addEventListener("blur", onInterrupt);
  win.addEventListener("resize", onInterrupt);

  const detach = () => {
    onInterrupt();
    doc.removeEventListener("touchstart", onTouchStart);
    doc.removeEventListener("touchmove", onTouchMove);
    doc.removeEventListener("touchend", onTouchEnd);
    doc.removeEventListener("touchcancel", onInterrupt);
    doc.removeEventListener("visibilitychange", onVisibilityChange);
    win.removeEventListener("scroll", onScroll);
    win.removeEventListener("blur", onInterrupt);
    win.removeEventListener("resize", onInterrupt);
  };

  detach.finishSettling = () => finalizeSettling({ invokeCommit: true });
  detach.cancel = onInterrupt;
  return detach;
}
