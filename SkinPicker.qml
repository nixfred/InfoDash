import QtQuick
import "Hud.js" as Hud
import "Skins.js" as Skins

// The skin switcher. A small, dim chip in the header shows the current skin; clicking it
// opens a compact strip of every skin (hover previews the skin and shows a one-line hint;
// click commits it). Press Esc or click away to revert and close. Quiet by default.
Item {
  id: sp
  property var v: null                 // the DashView
  property bool open: false
  readonly property real u: v ? v.u : 1
  readonly property string current: v && v.desk ? v.desk.skinId : Skins.DEFAULT
  property string previewSkinId: ""
  property string hint: ""
  property real _lockedCellW: 0
  property real _lockedSpX: 0
  onOpenChanged: {
    if (open) {
      _lockedCellW = tm.advanceWidth + Math.round(26 * u)
      _lockedSpX = x
    } else {
      previewSkinId = ""
      hint = ""
    }
  }
  width: chip.width; height: chip.height

  Rectangle {
    id: chip
    height: Math.round(19 * sp.u); width: label.implicitWidth + Math.round(22 * sp.u)
    radius: !sp.v || !sp.v.skin ? 0 : (sp.v.skin.btn === "pill" ? height / 2 : (sp.v.skin.btn === "round" ? Math.round(4 * sp.u) : 0))
    color: sp.open && sp.v ? Hud.rgba(sp.v.accent, 0.2) : "transparent"
    border.width: 1
    border.color: sp.v ? Hud.rgba(sp.open || ma.containsMouse ? sp.v.accent : sp.v.line, sp.open || ma.containsMouse ? 0.95 : 0.35) : "#666"
    T { id: label; anchors.centerIn: parent; text: "SKIN  ▸  " + (sp.v && sp.v.skin ? sp.v.skin.name : ""); sz: 9; u: sp.u; mono: sp.v ? sp.v.mono : "monospace"; c: sp.v ? (sp.open ? sp.v.accent : sp.v.ink) : "#fff"; font.letterSpacing: 1.6 * sp.u; elide: Text.ElideNone }
    MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: sp.open = !sp.open }
  }

  Rectangle {
    id: strip
    visible: sp.open
    readonly property real stageW: sp.parent ? sp.parent.width : (sp.v ? sp.v.width : 1200)
    x: sp.open ? Math.max(-sp._lockedSpX, Math.min(0, stageW - sp._lockedSpX - width)) + (sp._lockedSpX - sp.x) : 0
    y: chip.height + Math.round(6 * sp.u)
    width: Math.max(flow.width, sizeRow.width, modes.width) + Math.round(20 * sp.u); height: flow.height + modes.height + Math.round(8 * sp.u) + sizeRow.height + hintT.height + Math.round(30 * sp.u)
    color: sp.v ? Hud.rgba(sp.v.bg, 0.99) : "#111"; border.width: 1; border.color: sp.v ? Hud.rgba(sp.v.accent, 0.8) : "#4cf"
    radius: chip.radius > 0 ? Math.round(6 * sp.u) : 0
    // Swallow clicks on popup background/padding so they never fall through to the backdrop and close the picker.
    MouseArea { anchors.fill: parent }
    // Equal-width cells in a grid whose column count divides the skin count, so the rows are
    // always even (two rows of seven, or seven rows of two when space is tight; never a stray last button).
    TextMetrics { id: tm; font.family: sp.v ? sp.v.mono : "monospace"; font.pixelSize: Math.max(8, Math.round(9.5 * sp.u)); font.letterSpacing: 1.4 * sp.u
                  text: "MMMMMMMMM" }
    readonly property real cellW: sp.open && sp._lockedCellW > 0 ? sp._lockedCellW : (tm.advanceWidth + Math.round(26 * sp.u))
    readonly property real avail: Math.max(cellW, stageW - Math.round(24 * sp.u))
    readonly property int cols: {
      var n = Skins.list.length, sps = Math.round(6 * sp.u)
      for (var d = Math.min(n, 7); d >= 1; d--)
        if (n % d === 0 && d * cellW + (d - 1) * sps <= avail) return d
      return 1
    }
    Grid {
      id: flow
      x: Math.round(10 * sp.u); y: Math.round(9 * sp.u)
      columns: strip.cols
      columnSpacing: Math.round(6 * sp.u); rowSpacing: Math.round(6 * sp.u)
      Repeater {
        model: Skins.list
        delegate: HudButton {
          required property var modelData
          v: sp.v; sz: 9.5
          width: strip.cellW
          label: modelData.name
          active: modelData.id === sp.current
          onClicked: { sp.previewSkinId = ""; if (sp.v && sp.v.desk) sp.v.desk.setSkin(modelData.id); sp.open = false }
          onHoveredChanged: if (hovered) {
            sp.hint = modelData.hint
            sp.previewSkinId = modelData.id
          } else {
            if (sp.hint === modelData.hint) sp.hint = ""
            if (sp.previewSkinId === modelData.id) sp.previewSkinId = ""
          }
        }
      }
    }
    Row {
      id: modes
      x: flow.x; y: flow.y + flow.height + Math.round(8 * sp.u)
      spacing: 8 * sp.u
      T { text: "LAYOUT"; anchors.verticalCenter: parent.verticalCenter; sz: 10; u: sp.u; c: sp.v ? sp.v.ink : "#fff" }
      Repeater {
        model: ["telemetry", "classic", "saved"]
        HudButton {
          required property string modelData
          v: sp.v; label: modelData.toUpperCase(); sz: 10
          enabled: !!sp.v && !!sp.v.desk && (modelData !== "saved" || !!sp.v.desk.layouts[sp.v.screenName])
          active: !!sp.v && !!sp.v.desk && sp.v.desk.presetFor(sp.v.screenName) === modelData
          onClicked: { sp.v.desk.selectPreset(sp.v.screenName, modelData); sp.open = false }
        }
      }
    }
    // InfoDash's own text size (independent of the system font size): 80% to 150%
    Row {
      id: sizeRow
      x: Math.round(10 * sp.u); y: modes.y + modes.height + Math.round(8 * sp.u)
      spacing: Math.round(8 * sp.u); height: Math.round(24 * sp.u)
      T { anchors.verticalCenter: parent.verticalCenter; text: "TEXT SIZE"; sz: 9.5; u: sp.u; mono: sp.v ? sp.v.mono : "monospace"; c: sp.v ? sp.v.ink : "#fff"; font.letterSpacing: 1.4 * sp.u; elide: Text.ElideNone }
      HudButton { v: sp.v; sz: 10; width: Math.round(36 * sp.u); label: "A\u2212"; onClicked: if (sp.v && sp.v.desk) sp.v.desk.setFontScale(sp.v.fontScale - 0.1) }
      T { anchors.verticalCenter: parent.verticalCenter; width: Math.round(46 * sp.u); horizontalAlignment: Text.AlignHCenter
          text: Math.round((sp.v ? sp.v.fontScale : 1) * 100) + "%"; sz: 10.5; u: sp.u; mono: sp.v ? sp.v.mono : "monospace"; c: sp.v ? sp.v.accent : "#4cf"; font.bold: true; elide: Text.ElideNone }
      HudButton { v: sp.v; sz: 10; width: Math.round(36 * sp.u); label: "A+"; onClicked: if (sp.v && sp.v.desk) sp.v.desk.setFontScale(sp.v.fontScale + 0.1) }
      HudButton { v: sp.v; sz: 9.5; width: Math.round(64 * sp.u); label: "RESET"; visible: sp.v ? Math.abs(sp.v.fontScale - 1) > 0.001 : false; onClicked: if (sp.v && sp.v.desk) sp.v.desk.setFontScale(1) }
    }
    T { id: hintT; x: Math.round(11 * sp.u); y: sizeRow.y + sizeRow.height + Math.round(6 * sp.u); width: Math.max(0, parent.width - Math.round(22 * sp.u))
        text: sp.hint !== "" ? sp.hint : "colours always follow the Omarchy theme"; sz: 9; u: sp.u; mono: sp.v ? sp.v.mono : "monospace"; c: sp.v ? sp.v.dim : "#888"; font.letterSpacing: 1 * sp.u }
  }
}
