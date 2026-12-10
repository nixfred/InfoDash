import { test, expect } from "bun:test";
import { pickFleet, listFleet } from "../fleet.ts";

const rows = ["me", "alpha-gw", "beta", "gamma"].map((name) => ({ name, dns: name === "alpha-gw" ? "alpha" : name, ...(name === "me" ? { self: true } : {}) }));
const names = (r: { name: string }[]) => r.map((x) => x.name);

test("an ignored host is never shown, by host name or DNS name", () => {
  expect(names(pickFleet(rows, [], ["alpha-gw"]))).toEqual(["me", "beta", "gamma"]);
  expect(names(pickFleet(rows, [], ["alpha"]))).toEqual(["me", "beta", "gamma"]);
});
test("ignore beats pin", () => {
  expect(names(pickFleet(rows, ["alpha", "beta"], ["alpha-gw"]))).toEqual(["beta"]);
});
test("an ignored host does not use up one of the places", () => {
  expect(names(pickFleet(rows, [], ["alpha"], 2))).toEqual(["me", "beta"]);
});
test("pins keep their order, match either name and never repeat", () => {
  expect(names(pickFleet(rows, ["gamma", "alpha-gw", "alpha"], []))).toEqual(["gamma", "alpha-gw"]);
});
test("a host pinned by its DNS name is shown under that name", () => {
  expect(pickFleet(rows, ["alpha"], [])).toEqual([{ name: "alpha", dns: "alpha" }]);
});

// ---- order and the host picker
const mixed = [
  { name: "zed", dns: "zed", online: false }, { name: "echo", dns: "echo", online: true }, { name: "me", dns: "me", online: true, self: true },
  { name: "bravo", dns: "bravo", online: false }, { name: "alpha", dns: "alpha", online: true },
];
test("with no pins: this machine first, then the machines that are up, then the rest, each by name", () => {
  expect(names(pickFleet(mixed, [], []))).toEqual(["me", "alpha", "echo", "bravo", "zed"]);
});
test("the eight places go to machines that are up before machines that are not", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ name: "h" + String(i).padStart(2, "0"), dns: "h" + i, online: i >= 6 }));
  const shown = pickFleet(many, [], [], 8);
  expect(shown).toHaveLength(8);
  expect(shown.filter((r) => r.online)).toHaveLength(6);                  // all six that are up are shown
});
test("pins are not re-sorted: they stay in the order given, up or not", () => {
  expect(names(pickFleet(mixed, ["zed", "echo"], []))).toEqual(["zed", "echo"]);
});
test("the host picker lists every machine that is not ignored, up first, not only the panel's eight", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ name: "n" + String(i).padStart(2, "0"), dns: "n" + i, online: i % 2 === 0 }));
  const all = listFleet(many, []);
  expect(all).toHaveLength(24);                                           // capped so the menu fits
  expect(all.slice(0, 15).every((r) => r.online)).toBe(true);             // 15 machines are up and they come first
});
test("the host picker is not shaped by pins, but an ignored machine stays out of it", () => {
  expect(names(listFleet(mixed, ["echo"]))).toEqual(["me", "alpha", "bravo", "zed"]);
  expect(names(listFleet(mixed, ["alpha"], 3))).toEqual(["me", "echo", "bravo"]);
});
test("empty strings in pin or ignore never match peers with empty dns", () => {
  const peers = [{ name: "mullvad-us", dns: "", online: true }, { name: "box", dns: "box", online: true }];
  expect(names(pickFleet(peers, [], [""]))).toEqual(["box", "mullvad-us"]);
  expect(names(pickFleet(peers, [""], []))).toEqual(["box", "mullvad-us"]);
  expect(names(listFleet(peers, [""]))).toEqual(["box", "mullvad-us"]);
});
