pragma ComponentBehavior: Bound
import QtQuick
import "Hud.js" as Hud

// Common text bounds keep the title, tag and panel body stable while cycling styles.
Item {
  id: f
  property var panel: null
  readonly property var v: panel ? panel.v : null
  readonly property real u: panel ? panel.u : 1
  readonly property string style: v ? v.skin.id : ""
  readonly property bool orbit: style === "orbit"
  readonly property bool vector: style === "vector"
  readonly property bool metro: style === "metro"
  readonly property bool press: style === "press"
  readonly property bool pulse: style === "pulse"
  readonly property real bar: Math.round(28 * u)
  readonly property real bodyX: Math.round((metro ? 19 : 13) * u)
  readonly property real bodyY: bar + Math.round(7 * u)
  readonly property real bodyW: width - bodyX - Math.round(13 * u)
  readonly property real bodyH: height - bodyY - Math.round(10 * u)
  readonly property int section: panel ? ["cpu","mem","stg","gfx","ai","fleet","usb","np","pw","ledger"].indexOf(panel.slot) : -1
  readonly property color tint: !v ? "#fff" : press ? v.ink : orbit ? v.cyan :
    [v.accent, v.cyan, v.yellow, v.blue, v.accent, v.cyan, v.blue, v.accent, v.cyan, v.yellow][Math.max(0, section)]
  readonly property color paper: v ? v.bg : "#000"
  clip: true

  Rectangle {
    anchors.fill: parent
    color: Hud.rgba(f.paper, f.v ? f.v.panelAlpha : 0)
    radius: f.orbit ? f.bar * 0.72 : f.metro ? 6 * f.u : 0
    border.width: f.press || f.metro ? 0 : 1
    border.color: Hud.rgba(f.tint, f.orbit ? 0.65 : 0.34)
  }
  Rectangle {
    width: parent.width; height: f.bar
    color: Hud.rgba(f.tint, f.metro ? 0.2 : 0.09)
    visible: f.vector || f.metro || f.pulse
  }
  Item {
    visible: f.vector
    Rectangle { x: -f.bar / 2; width: f.bar * 2; height: f.bar; color: f.tint; transform: Shear { xFactor: -0.42 } }
    Repeater {
      model: f.vector ? 3 : 0
      Rectangle { required property int index; x: f.bar * 1.6 + index * f.u * 5; width: 3 * f.u; height: f.bar; color: f.tint; opacity: 1 - index * 0.28; transform: Shear { xFactor: -0.42 } }
    }
    T { width: f.bar * 1.15; height: f.bar; horizontalAlignment: Text.AlignHCenter; verticalAlignment: Text.AlignVCenter
        text: ("0" + (f.section + 1)).slice(-2); c: f.paper; sz: 12; u: f.u; font.bold: true; font.italic: true }
    Rectangle { width: f.width; height: 2; color: f.tint }
    Rectangle { anchors.right: parent.right; y: f.height - 2; width: f.bar; height: 2; color: f.tint }
    width: parent.width
  }
  Item {
    visible: f.orbit
    x: f.bar * 0.65; y: f.bar * 0.6
    Rectangle { anchors.centerIn: parent; width: f.bar * 0.39; height: width; radius: width / 2; color: f.tint }
    Rectangle { anchors.centerIn: parent; width: f.bar * 0.89; height: width * 0.36; radius: height / 2; rotation: -32; color: "transparent"; border.color: f.tint }
  }
  Item {
    visible: f.metro
    Rectangle { x: 7 * f.u; width: 4 * f.u; height: f.height; color: f.tint }
    Repeater {
      model: f.metro ? 2 : 0
      Rectangle { required property int index; x: 3 * f.u; y: index ? f.height - 18 * f.u : 8 * f.u; width: 12 * f.u; height: width; radius: width / 2; border.width: 3; border.color: f.tint; color: f.paper }
    }
  }
  Item {
    visible: f.press
    Rectangle { width: f.width; height: 3; color: f.tint }
    Rectangle { width: f.width; height: 1; y: f.bar; color: f.tint }
    Rectangle { width: f.width; height: 1; y: f.height - 4; color: f.tint }
    Rectangle { width: f.width; height: 1; y: f.height - 1; color: f.tint }
  }
  Row {
    visible: f.pulse; x: 8 * f.u; spacing: 2 * f.u
    Repeater {
      model: f.pulse ? [4,9,16,8,12,6,3] : []
      Rectangle { required property int modelData; width: 2 * f.u; height: modelData * f.u; y: (f.bar - height) / 2; color: f.tint }
    }
  }
  Rectangle { visible: f.pulse; y: f.bar; width: f.width; height: 1; color: f.tint }
  T {
    id: title
    x: (f.vector ? 61 : f.orbit || f.pulse ? 40 : f.metro ? 24 : 5) * f.u
    width: Math.max(0, tag.x - x - 8 * f.u); height: f.bar
    verticalAlignment: Text.AlignVCenter
    text: f.panel ? f.panel.title : ""
    mono: f.v ? f.v.mono : "sans-serif"; u: f.u; sz: f.press ? 15 : 12
    c: f.v ? f.v.ink : "#fff"; font.bold: f.v && f.v.skin.bold
    font.italic: f.vector; font.letterSpacing: f.v ? f.v.skin.spacing * f.u : 0
  }
  T {
    id: tag
    anchors.right: parent.right; anchors.rightMargin: f.bodyX
    width: Math.min(implicitWidth, f.width * 0.44); height: f.bar
    verticalAlignment: Text.AlignVCenter; horizontalAlignment: Text.AlignRight
    text: f.panel ? f.panel.tag : ""; c: f.panel && f.panel.tagAlert ? f.v.danger : f.tint
    mono: f.v ? f.v.mono : "sans-serif"; u: f.u; sz: 10; font.bold: true
  }
}
