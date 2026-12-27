import test from "node:test";
import assert from "node:assert/strict";
import {
  isEdgeTouch,
  hasHorizontalScrollAncestor,
  resolveTabSwipe,
  rubberBandOffset,
  shouldCommitSwipe,
  computeSettleDuration,
  attachMainTabSwipe,
} from "../tab-swipe.js";

test("resolveTabSwipe switches adjacent tabs without wrapping and enforces thresholds", () => {
  // 單元 (0) -> 錯題本 (1) -> 設定 (2)
  assert.deepEqual(
    resolveTabSwipe({ dx: -80, dy: 10, elapsedMs: 200, currentIndex: 0, totalTabs: 3 }),
    { nextIndex: 1, direction: 1 },
  );
  assert.deepEqual(
    resolveTabSwipe({ dx: -80, dy: 10, elapsedMs: 200, currentIndex: 1, totalTabs: 3 }),
    { nextIndex: 2, direction: 1 },
  );
  // No wrap-around at right end
  assert.equal(
    resolveTabSwipe({ dx: -80, dy: 10, elapsedMs: 200, currentIndex: 2, totalTabs: 3 }),
    null,
  );
  // 設定 (2) -> 錯題本 (1) -> 單元 (0)
  assert.deepEqual(
    resolveTabSwipe({ dx: 80, dy: -15, elapsedMs: 200, currentIndex: 2, totalTabs: 3 }),
    { nextIndex: 1, direction: -1 },
  );
  assert.deepEqual(
    resolveTabSwipe({ dx: 80, dy: -15, elapsedMs: 200, currentIndex: 1, totalTabs: 3 }),
    { nextIndex: 0, direction: -1 },
  );
  // No wrap-around at left end
  assert.equal(
    resolveTabSwipe({ dx: 80, dy: 5, elapsedMs: 200, currentIndex: 0, totalTabs: 3 }),
    null,
  );
  // Too short (button tap / jitter)
  assert.equal(
    resolveTabSwipe({ dx: -40, dy: 0, elapsedMs: 120, currentIndex: 0, totalTabs: 3 }),
    null,
  );
  // Vertical / diagonal scroll (|dx| < |dy| * 1.5)
  assert.equal(
    resolveTabSwipe({ dx: -70, dy: 50, elapsedMs: 200, currentIndex: 0, totalTabs: 3 }),
    null,
  );
  // Too slow (>= 700ms)
  assert.equal(
    resolveTabSwipe({ dx: -100, dy: 0, elapsedMs: 700, currentIndex: 0, totalTabs: 3 }),
    null,
  );
});

test("isEdgeTouch protects left and right iOS edge back-swipe zones", () => {
  assert.equal(isEdgeTouch(0, 390), true);
  assert.equal(isEdgeTouch(27, 390), true);
  assert.equal(isEdgeTouch(28, 390), false);
  assert.equal(isEdgeTouch(195, 390), false);
  assert.equal(isEdgeTouch(362, 390), false);
  assert.equal(isEdgeTouch(363, 390), true);
  assert.equal(isEdgeTouch(390, 390), true);
});

test("hasHorizontalScrollAncestor detects horizontally scrollable containers", () => {
  const boundary = { nodeType: 1 };
  const scroller = { nodeType: 1, scrollWidth: 600, clientWidth: 320, parentElement: boundary };
  const child = { nodeType: 1, scrollWidth: 100, clientWidth: 100, parentElement: scroller };
  const getStyle = el => (el === scroller ? { overflowX: "auto" } : { overflowX: "visible" });
  assert.equal(hasHorizontalScrollAncestor(child, boundary, getStyle), true);

  const nonScroll = { nodeType: 1, scrollWidth: 320, clientWidth: 320, parentElement: boundary };
  const child2 = { nodeType: 1, scrollWidth: 100, clientWidth: 100, parentElement: nonScroll };
  assert.equal(hasHorizontalScrollAncestor(child2, boundary, () => ({ overflowX: "auto" })), false);
});

test("attachMainTabSwipe honors guards for sub-screens, dialogs, controls, edges, scroll, and disabled tabs", () => {
  const listeners = new Map();
  const winListeners = new Map();
  let dialogOpen = false;
  const doc = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: type => listeners.delete(type),
    querySelector: sel => (sel === "dialog[open]" && dialogOpen ? {} : null),
  };
  const win = {
    innerWidth: 390,
    getComputedStyle: el => el._style ?? { overflowX: "visible" },
    addEventListener: (type, fn) => winListeners.set(type, fn),
    removeEventListener: type => winListeners.delete(type),
  };

  const home = { id: "home", hidden: false };
  const review = { id: "review", hidden: true };
  const settings = { id: "settings", hidden: true };
  const subScreen = { id: "quiz", hidden: true };
  let current = home;
  let reviewDisabled = false;
  const switched = [];

  const tabs = [
    { screen: home, id: "home", isDisabled: () => false },
    { screen: review, id: "review", isDisabled: () => reviewDisabled },
    { screen: settings, id: "settings", isDisabled: () => false },
  ];

  const detach = attachMainTabSwipe({
    tabs,
    getCurrentScreen: () => current,
    onSwitch: (tab, dir) => {
      switched.push(`${tab.id}:${dir}`);
      current.hidden = true;
      current = tab.screen;
      current.hidden = false;
    },
    doc,
    win,
  });

  const plainTarget = { nodeType: 1, closest: () => null, parentElement: home };
  const swipe = (x1, y1, x2, y2, { target = plainTarget, moveY = null, scrollDuring = false, cancel = false } = {}) => {
    listeners.get("touchstart")({ touches: [{ clientX: x1, clientY: y1 }], target });
    if (moveY !== null) {
      listeners.get("touchmove")({ touches: [{ clientX: x1 + 5, clientY: y1 + moveY }] });
    }
    if (scrollDuring) winListeners.get("scroll")();
    if (cancel) listeners.get("touchcancel")();
    listeners.get("touchend")({ changedTouches: [{ clientX: x2, clientY: y2 }] });
  };

  // Edge swipe ignored
  swipe(10, 200, 120, 200);
  assert.deepEqual(switched, []);

  // Swipe right on first tab does not wrap
  swipe(100, 200, 220, 200);
  assert.deepEqual(switched, []);

  // Disabled target tab does not switch
  reviewDisabled = true;
  swipe(260, 200, 140, 200);
  assert.deepEqual(switched, []);
  reviewDisabled = false;

  // Text node target works and switches home -> review -> settings
  const textTarget = { nodeType: 3, parentElement: plainTarget };
  swipe(260, 200, 140, 205, { target: textTarget });
  assert.deepEqual(switched, ["review:1"]);
  swipe(260, 200, 140, 200);
  assert.deepEqual(switched, ["review:1", "settings:1"]);

  // Swipe left on last tab does not wrap
  swipe(260, 200, 140, 200);
  assert.deepEqual(switched, ["review:1", "settings:1"]);

  // Ignored interactive control (slider / input / segmented)
  const sliderTarget = { nodeType: 1, closest: sel => (sel.includes("input") ? {} : null), parentElement: settings };
  swipe(100, 200, 240, 200, { target: sliderTarget });
  assert.deepEqual(switched, ["review:1", "settings:1"]);

  // Ignored horizontally scrollable container
  const hScroll = { nodeType: 1, scrollWidth: 500, clientWidth: 300, _style: { overflowX: "auto" }, parentElement: settings };
  const insideHScroll = { nodeType: 1, closest: () => null, parentElement: hScroll };
  swipe(100, 200, 240, 200, { target: insideHScroll });
  assert.deepEqual(switched, ["review:1", "settings:1"]);

  // Vertical movement cancels swipe
  swipe(100, 200, 240, 200, { moveY: 30 });
  assert.deepEqual(switched, ["review:1", "settings:1"]);

  // Window scroll cancels swipe
  swipe(100, 200, 240, 200, { scrollDuring: true });
  assert.deepEqual(switched, ["review:1", "settings:1"]);

  // Open dialog blocks swipe
  dialogOpen = true;
  swipe(100, 200, 240, 200);
  assert.deepEqual(switched, ["review:1", "settings:1"]);
  dialogOpen = false;

  // Sub-screen disables swipe
  current = subScreen;
  subScreen.hidden = false;
  swipe(100, 200, 240, 200);
  assert.deepEqual(switched, ["review:1", "settings:1"]);
  subScreen.hidden = true;
  current = settings;

  // Swipe right back to review -> home
  swipe(100, 200, 240, 200);
  swipe(100, 200, 240, 200);
  assert.deepEqual(switched, ["review:1", "settings:1", "review:-1", "home:-1"]);

  detach();
  assert.equal(listeners.size, 0);
  assert.equal(winListeners.size, 0);
});

test("rubberBandOffset, shouldCommitSwipe, and computeSettleDuration enforce physical feel", () => {
  // Rubber band damping is monotonic, preserves sign, and caps below 96px
  const small = rubberBandOffset(40, 390);
  const large = rubberBandOffset(400, 390);
  assert.ok(small > 0 && small < 40);
  assert.ok(large > small && large < 96);
  assert.equal(rubberBandOffset(-40, 390), -small);
  assert.equal(rubberBandOffset(0, 390), 0);

  // Commit by distance (>= 28% width)
  assert.equal(shouldCommitSwipe({ offset: -120, velocityPxPerMs: 0, viewportWidth: 390, hasNeighbor: true }), true);
  // Cancel if short & slow
  assert.equal(shouldCommitSwipe({ offset: -40, velocityPxPerMs: -0.1, viewportWidth: 390, hasNeighbor: true }), false);
  // Commit on fast flick (>= 0.35 px/ms, >= 28px)
  assert.equal(shouldCommitSwipe({ offset: -35, velocityPxPerMs: -0.5, viewportWidth: 390, hasNeighbor: true }), true);
  // Cancel if user flicks back in opposite direction
  assert.equal(shouldCommitSwipe({ offset: -150, velocityPxPerMs: 0.4, viewportWidth: 390, hasNeighbor: true }), false);
  // Never commit without neighbor (rubber band end)
  assert.equal(shouldCommitSwipe({ offset: 150, velocityPxPerMs: 0.8, viewportWidth: 390, hasNeighbor: false }), false);

  // Settle duration clamped within [180, 300]
  assert.ok(computeSettleDuration(50, 1.5) >= 180 && computeSettleDuration(50, 1.5) <= 300);
  assert.ok(computeSettleDuration(400, 0.2) >= 180 && computeSettleDuration(400, 0.2) <= 300);
});

test("attachMainTabSwipe tracks finger interactively, shows neighbor, rubber-bands ends, and supports reduced-motion", () => {
  const listeners = new Map();
  const winListeners = new Map();
  let reducedMotion = false;
  const makeScreen = (id, hidden) => {
    const classes = new Set();
    const evs = new Map();
    return {
      id,
      hidden,
      style: {},
      classList: {
        add: (...c) => c.forEach(x => classes.add(x)),
        remove: (...c) => c.forEach(x => classes.delete(x)),
        contains: c => classes.has(c),
      },
      addEventListener: (t, fn) => evs.set(t, fn),
      removeEventListener: t => evs.delete(t),
      triggerEnd: () => evs.get("transitionend")?.({ target: null }),
    };
  };
  const bodyClasses = new Set();
  const doc = {
    body: { classList: { add: c => bodyClasses.add(c), remove: c => bodyClasses.delete(c), contains: c => bodyClasses.has(c) } },
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: type => listeners.delete(type),
    querySelector: () => null,
  };
  const win = {
    innerWidth: 390,
    matchMedia: () => ({ matches: reducedMotion }),
    getComputedStyle: () => ({ overflowX: "visible" }),
    addEventListener: (type, fn) => winListeners.set(type, fn),
    removeEventListener: type => winListeners.delete(type),
  };

  const home = makeScreen("home", false);
  const review = makeScreen("review", true);
  const settings = makeScreen("settings", true);
  let current = home;
  const prepared = [];
  const previewed = [];
  const switched = [];

  const detach = attachMainTabSwipe({
    tabs: [
      { screen: home, id: "home", isDisabled: () => false },
      { screen: review, id: "review", isDisabled: () => false },
      { screen: settings, id: "settings", isDisabled: () => false },
    ],
    getCurrentScreen: () => current,
    onPrepare: tab => prepared.push(tab.id),
    onPreviewTab: tab => previewed.push(tab.id),
    onSwitch: (tab, dir, meta) => {
      switched.push(`${tab.id}:${dir}:${Boolean(meta?.interactive)}`);
      current.hidden = true;
      current = tab.screen;
      current.hidden = false;
    },
    doc,
    win,
  });

  const target = { nodeType: 1, closest: () => null, parentElement: home };
  // 1. Interactive drag left on home -> review appears as neighbor with live transform
  listeners.get("touchstart")({ touches: [{ clientX: 280, clientY: 200 }], target });
  listeners.get("touchmove")({ touches: [{ clientX: 160, clientY: 202 }], cancelable: true, preventDefault() {} });
  assert.equal(bodyClasses.has("is-tab-swiping"), true);
  assert.deepEqual(prepared, ["review"]);
  assert.equal(review.hidden, false);
  assert.equal(review.classList.contains("tab-swipe-neighbor"), true);
  assert.equal(home.style.transform, "translate3d(-120px, 0px, 0)");
  assert.equal(review.style.transform, "translate3d(270px, 0px, 0)");

  // Release past threshold -> tab bar previews immediately, settles on transitionend
  listeners.get("touchend")({ changedTouches: [{ clientX: 140, clientY: 202 }] });
  assert.deepEqual(previewed, ["review"]);
  assert.equal(switched.length, 0); // waiting for transitionend settle
  // Mid-animation interrupt by starting a new touch immediately finalizes commit!
  listeners.get("touchstart")({ touches: [{ clientX: 280, clientY: 200 }], target: { nodeType: 1, closest: () => null, parentElement: review } });
  assert.deepEqual(switched, ["review:1:true"]);
  assert.equal(current, review);

  // 2. Reduced motion commits immediately without waiting for transitionend
  reducedMotion = true;
  listeners.get("touchmove")({ touches: [{ clientX: 140, clientY: 200 }], cancelable: true, preventDefault() {} });
  listeners.get("touchend")({ changedTouches: [{ clientX: 140, clientY: 200 }] });
  assert.deepEqual(switched, ["review:1:true", "settings:1:true"]);
  assert.equal(current, settings);

  // 3. Rubber band at right end (settings dragging left) shows no neighbor and bounces back
  listeners.get("touchstart")({ touches: [{ clientX: 280, clientY: 200 }], target: { nodeType: 1, closest: () => null, parentElement: settings } });
  listeners.get("touchmove")({ touches: [{ clientX: 180, clientY: 200 }], cancelable: true, preventDefault() {} });
  assert.ok(settings.style.transform.startsWith("translate3d(-"));
  assert.equal(home.hidden, true);
  assert.equal(review.hidden, true);
  listeners.get("touchend")({ changedTouches: [{ clientX: 180, clientY: 200 }] });
  assert.equal(current, settings);
  assert.equal(settings.style.transform, "");

  // 4. Multi-touch mid-drag resets transform and hides neighbor cleanly
  reducedMotion = false;
  current = home;
  home.hidden = false;
  review.hidden = true;
  settings.hidden = true;
  listeners.get("touchstart")({ touches: [{ clientX: 300, clientY: 200 }], target });
  listeners.get("touchmove")({ touches: [{ clientX: 120, clientY: 200 }], cancelable: true, preventDefault() {} });
  assert.equal(home.style.transform, "translate3d(-180px, 0px, 0)");
  assert.equal(review.hidden, false);
  // Second finger touches down mid-drag -> must immediately clean up and hide neighbor
  listeners.get("touchstart")({ touches: [{ clientX: 120, clientY: 200 }, { clientX: 200, clientY: 250 }], target });
  assert.equal(home.style.transform, "");
  assert.equal(review.hidden, true);
  assert.equal(review.classList.contains("tab-swipe-neighbor"), false);
  assert.equal(bodyClasses.has("is-tab-swiping"), false);
  listeners.get("touchend")({ changedTouches: [{ clientX: 120, clientY: 200 }] });
  assert.equal(current, home);

  // 5. Blur / resize / visibilitychange mid-settle cleanly hides neighbor and restores tab bar preview
  previewed.length = 0;
  listeners.get("touchstart")({ touches: [{ clientX: 300, clientY: 200 }], target });
  listeners.get("touchmove")({ touches: [{ clientX: 120, clientY: 200 }], cancelable: true, preventDefault() {} });
  listeners.get("touchend")({ changedTouches: [{ clientX: 120, clientY: 200 }] });
  assert.deepEqual(previewed, ["review"]);
  // Interrupt via blur while settling
  winListeners.get("blur")();
  assert.equal(home.hidden, false);
  assert.equal(review.hidden, true);
  assert.equal(home.style.transform, "");
  assert.equal(review.style.transform, "");
  assert.equal(bodyClasses.has("is-tab-swiping"), false);
  assert.equal(previewed.at(-1), "home");

  // 6. Visible update banner offsets neighbor below banner and clips scrolled neighbor cleanly
  let savedReviewScroll = 0;
  const banner = { hidden: false, getBoundingClientRect: () => ({ top: 12, bottom: 110, height: 98 }) };
  home.getBoundingClientRect = () => ({ top: 122, bottom: 800, height: 678 });
  doc.querySelectorAll = sel => (sel.includes("#update-banner") ? [banner] : []);
  const detachBanner = attachMainTabSwipe({
    tabs: [
      { screen: home, id: "home", isDisabled: () => false },
      { screen: review, id: "review", isDisabled: () => false },
      { screen: settings, id: "settings", isDisabled: () => false },
    ],
    getCurrentScreen: () => current,
    getSavedScrollY: el => (el === review ? savedReviewScroll : 0),
    onSwitch: (tab) => { current.hidden = true; current = tab.screen; current.hidden = false; },
    doc,
    win,
  });
  // Unscrolled neighbor sits cleanly at contentTop = 122px with no clipPath
  listeners.get("touchstart")({ touches: [{ clientX: 280, clientY: 200 }], target });
  listeners.get("touchmove")({ touches: [{ clientX: 160, clientY: 200 }], cancelable: true, preventDefault() {} });
  assert.equal(review.style.transform, "translate3d(270px, 122px, 0)");
  assert.equal(review.style.clipPath, "");
  listeners.get("touchcancel")();
  assert.equal(review.style.transform, "");
  assert.equal(review.style.clipPath, "");
  // Scrolled neighbor (scrollY = 200) is clipped below bannerBottom = 110px
  savedReviewScroll = 200;
  listeners.get("touchstart")({ touches: [{ clientX: 280, clientY: 200 }], target });
  listeners.get("touchmove")({ touches: [{ clientX: 160, clientY: 200 }], cancelable: true, preventDefault() {} });
  assert.equal(review.style.transform, "translate3d(270px, -78px, 0)");
  assert.equal(review.style.clipPath, "inset(188px 0 0 0)");
  listeners.get("touchcancel")();
  assert.equal(review.style.clipPath, "");
  // Touch on #update-banner itself is ignored
  const bannerTarget = { nodeType: 1, closest: sel => (sel.includes("#update-banner") ? banner : null), parentElement: home };
  listeners.get("touchstart")({ touches: [{ clientX: 280, clientY: 60 }], target: bannerTarget });
  listeners.get("touchmove")({ touches: [{ clientX: 140, clientY: 60 }], cancelable: true, preventDefault() {} });
  assert.equal(home.style.transform, "");
  // Dynamic banner show & hide mid-drag immediately re-aligns neighbor without overlap or stale gap
  savedReviewScroll = 0;
  banner.hidden = true;
  home.getBoundingClientRect = () => ({ top: 12, bottom: 800, height: 788 });
  listeners.get("touchstart")({ touches: [{ clientX: 330, clientY: 200 }], target });
  listeners.get("touchmove")({ touches: [{ clientX: 60, clientY: 200 }], cancelable: true, preventDefault() {} });
  assert.equal(review.style.transform, "translate3d(120px, 12px, 0)");
  // Banner appears mid-drag -> next touchmove re-aligns neighbor to new contentTop = 149px
  banner.hidden = false;
  home.getBoundingClientRect = () => ({ top: 149, bottom: 800, height: 651 });
  listeners.get("touchmove")({ touches: [{ clientX: 40, clientY: 200 }], cancelable: true, preventDefault() {} });
  assert.equal(review.style.transform, "translate3d(100px, 149px, 0)");
  // Banner hides mid-drag -> next touchmove removes the 137px gap back to 12px
  banner.hidden = true;
  home.getBoundingClientRect = () => ({ top: 12, bottom: 800, height: 788 });
  listeners.get("touchmove")({ touches: [{ clientX: 50, clientY: 200 }], cancelable: true, preventDefault() {} });
  assert.equal(review.style.transform, "translate3d(110px, 12px, 0)");
  listeners.get("touchcancel")();
  // 7. A banner that shows or hides while the page is settling ends the animation at once
  let notify = null;
  win.MutationObserver = class {
    constructor(callback) { notify = callback; }
    observe() {}
    disconnect() { notify = null; }
  };
  for (const [hiddenBefore, endX, landsOn] of [[true, 100, review], [false, 100, review], [true, 310, home], [false, 310, home]]) {
    current = home; home.hidden = false; review.hidden = true;
    banner.hidden = hiddenBefore;
    listeners.get("touchstart")({ touches: [{ clientX: 330, clientY: 200 }], target });
    listeners.get("touchmove")({ touches: [{ clientX: endX, clientY: 200 }], cancelable: true, preventDefault() {} });
    listeners.get("touchend")({ changedTouches: [{ clientX: endX, clientY: 200 }] });
    notify(); // a class or style change alone leaves the animation running
    assert.equal(review.classList.contains("tab-swipe-neighbor"), true);
    assert.equal(current, home);
    banner.hidden = !hiddenBefore;
    notify();
    assert.equal(current, landsOn);
    assert.equal(review.hidden, landsOn !== review);
    assert.equal(home.hidden, landsOn !== home);
    for (const el of [home, review]) {
      assert.equal(el.style.transform, "");
      assert.equal(el.style.transition, "");
      assert.equal(el.classList.contains("tab-swipe-neighbor"), false);
    }
    assert.equal(notify, null);
  }
  delete win.MutationObserver;
  detachBanner();

  detach();
});
