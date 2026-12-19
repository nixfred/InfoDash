import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import qs.Commons
import "Hud.js" as Hud

// Optional summonable overlay: `omarchy-shell shell toggle nixfred.infodash '{}'` puts InfoDash
// on the Overlay layer above open windows (separate from system-wide SUPER+D Show Desktop).
// The shell calls open(payload) / close() and reads `opened` to pick which.
// SUPER+I (service) shows or hides the infodash panels on whichever layer is up, so with
// the overlay open it leaves a clear background and the app stays hidden.
// Esc or a click outside the cards closes the overlay.
Scope {
  id: root
  property bool opened: false
  // Injected by omarchy-shell when the paired service is loaded; avoids the IPC race/flash on open.
  property var service: null

  // Reuse the service's live collector when the desk is active so Overlay never spawns a duplicate bun/nvidia-smi/checkupdates.
  // When the desk is hidden (SUPER+I) or unloaded, fall back to our own model seeded from infodash-snap.json.
  readonly property bool shareServiceDash: !!(root.service && root.service.dashModel && root.service.dashboardVisible)
  DashModel { id: fallbackDash; active: root.opened && root.panelsVisible && !root.shareServiceDash; intervalMs: 2000 }
  readonly property var dash: root.shareServiceDash ? root.service.dashModel : fallbackDash
  // a click on a session that jumped the user's focus to the herdr window: get out of its way
  Connections { target: root.dash; function onFocusJumped() { root.close() } }

  property string background: ""
  readonly property real scrimAlpha: root.panelsVisible ? Hud.backdropScrimAlpha(root.dash.transparency) : 0
  readonly property bool videoBackground: root.isVideo(root.background)
  function isVideo(path) {
    if (typeof Util.isVideoPath === "function") return Util.isVideoPath(path)
    return /\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(String(path || ""))
  }
  Process {
    id: backgroundLink
    command: ["readlink", "-f", Quickshell.env("HOME") + "/.local/state/omarchy/current/background"]
    stdout: StdioCollector { onStreamFinished: { var p = String(text || "").trim(); if (p !== "") root.background = p } }
  }
  Timer { interval: 5000; running: root.opened; repeat: true; onTriggered: if (!backgroundLink.running) backgroundLink.running = true }
  // Panels on/off, shared with the service (SUPER+I). Read from service if injected, else fetched via IPC.
  property bool panelsVisible: true
  property int _panelsSeq: 0
  property int _panelsFetchSeq: 0
  Process {
    id: panelsFetch
    command: ["qs", "ipc", "--pid", String(Quickshell.processId), "call", "infodash", "getDashboardVisible"]
    stdout: StdioCollector {
      onStreamFinished: {
        if (root._panelsFetchSeq !== root._panelsSeq) return
        root.panelsVisible = String(text).trim() !== "false"
      }
    }
  }
  IpcHandler {
    target: "infodash-overlay"
    function setPanels(v: string): void {
      root._panelsSeq += 1
      root.panelsVisible = ["1", "true", "on", "yes"].indexOf(String(v).toLowerCase()) >= 0
    }
  }
  function open(payload) {
    if (root.service && typeof root.service.dashboardVisible === "boolean") {
      root._panelsSeq += 1
      root.panelsVisible = root.service.dashboardVisible
    } else if (!panelsFetch.running) {
      root._panelsFetchSeq = root._panelsSeq
      panelsFetch.running = true
    }
    root.opened = true
    backgroundLink.running = true
  }
  function close() { root.opened = false }
  function toggle(payload) { if (root.opened) close(); else open(payload) }
  function handleEscape() {
    var handled = false
    var insts = overlayScreens.instances || []
    for (var i = 0; i < insts.length; i++) {
      if (insts[i] && insts[i].hasTransient()) {
        insts[i].cancelTransient()
        handled = true
      }
    }
    if (!handled) root.close()
  }

  Variants {
    id: overlayScreens
    model: Quickshell.screens
    PanelWindow {
      id: panel
      required property var modelData
      screen: modelData
      visible: root.opened && !remapGuard.remapping
      anchors { top: true; bottom: true; left: true; right: true }
      color: "transparent"
      updatesEnabled: root.opened
      WlrLayershell.namespace: "infodash-overlay"
      WlrLayershell.layer: WlrLayer.Overlay
      WlrLayershell.keyboardFocus: root.opened ? WlrKeyboardFocus.Exclusive : WlrKeyboardFocus.None
      exclusionMode: ExclusionMode.Normal      // leave the bar's strip alone

      function hasTransient() { return dashView.dragging || dashView.popupOpen }
      function cancelTransient() { dashView.keyPress(Qt.Key_Escape) }

      RemapGuard { id: remapGuard; window: panel }
      onVisibleChanged: {
        dashView.resetTransient()              // CTRL, drags, open menus and the skin strip never survive hide/remap
        if (visible) Qt.callLater(function() { keyCatcher.forceActiveFocus() })
      }

      Rectangle {
        id: keyCatcher
        anchors.fill: parent
        visible: root.opened
        color: root.dash.themeBackground
        WaveWallpaper {
          anchors.fill: parent
          visible: root.opened && !root.videoBackground
          source: (!root.opened || root.videoBackground || root.background === "") ? "" : Util.fileUrl(root.background)
          fillMode: Image.PreserveAspectCrop
          asynchronous: true
          cache: true
          playing: root.opened && !root.videoBackground && panel.visible
        }
        Rectangle {
          anchors.fill: parent
          visible: root.scrimAlpha > 0.001
          color: root.dash.themeBackground
          opacity: root.scrimAlpha
        }
        focus: root.opened
        Keys.onEscapePressed: root.handleEscape()
        Keys.onPressed: function(e) { if (e.key === Qt.Key_Control) dashView.keyPress(e.key) }
        Keys.onReleased: function(e) { dashView.keyRelease(e.key) }
        MouseArea { anchors.fill: parent; onClicked: function(mouse) { if (!(mouse.modifiers & Qt.ControlModifier)) root.close() } }
        DashView {
          id: dashView
          anchors.fill: parent
          visible: root.opened && root.panelsVisible
          animationsActive: root.opened && root.panelsVisible && panel.visible
          desk: root.dash
          interactive: true
          screenName: String(modelData.name || "")
          onBackgroundSwitchRequested: { root.close(); Quickshell.execDetached(["omarchy-shell", "background", "selector"]) }
          onThemeSwitchRequested: { root.close(); Quickshell.execDetached(["omarchy-shell", "shell", "summon", "omarchy.image-picker", "{\"source\":\"themes\"}"]) }
        }
      }
    }
  }
}
