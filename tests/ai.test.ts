import { test, expect } from "bun:test";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const src = readFileSync(new URL("../Ai.js", import.meta.url), "utf8").replace(/^\.pragma library.*$/m, "");
const SCRIPT = readFileSync(new URL("../scan.sh", import.meta.url), "utf8");
const A: any = new Function(src + "; return { sections, build, scanResult, scanError, byStatus, working, ago, etime, homeShort, clean, stripControl, findHerdrWindow, sshTarget, herdrClient, RUN_WRAP, FOCUS_WRAP, WIN_FIND_CMD, splitWindows, echoPush, consumeEcho, isEcho };")();

test("header filters preserve pane identity and exclude unmanaged sessions", () => {
  const rows = [{kind:"herdr",status:"blocked",paneId:"a"}, {kind:"proc",status:"blocked"}, {kind:"herdr",status:"working",paneId:"b"}];
  expect(A.byStatus(rows, "blocked")).toEqual([rows[0]]);
  expect(A.byStatus(rows, "working")).toEqual([rows[2]]);
  expect(A.byStatus(rows, "")).toBe(rows);
  expect(A.byStatus([], "working")).toEqual([]);
});

const agent = (o: any) => ({ agent: "claude", agent_status: "idle", cwd: "/p/a", pane_id: "w1:p1", workspace_id: "w1", terminal_title_stripped: "T", agent_session: { value: "id1" }, ...o });
const scan = (agents: any[], ws: any[], proc = "", snip = "") =>
  `##NOW\n1000\n##AGENTS\n${JSON.stringify({ result: { agents } })}\n##WS\n${JSON.stringify({ result: { workspaces: ws } })}\n##PROC\n${proc}\n##SNIP\n${snip}\n##END\n`;

test("herdr agents become clickable rows with workspace, title, status and last activity", () => {
  const rows = A.build(scan([agent({ agent_status: "working", terminal_title_stripped: "Fix the picker", agent_session: { value: "s1" } })],
    [{ workspace_id: "w1", label: "project-x" }], "", "s1\t940\tclaude-opus-5-5\tDone, the strip is even now."));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ kind: "herdr", paneId: "w1:p1", ws: "project-x", title: "Fix the picker", status: "working", model: "opus-5-5", activeSec: 60 });
  expect(rows[0].text).toBe("Done, the strip is even now.");
});
test("blocked first, then working, then by most recent activity", () => {
  const rows = A.build(scan([
    agent({ pane_id: "p1", agent_status: "idle", agent_session: { value: "a" } }),
    agent({ pane_id: "p2", agent_status: "working", agent_session: { value: "b" } }),
    agent({ pane_id: "p3", agent_status: "blocked", agent_session: { value: "c" } }),
    agent({ pane_id: "p4", agent_status: "idle", agent_session: { value: "d" } })], [], "", "a\t100\t\t\nd\t900\t\t"));
  expect(rows.map((r: any) => r.paneId)).toEqual(["p3", "p2", "p4", "p1"]);
});
test("processes herdr does not own appear as non-herdr extras, per agent and folder", () => {
  const rows = A.build(scan([agent({ cwd: "/p/a" })], [], "11\tclaude\t500\t/p/a\n12\tclaude\t100\t/p/a\n13\tcodex\t50\t/p/b\n14\tcodex\t60\t/p/a"));
  expect(rows.filter((r: any) => r.kind === "herdr")).toHaveLength(1);
  expect(rows.filter((r: any) => r.kind === "proc").map((r: any) => r.pid).sort()).toEqual([12, 13, 14]);   // a codex in the same folder is NOT swallowed by herdr's claude
});
test("a trailing slash in the folder does not split one agent into two rows", () => {
  const rows = A.build(scan([agent({ cwd: "/p/a/" })], [], "11\tclaude\t500\t/p/a"));
  expect(rows).toHaveLength(1);
});
test("works with no herdr at all: every process is a dim row", () => {
  const rows = A.build("##NOW\n1\n##AGENTS\n\n##WS\n\n##PROC\n7\tclaude\t2-03:04:05\t/x/y\n##SNIP\n");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ kind: "proc", pid: 7, project: "y", ageSec: (2 * 24 + 3) * 3600 + 4 * 60 + 5 });
});
test("junk, empty and null entries never throw", () => {
  expect(A.build("")).toEqual([]);
  expect(A.build("##AGENTS\nnot json\n##PROC\ngarbage")).toEqual([]);
  expect(A.build(`##NOW\n1\n##AGENTS\n{"result":{"agents":[null,5,"x",{"pane_id":"p"}]}}\n##WS\n{"result":{"workspaces":[null,3]}}\n##PROC\n##SNIP\n`)).toHaveLength(1);
  expect(A.build(`##AGENTS\n{"result":{"agents":"nope"}}\n##WS\n{"result":{"workspaces":{"a":1}}}\n`)).toEqual([]);
});
test("helpers", () => {
  expect(A.ago(30)).toBe("30s"); expect(A.ago(7200)).toBe("2h"); expect(A.ago(-1)).toBe("");
  expect(A.homeShort("/home/alice/x/y")).toBe("~/x/y");
  expect(A.working(A.build(scan([agent({ agent_status: "working" }), agent({ pane_id: "q", agent_status: "idle" })], [])))).toBe(1);
});
test("a command that prints no trailing newline cannot swallow the next section header", () => {
  const txt = "##NOW\n1\n##AGENTS\n\n##WS\n{\"result\":{\"workspaces\":[]}}\n##PROC\n7\tclaude\t5\t/a/b\n##SNIP\n";
  expect(A.build(txt).map((r: any) => r.pid)).toEqual([7]);
  expect(SCRIPT).toContain("herdr workspace list 2>/dev/null; echo");
});
test("snippets: JSON escapes decoded, control and bidi characters removed, optional strip pattern applied", () => {
  expect(A.clean("He said \\\"hi\\\" there\\nand \\u00e9")).toBe("He said \"hi\" there and é");
  expect(A.clean("abc\u202edef\u0007ghi")).toBe("abc def ghi");
  expect(A.clean("BANNER v1 ==== Real content", "^BANNER[^=]*=+\\s*")).toBe("Real content");
  expect(A.clean("text", "(unclosed")).toBe("text");                       // a bad pattern is ignored, never thrown
});

// ---- the real scan script, against a fake HOME and a stub herdr, so SNIP, quoting and the cache are exercised
function withFakeHost(fn: (env: any, home: string) => void) {
  const home = mkdtempSync(join(tmpdir(), "infodash-test-"));
  try {
    mkdirSync(join(home, "bin")); mkdirSync(join(home, ".claude/projects/-proj"), { recursive: true });
    const agents = { result: { agents: [{ agent: "claude", agent_status: "idle", cwd: "/p/a", pane_id: "w1:p1", workspace_id: "w1", terminal_title_stripped: "T", agent_session: { value: "11111111-aaaa" } }] } };
    writeFileSync(join(home, "agents.json"), JSON.stringify(agents));
    writeFileSync(join(home, "bin/herdr"), `#!/bin/sh\ncase "$1 $2" in "agent list") cat ${home}/agents.json;; "workspace list") printf '{"result":{"workspaces":[{"workspace_id":"w1","label":"proj"}]}}';; esac\n`);
    chmodSync(join(home, "bin/herdr"), 0o755);
    const line = JSON.stringify({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: 'He said "hi" there and more words' }] } });
    writeFileSync(join(home, ".claude/projects/-proj/11111111-aaaa.jsonl"), line + "\n");
    fn({ ...process.env, HOME: home, PATH: `${home}/bin:${process.env.PATH}` }, home);
  } finally { rmSync(home, { recursive: true, force: true }); }
}
test("scan script: every section, escaped quotes survive, model found, cache written and reused", () => {
  withFakeHost((env, home) => {
    const run = () => execFileSync("sh", ["-c", SCRIPT], { encoding: "utf8", env, timeout: 20000 });
    const out = run();
    for (const s of ["##NOW", "##AGENTS", "##WS", "##PROC", "##SNIP", "##END"]) expect(out).toContain(s);
    const rows = A.build(out);
    const r = rows.find((x: any) => x.kind === "herdr");
    expect(r.ws).toBe("proj");
    expect(r.model).toBe("sonnet-5-5");
    expect(r.text).toBe('He said "hi" there and more words');          // the sed cut this at the first escaped quote before
    expect(readFileSync(join(home, ".cache/infodash/11111111-aaaa"), "utf8")).toContain("sonnet-5-5");
    writeFileSync(join(home, ".cache/infodash/11111111-aaaa"), readFileSync(join(home, ".cache/infodash/11111111-aaaa"), "utf8").replace("He said", "CACHED"));
    expect(run()).toContain("CACHED");                                    // same mtime: the cached line is reused, not recomputed
  });
});
test("scan script survives a missing herdr and a missing transcript dir", () => {
  const home = mkdtempSync(join(tmpdir(), "infodash-test-"));
  try {
    const out = execFileSync("sh", ["-c", SCRIPT], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home }, timeout: 20000 });
    for (const s of ["##NOW", "##AGENTS", "##WS", "##PROC", "##SNIP", "##END"]) expect(out).toContain(s);
    expect(Array.isArray(A.build(out))).toBe(true);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

// ---- finding the herdr client window
const clients = (list: any[]) => JSON.stringify(list.map((c, i) => ({ address: "0x" + (100 + i), pid: 1000 + i * 10, title: "", class: "kitty", mapped: true, hidden: false, focusHistoryID: i, ...c })));
const ps = (rows: string[]) => rows.join("\n");

test("remote host: a window running ssh to that host whose title herdr set to 'host: <workspace>'", () => {
  const cl = clients([{ title: "Brave", class: "brave" }, { title: "build: infodash", pid: 2000, address: "0xAA" }]);
  expect(A.findHerdrWindow(cl, ps(["2000 1 kitty kitty", "2001 2000 bash bash --posix", "2002 2001 ssh ssh build"]), "build")).toBe("0xAA");
});
test("remote host: ssh running herdr, or herdr --machine, needs no title", () => {
  const cl = clients([{ title: "~", pid: 3000, address: "0xBB" }, { title: "~", pid: 3100, address: "0xCC" }]);
  const p = ps(["3000 1 kitty kitty", "3001 3000 ssh ssh -t me@build herdr", "3100 1 kitty kitty", "3101 3100 herdr herdr --machine build"]);
  expect(A.findHerdrWindow(cl, p, "build")).toBe("0xCC");               // a herdr client for that machine is stronger evidence than ssh
  expect(A.findHerdrWindow(cl, ps(["3000 1 kitty kitty", "3001 3000 ssh ssh -t me@build herdr"]), "build")).toBe("0xBB");
  const tie = clients([{ title: "~", pid: 3000, address: "0xBB", focusHistoryID: 5 }, { title: "~", pid: 3100, address: "0xCC", focusHistoryID: 1 }]);
  expect(A.findHerdrWindow(tie, ps(["3000 1 kitty kitty", "3001 3000 ssh ssh build herdr", "3100 1 kitty kitty", "3101 3100 ssh ssh build herdr"]), "build")).toBe("0xCC");   // equal evidence: most recently focused
});
test("a plain interactive ssh shell with an unrelated title is NOT a herdr window", () => {
  const cl = clients([{ title: "~", pid: 3000, address: "0xBB" }]);
  expect(A.findHerdrWindow(cl, ps(["3000 1 kitty kitty", "3001 3000 ssh ssh build"]), "build")).toBe("");
});
test("a title alone never selects a window (a web page can set any title)", () => {
  const cl = clients([{ title: "build: pwned - Brave", pid: 6000, address: "0xDD", class: "brave" }]);
  expect(A.findHerdrWindow(cl, ps(["6000 1 brave brave"]), "build")).toBe("");
});
test("never picks another host, a lookalike host name, or an ssh whose host only appears as a later word", () => {
  const cl = clients([{ title: "workstation: x", pid: 4000, address: "0xCC" }, { title: "build: y", pid: 4100, address: "0xDD" }, { title: "z", pid: 4200, address: "0xEE" }]);
  const p = ps(["4000 1 kitty kitty", "4001 4000 ssh ssh workstation", "4100 1 kitty kitty", "4101 4100 ssh ssh buildx", "4102 4100 ssh ssh my-build", "4200 1 kitty kitty", "4201 4200 ssh ssh workstation tail -f build"]);
  expect(A.findHerdrWindow(cl, p, "build")).toBe("");
});
test("local herdr: a client, not the server, and not a client attached to a remote machine", () => {
  const cl = clients([{ title: "~", pid: 5000, address: "0xEE" }, { title: "x", pid: 5100, address: "0xFF" }, { title: "y", pid: 5200, address: "0x11" }]);
  const p = ps(["5000 1 kitty kitty", "5001 5000 herdr herdr", "5100 1 kitty kitty", "5101 5100 herdr herdr server", "5200 1 kitty kitty", "5201 5200 herdr herdr --machine build"]);
  expect(A.findHerdrWindow(cl, p, "")).toBe("0xEE");
  expect(A.findHerdrWindow(cl, ps(["5200 1 kitty kitty", "5201 5200 herdr herdr --machine build"]), "")).toBe("");
});
test("hidden and unmapped windows are skipped; windows sharing one process need a title", () => {
  const p = ps(["7000 1 term term", "7001 7000 herdr herdr"]);
  expect(A.findHerdrWindow(clients([{ pid: 7000, address: "0xA1", hidden: true }]), p, "")).toBe("");
  expect(A.findHerdrWindow(clients([{ pid: 7000, address: "0xA2", mapped: false }]), p, "")).toBe("");
  expect(A.findHerdrWindow(clients([{ pid: 7000, address: "0xA3", title: "shell" }, { pid: 7000, address: "0xA4", title: "herdr" }]), p, "")).toBe("0xA4");
  // a hidden sibling sharing the same pid must not inflate pidCount and reject the sole visible window
  expect(A.findHerdrWindow(clients([{ pid: 7000, address: "0xA5", title: "~", hidden: true }, { pid: 7000, address: "0xA6", title: "~" }]), p, "")).toBe("0xA6");
});
test("findHerdrWindow handles focusHistoryID -1, --machine=host, host named server, clustered ssh flags, and path-qualified herdr", () => {
  const pTie = ps(["3000 1 kitty kitty", "3001 3000 herdr herdr", "3100 1 kitty kitty", "3101 3100 herdr herdr"]);
  const clTie = clients([{ pid: 3000, address: "0x10", focusHistoryID: -1 }, { pid: 3100, address: "0x20", focusHistoryID: 0 }]);
  expect(A.findHerdrWindow(clTie, pTie, "")).toBe("0x20");                               // active window (0) beats never-focused (-1)
  expect(A.herdrClient("herdr --machine=build")).toEqual({ remote: "build" });
  expect(A.herdrClient("herdr --remote=me@build")).toEqual({ remote: "build" });
  expect(A.herdrClient("herdr -mbuild")).toEqual({ remote: "build" });
  expect(A.herdrClient("herdr --machine server")).toEqual({ remote: "server" });          // host literally named "server" is not the server subcommand
  expect(A.herdrClient("herdr server")).toBeNull();
  const clEq = clients([{ pid: 3200, address: "0x30", title: "~" }]);
  expect(A.findHerdrWindow(clEq, ps(["3200 1 kitty kitty", "3201 3200 herdr herdr --machine=build"]), "")).toBe("");
  expect(A.findHerdrWindow(clEq, ps(["3200 1 kitty kitty", "3201 3200 herdr herdr --machine=build"]), "build")).toBe("0x30");
  expect(A.findHerdrWindow(clEq, ps(["3200 1 kitty kitty", "3201 3200 ssh ssh -tp 2222 build /usr/bin/herdr"]), "build")).toBe("0x30");
});
test("no window, junk input and empty lists return an empty address", () => {
  expect(A.findHerdrWindow("[]", "", "build")).toBe("");
  expect(A.findHerdrWindow("not json", "", "")).toBe("");
  expect(A.findHerdrWindow("null", "", "")).toBe("");
  expect(A.findHerdrWindow(clients([{ title: "x" }]), "garbage", "")).toBe("");
});
test("sshTarget parses options, clustered flags, -P, user@host and the remote command", () => {
  expect(A.sshTarget("ssh build")).toEqual({ host: "build", cmd: "" });
  expect(A.sshTarget("ssh -p 2222 -i /k me@box herdr --x")).toEqual({ host: "box", cmd: "herdr --x" });
  expect(A.sshTarget("ssh -tp 2222 me@box herdr")).toEqual({ host: "box", cmd: "herdr" });
  expect(A.sshTarget("ssh -p2222 -P tag box ls")).toEqual({ host: "box", cmd: "ls" });
  expect(A.sshTarget("ssh -o BatchMode=yes -- box ls")).toEqual({ host: "box", cmd: "ls" });
  expect(A.sshTarget("ssh")).toBeNull();
});

// ---- a dropped link must never look like "no sessions" or "idle" -------------------------------
const GOOD = "##NOW\n1000\n##AGENTS\n" + JSON.stringify({ result: { agents: [{ pane_id: "p1", agent: "claude", agent_status: "working", cwd: "/w/a", workspace_id: "w1", terminal_title: "T" }] } }) + "\n##WS\n" + JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "alpha" }] } }) + "\n##PROC\n##SNIP\n##END\n";

test("a good scan is live, not stale", () => {
  const r = A.scanResult(null, "box", GOOD, "", 5000);
  expect(r.stale).toBe(false);
  expect(r.error).toBe("");
  expect(r.okTs).toBe(5000);
  expect(r.rows.length).toBe(1);
  expect(r.rows[0].status).toBe("working");
});
test("a failed scan after a good one keeps the rows and marks them stale", () => {
  const ok = A.scanResult(null, "box", GOOD, "", 5000);
  const bad = A.scanResult(ok, "box", "", "", 9000);
  expect(bad.stale).toBe(true);
  expect(bad.rows).toEqual(ok.rows);
  expect(bad.okTs).toBe(5000);
  expect(bad.ts).toBe(9000);
  expect(bad.error).toBe("ssh box: no data");
  // still failing: still stale, okTs does not move
  const bad2 = A.scanResult(bad, "box", "garbage", "", 14000);
  expect(bad2.stale).toBe(true);
  expect(bad2.okTs).toBe(5000);
  expect(bad2.rows.length).toBe(1);
});
test("the next good scan clears the stale state", () => {
  const ok = A.scanResult(null, "box", GOOD, "", 5000);
  const bad = A.scanResult(ok, "box", "", "", 9000);
  const back = A.scanResult(bad, "box", GOOD, "", 20000);
  expect(back.stale).toBe(false);
  expect(back.error).toBe("");
  expect(back.okTs).toBe(20000);
});
test("a failure with nothing seen yet is an error, not stale rows", () => {
  const r = A.scanResult(null, "box", "", "", 1);
  expect(r.stale).toBe(false);
  expect(r.rows).toEqual([]);
  expect(r.error).toBe("ssh box: no data");
  expect(A.scanResult(null, "", "", "", 1).error).toBe("scan failed");
});
test("rows from another host are never carried over", () => {
  const ok = A.scanResult(null, "one", GOOD, "", 5000);
  const r = A.scanResult(ok, "two", "", "", 9000);
  expect(r.rows).toEqual([]);
  expect(r.stale).toBe(false);
});
test("the stderr line replaces the error text but keeps rows and staleness, and rejects mismatched host", () => {
  const ok = A.scanResult(null, "box", GOOD, "", 5000);
  const bad = A.scanResult(ok, "box", "", "", 9000);
  const e = A.scanError(bad, "box", "Connection timed out");
  expect(e.error).toBe("ssh box: Connection timed out");
  expect(e.stale).toBe(true);
  expect(e.rows).toEqual(ok.rows);
  expect(e.okTs).toBe(5000);
  expect(A.scanError(ok, "box", "noise")).toBe(ok);     // a good scan has no error to replace
  expect(A.scanError(bad, "other", "wrong host")).toBe(bad);
  expect(A.scanError(null, "box", "x")).toBeNull();
  // passing errMsg directly to scanResult (atomic stdout+stderr finalize) carries the real ssh error immediately
  const direct = A.scanResult(ok, "box", "", "", 9500, "Permission denied (publickey).");
  expect(direct.stale).toBe(true);
  expect(direct.rows).toEqual(ok.rows);
  expect(direct.error).toBe("ssh box: Permission denied (publickey).");
});
test("mid-scan drop, timeout, or truncated JSON keeps live rows stale instead of wiping them", () => {
  const ok = A.scanResult(null, "box", GOOD, "", 5000);
  const dropped = A.scanResult(ok, "box", "##NOW\n1000\n##AGENTS\n{\"result\":", "", 9000);
  expect(dropped.stale).toBe(true);
  expect(dropped.rows).toEqual(ok.rows);
  expect(dropped.error).toBe("ssh box: no data");
  // even if ##END somehow arrived, corrupt non-empty ##AGENTS JSON must still mark stale
  const corrupt = A.scanResult(ok, "box", "##NOW\n1000\n##AGENTS\n{broken\n##END\n", "", 9500);
  expect(corrupt.stale).toBe(true);
  expect(corrupt.rows).toEqual(ok.rows);
});
test("terminal_title keeps literal backslashes, remote fields strip bidi/control, and empty-cwd procs dedup against herdr", () => {
  const rows = A.build(scan(
    [agent({ terminal_title_stripped: "Fix C:\\new\\test and \\u0041", agent: "claude\u202e", agent_status: "working\n", cwd: "/p/a" })],
    [{ workspace_id: "w1", label: "ws\u202ename\t1" }],
    "11\tclaude\t500\t\n12\tclaude\t\t/p/b\n13\tclaude\t100\t"
  ));
  expect(rows.filter((r: any) => r.kind === "herdr")).toHaveLength(1);
  expect(rows[0].title).toBe("Fix C:\\new\\test and \\u0041");
  expect(rows[0].ws).toBe("ws name 1");
  expect(rows[0].agent).toBe("claude");
  expect(rows[0].status).toBe("working");
  // pid 11 (empty cwd) matches the 1 herdr claude; pid 12 (empty etime) is skipped; only pid 13 remains extra
  expect(rows.filter((r: any) => r.kind === "proc").map((r: any) => r.pid)).toEqual([13]);
});


// ---- snippet decoding: one pass, the same answer JSON.parse would give
const BS = "\\";
test("an escaped backslash stays ONE backslash: C:\\new is not 'C:' and a line break, \\u0041 typed in text is not 'A'", () => {
  expect(A.clean("C:" + BS + BS + "new and a" + BS + BS + "nb")).toBe("C:" + BS + "new and a" + BS + "nb");
  expect(A.clean("type " + BS + BS + "u0041 here")).toBe("type " + BS + "u0041 here");
});
test("\\r \\b \\f become space, \\/ is a slash, a surrogate pair is one emoji", () => {
  expect(A.clean("l1" + BS + "r" + BS + "nl2" + BS + "bX" + BS + "fY" + BS + "/Z")).toBe("l1 l2 X Y/Z");
  expect(A.clean("emoji " + BS + "ud83d" + BS + "ude00 ok")).toBe("emoji \u{1F600} ok");
});
test("an escape the 300 character cut left half written is dropped, not shown", () => {
  expect(A.clean("ends with " + BS)).toBe("ends with");
  expect(A.clean("half " + BS + "u12")).toBe("half");
  expect(A.clean("bad " + BS + "u12zz tail")).toBe("bad " + BS + "u12zz tail");        // not at the end: kept as it came
});
test("fuzz: clean() of any JSON-encoded text equals the text, controls turned to space and space collapsed", () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const alphabet = ["a", "b", "n", "u", "0", "9", "f", " ", "\\", "\"", "/", "\n", "\t", "\r", "\b", "\f", "\u0001", "\u00e9", "\u202e", "\ud83d\ude00", "{", "}"];
  const norm = (x: string) => x.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3000; i++) {
    let x = ""; for (let k = Math.floor(rnd() * 30); k > 0; k--) x += alphabet[Math.floor(rnd() * alphabet.length)];
    const enc = JSON.stringify(x).slice(1, -1);
    expect(A.clean(enc)).toBe(norm(x));
  }
});
test("the strip pattern is removed from the START only, as the settings say", () => {
  expect(A.clean("hello Banner world", "Banner")).toBe("hello Banner world");
  expect(A.clean("Banner hello Banner", "Banner")).toBe("hello Banner");
  expect(A.clean("   [x]  hello", "\\[x\\]\\s*")).toBe("hello");                         // leading blanks do not hide the banner
});

// ---- the sh -c wrappers, run for real
const sh = (wrap: string, ...cmd: string[]) => spawnSync("sh", ["-c", wrap, "sh", ...cmd], { encoding: "utf8", timeout: 20000 });
test("FOCUS_WRAP hands back the command's OWN exit status: a failed herdr focus is not a success", () => {
  expect(sh(A.FOCUS_WRAP, "true").status).toBe(0);
  expect(sh(A.FOCUS_WRAP, "false").status).toBe(1);
  expect(sh(A.FOCUS_WRAP, "sh", "-c", "exit 3").status).toBe(3);
  expect(sh(A.FOCUS_WRAP, "no-such-command-xyz").status).not.toBe(0);
  expect(sh(A.FOCUS_WRAP, "sh", "-c", "echo noise; echo more >&2").stdout).toBe("");  // nothing leaks into the model
});
test("RUN_WRAP caps what a command may print at 1 MiB", () => {
  const r = sh(A.RUN_WRAP, "sh", "-c", "head -c 3000000 /dev/zero | tr '\\0' x");
  expect(r.stdout.length).toBe(1048576);
});
test("RUN_WRAP gives a command that is not there no output and does not hang", () => {
  const r = sh(A.RUN_WRAP, "no-such-command-xyz");
  expect(r.stdout).toBe("");
});

// ---- window finding: the marker line, with fake hyprctl and ps
function withFakeDesktop(title: string, fn: (out: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "infodash-win-"));
  try {
    writeFileSync(join(dir, "clients.json"), JSON.stringify([{ address: "0xabc", pid: 100, title, mapped: true, hidden: false, focusHistoryID: 0 }], null, 2));
    writeFileSync(join(dir, "hyprctl"), `#!/bin/sh\ncat ${dir}/clients.json\n`);
    writeFileSync(join(dir, "ps"), "#!/bin/sh\nprintf '  100     1 kitty          kitty\\n  101   100 herdr          herdr\\n'\n");
    chmodSync(join(dir, "hyprctl"), 0o755); chmodSync(join(dir, "ps"), 0o755);
    fn(execFileSync("sh", ["-c", A.WIN_FIND_CMD], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
test("a window title that contains ##PS cannot break click-to-jump", () => {
  for (const title of ["plain title", "notes ##PS draft", "##PS", "a\n##PS\nb"]) {       // the last one is JSON-escaped by hyprctl, never a real line
    withFakeDesktop(title, (out) => {
      const w = A.splitWindows(out);
      expect(A.findHerdrWindow(w.clients, w.ps, "")).toBe("0xabc");
    });
  }
});
test("splitWindows with no marker, empty text or only the marker never throws", () => {
  expect(A.splitWindows("[]")).toEqual({ clients: "[]", ps: "" });
  expect(A.splitWindows("")).toEqual({ clients: "", ps: "" });
  expect(A.splitWindows("\n##PS\n  1 0 init init\n")).toEqual({ clients: "", ps: "  1 0 init init\n" });
  expect(A.findHerdrWindow(A.splitWindows("").clients, "", "")).toBe("");
});

// ---- settings echoes
test("the echo of an OLDER write is recognised, consumed on match, and expires by TTL so later reverts are applied", () => {
  let l: any[] = []; l = A.echoPush(l, "t1", 8, 1000); l = A.echoPush(l, "t2", 8, 1010);
  expect(A.isEcho(l, "t1", 1020)).toBe(true); expect(A.isEcho(l, "t2", 1020)).toBe(true); expect(A.isEcho(l, "other", 1020)).toBe(false);
  // consuming t2 (the newest write) clears both t1 and t2 so a later external revert to t1 is NOT swallowed
  const c2 = A.consumeEcho(l, "t2", 1020, 2500);
  expect(c2.matched).toBe(true);
  expect(c2.list).toEqual([]);
  expect(A.consumeEcho(c2.list, "t1", 1030, 2500).matched).toBe(false);
  // even if unconsumed, echoes expire after TTL
  expect(A.consumeEcho(l, "t1", 5000, 2500)).toEqual({ matched: false, list: [] });
  expect(A.echoPush(["a", "b"], "a")).toEqual(["b", "a"]);                                // a repeat moves to the end, never doubles
  let plain: any[] = [];
  for (let i = 0; i < 20; i++) plain = A.echoPush(plain, "w" + i);
  expect(plain).toHaveLength(8); expect(A.isEcho(plain, "w0")).toBe(false);               // only the last eight are kept
  expect(A.isEcho(undefined, "x")).toBe(false);
});
