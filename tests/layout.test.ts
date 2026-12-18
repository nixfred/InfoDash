import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";

// Layout.js is a QML ".pragma library": strip the pragma and load it as plain JS.
const src = readFileSync(new URL("../Layout.js", import.meta.url), "utf8").replace(/^\.pragma library.*$/m, "");
const L: any = new Function(src + "; return { COLS, ROWS, MINS, classic, defaults, ids, valid, sanitize, overlaps, clampRect, place, placeNear, copy, copyRect, rectKey };")();

test("default layout is legal and tiles the whole grid", () => {
  const d = L.defaults();
  expect(L.valid(d)).toBe(true);
  let area = 0;
  for (const k of L.ids()) area += d[k].w * d[k].h;
  expect(area).toBe(L.COLS * L.ROWS);
});

test("sanitize falls back to defaults for junk or overlapping saves", () => {
  expect(L.sanitize(null)).toEqual(L.defaults());
  const bad = L.defaults(); bad.cpu = { ...bad.usb };
  expect(L.sanitize(bad)).toEqual(L.defaults());
  const small = L.defaults(); small.ledger.w = 2;
  expect(L.sanitize(small)).toEqual(L.defaults());
});

test("move into free space: no one else moves", () => {
  const d = L.classic();
  d.cpu = { x: 28, y: 0, w: 10, h: 5 };           // shrink to its minimum: rows 5-6 become free
  expect(L.valid(d)).toBe(true);
  const r = L.place(d, "cpu", { x: 28, y: 2, w: 10, h: 5 });
  expect(r).not.toBeNull();
  expect(r.fleet).toEqual(d.fleet);
  expect(r.gfx).toEqual(d.gfx);
  expect(r.cpu).toEqual({ x: 28, y: 2, w: 10, h: 5 });
});

test("move onto another panel pushes it clear, nothing overlaps", () => {
  const d = L.classic();
  const r = L.place(d, "stg", { x: 28, y: 7, w: 10, h: 7 });   // storage onto graphics (same size, packed)
  expect(r).not.toBeNull();
  expect(L.valid(r)).toBe(true);
  expect(r.stg).toEqual({ x: 28, y: 7, w: 10, h: 7 });
  expect(r.gfx).not.toEqual(d.gfx);
});

test("a push chains: pushed panels push the next one", () => {
  const e = L.classic();
  e.pw = { x: 0, y: 14, w: 24, h: 4 }; e.np = { x: 24, y: 14, w: 24, h: 4 };
  e.ledger = { x: 0, y: 18, w: 48, h: 3 };   // rows 21..23 free
  expect(L.valid(e)).toBe(true);
  const r = L.place(e, "ai", { x: 0, y: 2, w: 16, h: 14 }); // ai slides down over pw, which pushes ledger
  expect(r).not.toBeNull();
  expect(L.valid(r)).toBe(true);
  expect(r.pw.y).toBe(16);
  expect(r.ledger.y).toBeGreaterThanOrEqual(20);
});

test("impossible push returns null instead of a broken layout", () => {
  const d = L.classic();                       // fully packed
  const r = L.place(d, "ledger", { x: 0, y: 0, w: 48, h: 24 });
  expect(r === null || L.valid(r)).toBe(true);
});

test("resize cannot go below the minimum and stays in the grid", () => {
  const d = L.classic();
  const r = L.place(d, "ai", { x: 0, y: 0, w: 1, h: 1 });
  if (r) { expect(r.ai.w).toBeGreaterThanOrEqual(L.MINS.ai.w); expect(r.ai.h).toBeGreaterThanOrEqual(L.MINS.ai.h); }
  const c = L.clampRect({ x: 60, y: 40, w: 100, h: 100 }, "cpu");
  expect(c.x + c.w).toBeLessThanOrEqual(L.COLS);
  expect(c.y + c.h).toBeLessThanOrEqual(L.ROWS);
});

test("swap fallback on a packed screen", () => {
  const d = L.classic();
  const r = L.place(d, "cpu", { x: 38, y: 0, w: 10, h: 7 });   // onto mem, same size, grid full
  expect(r).not.toBeNull();
  expect(L.valid(r)).toBe(true);
  expect(r.cpu.x).toBe(38);
  expect(r.mem.x).toBe(28);
});

test("randomised moves always leave a legal layout or null", () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let cur = L.defaults();
  for (let i = 0; i < 2000; i++) {
    const id = L.ids()[Math.floor(rnd() * 10)];
    const o = cur[id];
    const rect = rnd() < 0.5
      ? { x: Math.floor(rnd() * 48), y: Math.floor(rnd() * 24), w: o.w, h: o.h }
      : { x: o.x, y: o.y, w: 1 + Math.floor(rnd() * 20), h: 1 + Math.floor(rnd() * 12) };
    const r = L.place(cur, id, rect);
    if (r) { expect(L.valid(r)).toBe(true); cur = r; }
  }
});

test("placeNear snaps a half-slot drop on a packed screen to a legal spot", () => {
  const d = L.classic();
  const exact = L.place(d, "cpu", { x: 21, y: 0, w: 10, h: 7 });
  expect(exact).toBeNull();                       // a half-slot drop cannot be satisfied exactly
  const near = L.placeNear(d, "cpu", { x: 21, y: 0, w: 10, h: 7 }, 8);
  expect(near).not.toBeNull();
  expect(L.valid(near)).toBe(true);
});

test("sanitize: missing, out-of-bounds, non-numeric, overlapping and too-small saves all fall back; extra keys and fractions are tolerated", () => {
  const d = L.defaults();
  const miss = L.copy(d); delete miss.cpu;
  expect(L.sanitize(miss)).toEqual(d);
  const oob = L.copy(d); oob.cpu.x = 47;
  expect(L.sanitize(oob)).toEqual(d);
  const nan = L.copy(d); (nan as any).cpu.w = "10";
  expect(L.sanitize(nan)).toEqual(d);
  const extra = L.copy(d); (extra as any).future = { x: 0, y: 0, w: 1, h: 1 };
  expect(L.sanitize(extra)).toEqual(d);                                   // unknown ids are ignored, a valid layout survives
  const frac = L.copy(d); frac.cpu = { x: 0.2, y: 0.4, w: 16.9, h: 7.1 };
  expect(L.valid(L.sanitize(frac))).toBe(true);
  expect(L.sanitize(5)).toEqual(d); expect(L.sanitize([])).toEqual(d);
});

test("placeNear fuzz: the dragged panel lands where asked or nearby, nothing overlaps, nobody else changes size", () => {
  let seed = 12345; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  let cur = L.defaults();
  for (let i = 0; i < 3000; i++) {
    const id = L.ids()[Math.floor(rnd() * 10)], o = cur[id];
    const rect = rnd() < 0.5
      ? { x: Math.floor(rnd() * 48), y: Math.floor(rnd() * 24), w: o.w, h: o.h }
      : { x: o.x, y: o.y, w: L.MINS[id].w + Math.floor(rnd() * 12), h: L.MINS[id].h + Math.floor(rnd() * 8) };
    const r = L.placeNear(cur, id, rect, 8);
    if (!r) continue;
    expect(L.valid(r)).toBe(true);
    for (const k of L.ids()) if (k !== id) { expect(r[k].w).toBe(cur[k].w); expect(r[k].h).toBe(cur[k].h); }
    cur = r;
  }
});

test("an impossible placement is refused (null), never a broken layout", () => {
  const d = L.classic();
  const r = L.place(d, "ledger", { x: 0, y: 0, w: 48, h: 24 });
  expect(r === null).toBe(true);
});

test("rectKey: pointer positions inside one cell share a key, so a drag recomputes once per cell, not once per event", () => {
  const d = L.classic();
  expect(L.rectKey({ x: 4.2, y: 3.1, w: 10, h: 7 }, "cpu")).toBe(L.rectKey({ x: 3.6, y: 2.6, w: 10, h: 7 }, "cpu"));
  expect(L.rectKey({ x: 4.2, y: 3.1, w: 10, h: 7 }, "cpu")).not.toBe(L.rectKey({ x: 5.2, y: 3.1, w: 10, h: 7 }, "cpu"));
  // the key is the clamped rectangle: below the minimum or off the grid gives the same key as the clamp does
  expect(L.rectKey({ x: -3, y: -3, w: 1, h: 1 }, "cpu")).toBe(`0,0,${L.MINS.cpu.w},${L.MINS.cpu.h}`);
  // a 1.5 s drag at 125 Hz: the pointer moves half a cell per event along a path across the screen
  const moved: Record<string, true> = {};
  let events = 0, calls = 0, last = "";
  for (let i = 0; i < 190; i++) {
    const r = { x: d.cpu.x + i * 0.2, y: d.cpu.y + Math.sin(i / 20) * 3, w: d.cpu.w, h: d.cpu.h };
    events++;
    const k = L.rectKey(r, "cpu");
    if (k === last) continue;
    last = k; calls++; moved[k] = true;
    L.placeNear(d, "cpu", r, 8);
  }
  expect(calls).toBeLessThan(events / 3);                                               // at most a third of the events reach placeNear
});

test("clampRect guards NaN/undefined inputs and placeNear picks strictly optimal Manhattan distance", () => {
  expect(L.clampRect({ x: NaN, y: NaN, w: NaN, h: NaN }, "cpu")).toEqual({ x: 0, y: 0, w: L.MINS.cpu.w, h: L.MINS.cpu.h });
  const cur = L.classic();
  cur.cpu = { x: 28, y: 0, w: 6, h: 5 };
  cur.mem = { x: 38, y: 0, w: 6, h: 5 };
  const target = { x: 18, y: 4, w: 12, h: 7 };
  const snapped = L.placeNear(cur, "fleet", target, 8);
  expect(snapped).not.toBeNull();
  expect(L.valid(snapped)).toBe(true);
  const dist = Math.abs(snapped.fleet.x - target.x) + Math.abs(snapped.fleet.y - target.y);
  expect(dist).toBeLessThanOrEqual(4);                                                   // (18, 0) at distance 4 beats (16, 7) at distance 5
});

test("telemetry leads, hosts sit beside sessions, and Classic saves survive", () => {
  const d = L.defaults();
  for (const id of ["cpu", "mem", "stg", "gfx"]) expect(d[id].y).toBe(0);
  expect(d.ai.y).toBe(d.cpu.h);
  expect(d.fleet.y).toBe(d.ai.y);
  expect(d.fleet.x).toBe(d.ai.x + d.ai.w);
  expect(L.sanitize(L.classic())).toEqual(L.classic());
});

test("switching presets preserves custom layouts and other screens across reload", () => {
  const model = readFileSync(new URL("../DashModel.qml", import.meta.url), "utf8");
  const methods = model.slice(model.indexOf("function presetFor"), model.indexOf("Process { id: mkLayoutDir"));
  let stored = "";
  const root: any = { layouts: { first: L.classic(), second: L.defaults() }, presets: {} };
  Object.assign(root, new Function("Layout", "root", "layoutFile", methods +
    "return { presetFor, layoutFor, selectPreset, commitLayout, resetLayout };")(L, root, { setText: (v: string) => stored = v }));
  expect(root.layoutFor("first")).toEqual(L.classic());
  root.resetLayout("first");
  expect(root.layoutFor("first")).toEqual(L.defaults());
  root.selectPreset("second", "classic");
  expect(JSON.parse(stored).screens.first).toEqual(L.classic());
  expect(JSON.parse(stored).presets).toEqual({ first: "telemetry", second: "classic" });
  root.selectPreset("first", "saved");
  expect(root.layoutFor("first")).toEqual(L.classic());
  root.commitLayout("second", L.defaults());
  expect(root.presetFor("second")).toBe("saved");
});
