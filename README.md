<p align="center">
  <img src="docs/banner.svg" alt="InfoDash by nixfred: a live HUD for the Omarchy desktop" width="100%">
</p>

<p align="center">
  <a href="https://github.com/nixfred/InfoDash/releases/latest"><img alt="GitHub release" src="https://img.shields.io/github/v/release/nixfred/InfoDash?style=flat-square&color=52ca9a&labelColor=0b111d"></a>
  <a href="CHANGELOG.md"><img alt="Changelog" src="https://img.shields.io/badge/changelog-keep%20a%20changelog-0c9793?style=flat-square&labelColor=0b111d"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-52ca9a?style=flat-square&labelColor=0b111d"></a>
  <img alt="Omarchy plugin" src="https://img.shields.io/badge/Omarchy-plugin-0c9793?style=flat-square&labelColor=0b111d">
  <img alt="Quickshell" src="https://img.shields.io/badge/Quickshell-QML-17a07e?style=flat-square&labelColor=0b111d">
  <img alt="bun" src="https://img.shields.io/badge/collector-bun-89e0b7?style=flat-square&labelColor=0b111d">
  <a href="https://github.com/nixfred/InfoDash/actions/workflows/test.yml"><img alt="tests" src="https://img.shields.io/github/actions/workflow/status/nixfred/InfoDash/test.yml?branch=main&style=flat-square&label=tests&labelColor=0b111d"></a>
</p>

**InfoDash** paints a full live HUD over your [Omarchy](https://omarchy.org) wallpaper: a CPU speedometer with a mini dial for every logical CPU, memory, GPU, and storage gauges, USB PCI topology, network and PCIe links, PipeWire routing, your tailnet fleet, a live system ledger with real-time transparency, and the **AI coding sessions** running on this machine or on any tailnet host you can ssh to. One key (`SUPER + D`) hides your apps behind the real desktop; another key (`SUPER + I`) shows or hides the HUD panels independently.

![InfoDash 2.0, Vector with sample data](docs/infodash-vector.png)

> **Colours always follow your Omarchy theme.** Skins change the frame geometry, typography, ornaments, and gauge style. They never pick a colour, so every theme switch restyles the whole dashboard automatically. The 2.0 preview uses Qt software rendering with illustrative data. The original skin gallery shows the earlier Omarchy VM captures.

---

## What's new in 2.1

The header adapts PaceUI's `dashboard-stat-3` and `dashboard-stat-4` patterns in native QML. Working and Blocked show shares of all sessions on the selected host. Click either to filter the session list, then click again to clear. Fleet Up shows the online share of the displayed fleet. Receive and Transmit each plot up to 45 samples on independent scales. The arrows compare the last two samples.

## What's new in 2.0

- CPU, memory, storage and graphics share the top row. The header shows active and blocked sessions, online hosts and transfer rates.
- Select a fleet host to inspect its sessions alongside it. Scroll within the session list to reach every agent.
- Open **SKIN** and select **TELEMETRY** for the new arrangement, **CLASSIC** for the original or **SAVED** for your per-monitor layout. Dragging a panel updates the saved layout.
- Five more skins bring the total to fourteen. New installations start with Vector. Existing preferences carry over.

## Earlier improvements

- **Low-CPU live rendering:** Replaced 120 Hz infinite QML opacity animations with low-frequency timers gated on `liveVisible` (automatically paused when hidden, fullscreen-occluded, or when the overlay is closed), and replaced deprecated `Qt.btoa()` with a pure-JS base64 encoder.
- **Real-time transparency & Show Desktop:** Live `TRANSPARENCY` slider (`0%` to `100%`) in the bottom System Ledger works across all fourteen skins over static or live video wallpapers, paired with system-wide `SUPER + D` (`hypr/show-desktop.lua`, updated for Hyprland 0.57 Sol2 `userdata` objects and per-monitor pinned windows).
- **Zero-wake hardware & accurate topology:** Both GPU and PCIe collectors check `power/runtime_status` before reading sensors or link attributes so sleeping laptop discrete GPUs stay asleep, mixed multi-NVIDIA hosts query only awake slots via `-i`, and USB controller PCI slots resolve cleanly with real `lspci` controller names.
- **Resilient remote AI sessions:** Strict `##NOW..##END` framing and monotonic stdout/stderr sequencing preserve last-seen sessions under `LINK LOST` on SSH drops or timeouts, with `exec timeout` process-group cleanup and improved `herdr` click-to-jump window matching.
- **Responsive zero-clipping layouts (1080p to 5K):** `SYSTEM LEDGER`, `MEMORY`, `STORAGE`, and `DEVICE BAY` adapt cleanly up to `fontScale: 1.5` with zero page scrolling and zero clipping.
- **Hardened CI & release checks:** GitHub Actions runs `bun test`, hard-fail `qmllint`, `shellcheck -x scan.sh`, and `luac -p hypr/show-desktop.lua` on every push, backed by [CHANGELOG.md](CHANGELOG.md) and version-parity tests.

---

## What you get

| Feature | Details |
|---|---|
| **Fourteen theme-driven skins** | Vector (default), Orbit, Metro, Press, Pulse, Star Trek, Cyberpunk, Steampunk, Art Deco, 8-bit, Blueprint, Nostromo, Cassette, Diesel. One chip in the header switches them. |
| **CPU speedometers** | One large needle speedometer for total load (with temperature and average clock below it) plus one mini dial per logical CPU. Rows stay full with no orphans, and anything above 85% turns red. |
| **Drag-and-snap layout** | Hold `CTRL`, drag a panel to move it, or drag an edge/corner to resize it. Snaps to a 48 x 24 grid while neighbours slide out of the way. Saved per monitor. |
| **AI sessions on any host** | Live Claude Code, Codex, OpenCode, Antigravity (`agy`), and other coding agent sessions with status, title, model, and last assistant message. Switch to any tailnet machine from the `HOST` picker. |
| **Click to jump** | With [herdr](https://github.com/ogulcancelik/herdr), clicking a live session selects that pane in herdr on the scanned host and moves your desktop focus straight to the herdr window. Unmanaged processes show as `NOT IN HERDR` and stay non-clickable. |
| **Real-time transparency** | Drag or scroll the `TRANSPARENCY` slider (`0%` to `100%`, default `65%`) in the bottom System Ledger so static or video wallpapers shine straight through every skin. |
| **System-wide Show Desktop** | `SUPER + D` hides your apps to reveal the real desktop (including live video wallpapers), completely independent of `SUPER + I` (show/hide InfoDash panels). |
| **Dedicated text scale** | Independent InfoDash text scale (`80%` to `150%`), separate from the system UI font. |
| **One brightness** | All text uses full foreground brightness; hierarchy comes from size, weight, and caps, never from dimming. |
| **Read-only collector** | Reads `/proc`, `/sys`, and read-only status tools. Writes nothing outside its own settings/cache/runtime files, and leaves runtime-suspended discrete GPUs asleep. |

---

## The fourteen skins

![All nine InfoDash 0.2.9 skins](docs/infodash-skins.jpg)

| Skin | Look |
|---|---|
| **Vector** (default) | Numbered racing tabs, split markers and arc gauges |
| **Orbit** | Orbital paths, round frames and ring gauges |
| **Metro** | Station markers, transit lines and block meters |
| **Press** | Serif headlines, double rules and analog needles |
| **Pulse** | Waveform markings, fan dials and stepped histories |
| **Star Trek** | LCARS elbows and pills, ring gauges |
| **Cyberpunk** | Chamfered corners, hazard stripes, arc gauges |
| **Steampunk** | Riveted plates, gear banner, needle gauges |
| **Art Deco** | Stepped corners, sunburst, fan gauges |
| **8-bit** | Pixel borders, block-chain gauges |
| **Blueprint** | Drafting grid, dimension lines, title block |
| **Nostromo** | CRT box with scanlines, block-bar gauges |
| **Cassette** | Bezel, screws, label strip, knob gauges |
| **Diesel** | Steel plate, rivets, data plate, needle gauges |

Pick a skin from the `SKIN` chip next to the monitor name (`Esc` or click-away closes the strip), or bind `omarchy-shell infodash cycleSkin` to a key.

---

## Install

Requires [Omarchy](https://omarchy.org) (Hyprland with Lua config + Quickshell) with the plugin system enabled, and [bun](https://bun.sh) for the telemetry collector.

```sh
omarchy plugin add https://github.com/nixfred/InfoDash.git --enable
```

Or clone manually into your Omarchy plugins folder:

```sh
git clone https://github.com/nixfred/InfoDash ~/.config/omarchy/plugins/nixfred.infodash
omarchy plugin enable nixfred.infodash
```

While enabled, InfoDash replaces the stock `omarchy.background` plugin. Disabling it (`omarchy plugin disable nixfred.infodash`) restores the stock background plugin cleanly.

### Bind two keys

Copy `hypr/show-desktop.lua` to `~/.config/hypr/show-desktop.lua` and require it from `~/.config/hypr/hyprland.lua` (after `hypr.bindings`) for system-wide `SUPER + D`, then bind `SUPER + I` in `~/.config/hypr/bindings.lua`:

```lua
-- ~/.config/hypr/hyprland.lua (after require("hypr.bindings"))
require("hypr.show-desktop")

-- ~/.config/hypr/bindings.lua
hl.unbind("SUPER + I")
o.bind("SUPER + I", "InfoDash: show/hide panels", "omarchy-shell infodash toggleDashboard")
```

| Key | What it does |
|---|---|
| `SUPER + D` | System-wide Show Desktop: hides your apps to reveal the real desktop (static or live video wallpaper, with InfoDash on it if shown). Press again to bring your apps back intact, including per-monitor pinned windows. |
| `SUPER + I` | Shows or hides InfoDash panels independently of `SUPER + D`. Hide InfoDash with `SUPER + I`, then press `SUPER + D` to see pure wallpaper; press `SUPER + D` again to bring apps back. |

### Update and remove

```sh
# Update (managed plugin install)
omarchy plugin update nixfred.infodash

# Update (manual git clone)
git -C ~/.config/omarchy/plugins/nixfred.infodash pull
omarchy restart shell

# Remove
omarchy plugin disable nixfred.infodash
omarchy plugin remove nixfred.infodash
```

### Optional extras

InfoDash renders whatever tools are available and gracefully skips the rest.

| Tool | Used for |
|---|---|
| `tailscale` | Fleet panel and remote tailnet host picker for AI sessions |
| `nvidia-smi` | NVIDIA GPU telemetry (skipped while a discrete GPU is runtime-suspended) |
| `lspci` | Friendly USB controller and PCIe device names |
| `pactl` | PipeWire routing panel (run with `LC_NUMERIC=C` for locale-safe JSON) |
| `checkupdates` | Pending package update count (isolated temp DB; shows `--` if missing or failing) |
| `busctl` + `power-profiles-daemon` | Power profile readout and three mode buttons in System Ledger |
| `herdr` | Click a live AI session row to focus its pane and jump to the herdr window |

---

## Using it

| Action | How |
|---|---|
| Move a panel | Hold `CTRL`, drag inside the panel |
| Resize a panel | Hold `CTRL`, drag an edge or corner |
| Cancel a drag | `Esc` |
| Reset the layout | `CTRL` + double-click the `INFODASH` title |
| Adjust transparency | Drag or scroll the `TRANSPARENCY` slider in the bottom System Ledger (`0%` to `100%`) |
| Change skin or text size | Click the `SKIN` chip in the header (`A-` / `A+` for `80%` to `150%`) |
| Watch another machine's AI sessions | Click the `HOST` chip in the `AI SESSIONS` panel |
| Open the project repo | Click the repo address under the title |
| Open nixfred.com | Click `by @nixfred` |

### The layout grid

Panels live on a 48 x 24 cell grid. Move one onto another and neighbours slide aside; resize one and adjacent panels make room. The Classic arrangement is shown below.

![The 48 x 24 grid with the Classic panel layout](docs/layout-grid.svg)

Layouts are stored per monitor name (`layout.json`) and shared across every skin, so switching skins never scrambles your desk.

---

## AI sessions

The largest panel tracks your live coding agents. Each row shows:

1. Herdr workspace name and live status (`BLOCKED`, `WORKING`, `IDLE`, `DONE`) with time since last activity
2. Terminal/session title
3. The last assistant message snippet from the session transcript
4. Agent name (`claude`, `codex`, `opencode`, `agy`, etc.), model, and working folder

Rows sort `BLOCKED` first, then `WORKING`, then `IDLE` / `DONE`, newest first. Agent processes not managed by `herdr` appear below as non-clickable `NOT IN HERDR` rows.

**When an SSH link drops.** If a remote scan fails, times out, or returns truncated output, InfoDash keeps the last seen rows instead of blanking the panel: the tag switches to `LINK LOST`, a red status line shows how long ago the host was last reached, rows read `LAST SEEN WORKING` (or blocked/idle), pulse indicators stop, and clicks pause until the next successful 5-second scan restores live state.

**Watching another machine.** Click the `HOST` chip and pick any online machine on your tailnet (up to 24 peers, online hosts listed first). InfoDash runs `scan.sh` over non-interactive `ssh` (`BatchMode=yes`, multiplexed with `ControlMaster`), so you can monitor build boxes or dev VMs straight from your desk.

**Click to jump.** Clicking a herdr-backed row runs `herdr agent focus <pane>` on the scanned host and then locates and focuses the local Hyprland window running that herdr client or SSH session (matched by process tree evidence, never by window title alone).

```mermaid
sequenceDiagram
    participant You
    participant InfoDash
    participant Host as Scanned host (local or ssh)
    participant Hypr as Hyprland (your desktop)
    You->>InfoDash: click a session row
    InfoDash->>Host: herdr agent focus <pane>
    Host-->>InfoDash: ok (pane focused)
    InfoDash->>Hypr: match herdr/ssh client process tree
    Hypr-->>InfoDash: window address
    InfoDash->>Hypr: focus that window
    Note over You,Hypr: desktop focus lands on herdr with the session selected
```

---

## Settings

Stored in `~/.config/omarchy/infodash/settings.json` (written by the UI; delete to reset to defaults):

| Key | Meaning |
|---|---|
| `skin` | One of `vector`, `orbit`, `metro`, `press`, `pulse`, `startrek`, `cyberpunk`, `steampunk`, `deco`, `8bit`, `blueprint`, `nostromo`, `cassette`, `diesel` |
| `fontScale` | InfoDash text and UI scale (`0.8` to `1.5`, default `1.0`) |
| `transparency` | Live HUD transparency over wallpaper (`0.0` opaque to `1.0` clear, default `0.65`) |
| `aiHost` | Tailnet host watched by the AI panel (empty string means this machine) |
| `fleet` | Optional list of tailnet hostnames to pin in the fleet panel (default: self, then online peers, 8 total) |
| `fleetIgnore` | Optional list of tailnet hostnames to exclude from both the fleet panel and the host picker |
| `snippetStrip` | Optional start-anchored regex stripped from the beginning of transcript snippets (for agents that prefix replies with a banner) |

Monitor-specific panel layouts live beside it in `~/.config/omarchy/infodash/layout.json`.

### Command line

Every control is scriptable via `omarchy-shell infodash <command>`:

| Command | Action |
|---|---|
| `toggleDashboard` | Show or hide the HUD panels |
| `setDashboardVisible <on/off>` / `getDashboardVisible` | Set or read panel visibility |
| `setSkin <id>` / `getSkin` | Choose or read the active skin |
| `cycleSkin` / `prevSkin` | Step forward or backward through all fourteen skins |
| `listSkins` | Return all skins and descriptions as JSON |
| `setFontScale <0.8-1.5>` / `getFontScale` | Set or read InfoDash text scale |
| `setTransparency <0.0-1.0>` / `getTransparency` | Set or read live HUD transparency |
| `setAiHost <name>` / `getAiHost` | Switch or read the machine watched by the AI panel |
| `aiSessions` | Return the current AI session snapshot as JSON |
| `focusAi <pane>` | Jump focus to a herdr pane (same as clicking its row) |
| `status` | Return version, readiness, active skin, host, transparency, and health as JSON |

---

## How it works

```mermaid
flowchart LR
    subgraph local[Your machine]
      C[collector.ts<br/>bun, every 2 s] -->|JSON| M[DashModel.qml<br/>state, settings, layout]
      M --> D[Infodash.qml<br/>Bottom layer over wallpaper]
      M --> O[Overlay.qml<br/>Summonable fullscreen overlay]
      S[(settings.json<br/>layout.json)] <--> M
    end
    SC[scan.sh<br/>POSIX sh] -->|local| M
    SC -.->|ssh, BatchMode| R[(Any tailnet host)]
    R -.-> M
    M -->|herdr agent focus| H[herdr]
```

### Repository layout

| Path | Role |
|---|---|
| `Infodash.qml`, `Overlay.qml` | Wallpaper-layer service (`clonedFrom: omarchy.background`), theme-transition hooks, summonable overlay, and IPC handlers |
| `DashModel.qml`, `DashView.qml` | Shared reactive state store, settings/layout persistence, AI scan orchestration, and the 10-panel HUD stage |
| `Layout.js`, `Ai.js`, `Hud.js`, `Skins.js`, `bar-insets.js` | Pure JS modules (unit-tested with `bun test`) for the 48 x 24 grid engine, AI parsing/window matching, formatting, skin registry, and bar insets |
| `Skin*.qml`, `SkinPicker.qml`, `HudPanel.qml`, `HudSlider.qml` | Fourteen theme-driven styles, skin picker strip, animated panel chrome, and real-time transparency slider |
| `Speedometer.qml`, `CoreCluster.qml`, `Gauge.qml`, `Spark.qml`, `UsbBay.qml` | Canvas dials, per-core CPU cluster, sparklines, and USB topology view |
| `collector.ts`, `fleet.ts`, `power.ts` | Read-only `bun` telemetry collector, tailnet peer sorting/filtering, and D-Bus power-profile query |
| `scan.sh` | Portable POSIX sh agent/herdr/transcript scanner run locally or piped over `ssh` |
| `hypr/show-desktop.lua` | System-wide `SUPER + D` Hyprland Lua module with per-monitor state and pin preservation |
| `tests/` | Automated regression suite covering layout, AI parsing/wrappers, fleet, collector (fake `/sys` + stubs), HUD math, power, and release/privacy checks |

---

## Privacy and security

- **Private transcript cache:** `scan.sh` reads the last assistant message of each Claude Code session on the scanned host and writes an atomic cache under `~/.cache/infodash` (mode `0600`, pruned after 7 days).
- **Locked-down SSH:** Remote scans run with `BatchMode=yes` and agent, X11, and port forwarding disabled, wrapped in `exec timeout` with output capped at 1 MiB. No passwords are stored or prompted.
- **Plain-text sanitization:** All remote and transcript strings have control and bidirectional-override characters stripped before display.
- **Strict allowlists & private seeds:** Header links open only the two hardcoded URLs (`nixfred.com` and `github.com/nixfred/InfoDash`). The runtime snapshot seed (`$XDG_RUNTIME_DIR/infodash-snap.json`) is written atomically with mode `0600`, and `checkupdates` runs against an isolated temporary DB so it never collides with system pacman locks.

---

## Troubleshooting

| Problem | Try |
|---|---|
| Panels stay on `COLLECTING...` | Confirm `bun` is installed (`which bun`) and run `omarchy restart shell` |
| `UPDATING` instead of `LIVE` | The collector missed a tick; it recovers automatically, or run `omarchy restart shell` |
| `LINK LOST` in `AI SESSIONS` | The SSH connection to that host failed; last-seen rows stay visible and clear automatically once the host responds |
| `AI SESSIONS` is empty on a remote host | Verify non-interactive `ssh <host>` works with key auth and that `herdr` or an agent process is running there |
| Clicking a session does nothing | The session is not managed by `herdr` (`NOT IN HERDR`), or `herdr` is not installed on that host |
| Text too small or too large | Click `SKIN`, then adjust `A-` / `A+` (`80%` to `150%`) |
| Panels out of place | Hold `CTRL` and double-click the `INFODASH` title to reset that monitor's layout |
| Restore the stock wallpaper | `omarchy plugin disable nixfred.infodash` |

Inspect shell logs with `qs log` (filter for `nixfred.infodash`).

---

## Development

```sh
bun test                         # layout, AI parsing, window matching, scan.sh, fake-/sys collector, release & privacy checks
shellcheck -x scan.sh            # POSIX lint for the local/remote scanner
luac -p hypr/show-desktop.lua    # Lua syntax check for Show Desktop
```

CI runs `bun test`, hard-fail `qmllint`, `shellcheck`, and `luac` on every push and pull request. QML visual changes should be verified in a disposable Omarchy VM before deploying to a live desktop. See [CHANGELOG.md](CHANGELOG.md) for the full release history. Pull requests and issues are welcome at [github.com/nixfred/InfoDash](https://github.com/nixfred/InfoDash).

---

## Credits

Built by [@nixfred](https://nixfred.com). Inspired by Marcel ([@_nexuslink](https://x.com/_nexuslink)) and started from the overlay and wallpaper code of [Infomarchy](https://github.com/nixfred/infomarchy).

Contributors:

- [TechLuddite](https://github.com/TechLuddite) ([@gh_TechLuddite](https://x.com/gh_TechLuddite) on X): HUD restacking above the theme-intro cover ([#1](https://github.com/nixfred/InfoDash/pull/1)) and explicit `\u` escapes for hidden characters ([#2](https://github.com/nixfred/InfoDash/pull/2)).

## License

MIT, see [LICENSE](LICENSE).
