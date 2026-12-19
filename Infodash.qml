import QtQuick
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import Quickshell.Wayland
import qs.Commons
import qs.Commons as Commons
import "bar-insets.js" as BarInsets
import "Skins.js" as Skins
import "Hud.js" as Hud

// Background-layer host. Replaces omarchy.background (manifest clonedFrom), so the
// theme's wallpaper is still shown, dimmed, behind the live dashboard, and
// `omarchy-theme-bg-set` / `omarchy-theme-set` keep working through the same IPC
// target. One surface owns the layer, so the stacking order is never in question.
Scope {
  id: root

  // Declared so omarchy-shell injects PluginShellApi (`if ("shell" in inst)`); the
  // per-screen bar position/size bindings below move the HUD when the bar moves or notches change size.
  property var shell: null
  readonly property int barFallbackInset: Math.round(40 * Style.fontScale)

  readonly property string home: Quickshell.env("HOME")
  readonly property string currentBackgroundLink: home + "/.local/state/omarchy/current/background"
  property string background: ""
  // Omarchy 4.x BackgroundSwitch / BackgroundIntro read these from firstPartyServiceFor("omarchy.background").
  readonly property string currentBackground: root.background
  readonly property string displayedBackground: root.background
  property int reloadVersion: 0
  readonly property bool ready: root.background !== "" || root.passthrough
  property int _bgSeq: 0
  property int _readlinkSeq: 0
  property int _bgSetSeq: 0
  property bool dashboardVisible: true
  readonly property real scrimAlpha: root.dashboardVisible ? Hud.backdropScrimAlpha(dash.transparency) : 0
  property var deskView: null

  readonly property alias dashModel: dash
  DashModel {
    id: dash
    // A hidden desk costs nothing: stop collecting while SUPER+I has it hidden.
    active: root.dashboardVisible
    intervalMs: 2000
  }

  function isVideo(path) {
    if (typeof Util.isVideoPath === "function") return Util.isVideoPath(path)
    return /\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(String(path || ""))
  }
  function backgroundUrl() {
    if (root.videoBackground || root.background === "") return ""
    var url = String(Util.fileUrl(root.background) || "")
    if (url === "") return ""
    return root.reloadVersion > 0 ? (url + (url.indexOf("?") >= 0 ? "&" : "?") + "v=" + root.reloadVersion) : url
  }
  // OWE (Omarchy's wallpaper engine) hands the screen to its renderer for intros and video
  // wallpapers with `omarchy-shell background setSuspended true|false`. The stock background
  // answers it; a clone that does not makes OWE fall back to switching omarchy.background off and
  // on, and the shell reads that as "restore the stock source" and DELETES this plugin from
  // shell.json (InfoDash died on every theme change). So answer it, like the stock plugin does.
  property bool suspended: false
  // At a theme switch with an intro the shell maps a cover (a still of the outgoing wallpaper)
  // on the Bottom layer under this surface's namespace. It is mapped after the HUD, so it stacks
  // above it and hides the panels until it closes, most of a second. Hyprland restacks a layer
  // surface last in its new layer when its layer changes, so step down to Background for 2 rendered
  // frames and back up: using FrameAnimation ensures Background is committed even if palette reload
  // stalls the main thread, with a 300ms safety timer if the output is DPMS-off.
  property bool restacking: false
  property int _restackFrames: 0
  property real _suppressOpenUntil: 0
  FrameAnimation {
    id: restackAnim
    running: root.restacking
    onTriggered: {
      root._restackFrames -= 1
      if (root._restackFrames <= 0) root.restacking = false
    }
  }
  Timer { id: restackSafety; interval: 300; running: root.restacking; onTriggered: root.restacking = false }
  Connections {
    target: Hyprland
    function onRawEvent(event) {
      if (event.name !== "openlayer" || event.data !== "omarchy-background") return
      if (Date.now() < root._suppressOpenUntil) return
      root._restackFrames = 2
      if (!root.restacking) root.restacking = true
      restackSafety.restart()
    }
  }
  // A video wallpaper (or an intro) is Omarchy's own daemon on its own layer: step aside for it.
  readonly property bool videoBackground: root.isVideo(root.background)
  readonly property bool passthrough: root.videoBackground || root.suspended
  function refreshBackground() {
    if (!readlinkProc.running) {
      root._readlinkSeq = root._bgSeq
      readlinkProc.running = true
    }
  }
  function setBackground(path) {
    root._bgSeq += 1
    root.background = String(path || "").trim()
  }
  function applyThemePayload(colorsB64, shellB64) {
    try { Commons.Color.loadColors(Util.decodeBase64(colorsB64)) } catch (e) {}
    try { Commons.Color.loadShell(Util.decodeBase64(shellB64)) } catch (e2) {}
    Style.scheduleRefresh()
  }
  // theme-set passes a 3s snapshot as `path` and the durable target as `finalPath`;
  // display finalPath, the snapshot is deleted after 3s.
  function themeTransition(fromPath, path, finalPath, colorsB64, shellB64) {
    root.setBackground(finalPath || path)
    root.applyThemePayload(colorsB64, shellB64)
  }

  Process {
    id: readlinkProc
    command: ["readlink", "-f", root.currentBackgroundLink]
    stdout: StdioCollector {
      onStreamFinished: {
        var p = String(text || "").trim()
        if (root._readlinkSeq !== root._bgSeq || p === "") return
        if (p !== root.background) root.setBackground(p)
      }
    }
  }
  Timer { interval: 5000; running: true; repeat: true; triggeredOnStart: true; onTriggered: root.refreshBackground() }

  Process {
    id: bgSwitchProc
    command: ["omarchy-theme-bg-switcher"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var selected = String(text || "").trim()
        if (selected.length > 0 && selected.length <= 4096 && selected.charAt(0) === "/" && !bgSetProc.running) {
          root._bgSetSeq = root._bgSeq
          bgSetProc.command = ["omarchy-theme-bg-set", selected]
          bgSetProc.running = true
        }
      }
    }
  }
  Process {
    id: bgSetProc
    onExited: if (root._bgSetSeq === root._bgSeq) root.refreshBackground()
  }

  // Same contract as the built-in background plugin, so the CLI keeps working.
  IpcHandler {
    target: "background"
    function refresh(): void { root.refreshBackground() }
    function set(path: string): void { root.setBackground(path) }
    function setInstant(path: string): void { root.reloadVersion += 1; root.setBackground(path) }
    // Must exist and exit 0: if it fails OWE removes this plugin from shell.json (see `suspended`).
    function setSuspended(value: string): void { root.suspended = String(value) === "true" }
    // omarchy-theme-set announces the next wallpaper so a layer can decode it early; nothing to warm here.
    function prepare(path: string): void { }
    function transition(fromPath: string, path: string): void { root.setBackground(path) }
    function themeTransition(fromPath: string, path: string, finalPath: string, colorsB64: string, shellB64: string): void {
      root.themeTransition(fromPath, path, finalPath, colorsB64, shellB64)
    }
    function selector(): void { if (!bgSwitchProc.running) bgSwitchProc.running = true }
  }
  // The overlay is a separate instance: tell it whenever the panels are shown or hidden
  // (it also asks for the current value when it opens).
  property bool _pushDirty: false
  Process {
    id: pushPanels
    onExited: { if (root._pushDirty) { root._pushDirty = false; root.sendPanels() } }
  }
  function sendPanels() {
    if (pushPanels.running) { root._pushDirty = true; return }       // newest state is sent when the one in flight ends
    pushPanels.command = ["qs", "ipc", "--pid", String(Quickshell.processId), "call", "infodash-overlay", "setPanels", root.dashboardVisible ? "true" : "false"]
    pushPanels.running = true
  }
  onDashboardVisibleChanged: root.sendPanels()
  IpcHandler {
    target: "infodash"
    function toggleDashboard(): void { root.dashboardVisible = !root.dashboardVisible }
    function setDashboardVisible(v: string): void { root.dashboardVisible = ["1", "true", "on", "yes"].indexOf(String(v).toLowerCase()) >= 0 }
    function setSkin(id: string): string { return dash.setSkin(String(id)) ? "ok" : "unknown skin; try listSkins" }
    function getSkin(): string { return dash.skinId }
    function cycleSkin(): string { var n = Skins.next(dash.skinId, 1); dash.setSkin(n); return n }
    function prevSkin(): string { var n = Skins.next(dash.skinId, -1); dash.setSkin(n); return n }
    function listSkins(): string { return JSON.stringify(Skins.list.map(function(k) { return { id: k.id, name: k.name, hint: k.hint } })) }
    function setAiHost(name: string): string { return dash.setAiHost(String(name)) ? "ok" : "invalid host name" }
    function setFontScale(v: string): string { return dash.setFontScale(v) ? String(dash.fontScale) : "invalid (0.8 to 1.5)" }
    function getFontScale(): string { return String(dash.fontScale) }
    function getAiHost(): string { return dash.aiHost }
    function aiSessions(): string { return JSON.stringify(dash.aiData || { host: dash.aiHost, pending: true }) }
    function focusAi(pane: string): string { return dash.focusAiPane(pane) ? "sent" : "rejected (bad pane id or busy)" }
    function getDashboardVisible(): string { return root.dashboardVisible ? "true" : "false" }
    function setTransparency(v: string): string { return dash.setTransparency(v) ? String(dash.transparency) : "invalid (0.0 to 1.0)" }
    function getTransparency(): string { return String(dash.transparency) }
    function setWallpaperOpacity(v: string): void { dash.setTransparency(v) }
    function status(): string { return JSON.stringify({ version: dash.version, ready: dash.ready, error: dash.error, visible: root.dashboardVisible, skin: dash.skinId, aiHost: dash.aiHost, fontScale: dash.fontScale, transparency: dash.transparency, background: root.background, host: (dash.snap || {}).host || "" }) }
  }

  Variants {
    model: Quickshell.screens
    PanelWindow {
      id: panel
      required property var modelData
      screen: modelData
      // Hyprland leaves a mapped layer at its old origin when a monitor moves
      // (undock); RemapGuard pulses it unmapped so the compositor re-places it.
      // Keep mapped during passthrough so desktop right-click / double-click wallpaper gestures still work.
      visible: !remapGuard.remapping
      onVisibleChanged: if (visible) root._suppressOpenUntil = Date.now() + 250
      anchors { top: true; bottom: true; left: true; right: true }
      // Always transparent so setSuspended never flips the Wayland surface opaque/alpha format (avoids black flash).
      color: "transparent"
      WlrLayershell.namespace: "omarchy-background"
      // Bottom (above the wallpaper layer, below every window) with on-demand focus when panels are visible:
      // a surface only learns that CTRL is held while it has keyboard focus, and CTRL+drag edits the layout.
      WlrLayershell.layer: root.restacking ? WlrLayer.Background : WlrLayer.Bottom
      WlrLayershell.keyboardFocus: root.dashboardVisible ? WlrKeyboardFocus.OnDemand : WlrKeyboardFocus.None
      exclusionMode: ExclusionMode.Ignore
      updatesEnabled: true

      readonly property var hyprlandMonitor: Hyprland.monitorFor(modelData)
      readonly property var visibleWorkspace: hyprlandMonitor ? hyprlandMonitor.activeWorkspace : null
      readonly property bool fullscreenHere: visibleWorkspace ? visibleWorkspace.hasFullscreen : false
      readonly property var _barSizes: root.shell && root.shell.bar ? root.shell.bar.barSizes : null
      readonly property var barEdgeInsets: {
        var _ = panel._barSizes
        var b = root.shell && root.shell.bar ? root.shell.bar : null
        var sz = b ? (typeof b.barSizeFor === "function" ? b.barSizeFor(String(modelData.name || "")) : b.barSize) : 0
        return BarInsets.insets(b ? { position: b.position, barSize: sz, barHidden: b.barHidden } : null, root.barFallbackInset)
      }

      RemapGuard { id: remapGuard; window: panel }

      // Solid backdrop behind static wallpapers, hidden during video/intro passthrough.
      Rectangle {
        anchors.fill: parent
        visible: !root.passthrough
        color: dash.themeBackground
      }

      // Wallpaper stays at full brightness; an optional backdrop scrim only kicks in below 50% transparency.
      WaveWallpaper {
        anchors.fill: parent
        visible: !root.passthrough
        source: root.backgroundUrl()
        fillMode: Image.PreserveAspectCrop
        asynchronous: true
        cache: true
        playing: !panel.fullscreenHere && !root.passthrough && panel.visible
      }
      Rectangle {
        anchors.fill: parent
        visible: root.scrimAlpha > 0.001
        color: dash.themeBackground
        opacity: root.scrimAlpha
      }

      // Empty-desk gestures, as the stock background: double-click or right-click = wallpaper switcher.
      MouseArea {
        anchors.fill: parent
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        onClicked: function(mouse) { if (!(mouse.modifiers & Qt.ControlModifier) && mouse.button === Qt.RightButton && !bgSwitchProc.running) bgSwitchProc.running = true }
        onDoubleClicked: function(mouse) { if (!(mouse.modifiers & Qt.ControlModifier) && mouse.button === Qt.LeftButton && !bgSwitchProc.running) bgSwitchProc.running = true; mouse.accepted = true }
      }

      DashView {
        anchors.fill: parent
        desk: dash
        interactive: true
        screenName: String(modelData.name || "")
        topInset: panel.barEdgeInsets.top
        rightInset: panel.barEdgeInsets.right
        bottomInset: panel.barEdgeInsets.bottom
        leftInset: panel.barEdgeInsets.left
        visible: root.dashboardVisible
        animationsActive: root.dashboardVisible && !panel.fullscreenHere && panel.visible
        onBackgroundSwitchRequested: if (!bgSwitchProc.running) bgSwitchProc.running = true
        onThemeSwitchRequested: Quickshell.execDetached(["omarchy-shell", "shell", "summon", "omarchy.image-picker", "{\"source\":\"themes\"}"])
      }
    }
  }
}
