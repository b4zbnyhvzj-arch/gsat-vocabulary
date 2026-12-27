import test from "node:test";
import assert from "node:assert/strict";
import {
  isEdgeTouch,
  hasHorizontalScrollAncestor,
  resolveTabSwipe,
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
