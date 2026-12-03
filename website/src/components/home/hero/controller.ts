// Interactive hero: drag React surfaces from the tray into the phone, reorder them, x-ray, auto play.
// Plates are placed by `transform` only (CSS custom properties per location), so every move, landing and
// reflow is a transform transition: no layout property changes, so there is nothing to invert.
import { SCREEN, SLOT_TOPS, SURFACES, SWEEP_MS } from './scene';

/** Which plate sits in each slot (plate index or null). */
type Arrangement = (number | null)[];
type Loc = 'tray' | number;
/** How a plate travels to its new place: landing bounce, quick shift, spring back, or no motion. */
type Motion = 'land' | 'shift' | 'spring' | 'instant';

const EMPTY: Arrangement = SLOT_TOPS.map(() => null);
const DRAG_START_PX = 5;

const locOf = (arr: Arrangement, p: number): Loc => {
  const i = arr.indexOf(p);
  return i < 0 ? 'tray' : i;
};

const without = (arr: Arrangement, p: number): Arrangement => arr.map((v) => (v === p ? null : v));

/**
 * Puts plate `p` in slot `j`. If `j` is taken, the plates between `j` and the nearest free slot shift one
 * place toward it (a sortable list), preferring the slot `p` came from when two free slots are as near.
 */
export function moveInto(arr: Arrangement, p: number, j: number): Arrangement {
  const origin = arr.indexOf(p);
  const next = without(arr, p);
  if (next[j] === null) {
    next[j] = p;
    return next;
  }
  const free = next.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
  if (!free.length) return arr.slice();
  free.sort((a, b) => Math.abs(a - j) - Math.abs(b - j) || (a === origin ? -1 : b === origin ? 1 : a - b));
  const n = free[0];
  const step = n > j ? 1 : -1;
  for (let i = n; i !== j; i -= step) next[i] = next[i - step];
  next[j] = p;
  return next;
}

interface Drag {
  p: number;
  id: number;
  sx: number;
  sy: number;
  started: boolean;
  base: Arrangement;
  x0: number;
  y0: number;
  k: number;
  target: number | null;
}

export function mountHero(box: HTMLElement) {
  const q = <T extends Element>(sel: string) => box.querySelector<T>(sel)!;
  const screen = q<HTMLElement>('[data-nh-screen]');
  const xlayer = q<HTMLElement>('[data-nh-xray]');
  const scan = q<HTMLElement>('[data-nh-scan]');
  const caption = q<HTMLElement>('[data-nh-caption]');
  const live = q<HTMLElement>('[data-nh-live]');
  const xrayBtn = q<HTMLButtonElement>('[data-nh-xray-btn]');
  const playBtn = q<HTMLButtonElement>('[data-nh-play]');
  const resetBtn = q<HTMLButtonElement>('[data-nh-reset]');
  const plates = [...box.querySelectorAll<HTMLButtonElement>('[data-nh-plate]')];
  const slots = [...box.querySelectorAll<HTMLElement>('[data-nh-slot]')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  let arr: Arrangement = EMPTY.slice();
  let drag: Drag | null = null;
  let grab: { p: number; start: Arrangement } | null = null;
  let suppressClickUntil = 0;
  let xray = false;
  let sweep: Animation[] = [];
  let playing = false;
  let runId = 0;
  let timers: number[] = [];
  let leaving: Animation[] = [];

  const name = (p: number) => `${SURFACES[p]} surface`;
  /** " Rewards surface moves to slot 3." for each other plate that a move pushed to another slot. */
  const pushed = (before: Arrangement, after: Arrangement, p: number) =>
    after
      .map((v, i) => (v !== null && v !== p && before.indexOf(v) !== i ? ` ${name(v)} moves to slot ${i + 1}.` : ''))
      .join('');

  let liveTimer = 0;
  const announce = (msg: string) => {
    live.textContent = '';
    window.clearTimeout(liveTimer);
    liveTimer = window.setTimeout(() => (live.textContent = msg), 60);
  };

  /** Moves the plates on screen to `view`. `skip` is a plate the caller positions itself. */
  const show = (view: Arrangement, motion: Motion, skip?: number) => {
    plates.forEach((el, p) => {
      if (p === skip) return;
      const at = String(locOf(view, p));
      if (el.dataset.at === at) return;
      el.dataset.motion = motion;
      el.dataset.at = at;
    });
  };

  const refresh = () => {
    const placed = arr.filter((v) => v !== null).length;
    plates.forEach((el, p) => {
      const at = locOf(arr, p);
      const held = grab?.p === p;
      el.classList.toggle('is-grab', held);
      el.querySelector('[data-nh-where]')!.textContent =
        at === 'tray' ? `${name(p)}, in the tray` : `${name(p)}, in slot ${at + 1}${held ? ', picked up' : ''}`;
    });
    slots.forEach((s, i) => s.classList.toggle('is-full', arr[i] !== null));
    caption.textContent = xray
      ? 'X-ray: blue is native, amber is React.'
      : placed === 0
        ? 'Drag a React surface into the phone.'
        : placed < SLOT_TOPS.length
          ? `${placed} of ${SLOT_TOPS.length} React surfaces placed.`
          : 'Three React surfaces inside a native screen.';
    resetBtn.setAttribute('aria-disabled', String(placed === 0 && !xray));
  };

  const commit = (next: Arrangement, motion: Motion, skip?: number) => {
    arr = next.slice();
    show(arr, motion, skip);
    refresh();
  };

  // ---------- X-ray ----------

  const setXray = (on: boolean, animate = true): Promise<void> => {
    xray = on;
    xrayBtn.setAttribute('aria-pressed', String(on));
    sweep.forEach((a) => a.cancel());
    sweep = [];
    // Each placed plate turns amber (or back) when the scan line reaches its middle.
    plates.forEach((el, p) => {
      const at = locOf(arr, p);
      const mid = at === 'tray' ? 0 : SLOT_TOPS[at] + 38;
      el.style.setProperty('--xd', `${Math.round((mid / SCREEN.h) * SWEEP_MS)}ms`);
    });
    refresh();
    if (!animate || reduced.matches) {
      box.classList.remove('is-sweeping');
      box.classList.toggle('is-xray', on);
      return Promise.resolve();
    }
    box.classList.add('is-sweeping');
    box.classList.toggle('is-xray', on);
    const clip = on ? ['inset(0 0 100% 0)', 'inset(0 0 0% 0)'] : ['inset(0% 0 0 0)', 'inset(100% 0 0 0)'];
    const a = xlayer.animate({ clipPath: clip }, { duration: SWEEP_MS, easing: 'linear' });
    const b = scan.animate(
      { transform: ['translateY(0)', `translateY(${SCREEN.h}px)`], opacity: [1, 1] },
      { duration: SWEEP_MS, easing: 'linear' }
    );
    sweep = [a, b];
    return a.finished.then(
      () => box.classList.remove('is-sweeping'),
      () => undefined
    );
  };

  // ---------- Auto play ----------

  const setPlayLabel = (on: boolean) => {
    playBtn.querySelector('[data-nh-play-text]')!.textContent = on ? 'Stop' : 'Auto play';
    playBtn.classList.toggle('is-on', on);
  };

  const stopPlay = (say = true) => {
    if (!playing) return;
    runId++;
    playing = false;
    timers.forEach((t) => window.clearTimeout(t));
    timers = [];
    leaving.forEach((a) => a.cancel());
    leaving = [];
    setPlayLabel(false);
    if (say) announce('Auto play stopped.');
  };

  const play = async () => {
    const id = ++runId;
    playing = true;
    grab = null;
    setPlayLabel(true);
    announce('Auto play started.');
    const alive = () => id === runId;
    const wait = (ms: number) => new Promise<void>((r) => timers.push(window.setTimeout(r, ms)));
    const done = (msg: string) => {
      playing = false;
      setPlayLabel(false);
      announce(msg);
    };

    if (reduced.matches) {
      commit(SURFACES.map((_, i) => i), 'instant');
      await setXray(true, false);
      done('Auto play shows the finished screen in X-ray: blue is native, amber is React.');
      return;
    }
    if (xray) await setXray(false);
    if (!alive()) return;
    if (arr.some((v) => v !== null)) {
      commit(EMPTY, 'spring');
      await wait(700);
      if (!alive()) return;
    }
    for (let i = 0; i < SLOT_TOPS.length; i++) {
      const next = arr.slice();
      next[i] = i;
      commit(next, 'land');
      await wait(i < SLOT_TOPS.length - 1 ? 600 : 1000);
      if (!alive()) return;
    }
    await setXray(true);
    if (!alive()) return;
    await wait(2000);
    if (!alive()) return;
    await setXray(false);
    if (!alive()) return;
    await wait(400);
    if (!alive()) return;
    // Leave: the surfaces lift out of the phone, then appear back in the tray.
    const inners = plates.map((el) => el.querySelector<HTMLElement>('[data-nh-in]')!);
    leaving = inners.map((el) =>
      el.animate(
        [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-12px)', opacity: 0 }],
        { duration: 450, easing: 'ease-in', fill: 'forwards' }
      )
    );
    await Promise.all(leaving.map((a) => a.finished.catch(() => undefined)));
    if (!alive()) return;
    commit(EMPTY, 'instant');
    leaving.forEach((a) => a.cancel());
    leaving = inners.map((el) => el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350, easing: 'ease-out' }));
    await wait(350);
    leaving = [];
    if (!alive()) return;
    done('Auto play finished. Your turn: move the surfaces into the phone.');
  };

  // Any pointer or key interaction stops auto play (except pressing the Auto play button itself).
  const stopOnInput = (e: Event) => {
    if (!playing) return;
    const onPlay = e.target instanceof Node && playBtn.contains(e.target);
    if (onPlay && (e.type === 'pointerdown' || (e as KeyboardEvent).key === 'Enter' || (e as KeyboardEvent).key === ' '))
      return;
    stopPlay();
  };
  document.addEventListener('pointerdown', stopOnInput, true);
  document.addEventListener('keydown', stopOnInput, true);

  // ---------- Drag and drop ----------

  const vars = () => {
    const cs = getComputedStyle(box);
    const num = (n: string, d: number) => {
      const v = parseFloat(cs.getPropertyValue(n));
      return Number.isFinite(v) ? v : d;
    };
    return { s: num('--s', 1), ox: num('--ox', 0), sw: num('--sw', 560), sh: num('--sh', 520) };
  };

  /** The slot under the pointer: the nearest slot by height while the pointer is over the screen. */
  const slotAt = (x: number, y: number, s: number): number | null => {
    const r = screen.getBoundingClientRect();
    const m = 16 * s;
    if (x < r.left - m || x > r.right + m || y < r.top - m || y > r.bottom + m) return null;
    let best = 0;
    let bestD = Infinity;
    slots.forEach((el, i) => {
      const b = el.getBoundingClientRect();
      const d = Math.abs(y - (b.top + b.height / 2));
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };

  const setTarget = (d: Drag, target: number | null) => {
    if (d.target === target) return;
    d.target = target;
    slots.forEach((s, i) => s.classList.toggle('is-target', i === target));
    // The other plates make room (or close the gap) while the dragged one hovers.
    show(target === null ? without(d.base, d.p) : moveInto(d.base, d.p, target), 'shift', d.p);
  };

  const startDrag = (d: Drag) => {
    const el = plates[d.p];
    if (grab) grab = null;
    if (xray) setXray(xray, false); // keep the x-ray on, but stop a running sweep
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    d.x0 = m.e;
    d.y0 = m.f;
    d.k = m.a || 1;
    d.started = true;
    d.target = locOf(d.base, d.p) === 'tray' ? null : -1; // -1 forces the first setTarget to run
    el.classList.add('is-drag');
    box.classList.add('is-dragging');
    refresh();
  };

  const moveDrag = (d: Drag, x: number, y: number) => {
    const el = plates[d.p];
    const { s, ox, sw, sh } = vars();
    // Use the laid-out size (tray chips are square on narrow screens) rather than the desktop plate.
    const w = el.offsetWidth * d.k;
    const h = el.offsetHeight * d.k;
    const px = Math.min(Math.max(d.x0 + (x - d.sx) / s, ox), ox + sw - w);
    const py = Math.min(Math.max(d.y0 + (y - d.sy) / s, 0), sh - h);
    el.style.transform = `translate(${px}px, ${py}px) scale(${d.k})`;
    setTarget(d, slotAt(x, y, s));
  };

  const endDrag = (d: Drag, drop: boolean) => {
    const el = plates[d.p];
    const from = locOf(d.base, d.p);
    const target = drop ? d.target : from === 'tray' ? null : (from as number);
    const next = target === null || target < 0 ? without(d.base, d.p) : moveInto(d.base, d.p, target);
    el.classList.remove('is-drag');
    box.classList.remove('is-dragging');
    slots.forEach((s) => s.classList.remove('is-target'));
    el.dataset.motion = target === null || target < 0 ? 'spring' : 'land';
    el.style.transform = '';
    commit(next, 'shift', d.p);
    el.dataset.at = String(locOf(next, d.p));
    const to = locOf(next, d.p);
    if (!drop) announce(`Move cancelled. ${name(d.p)} is back ${from === 'tray' ? 'in the tray' : `in slot ${(from as number) + 1}`}.`);
    else if (to === 'tray') announce(from === 'tray' ? `${name(d.p)} is back in the tray.` : `${name(d.p)} returned to the tray.`);
    else if (from === 'tray') announce(`${name(d.p)} placed in slot ${to + 1}.${pushed(d.base, next, d.p)}`);
    else if (from !== to) announce(`${name(d.p)} moved to slot ${to + 1}.${pushed(d.base, next, d.p)}`);
  };

  // Escape cancels a pointer drag wherever focus is (Safari and Firefox do not focus a button on click).
  document.addEventListener('keydown', (e) => {
    const d = drag;
    if (e.key !== 'Escape' || !d?.started) return;
    drag = null;
    if (plates[d.p].hasPointerCapture(d.id)) plates[d.p].releasePointerCapture(d.id);
    endDrag(d, false);
    e.preventDefault();
  });

  plates.forEach((el, p) => {
    el.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0 || drag) return;
      drag = { p, id: e.pointerId, sx: e.clientX, sy: e.clientY, started: false, base: arr.slice(), x0: 0, y0: 0, k: 1, target: null };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const d = drag;
      if (!d || e.pointerId !== d.id) return;
      if (!d.started) {
        if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < DRAG_START_PX) return;
        startDrag(d);
      }
      e.preventDefault();
      moveDrag(d, e.clientX, e.clientY);
    });
    const finish = (e: PointerEvent, drop: boolean) => {
      const d = drag;
      if (!d || e.pointerId !== d.id) return;
      drag = null;
      if (d.started) {
        suppressClickUntil = performance.now() + 400;
        endDrag(d, drop);
      }
    };
    el.addEventListener('pointerup', (e) => finish(e, true));
    el.addEventListener('pointercancel', (e) => finish(e, false));
    el.addEventListener('lostpointercapture', (e) => finish(e, false));

    // Activation: Enter, Space, a click or a tap.
    el.addEventListener('click', (e) => {
      if (performance.now() < suppressClickUntil) return;
      const at = locOf(arr, p);
      if (at === 'tray') {
        const j = arr.indexOf(null);
        if (j < 0) return;
        commit(moveInto(arr, p, j), 'land');
        announce(`${name(p)} placed in slot ${j + 1}.`);
      } else if (e.detail === 0) {
        // Keyboard: pick up or drop.
        if (grab?.p === p) {
          grab = null;
          refresh();
          announce(`${name(p)} dropped in slot ${at + 1}.`);
        } else {
          grab = { p, start: arr.slice() };
          refresh();
          announce(
            `${name(p)} picked up in slot ${at + 1}. Up and down arrows move it, Enter drops it, Escape cancels.`
          );
        }
      }
    });

    el.addEventListener('keydown', (e) => {
      const at = locOf(arr, p);
      if (e.key === 'Escape') {
        if (grab?.p === p) {
          const start = grab.start;
          grab = null;
          commit(start, 'shift');
          const back = locOf(start, p);
          announce(`Move cancelled. ${name(p)} is back in slot ${(back as number) + 1}.`);
          e.preventDefault();
        }
        return;
      }
      if (at === 'tray') return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const j = at + (e.key === 'ArrowUp' ? -1 : 1);
        if (j < 0 || j >= SLOT_TOPS.length) {
          announce(`${name(p)} is already in the ${j < 0 ? 'top' : 'bottom'} slot.`);
          return;
        }
        const before = arr;
        commit(moveInto(arr, p, j), 'shift');
        announce(`${name(p)} moved to slot ${j + 1}.${pushed(before, arr, p)}`);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (grab?.p === p) grab = null;
        commit(without(arr, p), 'spring');
        announce(`${name(p)} returned to the tray.`);
      }
    });

    el.addEventListener('blur', () => {
      if (grab?.p !== p) return;
      grab = null;
      refresh();
    });
  });

  // ---------- Buttons ----------

  xrayBtn.addEventListener('click', () => {
    setXray(!xray);
    announce(xray ? 'X-ray on: blue is native, amber is React.' : 'X-ray off.');
  });
  playBtn.addEventListener('click', () => {
    if (playing) stopPlay();
    else play();
  });
  resetBtn.addEventListener('click', () => {
    if (resetBtn.getAttribute('aria-disabled') === 'true') return;
    stopPlay(false);
    grab = null;
    if (xray) setXray(false);
    commit(EMPTY, 'spring');
    announce('All surfaces are back in the tray.');
  });

  box.classList.add('is-ready');
  refresh();
}
