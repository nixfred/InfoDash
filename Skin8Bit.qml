import QtQuick
import "Hud.js" as Hud

// 8-BIT: a chunky two-layer pixel border with notched corners, a hard drop shadow and an
// inverse title block, all on a pixel size derived from the HUD scale.
Item {
  id: f
  TextMetrics { id: tmTitle; text: panel ? panel.title : ""; font.family: f.v ? f.v.mono : "monospace"; font.pixelSize: Math.max(9, Math.round(10.5 * f.u)); font.bold: true; font.letterSpacing: 1 * f.u; font.italic: false }
  property var panel: null
  readonly property var v: panel ? panel.v : null
  readonly property real u: panel ? panel.u : 1
  readonly property real p: Math.max(2, Math.round(3 * u))
  readonly property color ink: v ? v.ink : "#ccc"
  readonly property real titleH: 6 * p
  readonly property real bodyX: 4 * p
  readonly property real bodyY: titleH + 3 * p
  readonly property real bodyW: width - 2 * bodyX
  readonly property real bodyH: height - bodyY - 4 * p
  readonly property real titleW: Math.min(Math.max(0, width * 0.58), tmTitle.advanceWidth + 4 * p)

  // hard exterior drop shadow (two non-overlapping outside strips so interior alpha never double-blends)
  Rectangle { x: f.width; y: f.p + 1; width: Math.max(0, f.p - 1); height: Math.max(0, f.height - 1); color: Qt.rgba(0, 0, 0, 0.35 * (f.v ? f.v.panelAlpha : 0.32)) }
  Rectangle { x: f.p; y: f.height; width: Math.max(0, f.width - f.p); height: f.p; color: Qt.rgba(0, 0, 0, 0.35 * (f.v ? f.v.panelAlpha : 0.32)) }
  // fill (three non-overlapping strips leave the corner notches without double-blending alpha)
  Rectangle { x: f.p; y: 0; width: Math.max(0, f.width - 2 * f.p); height: f.p; color: f.v ? Hud.rgba(f.v.bg, f.v.panelAlpha) : "#000" }
  Rectangle { x: 0; y: f.p; width: f.width; height: Math.max(0, f.height - 2 * f.p); color: f.v ? Hud.rgba(f.v.bg, f.v.panelAlpha) : "#000" }
  Rectangle { x: f.p; y: f.height - f.p; width: Math.max(0, f.width - 2 * f.p); height: f.p; color: f.v ? Hud.rgba(f.v.bg, f.v.panelAlpha) : "#000" }
  // outer border layer
  Rectangle { x: f.p; y: 0; width: Math.max(0, f.width - 2 * f.p); height: f.p; color: f.ink }
  Rectangle { x: f.p; y: f.height - f.p; width: Math.max(0, f.width - 2 * f.p); height: f.p; color: f.ink }
  Rectangle { x: 0; y: f.p; width: f.p; height: Math.max(0, f.height - 2 * f.p); color: f.ink }
  Rectangle { x: f.width - f.p; y: f.p; width: f.p; height: Math.max(0, f.height - 2 * f.p); color: f.ink }
  // inner border layer (dimmer)
  Rectangle { x: 2 * f.p; y: f.p; width: Math.max(0, f.width - 4 * f.p); height: f.p; color: Qt.rgba(f.ink.r, f.ink.g, f.ink.b, 0.4) }
  Rectangle { x: 2 * f.p; y: f.height - 2 * f.p; width: Math.max(0, f.width - 4 * f.p); height: f.p; color: Qt.rgba(f.ink.r, f.ink.g, f.ink.b, 0.4) }
  Rectangle { x: f.p; y: 2 * f.p; width: f.p; height: Math.max(0, f.height - 4 * f.p); color: Qt.rgba(f.ink.r, f.ink.g, f.ink.b, 0.4) }
  Rectangle { x: f.width - 2 * f.p; y: 2 * f.p; width: f.p; height: Math.max(0, f.height - 4 * f.p); color: Qt.rgba(f.ink.r, f.ink.g, f.ink.b, 0.4) }
  // inverse title block
  Rectangle {
    x: 3 * f.p; y: 2 * f.p; height: f.titleH - f.p; width: f.titleW; color: f.ink
    Text { textFormat: Text.PlainText; id: title; x: 2 * f.p; width: Math.max(0, parent.width - 3 * f.p); height: parent.height; verticalAlignment: Text.AlignVCenter
           text: panel ? panel.title : ""; color: f.v ? f.v.bg : "#000"; elide: Text.ElideRight
           font.family: f.v ? f.v.mono : "monospace"; font.pixelSize: Math.max(9, Math.round(10.5 * f.u)); font.bold: true; font.letterSpacing: 1 * f.u }
  }
  // block cursor after the title (pauses when panel/overlay is hidden or fullscreen-occluded)
  Rectangle { id: cursor8; x: 3 * f.p + f.titleW + f.p; y: 2 * f.p; width: f.p * 2; height: f.titleH - f.p; color: f.v ? f.v.accent : "#0ff"
              opacity: cursor8Blink.on ? 1.0 : 0.0
              Timer { id: cursor8Blink; property bool on: true; interval: 500; repeat: true; running: cursor8.visible && f.visible && (!f.v || f.v.liveVisible); onTriggered: on = !on; onRunningChanged: if (!running) on = true } }
  Text { textFormat: Text.PlainText;
    anchors.right: parent.right; anchors.rightMargin: 4 * f.p; y: 2 * f.p; height: f.titleH - f.p; verticalAlignment: Text.AlignVCenter
    width: Math.max(0, f.width - (cursor8.x + cursor8.width + f.p) - 4 * f.p); horizontalAlignment: Text.AlignRight
    text: panel ? panel.tag : ""; color: f.v ? (panel && panel.tagAlert ? f.v.danger : f.v.dim) : "#888"; elide: Text.ElideRight
    font.family: f.v ? f.v.mono : "monospace"; font.pixelSize: Math.max(8, Math.round(9 * f.u)); font.bold: true
  }
}
