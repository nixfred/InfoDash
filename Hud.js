.pragma library
// Small drawing helpers shared by the Canvas items.
function _parseColor(c) {
  if (c && typeof c === "object" && isFinite(c.r) && isFinite(c.g) && isFinite(c.b)) {
    return { r: c.r, g: c.g, b: c.b, a: isFinite(c.a) ? c.a : 1 }
  }
  if (typeof c === "string") {
    var m = c.trim().match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/)
    if (m) {
      var h = m[1]
      if (h.length === 3) return { r: parseInt(h[0] + h[0], 16) / 255, g: parseInt(h[1] + h[1], 16) / 255, b: parseInt(h[2] + h[2], 16) / 255, a: 1 }
      if (h.length === 6) return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255, a: 1 }
      return { a: parseInt(h.slice(0, 2), 16) / 255, r: parseInt(h.slice(2, 4), 16) / 255, g: parseInt(h.slice(4, 6), 16) / 255, b: parseInt(h.slice(6, 8), 16) / 255 }
    }
  }
  return { r: 0, g: 0, b: 0, a: 1 }
}
function css(c, a) {
  var p = _parseColor(c)
  var alpha = a === undefined ? p.a : clamp(Number(a), 0, 1)
  return "rgba(" + Math.round(clamp(p.r, 0, 1) * 255) + "," + Math.round(clamp(p.g, 0, 1) * 255) + "," + Math.round(clamp(p.b, 0, 1) * 255) + "," + alpha + ")"
}
// For Rectangle/Text colours: a real QML colour (CSS rgba() strings are Canvas-only).
function hex2(n) {
  if (!isFinite(n)) n = 0
  var h = Math.max(0, Math.min(255, Math.round(n))).toString(16)
  return h.length < 2 ? "0" + h : h
}
function rgba(c, a) {
  var p = _parseColor(c)
  var alpha = a === undefined ? p.a : clamp(Number(a), 0, 1)
  return "#" + hex2(alpha * 255) + hex2(p.r * 255) + hex2(p.g * 255) + hex2(p.b * 255)
}
function clamp(v, lo, hi) { return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo }
// Transparency (0 = solid high-contrast panels, 1 = crystal-clear over wallpaper):
//   panelFillAlpha(t):    panel interior alpha, 0.92 at t=0 -> 0.32 at default t=0.65 -> 0.0 at t=1.
//   backdropScrimAlpha(t): full-screen veil behind/between panels; 0 whenever t >= 0.5 so the
//                          wallpaper between panels stays at full brightness, ramping smoothly up
//                          to 0.42 only as the user dials toward opaque high-contrast mode.
var DEFAULT_TRANSPARENCY = 0.65
function clampTransparency(v) {
  var n = Number(v)
  if (!isFinite(n)) return DEFAULT_TRANSPARENCY
  return Math.round(clamp(n, 0, 1) * 100) / 100
}
function panelFillAlpha(t) {
  var c = clampTransparency(t)
  return Math.round((1 - c) * 0.92 * 1000) / 1000
}
function backdropScrimAlpha(t) {
  var c = clampTransparency(t)
  return c >= 0.5 ? 0 : Math.round((0.5 - c) * 0.84 * 1000) / 1000
}
function fmtRate(b) {
  b = Number(b) || 0
  if (b >= 1048576) return (b / 1048576).toFixed(1) + " MB/s"
  if (b >= 1024) return (b / 1024).toFixed(1) + " KB/s"
  return Math.round(b) + " B/s"
}
function fmtBytes(b) {
  b = Number(b) || 0
  if (b >= 1073741824) return (b / 1073741824).toFixed(2) + " GB"
  if (b >= 1048576) return (b / 1048576).toFixed(2) + " MB"
  return (b / 1024).toFixed(0) + " KB"
}
function fmtUptime(s) {
  s = Math.max(0, Math.floor(Number(s) || 0))
  var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60)
  return (d ? d + "d " : "") + h + "h " + m + "m"
}
function fmtAge(s) {
  s = Math.max(0, Math.floor(Number(s) || 0))
  if (s < 3600) return Math.floor(s / 60) + "m"
  if (s < 86400) return Math.floor(s / 3600) + "h"
  return Math.floor(s / 86400) + "d"
}
function num(v, d) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return "--"
  var n = Number(v)
  return !isFinite(n) ? "--" : n.toFixed(d === undefined ? 0 : d)
}
// A grid for n equal tiles in a w x h box with every row full: of the column
// counts that divide n, the one that gives the biggest square tile.
function gridFit(n, w, h) {
  n = Math.floor(Number(n) || 0)
  if (!(n > 0)) return { cols: 0, rows: 0 }
  w = Math.max(0, Number(w) || 0)
  h = Math.max(0, Number(h) || 0)
  var best = { cols: 1, rows: n }, size = -1
  for (var c = 1; c <= n; c++) {
    if (n % c) continue
    var t = Math.min(w / c, h / (n / c))
    if (t > size) { size = t; best = { cols: c, rows: n / c } }
  }
  return best
}
