# Changelog

All notable changes to InfoDash are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [SemVer](https://semver.org/).

## [2.1.0] - 2026-12-18

- Added native progress cards for session activity and fleet availability, plus independent receive and transmit histories with direction indicators.
- Click Working or Blocked to filter sessions. Click again or clear the filter inside the panel to return to all sessions.

## [2.0.0] - 2026-12-17

- Live system telemetry leads the new layout. Sessions scroll independently beside the fleet. The header summarizes current activity.
- Choose Vector, Orbit, Metro, Press or Pulse alongside the original nine skins. Existing skin preferences still apply.
- The layout picker offers Telemetry and Classic per screen. Saved layouts remain available.
- Power profile buttons now also update Omarchy's AC/battery state file (`$XDG_STATE_HOME/omarchy/powerprofiles/{ac,battery}`) so choices persist across reboots and AC/battery transitions.

## [0.3.1] - 2026-12-17

### Fixed
- Network totals, rates and the sparkline now count Tailscale traffic once. The tunnel keeps its own row and supplies totals when no other eligible interface exists.

## [0.3.0] - 2026-12-12

### Added
- **Clickable Fleet -> AI Host switching (`DashView.qml`):** Click any online Tailnet row in `FLEET // TAILNET` to switch the `AI SESSIONS` target host directly, with an active-target highlight and marker.
- **Threshold alert chips across all 9 skins (`HudPanel.qml`, `Skin*.qml`, `DashView.qml`):** Panel tags tint `danger` when CPU temperature approaches `tjmax`, root storage reaches >=90%, or system updates are pending.
- **CPU & Network sparklines (`collector.ts`, `DashView.qml`):** Added rolling `hist.cpuPct` and `hist.netBps` histories and compact `Spark` traces in the CPU and Network panels (auto-hidden when compact).
- **Battery + AC wattage in System Ledger (`collector.ts`, `DashView.qml`):** Reads `/sys/class/power_supply/BAT*` (`capacity`, `status`, `power_now` / `current_now * voltage_now`) and displays charge/wattage beside the power profile readout on laptops (hidden on desktops, danger-tinted at <=15% discharging).
- **Single shared collector for Desk + Overlay (`Infodash.qml`, `Overlay.qml`):** Exposes `dashModel` on the background service so the summonable overlay reuses the live collector instead of spawning a second `bun collector.ts` process, falling back automatically when the desk is hidden (`SUPER+I`).
- **Active window title & per-monitor workspace indicator (`DashView.qml`):** Shows this screen's focused window title in the header status line and highlights/names this monitor's active workspace in `WORKSPACE JUMP`.
- **Asleep PCIe links listed without waking (`collector.ts`, `DashView.qml`):** Runtime-suspended non-bridge PCIe devices (such as a sleeping discrete GPU) remain visible in `NETWORK // PCIE LINKS` as `ASLEEP` without reading `current_link_*`.

### Performance
- **Zero-repaint needle gauges (`Gauge.qml`):** Split the `needle` gauge style (Steampunk & Diesel) into a static dial `Canvas` plus a rotated needle `Item` (matching `Speedometer.qml`) and increased spring damping (`0.2` -> `0.55`), eliminating per-frame Canvas repaints during spring animation.

### Fixed
- **Per-scan AI generation guard & macOS base64 portability (`DashModel.qml`):** Replaced the reused `aiFetch` `Process` with a per-scan `Loader` capturing immutable `gen` and `host` per run, routed `aiWatchdog` through `_cancelScan()`, and probed `base64 -d` with automatic BSD/macOS `base64 -D` fallback.
- **Btrfs root storage selection (`collector.ts`, `DashView.qml`):** Preferred `/` when deduplicating Btrfs subvolumes sharing one block device, sorted `/` to index 0 so gauge and sparkline always track the same mount, and labeled the sparkline with the actual mount when not `/`.
- **Empty USB host controllers (`collector.ts`):** Kept empty controllers when a host has zero attached USB child devices so `UsbBay.qml` shows `devices 0` instead of `NO USB HOST CONTROLLERS`.
- **Overflow & clipping guards (`DashView.qml`):** Allowed `fit: 0` on `aiPanel`, `gfx`, `pw`, and `np` to prevent half-clipped rows at minimum panel sizes + `fontScale: 1.5`, added `+N more` lines to `fleetPanel` and `gfx`, and anchored `screenLabel` dynamically past wide monospace headers.
- **Slow collector restart recovery & update retry (`DashModel.qml`, `collector.ts`):** Re-edged `pause` in `collector.onExited` if a host-list restart took >2 s, retried failed `checkupdates` after 60 s (keeping `--` / `done: true`), and refreshed `Overlay.qml` wallpaper every 5 s while open.

## [0.2.9] - 2026-12-10

### Performance
- Replaced unconditional 120 Hz `Animation.Infinite` opacity blink loops in `DashView.qml`, `SkinNostromo.qml`, and `Skin8Bit.qml` with low-frequency timers gated on `liveVisible` (paused when panels are hidden, fullscreen-occluded, or the overlay is closed).
- Replaced deprecated `Qt.btoa()` in `DashModel.qml` with a pure-JS base64 encoder to eliminate Qt 6.12 deprecation log spam.

### Fixed
- **Collector, fleet, and `scan.sh` (`collector.ts`, `fleet.ts`, `scan.sh`):**
  - Fixed Bun `realpathSync(symlink + "/..")` lexical path collapse in `usb()` so real USB controller PCI slots resolve and `lspci` names apply (preserving AMD vendor names).
  - Stopped `pcie()` from waking runtime-suspended discrete GPUs every 60 s by checking device class and `power/runtime_status` (`suspended` / `suspending`) before reading link attributes; passed `-i` for awake slots on mixed multi-NVIDIA hosts and fixed >16-bit PCI domain parsing.
  - Hardened subprocess execution: forced `LC_NUMERIC=C` (preserving `LC_CTYPE`) for `pactl -f json` on comma-decimal locales, isolated `CHECKUPDATES_DB` per collector to avoid `db.lck` collisions, added `SIGTERM`-then-`SIGKILL` timeout escalation, cleaned up active children on exit, and stamped `cached()` timestamps in `.finally()`.
  - Preserved valid mounts when GNU `df` exits `1` on an unreadable FUSE/Flatpak mountpoint, added IPv6 fallback and monotonic `performance.now()` rate deltas in `net()`, preferred `Tdie`/`Package` deterministically in `cpu()` hwmon, keyed `prevCpu` by CPU label, stopped hiding Intel iGPU `clockMHz`, guarded `NaNk` audio rates and `--interval Infinity`, and serialized atomic `0600` snapshot seed writes.
  - Hardened `scan.sh` with a `##END` sentinel, atomic snippet cache writes, `hidepid=2` `/proc/$$` guard, macOS `ps` column order + `lsof` cwd support, and POSIX quoting (`shellcheck` clean).
  - Ignored empty strings in `fleet.ts` pin and ignore filters.
- **AI sessions, click-to-jump, and `DashModel.qml` (`Ai.js`, `DashModel.qml`):**
  - Required complete `##NOW..##END` framing and valid `##AGENTS` JSON in `Ai.scanResult()` so mid-scan drops or timeouts keep rows visible as `LINK LOST` stale state instead of wiping live sessions.
  - Sequenced stdout/stderr in `aiFetch` with monotonic `_scanSeq`, wrapped `RUN_WRAP` in `exec timeout` so cancellation kills the process group, gated scans on `root.active`, and rejected blank numeric IPC arguments.
  - Added TTL + match-consumed echo suppression for `settings.json` writes and queued early `saveSettings()` patches until `settingsReady`.
  - Fixed `Ai.build()` double-unescaping of `terminal_title`, stripped control/bidi characters on all remote fields, deduplicated empty-cwd processes, fixed `findHerdrWindow()` (`focusHistoryID -1`, `--machine=host`, hosts named `server`, hidden siblings, clustered `ssh` flags), and guarded `focusAiPane()`/`winFind` races with a 5 s watchdog.
- **Shell lifecycle, layer shell, bar insets, and Show Desktop (`Infodash.qml`, `Overlay.qml`, `bar-insets.js`, `hypr/show-desktop.lua`):**
  - Fixed a Lua scoping bug in `hypr/show-desktop.lua` where `clear_state()` set a global instead of clearing `local active`, added an `is_obj()` helper accepting Hyprland 0.57 Sol2 `userdata` objects alongside tables, logged `pcall` errors to stderr, scoped state files atomically per `HYPRLAND_INSTANCE_SIGNATURE`, and tracked per-monitor pinned windows.
  - Added Omarchy 4.x `currentBackground` / `displayedBackground` properties, `_bgSeq` readlink race guards, 2-frame `FrameAnimation` restacking, and transparent `PanelWindow` support in `Infodash.qml`.
  - Fixed `Overlay.qml` focus, `Esc`, texture, and panel-visibility sync races, plus per-screen `barSizes` and `barSize: 0` fallback in `bar-insets.js`.
- **UI, responsive layout, and skins (`DashView.qml`, `Layout.js`, `Hud.js`, `UsbBay.qml`, `Gauge.qml`, `Speedometer.qml`, `Spark.qml`, `CoreCluster.qml`, `Skin*.qml`):**
  - Made `SYSTEM LEDGER`, `MEMORY`, `STORAGE`, and `UsbBay` adapt cleanly without clipping up to `fontScale: 1.5` on both 1080p and 5K screens.
  - Fixed Canvas null-context guards, negative radii, and missing repaints across gauges and skins; tightened `Layout.placeNear()` to strictly optimal Manhattan distance; fixed `Skin8Bit`, `SkinNostromo`, `SkinBlueprint`, `SkinDeco`, `SkinDiesel`, and `SkinPicker` rendering issues.
- **Tests, privacy, and CI (`.github/workflows/test.yml`, `tests/`):**
  - Expanded test coverage to 98 tests including a `CHANGELOG.md` version-sync guard and a public-repo privacy guard.
  - Hardened GitHub Actions CI with `bun-test` plus a `lint` job running hard-fail `qmllint`, `shellcheck -x scan.sh`, and `luac -p hypr/show-desktop.lua`.

## [0.2.8] - 2026-12-05

### Added
- Real-time `TRANSPARENCY` slider (`HudSlider.qml`) in the bottom System Ledger (`0%` to `100%`, default `65%`) with live panel alpha across all nine skins and `setTransparency` / `getTransparency` IPC commands.
- System-wide `SUPER + D` Show Desktop (`hypr/show-desktop.lua`) that hides and restores apps cleanly over static or video wallpapers, decoupled from `SUPER + I` (`toggleDashboard`).

## [0.2.7] - 2026-12-01

### Added
- GitHub Actions CI workflow (`.github/workflows/test.yml`), fake-`/sys` collector test suite (`tests/collector.test.ts`), and QML/JS release integrity tests (`tests/release.test.ts`).
- Sleeping discrete GPU protection: PCI runtime-suspended GPUs are reported as asleep without running `nvidia-smi` or reading wake-inducing hwmon sensors.
- 24-host, 3-column tailnet host picker sorted with self and online hosts first, plus stopped-Tailscale detection.

### Fixed
- Fixed click-to-jump raising `herdr` even when `herdr agent focus` failed (`Ai.FOCUS_WRAP` preserves exit status) and prevented window titles containing `##PS` from breaking window matching (`Ai.splitWindows()`).
- Rewrote `clean()` to single-pass JSON escape decoding so literal backslashes and `\uXXXX` sequences survive intact, and anchored `snippetStrip` strictly at string start.
- Fixed snapshot seed permissions (`0600`), settled missing/failing `checkupdates` cleanly to `--`, switched power-profile buttons to `busctl set-property`, and prevented `settings.json` echo suppression from swallowing real reverts.

## [0.2.6] - 2026-11-29

### Fixed
- Kept the HUD restacked above the Omarchy theme-intro cover during theme switches ([#1](https://github.com/nixfred/InfoDash/pull/1) by [TechLuddite](https://github.com/TechLuddite) / [@gh_TechLuddite](https://x.com/gh_TechLuddite)).
- Wrote invisible bidirectional/control characters in `clean()` as explicit `\u` escapes ([#2](https://github.com/nixfred/InfoDash/pull/2) by [TechLuddite](https://github.com/TechLuddite) / [@gh_TechLuddite](https://x.com/gh_TechLuddite)).

## [0.2.5] - 2026-11-26

### Changed
- Read the active power profile directly over D-Bus via `busctl` (`power.ts`) instead of calling `powerprofilesctl`.

## [0.2.4] - 2026-11-25

### Fixed
- Implemented `setSuspended` and `prepare` on the `background` IPC handler so InfoDash survives Omarchy theme switches and OWE upgrades without being swapped back to `omarchy.background`.

## [0.2.3] - 2026-11-25

### Added
- Large CPU load speedometer (`Speedometer.qml`) and per-logical-CPU mini-dial grid (`CoreCluster.qml`) that fills every row without orphans.
- `fleetIgnore` setting to exclude unwanted tailnet hosts.

### Fixed
- Applied configured `fleet` pin lists cleanly on startup (restarting the collector once `settings.json` loads) and displayed pinned hosts under their pinned DNS name.

## [0.2.2] - 2026-11-25

### Fixed
- Retained the last seen AI sessions with `LINK LOST` stale styling when an SSH scan drops instead of clearing the panel, restoring live state automatically on the next successful scan.

## [0.2.1] - 2026-11-25

### Added
- `by @nixfred` brand line with hex mark and clickable GitHub repo link in the HUD header (allowlisted URLs only).
- Rewritten `README.md` with SVG banner, 48 x 24 layout grid diagram, architecture and click-to-jump diagrams, and full nine-skin showcase.

## [0.2.0] - 2026-11-24

### Added
- Initial public release of InfoDash for Omarchy (`nixfred.infodash`).
- Live wallpaper HUD and summonable overlay with ten panels: CPU, memory, GPU, storage, USB topology, network/PCIe links, PipeWire audio, fleet hosts, AI coding sessions, and system ledger.
- Nine Omarchy-theme-driven skins: Star Trek (default), Cyberpunk, Steampunk, Art Deco, 8-bit, Blueprint, Nostromo, Cassette, and Diesel.
- 48 x 24 `CTRL`-drag, push/swap, and edge/corner-resize layout engine persisted per monitor.
- Remote tailnet AI session monitor (`scan.sh` over non-interactive `ssh`) with `herdr` click-to-jump and dedicated `0.8` to `1.5` text scaling.
