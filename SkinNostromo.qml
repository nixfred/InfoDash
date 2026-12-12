import QtQuick
import "Hud.js" as Hud

// NOSTROMO: a double-ruled terminal box, bracketed title and tag cut into the top rule,
// faint scanlines and a blinking cursor. No gloss; everything blocky and monospace.
Item {
  id: f
  TextMetrics { id: tmTag; text: panel && panel.tag !== "" ? "[ " + panel.tag + " ]" : ""; font.family: f.v ? f.v.mono : "monospace"; font.pixelSize: Math.max(8, Math.round(9 * f.u)); font.bold: false; font.letterSpacing: 0; font.italic: false }
  TextMetrics { id: tmTitle; text: "[ " + String(panel ? panel.title : "") + " ]"; font.family: f.v ? f.v.mono : "monospace"; font.pixelSize: Math.max(9, Math.round(10.5 * f.u)); font.bold: true; font.letterSpacing: 1.2 * f.u; font.italic: false }
  property var panel: null
  readonly property var v: panel ? panel.v : null
  readonly property real u: panel ? panel.u : 1
  readonly property color ink: v ? v.ink : "#ccc"
  readonly property real tagBoxW: tmTag.text === "" ? 0 : Math.min(width * 0.4, tmTag.advanceWidth + Math.round(8 * u))
  readonly property real maskW: Math.max(0, Math.min(tmTitle.advanceWidth + Math.round(24 * u), width - Math.round(28 * u) - tagBoxW - Math.round(6 * u)))
  readonly property real bodyX: Math.round(14 * u)
  readonly property real bodyY: Math.round(22 * u)
  readonly property real bodyW: width - 2 * bodyX
  readonly property real bodyH: height - bodyY - Math.round(14 * u)
  readonly property real ox: Math.round(2 * u)
  readonly property real oy: Math.round(7 * u)
  readonly property real ix: Math.round(6 * u)
  readonly property real iy: Math.round(11 * u)
  readonly property real titleX: Math.round(14 * u)
  readonly property real tagX: tagBoxW > 0 ? width - Math.round(14 * u) - tagBoxW : width - ox
  readonly property color outerC: Qt.rgba(ink.r, ink.g, ink.b, 0.78)
  readonly property color innerC: Qt.rgba(ink.r, ink.g, ink.b, 0.30)

  // Panel fill stays strictly inside the outer terminal box (never protrudes above oy).
  Rectangle { x: f.ox; y: f.oy; width: Math.max(0, f.width - 2 * f.ox); height: Math.max(0, f.height - f.oy - f.ox); color: f.v ? Hud.rgba(f.v.bg, f.v.panelAlpha) : "#000" }
  // Outer box: left, right, bottom, plus top rule segmented around [ TITLE ] and [ TAG ] (no double-alpha masks or strikethrough).
  Rectangle { x: f.ox; y: f.oy; width: 2; height: Math.max(0, f.height - f.oy - f.ox); color: f.outerC }
  Rectangle { x: Math.max(0, f.width - f.ox - 2); y: f.oy; width: 2; height: Math.max(0, f.height - f.oy - f.ox); color: f.outerC }
  Rectangle { x: f.ox; y: Math.max(0, f.height - f.ox - 2); width: Math.max(0, f.width - 2 * f.ox); height: 2; color: f.outerC }
  Rectangle { x: f.ox; y: f.oy; width: Math.max(0, f.titleX - f.ox); height: 2; color: f.outerC }
  Rectangle { x: f.titleX + f.maskW; y: f.oy; width: Math.max(0, f.tagX - (f.titleX + f.maskW)); height: 2; color: f.outerC }
  Rectangle { visible: f.tagBoxW > 0; x: f.tagX + f.tagBoxW; y: f.oy; width: Math.max(0, f.width - f.ox - (f.tagX + f.tagBoxW)); height: 2; color: f.outerC }
  // Inner box: left, right, bottom, plus top rule segmented around [ TITLE ] and [ TAG ].
  Rectangle { x: f.ix; y: f.iy; width: 1; height: Math.max(0, f.height - f.iy - f.ix); color: f.innerC }
  Rectangle { x: Math.max(0, f.width - f.ix - 1); y: f.iy; width: 1; height: Math.max(0, f.height - f.iy - f.ix); color: f.innerC }
  Rectangle { x: f.ix; y: Math.max(0, f.height - f.ix - 1); width: Math.max(0, f.width - 2 * f.ix); height: 1; color: f.innerC }
  Rectangle { x: f.ix; y: f.iy; width: Math.max(0, f.titleX - f.ix); height: 1; color: f.innerC }
  Rectangle { x: f.titleX + f.maskW; y: f.iy; width: Math.max(0, Math.min(f.tagX, f.width - f.ix) - (f.titleX + f.maskW)); height: 1; color: f.innerC }
  Rectangle { visible: f.tagBoxW > 0; x: f.tagX + f.tagBoxW; y: f.iy; width: Math.max(0, f.width - f.ix - (f.tagX + f.tagBoxW)); height: 1; color: f.innerC }
  Canvas {   // scanlines inside the terminal box, painted once per size
    x: f.ox; y: f.oy; width: Math.max(0, f.width - 2 * f.ox); height: Math.max(0, f.height - f.oy - f.ox)
    onWidthChanged: requestPaint(); onHeightChanged: requestPaint()
    Connections { target: f.v; function onInkChanged() { requestPaint() } }
    onPaint: {
      if (width <= 0 || height <= 0) return
      var c = getContext("2d")
      if (!c) return
      c.reset()
      if (!f.v) return
      c.fillStyle = Hud.css(f.v.ink, 0.06)
      for (var y = 0; y < height; y += 3) c.fillRect(0, y, width, 1)
    }
  }
  // bracketed title sitting in the real rule gap (transparent container -> zero double-alpha)
  Item { x: f.titleX; y: 0; width: f.maskW; height: Math.round(15 * f.u)
    Text { textFormat: Text.PlainText; id: title; x: Math.round(4 * f.u); width: Math.max(0, parent.width - Math.round(8 * f.u)); height: parent.height; verticalAlignment: Text.AlignVCenter
           text: "[ " + String(panel ? panel.title : "") + " ]"; color: f.v ? f.v.ink : "#ccc"; elide: Text.ElideRight
           font.family: f.v ? f.v.mono : "monospace"; font.pixelSize: Math.max(9, Math.round(10.5 * f.u)); font.bold: true; font.letterSpacing: 1.2 * f.u }
    Rectangle { id: cursor; visible: f.maskW >= tmTitle.advanceWidth + Math.round(24 * f.u); x: title.x + tmTitle.advanceWidth + Math.round(3 * f.u); y: Math.round(3 * f.u); width: Math.round(6 * f.u); height: Math.round(9 * f.u); color: f.v ? f.v.accent : "#0ff"
                opacity: cursorBlink.on ? 1.0 : 0.0
                Timer { id: cursorBlink; property bool on: true; interval: 600; repeat: true; running: cursor.visible && f.visible && (!f.v || f.v.liveVisible); onTriggered: on = !on; onRunningChanged: if (!running) on = true } }
  }
  Item { visible: tag.text !== ""; anchors.right: parent.right; anchors.rightMargin: Math.round(14 * f.u); y: 0
         width: f.tagBoxW; height: Math.round(15 * f.u)
    Text { textFormat: Text.PlainText; id: tag; anchors.fill: parent; verticalAlignment: Text.AlignVCenter; horizontalAlignment: Text.AlignHCenter
           text: panel && panel.tag !== "" ? "[ " + panel.tag + " ]" : ""; color: f.v ? (panel && panel.tagAlert ? f.v.danger : f.v.dim) : "#888"; elide: Text.ElideRight
           font.family: f.v ? f.v.mono : "monospace"; font.pixelSize: Math.max(8, Math.round(9 * f.u)) } }
}
