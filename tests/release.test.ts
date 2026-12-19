import { test, expect } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { POWER_PROFILE_CMD } from "../power.ts";

// Checks that need no Quickshell: the things that drift or break silently because the QML cannot be unit tested.
const root = new URL("../", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, root), "utf8");
const qmlFiles = readdirSync(root).filter((f) => f.endsWith(".qml"));

test("the version is the same in manifest.json, DashModel.qml, and CHANGELOG.md", () => {
  const manifest = JSON.parse(read("manifest.json")).version;
  const model = read("DashModel.qml").match(/readonly property string version: "([^"]+)"/)?.[1];
  const changelog = read("CHANGELOG.md");
  expect(manifest).toMatch(/^\d+\.\d+\.\d+$/);
  expect(model).toBe(manifest);
  expect(changelog).toMatch(new RegExp(`^## \\[${manifest.replace(/\./g, "\\.")}\\] - \\d{4}-\\d{2}-\\d{2}$`, "m"));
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

test("the power buttons write the same D-Bus property the collector reads, persist Omarchy AC/battery state, and use no Python script", () => {
  const view = read("DashView.qml");
  expect(view).not.toContain("powerprofilesctl");
  const [service, path, iface, prop] = POWER_PROFILE_CMD.slice(POWER_PROFILE_CMD.indexOf("get-property") + 1);
  expect(view).toContain(`busctl set-property ${service} ${path} ${iface} ${prop} s`);
  expect(view).toContain("omarchy/powerprofiles");
  expect(view).toContain("org.freedesktop.UPower OnBattery");
});

test("click-to-jump runs through the wrappers and splitter that are tested in Ai.js", () => {
  const model = read("DashModel.qml");
  expect(model).toContain("readonly property string _focusWrap: Ai.FOCUS_WRAP");
  expect(model).toContain('aiFocus.command = ["sh", "-c", root._focusWrap, "sh"]');       // the focus never goes through the capped pipe
  expect(model).toContain("Ai.splitWindows(");
  expect(model).not.toContain('split("##PS")');
});

test("every skin panel frame uses live panelAlpha and supports tagAlert danger tinting", () => {
  const skins = qmlFiles.filter((f) => /^Skin(?!Picker|Rivet)/.test(f));
  expect(skins).toContain("SkinSeries.qml");
  for (const s of skins) {
    const src = read(s);
    expect(src).toContain("panelAlpha");
    expect(src).toContain("tagAlert");
  }
});

test("Overlay shares service dashModel when desk is active and falls back cleanly", () => {
  expect(read("Infodash.qml")).toContain("readonly property alias dashModel: dash");
  const ov = read("Overlay.qml");
  expect(ov).toContain("shareServiceDash");
  expect(ov).toContain("root.service.dashModel");
  expect(read("DashView.qml")).toContain("view.desk.setAiHost(fleetRow.targetHost)");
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

test("Skins.js registry is valid, cycles cleanly, falls back on unknown IDs, and every frame file exists", () => {
  const src = read("Skins.js").replace(/^\.pragma library.*$/m, "");
  const S: any = new Function(src + "; return { list, DEFAULT, get, valid, next };")();
  expect(S.list.length).toBe(14);
  expect(new Set(S.list.map((s: any) => s.id)).size).toBe(14);
  for (const id of ["vector", "orbit", "metro", "press", "pulse"]) expect(S.valid(id)).toBe(true);
  expect(S.valid(S.DEFAULT)).toBe(true);
  expect(S.valid("nonexistent")).toBe(false);
  expect(S.get("nonexistent").id).toBe(S.DEFAULT);
  expect(S.next(S.DEFAULT, 1)).not.toBe(S.DEFAULT);
  expect(S.next(S.next(S.DEFAULT, 1), -1)).toBe(S.DEFAULT);
  const files = new Set(qmlFiles);
  for (const s of S.list) expect(files.has(s.frame)).toBe(true);
});

test("bar-insets.js applies fallback when bar is missing or barSize is 0 (unloaded), and zero when barHidden", () => {
  const src = read("bar-insets.js").replace(/^\.pragma library.*$/m, "");
  const B: any = new Function(src + "; return { insets, whole };")();
  expect(B.insets(null, 40)).toEqual({ top: 40, right: 0, bottom: 0, left: 0 });
  expect(B.insets({ position: "top", barSize: 0, barHidden: false }, 40)).toEqual({ top: 40, right: 0, bottom: 0, left: 0 });
  expect(B.insets({ position: "right", barSize: 0, barHidden: false }, 40)).toEqual({ top: 0, right: 40, bottom: 0, left: 0 });
  expect(B.insets({ position: "bottom", barSize: 32, barHidden: false }, 40)).toEqual({ top: 0, right: 0, bottom: 32, left: 0 });
  expect(B.insets({ position: "left", barSize: 36, barHidden: true }, 40)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  expect(B.insets({ position: "bogus", barSize: 28, barHidden: false }, 40)).toEqual({ top: 28, right: 0, bottom: 0, left: 0 });
});

test("blink timers gate on liveVisible and Infodash exposes Omarchy 4.x BackgroundSwitch properties", () => {
  expect(read("DashView.qml")).toContain("view.liveVisible");
  expect(read("Skin8Bit.qml")).toContain("f.v.liveVisible");
  expect(read("SkinNostromo.qml")).toContain("f.v.liveVisible");
  const host = read("Infodash.qml");
  expect(host).toContain("readonly property string currentBackground:");
  expect(host).toContain("readonly property string displayedBackground:");
});

test("hypr/show-desktop.lua declares local active before clear_state and never falls back to /tmp", () => {
  const lua = read("hypr/show-desktop.lua");
  const declIdx = lua.indexOf("local active = false");
  const clearIdx = lua.indexOf("local function clear_state()");
  expect(declIdx).toBeGreaterThan(0);
  expect(clearIdx).toBeGreaterThan(declIdx);
  expect(lua).toContain("HYPRLAND_INSTANCE_SIGNATURE");
  expect(lua).not.toContain('dir = "/tmp"');
  expect(lua).not.toContain('type(w.monitor) == "table"');
  expect(lua).not.toContain('type(ws.monitor) == "table"');
});

test("Gauge needle rotates an Item instead of repainting Canvas on spring frames, and Overlay refreshes wallpaper", () => {
  const gauge = read("Gauge.qml");
  expect(gauge).toContain('onShownChanged: if (g.style !== "needle") cv.requestPaint()');
  expect(gauge).toContain("rotation: 135 + 270 *");
  const model = read("DashModel.qml");
  expect(model).toContain("id: aiFetchLoader");
  expect(model).toContain("base64 -D");
  expect(read("Overlay.qml")).toContain("running: root.opened; repeat: true");
});

test("public repo privacy guard: no personal emails, tailnet domains, or hardcoded user paths in tracked code/docs", () => {
  const tracked = [
    ...qmlFiles,
    "collector.ts", "fleet.ts", "power.ts", "scan.sh", "Ai.js", "Hud.js", "Layout.js", "Skins.js", "bar-insets.js",
    "hypr/show-desktop.lua", "README.md", "CHANGELOG.md", "manifest.json",
  ];
  const forbidden = /@gmail\.com\b|\.ts\.net\b|\/Users\/[A-Za-z0-9._-]+|\/home\/(?!alice\b)[A-Za-z0-9._-]+/i;
  const hits: string[] = [];
  for (const f of tracked) {
    if (forbidden.test(read(f))) hits.push(f);
  }
  expect(hits).toEqual([]);
});

test("SkinPicker previews skin on hover temporarily and only commits on click", () => {
  const picker = read("SkinPicker.qml");
  const view = read("DashView.qml");
  expect(picker).toContain('property string previewSkinId: ""');
  expect(picker).toContain("sp.previewSkinId = modelData.id");
  expect(picker).toContain('if (sp.previewSkinId === modelData.id) sp.previewSkinId = ""');
  expect(picker).toContain("onOpenChanged:");
  expect(picker).toContain("sp.v.desk.setSkin(modelData.id)");
  expect(view).toContain("picker.open && picker.previewSkinId !== \"\" ? picker.previewSkinId : (desk ? desk.skinId : Skins.DEFAULT)");
});

test("System Ledger THEME button opens the Omarchy theme picker, not the background switcher", () => {
  const view = read("DashView.qml");
  const desk = read("Infodash.qml");
  const overlay = read("Overlay.qml");
  expect(view).toContain('label: ledger.compactH ? String(view.led.theme || "THEME").toUpperCase() : "THEME PICKER"; onClicked: view.themeSwitchRequested()');
  expect(desk).toContain('onThemeSwitchRequested: Quickshell.execDetached(["omarchy-shell", "shell", "summon", "omarchy.image-picker"');
  expect(overlay).toContain('onThemeSwitchRequested: { root.close(); Quickshell.execDetached(["omarchy-shell", "shell", "summon", "omarchy.image-picker"');
});
