import QtQuick
import Quickshell
import Quickshell.Hyprland
import qs.Commons
import "Hud.js" as Hud
import "Layout.js" as Layout
import "Skins.js" as Skins
import "Ai.js" as Ai

// The dashboard. Hosted by Infodash.qml (background layer) and Overlay.qml
// (summoned). Never scrolls (Law 17): the whole thing is one fixed grid whose
// rows are budgeted from the height, and every list is cut to what fits.
Item {
  id: view
  property var desk: null
  property bool interactive: true
  property bool animationsActive: true
  readonly property bool liveVisible: visible && animationsActive && (!Window.window || Window.window.visible)
  property string screenName: ""
  property int topInset: 0
  property int rightInset: 0
  property int bottomInset: 0
  property int leftInset: 0
  signal backgroundSwitchRequested()
  signal themeSwitchRequested()

  // --- data (every section defaults to empty so the first frame never throws) --
  readonly property var s: desk && desk.snap ? desk.snap : ({})
  readonly property var cpu: s.cpu || ({})
  readonly property var mem: s.mem || ({})
  readonly property var gpus: s.gpus || []
  readonly property var stor: s.storage || ({ mounts: [], nvme: [] })
  readonly property var net: s.net || ({ ifaces: [] })
  readonly property var pcie: s.pcie || []
  readonly property var usb: s.usb || ({ controllers: [] })
  readonly property var audio: s.audio || ({ sinks: [], sources: [] })
  readonly property var fleet: s.fleet || []
  readonly property var fleetAll: s.fleetAll || s.fleet || []      // an older seed file has no fleetAll
  readonly property string tsState: s.tsState || ""
  readonly property bool tsDown: tsState !== "" && tsState !== "Running"
  // agent sessions: a scan of this machine or of another tailnet host (see DashModel / Ai.js)
  readonly property string aiHost: desk ? desk.aiHost : ""
  readonly property var aiData: desk ? desk.aiData : null
  readonly property bool aiReady: !!aiData && aiData.host === aiHost
  readonly property var ai: aiReady ? aiData.rows : []
  property string sessionFilter: ""
  readonly property var sessions: Ai.byStatus(ai, sessionFilter)
  readonly property bool liveSessions: aiReady && !aiStale && !aiError
  onLiveSessionsChanged: if (!liveSessions) sessionFilter = ""
  onAiHostChanged: sessionFilter = ""
  readonly property string aiError: aiReady ? aiData.error : ""
  // the link to the scanned host dropped: the rows are the last ones seen, not live
  readonly property bool aiStale: aiReady && !!aiData.stale
  readonly property real aiStaleSec: aiStale && desk ? Math.max(0, Math.round((desk.nowMs - aiData.okTs) / 1000)) : 0
  function statusColor(st) { return st === "working" ? accent : (st === "blocked" ? danger : (st === "done" ? ok : dim)) }
  readonly property var led: s.ledger || ({})
  readonly property var hist: s.hist || ({ memGB: [], rootPct: [], cpuPct: [], netBps: [] })

  // --- palette, all from the active Omarchy theme -----------------------------
  // HUD unit: screen-derived, times InfoDash's own text size setting (not the system font size)
  readonly property real fontScale: desk ? desk.fontScale : 1.0
  readonly property real transparency: desk ? desk.transparency : Hud.DEFAULT_TRANSPARENCY
  readonly property real panelAlpha: Hud.panelFillAlpha(transparency)
  readonly property real baseU: Math.max(0.8, Math.min(2.0, Math.min(width / 1900, height / 1100)))
  readonly property real u: baseU * fontScale
  // --- skin: shapes, type and gauge art only; colours below never change with the skin ----
  readonly property string effectiveSkinId: picker.open && picker.previewSkinId !== "" ? picker.previewSkinId : (desk ? desk.skinId : Skins.DEFAULT)
  readonly property var skin: Skins.get(effectiveSkinId)
  readonly property var _families: Qt.fontFamilies()
  function pickFont(list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i] === "mono") return Style.resolvedFontFamily
      if (view._families.indexOf(list[i]) >= 0) return list[i]
    }
    return Style.resolvedFontFamily
  }
  readonly property string mono: pickFont(skin.fonts)
  readonly property color ink: desk ? desk.themeForeground : "#ddd"
  readonly property color bg: desk ? desk.themeBackground : "#000"
  readonly property color dim: ink                // one text brightness everywhere: hierarchy is size, weight and case, never fading
  readonly property color accent: desk ? desk.accent : "#4cf"
  readonly property color line: desk ? desk.cyan : "#48a"
  readonly property color glow: desk ? desk.cyan : "#4cf"
  readonly property color danger: desk ? desk.red : "#f55"
  readonly property color ok: desk ? desk.green : "#5f5"
  readonly property color blue: desk ? desk.blue : "#58f"
  readonly property color yellow: desk ? desk.yellow : "#fc4"
  readonly property color cyan: desk ? desk.cyan : "#4cf"

  // Chrome spacing scales from screen-only baseU so raising fontScale expands text without crushing panel bodies.
  readonly property real pad: Math.round(18 * baseU)
  readonly property real gap: Math.round(10 * baseU)

  // --- actions -----------------------------------------------------------------
  function sh(cmd) { if (view.interactive) Quickshell.execDetached(cmd) }
  // Per-monitor Hyprland lookup: active workspace + active window title for THIS screen.
  readonly property var thisMonitor: {
    var mons = Hyprland.monitors ? Hyprland.monitors.values : null
    if (mons && view.screenName !== "") {
      for (var i = 0; i < mons.length; i++) {
        if (mons[i] && mons[i].name === view.screenName) return mons[i]
      }
    }
    return null
  }
  readonly property int focusedWs: thisMonitor && thisMonitor.activeWorkspace ? thisMonitor.activeWorkspace.id : (Hyprland.focusedWorkspace ? Hyprland.focusedWorkspace.id : 0)
  readonly property string focusedWsName: thisMonitor && thisMonitor.activeWorkspace ? String(thisMonitor.activeWorkspace.name || thisMonitor.activeWorkspace.id) : (Hyprland.focusedWorkspace ? String(Hyprland.focusedWorkspace.name || Hyprland.focusedWorkspace.id) : "")
  readonly property string activeWinTitle: {
    var t = Hyprland.activeToplevel
    if (!t || !t.title) return ""
    if (view.screenName !== "" && t.monitor && t.monitor.name && t.monitor.name !== view.screenName) return ""
    return String(t.title).trim()
  }

  // --- layout state: the saved layout, or a live preview while a panel is dragged ----
  readonly property var committed: desk ? desk.layoutFor(screenName) : Layout.defaults()
  property var preview: null                  // live layout during a drag
  readonly property var cur: preview ? preview : committed
  property string dragId: ""
  property string dragZone: ""                // "" = move, else l r t b tl tr bl br
  property var dragFree: ({ x: 0, y: 0, w: 0, h: 0 })   // the panel under the pointer (move only)
  property bool dragBad: false                // pointer is over a spot that cannot be satisfied
  property string _dragKey: ""                // the cell rectangle the engine was last asked about: same key, same answer
  property bool ctrlHover: false
  property bool ctrlKey: false                // CTRL held, from key events (needs keyboard focus)
  readonly property bool dragging: dragId !== ""
  readonly property bool editing: dragging || ctrlKey || ctrlHover
  readonly property var fleetOthers: (view.fleetAll || []).filter(function(f) { return f && !f.self })
  property bool hostMenuOpen: false
  property real hostMenuX: 0
  property real hostMenuY: 0
  function toggleHostMenu(item) {
    var pt = item.mapToItem(stage, 0, item.height + Math.round(4 * view.u))
    view.hostMenuX = Math.max(0, Math.min(pt.x, stage.width - Math.round(214 * view.u)))
    view.hostMenuY = pt.y
    view.hostMenuOpen = !view.hostMenuOpen
  }
  function pickAiHost(name) { if (view.desk && view.desk.setAiHost(name)) view.hostMenuOpen = false }
  property var _startCells: null
  property var _startPx: null
  property point _press: Qt.point(0, 0)

  function rect(id) {
    if (view.dragId === id && view.dragZone === "") return view.dragFree
    return stage.px(view.cur[id])
  }

  // Which panel and edge is under (x, y) in stage coordinates.
  function hit(x, y) {
    var e = Math.round(12 * view.u), k = Layout.ids()
    for (var i = 0; i < k.length; i++) {
      var r = stage.px(view.cur[k[i]])
      if (x < r.x || y < r.y || x > r.x + r.w || y > r.y + r.h) continue
      var z = ""
      if (y < r.y + e) z += "t"; else if (y > r.y + r.h - e) z += "b"
      if (x < r.x + e) z += "l"; else if (x > r.x + r.w - e) z += "r"
      return { id: k[i], zone: z }
    }
    return null
  }
  function cursorFor(h) {
    if (!h) return Qt.ArrowCursor
    switch (h.zone) {
      case "": return Qt.SizeAllCursor
      case "l": case "r": return Qt.SizeHorCursor
      case "t": case "b": return Qt.SizeVerCursor
      case "tl": case "br": return Qt.SizeFDiagCursor
      default: return Qt.SizeBDiagCursor
    }
  }
  function beginDrag(pos) {
    var h = view.hit(pos.x, pos.y)
    if (!h) return
    view._press = pos
    view._startCells = Layout.copyRect(view.committed[h.id])
    view._startPx = stage.px(view._startCells)
    view.dragZone = h.zone
    view.dragFree = view._startPx
    view.dragBad = false
    view._dragKey = ""
    view.preview = Layout.copy(view.committed)
    view.dragId = h.id
  }
  function updateDrag(pos) {
    if (!view.dragging || !(stage.cellW > 0 && stage.cellH > 0)) return
    var dx = pos.x - view._press.x, dy = pos.y - view._press.y
    var dxc = dx / stage.cellW, dyc = dy / stage.cellH
    var s = view._startCells, m = Layout.MINS[view.dragId], z = view.dragZone
    var r = { x: s.x, y: s.y, w: s.w, h: s.h }
    if (z === "") {
      r.x = s.x + dxc; r.y = s.y + dyc
      view.dragFree = { x: view._startPx.x + dx, y: view._startPx.y + dy, w: view._startPx.w, h: view._startPx.h }
    } else {
      if (z.indexOf("l") >= 0) { var left = Math.max(0, Math.min(s.x + s.w - m.w, Math.round(s.x + dxc))); r.x = left; r.w = s.x + s.w - left }
      if (z.indexOf("r") >= 0) r.w = Math.max(m.w, Math.min(Layout.COLS - s.x, Math.round(s.w + dxc)))
      if (z.indexOf("t") >= 0) { var top = Math.max(0, Math.min(s.y + s.h - m.h, Math.round(s.y + dyc))); r.y = top; r.h = s.y + s.h - top }
      if (z.indexOf("b") >= 0) r.h = Math.max(m.h, Math.min(Layout.ROWS - s.y, Math.round(s.h + dyc)))
    }
    var key = z + "|" + Layout.rectKey(r, view.dragId)
    if (key === view._dragKey) return             // same cell as the last event: nothing to recompute
    view._dragKey = key
    var res = z === "" ? Layout.placeNear(view.committed, view.dragId, r, 8) : Layout.place(view.committed, view.dragId, r)
    if (res) { view.preview = res; view.dragBad = false } else view.dragBad = true
  }
  function endDrag() {
    if (view.dragging && view.preview && view.desk) view.desk.commitLayout(view.screenName, view.preview)
    view.cancelDrag()
  }
  function cancelDrag() { view.preview = null; view.dragId = ""; view.dragZone = ""; view.dragBad = false; view._dragKey = "" }

  // Key events: instant CTRL on/off (pointer events only refresh it when the mouse moves) and
  // Esc to cancel a drag. The overlay's own key catcher forwards the same keys.
  Item {
    id: keySink
    focus: true
    onActiveFocusChanged: if (!activeFocus) view.ctrlKey = false
    Keys.onPressed: function(e) { view.keyPress(e.key); e.accepted = false }
    Keys.onReleased: function(e) { view.keyRelease(e.key); e.accepted = false }
  }
  readonly property bool popupOpen: picker.open || hostMenuOpen
  function resetTransient() { cancelDrag(); ctrlKey = false; ctrlHover = false; hostMenuOpen = false; picker.open = false }
  onVisibleChanged: if (!visible) resetTransient()
  function keyPress(k) { if (k === Qt.Key_Control) view.ctrlKey = true; else if (k === Qt.Key_Escape) { if (view.dragging) view.cancelDrag(); else if (view.hostMenuOpen) view.hostMenuOpen = false; else picker.open = false } }
  function keyRelease(k) { if (k === Qt.Key_Control) { view.ctrlKey = false; view.ctrlHover = false } }

  Item {
    id: stage
    x: view.leftInset + view.pad
    y: view.topInset + Math.round(6 * view.u)
    width: view.width - view.leftInset - view.rightInset - 2 * view.pad
    height: view.height - view.topInset - view.bottomInset - Math.round(6 * view.u) - view.pad

    // ---- header ----------------------------------------------------------------
    readonly property real hH: Math.round(58 * view.baseU)
    T { id: titleText; x: Math.round(8 * view.baseU); y: Math.round(4 * view.baseU); text: "INFODASH  /  2.1"; font.bold: true; sz: 25; u: view.baseU; mono: view.mono; c: view.ink; font.letterSpacing: 3 * view.baseU; elide: Text.ElideNone }
    // brand line: "by @nixfred" + mark opens nixfred.com, the repo address opens the project page
    Item {
      id: brand
      x: Math.round(10 * view.baseU); y: Math.round(41 * view.baseU)
      width: byText.implicitWidth + markImg.width + repoText.implicitWidth + Math.round(30 * view.baseU)
      height: Math.round(15 * view.baseU)
      Row {
        spacing: Math.round(6 * view.baseU)
        anchors.verticalCenter: parent.verticalCenter
        Item {
          width: byText.implicitWidth + markImg.width + Math.round(5 * view.baseU); height: Math.round(15 * view.baseU)
          T { id: byText; anchors.verticalCenter: parent.verticalCenter; text: "by @nixfred"; sz: 10; u: view.baseU; mono: view.mono; c: view.ink; font.underline: siteHit.containsMouse; font.letterSpacing: 1 * view.baseU }
          Image {
            id: markImg
            anchors.left: byText.right; anchors.leftMargin: Math.round(5 * view.baseU); anchors.verticalCenter: parent.verticalCenter
            width: Math.round(15 * view.baseU); height: width
            source: Qt.resolvedUrl("assets/nixfred-mark.png"); sourceSize: Qt.size(64, 64)
            smooth: true; mipmap: true; asynchronous: true
          }
          MouseArea { id: siteHit; anchors.fill: parent; enabled: view.interactive; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: if (view.desk) view.desk.openLink("site") }
        }
        Item {
          width: repoText.implicitWidth; height: Math.round(15 * view.baseU)
          T { id: repoText; anchors.verticalCenter: parent.verticalCenter; text: "github.com/nixfred/InfoDash"; sz: 10; u: view.baseU; mono: view.mono; c: view.ink; font.underline: repoHit.containsMouse; font.letterSpacing: 0.5 * view.baseU }
          MouseArea { id: repoHit; anchors.fill: parent; enabled: view.interactive; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: if (view.desk) view.desk.openLink("repo") }
        }
      }
    }
    T { id: screenLabel; x: Math.max(Math.round(300 * view.baseU), Math.max(titleText.x + titleText.implicitWidth, brand.x + brand.width) + Math.round(18 * view.baseU)); y: Math.round(22 * view.baseU); text: view.screenName; sz: 10; u: view.baseU; mono: view.mono; c: view.dim; font.letterSpacing: 1.5 * view.baseU }
    // skin switcher: quiet chip beside the monitor name, strip opens on click
    MouseArea { anchors.fill: parent; z: 90; visible: picker.open || view.hostMenuOpen; onClicked: { picker.open = false; view.hostMenuOpen = false } }
    SkinPicker {
      id: picker
      visible: view.interactive
      x: screenLabel.x + screenLabel.implicitWidth + Math.round(18 * view.baseU); y: Math.round(18 * view.baseU); z: 100
      v: view
    }
    // Native adaptation of PaceUI dashboard-stat-3 and dashboard-stat-4.
    Row {
      id: summary
      x: picker.x + picker.width + 24 * view.baseU
      visible: stage.width - x >= 915 * view.baseU
      y: 3 * view.baseU; spacing: 6 * view.baseU
      readonly property real unit: view.baseU
      readonly property real tile: Math.min(192 * unit, (stage.width - x - 400 * unit) / 5)
      readonly property int online: view.fleet.filter(function(r) { return r.online }).length
      readonly property int blocked: Ai.byStatus(view.ai, "blocked").length
      readonly property int working: Ai.working(view.ai)
      Repeater {
        model: ["WORKING", "BLOCKED", "FLEET UP", "RECEIVE", "TRANSMIT"]
        Rectangle {
          id: stat
          required property int index
          required property string modelData
          readonly property real u: summary.unit
          readonly property bool network: index >= 3
          readonly property string filter: index < 2 ? modelData.toLowerCase() : ""
          readonly property bool selected: filter !== "" && view.sessionFilter === filter
          readonly property int count: index === 0 ? summary.working : index === 1 ? summary.blocked : summary.online
          readonly property int total: index < 2 ? view.ai.length : view.fleet.length
          readonly property bool known: index < 2 ? view.liveSessions : index === 2 ? !!view.s.fleet && !view.tsDown : !!view.s.net
          readonly property color tone: !known ? view.ink : index === 1 && count ? view.danger :
            index === 2 ? view.ok : index === 3 ? view.cyan : index === 4 ? view.yellow : view.accent
          readonly property var history: index === 3 ? view.hist.rxBps || [] : index === 4 ? view.hist.txBps || [] : []
          width: Math.max(1, summary.tile); height: 52 * u; radius: 5 * u
          color: Hud.rgba(tone, selected ? 0.24 : hit.containsMouse ? 0.16 : 0.08)
          border.color: Hud.rgba(tone, selected || hit.containsMouse ? 1 : 0.24)
          T {
            x: 8 * stat.u; y: 5 * stat.u; text: stat.modelData
            sz: 9; u: stat.u; mono: view.mono; c: view.ink; font.letterSpacing: u
          }
          T {
            anchors.right: parent.right; anchors.rightMargin: 7 * stat.u; y: 4 * stat.u
            sz: 10; u: stat.u; mono: view.mono; c: stat.tone; font.bold: true
            text: {
              if (!stat.network) return stat.selected ? "×" : hit.enabled ? "›" : ""
              var a = stat.history, n = a.length
              if (n < 2) return ""
              return a[n-1] > a[n-2] ? "▲" : a[n-1] < a[n-2] ? "▼" : "="
            }
          }
          T {
            x: 8 * stat.u; y: 17 * stat.u; width: parent.width - 2 * x
            text: !stat.known ? "--" : stat.network ? Hud.fmtRate(stat.index === 3 ? view.net.rxRate : view.net.txRate)
                  : String(stat.count) + (stat.index === 2 ? "/" + stat.total : "")
            sz: stat.network ? 13 : 18; u: stat.u; mono: view.mono; c: stat.tone; font.bold: true
          }
          Rectangle {
            visible: !stat.network; x: 8 * stat.u; y: 43 * stat.u
            width: Math.max(0, parent.width - 2 * x); height: 3 * stat.u; radius: height / 2
            color: Hud.rgba(stat.tone, 0.2)
            Rectangle {
              height: parent.height; radius: parent.radius; color: stat.tone
              width: stat.known && stat.total ? parent.width * stat.count / stat.total : 0
            }
          }
          Spark {
            visible: stat.network; v: view; values: stat.history; trace: stat.tone; lo: 0
            x: 7 * stat.u; y: 34 * stat.u; width: Math.max(0, parent.width - 2 * x); height: 15 * stat.u
          }
          MouseArea {
            id: hit; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
            enabled: view.interactive && stat.index < 2 && stat.known
            onClicked: view.sessionFilter = stat.selected ? "" : stat.filter
          }
        }
      }
    }
    Column {
      anchors.right: parent.right; y: 9 * view.baseU
      spacing: Math.round(5 * view.baseU)
      T { anchors.right: parent.right; text: "HOST   " + String(view.s.host || "--").toUpperCase() + "     UPTIME   " + Hud.fmtUptime(view.s.uptimeSec); sz: 13; u: view.baseU; mono: view.mono; c: view.ink; font.letterSpacing: 2 * view.baseU; width: Math.max(0, stage.width - (summary.visible ? summary.x + summary.width : picker.x + picker.width) - Math.round(24 * view.baseU)); horizontalAlignment: Text.AlignRight; elide: Text.ElideLeft }
      T { anchors.right: parent.right; text: (view.activeWinTitle !== "" ? view.activeWinTitle + "   ·   " : "") + (view.desk && view.desk.error !== "" ? view.desk.error : (view.desk && view.desk.ready ? ((view.desk.nowMs - view.s.ts < 8000 ? "LIVE  " : "UPDATING  ") + new Date(view.s.ts).toLocaleTimeString(Qt.locale(), "HH:mm:ss")) : "COLLECTING...")); sz: 9.5; u: view.baseU; mono: view.mono; c: view.desk && view.desk.error !== "" ? view.danger : view.dim; width: Math.max(0, stage.width - (summary.visible ? summary.x + summary.width : picker.x + picker.width) - Math.round(24 * view.baseU)); horizontalAlignment: Text.AlignRight; elide: Text.ElideLeft }
    }

    // ---- grid geometry: Layout.COLS x Layout.ROWS cells under the header ----------
    readonly property real gridTop: hH + view.gap
    readonly property real cellW: (width + view.gap) / Layout.COLS
    readonly property real cellH: (height - gridTop + view.gap) / Layout.ROWS
    function px(r) { return { x: r.x * cellW, y: gridTop + r.y * cellH, w: r.w * cellW - view.gap, h: r.h * cellH - view.gap } }

    // ---- panels: grid positions come from Layout ---------------------------------
    HudPanel {
      v: view; title: "USB TOPOLOGY"; tag: view.usb.controllers.length + " HOST"
      slot: "usb"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      UsbBay { anchors.fill: parent; v: view; controllers: view.usb.controllers }
    }

    HudPanel {
      id: fleetPanel
      v: view; title: "FLEET"; tag: view.fleet.filter(function(f) { return f.online }).length + "/" + view.fleet.length + " UP"
      slot: "fleet"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      readonly property real rowH: Math.round(21 * view.u)
      readonly property int rawFit: Math.max(0, Math.floor(bodyItem.height / rowH) - (view.tsDown ? 1 : 0))
      readonly property int fit: view.fleet.length > rawFit ? Math.max(0, rawFit - 1) : rawFit
      Column {
        width: parent.width
        Repeater {
          model: view.fleet.slice(0, fleetPanel.fit)
          Item {
            id: fleetRow
            width: parent.width; height: fleetPanel.rowH
            readonly property string targetHost: modelData.self ? "" : (modelData.dns || modelData.name)
            readonly property bool isAiTarget: targetHost === view.aiHost
            Rectangle {
              anchors.fill: parent; radius: Math.round(2 * view.u)
              visible: fleetRow.isAiTarget || fleetHit.containsMouse
              color: Hud.rgba(view.accent, fleetRow.isAiTarget ? 0.14 : 0.08)
            }
            Rectangle { x: 0; anchors.verticalCenter: parent.verticalCenter; width: Math.round(8 * view.u); height: width; radius: width / 2; color: modelData.online ? view.ok : "transparent"; border.width: 1; border.color: modelData.online ? view.ok : view.dim }
            T { id: fleetOs; anchors { right: parent.right; verticalCenter: parent.verticalCenter } width: Math.min(implicitWidth, parent.width * 0.45); horizontalAlignment: Text.AlignRight; text: modelData.online ? modelData.os : "OFFLINE"; sz: 9.5; u: view.u; mono: view.mono; c: modelData.online ? view.dim : view.danger }
            T { anchors { left: parent.left; leftMargin: Math.round(18 * view.u); right: fleetOs.left; rightMargin: Math.round(6 * view.u); verticalCenter: parent.verticalCenter } text: String(modelData.name).toUpperCase() + (modelData.self ? " *" : "") + (fleetRow.isAiTarget ? "  ▸" : ""); sz: 11; u: view.u; mono: view.mono; c: fleetRow.isAiTarget ? view.accent : (modelData.online ? view.ink : view.dim); font.bold: fleetRow.isAiTarget }
            MouseArea {
              id: fleetHit
              anchors.fill: parent
              enabled: view.interactive && modelData.online && !!view.desk
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onPressed: function(m) { if (m.modifiers & Qt.ControlModifier) m.accepted = false }
              onClicked: function(m) { if (!(m.modifiers & Qt.ControlModifier) && view.desk) view.desk.setAiHost(fleetRow.targetHost) }
            }
          }
        }
        T { visible: view.fleet.length > fleetPanel.fit; width: parent.width; text: "+" + (view.fleet.length - fleetPanel.fit) + " more"; sz: 9.5; u: view.u; mono: view.mono; c: view.dim }
        T { visible: view.fleet.length === 0 || view.tsDown; width: parent.width; text: view.tsDown ? "tailscale " + view.tsState.toLowerCase() : "tailscale not answering"; sz: 10; u: view.u; mono: view.mono; c: view.tsState === "Stopped" || view.tsState === "NeedsLogin" ? view.danger : view.dim }
      }
    }

    HudPanel {
      id: aiPanel
      v: view; title: "AI SESSIONS"
      tag: (view.aiHost !== "" ? view.aiHost.toUpperCase() + " \u00B7 " : "") + (view.aiStale ? "LINK LOST" : (Ai.working(view.ai) > 0 ? Ai.working(view.ai) + " WORKING \u00B7 " : "") + view.ai.length + " LIVE")
      slot: "ai"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      readonly property bool dense: bodyItem.height - headH < 120 * view.u
      readonly property real rowH: Math.round((dense ? 48 : 60) * view.u)
      readonly property real headH: hostChip.height + Math.round(8 * view.u)
      readonly property int columns: bodyItem.width >= 580 * view.u ? 2 : 1
      HudButton {
        id: hostChip
        v: view; sz: 9
        label: "HOST \u25BE  " + (view.aiHost !== "" ? view.aiHost.toUpperCase() : "THIS MACHINE")
        active: view.aiHost !== ""
        visible: view.interactive
        onClicked: view.toggleHostMenu(hostChip)
      }
      HudButton {
        visible: view.sessionFilter !== ""; v: view; sz: 9
        x: hostChip.width + 8 * view.u; width: Math.max(0, Math.min(implicitWidth, parent.width - x))
        label: view.sessionFilter.toUpperCase() + "  " + view.sessions.length + "  ×"
        active: true; onClicked: view.sessionFilter = ""
      }
      T {   // the host link dropped: say so next to the chip, the rows below are the last known state
        visible: view.aiStale
        x: hostChip.width + Math.round(12 * view.u); y: Math.round((hostChip.height - implicitHeight) / 2)
        width: Math.max(0, parent.width - x)
        text: "LINK LOST \u00B7 LAST SEEN " + Ai.ago(view.aiStaleSec) + " AGO \u00B7 SHOWING LAST KNOWN STATE"
        sz: 9; u: view.u; mono: view.mono; c: view.danger; font.bold: true; font.letterSpacing: 0.6 * view.u
      }
      GridView {
        id: sessionList
        y: aiPanel.headH; width: parent.width
        readonly property real available: Math.max(0, parent.height - y)
        readonly property int rows: Math.max(1, Math.floor(available / aiPanel.rowH))
        height: available
        snapMode: GridView.SnapToRow
        model: view.sessions.length
        clip: true; boundsBehavior: Flickable.StopAtBounds
        cellWidth: width / aiPanel.columns; cellHeight: Math.max(aiPanel.rowH, available / rows)
        onCountChanged: if (contentY > Math.max(0, contentHeight - height)) positionViewAtEnd()
        Connections { target: view; function onAiHostChanged() { sessionList.positionViewAtBeginning() } function onSessionFilterChanged() { sessionList.positionViewAtBeginning() } }
        delegate: Item {
            id: rowItem
            required property int index
            readonly property var row: view.sessions[index] || ({ kind: "", ws: "", project: "", status: "unknown", title: "", text: "", agent: "", model: "", cwd: "", provider: "", pid: 0, paneId: "", activeSec: -1, ageSec: 0 })
            readonly property bool herdr: row.kind === "herdr"
            width: Math.max(0, sessionList.cellWidth - 12 * view.u); height: sessionList.cellHeight
            Rectangle { anchors.fill: parent; anchors.bottomMargin: 2; color: rowMa.pressed ? Hud.rgba(view.accent, 0.24) : (rowMa.containsMouse ? Hud.rgba(view.accent, 0.11) : Hud.rgba(view.statusColor(row.status), view.aiStale ? 0 : 0.045)) }
            Rectangle { y: parent.height - 1; width: parent.width; height: 1; color: Hud.rgba(view.line, 0.18) }
            Rectangle {   // status rail, pulsing while the agent works (low-freq timer avoids 120Hz 5K2K vsync repaints)
              id: statusDot
              x: Math.round(4 * view.u); y: Math.round(6 * view.u); width: Math.max(2, Math.round(3 * view.u)); height: parent.height - 2 * y; radius: 1
              color: rowItem.herdr ? view.statusColor(row.status) : "transparent"
              border.width: 1; border.color: rowItem.herdr ? view.statusColor(row.status) : view.dim
              readonly property bool pulsing: rowItem.herdr && row.status === "working" && !view.aiStale && view.liveVisible
              opacity: pulsing ? (dotBlink.dimmed ? 0.35 : 1.0) : 1.0
              Timer {
                id: dotBlink
                property bool dimmed: false
                interval: 700
                repeat: true
                running: statusDot.pulsing
                onTriggered: dimmed = !dimmed
                onRunningChanged: if (!running) dimmed = false
              }
            }
            // line 1: workspace (or folder) and, right, status and how long ago it was active
            T { id: aiStatusT; anchors.right: parent.right; anchors.rightMargin: 5 * view.u; y: Math.round(3 * view.u); width: Math.min(implicitWidth, parent.width * 0.45); horizontalAlignment: Text.AlignRight
                text: rowItem.herdr ? ((view.aiStale ? "LAST SEEN  " : "") + String(row.status).toUpperCase() + (row.activeSec >= 0 ? "  \u00B7  " + Ai.ago(row.activeSec) : ""))
                                    : ("NOT IN HERDR  \u00B7  " + Ai.ago(row.ageSec))
                sz: 9; u: view.u; mono: view.mono; c: rowItem.herdr ? view.statusColor(row.status) : view.dim; font.letterSpacing: 0.8 * view.u }
            T { anchors { left: parent.left; leftMargin: Math.round(18 * view.u); right: aiStatusT.left; rightMargin: Math.round(6 * view.u) } y: Math.round(2 * view.u)
                text: String(rowItem.herdr ? row.ws : row.project).toUpperCase(); sz: 11; u: view.u; mono: view.mono; c: view.ink; font.bold: true }
            // line 2: the session's own title
            T { x: Math.round(18 * view.u); y: Math.round(18 * view.u); width: Math.max(0, parent.width - Math.round(18 * view.u))
                text: rowItem.herdr ? row.title + (aiPanel.dense ? "  ·  " + row.agent + " " + row.model : "") : (row.provider + "  pid " + row.pid); sz: 10; u: view.u; mono: view.mono; c: view.ink }
            // line 3: what the agent said last
            T { x: Math.round(18 * view.u); y: Math.round(33 * view.u); width: Math.max(0, parent.width - Math.round(18 * view.u))
                text: rowItem.herdr ? row.text : Ai.homeShort(row.cwd); sz: 9; u: view.u; mono: view.mono; c: view.dim }
            // line 4: agent, model, folder
            T { visible: !aiPanel.dense; x: Math.round(18 * view.u); y: Math.round(47 * view.u); width: Math.max(0, parent.width - Math.round(18 * view.u))
                text: rowItem.herdr ? row.agent + (row.model !== "" ? "  \u00B7  " + row.model : "") + "  \u00B7  " + Ai.homeShort(row.cwd) : ""
                sz: 8.5; u: view.u; mono: view.mono; c: view.ink }
            MouseArea {
              id: rowMa
              anchors.fill: parent
              enabled: rowItem.herdr && view.interactive && !!view.desk && !view.aiStale
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onPressed: function(m) { if (m.modifiers & Qt.ControlModifier) m.accepted = false }
              onClicked: function(m) { if (!(m.modifiers & Qt.ControlModifier)) view.desk.focusAiPane(row.paneId) }
            }
        }
      }
      Rectangle {
        anchors.right: parent.right; width: Math.max(3, 3 * view.u)
        visible: sessionList.contentHeight > sessionList.height
        y: sessionList.y + sessionList.visibleArea.yPosition * sessionList.height
        height: sessionList.height * sessionList.visibleArea.heightRatio
        color: view.accent; radius: width / 2
      }
      Column {
        y: aiPanel.headH; width: parent.width
        T { visible: view.sessionFilter !== "" && !view.sessions.length; text: "No " + view.sessionFilter + " sessions"; sz: 10; u: view.u; mono: view.mono; c: view.dim }
        T { visible: !view.sessionFilter && view.aiReady && view.ai.length === 0 && view.aiError === ""; text: view.aiHost === "" ? "no agent sessions running" : "no agent sessions on " + view.aiHost; sz: 10; u: view.u; mono: view.mono; c: view.dim }
        T { visible: !view.aiReady; text: view.aiHost === "" ? "scanning..." : "connecting to " + view.aiHost + "..."; sz: 10; u: view.u; mono: view.mono; c: view.dim }
        T { visible: view.aiError !== ""; width: parent.width; text: view.aiError; sz: 10; u: view.u; mono: view.mono; c: view.danger; wrapMode: Text.Wrap; elide: Text.ElideNone }
      }
    }

    // CPU
    HudPanel {
      v: view; title: "CPU"; tag: String(view.cpu.model || "")
      tagAlert: view.cpu.tempC !== null && view.cpu.tempC !== undefined && view.cpu.tempC > (view.cpu.tjmax || 100) * 0.9
      slot: "cpu"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      Speedometer {
        id: cpuG
        v: view; width: Math.min(parent.width * 0.5, parent.height); height: parent.height
        readonly property bool hasTemp: view.cpu.tempC !== null && view.cpu.tempC !== undefined
        known: view.cpu.busyPct !== null && view.cpu.busyPct !== undefined
        value: view.cpu.busyPct || 0; label: "CPU LOAD"
        sub: [hasTemp ? Hud.num(view.cpu.tempC) + " C" : "", view.cpu.avgMHz ? view.cpu.avgMHz + " MHz" : ""].filter(function (x) { return x !== "" }).join("  \u00b7  ")
        subColor: hasTemp && view.cpu.tempC > (view.cpu.tjmax || 100) * 0.9 ? view.danger : view.dim
      }
      Item {
        id: cpuRight
        x: cpuG.width + Math.round(10 * view.u); width: Math.max(0, parent.width - x); height: parent.height
        readonly property bool showSpark: height >= Math.round(92 * view.u)
        readonly property real sparkH: showSpark ? Math.round(Math.min(44 * view.u, height * 0.18)) : 0
        T { id: cpuCount; width: parent.width; horizontalAlignment: Text.AlignHCenter; text: (view.cpu.cores || "--") + " CORES \u00b7 " + (view.cpu.threads || "--") + " CPUS"; sz: 9; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1 * view.u }
        CoreCluster {
          v: view; width: parent.width
          anchors { top: cpuCount.bottom; topMargin: Math.round(4 * view.u); bottom: cpuSparkCol.visible ? cpuSparkCol.top : parent.bottom; bottomMargin: cpuSparkCol.visible ? Math.round(4 * view.u) : 0 }
          values: view.cpu.coreBusy || []
        }
        Column {
          id: cpuSparkCol
          visible: cpuRight.showSpark
          anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
          spacing: Math.round(2 * view.u)
          T { width: parent.width; text: "CPU % " + ((view.hist.cpuPct || []).length * 2) + "S"; sz: 8.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1 * view.u }
          Spark { v: view; width: parent.width; height: cpuRight.sparkH; values: view.hist.cpuPct || []; lo: 0; hi: 100 }
        }
      }
    }

    // MEMORY
    HudPanel {
      v: view; title: "MEMORY"; tag: Hud.num(view.mem.totalGB) + " GB"
      slot: "mem"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      Gauge {
        id: memG
        v: view; width: Math.min(parent.width * 0.5, parent.height); height: parent.height
        known: view.mem.totalGB > 0
        value: view.mem.usedGB || 0; minV: 0; maxV: view.mem.totalGB || 1; warn: 0.9; decimals: 1; unit: "GB USED"; label: "MEMORY"
        sub: Hud.num(view.mem.usedPct) + "% of " + Hud.num(view.mem.totalGB) + " GB"
      }
      Item {
        id: memRight
        x: memG.width + Math.round(10 * view.u); width: Math.max(0, parent.width - x); height: parent.height
        readonly property real sparkAvail: height - memKvs.height - Math.round(16 * view.u)
        Column {
          id: memKvs
          width: parent.width; spacing: Math.round(3 * view.u)
          KV { v: view; width: parent.width; k: "avail"; val: Hud.num(view.mem.availGB, 1) + " GB" }
          KV { v: view; width: parent.width; k: "swap"; val: Hud.num(view.mem.swapUsedGB, 1) + " / " + Hud.num(view.mem.swapTotalGB, 1) + " GB" }
          KV { v: view; width: parent.width; visible: !!(view.mem.dimmC && view.mem.dimmC.length > 0); k: "dimm temp"; val: (view.mem.dimmC || []).join(" / ") + " C" }
        }
        Column {
          visible: memRight.sparkAvail >= Math.round(10 * view.u)
          anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
          spacing: Math.round(2 * view.u)
          T { width: parent.width; text: "USED GB " + (view.hist.memGB.length * 2) + "S"; sz: 9; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1 * view.u }
          Spark { v: view; width: parent.width; height: Math.max(6, Math.min(Math.round(50 * view.u), memRight.sparkAvail)); values: view.hist.memGB }
        }
      }
    }

    // GRAPHICS
    HudPanel {
      id: gfx
      v: view; title: "GRAPHICS"; tag: view.gpus.length + (view.gpus.length === 1 ? " GPU" : " GPUS")
      slot: "gfx"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      readonly property real rowH: Math.round((bodyItem.height >= 146 * view.u && view.gpus.length <= 2 ? 72 : 52) * view.u)
      readonly property real moreH: Math.round(16 * view.u)
      readonly property int rawFit: Math.max(0, Math.floor(bodyItem.height / rowH))
      readonly property int fit: view.gpus.length > rawFit ? Math.max(0, Math.floor((bodyItem.height - moreH) / rowH)) : rawFit
      Column {
        width: parent.width
        Repeater {
          model: view.gpus.slice(0, gfx.fit)
          Item {
            width: parent.width; height: gfx.rowH
            Rectangle { x: 0; y: Math.round(6 * view.u); width: Math.round(26 * view.u); height: width; color: "transparent"; border.width: 1; border.color: view.accent
              Rectangle { anchors.centerIn: parent; width: parent.width * 0.5; height: width; color: Hud.rgba(view.accent, 0.35) } }
            Row {
              x: 38 * view.u; y: 43 * view.u
              width: Math.max(0, parent.width - x); spacing: 2 * view.u
              visible: gfx.rowH > 60 * view.u && modelData.loadPct != null
              property real load: modelData.loadPct || 0
              Repeater {
                model: 24
                Rectangle {
                  width: Math.max(1, (parent.width - 23 * parent.spacing) / 24); height: 7 * view.u
                  color: index < Math.round(parent.load * 0.24) ? (index > 20 ? view.danger : view.accent) : Hud.rgba(view.line, 0.2)
                }
              }
            }
            T { id: gfxRole; anchors.right: parent.right; y: Math.round(5 * view.u); width: Math.min(implicitWidth, parent.width * 0.35); horizontalAlignment: Text.AlignRight; text: modelData.primary ? "PRIMARY" : "SECONDARY"; sz: 9; u: view.u; mono: view.mono; c: modelData.primary ? view.ok : view.accent }
            T { anchors { left: parent.left; leftMargin: Math.round(38 * view.u); right: gfxRole.left; rightMargin: Math.round(6 * view.u) } y: Math.round(4 * view.u); text: modelData.name; sz: 12; u: view.u; mono: view.mono; c: view.ink }
            T { x: Math.round(38 * view.u); y: Math.round(24 * view.u); width: Math.max(0, parent.width - x)
                text: modelData.note !== "" ? modelData.note : [
                  modelData.tempC !== null ? Hud.num(modelData.tempC) + "C" : "",
                  modelData.loadPct !== null ? Hud.num(modelData.loadPct) + "%" : "",
                  modelData.powerW !== null ? Hud.num(modelData.powerW) + " W" : "",
                  modelData.clockMHz !== null ? Hud.num(modelData.clockMHz) + " MHz" : "",
                  modelData.vramTotalMB ? (modelData.vramUsedMB !== null && modelData.vramUsedMB !== undefined ? Hud.num(modelData.vramUsedMB / 1024, 1) : "--") + "/" + Hud.num(modelData.vramTotalMB / 1024, 1) + " GB" : ""
                ].filter(function(x) { return x !== "" }).join("  ·  ")
                sz: 10; u: view.u; mono: view.mono; c: view.dim }
          }
        }
        T { visible: view.gpus.length > gfx.fit; width: parent.width; text: "+" + (view.gpus.length - gfx.fit) + " more"; sz: 9.5; u: view.u; mono: view.mono; c: view.dim }
        T { visible: view.gpus.length === 0; text: "no display adapters"; sz: 10; u: view.u; mono: view.mono; c: view.dim }
      }
    }

    // STORAGE
    HudPanel {
      id: stg
      v: view; title: "STORAGE"
      tag: view.stor.mounts.length ? Hud.num(view.stor.mounts[0].usedGB) + " / " + Hud.num(view.stor.mounts[0].totalGB) + " GB" : ""
      tagAlert: view.stor.mounts.length > 0 && view.stor.mounts[0].pct >= 90
      slot: "stg"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      Gauge {
        id: stgG
        v: view; width: Math.min(parent.width * 0.5, parent.height); height: parent.height
        known: view.stor.mounts.length > 0
        value: view.stor.mounts.length ? view.stor.mounts[0].pct : 0; minV: 0; maxV: 100; warn: 0.9; unit: "% " + (view.stor.mounts.length ? view.stor.mounts[0].mount : "ROOT"); label: "STORAGE"
        sub: view.stor.mounts.length ? Hud.num(view.stor.mounts[0].usedGB) + " GB used" : ""
      }
      Item {
        id: stgRight
        x: stgG.width + Math.round(10 * view.u); width: Math.max(0, parent.width - x); height: parent.height
        readonly property real sparkAvail: height - stgKvs.height - Math.round(16 * view.u)
        Column {
          id: stgKvs
          width: parent.width; spacing: Math.round(3 * view.u)
          Repeater { model: view.stor.nvme.slice(0, 2); KV { v: view; width: parent.width; k: modelData.name; val: Hud.num(modelData.tempC) + " C" } }
          Repeater { model: view.stor.mounts.slice(0, 3); KV { v: view; width: parent.width; k: modelData.mount; val: modelData.pct + "% used"; vc: modelData.pct >= 90 ? view.danger : view.ink } }
        }
        Column {
          visible: stgRight.sparkAvail >= Math.round(10 * view.u)
          anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
          spacing: Math.round(2 * view.u)
          T { width: parent.width; text: (view.stor.mounts.length && view.stor.mounts[0].mount !== "/" ? view.stor.mounts[0].mount.toUpperCase() : "ROOT") + " % " + (view.hist.rootPct.length * 2) + "S"; sz: 9; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1 * view.u }
          Spark { v: view; width: parent.width; height: Math.max(6, Math.min(Math.round(30 * view.u), stgRight.sparkAvail)); values: view.hist.rootPct; lo: 0; hi: 100 }
        }
      }
    }

    // ---- row 2: PipeWire | network + PCIe -----------------------------------------
    HudPanel {
      id: pw
      v: view; title: "PIPEWIRE ROUTING"
      tag: (view.audio.apps || 0) + " PLAYING · " + (view.audio.recorders || 0) + " RECORDING"
      slot: "pw"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      readonly property real rowH: Math.round(18 * view.u)
      readonly property real footH: bodyItem.height > Math.round(120 * view.u) ? Math.round(52 * view.u) : 0
      readonly property int fit: Math.max(0, Math.floor((bodyItem.height - Math.round(24 * view.u) - Math.round(20 * view.u) - footH) / rowH))
      readonly property var cols: [0.08, 0.31, 0.1, 0.14, 0.07, 0.11, 0.19]
      function cells(x) { return [x.id, x.node, x.bus, x.fmt, x.ch, x.rate, (x.state === "RUNNING" ? "LIVE" : x.state) + (x.isDefault ? " ◆" : "")] }
      function colors(x) { return [view.dim, view.ink, view.dim, view.dim, view.dim, view.dim, x.state === "RUNNING" ? view.ok : (x.state === "IDLE" ? view.accent : view.dim)] }
      Row {
        width: parent.width; spacing: Math.round(14 * view.u)
        Column {
          width: (parent.width - parent.spacing) / 2
          T { width: parent.width; text: "SINKS  " + view.audio.sinks.length; sz: 10; u: view.u; mono: view.mono; c: view.ink; font.letterSpacing: 1.5 * view.u }
          TableRow { v: view; width: parent.width; head: true; fr: pw.cols; cells: ["ID", "NODE", "BUS", "FMT", "CH", "Hz", "STATE"] }
          Repeater { model: view.audio.sinks.slice(0, pw.fit); TableRow { v: view; width: parent.width; fr: pw.cols; cells: pw.cells(modelData); colors: pw.colors(modelData) } }
        }
        Column {
          width: (parent.width - parent.spacing) / 2
          T { width: parent.width; text: "SOURCES  " + view.audio.sources.length + " + " + (view.audio.monitors || 0) + " MONITOR TAPS"; sz: 10; u: view.u; mono: view.mono; c: view.ink; font.letterSpacing: 1.5 * view.u }
          TableRow { v: view; width: parent.width; head: true; fr: pw.cols; cells: ["ID", "NODE", "BUS", "FMT", "CH", "Hz", "STATE"] }
          Repeater { model: view.audio.sources.slice(0, pw.fit); TableRow { v: view; width: parent.width; fr: pw.cols; cells: pw.cells(modelData); colors: pw.colors(modelData) } }
        }
      }
      Column {
        visible: pw.footH > 0
        anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
        T { width: parent.width; sz: 10; u: view.u; mono: view.mono; c: view.dim
            text: "FLOW  apps " + (view.audio.apps || 0) + "  ▸ pipewire ▸  " + (function() { var d = view.audio.sinks.filter(function(x) { return x.isDefault })[0]; return d ? d.node + " " + d.fmt + " " + d.rate : "no default sink" })() }
        T { width: parent.width; sz: 10; u: view.u; mono: view.mono; c: view.dim
            text: (function() { var d = view.audio.sources.filter(function(x) { return x.isDefault })[0]; return d ? d.node : "no default source" })() + "  ▸  apps " + (view.audio.recorders || 0) }
        T { width: parent.width; sz: 10; u: view.u; mono: view.mono; c: view.dim
            text: view.audio.sinks.concat(view.audio.sources).filter(function(x) { return x.state === "SUSPENDED" }).length + " endpoints suspended, " + view.audio.sinks.concat(view.audio.sources).filter(function(x) { return x.state === "RUNNING" }).length + " running" }
      }
    }

    HudPanel {
      id: np
      v: view; title: "NETWORK // PCIE LINKS"
      slot: "np"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      readonly property real rowH: Math.round(18 * view.u)
      readonly property bool showNetSpark: bodyItem.height > Math.round(135 * view.u)
      readonly property real footH: bodyItem.height > Math.round(100 * view.u) ? Math.round((showNetSpark ? 60 : 40) * view.u) : 0
      readonly property int fit: Math.max(0, Math.floor((bodyItem.height - Math.round(22 * view.u) - footH) / rowH))
      readonly property var netCols: [0.18, 0.13, 0.27, 0.21, 0.21]
      Row {
        width: parent.width; height: parent.height; spacing: Math.round(14 * view.u)
        Item {
          width: (parent.width - parent.spacing) * 0.5; height: parent.height
          Column {
            width: parent.width
            TableRow { v: view; width: parent.width; head: true; fr: np.netCols; cells: ["LINK", "STATE", "ADDRESS", "RX", "TX"] }
            Repeater {
              model: view.net.ifaces.slice(0, np.fit)
              TableRow { v: view; width: parent.width; fr: np.netCols
                cells: [modelData.name, modelData.state, modelData.addr, Hud.fmtRate(modelData.rxRate).replace(" ", ""), Hud.fmtRate(modelData.txRate).replace(" ", "")]
                colors: [view.ink, modelData.state === "UP" ? view.ok : view.dim, view.ink, view.dim, view.dim] }
            }
          }
          Column {
            visible: np.footH > 0
            anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
            spacing: Math.round(2 * view.u)
            Spark {
              visible: np.showNetSpark; v: view; width: parent.width
              height: Math.max(12 * view.u, Math.min(56 * view.u, np.bodyItem.height - (Math.min(view.net.ifaces.length, np.fit) + 1) * np.rowH - 42 * view.u))
              values: view.hist.netBps || []; lo: 0
            }
            T { width: parent.width; sz: 10; u: view.u; mono: view.mono; c: view.dim; text: "since boot  rx " + Hud.fmtBytes(view.net.rxBytes) + "  tx " + Hud.fmtBytes(view.net.txBytes) }
            T { width: parent.width; sz: 10; u: view.u; mono: view.mono; c: view.dim; text: "rate " + Hud.fmtRate(view.net.rxRate) + " rx  ·  " + Hud.fmtRate(view.net.txRate) + " tx" }
          }
        }
        Item {
          width: (parent.width - parent.spacing) * 0.5; height: parent.height
          Column {
            width: parent.width
            TableRow { v: view; width: parent.width; head: true; fr: [0.52, 0.2, 0.28]; cells: ["DEVICE", "LINK", "LANES"] }
            Repeater {
              model: view.pcie.slice(0, np.fit)
              Item {
                id: pcieRow
                width: parent.width; height: np.rowH
                readonly property bool isAsleep: !!modelData.note
                T { anchors.verticalCenter: parent.verticalCenter; width: parent.width * 0.5; text: modelData.name; sz: 10.5; u: view.u; mono: view.mono; c: pcieRow.isAsleep ? view.dim : view.ink }
                T { visible: !pcieRow.isAsleep; anchors.verticalCenter: parent.verticalCenter; x: parent.width * 0.52; width: parent.width * 0.2; text: String(modelData.speed).replace(" GT/s", "GT"); sz: 10; u: view.u; mono: view.mono; c: view.dim }
                T { visible: pcieRow.isAsleep; anchors.verticalCenter: parent.verticalCenter; x: parent.width * 0.52; width: parent.width * 0.48; text: String(modelData.note || "").toUpperCase(); sz: 9.5; u: view.u; mono: view.mono; c: view.dim }
                Row {
                  visible: !pcieRow.isAsleep
                  x: parent.width * 0.74; width: parent.width * 0.26; clip: true; anchors.verticalCenter: parent.verticalCenter; spacing: 1
                  readonly property int lanes: Math.min(16, Math.max(0, Number(modelData.maxWidth) || 0))
                  readonly property real pipW: Math.max(1, Math.min(Math.round(3 * view.u), Math.floor((width - Math.max(0, lanes - 1)) / Math.max(1, lanes))))
                  Repeater {
                    model: parent.lanes
                    Rectangle { width: parent.pipW; height: Math.round(9 * view.u); color: index < modelData.width ? view.accent : Hud.rgba(view.line, 0.3) }
                  }
                }
              }
            }
          }
        }
      }
    }

    // ---- row 3: system ledger (Law 17: all controls fit cleanly at every resolution & fontScale) ----
    HudPanel {
      id: ledger
      v: view; title: "SYSTEM LEDGER"
      tag: view.led.updates > 0 ? view.led.updates + " UPDATES" : ""
      tagAlert: view.led.updates > 0
      slot: "ledger"; animate: view.dragId !== slot; z: view.dragId === slot ? 50 : 1; opacity: view.dragId === slot ? 0.88 : 1
      x: view.rect(slot).x; y: view.rect(slot).y; width: view.rect(slot).w; height: view.rect(slot).h
      readonly property real bw: bodyItem.width
      readonly property real bh: bodyItem.height
      readonly property bool compactH: bh < Math.round(70 * view.u)
      readonly property real colGap: compactH ? Math.max(1, Math.round(2 * view.u)) : Math.round(4 * view.u)
      readonly property real btnH: Math.max(16, Math.min(Math.round(24 * view.u), compactH ? Math.floor(bh - Math.round(22 * view.u)) : Math.round(24 * view.u)))
      readonly property real stackBtnH: Math.max(16, Math.min(Math.round(24 * view.u), Math.floor((bh - Math.round(18 * view.u)) / 2)))
      readonly property bool narrowPower: (bw * 0.245) < Math.round(350 * view.u)
      readonly property var profiles: ["power-saver", "balanced", "performance"]

      // THEME
      Column {
        x: 0; width: ledger.bw * 0.130; spacing: ledger.colGap
        T { width: parent.width; text: "THEME"; sz: 9.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1.5 * view.u }
        T { visible: !ledger.compactH; width: parent.width; text: String(view.led.theme || "--").toUpperCase(); sz: 14; u: view.u; mono: view.mono; c: view.ink; font.letterSpacing: 1.5 * view.u }
        HudButton { v: view; width: Math.min(implicitWidth, parent.width); height: ledger.btnH; label: ledger.compactH ? String(view.led.theme || "THEME").toUpperCase() : "THEME PICKER"; onClicked: view.themeSwitchRequested() }
      }
      // TRANSPARENCY (real-time slider over wallpaper)
      Column {
        x: ledger.bw * 0.145; width: ledger.bw * 0.155; spacing: ledger.colGap
        Item {
          width: parent.width; height: Math.round(13 * view.u)
          T { id: trPct; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; text: Math.round(view.transparency * 100) + "%"; sz: 10; u: view.u; mono: view.mono; c: view.accent; font.bold: true; elide: Text.ElideNone }
          T { anchors { left: parent.left; right: trPct.left; rightMargin: Math.round(4 * view.u); verticalCenter: parent.verticalCenter } text: "TRANSPARENCY"; sz: 9.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1.2 * view.u }
        }
        HudSlider {
          width: parent.width
          height: Math.max(14, Math.min(Math.round(24 * view.u), ledger.btnH))
          v: view
          value: view.transparency
          interactive: view.interactive
          onMoved: function(val) { if (view.desk) view.desk.setTransparency(val, false) }
          onCommitted: function(val) { if (view.desk) view.desk.setTransparency(val, true) }
        }
        Item {
          visible: ledger.bh >= Math.round(52 * view.u)
          width: parent.width; height: Math.round(11 * view.u)
          T { anchors.left: parent.left; anchors.verticalCenter: parent.verticalCenter; text: "OPAQUE"; sz: 8.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1 * view.u; elide: Text.ElideNone }
          T { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; text: "CLEAR"; sz: 8.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1 * view.u; elide: Text.ElideNone }
        }
      }
      // POWER PROFILE
      Column {
        x: ledger.bw * 0.315; width: ledger.bw * 0.245; spacing: ledger.colGap
        T { width: parent.width; text: "POWER PROFILE" + (ledger.compactH && view.led.powerProfile ? " · " + String(view.led.powerProfile).toUpperCase() : ""); sz: 9.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1.2 * view.u }
        Row {
          width: parent.width; spacing: Math.max(2, Math.round(4 * view.u))
          Repeater {
            model: ledger.profiles
            HudButton {
              v: view; sz: 9.5
              width: Math.max(0, (parent.width - 2 * parent.spacing) / 3)
              height: ledger.btnH
              label: ledger.narrowPower ? (modelData === "power-saver" ? "SAVER" : (modelData === "balanced" ? "BAL" : "PERF")) : String(modelData).toUpperCase()
              active: view.led.powerProfile === modelData
              onClicked: view.sh(["sh", "-c", "busctl set-property net.hadess.PowerProfiles /net/hadess/PowerProfiles net.hadess.PowerProfiles ActiveProfile s \"$1\" && { d=\"${OMARCHY_POWERPROFILES_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/omarchy/powerprofiles}\"; if [ -d \"$d\" ] || command -v omarchy-powerprofiles-set >/dev/null 2>&1; then mkdir -p \"$d\" && { [ \"$(busctl get-property org.freedesktop.UPower /org/freedesktop/UPower org.freedesktop.UPower OnBattery 2>/dev/null)\" = 'b true' ] && k=battery || k=ac; t=\"$d/.$k.$$.tmp\"; printf '%s\\n' \"$1\" >\"$t\" && mv -f \"$t\" \"$d/$k\"; }; fi; }", "_", modelData])
            }
          }
        }
        T {
          visible: !ledger.compactH
          width: parent.width
          readonly property var bat: view.led.battery || null
          readonly property bool batLow: !!(bat && bat.pct <= 15 && bat.status === "Discharging")
          text: "now " + (view.led.powerProfile || "--") + (bat ? ("  ·  BAT " + bat.pct + "%" + (bat.watts !== null && bat.watts !== undefined ? " " + Hud.num(bat.watts, 1) + "W" : "") + (bat.status === "Charging" ? " CHG" : (bat.status === "Full" ? " AC" : ""))) : "")
          sz: 9; u: view.u; mono: view.mono; c: batLow ? view.danger : view.dim
        }
      }
      // UPDATES
      Column {
        x: ledger.bw * 0.575; width: ledger.bw * 0.110; spacing: ledger.colGap
        T { width: parent.width; text: "UPDATES"; sz: 9.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1.5 * view.u }
        T { visible: !ledger.compactH; width: parent.width; text: view.led.updates === null || view.led.updates === undefined ? (view.led.updatesDone ? "--" : "checking...") : (view.led.updates + " pending"); sz: 13; u: view.u; mono: view.mono; c: view.led.updates > 0 ? view.accent : view.ink }
        HudButton {
          v: view; width: Math.min(implicitWidth, parent.width); height: ledger.btnH
          label: ledger.compactH ? ("UPD " + (view.led.updates === null || view.led.updates === undefined ? (view.led.updatesDone ? "--" : "...") : view.led.updates)) : "UPDATE"
          onClicked: view.sh(["sh", "-c", "command -v omarchy-launch-floating-terminal-with-presentation >/dev/null && exec omarchy-launch-floating-terminal-with-presentation omarchy-update; exec xdg-terminal-exec omarchy-update"])
        }
      }
      // TOGGLES (side-by-side when compact so DO NOT DISTURB is never clipped)
      Column {
        x: ledger.bw * 0.700; width: ledger.bw * 0.130; spacing: ledger.colGap
        T { width: parent.width; text: "TOGGLES"; sz: 9.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1.5 * view.u }
        Grid {
          width: parent.width
          columns: ledger.compactH ? 2 : 1
          columnSpacing: Math.max(2, Math.round(4 * view.u))
          rowSpacing: ledger.colGap
          HudButton {
            v: view; sz: 9.5
            width: ledger.compactH ? Math.max(0, (parent.width - parent.columnSpacing) / 2) : Math.min(implicitWidth, parent.width)
            height: ledger.compactH ? ledger.btnH : ledger.stackBtnH
            label: ledger.compactH ? ("NL " + (view.led.nightlight === true ? "ON" : (view.led.nightlight === false ? "OFF" : "--"))) : ("NIGHT LIGHT " + (view.led.nightlight === true ? "ON" : (view.led.nightlight === false ? "OFF" : "--")))
            active: view.led.nightlight === true
            onClicked: view.sh(["omarchy-toggle-nightlight"])
          }
          HudButton {
            v: view; sz: 9.5
            width: ledger.compactH ? Math.max(0, (parent.width - parent.columnSpacing) / 2) : Math.min(implicitWidth, parent.width)
            height: ledger.compactH ? ledger.btnH : ledger.stackBtnH
            label: ledger.compactH ? "DND" : "DO NOT DISTURB"
            onClicked: view.sh(["omarchy-toggle-notification-silencing"])
          }
        }
      }
      // WORKSPACES
      Column {
        x: ledger.bw * 0.845; width: ledger.bw * 0.155; spacing: ledger.colGap
        T { width: parent.width; text: "WORKSPACE JUMP"; sz: 9.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1.2 * view.u }
        Row {
          width: parent.width; spacing: Math.max(2, Math.round(4 * view.u))
          readonly property real wsBtnW: Math.max(12, Math.min(Math.round(28 * view.u), Math.floor((width - 5 * spacing) / 6)))
          Repeater { model: 6; HudButton { v: view; width: parent.wsBtnW; height: ledger.btnH; label: String(index + 1); active: view.focusedWs === index + 1; sz: 10; onClicked: if (view.interactive) Hyprland.dispatch("hl.dsp.focus({ workspace = \"" + (index + 1) + "\" })") } }
        }
        T { visible: !ledger.compactH; width: parent.width; text: (view.focusedWsName !== "" ? "WS " + view.focusedWsName.toUpperCase() + "  ·  " : "") + "SUPER+1..6"; sz: 9; u: view.u; mono: view.mono; c: view.dim }
      }
    }

    // ---- edit layer: hold CTRL, drag a panel to move it, drag an edge or corner to resize ----
    Canvas {
      id: gridDots
      x: 0; y: stage.gridTop
      width: stage.width; height: stage.height - stage.gridTop
      z: 10
      visible: opacity > 0.01
      opacity: view.interactive && view.editing ? 1 : 0
      Behavior on opacity { NumberAnimation { duration: 160 } }
      onVisibleChanged: if (visible) requestPaint()
      onWidthChanged: requestPaint()
      onHeightChanged: requestPaint()
      Connections { target: view; function onAccentChanged() { gridDots.requestPaint() } }
      onPaint: {
        if (width <= 0 || height <= 0) return
        var ctx = getContext("2d")
        if (!ctx) return
        ctx.clearRect(0, 0, width, height)
        ctx.fillStyle = Hud.css(view.accent, 0.38)
        var cw = stage.cellW, ch = stage.cellH, d = Math.max(2, Math.round(2 * view.u))
        for (var c = 0; c <= Layout.COLS; c++)
          for (var r = 0; r <= Layout.ROWS; r++)
            ctx.fillRect(c * cw - d / 2, r * ch - d / 2, d, d)
      }
    }
    Rectangle {
      id: ghost
      visible: view.dragging && !!view.preview
      z: 40
      readonly property var g: view.dragging && view.preview ? stage.px(view.preview[view.dragId]) : ({ x: 0, y: 0, w: 0, h: 0 })
      x: g.x; y: g.y; width: g.w; height: g.h
      color: Hud.rgba(view.dragBad ? view.danger : view.accent, 0.14)
      border.width: 2
      border.color: view.dragBad ? view.danger : view.accent
      Behavior on x { NumberAnimation { duration: 90 } }
      Behavior on y { NumberAnimation { duration: 90 } }
      Behavior on width { NumberAnimation { duration: 90 } }
      Behavior on height { NumberAnimation { duration: 90 } }
    }
    HoverHandler {
      id: hoverH
      enabled: view.interactive
      acceptedModifiers: Qt.ControlModifier
      // HoverHandler does not filter by modifier, so read CTRL off the pointer event itself.
      cursorShape: (view.ctrlKey || view.ctrlHover || view.dragging) ? view.cursorFor(view.dragging ? ({ zone: view.dragZone }) : view.hit(point.position.x, point.position.y)) : Qt.ArrowCursor
      onPointChanged: view.ctrlHover = hovered && (point.modifiers & Qt.ControlModifier) !== 0
      onHoveredChanged: if (!hovered) view.ctrlHover = false
    }
    DragHandler {
      enabled: view.interactive
      target: null
      acceptedButtons: Qt.LeftButton
      acceptedModifiers: Qt.ControlModifier
      onActiveChanged: if (active) view.beginDrag(centroid.pressPosition); else view.endDrag()
      onCentroidChanged: if (active) view.updateDrag(centroid.position)
    }
    // CTRL + double-click on the title strip puts this monitor back to the default layout.
    TapHandler {
      enabled: view.interactive
      acceptedModifiers: Qt.ControlModifier
      onDoubleTapped: function(point) { if (point.position.y < stage.hH && view.desk) view.desk.resetLayout(view.screenName) }
    }

    // host menu for the AI SESSIONS panel: this machine, then every tailnet host that is up
    // List scrolls in place inside a bounded box (Law 17) when there are many tailnet peers.
    Rectangle {
      id: hostMenu
      visible: view.hostMenuOpen
      z: 100
      readonly property int cols: Math.max(1, Math.min(3, Math.ceil(view.fleetOthers.length / 8)))      // eight to a column, three columns at most
      readonly property real cellW: Math.round(190 * view.u)
      readonly property real maxListH: Math.max(Math.round(80 * view.u), stage.height - Math.round(90 * view.u))
      x: Math.min(view.hostMenuX, Math.max(0, stage.width - width)); y: Math.min(view.hostMenuY, Math.max(0, stage.height - height))
      width: Math.min(stage.width, cols * cellW + (cols - 1) * Math.round(4 * view.u) + Math.round(14 * view.u))
      height: menuCol.height + Math.round(14 * view.u)
      color: Hud.rgba(view.bg, 0.95); border.width: 1; border.color: Hud.rgba(view.accent, 0.85)
      radius: view.skin.btn === "pill" || view.skin.btn === "round" ? Math.round(6 * view.u) : 0
      MouseArea { anchors.fill: parent }
      Column {
        id: menuCol
        x: Math.round(7 * view.u); y: Math.round(7 * view.u); width: parent.width - Math.round(14 * view.u)
        spacing: Math.round(4 * view.u)
        T { width: parent.width; text: "SHOW AGENT SESSIONS OF"; sz: 8.5; u: view.u; mono: view.mono; c: view.dim; font.letterSpacing: 1.4 * view.u }
        HudButton { v: view; sz: 9.5; width: parent.width; label: "THIS MACHINE"; active: view.aiHost === ""; onClicked: view.pickAiHost("") }
        Flickable {
          width: parent.width
          height: Math.min(hostGrid.implicitHeight, hostMenu.maxListH)
          contentWidth: width
          contentHeight: hostGrid.implicitHeight
          clip: true
          interactive: contentHeight > height
          Grid {
            id: hostGrid
            width: parent.width
            columns: hostMenu.cols; columnSpacing: Math.round(4 * view.u); rowSpacing: Math.round(4 * view.u)
            Repeater {
              model: view.fleetOthers.length
              delegate: HudButton {
                required property int index
                readonly property var host: view.fleetOthers[index] || ({ name: "", dns: "", online: false })
                v: view; sz: 9.5; width: hostMenu.cellW
                label: String(host.name).toUpperCase() + (host.online ? "" : "   OFFLINE")
                active: view.aiHost !== "" && view.aiHost === (host.dns || host.name)
                enabled: host.online && (host.dns || host.name) !== ""
                onClicked: view.pickAiHost(host.dns || host.name)
              }
            }
          }
        }
      }
    }
  }
}
