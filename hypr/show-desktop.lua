-- System-wide Show Desktop (SUPER + D) for Hyprland / Omarchy.
--
-- Hides all apps on your desktop monitors by switching each desktop monitor to
-- a clean, non-persistent named workspace (`name:omarchy-showdesktop-<monitor>`)
-- and parking any pinned floating windows or open special workspaces
-- (scratchpad, terminal, etc.). Pressing SUPER + D again puts every monitor
-- right back on its prior workspace with tiled splits, floating positions,
-- fullscreen state, pinned windows, and special workspaces intact.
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

local DESKTOP_PREFIX = "omarchy-showdesktop-"
local PIN_TAG = "showdesktop-pinned"
local PIN_SPECIAL = "special:showdesktop-pinned"

-- Optional dedicated utility workspaces to exclude from Show Desktop.
-- Example: local UTILITY_WORKSPACES = { ["status-screen"] = true }
local UTILITY_WORKSPACES = {}

local function state_path()
  local dir = os.getenv("XDG_RUNTIME_DIR")
  local sig = os.getenv("HYPRLAND_INSTANCE_SIGNATURE")
  if not dir or dir == "" or not sig or sig == "" then return nil end
  return dir .. "/hypr/" .. sig .. "/omarchy-show-desktop.state"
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

local function monitor_map(mons)
  local by_name = {}
  for _, m in ipairs(mons) do
    if m.name then by_name[m.name] = m end
  end
  return by_name
end

local function monitor_special_short(m)
  local sp = m and m.active_special_workspace
  if not sp then
    local ok, res = pcall(hl.get_active_special_workspace, m and m.name or nil)
    if ok then sp = res end
  end
  if sp and type(sp.name) == "string" and sp.name ~= "" then
    local short = sp.name:gsub("^special:", "")
    if short ~= "" then return short end
  end
  return nil
end

-- Persist state under $XDG_RUNTIME_DIR/hypr/$HYPRLAND_INSTANCE_SIGNATURE so a
-- Hyprland reload mid-Show-Desktop never forgets which workspaces to restore,
-- while a fresh Hyprland session never inherits stale state.
local saved = { active_monitor = nil, monitors = {}, specials = {}, pins = {} }
local toggling = false
local active = false

local function save_state()
  local path = state_path()
  if not path then return end
  local tmp = path .. ".tmp"
  local f = io.open(tmp, "w")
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
  for addr, mon in pairs(saved.pins) do
    f:write("pin:" .. addr .. "=" .. mon .. "\n")
  end
  f:close()
  if not os.rename(tmp, path) then os.remove(tmp) end
end

local function load_state()
  local out = { active_monitor = nil, monitors = {}, specials = {}, pins = {} }
  local path = state_path()
  if not path then return out end
  local f = io.open(path, "r")
  if not f then return out end
  for line in f:lines() do
    local k, v = line:match("^([^=]+)=(.+)$")
    if k == "active_monitor" then
      out.active_monitor = v
    elseif k and k:sub(1, 4) == "mon:" then
      out.monitors[k:sub(5)] = v
    elseif k and k:sub(1, 8) == "special:" then
      out.specials[k:sub(9)] = v
    elseif k and k:sub(1, 4) == "pin:" then
      out.pins[k:sub(5)] = v
    end
  end
  f:close()
  return out
end

local function clear_state()
  saved = { active_monitor = nil, monitors = {}, specials = {}, pins = {} }
  active = false
  local path = state_path()
  if path then os.remove(path) end
end

local function has_any_desktop_showing(mons)
  for _, m in ipairs(mons) do
    if is_desktop_ws(m.active_workspace) then return true end
  end
  return false
end

local function is_obj(v)
  local t = type(v)
  return t == "userdata" or t == "table"
end

local function window_monitor_name(w)
  if is_obj(w.monitor) and type(w.monitor.name) == "string" then
    return w.monitor.name
  end
  if is_obj(w.workspace) and is_obj(w.workspace.monitor) and type(w.workspace.monitor.name) == "string" then
    return w.workspace.monitor.name
  end
  return nil
end

local function hide_pinned_windows(managed_set, pin_map)
  local ok, wins = pcall(hl.get_windows)
  if not ok or type(wins) ~= "table" then return false end
  local hid = false
  for _, w in ipairs(wins) do
    if w.mapped and w.pinned then
      local mon = window_monitor_name(w)
      if not mon or managed_set[mon] then
        local ref = "address:" .. w.address
        if mon and pin_map then pin_map[w.address] = mon end
        hl.dispatch(hl.dsp.window.tag({ tag = "+" .. PIN_TAG, window = ref }))
        hl.dispatch(hl.dsp.window.pin({ window = ref }))
        hl.dispatch(hl.dsp.window.move({ workspace = PIN_SPECIAL, follow = false, window = ref }))
        hid = true
      end
    end
  end
  return hid
end

local function restore_pinned_windows(st, fallback_ws, only_monitors)
  local ok, wins = pcall(hl.get_windows, { tag = PIN_TAG })
  if not ok or type(wins) ~= "table" then return end
  local fallback = fallback_ws or "1"
  local pins = (st and st.pins) or {}
  local mons = (st and st.monitors) or {}
  for _, w in ipairs(wins) do
    local orig_mon = pins[w.address]
    if not only_monitors or (orig_mon and only_monitors[orig_mon]) then
      local dest = (only_monitors and orig_mon and only_monitors[orig_mon])
        or (orig_mon and mons[orig_mon])
        or fallback
      local ref = "address:" .. w.address
      hl.dispatch(hl.dsp.window.move({ workspace = dest, follow = false, window = ref }))
      if not w.pinned then
        hl.dispatch(hl.dsp.window.pin({ window = ref }))
      end
      hl.dispatch(hl.dsp.window.tag({ tag = "-" .. PIN_TAG, window = ref }))
      if pins[w.address] then pins[w.address] = nil end
    end
  end
end

-- Move any windows created on omarchy-showdesktop-* workspaces (including workspaces
-- migrated after a monitor disconnect) back onto a real workspace so nothing is stranded.
local function rescue_desktop_windows(st, fallback_ws, skip_active_desktops)
  local ok, all_ws = pcall(hl.get_workspaces)
  if not ok or type(all_ws) ~= "table" then return end
  local mons = (st and st.monitors) or {}
  local fallback = fallback_ws or "1"
  for _, ws in ipairs(all_ws) do
    if is_desktop_ws(ws) and (not skip_active_desktops or not ws.visible) then
      local mon = is_obj(ws.monitor) and ws.monitor.name or nil
      local target = (mon and mons[mon]) or fallback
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
    end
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

do
  local initial = load_state()
  if next(initial.monitors) ~= nil then
    saved = initial
    active = true
  end
end

local function restore_apps(mons)
  local st = next(saved.monitors) and saved or load_state()
  local active_target = nil
  for _, m in ipairs(mons) do
    if is_desktop_ws(m.active_workspace) then
      local target = st.monitors[m.name] or "1"
      if not active_target or m.name == st.active_monitor then
        active_target = target
      end
    end
  end

  rescue_desktop_windows(st, active_target or "1", false)

  for _, m in ipairs(mons) do
    local ws = m.active_workspace
    if is_desktop_ws(ws) then
      local target = st.monitors[m.name] or "1"
      hl.dispatch(hl.dsp.focus({ monitor = m.name }))
      hl.dispatch(hl.dsp.focus({ workspace = target }))
      -- If `target` moved to another monitor while Show Desktop was active, focusing it
      -- may leave this monitor on omarchy-showdesktop-*; switch to an unclaimed workspace.
      local ok_cur, cur_ws = pcall(hl.get_active_workspace, m.name)
      if ok_cur and is_desktop_ws(cur_ws) then
        hl.dispatch(hl.dsp.focus({ monitor = m.name }))
        hl.dispatch(hl.dsp.focus({ workspace = "empty" }))
      end

      local sp = st.specials[m.name]
      if sp and sp ~= "" and monitor_special_short(m) ~= sp then
        hl.dispatch(hl.dsp.focus({ monitor = m.name }))
        hl.dispatch(hl.dsp.workspace.toggle_special(sp))
      end
    end
  end

  local by_name = monitor_map(mons)
  if st.active_monitor and by_name[st.active_monitor] then
    pcall(function() hl.dispatch(hl.dsp.focus({ monitor = st.active_monitor })) end)
  end

  restore_pinned_windows(st, active_target or workspace_selector(hl.get_active_workspace()), nil)
  clear_state()
end

local function hide_apps(mons)
  local by_name = monitor_map(mons)
  local active_mon = hl.get_active_monitor()
  local orig_mon_name = active_mon and active_mon.name or nil
  local active_mon_name = (orig_mon_name and by_name[orig_mon_name]) and orig_mon_name or (mons[1] and mons[1].name)

  local next_saved = { active_monitor = active_mon_name, monitors = {}, specials = {}, pins = {} }
  local anything = false
  local specials_to_close = {}

  -- Detect windows and active special workspaces WITHOUT warping monitor focus.
  for _, m in ipairs(mons) do
    local ws = m.active_workspace
    next_saved.monitors[m.name] = workspace_selector(ws)
    if has_windows_on(ws) then anything = true end

    local sp_short = monitor_special_short(m)
    if sp_short then
      next_saved.specials[m.name] = sp_short
      specials_to_close[#specials_to_close + 1] = { mon = m.name, sp = sp_short }
      anything = true
    end
  end

  if hide_pinned_windows(by_name, next_saved.pins) then anything = true end
  if not anything then return end

  for _, item in ipairs(specials_to_close) do
    hl.dispatch(hl.dsp.focus({ monitor = item.mon }))
    hl.dispatch(hl.dsp.workspace.toggle_special(item.sp))
  end

  saved = next_saved
  active = true
  save_state()

  for _, m in ipairs(mons) do
    hl.dispatch(hl.dsp.focus({ monitor = m.name }))
    hl.dispatch(hl.dsp.focus({ workspace = "name:" .. desktop_ws_name(m.name) }))
  end

  if active_mon_name and (#mons > 1 or orig_mon_name ~= active_mon_name) then
    hl.dispatch(hl.dsp.focus({ monitor = active_mon_name }))
  end
end

local function reconcile_exit()
  if toggling or not active then return end
  local mons = managed_monitors()
  local st = next(saved.monitors) and saved or load_state()
  local cur_ws = hl.get_active_workspace()
  local fallback = workspace_selector(cur_ws)

  -- Rescue any windows on non-visible desktop-* workspaces right away.
  rescue_desktop_windows(st, fallback, true)

  -- For any managed monitor that left desktop-* (partial multi-monitor exit), restore its
  -- parked pinned windows onto that monitor's active workspace so they are never trapped.
  local exited = {}
  local any_exited = false
  for _, m in ipairs(mons) do
    if not is_desktop_ws(m.active_workspace) then
      exited[m.name] = workspace_selector(m.active_workspace)
      any_exited = true
    end
  end
  if any_exited then
    restore_pinned_windows(st, fallback, exited)
  end

  if has_any_desktop_showing(mons) then return end
  rescue_desktop_windows(st, fallback, false)
  restore_pinned_windows(st, fallback, nil)
  clear_state()
end

local function toggle_show_desktop()
  if toggling then return end
  toggling = true
  local ok, err = pcall(function()
    local mons = managed_monitors()
    if #mons == 0 then return end
    if has_any_desktop_showing(mons) then
      restore_apps(mons)
    else
      hide_apps(mons)
    end
  end)
  if not ok then io.stderr:write("show-desktop.lua: " .. tostring(err) .. "\n") end
  hl.timer(function()
    toggling = false
    if active then reconcile_exit() end
  end, { timeout = 80, type = "oneshot" })
end

-- If the user leaves Show Desktop another way (SUPER+1..6, clicking a workspace
-- button or jumping to an AI session in InfoDash), rescue desktop windows, restore
-- pinned windows, and drop the stale state once no monitor is on a desktop workspace.
hl.on("workspace.active", function()
  if toggling or not active then return end
  hl.timer(reconcile_exit, { timeout = 60, type = "oneshot" })
end)

hl.unbind("SUPER + D")
o.bind("SUPER + D", "Show desktop (hide/show apps)", toggle_show_desktop)
