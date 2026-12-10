import QtQuick
import "Hud.js" as Hud

// Flat HUD button. `active` fills it with the accent; hover brightens the border.
// CTRL-clicks pass through so layout drag-and-snap works everywhere on a panel.
Rectangle {
  id: b
  property string label: ""
  property bool active: false
  property var v: null
  property real sz: 10.5
  signal clicked()
  readonly property bool hovered: ma.containsMouse
  readonly property real u: v ? v.u : 1
  TextMetrics { id: labM; font: lab.font; text: b.label }
  implicitWidth: Math.ceil(labM.advanceWidth) + Math.round(22 * u)
  implicitHeight: Math.round(24 * u)
  opacity: enabled ? 1.0 : 0.45
  color: !v ? "transparent" : (active ? Hud.rgba(v.accent, 0.22) : (ma.containsMouse ? Hud.rgba(v.line, 0.18) : "transparent"))
  radius: !v || !v.skin ? 0 : (v.skin.btn === "pill" ? height / 2 : (v.skin.btn === "round" ? Math.round(4 * u) : (v.skin.btn === "cut" ? Math.round(2 * u) : 0)))
  border.width: 1
  border.color: !v ? "#666" : (active ? v.accent : (ma.containsMouse ? v.glow : Hud.rgba(v.line, 0.7)))
  T {
    id: lab
    anchors.centerIn: parent
    width: Math.max(0, b.width - Math.round(10 * b.u))
    horizontalAlignment: Text.AlignHCenter
    text: b.label; sz: b.sz; u: b.u
    mono: b.v ? b.v.mono : "monospace"
    c: b.v ? (b.active ? b.v.accent : b.v.ink) : "#fff"
    font.letterSpacing: 1.4 * b.u
    elide: Text.ElideRight
  }
  MouseArea {
    id: ma
    anchors.fill: parent
    enabled: b.enabled && (!b.v || b.v.interactive)
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onPressed: function(m) { if (m.modifiers & Qt.ControlModifier) m.accepted = false }
    onClicked: function(m) { if (!(m.modifiers & Qt.ControlModifier)) b.clicked() }
  }
}
