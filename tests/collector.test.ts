import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, symlinkSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The real collector, run with fake tools first on PATH and (for the GPU code) a fake /sys tree, so what it does
// with a failing checkupdates, a stopped tailscale or a sleeping GPU is exercised for real.
const COLLECTOR = new URL("../collector.ts", import.meta.url).pathname;

type Rig = { dir: string; bin: string; sys: string; stub: (name: string, script: string) => void; file: (rel: string, body: string) => void };
function rig(): Rig {
  const dir = mkdtempSync(join(tmpdir(), "infodash-col-")), bin = join(dir, "bin"), sys = join(dir, "sys");
  mkdirSync(bin); mkdirSync(sys);
  return {
    dir, bin, sys,
    stub: (name, script) => { writeFileSync(join(bin, name), "#!/bin/sh\n" + script + "\n"); chmodSync(join(bin, name), 0o755); },
    file: (rel, body) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), body); },
  };
}
async function once(r: Rig): Promise<any> {
  const p = Bun.spawn([process.execPath, COLLECTOR, "--once"], {
    stdout: "pipe", stderr: "ignore", stdin: "ignore",
    env: { ...process.env, PATH: `${r.bin}:${process.env.PATH}`, INFODASH_SYSFS: r.sys, XDG_RUNTIME_DIR: "" },
  });
  const out = await new Response(p.stdout).text();
  await p.exited;
  return JSON.parse(out.trim().split("\n").pop() as string);
}
const done = (r: Rig) => rmSync(r.dir, { recursive: true, force: true });

test("pending updates: a failing or missing check is '--', not 'checking...' for ever", async () => {
  const mk = (script: string) => { const r = rig(); r.stub("checkupdates", script); return r; };
  const rigs = [mk("printf 'a 1 -> 2\\nb 1 -> 2\\nc 1 -> 2\\n'; exit 0"), mk("exit 2"), mk("exit 1")];
  try {
    const [some, none, failed] = (await Promise.all(rigs.map(once))).map((j) => j.ledger);
    expect(some).toMatchObject({ updates: 3, updatesDone: true });
    expect(none).toMatchObject({ updates: 0, updatesDone: true });               // exit 2 = nothing to update
    expect(failed).toMatchObject({ updates: null, updatesDone: true });          // could not tell: the panel shows "--"
  } finally { rigs.forEach(done); }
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

// A fake /sys/class/drm/card0 -> a PCI device with the files the collector reads.
function gpuCard(r: Rig, vendor: string, status: string, extra: Record<string, string> = {}) {
  const dev = "devices/pci0000:00/0000:01:00.0";
  r.file(`sys/${dev}/class`, "0x030000\n"); r.file(`sys/${dev}/vendor`, vendor + "\n"); r.file(`sys/${dev}/boot_vga`, "0\n");
  r.file(`sys/${dev}/power/runtime_status`, status + "\n");
  for (const [k, v] of Object.entries(extra)) r.file(`sys/${dev}/${k}`, v + "\n");
  mkdirSync(join(r.sys, "class/drm/card0"), { recursive: true });
  symlinkSync(join(r.sys, dev), join(r.sys, "class/drm/card0/device"));
}
const smi = (r: Rig) => r.stub("nvidia-smi", `touch ${r.dir}/smi-ran\nprintf '00000000:01:00.0, Fake RTX, 41, 7, 12.5, 300, 512, 6144\\n'`);

test("a sleeping NVIDIA GPU is not woken: nvidia-smi is never run and the panel says asleep", async () => {
  const r = rig(); gpuCard(r, "0x10de", "suspended"); smi(r);
  try {
    const j = await once(r);
    expect(existsSync(join(r.dir, "smi-ran"))).toBe(false);
    expect(j.gpus).toHaveLength(1);
    expect(j.gpus[0]).toMatchObject({ vendor: "nvidia", tempC: null, loadPct: null });
    expect(j.gpus[0].note).toContain("asleep");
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
test("no NVIDIA card: nvidia-smi is not even started. A sleeping AMD GPU's sensors are not read", async () => {
  const r = rig(); gpuCard(r, "0x1002", "suspended", { gpu_busy_percent: "55" }); smi(r);
  const awake = rig(); gpuCard(awake, "0x1002", "active", { gpu_busy_percent: "55" });
  try {
    const [j, w] = await Promise.all([once(r), once(awake)]);
    expect(existsSync(join(r.dir, "smi-ran"))).toBe(false);
    expect(j.gpus[0].loadPct).toBeNull();                                          // the file says 55; it was left alone
    expect(j.gpus[0].note).toContain("asleep");
    expect(w.gpus[0].loadPct).toBe(55);                                            // the same card awake is read
  } finally { done(r); done(awake); }
});

test("the snapshot the overlay seeds from is private: mode 0600 whatever the umask", async () => {
  const dir = mkdtempSync(join(tmpdir(), "infodash-seed-")), run = join(dir, "run");
  mkdirSync(run, { mode: 0o700 });
  const oldMask = process.umask(0o002);                                            // a group-writable umask: the file must still come out 0600
  const p = Bun.spawn([process.execPath, COLLECTOR, "--interval", "500"], { stdout: "ignore", stderr: "ignore", stdin: "ignore", env: { ...process.env, XDG_RUNTIME_DIR: run } });
  process.umask(oldMask);
  try {
    const seed = join(run, "infodash-snap.json");
    for (let i = 0; i < 40 && !existsSync(seed); i++) await Bun.sleep(100);
    expect(existsSync(seed)).toBe(true);
    expect(statSync(seed).mode & 0o777).toBe(0o600);
  } finally { p.kill(); await p.exited; rmSync(dir, { recursive: true, force: true }); }
});
