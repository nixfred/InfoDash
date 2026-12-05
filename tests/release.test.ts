import { test, expect } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { POWER_PROFILE_CMD } from "../power.ts";

// Checks that need no Quickshell: the things that drift or break silently because the QML cannot be unit tested.
const root = new URL("../", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, root), "utf8");
const qmlFiles = readdirSync(root).filter((f) => f.endsWith(".qml"));

test("the version is the same in manifest.json and DashModel.qml", () => {
  const manifest = JSON.parse(read("manifest.json")).version;
  const model = read("DashModel.qml").match(/readonly property string version: "([^"]+)"/)?.[1];
  expect(manifest).toMatch(/^\d+\.\d+\.\d+$/);
  expect(model).toBe(manifest);
});

test("the README carries no hand-bumped test count", () => {
  expect(read("README.md")).not.toMatch(/badge\/tests-\d+/);
});

test("every Ai., Layout., Hud. and Skins. call in the QML exists in its JS file (a stand-in for qmllint)", () => {
  const exported = (js: string) => new Set([...read(js).matchAll(/^(?:function\s+|var\s+)([A-Za-z_]\w*)/gm)].map((m) => m[1]));
  const missing: string[] = [];
  for (const q of qmlFiles) {
    const src = read(q).replace(/^import .*$/gm, "").replace(/\/\/.*$/gm, "");        // an import line or a comment may say "Ai.js"
    const imports = read(q);
    for (const [, file, alias] of imports.matchAll(/^import "([\w-]+\.js)" as (\w+)/gm)) {
      const names = exported(file);
      for (const [, name] of src.matchAll(new RegExp(`\\b${alias}\\.([A-Za-z_]\\w*)`, "g"))) if (!names.has(name)) missing.push(`${q}: ${alias}.${name}`);
    }
  }
  expect(missing).toEqual([]);
});

test("the power buttons write the same D-Bus property the collector reads, and no Python script", () => {
  const view = read("DashView.qml");
  expect(view).not.toContain("powerprofilesctl");
  const [service, path, iface, prop] = POWER_PROFILE_CMD.slice(POWER_PROFILE_CMD.indexOf("get-property") + 1);
  expect(view).toContain(`["busctl", "set-property", "${service}", "${path}", "${iface}", "${prop}", "s", modelData]`);
});

test("click-to-jump runs through the wrappers and splitter that are tested in Ai.js", () => {
  const model = read("DashModel.qml");
  expect(model).toContain("readonly property string _focusWrap: Ai.FOCUS_WRAP");
  expect(model).toContain('aiFocus.command = ["sh", "-c", root._focusWrap, "sh"]');       // the focus never goes through the capped pipe
  expect(model).toContain("Ai.splitWindows(");
  expect(model).not.toContain('split("##PS")');
});

test("every skin panel frame uses live panelAlpha instead of a fixed opaque fill", () => {
  const skins = qmlFiles.filter((f) => /^Skin(?!Picker|Rivet)/.test(f));
  expect(skins.length).toBe(9);
  for (const s of skins) {
    expect(read(s)).toContain("panelAlpha");
  }
});

test("real-time transparency slider lives in the bottom System Ledger and wires to DashModel", () => {
  const view = read("DashView.qml");
  const model = read("DashModel.qml");
  const host = read("Infodash.qml");
  expect(view).toContain("HudSlider {");
  expect(view).toContain("TRANSPARENCY");
  expect(view).toContain("view.desk.setTransparency(val, false)");
  expect(view).toContain("view.desk.setTransparency(val, true)");
  expect(model).toContain("function setTransparency(");
  expect(host).toContain("function setTransparency(");
  expect(host).toContain("function getTransparency(");
});
