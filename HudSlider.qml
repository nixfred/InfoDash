import QtQuick
import "Hud.js" as Hud

// Real-time HUD slider. Matches HudButton's skin geometry and theme colours.
// Dragging or clicking updates `value` continuously (`moved(v)`), and releasing
// or wheel-scrolling fires `committed(v)` so callers can persist without disk thrash.
// CTRL-clicks pass through so layout drag-and-snap keeps working on every panel.
Item {
  id: sl
  property var v: null
  property real value: 0.65            // 0..1
  property bool interactive: true
  signal moved(real value)
  signal committed(real value)

  readonly property real u: v ? v.u : 1
  readonly property real clamped: Hud.clamp(Number(value), 0, 1)
  readonly property bool hot: ma.containsMouse || dragging
  property bool dragging: false
  readonly property real thumbW: Math.round(12 * u)
  readonly property real thumbH: Math.round(18 * u)
  readonly property real trackH: Math.max(4, Math.round(6 * u))
  readonly property real skinRadius: !v || !v.skin ? 0 : (v.skin.btn === "pill" ? trackH / 2 : (v.skin.btn === "round" ? Math.round(3 * u) : 0))
  readonly property real thumbRadius: !v || !v.skin ? 0 : (v.skin.btn === "pill" ? thumbW / 2 : (v.skin.btn === "round" ? Math.round(3 * u) : (v.skin.btn === "cut" ? Math.round(2 * u) : 0)))

  implicitWidth: Math.round(180 * u)
  implicitHeight: Math.round(24 * u)

  function valueAt(px) {
    var pad = sl.thumbW / 2
    var span = Math.max(1, sl.width - sl.thumbW)
    return Math.round(Hud.clamp((px - pad) / span, 0, 1) * 100) / 100
  }

  // Track background
  Rectangle {
    id: track
    x: sl.thumbW / 2
    anchors.verticalCenter: parent.verticalCenter
    width: Math.max(1, parent.width - sl.thumbW)
    height: sl.trackH
    radius: sl.skinRadius
    color: sl.v ? Hud.rgba(sl.v.line, 0.20) : "#333"
    border.width: 1
    border.color: sl.v ? Hud.rgba(sl.hot ? sl.v.glow : sl.v.line, sl.hot ? 0.9 : 0.55) : "#666"

    // Filled portion
    Rectangle {
      x: 0; y: 0
      width: Math.max(0, Math.round(parent.width * sl.clamped))
      height: parent.height
      radius: parent.radius
      color: sl.v ? Hud.rgba(sl.v.accent, sl.hot ? 0.85 : 0.68) : "#4cf"
    }

    // Subtle quarter ticks (25%, 50%, 75%)
    Repeater {
      model: 3
      Rectangle {
        required property int index
        x: Math.round(track.width * (index + 1) / 4)
        y: -Math.round(3 * sl.u)
        width: 1
        height: track.height + Math.round(6 * sl.u)
        color: sl.v ? Hud.rgba(sl.v.line, 0.35) : "#555"
      }
    }
  }

  // Draggable handle
  Rectangle {
    id: thumb
    x: Math.round(sl.clamped * Math.max(0, sl.width - width))
    anchors.verticalCenter: parent.verticalCenter
    width: sl.thumbW
    height: sl.thumbH
    radius: sl.thumbRadius
    color: sl.v ? (sl.hot ? sl.v.accent : sl.v.ink) : "#fff"
    border.width: 1
    border.color: sl.v ? (sl.dragging ? sl.v.ink : sl.v.bg) : "#000"
  }

  MouseArea {
    id: ma
    anchors.fill: parent
    enabled: sl.interactive
    hoverEnabled: true
    preventStealing: true
    cursorShape: sl.dragging ? Qt.ClosedHandCursor : Qt.PointingHandCursor
    onPressed: function(m) {
      if (m.modifiers & Qt.ControlModifier) { m.accepted = false; return }
      sl.dragging = true
      sl.moved(sl.valueAt(m.x))
    }
    onPositionChanged: function(m) {
      if (!sl.dragging) return
      sl.moved(sl.valueAt(m.x))
    }
    onReleased: function(m) {
      if (!sl.dragging) return
      sl.dragging = false
      sl.committed(sl.valueAt(m.x))
    }
    onCanceled: sl.dragging = false
    onWheel: function(w) {
      var step = w.angleDelta.y > 0 ? 0.05 : (w.angleDelta.y < 0 ? -0.05 : 0)
      if (step === 0) return
      var next = Math.round(Hud.clamp(sl.clamped + step, 0, 1) * 100) / 100
      sl.committed(next)
      w.accepted = true
    }
  }
}
