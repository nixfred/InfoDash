// Which tailnet hosts the fleet panel shows, and which the AI host picker offers. A host
// matches a list entry by its tailscale host name or by its DNS name. Ignored hosts are
// dropped first, so they never take one of the eight places. A host pinned by its DNS
// name is shown under that name.
export type FleetRow = { name: string; dns: string; online?: boolean; self?: boolean };

const is = <T extends FleetRow>(r: T, n: string) => n !== "" && (r.name === n || r.dns === n);

// Without pins: this machine first, then the machines that are up, then the ones that are not, each group by name.
// tailscale lists peers in an arbitrary order, so without this the eight shown could all be asleep.
const order = <T extends FleetRow>(a: T, b: T) =>
  Number(!!b.self) - Number(!!a.self) || Number(!!b.online) - Number(!!a.online) || a.name.localeCompare(b.name);

export function pickFleet<T extends FleetRow>(rows: T[], pin: string[], ignore: string[], max = 8): T[] {
  const kept = rows.filter((r) => !ignore.some((n) => is(r, n)));
  const found = new Map<T, T>();
  for (const n of pin) {
    const r = kept.find((x) => is(x, n));
    if (r && !found.has(r)) found.set(r, r.name === n ? r : { ...r, name: n });
  }
  return (found.size ? [...found.values()] : [...kept].sort(order)).slice(0, max);
}

// Every machine the host picker may offer: whatever is not ignored, the ones that are up first. Pins only
// shape the panel; a machine you did not pin is still one you can look at.
export function listFleet<T extends FleetRow>(rows: T[], ignore: string[], max = 24): T[] {
  return rows.filter((r) => !ignore.some((n) => is(r, n))).sort(order).slice(0, max);
}
