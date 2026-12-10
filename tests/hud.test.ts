import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../Hud.js", import.meta.url), "utf8").replace(/^\.pragma library.*$/m, "");
const H: any = new Function(src + "; return { css, hex2, rgba, clamp, num, fmtRate, fmtBytes, fmtUptime, fmtAge, gridFit, DEFAULT_TRANSPARENCY, clampTransparency, panelFillAlpha, backdropScrimAlpha };")();

test("the CPU grid never leaves an orphan row", () => {
  for (let n = 1; n <= 128; n++) {
    const g = H.gridFit(n, 160, 220);
    expect(g.cols * g.rows).toBe(n);
  }
});
test("it picks the shape that gives the biggest tiles", () => {
  expect(H.gridFit(24, 160, 220)).toEqual({ cols: 4, rows: 6 });
  expect(H.gridFit(24, 320, 150)).toEqual({ cols: 8, rows: 3 });
  expect(H.gridFit(16, 200, 200)).toEqual({ cols: 4, rows: 4 });
});
test("no CPUs yet means an empty grid; negative or NaN box never divides by zero", () => {
  expect(H.gridFit(0, 160, 220)).toEqual({ cols: 0, rows: 0 });
  expect(H.gridFit(24, -50, 200)).toEqual({ cols: 1, rows: 24 });
  expect(H.gridFit(24, NaN, NaN)).toEqual({ cols: 1, rows: 24 });
});
test("clamp, num, hex2, rgba, css and formatters handle NaN, null, empty strings and hex colours safely", () => {
  expect(H.clamp(NaN, 0, 1)).toBe(0);
  expect(H.clamp(Infinity, 0, 1)).toBe(0);
  expect(H.clamp(0.5, 0, 1)).toBe(0.5);
  expect(H.num("", 1)).toBe("--");
  expect(H.num(false)).toBe("--");
  expect(H.num(null)).toBe("--");
  expect(H.num(12.34, 1)).toBe("12.3");
  expect(H.hex2(NaN)).toBe("00");
  expect(H.rgba("#4cf", 0.5)).toBe("#8044ccff");
  expect(H.rgba("#ff112233", 0.5)).toBe("#80112233");
  expect(H.rgba(null, NaN)).toBe("#00000000");
  expect(H.css("#4cf", 0.5)).toBe("rgba(68,204,255,0.5)");
  expect(H.css({ r: 1, g: 0.5, b: 0, a: 1 }, 0.25)).toBe("rgba(255,128,0,0.25)");
  expect(H.fmtRate(1536)).toBe("1.5 KB/s");
  expect(H.fmtBytes(1073741824 * 2)).toBe("2.00 GB");
  expect(H.fmtUptime(90061)).toBe("1d 1h 1m");
  expect(H.fmtAge(7200)).toBe("2h");
});

test("transparency clamps, defaults cleanly, and drives panel fill + backdrop scrim", () => {
  expect(H.DEFAULT_TRANSPARENCY).toBe(0.65);
  expect(H.clampTransparency(-0.5)).toBe(0);
  expect(H.clampTransparency(2.5)).toBe(1);
  expect(H.clampTransparency(NaN)).toBe(H.DEFAULT_TRANSPARENCY);
  expect(H.clampTransparency("0.426")).toBe(0.43);

  // Full transparency = clear glass panels and zero backdrop scrim
  expect(H.panelFillAlpha(1)).toBe(0);
  expect(H.backdropScrimAlpha(1)).toBe(0);

  // Default 65% transparency = visibly translucent panels and full-brightness wallpaper between them
  expect(H.panelFillAlpha(0.65)).toBeCloseTo(0.322, 3);
  expect(H.backdropScrimAlpha(0.65)).toBe(0);
  expect(H.backdropScrimAlpha(0.5)).toBe(0);

  // Opaque high-contrast end = solid dark panels + gentle backdrop dim
  expect(H.panelFillAlpha(0)).toBeCloseTo(0.92, 3);
  expect(H.backdropScrimAlpha(0)).toBeCloseTo(0.42, 3);

  // Monotonically decreasing as transparency increases
  let prevPanel = 2, prevScrim = 2;
  for (let i = 0; i <= 100; i++) {
    const t = i / 100;
    const p = H.panelFillAlpha(t);
    const s = H.backdropScrimAlpha(t);
    expect(p).toBeLessThanOrEqual(prevPanel);
    expect(s).toBeLessThanOrEqual(prevScrim);
    prevPanel = p;
    prevScrim = s;
  }
});
