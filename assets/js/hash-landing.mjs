// Where a #fragment link lands. Pure logic for wowchemy-navigation.js, unit-tested in tests/hash-landing.test.mjs.

// The CV and teaching pages fill their talks, awards and service blocks from data fetched after the page is parsed, so
// a target below them moves after the one-time scroll to it. These stop the following of a target at once.
const VISITOR_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
export const FOLLOW_CAP = 10000; // ms
const SETTLED = 3;

// A hash that is not a valid escape (/cv/#%) is compared as written instead of throwing.
export function decodeHash(hash) {
  try {
    return decodeURIComponent(hash);
  } catch {
    return hash;
  }
}

// The closed <details> to open so that a visitor sent to `target` sees its content: the target and every panel around
// it, plus the target's own panel when that is all it holds besides headings (the CV's Professional Service). A section
// with several panels, or with other content, keeps them as they are.
export function panelsToOpen(target) {
  const panels = [];
  for (let d = target.closest('details'); d; d = d.parentElement.closest('details')) panels.push(d);
  const inside = [...target.querySelectorAll('details')];
  const top = inside.filter((d) => !inside.some((other) => other !== d && other.contains(d)));
  if (top.length === 1) {
    const rest = target.cloneNode(true);
    rest.querySelector('details').remove();
    rest.querySelectorAll('h1, h2, h3, h4, h5, h6, script, style, template').forEach((el) => el.remove());
    const media = 'img, svg, picture, video, audio, iframe, canvas, table, form, input, button, select, a';
    if (!rest.textContent.trim() && !rest.querySelector(media)) panels.push(top[0]);
  }
  return panels.filter((d) => !d.open);
}

// Call `onUse` once if the visitor scrolls, taps, clicks or presses a key. Returns a function that stops listening.
export function watchInput(win, onUse) {
  const stop = () => VISITOR_INPUT.forEach((type) => win.removeEventListener(type, used, true));
  function used() {
    stop();
    onUse();
  }
  VISITOR_INPUT.forEach((type) => win.addEventListener(type, used, {capture: true, passive: true}));
  return stop;
}

// Keep the window at `position()` (a scroll offset) while late content moves it, jumping again without animation when the
// offset changes, or when the window comes to rest somewhere else (an earlier smooth scroll can finish past it). Once it
// has stayed on the offset, a move away from an unchanged offset is the visitor's (a scrollbar drag sends no event) and
// ends the following, as do visitor input, `cap` ms and the returned function.
export function followTarget(position, {win = window, cap = FOLLOW_CAP, every = 100} = {}) {
  let last = position();
  let before = win.scrollY;
  let there = 0; // ticks in a row on the offset
  const root = win.document.documentElement;
  root.style.overflowAnchor = 'none'; // scroll anchoring would move the window as blocks fill in
  const stop = () => {
    root.style.overflowAnchor = '';
    win.clearInterval(timer);
    win.clearTimeout(end);
    unwatch();
  };
  const jump = () => win.scrollTo({top: last, behavior: 'instant'});
  const unwatch = watchInput(win, stop);
  const timer = win.setInterval(() => {
    const top = position();
    const y = win.scrollY;
    if (top === null) return stop();
    if (top !== last) {
      last = top;
      there = 0;
      jump();
    } else if (Math.abs(y - top) <= 2) {
      there += 1;
    } else if (there >= SETTLED) {
      stop();
    } else {
      there = 0;
      if (y === before) jump();
    }
    before = y;
  }, every);
  const end = win.setTimeout(stop, cap);
  return stop;
}
