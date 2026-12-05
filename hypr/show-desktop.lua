-- System-wide Show Desktop (SUPER + D) for Hyprland / Omarchy.
--
-- Hides all apps on your desktop monitors by switching each desktop monitor to
-- a clean, non-persistent named workspace (`name:desktop-<monitor>`) and
-- parking any pinned floating windows or open special workspaces (quake, grok,
-- blip, scratchpad). Pressing SUPER + D again puts every monitor right back on
-- its prior workspace with tiled splits, floating positions, fullscreen state,
-- pinned windows, and special workspaces intact.
--
-- Completely separate from SUPER + I (InfoDash show/hide):
--   * SUPER + I ON,  SUPER + D -> hides apps -> see InfoDash transparently over wallpaper
--   * SUPER + I OFF, SUPER + D -> hides apps -> see bare wallpaper (static or video)
--   * SUPER + I while apps hidden -> shows/hides InfoDash without bringing apps back
--   * SUPER + D again -> restores apps; InfoDash stays in whatever state you left it
--   * Works system-wide even when InfoDash is disabled or replaced.
--
-- Install: copy to ~/.config/hypr/show-desktop.lua and add
--   require("hypr.show-desktop")
-- to ~/.config/hypr/hyprland.lua (after hypr.bindings).

local DESKTOP_PREFIX = "desktop-"
local PIN_TAG = "showdesktop-pinned"
local PIN_SPECIAL = "special:showdesktop-pinned"

-- Dedicated utility screens whose workspaces are never desktop workspaces.
local UTILITY_WORKSPACES = {
  ["kbd-btop"] = true,
  ["beam-idle"] = true,
  ["drag-only"] = true,
}

local function state_path()
  local dir = os.getenv("XDG_RUNTIME_DIR")
  if not dir or dir == "" then dir = "/tmp" end
  return dir .. "/omarchy-show-desktop.state"
end

local function desktop_ws_name(mon_name)
  return DESKTOP_PREFIX .. tostring(mon_name or "main"):gsub("[^A-Za-z0-9_%-]", "_")
end

local function is_desktop_ws(ws)
  return ws ~= nil and type(ws.name) == "string" and ws.name:sub(1, #DESKTOP_PREFIX) == DESKTOP_PREFIX
end

local function workspace_selector(ws)
  if not ws then return "1" end
  if ws.id and ws.id > 0 then return tostring(ws.id) end
  if ws.name and ws.name ~= "" then return "name:" .. ws.name end
  return "1"
end

local function managed_monitors()
  local out = {}
  local ok, mons = pcall(hl.get_monitors)
  if not ok or type(mons) ~= "table" then return out end
  for _, m in ipairs(mons) do
    local ws = m.active_workspace
    if not m.is_mirror and not (ws and UTILITY_WORKSPACES[ws.name]) then
      out[#out + 1] = m
    end
  end
  return out
end

-- Persist state in $XDG_RUNTIME_DIR so a Hyprland reload mid-Show-Desktop never
-- forgets which workspaces to restore.
local saved = { active_monitor = nil, monitors = {}, specials = {} }

local function save_state()
  local f = io.open(state_path(), "w")
  if not f then return end
  if saved.active_monitor then
    f:write("active_monitor=" .. saved.active_monitor .. "\n")
  end
  for mon, ws in pairs(saved.monitors) do
    f:write("mon:" .. mon .. "=" .. ws .. "\n")
  end
  for mon, sp in pairs(saved.specials) do
    f:write("special:" .. mon .. "=" .. sp .. "\n")
  end
  f:close()
end

local function load_state()
  local out = { active_monitor = nil, monitors = {}, specials = {} }
  local f = io.open(state_path(), "r")
  if not f then return out end
  for line in f:lines() do
    local k, v = line:match("^([^=]+)=(.+)$")
    if k == "active_monitor" then
      out.active_monitor = v
    elseif k and k:sub(1, 4) == "mon:" then
      out.monitors[k:sub(5)] = v
    elseif k and k:sub(1, 8) == "special:" then
      out.specials[k:sub(9)] = v
    end
  end
  f:close()
  return out
end

local function clear_state()
  saved = { active_monitor = nil, monitors = {}, specials = {} }
  active = false
  os.remove(state_path())
end

local function has_any_desktop_showing(mons)
  for _, m in ipairs(mons) do
    if is_desktop_ws(m.active_workspace) then return true end
  end
  return false
end

local function hide_pinned_windows()
  local ok, wins = pcall(hl.get_windows)
  if not ok or type(wins) ~= "table" then return false end
  local hid = false
  for _, w in ipairs(wins) do
    if w.mapped and w.pinned then
      local ref = "address:" .. w.address
      hl.dispatch(hl.dsp.window.tag({ tag = "+" .. PIN_TAG, window = ref }))
      hl.dispatch(hl.dsp.window.pin({ window = ref }))
      hl.dispatch(hl.dsp.window.move({ workspace = PIN_SPECIAL, follow = false, window = ref }))
      hid = true
    end
  end
  return hid
end

local function restore_pinned_windows(target_ws)
  local ok, wins = pcall(hl.get_windows, { tag = PIN_TAG })
  if not ok or type(wins) ~= "table" then return end
  local dest = target_ws or "1"
  for _, w in ipairs(wins) do
    local ref = "address:" .. w.address
    hl.dispatch(hl.dsp.window.move({ workspace = dest, follow = false, window = ref }))
    if not w.pinned then
      hl.dispatch(hl.dsp.window.pin({ window = ref }))
    end
    hl.dispatch(hl.dsp.window.tag({ tag = "-" .. PIN_TAG, window = ref }))
  end
end

local function has_windows_on(ws)
  if not ws then return false end
  local ok, wins = pcall(hl.get_workspace_windows, ws)
  if not ok or type(wins) ~= "table" then return false end
  for _, w in ipairs(wins) do
    if w.mapped and not w.hidden then return true end
  end
  return false
end

local toggling = false
local active = next(load_state().monitors) ~= nil

local function restore_apps(mons)
  local st = next(saved.monitors) and saved or load_state()
  local active_target = nil

  for _, m in ipairs(mons) do
    local ws = m.active_workspace
    if is_desktop_ws(ws) then
      local target = st.monitors[m.name] or "1"
      if not active_target or m.name == st.active_monitor then
        active_target = target
      end

      -- If any window was opened while peeking at the desktop, bring it along
      -- to the restored workspace so nothing is ever stranded on name:desktop-*.
      local ok_w, d_wins = pcall(hl.get_workspace_windows, ws)
      if ok_w and type(d_wins) == "table" then
        for _, w in ipairs(d_wins) do
          if w.mapped then
            hl.dispatch(hl.dsp.window.move({
              workspace = target,
              follow = false,
              window = "address:" .. w.address,
            }))
          end
        end
      end

      hl.dispatch(hl.dsp.focus({ monitor = m.name }))
      hl.dispatch(hl.dsp.focus({ workspace = target }))

      local sp = st.specials[m.name]
      if sp and sp ~= "" then
        hl.dispatch(hl.dsp.workspace.toggle_special(sp))
      end
    end
  end

  if st.active_monitor then
    pcall(function() hl.dispatch(hl.dsp.focus({ monitor = st.active_monitor })) end)
  end

  restore_pinned_windows(active_target or workspace_selector(hl.get_active_workspace()))
  clear_state()
end

local function hide_apps(mons)
  local active_mon = hl.get_active_monitor()
  local active_mon_name = active_mon and active_mon.name or (mons[1] and mons[1].name)

  local next_saved = { active_monitor = active_mon_name, monitors = {}, specials = {} }
  local anything = false

  for _, m in ipairs(mons) do
    local ws = m.active_workspace
    next_saved.monitors[m.name] = workspace_selector(ws)
    if has_windows_on(ws) then anything = true end

    -- Check for an active special workspace on this monitor (e.g. grok, blip, quake).
    if #mons > 1 then
      hl.dispatch(hl.dsp.focus({ monitor = m.name }))
    end
    local ok_sp, sp = pcall(hl.get_active_special_workspace)
    if ok_sp and sp and type(sp.name) == "string" and sp.name ~= "" then
      local sp_short = sp.name:gsub("^special:", "")
      if sp_short ~= "" then
        next_saved.specials[m.name] = sp_short
        hl.dispatch(hl.dsp.workspace.toggle_special(sp_short))
        anything = true
      end
    end
  end

  if hide_pinned_windows() then anything = true end

  if not anything then
    if active_mon_name and #mons > 1 then
      hl.dispatch(hl.dsp.focus({ monitor = active_mon_name }))
    end
    return
  end

  saved = next_saved
  active = true
  save_state()

  for _, m in ipairs(mons) do
    hl.dispatch(hl.dsp.focus({ monitor = m.name }))
    hl.dispatch(hl.dsp.focus({ workspace = "name:" .. desktop_ws_name(m.name) }))
  end

  if active_mon_name and #mons > 1 then
    hl.dispatch(hl.dsp.focus({ monitor = active_mon_name }))
  end
end

local function toggle_show_desktop()
  if toggling then return end
  toggling = true
  pcall(function()
    local mons = managed_monitors()
    if #mons == 0 then return end
    if has_any_desktop_showing(mons) then
      restore_apps(mons)
    else
      hide_apps(mons)
    end
  end)
  hl.timer(function() toggling = false end, { timeout = 80, type = "oneshot" })
end

-- If the user leaves Show Desktop another way (SUPER+1..6, clicking a workspace
-- button or jumping to an AI session in InfoDash), restore pinned windows and
-- drop the stale state once no monitor is on a desktop-* workspace anymore.
hl.on("workspace.active", function()
  if toggling or not active then return end
  hl.timer(function()
    if toggling or not active then return end
    local mons = managed_monitors()
    if has_any_desktop_showing(mons) then return end
    local ws = hl.get_active_workspace()
    restore_pinned_windows(workspace_selector(ws))
    clear_state()
  end, { timeout = 60, type = "oneshot" })
end)

hl.unbind("SUPER + D")
o.bind("SUPER + D", "Show desktop (hide/show apps)", toggle_show_desktop)
