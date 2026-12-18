#!/usr/bin/env bun
// infodash collector: one long-running process, one JSON line per tick on stdout.
// Read-only. Every slow source (lsusb-ish sysfs walks, pactl, tailscale, df, lspci)
// refreshes on its own period into a cache; a tick only assembles the cache plus
// the cheap /proc counters, so a slow tool can never stall the stream.
//
//   bun collector.ts [--interval 2000] [--fleet host1,host2] [--ignore host3] [--once]
//   --fleet pins tailnet hosts to show (by tailscale host or DNS name); without it the first 8 peers are shown.
//   --ignore names tailnet hosts that are never shown, pinned or not.

import { readFileSync, readdirSync, realpathSync, mkdtempSync, rmSync } from "node:fs";
import { hostname, homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { rename, unlink, writeFile } from "node:fs/promises";
import { pickFleet, listFleet } from "./fleet.ts";
import { POWER_PROFILE_CMD, parseActiveProfile } from "./power.ts";

const argv = process.argv.slice(2);
const opt = (name: string, dflt: string) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const rawInterval = Number(opt("--interval", "2000"));
const INTERVAL = Number.isFinite(rawInterval) && rawInterval > 0 ? Math.max(500, Math.min(60000, rawInterval)) : 2000;
const names = (s: string) => s.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const FLEET = names(opt("--fleet", ""));
const IGNORE = names(opt("--ignore", ""));
const ONCE = argv.includes("--once");
const HISTORY = 45;
const SYS = process.env.INFODASH_SYSFS || "/sys";            // sysfs root; tests point this at a fake tree

// ---------------------------------------------------------------- helpers
const rd = (p: string): string => { try { return readFileSync(p, "utf8").trim(); } catch { return ""; } };
const ls = (p: string): string[] => { try { return readdirSync(p); } catch { return []; } };
const num = (s: string): number | null => { const n = parseFloat(s); return Number.isFinite(n) ? n : null; };
const rl = (p: string): string => { try { return realpathSync(p); } catch { return ""; } };
const base = (p: string) => p.split("/").filter(Boolean).pop() || "";

// Track live child processes and per-instance scratch dirs so exit/signals never orphan tools or leave locks behind.
const activeProcs = new Set<any>();
const tempDirs = new Set<string>();
const pendingRefreshes = new Set<Promise<any>>();

function cleanup() {
  for (const p of activeProcs) {
    try { p.kill("SIGTERM"); } catch {}
  }
  activeProcs.clear();
  for (const d of tempDirs) {
    try { rmSync(d, { recursive: true, force: true }); } catch {}
  }
  tempDirs.clear();
}
process.on("SIGTERM", () => { cleanup(); process.exit(0); });
process.on("SIGINT", () => { cleanup(); process.exit(0); });
process.on("SIGHUP", () => { cleanup(); process.exit(0); });

// Sanitized environment for subprocesses: force LC_NUMERIC=C so tools like `pactl -f json` never emit comma decimals
// under European locales, while keeping LC_CTYPE intact so UTF-8 device descriptions are preserved.
function toolEnv(extra?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== "LC_ALL") env[k] = v;
  }
  const ctype = process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG;
  if (ctype) env.LC_CTYPE = ctype;
  env.LC_NUMERIC = "C";
  if (extra) Object.assign(env, extra);
  return env;
}

// Runs a command. Resolves to its stdout, or null if it could not start, failed, or took longer than `ms`
// (a process stuck in uninterruptible I/O never closes its pipe, so the wait itself is raced against a timer).
async function runRaw(cmd: string[], ms = 3000, okCodes: number[] = [0], extraEnv?: Record<string, string>): Promise<string | null> {
  let p: any;
  let timer: any;
  let killTimer: any;
  try {
    p = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore", stdin: "ignore", env: toolEnv(extraEnv) });
    activeProcs.add(p);
    const timeout = new Promise<null>((res) => {
      timer = setTimeout(() => {
        try { p.kill("SIGTERM"); } catch {}
        try { p.stdout?.cancel?.().catch?.(() => {}); } catch {}
        killTimer = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} }, 400);
        killTimer?.unref?.();
        res(null);
      }, ms);
    });
    const work = (async () => {
      const out = await new Response(p.stdout).text();
      const code = await p.exited;
      return okCodes.includes(code) ? out : null;
    })();
    work.catch(() => null);
    p.exited.then(() => { activeProcs.delete(p); if (killTimer) clearTimeout(killTimer); }).catch(() => { activeProcs.delete(p); });
    return await Promise.race([work, timeout]);
  } catch {
    if (p) {
      activeProcs.delete(p);
      try { p.kill("SIGKILL"); } catch {}
    }
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
async function run(cmd: string[], ms = 3000): Promise<string> { return (await runRaw(cmd, ms)) ?? ""; }
const json = (s: string): any => { try { return JSON.parse(s); } catch { return null; } };

// A cached source: refresh() runs at most once per periodMs, never overlapping.
// c.at is stamped in .finally() so a timed-out tool waits a full periodMs before respawning.
// Optional retryWhen/retryMs lets transient failures retry sooner without blocking normal caching.
function cached<T>(periodMs: number, initial: T, refresh: () => Promise<T>, retryWhen?: (v: T) => boolean, retryMs = 60000) {
  const c = { value: initial, at: 0, busy: false, nextMs: periodMs };
  return () => {
    if (!c.busy && Date.now() - c.at >= c.nextMs) {
      c.busy = true;
      const pr = refresh()
        .then((v) => { c.value = v; c.nextMs = retryWhen && retryWhen(v) ? retryMs : periodMs; })
        .catch(() => { c.nextMs = retryWhen ? retryMs : periodMs; })
        .finally(() => { c.at = Date.now(); c.busy = false; pendingRefreshes.delete(pr); });
      pendingRefreshes.add(pr);
    }
    return c.value;
  };
}

// ---------------------------------------------------------------- hwmon
type Hwmon = { name: string; dir: string };
function hwmons(): Hwmon[] {
  const root = `${SYS}/class/hwmon`;
  return ls(root).map((d) => ({ dir: `${root}/${d}`, name: rd(`${root}/${d}/name`) }));
}
const milli = (p: string): number | null => { const n = num(rd(p)); return n === null ? null : n / 1000; };

// ---------------------------------------------------------------- names (lspci)
type PciName = { cls: string; name: string; vendor: string };
let pciMap = new Map<string, PciName>(), pciAt = 0, pciP: Promise<Map<string, PciName>> | null = null;
const pciNames = () => pciMap;                                  // sync read of whatever is cached
function loadPciNames(): Promise<Map<string, PciName>> {         // awaitable: waits for the first lspci
  if (pciP && Date.now() - pciAt < 300000) return pciP;
  pciAt = Date.now();
  pciP = (async () => {
    const m = new Map<string, PciName>();
    for (const line of (await run(["lspci", "-mm", "-D"], 4000)).split("\n")) {
      const r = line.match(/^(\S+)\s+"([^"]*)"\s+"([^"]*)"\s+"([^"]*)"/);
      if (!r) continue;
      const dev = r[4].match(/\[([^\]]+)\]\s*$/);              // "Navi 48 [Radeon RX 9070]" -> Radeon RX 9070
      const vendor = r[3]
        .replace(/\bAdvanced Micro Devices\b[^[]*/gi, "AMD ")
        .replace(/\[.*?\]/g, "")
        .replace(/\b(Corporation|Inc\.?|Co\.?,? Ltd\.?|Technology|Technologies)\b/gi, "")
        .replace(/[,.]/g, "").replace(/\s+/g, " ").trim().split(" ")[0] || "";
      m.set(r[1], { cls: r[2], name: (dev ? dev[1] : r[4]).trim(), vendor });
    }
    if (m.size) pciMap = m;
    return pciMap;
  })();
  pendingRefreshes.add(pciP);
  pciP.finally(() => { pendingRefreshes.delete(pciP!); });
  return pciP;
}
loadPciNames();

// ---------------------------------------------------------------- cpu
let prevCpu = new Map<string, { total: number; idle: number }>();
function cpu() {
  const stat = rd("/proc/stat").split("\n").filter((l) => /^cpu\d*\s/.test(l));
  const nextPrev = new Map<string, { total: number; idle: number }>();
  const busy: number[] = [];
  for (const l of stat) {
    const parts = l.trim().split(/\s+/);
    const key = parts[0];
    const f = parts.slice(1).map(Number);
    const idle = (f[3] || 0) + (f[4] || 0);
    const total = f.slice(0, 8).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    const p = prevCpu.get(key);
    const dt = p ? total - p.total : 0;
    busy.push(p && dt > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 - (idle - p.idle) / dt)))) : 0);
    nextPrev.set(key, { total, idle });
  }
  prevCpu = nextPrev;
  const info = rd("/proc/cpuinfo");
  const model = (info.match(/^model name\s*:\s*(.+)$/m) || [, ""])[1].replace(/\(R\)|\(TM\)|CPU|Processor|\s+\d+-Core/gi, "").replace(/\s+/g, " ").trim();
  const cpuRoot = `${SYS}/devices/system/cpu`;
  const cpus = ls(cpuRoot).filter((d) => /^cpu\d+$/.test(d)).sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
  const mhz = cpus.map((c) => (num(rd(`${cpuRoot}/${c}/cpufreq/scaling_cur_freq`)) ?? 0) / 1000).filter((x) => x > 0);
  let tempC: number | null = null, tjmax = 95;
  for (const h of hwmons()) {
    if (!/^(k10temp|coretemp|zenpower|cpu_thermal)$/.test(h.name)) continue;
    const labels = ls(h.dir)
      .filter((n) => /^temp\d+_label$/.test(n))
      .sort((a, b) => parseInt(a.slice(4), 10) - parseInt(b.slice(4), 10));
    let fallbackTemp: number | null = null, fallbackCrit = 95;
    for (const f of labels) {
      const lbl = rd(`${h.dir}/${f}`);
      if (!/Tctl|Package|Tdie/.test(lbl)) continue;
      const v = milli(`${h.dir}/${f.replace("_label", "_input")}`);
      if (v === null) continue;
      const c = milli(`${h.dir}/${f.replace("_label", "_crit")}`);
      if (/Tdie|Package/.test(lbl)) { tempC = v; if (c) tjmax = c; break; }
      if (fallbackTemp === null) { fallbackTemp = v; if (c) fallbackCrit = c; }
    }
    if (tempC === null && fallbackTemp !== null) { tempC = fallbackTemp; tjmax = fallbackCrit; }
    if (tempC === null) {
      tempC = milli(`${h.dir}/temp1_input`);
      const c = milli(`${h.dir}/temp1_crit`);
      if (c) tjmax = c;
    }
    if (tempC !== null) break;
  }
  const t = busy[0] ?? 0;
  // core ids repeat across sockets, so a core is a (socket, core id) pair
  const physical = new Set(info.split("\n\n").map((b) => { const c = b.match(/^core id\s*:\s*(\d+)$/m); return c ? (b.match(/^physical id\s*:\s*(\d+)$/m)?.[1] ?? "0") + ":" + c[1] : ""; }).filter(Boolean)).size;
  return {
    model, threads: Math.max(0, busy.length - 1), cores: physical || Math.max(0, busy.length - 1),
    busyPct: t, avgMHz: mhz.length ? Math.round(mhz.reduce((a, b) => a + b, 0) / mhz.length) : null,
    coreBusy: busy.slice(1), tempC, tjmax: Math.round(tjmax),
  };
}

// ---------------------------------------------------------------- memory
function mem() {
  const m: Record<string, number> = {};
  for (const l of rd("/proc/meminfo").split("\n")) { const r = l.match(/^(\w+):\s+(\d+)/); if (r) m[r[1]] = Number(r[2]); }
  const total = m.MemTotal || 0, avail = m.MemAvailable ?? m.MemFree ?? 0;
  const dimm = hwmons().filter((h) => /^(spd5118|jc42)/.test(h.name)).map((h) => milli(`${h.dir}/temp1_input`)).filter((x): x is number => x !== null);
  return { totalGB: total / 1048576, usedGB: (total - avail) / 1048576, availGB: avail / 1048576, usedPct: total ? Math.round(100 * (total - avail) / total) : 0,
    swapUsedGB: ((m.SwapTotal || 0) - (m.SwapFree || 0)) / 1048576, swapTotalGB: (m.SwapTotal || 0) / 1048576, dimmC: dimm.map(Math.round) };
}

// ---------------------------------------------------------------- storage
const storage = cached(10000, { mounts: [] as any[], nvme: [] as any[] }, async () => {
  // GNU df exits 1 if any single mountpoint fails stat() (e.g. Flatpak/gvfs/FUSE), while still printing all valid mounts.
  const out = (await runRaw(["df", "-lB1", "--output=source,fstype,size,used,avail,target"], 3000, [0, 1])) ?? "";
  const byDev = new Map<string, any>();
  for (const l of out.split("\n").slice(1)) {
    const f = l.trim().split(/\s+/);
    if (f.length < 6 || !f[0].startsWith("/dev/") || /^(squashfs|vfat|iso9660)$/.test(f[1])) continue;
    const target = f.slice(5).join(" ");
    if (/^\/(boot|efi)/.test(target)) continue;
    const size = Number(f[2]), used = Number(f[3]), avail = Number(f[4]);
    if (!(size > 1e9 && used + avail > 0)) continue;
    const row = { mount: target, usedGB: used / 1e9, totalGB: size / 1e9, pct: Math.round(100 * used / (used + avail)) };
    const prev = byDev.get(f[0]);
    // On Btrfs subvolumes sharing one block device, prefer "/" so root is never hidden behind /home or /var.
    if (!prev || target === "/") byDev.set(f[0], row);
  }
  const mounts = [...byDev.values()].sort((a, b) => (a.mount === "/" ? -1 : b.mount === "/" ? 1 : 0));
  const nvme = hwmons().filter((h) => h.name === "nvme").map((h) => ({ name: base(rl(`${h.dir}/device`)) || "nvme", tempC: milli(`${h.dir}/temp1_input`) }));
  return { mounts: mounts.slice(0, 4), nvme };
});

// ---------------------------------------------------------------- gpu
// A GPU in PCI runtime suspend is left asleep: nvidia-smi and the amdgpu/i915 sysfs files wake it, and on a hybrid
// laptop that keeps the discrete GPU powered for as long as the dashboard is up. Reading power/runtime_status
// itself does not wake the device.
const drmCards = () => ls(`${SYS}/class/drm`).filter((d) => /^card\d+$/.test(d)).map((c) => ({ card: `${SYS}/class/drm/${c}`, dev: `${SYS}/class/drm/${c}/device` })).filter((x) => rd(`${x.dev}/class`).startsWith("0x03"));
const asleep = (dev: string) => { const s = rd(`${dev}/power/runtime_status`); return s === "suspended" || s === "suspending"; };
const normPciSlot = (s: string) => s.toLowerCase().replace(/^0+(?=[0-9a-f]{4,}:)/, "");
const nvidia = cached(3000, [] as any[], async () => {
  const nv = drmCards().filter((x) => rd(`${x.dev}/vendor`) === "0x10de");
  const awake = nv.filter((x) => !asleep(x.dev));
  if (awake.length === 0) return [];                                             // no NVIDIA card, or every one of them is asleep: do not wake it
  const args = ["nvidia-smi"];
  if (awake.length < nv.length) {                                                // mixed multi-GPU: query only awake slots so sleeping cards stay in D3
    const slots = awake.map((x) => base(rl(x.dev))).filter(Boolean);
    if (slots.length) args.push("-i", slots.join(","));
  }
  args.push("--query-gpu=pci.bus_id,name,temperature.gpu,utilization.gpu,power.draw,clocks.sm,memory.used,memory.total", "--format=csv,noheader,nounits");
  const out = await run(args, 3000);
  return out.split("\n").filter(Boolean).map((l) => l.split(",").map((s) => s.trim())).filter((f) => f.length >= 8).map((f) => ({
    slot: normPciSlot(f[0]), name: f[1], tempC: num(f[2]), loadPct: num(f[3]), powerW: num(f[4]), clockMHz: num(f[5]), vramUsedMB: num(f[6]), vramTotalMB: num(f[7]),
  }));
});
function gpus() {
  const names = pciNames(), nv = nvidia(), out: any[] = [];
  for (const { card, dev } of drmCards()) {
    const sleeping = asleep(dev);
    const slot = base(rl(dev)), vendor = rd(`${dev}/vendor`), n = sleeping ? undefined : nv.find((x) => x.slot === slot);
    const hw = ls(`${dev}/hwmon`)[0], hd = hw ? `${dev}/hwmon/${hw}` : "";
    const g: any = { slot, vendor: vendor === "0x10de" ? "nvidia" : vendor === "0x1002" ? "amd" : vendor === "0x8086" ? "intel" : "other",
      name: n?.name || names.get(slot)?.name || slot, primary: rd(`${dev}/boot_vga`) === "1", tempC: null, loadPct: null, powerW: null, clockMHz: null, vramUsedMB: null, vramTotalMB: null, note: "" };
    if (sleeping) g.note = "asleep (runtime suspend)";
    else if (n) Object.assign(g, n, { slot, vendor: "nvidia", primary: g.primary });
    else {
      g.tempC = hd ? milli(`${hd}/temp1_input`) : null;
      const pw = hd ? num(rd(`${hd}/power1_average`) || rd(`${hd}/power1_input`)) : null; g.powerW = pw === null ? null : pw / 1e6;
      const fq = hd ? num(rd(`${hd}/freq1_input`)) : null;
      g.clockMHz = fq !== null ? fq / 1e6 : num(rd(`${card}/gt_cur_freq_mhz`));
      g.loadPct = num(rd(`${dev}/gpu_busy_percent`));
      const vu = num(rd(`${dev}/mem_info_vram_used`)), vt = num(rd(`${dev}/mem_info_vram_total`));
      if (vu !== null && vt) { g.vramUsedMB = vu / 1048576; g.vramTotalMB = vt / 1048576; }
    }
    if (!sleeping && g.tempC === null && g.loadPct === null && g.powerW === null && g.clockMHz === null && g.vramTotalMB === null) g.note = "sensors unavailable";
    out.push(g);
  }
  return out.sort((a, b) => Number(b.primary) - Number(a.primary));
}

// ---------------------------------------------------------------- network
let prevNet: Record<string, { rx: number; tx: number }> = {}, prevNetAt = performance.now();
const addrs = cached<Record<string, string>>(5000, {}, async () => {
  const j = json(await run(["ip", "-j", "addr"], 2000));
  const o: Record<string, string> = {};
  if (!Array.isArray(j)) return o;
  for (const i of j) {
    const info = Array.isArray(i?.addr_info) ? i.addr_info : [];
    const v4 = info.find((a: any) => a?.family === "inet" && a.local);
    const v6 = info.find((a: any) => a?.family === "inet6" && a.scope !== "link" && a.local);
    const a = v4 || v6;
    if (a && i?.ifname) o[i.ifname] = `${a.local}/${a.prefixlen}`;
  }
  return o;
});
function net() {
  const now = performance.now(), dt = Math.max(0.2, (now - prevNetAt) / 1000); prevNetAt = now;
  const counters = rd(process.env.INFODASH_NET_DEV || "/proc/net/dev");
  const cur: Record<string, { rx: number; tx: number }> = {}, ifaces: any[] = [], ad = addrs();
  // Tunnel payloads also cross the underlying link. Keep their rows, but
  // only use them for totals in a tunnel-only network namespace.
  const links = { rxBytes: 0, txBytes: 0, rxRate: 0, txRate: 0 };
  const tunnels = { ...links };
  let hasLink = false;
  for (const l of counters.split("\n").slice(2)) {
    const m = l.match(/^\s*([^:]+):\s*(\d+)(?:\s+\d+){7}\s+(\d+)/); if (!m) continue;
    const name = m[1]; if (name === "lo" || /^(veth|docker|br-|virbr)/.test(name)) continue;
    cur[name] = { rx: Number(m[2]), tx: Number(m[3]) };
    const p = prevNet[name], rate = p ? { rx: Math.max(0, (cur[name].rx - p.rx) / dt), tx: Math.max(0, (cur[name].tx - p.tx) / dt) } : { rx: 0, tx: 0 };
    const op = rd(`${SYS}/class/net/${name}/operstate`), addr = ad[name] || "";
    const state = op === "up" || (op === "unknown" && addr) ? "UP" : "DOWN";
    ifaces.push({ name, state, addr: addr || (state === "UP" ? "no address" : "no carrier"), rxRate: rate.rx, txRate: rate.tx });
    const tunnel = /^tailscale\d+$/.test(name);
    const totals = tunnel ? tunnels : links;
    if (!tunnel) hasLink = true;
    totals.rxBytes += cur[name].rx; totals.txBytes += cur[name].tx;
    totals.rxRate += rate.rx; totals.txRate += rate.tx;
  }
  prevNet = cur;
  ifaces.sort((a, b) => (a.state === b.state ? 0 : a.state === "UP" ? -1 : 1));
  return { ifaces: ifaces.slice(0, 5), ...(hasLink ? links : tunnels) };
}

// ---------------------------------------------------------------- pcie
const pcie = cached(60000, [] as any[], async () => {
  const names = await loadPciNames(), out: any[] = [];
  const root = `${SYS}/bus/pci/devices`;
  for (const d of ls(root)) {
    const p = `${root}/${d}`;
    // Skip bridges. For runtime-suspended devices, list them as asleep WITHOUT touching link attributes (current_link_* wakes D3cold).
    const cls = rd(`${p}/class`);
    if (cls.startsWith("0x06")) continue;
    if (asleep(p)) {
      const info = names.get(d);
      if (info || cls.startsWith("0x03") || cls.startsWith("0x01")) {
        out.push({ slot: d, name: info?.name || d, speed: "", width: 0, maxWidth: 0, note: "asleep" });
      }
      continue;
    }
    const w = num(rd(`${p}/current_link_width`)), mx = num(rd(`${p}/max_link_width`));
    if (w === null || mx === null || w < 1 || mx > 32) continue;                 // skip integrated (width 0/255) links
    out.push({ slot: d, name: names.get(d)?.name || d, speed: rd(`${p}/current_link_speed`).replace(/\s*PCIe/, ""), width: w, maxWidth: mx, note: "" });
  }
  return out.sort((a, b) => (a.note ? 1 : 0) - (b.note ? 1 : 0) || b.maxWidth - a.maxWidth).slice(0, 10);
});

// ---------------------------------------------------------------- usb
const usb = cached(8000, { controllers: [] as any[] }, async () => {
  const names = await loadPciNames(), root = `${SYS}/bus/usb/devices`, all = ls(root).filter((d) => !d.includes(":"));
  const speedClass = (mb: number) => mb >= 10000 ? "SS+" : mb >= 5000 ? "SS" : mb >= 480 ? "HS" : mb >= 12 ? "FS" : "LS";
  const ctl: any[] = [];
  for (const r of all.filter((d) => d.startsWith("usb")).sort()) {
    const bus = Number(rd(`${root}/${r}/busnum`));
    // Resolve the usbN symlink first, then take its parent directory: Bun's realpathSync collapses "usbN/.." lexically.
    const usbReal = rl(`${root}/${r}`);
    const pci = usbReal ? base(dirname(usbReal)) : "";
    const letter = String.fromCharCode(65 + ctl.length);
    const devices = all.filter((d) => !d.startsWith("usb") && d.startsWith(`${bus}-`)).map((d) => {
      const p = `${root}/${d}`, mb = num(rd(`${p}/speed`)) ?? 0, hub = rd(`${p}/bDeviceClass`) === "09";
      return { id: `DEV-${Number(rd(`${p}/devnum`))}`, path: d, depth: d.split(".").length, vidpid: `${rd(`${p}/idVendor`)}:${rd(`${p}/idProduct`)}`,
        speed: speedClass(mb), name: rd(`${p}/product`) || rd(`${p}/manufacturer`) || `${rd(`${p}/idVendor`)}:${rd(`${p}/idProduct`)}`,
        hub, meta: hub ? `${num(rd(`${p}/maxchild`)) ?? 0} DN` : `${num(rd(`${p}/bNumInterfaces`)) ?? 1} IF` };
    }).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    const pn = names.get(pci); const cname = pn ? (pn.vendor && !pn.name.toLowerCase().includes(pn.vendor.toLowerCase()) ? `${pn.vendor} ${pn.name}` : pn.name) : rd(`${root}/${r}/product`) || "USB CONTROLLER";
    ctl.push({ id: `XHC-${letter}`, pci, name: cname,
      bus, speed: speedClass(num(rd(`${root}/${r}/speed`)) ?? 0), devices });
  }
  const populated = ctl.filter((c) => c.devices.length);
  return { controllers: populated.length ? populated : ctl };
});

// ---------------------------------------------------------------- audio (pactl)
const audio = cached(5000, { sinks: [] as any[], sources: [] as any[], monitors: 0, apps: 0, recorders: 0, defaultSink: "", defaultSource: "" }, async () => {
  const [s, so, si, sp, ds, dsrc] = await Promise.all([
    run(["pactl", "-f", "json", "list", "sinks"]), run(["pactl", "-f", "json", "list", "sources"]),
    run(["pactl", "-f", "json", "list", "sink-inputs"]), run(["pactl", "-f", "json", "list", "source-outputs"]),
    run(["pactl", "get-default-sink"]), run(["pactl", "get-default-source"]),
  ]);
  const shape = (x: any) => {
    const sp = String(x.sample_specification || "").trim().split(/\s+/);
    const pr = x.properties || {};
    const hz = parseInt(sp[2] || "", 10);
    return { id: x.index, node: x.description || x.name, bus: pr["device.bus"] || "virtual", fmt: sp[0] || "", ch: (sp[1] || "").replace("ch", ""), rate: Number.isFinite(hz) ? `${Math.round(hz / 1000)}k` : "", state: String(x.state || "").toUpperCase() };
  };
  const dSink = ds.trim(), dSrc = dsrc.trim();
  const rank = (st: string) => (st === "RUNNING" ? 0 : st === "IDLE" ? 1 : 2);
  const order = (a: any, b: any) => Number(b.isDefault) - Number(a.isDefault) || rank(a.state) - rank(b.state);
  const sinks = (json(s) || []).map((x: any) => ({ ...shape(x), isDefault: x.name === dSink })).sort(order), allSrc = json(so) || [];
  return { sinks, sources: allSrc.filter((x: any) => !String(x.name).endsWith(".monitor")).map((x: any) => ({ ...shape(x), isDefault: x.name === dSrc })).sort(order), monitors: allSrc.filter((x: any) => String(x.name).endsWith(".monitor")).length,
    apps: (json(si) || []).length, recorders: (json(sp) || []).length, defaultSink: dSink, defaultSource: dSrc };
});

// ---------------------------------------------------------------- fleet (tailscale)
// rows = the panel (pinned hosts, or you then the machines that are up); all = every machine the AI host picker may offer;
// state = tailscale's BackendState, so a stopped tailscale is not shown as a fleet that is all up.
const fleet = cached(15000, { rows: [] as any[], all: [] as any[], state: "" }, async () => {
  const j = json(await run(["tailscale", "status", "--json"], 4000)); if (!j) return { rows: [], all: [], state: "" };
  const state = String(j.BackendState || ""), running = state === "" || state === "Running";
  const peers = [j.Self, ...Object.values(j.Peer || {})].filter(Boolean) as any[];
  const rows = peers.map((p) => ({ name: String(p.HostName || "").toLowerCase(), dns: String(p.DNSName || "").split(".")[0].toLowerCase(), online: running && (p === j.Self ? true : p.Online === true), os: p.OS || "", self: p === j.Self }));
  return { rows: pickFleet(rows, FLEET, IGNORE), all: listFleet(rows, IGNORE), state };
});

// ---------------------------------------------------------------- battery
function battery() {
  const root = `${SYS}/class/power_supply`;
  const bats = ls(root).filter((d) => /^BAT\d+$/i.test(d)).sort();
  if (!bats.length) return null;
  let pctSum = 0, pctCount = 0, wattsSum = 0, hasWatts = false, status = "";
  for (const b of bats) {
    const dir = `${root}/${b}`;
    const cap = num(rd(`${dir}/capacity`));
    if (cap !== null) { pctSum += cap; pctCount += 1; }
    const st = rd(`${dir}/status`);
    if (st && (!status || st === "Discharging" || st === "Charging")) status = st;
    const pw = num(rd(`${dir}/power_now`));
    if (pw !== null) { wattsSum += Math.abs(pw) / 1e6; hasWatts = true; }
    else {
      const cur = num(rd(`${dir}/current_now`)), volt = num(rd(`${dir}/voltage_now`));
      if (cur !== null && volt !== null) { wattsSum += Math.abs(cur * volt) / 1e12; hasWatts = true; }
    }
  }
  if (!pctCount) return null;
  return { pct: Math.round(pctSum / pctCount), status: status || "Unknown", watts: hasWatts ? Math.round(wattsSum * 10) / 10 : null };
}

// ---------------------------------------------------------------- ledger
const ledger = cached(5000, { theme: "", powerProfile: "", nightlight: null as boolean | null }, async () => {
  const [th, pp, nl] = await Promise.all([run(["omarchy-theme-current"], 2000), run(POWER_PROFILE_CMD, 2000), run(["omarchy-toggle-nightlight", "--status"], 2000)]);
  return { theme: th.trim() || rd(`${homedir()}/.local/state/omarchy/current/theme.name`), powerProfile: parseActiveProfile(pp), nightlight: (json(nl) || {}).enabled ?? null };
});
const updates = cached(900000, { count: null as number | null, done: false }, async () => {
  // Isolate CHECKUPDATES_DB per collector so Desk + Overlay never collide on /tmp/checkup-db-$UID/db.lck and a timeout
  // never leaves a stale host-wide lock behind.
  const dbBase = process.env.XDG_RUNTIME_DIR || tmpdir();
  let dbDir = "";
  try {
    dbDir = mkdtempSync(join(dbBase, "infodash-checkup-"));
    tempDirs.add(dbDir);
  } catch {}
  try {
    const out = await runRaw(["checkupdates", "--nocolor"], 60000, [0, 2], dbDir ? { CHECKUPDATES_DB: dbDir } : undefined);
    return { count: out === null ? null : out.split("\n").filter(Boolean).length, done: true };
  } finally {
    if (dbDir) {
      tempDirs.delete(dbDir);
      try { rmSync(dbDir, { recursive: true, force: true }); } catch {}
    }
  }
}, (v) => v.count === null, 60000);

// ---------------------------------------------------------------- tick
const hist = { memGB: [] as number[], rootPct: [] as number[], cpuPct: [] as number[], netBps: [] as number[], rxBps: [] as number[], txBps: [] as number[] };
const push = (a: number[], v: number | null | undefined) => { if (v === null || v === undefined) return; a.push(Math.round(v * 10) / 10); if (a.length > HISTORY) a.shift(); };

function snapshot() {
  const c = cpu(), m = mem(), st = storage(), n = net(), f = fleet(), up = updates();
  push(hist.memGB, m.usedGB);
  push(hist.rootPct, (st.mounts.find((x: any) => x.mount === "/") || st.mounts[0] || {}).pct);
  push(hist.cpuPct, c.busyPct);
  push(hist.rxBps, Math.round(n.rxRate));
  push(hist.txBps, Math.round(n.txRate));
  push(hist.netBps, Math.round(n.rxRate + n.txRate));
  return {
    v: 1, ts: Date.now(), host: hostname().split(".")[0], uptimeSec: Math.round(num(rd("/proc/uptime").split(" ")[0]) ?? 0),
    cpu: c, mem: m, gpus: gpus(), storage: st, net: n, pcie: pcie(), usb: usb(), audio: audio(), fleet: f.rows, fleetAll: f.all, tsState: f.state,
    ledger: { ...ledger(), battery: battery(), updates: up.count, updatesDone: up.done }, hist,
  };
}

snapshot();                                  // prime the counter baselines
if (ONCE) {
  await Promise.all([
    Bun.sleep(100),
    Promise.race([Promise.allSettled([...pendingRefreshes]), Bun.sleep(2000)]),
  ]);
  console.log(JSON.stringify(snapshot()));
  cleanup();
  process.exit(0);
}

// Latest snapshot also goes to a private runtime file so a freshly summoned overlay can paint real data at once.
// Only under XDG_RUNTIME_DIR (a per-user 0700 directory); never a predictable name in /tmp.
const RUNDIR = process.env.XDG_RUNTIME_DIR || "";
const SEED = RUNDIR ? RUNDIR + "/infodash-snap.json" : "";
const PPID0 = process.ppid;

// This process must not outlive the shell that started it: leave when stdout closes or the parent changes.
process.stdout.on("error", () => { cleanup(); process.exit(0); });
let tickBusy = false;
let seedWriting = false;
let seedSeq = 0;
function writeSeed(line: string) {
  if (!SEED || seedWriting) return;
  seedWriting = true;
  const tmp = `${SEED}.tmp.${process.pid}.${++seedSeq}`;
  writeFile(tmp, line, { mode: 0o600, flag: "wx" })
    .then(() => rename(tmp, SEED))
    .catch(() => unlink(tmp).catch(() => {}))
    .finally(() => { seedWriting = false; });
}
function tick() {
  if (process.ppid !== PPID0 || process.ppid === 1) { cleanup(); process.exit(0); }
  if (tickBusy) return;
  tickBusy = true;
  try {
    const line = JSON.stringify(snapshot());
    process.stdout.write(line + "\n");
    writeSeed(line);
  } catch (e) { console.error(String(e)); }
  tickBusy = false;
}
setTimeout(() => { tick(); setInterval(tick, INTERVAL); }, Math.min(600, INTERVAL));
