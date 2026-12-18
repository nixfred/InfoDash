import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, chmodSync, rmSync, symlinkSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The real collector, run with isolated fake tools on PATH and a fake /sys tree, so every collector subsystem
// (checkupdates, tailscale, GPUs, PCIe, USB, df, pactl, ip, hwmon, seed file) is exercised deterministically
// without ever touching real host binaries or waking real hardware.
const COLLECTOR = new URL("../collector.ts", import.meta.url).pathname;

type Rig = { dir: string; bin: string; sys: string; stub: (name: string, script: string) => void; unstub: (name: string) => void; file: (rel: string, body: string) => void };
function rig(): Rig {
  const dir = mkdtempSync(join(tmpdir(), "infodash-col-")), bin = join(dir, "bin"), sys = join(dir, "sys");
  mkdirSync(bin); mkdirSync(sys);
  const stub = (name: string, script: string) => { writeFileSync(join(bin, name), "#!/bin/sh\n" + script + "\n"); chmodSync(join(bin, name), 0o755); };
  const unstub = (name: string) => { rmSync(join(bin, name), { force: true }); };
  // Default fast no-op stubs for every external tool so tests never leak into host checkupdates/nvidia-smi/tailscale/pactl.
  for (const t of ["lspci", "df", "nvidia-smi", "ip", "pactl", "tailscale", "busctl", "omarchy-theme-current", "omarchy-toggle-nightlight"]) {
    stub(t, "exit 0");
  }
  stub("checkupdates", "exit 2");
  return {
    dir, bin, sys, stub, unstub,
    file: (rel, body) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), body); },
  };
}
async function once(r: Rig, extraEnv: Record<string, string> = {}): Promise<any> {
  const p = Bun.spawn([process.execPath, COLLECTOR, "--once"], {
    stdout: "pipe", stderr: "ignore", stdin: "ignore",
    env: { ...process.env, PATH: `${r.bin}:/usr/bin:/bin`, INFODASH_SYSFS: r.sys, XDG_RUNTIME_DIR: "", ...extraEnv },
  });
  const out = await new Response(p.stdout).text();
  await p.exited;
  return JSON.parse(out.trim().split("\n").pop() as string);
}
const done = (r: Rig) => rmSync(r.dir, { recursive: true, force: true });

test("pending updates: some, none, failing, and missing checkupdates binary all settle cleanly", async () => {
  const mk = (script: string) => { const r = rig(); r.stub("checkupdates", script); return r; };
  const missing = rig(); missing.unstub("checkupdates");
  const rigs = [mk("printf 'a 1 -> 2\\nb 1 -> 2\\nc 1 -> 2\\n'; exit 0"), mk("exit 2"), mk("exit 1")];
  try {
    const [some, none, failed] = (await Promise.all(rigs.map((r) => once(r)))).map((j) => j.ledger);
    // Run missing-binary case with PATH pointing strictly at missing.bin (no /usr/bin) so checkupdates cannot be found
    const p = Bun.spawn([process.execPath, COLLECTOR, "--once"], {
      stdout: "pipe", stderr: "ignore", stdin: "ignore",
      env: { ...process.env, PATH: missing.bin, INFODASH_SYSFS: missing.sys, XDG_RUNTIME_DIR: "" },
    });
    const missJson = JSON.parse((await new Response(p.stdout).text()).trim().split("\n").pop() as string);
    await p.exited;
    expect(some).toMatchObject({ updates: 3, updatesDone: true });
    expect(none).toMatchObject({ updates: 0, updatesDone: true });               // exit 2 = nothing to update
    expect(failed).toMatchObject({ updates: null, updatesDone: true });          // could not tell: the panel shows "--"
    expect(missJson.ledger).toMatchObject({ updates: null, updatesDone: true }); // binary not installed: "--"
  } finally { rigs.forEach(done); done(missing); }
});

const peer = (HostName: string, Online: boolean) => ({ HostName, DNSName: HostName + ".tail.example.", OS: "linux", Online });
function tailscale(r: Rig, state: string, peers: { HostName: string; Online: boolean }[]) {
  const peerMap: Record<string, any> = {}; peers.forEach((p, i) => (peerMap["k" + i] = peer(p.HostName, p.Online)));
  r.file("ts.json", JSON.stringify({ BackendState: state, Self: peer("Me", true), Peer: peerMap }));
  r.stub("tailscale", `cat ${r.dir}/ts.json`);
}
test("fleet: the eight shown are the ones that are up, the host picker gets everyone, a stopped tailscale shows nothing as up", async () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ HostName: "h" + String(i).padStart(2, "0"), Online: i >= 6 }));
  const a = rig(), b = rig();
  tailscale(a, "Running", many); tailscale(b, "Stopped", many);
  try {
    const [run, stopped] = await Promise.all([once(a), once(b)]);
    expect(run.tsState).toBe("Running");
    expect(run.fleet).toHaveLength(8);
    expect(run.fleet[0]).toMatchObject({ name: "me", self: true });
    expect(run.fleet.filter((f: any) => f.online)).toHaveLength(7);               // me + the six peers that are up
    expect(run.fleetAll).toHaveLength(13);                                        // the picker is not limited to the panel's eight
    expect(run.fleet[0]).not.toHaveProperty("lastSeen");
    expect(stopped.tsState).toBe("Stopped");
    expect(stopped.fleetAll.every((f: any) => f.online === false)).toBe(true);
  } finally { done(a); done(b); }
});

// A fake /sys/class/drm/cardN -> a PCI device with the files the collector reads.
function gpuCard(r: Rig, vendor: string, status: string, extra: Record<string, string> = {}, cardName = "card0", slot = "0000:01:00.0", cardExtra: Record<string, string> = {}) {
  const dev = `devices/pci0000:00/${slot}`;
  r.file(`sys/${dev}/class`, "0x030000\n"); r.file(`sys/${dev}/vendor`, vendor + "\n"); r.file(`sys/${dev}/boot_vga`, cardName === "card0" ? "1\n" : "0\n");
  r.file(`sys/${dev}/power/runtime_status`, status + "\n");
  for (const [k, v] of Object.entries(extra)) r.file(`sys/${dev}/${k}`, v + "\n");
  mkdirSync(join(r.sys, `class/drm/${cardName}`), { recursive: true });
  for (const [k, v] of Object.entries(cardExtra)) r.file(`sys/class/drm/${cardName}/${k}`, v + "\n");
  symlinkSync(join(r.sys, dev), join(r.sys, `class/drm/${cardName}/device`));
}
const smi = (r: Rig, lines = "00000000:01:00.0, Fake RTX, 41, 7, 12.5, 300, 512, 6144") =>
  r.stub("nvidia-smi", `printf '%s\\n' "$*" > ${r.dir}/smi-args\ntouch ${r.dir}/smi-ran\nprintf '${lines}\\n'`);

test("a sleeping or suspending NVIDIA GPU is not woken: nvidia-smi is never run and the panel says asleep", async () => {
  const r1 = rig(); gpuCard(r1, "0x10de", "suspended"); smi(r1);
  const r2 = rig(); gpuCard(r2, "0x10de", "suspending"); smi(r2);
  try {
    const [j1, j2] = await Promise.all([once(r1), once(r2)]);
    expect(existsSync(join(r1.dir, "smi-ran"))).toBe(false);
    expect(existsSync(join(r2.dir, "smi-ran"))).toBe(false);
    expect(j1.gpus).toHaveLength(1);
    expect(j1.gpus[0]).toMatchObject({ vendor: "nvidia", tempC: null, loadPct: null });
    expect(j1.gpus[0].note).toContain("asleep");
    expect(j2.gpus[0].note).toContain("asleep");
  } finally { done(r1); done(r2); }
});
test("mixed multi-NVIDIA queries only the awake slot via -i and handles >16-bit PCI domains", async () => {
  const r = rig();
  gpuCard(r, "0x10de", "active", {}, "card0", "10000:01:00.0");
  gpuCard(r, "0x10de", "suspended", {}, "card1", "0000:02:00.0");
  smi(r, "00010000:01:00.0, Awake RTX, 52, 22, 45.0, 1200, 1024, 12288");
  try {
    const j = await once(r);
    expect(readFileSync(join(r.dir, "smi-args"), "utf8")).toContain("-i 10000:01:00.0");
    const awake = j.gpus.find((g: any) => g.slot === "10000:01:00.0");
    const asleep = j.gpus.find((g: any) => g.slot === "0000:02:00.0");
    expect(awake).toMatchObject({ name: "Awake RTX", tempC: 52, loadPct: 22, vramTotalMB: 12288, note: "" });
    expect(asleep.note).toContain("asleep");
  } finally { done(r); }
});
test("an awake NVIDIA GPU is read through nvidia-smi as before", async () => {
  const r = rig(); gpuCard(r, "0x10de", "active"); smi(r);
  try {
    const j = await once(r);
    expect(existsSync(join(r.dir, "smi-ran"))).toBe(true);
    expect(j.gpus[0]).toMatchObject({ name: "Fake RTX", tempC: 41, loadPct: 7, vramTotalMB: 6144 });
    expect(j.gpus[0].note).toBe("");
  } finally { done(r); }
});
test("no NVIDIA card: nvidia-smi is not even started. A sleeping AMD GPU's sensors are not read; Intel iGPU clockMHz is not hidden", async () => {
  const r = rig(); gpuCard(r, "0x1002", "suspended", { gpu_busy_percent: "55" }); smi(r);
  const awake = rig(); gpuCard(awake, "0x1002", "active", { gpu_busy_percent: "55" });
  const intel = rig(); gpuCard(intel, "0x8086", "active", {}, "card0", "0000:00:02.0", { gt_cur_freq_mhz: "1100" });
  try {
    const [j, w, igpu] = await Promise.all([once(r), once(awake), once(intel)]);
    expect(existsSync(join(r.dir, "smi-ran"))).toBe(false);
    expect(j.gpus[0].loadPct).toBeNull();                                          // the file says 55; it was left alone
    expect(j.gpus[0].note).toContain("asleep");
    expect(w.gpus[0].loadPct).toBe(55);                                            // the same card awake is read
    expect(igpu.gpus[0]).toMatchObject({ vendor: "intel", clockMHz: 1100, note: "" });
  } finally { done(r); done(awake); done(intel); }
});

test("pcie lists runtime-suspended devices as asleep without reading link attributes and omits bridges", async () => {
  const r = rig();
  const mkPci = (slot: string, cls: string, status: string, w: string, mx: string, spd: string) => {
    r.file(`sys/bus/pci/devices/${slot}/class`, cls + "\n");
    r.file(`sys/bus/pci/devices/${slot}/power/runtime_status`, status + "\n");
    r.file(`sys/bus/pci/devices/${slot}/current_link_width`, w + "\n");
    r.file(`sys/bus/pci/devices/${slot}/max_link_width`, mx + "\n");
    r.file(`sys/bus/pci/devices/${slot}/current_link_speed`, spd + "\n");
  };
  mkPci("0000:01:00.0", "0x030000", "suspended", "16", "16", "16.0 GT/s PCIe");   // sleeping dGPU: listed as asleep, link attrs untouched
  mkPci("0000:02:00.0", "0x010802", "active", "4", "4", "16.0 GT/s PCIe");        // awake NVMe: shown with link info
  mkPci("0000:00:01.0", "0x060400", "active", "16", "16", "16.0 GT/s PCIe");      // PCI bridge: skipped
  r.stub("lspci", `printf '0000:01:00.0 "VGA compatible controller" "NVIDIA Corporation" "AD107M [GeForce RTX 4050]"\\n0000:02:00.0 "Non-Volatile memory controller" "Samsung Electronics Co Ltd" "NVMe SSD [990 PRO]"\\n'`);
  try {
    const j = await once(r);
    expect(j.pcie).toEqual([
      { slot: "0000:02:00.0", name: "990 PRO", speed: "16.0 GT/s", width: 4, maxWidth: 4, note: "" },
      { slot: "0000:01:00.0", name: "GeForce RTX 4050", speed: "", width: 0, maxWidth: 0, note: "asleep" },
    ]);
  } finally { done(r); }
});

test("battery reads capacity, status, and wattage from power_supply and returns null on desktops", async () => {
  const laptop = rig(), desktop = rig();
  laptop.file("sys/class/power_supply/BAT0/capacity", "82\n");
  laptop.file("sys/class/power_supply/BAT0/status", "Discharging\n");
  laptop.file("sys/class/power_supply/BAT0/power_now", "14200000\n");
  try {
    const [lj, dj] = await Promise.all([once(laptop), once(desktop)]);
    expect(lj.ledger.battery).toEqual({ pct: 82, status: "Discharging", watts: 14.2 });
    expect(dj.ledger.battery).toBeNull();
    expect(Array.isArray(lj.hist.cpuPct)).toBe(true);
    expect(lj.hist.cpuPct.length).toBeGreaterThan(0);
    expect(Array.isArray(lj.hist.netBps)).toBe(true);
    expect(lj.hist.netBps.length).toBeGreaterThan(0);
  } finally { done(laptop); done(desktop); }
});

test("usb resolves real PCI slot through usbN symlink and preserves AMD vendor name from lspci", async () => {
  const r = rig();
  const realUsb = "devices/pci0000:00/0000:00:14.0/usb1";
  r.file(`sys/${realUsb}/busnum`, "1\n");
  r.file(`sys/${realUsb}/speed`, "10000\n");
  r.file(`sys/${realUsb}/product`, "xHCI Host Controller\n");
  mkdirSync(join(r.sys, "bus/usb/devices"), { recursive: true });
  symlinkSync(join(r.sys, realUsb), join(r.sys, "bus/usb/devices/usb1"));
  r.file("sys/bus/usb/devices/1-1/devnum", "2\n");
  r.file("sys/bus/usb/devices/1-1/speed", "480\n");
  r.file("sys/bus/usb/devices/1-1/bDeviceClass", "00\n");
  r.file("sys/bus/usb/devices/1-1/idVendor", "1234\n");
  r.file("sys/bus/usb/devices/1-1/idProduct", "5678\n");
  r.file("sys/bus/usb/devices/1-1/product", "Keychron K2\n");
  r.file("sys/bus/usb/devices/1-1/bNumInterfaces", "2\n");
  r.stub("lspci", `printf '0000:00:14.0 "USB controller" "Advanced Micro Devices, Inc. [AMD]" "FCH USB XHCI Controller"\\n'`);
  try {
    const j = await once(r);
    expect(j.usb.controllers).toHaveLength(1);
    expect(j.usb.controllers[0]).toMatchObject({ id: "XHC-A", pci: "0000:00:14.0", name: "AMD FCH USB XHCI Controller", speed: "SS+" });
    expect(j.usb.controllers[0].devices[0]).toMatchObject({ name: "Keychron K2", meta: "2 IF" });
  } finally { done(r); }
});

test("storage keeps valid mounts when df exits 1 due to an unreadable mountpoint", async () => {
  const r = rig();
  r.stub("df", `printf 'Filesystem Type 1B-blocks Used Avail Mounted on\\n/dev/nvme0n1p2 btrfs 500000000000 100000000000 400000000000 /\\n'; exit 1`);
  try {
    const j = await once(r);
    expect(j.storage.mounts).toHaveLength(1);
    expect(j.storage.mounts[0]).toMatchObject({ mount: "/", pct: 20 });
  } finally { done(r); }
});

test("storage prefers / over earlier btrfs subvolumes on the same device and places / first", async () => {
  const r = rig();
  r.stub("df", `printf 'Filesystem Type 1B-blocks Used Avail Mounted on\\n/dev/nvme1n1p1 ext4 1000000000000 700000000000 300000000000 /data\\n/dev/nvme0n1p2 btrfs 500000000000 150000000000 350000000000 /home\\n/dev/nvme0n1p2 btrfs 500000000000 150000000000 350000000000 /\\n'`);
  try {
    const j = await once(r);
    expect(j.storage.mounts).toHaveLength(2);
    expect(j.storage.mounts[0]).toMatchObject({ mount: "/", pct: 30 });
    expect(j.storage.mounts[1]).toMatchObject({ mount: "/data", pct: 70 });
    expect(j.hist.rootPct[j.hist.rootPct.length - 1]).toBe(30);
  } finally { done(r); }
});

test("usb keeps host controllers when none have attached child devices", async () => {
  const r = rig();
  const realUsb = "devices/pci0000:00/0000:00:14.0/usb1";
  r.file(`sys/${realUsb}/busnum`, "1\n");
  r.file(`sys/${realUsb}/speed`, "5000\n");
  r.file(`sys/${realUsb}/product`, "xHCI Host Controller\n");
  mkdirSync(join(r.sys, "bus/usb/devices"), { recursive: true });
  symlinkSync(join(r.sys, realUsb), join(r.sys, "bus/usb/devices/usb1"));
  try {
    const j = await once(r);
    expect(j.usb.controllers).toHaveLength(1);
    expect(j.usb.controllers[0]).toMatchObject({ id: "XHC-A", bus: 1, devices: [] });
  } finally { done(r); }
});

test("audio enforces LC_NUMERIC=C for pactl and never emits NaNk on unusual sample specs", async () => {
  const r = rig();
  r.stub("pactl", `
if [ "$1" = "-f" ] && [ "$3" = "list" ] && [ "$4" = "sinks" ]; then
  printf '%s' "$LC_NUMERIC|$LC_ALL" > ${r.dir}/pactl-locale
  printf '[{"index":1,"name":"out","description":"Studio DAC","state":"RUNNING","sample_specification":"s32le  2ch  n/a","properties":{"device.bus":"usb"}}]\\n'
elif [ "$1" = "get-default-sink" ]; then
  printf 'out\\n'
else
  printf '[]\\n'
fi`);
  try {
    const j = await once(r, { LC_ALL: "de_DE.UTF-8", LANG: "de_DE.UTF-8" });
    expect(readFileSync(join(r.dir, "pactl-locale"), "utf8")).toBe("C|");
    expect(j.audio.sinks).toHaveLength(1);
    expect(j.audio.sinks[0]).toMatchObject({ node: "Studio DAC", fmt: "s32le", ch: "2", rate: "", isDefault: true });
  } finally { done(r); }
});

test("cpu hwmon prefers Tdie over Tctl and never overwrites a valid temperature with null", async () => {
  const r = rig();
  r.file("sys/class/hwmon/hwmon0/name", "k10temp\n");
  r.file("sys/class/hwmon/hwmon0/temp1_label", "Tctl\n");
  r.file("sys/class/hwmon/hwmon0/temp1_input", "72000\n");
  r.file("sys/class/hwmon/hwmon0/temp2_label", "Tdie\n");
  r.file("sys/class/hwmon/hwmon0/temp2_input", "61500\n");
  r.file("sys/class/hwmon/hwmon0/temp2_crit", "90000\n");
  r.file("sys/class/hwmon/hwmon0/temp3_label", "Tctl\n");                         // missing temp3_input: must not wipe tempC
  try {
    const j = await once(r);
    expect(j.cpu.tempC).toBe(61.5);
    expect(j.cpu.tjmax).toBe(90);
  } finally { done(r); }
});

test("the snapshot the overlay seeds from is valid JSON, private (0600 whatever the umask), and leaves no stale tmp files", async () => {
  const r = rig(), run = join(r.dir, "run");
  mkdirSync(run, { mode: 0o700 });
  const oldMask = process.umask(0o002);                                            // a group-writable umask: the file must still come out 0600
  const p = Bun.spawn([process.execPath, COLLECTOR, "--interval", "500"], {
    stdout: "ignore", stderr: "ignore", stdin: "ignore",
    env: { ...process.env, PATH: `${r.bin}:/usr/bin:/bin`, INFODASH_SYSFS: r.sys, XDG_RUNTIME_DIR: run },
  });
  process.umask(oldMask);
  try {
    const seed = join(run, "infodash-snap.json");
    for (let i = 0; i < 40 && !existsSync(seed); i++) await Bun.sleep(100);
    expect(existsSync(seed)).toBe(true);
    expect(statSync(seed).mode & 0o777).toBe(0o600);
    const parsed = JSON.parse(readFileSync(seed, "utf8"));
    expect(parsed.v).toBe(1);
    expect(readdirSync(run).filter((f) => f.includes(".tmp."))).toEqual([]);
  } finally { p.kill(); await p.exited; done(r); }
});

test("Tailscale stays visible without doubling link totals, rates or history", async () => {
  const r = rig();
  const row = (name: string, rx: number, tx: number) => name + ": " + rx + " 0 0 0 0 0 0 0 " + tx;
  const frame = (...rows: string[]) => ["header", "fields", ...rows].join("\n");
  const env = { INFODASH_NET_DEV: join(r.dir, "dev") };
  try {
    r.file("dev", frame(row("tailscale0", 100, 50), row("wlan0", 200, 90)));
    r.file("next", frame(row("tailscale0", 400, 150), row("wlan0", 600, 250)));
    // The asynchronous address lookup runs after the baseline counters are read.
    r.stub("ip", 'cat "' + join(r.dir, "next") + '" > "$INFODASH_NET_DEV"');
    const { net, hist } = await once(r, env);
    expect(net).toMatchObject({ rxBytes: 600, txBytes: 250 });
    const [tun, wifi] = net.ifaces;
    expect(tun.name).toBe("tailscale0");
    expect(tun.rxRate).toBeGreaterThan(0);
    expect(wifi.txRate).toBeGreaterThan(0);
    expect(net.rxRate).toBe(wifi.rxRate);
    expect(net.txRate).toBe(wifi.txRate);
    expect(hist.rxBps.at(-1)).toBe(Math.round(wifi.rxRate));
    expect(hist.txBps.at(-1)).toBe(Math.round(wifi.txRate));
    expect(hist.netBps.at(-1)).toBe(Math.round(wifi.rxRate + wifi.txRate));

    r.file("next", frame(row("lo", 999, 999), row("tailscale0", 500, 200)));
    const only = (await once(r, env)).net;
    expect(only).toMatchObject({ rxBytes: 500, txBytes: 200 });
    expect(only.rxRate).toBeGreaterThan(0);
  } finally { done(r); }
});
