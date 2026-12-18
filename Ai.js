.pragma library
// AI SESSIONS data: one scan script per host (run locally or over ssh) prints sections;
// build() turns them into display rows. Pure functions, unit-tested in tests/ai.test.ts.
//
// Sections: ##NOW (epoch seconds on that host), ##AGENTS (herdr agent list JSON), ##WS (herdr
// workspace list JSON), ##PROC (tab: pid, comm, etimes|etime, cwd), ##SNIP (tab: session id,
// transcript mtime, model, last assistant text).
//
// Rows of kind "herdr" come from the host's herdr server and are clickable (herdr agent focus).
// Rows of kind "proc" are agent processes herdr does not know about: shown dim, never clickable.

// The scan itself is scan.sh (POSIX sh, Linux and macOS); DashModel loads it and runs it locally or over ssh.

function sections(text) {
  var out = {}, cur = null, lines = String(text || "").split("\n")
  for (var i = 0; i < lines.length; i++) {
    var m = lines[i].match(/^##([A-Z]+)\s*$/)
    if (m) { cur = m[1]; out[cur] = []; continue }
    if (cur !== null) out[cur].push(lines[i])
  }
  return out
}
function json(lines) { try { return JSON.parse((lines || []).join("\n")) } catch (e) { return null } }

function etime(t) {                              // "123" seconds, or ps etime "[[dd-]hh:]mm:ss"
  t = String(t || "").trim()
  if (/^\d+$/.test(t)) return Number(t)
  var m = t.match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/)
  return m ? ((Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 60 + Number(m[3])) * 60 + Number(m[4]) : 0
}
function base(p) { return String(p || "").replace(/\/+$/, "").split("/").pop() }
function normCwd(p) { return String(p || "").replace(/\/+$/, "") }

// The text between the quotes of a JSON string, decoded in ONE pass so an escaped backslash stays one backslash
// (C:\\new in the transcript is C:\new, not "C:" and a line break). \n \t \r \b \f become a space; an escape that
// the 300 character cut left half written at the very end is dropped; any other escape is kept as it came.
function unescapeJson(s) {
  return s.replace(/\\(?:u([0-9a-fA-F]{4})|u[0-9a-fA-F]{0,3}$|([\s\S])|$)/g, function(m, hex, ch) {
    if (hex) return String.fromCharCode(parseInt(hex, 16))
    if (ch === undefined) return ""
    if (ch === "n" || ch === "t" || ch === "r" || ch === "b" || ch === "f") return " "
    if (ch === "\"" || ch === "\\" || ch === "/") return ch
    return m
  })
}

// Drop C0/C1 control characters and Unicode bidirectional overrides, then collapse whitespace.
// Use this on strings already decoded by JSON.parse() so literal backslashes are never double-unescaped.
function stripControl(s) {
  return String(s || "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

// Text scraped from a raw JSON string in a transcript: decode JSON escapes in one pass, drop control
// and bidirectional-override characters, collapse space, then remove the user's optional strip pattern
// from the START of what is left (anchored, as the settings say) and tidy again.
function clean(s, strip) {
  s = stripControl(unescapeJson(String(s || "")))
  if (strip) { try { s = s.replace(new RegExp("^(?:" + strip + ")"), "") } catch (e) {} }
  return s.replace(/\s+/g, " ").trim()
}
function shortModel(m) { return stripControl(String(m || "")).replace(/^claude-/, "") }

var RANK = { blocked: 0, working: 1, idle: 2, done: 3, unknown: 4 }

// opts.strip: a regular expression (string) removed from the start of each last-said snippet,
// for agents that begin every reply with a banner.
function build(text, opts) {
  var strip = opts && opts.strip ? String(opts.strip) : ""
  var sec = sections(text)
  var now = Number((sec.NOW || [])[0]) || Math.round(Date.now() / 1000)
  var agentsRaw = ((json(sec.AGENTS) || {}).result || {}).agents
  var agents = Array.isArray(agentsRaw) ? agentsRaw : []
  var wsRaw = ((json(sec.WS) || {}).result || {}).workspaces
  var wsList = Array.isArray(wsRaw) ? wsRaw : []
  var wsName = {}
  for (var w = 0; w < wsList.length; w++) if (wsList[w] && typeof wsList[w] === "object") wsName[wsList[w].workspace_id] = stripControl(wsList[w].label)

  var snip = {}
  var sl = sec.SNIP || []
  for (var s = 0; s < sl.length; s++) {
    var f = sl[s].split("\t"); if (f.length < 2 || !f[0]) continue
    snip[f[0]] = { mtime: Number(f[1]) || 0, model: stripControl(f[2] || ""), text: clean(f[3], strip) }
  }

  var rows = [], herdrKey = {}, herdrKind = {}
  for (var a = 0; a < agents.length; a++) {
    var g = agents[a]
    if (!g || typeof g !== "object") continue
    var sid = stripControl((g.agent_session && g.agent_session.value) || ""), sn = snip[sid] || {}
    var cwd = stripControl(g.cwd || g.foreground_cwd || "")
    var kind = stripControl(g.agent || "agent") || "agent"
    var key = kind + "\0" + normCwd(cwd)
    herdrKey[key] = (herdrKey[key] || 0) + 1
    herdrKind[kind] = (herdrKind[kind] || 0) + 1
    rows.push({
      kind: "herdr", paneId: stripControl(g.pane_id || ""), agent: kind, status: stripControl(g.agent_status || "unknown") || "unknown",
      ws: wsName[g.workspace_id] || base(cwd) || "?", title: stripControl(g.terminal_title_stripped || g.terminal_title),
      cwd: cwd, sid: sid, model: shortModel(sn.model), text: sn.text || "",
      activeSec: sn.mtime ? Math.max(0, now - sn.mtime) : -1
    })
  }
  rows.sort(function(x, y) {
    var rx = RANK[x.status] === undefined ? 4 : RANK[x.status], ry = RANK[y.status] === undefined ? 4 : RANK[y.status]
    if (rx !== ry) return rx - ry
    return (x.activeSec < 0 ? 1e12 : x.activeSec) - (y.activeSec < 0 ? 1e12 : y.activeSec)
  })

  // agent processes herdr does not own: match exact (provider, cwd) first, then match empty-cwd
  // rows (e.g. macOS without lsof) against remaining per-provider herdr counts.
  var procs = [], pl = sec.PROC || []
  for (var i = 0; i < pl.length; i++) {
    var p = pl[i].split("\t"); if (p.length < 3 || !/^\d+$/.test(p[0]) || String(p[2] || "").trim() === "") continue
    var pcwd = stripControl(p[3] || "")
    procs.push({ kind: "proc", provider: stripControl(p[1]), pid: Number(p[0]), cwd: pcwd, project: base(pcwd) || "?", ageSec: etime(p[2]) })
  }
  procs.sort(function(x, y) { return y.ageSec - x.ageSec })            // oldest first: herdr's sessions are the long-lived ones
  var extras = [], noCwd = []
  for (var q = 0; q < procs.length; q++) {
    if (procs[q].cwd === "") { noCwd.push(procs[q]); continue }
    var pk = procs[q].provider + "\0" + normCwd(procs[q].cwd), left = herdrKey[pk] || 0
    if (left > 0) {
      herdrKey[pk] = left - 1
      if ((herdrKind[procs[q].provider] || 0) > 0) herdrKind[procs[q].provider] -= 1
    } else extras.push(procs[q])
  }
  for (var n = 0; n < noCwd.length; n++) {
    var kl = herdrKind[noCwd[n].provider] || 0
    if (kl > 0) herdrKind[noCwd[n].provider] = kl - 1
    else extras.push(noCwd[n])
  }
  extras.sort(function(x, y) { return x.ageSec - y.ageSec })
  return rows.concat(extras)
}

// --- the shell glue DashModel runs, here so the tests can run it -----------------------------------------
// Both wrappers run a command under `timeout` when the host has it (sh -c WRAP sh <command...>).
// RUN_WRAP runs `timeout` as the top-level exec'd process around the capped pipeline so SIGTERM from
// DashModel kills the entire child process group (sh + ssh + head) cleanly with zero orphans.
// FOCUS_WRAP has no pipe: `exec` keeps the command's own exit status, which says whether herdr really focused.
var TIMEOUT = "T=; command -v timeout >/dev/null 2>&1 && T=\"timeout -k 2 15\"; "
var RUN_WRAP = TIMEOUT + "if [ -n \"$T\" ]; then exec $T sh -c '\"$@\" | head -c 1048576' sh \"$@\"; else exec sh -c '\"$@\" | head -c 1048576' sh \"$@\"; fi"
var FOCUS_WRAP = TIMEOUT + "exec $T \"$@\" >/dev/null 2>&1"

// hyprctl's window list, an empty line, a line that is only "##PS", then the process table. A window title can
// hold any text, "##PS" included (any web page sets its own title), so splitWindows cuts only at the marker on a
// line of its own: hyprctl's JSON writes a newline inside a title as \n, so a title can never make that line.
var WIN_FIND_CMD = "hyprctl clients -j; echo; echo '##PS'; ps -eo pid=,ppid=,comm=,args="
function splitWindows(text) {
  text = String(text || "")
  var i = text.indexOf("\n##PS\n")
  return i < 0 ? { clients: text, ps: "" } : { clients: text.slice(0, i), ps: text.slice(i + 6) }
}

// settings.json is shared by two instances, and each write of ours comes back as a file-changed event.
// Remember recent writes with timestamps so echoes of quick clicks are consumed cleanly and expire quickly
// (never permanently swallowing a later revert from the other instance).
function _echoText(e) { return typeof e === "string" ? e : (e && typeof e.text === "string" ? e.text : "") }
function _pruneEchoes(list, now, ttlMs) {
  var ttl = ttlMs === undefined ? 2500 : ttlMs
  var out = []
  var arr = list || []
  for (var i = 0; i < arr.length; i++) {
    var e = arr[i]
    if (typeof e === "string") { out.push(e); continue }
    if (e && typeof e.text === "string") {
      if (now === undefined || e.ts === undefined || (now - e.ts) <= ttl) out.push(e)
    }
  }
  return out
}
function echoPush(list, text, max, now) {
  var arr = _pruneEchoes(list, now)
  var out = arr.filter(function(e) { return _echoText(e) !== text })
  out.push(now === undefined ? text : { text: text, ts: now })
  return out.slice(-(max || 8))
}
function consumeEcho(list, text, now, ttlMs) {
  var pruned = _pruneEchoes(list, now, ttlMs)
  for (var i = 0; i < pruned.length; i++) {
    if (_echoText(pruned[i]) === text) return { matched: true, list: pruned.slice(i + 1) }
  }
  return { matched: false, list: pruned }
}
function isEcho(list, text, now, ttlMs) { return consumeEcho(list, text, now, ttlMs).matched }

// The panel state after one scan of `host`. A scan that fails, drops mid-stream, times out, or gets truncated
// keeps the last good rows and marks them stale, so a lost link is never mistaken for "no sessions" or "idle".
// prev: the previous state or null. errMsg: optional last stderr line from the same scan run.
// Returns { host, rows, error, ts, okTs, stale }.
function scanResult(prev, host, text, strip, now, errMsg) {
  var keep = prev && prev.host === host ? prev : null
  var raw = String(text || "")
  var complete = /^##NOW\s*$/m.test(raw) && /^##END\s*$/m.test(raw)
  if (complete) {
    var sec = sections(raw)
    var agentsStr = (sec.AGENTS || []).join("\n").trim()
    if (agentsStr === "" || json(sec.AGENTS) !== null) {
      return { host: host, rows: build(raw, { strip: strip }), error: "", ts: now, okTs: now, stale: false }
    }
  }
  var cleanErr = stripControl(errMsg || "")
  var fallback = host === "" ? "scan failed" : "ssh " + host + ": no data"
  var msg = cleanErr !== "" ? (host === "" ? cleanErr : "ssh " + host + ": " + cleanErr) : fallback
  return { host: host, rows: keep ? keep.rows : [], error: msg,
           ts: now, okTs: keep ? keep.okTs : 0, stale: !!keep && keep.okTs > 0 }
}
// The last stderr line of a failed scan replaces the generic error; rows and staleness are kept.
function scanError(cur, host, msg) {
  if (!cur || cur.error === "" || cur.host !== host) return cur
  return { host: cur.host, rows: cur.rows, error: (host === "" ? "" : "ssh " + host + ": ") + stripControl(msg), ts: cur.ts, okTs: cur.okTs, stale: cur.stale }
}

function byStatus(rows, status) {
  return status ? rows.filter(function(row) { return row.kind === "herdr" && row.status === status }) : rows
}
function working(rows) { return byStatus(rows, "working").length }

function ago(sec) {
  if (sec < 0) return ""
  if (sec < 60) return Math.round(sec) + "s"
  if (sec < 3600) return Math.round(sec / 60) + "m"
  if (sec < 86400) return Math.round(sec / 3600) + "h"
  return Math.round(sec / 86400) + "d"
}
function homeShort(p) { return String(p || "").replace(/^\/home\/[^/]+/, "~") }

// --- finding the herdr client window on THIS machine --------------------------------------------
var SSH_ARG = { "-p": 1, "-P": 1, "-i": 1, "-l": 1, "-o": 1, "-F": 1, "-J": 1, "-L": 1, "-R": 1, "-D": 1, "-b": 1, "-c": 1, "-e": 1, "-m": 1, "-O": 1, "-S": 1, "-W": 1, "-w": 1, "-B": 1, "-E": 1, "-I": 1, "-Q": 1 }
function tokens(args) { return String(args || "").split(/\s+/).filter(function(t) { return t !== "" }) }
// the host ssh connects to and what it runs there: "ssh -p 22 me@box herdr" -> { host: "box", cmd: "herdr" }
function sshTarget(args) {
  var t = tokens(args), i = 0
  if (t[0] && /(^|\/)ssh$/.test(t[0])) i = 1
  for (; i < t.length; i++) {
    if (t[i] === "--") { i++; break }
    if (t[i].charAt(0) !== "-" || t[i].length === 1) break
    if (SSH_ARG[t[i]]) { i++; continue }
    if (t[i].length > 2 && t[i].charAt(1) !== "-") {
      // Clustered short flags like "-tp 2222" or "-p2222": if an arg-taking flag is the last char, consume next token.
      for (var k = 1; k < t[i].length; k++) {
        if (SSH_ARG["-" + t[i].charAt(k)]) {
          if (k === t[i].length - 1) i++
          break
        }
      }
    }
  }
  if (i >= t.length) return null
  return { host: t[i].replace(/^[^@]*@/, ""), cmd: t.slice(i + 1).join(" ") }
}
// a herdr process that is a CLIENT (not the server). Returns { remote: <profile or ssh target or ""> } or null.
function herdrClient(args) {
  var t = tokens(args), remote = ""
  for (var i = 1; i < t.length; i++) {
    var a = t[i]
    if (a === "--machine" || a === "--remote" || a === "-m") {
      if (t[i + 1]) remote = t[++i].replace(/^[^@]*@/, "")
      continue
    }
    var eq = a.match(/^--(?:machine|remote)=(.+)$/)
    if (eq) { remote = eq[1].replace(/^[^@]*@/, ""); continue }
    var sh = a.match(/^-m(.+)$/)
    if (sh) { remote = sh[1].replace(/^[^@]*@/, ""); continue }
    if (a === "server") return null
  }
  return { remote: remote }
}

// clientsText = `hyprctl clients -j`, psText = `ps -eo pid=,ppid=,comm=,args=`. Returns the Hyprland
// window address or "". Only process evidence selects a window (a window title alone never does):
//   host === ""  a window running a herdr client for a LOCAL server;
//   host !== ""  a window running `herdr --machine/--remote <host>`, or `ssh <host>` (running herdr, or
//                a plain interactive ssh whose title herdr set to "<host>: ...").
// Ties go to the most recently focused window.
function findHerdrWindow(clientsText, psText, host) {
  var clients; try { clients = JSON.parse(clientsText) } catch (e) { return "" }
  if (!Array.isArray(clients)) return ""
  var kids = {}, info = {}, lines = String(psText || "").split("\n")
  for (var i = 0; i < lines.length; i++) {
    var m = lines[i].match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/); if (!m) continue
    info[m[1]] = { comm: m[3], args: m[4] }
    ;(kids[m[2]] = kids[m[2]] || []).push(m[1])
  }
  var pidCount = {}
  for (var c0 = 0; c0 < clients.length; c0++) {
    var w0 = clients[c0]
    if (w0 && typeof w0 === "object" && w0.mapped !== false && w0.hidden !== true) pidCount[w0.pid] = (pidCount[w0.pid] || 0) + 1
  }
  var best = "", bestScore = 0, bestFocus = 1e9
  for (var c = 0; c < clients.length; c++) {
    var cl = clients[c]
    if (!cl || typeof cl !== "object" || cl.mapped === false || cl.hidden === true) continue
    var title = String(cl.title || ""), score = 0
    var titled = host !== "" && title.indexOf(host + ":") === 0
    var queue = [String(cl.pid)], seen = 0, visited = {}
    while (queue.length && seen < 300) {
      var pid = queue.shift(); if (visited[pid]) continue
      visited[pid] = true; seen++
      var inf = info[pid]
      if (inf) {
        if (inf.comm === "herdr") {
          var hc = herdrClient(inf.args)
          if (hc) {
            if (host === "" && hc.remote === "") score = Math.max(score, 3)
            else if (host !== "" && hc.remote === host) score = Math.max(score, 3)
          }
        } else if (host !== "" && inf.comm === "ssh") {
          var st = sshTarget(inf.args)
          if (st && st.host === host && (st.cmd === "" ? titled : /(^|[\s\/])herdr(\s|$)/.test(st.cmd))) score = Math.max(score, 2)
        }
      }
      var ch = kids[pid] || []
      for (var k = 0; k < ch.length; k++) queue.push(ch[k])
    }
    // terminals that share one process (several windows, one pid) cannot be told apart by their
    // process tree; only the title can
    if (score > 0 && pidCount[cl.pid] > 1 && !titled && !(host === "" && /herdr/i.test(title))) score = 0
    var rawFocus = (cl.focusHistoryID === undefined || cl.focusHistoryID === null) ? NaN : Number(cl.focusHistoryID)
    var focus = (isNaN(rawFocus) || rawFocus < 0) ? 1e8 : rawFocus
    if (score >= 2 && (score > bestScore || (score === bestScore && focus < bestFocus))) { best = String(cl.address); bestScore = score; bestFocus = focus }
  }
  return best
}
