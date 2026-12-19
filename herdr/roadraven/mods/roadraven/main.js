// RoadRaven panel: the Claude Code pane (plugins/roadraven-hud) inside Herdr. The roadmap open in
// RoadRaven, its active work, UAT and backlog, beside the agents Herdr runs, with the pane's buttons:
// Pass / Fail and Send, Run, Next, Show in app. One kept-open socket to RoadRaven's Event API; the
// rules are in model.js, the rows in draw.js; this file talks to RoadRaven and Herdr and holds state.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, InputState, ScrollHandle } from "gpui-base";
import { WebSocket } from "websocket";
import { agents, terminals, panes, spaces, run, props, home, appHome, exec, readTextFile, checking, window, settings, nextCommand, hc, notify, fonts, knownAgents, layout, theme } from "herdr";
import * as M from "./model.js";
import { drawRow, full, header, toggle } from "./draw.js";

const POLL_MS = 5000;
const REPLY_MS = 10000;
const HELLO = JSON.stringify({ type: "hello", source: "herdr-roadraven" });
// The pane's words for why there is nothing to draw (hooks/roadmap.ts CONN).
const CONN = {
  connecting: { text: "Connecting to RoadRaven…", ink: "tertiary" },
  offline: { text: "RoadRaven isn't running. Start the app and the pane reconnects on its own.", ink: "blocked" },
  noFile: { text: "Open a roadmap in RoadRaven.", ink: "accent" },
  other: { text: "Can't reach RoadRaven", ink: "blocked" },
};
const ERROR_KIND = { no_file_loaded: "noFile" };
// Failures that mean RoadRaven is gone: these retry after 5 s, then every 30 s.
const GONE = new Set(["offline", "lost"]);

const sleep = (cx, ms) => new Promise((r) => cx.timer.after(ms, () => r()));

class Failure extends Error {
  constructor(kind, message, code) {
    super(message ?? kind);
    this.kind = kind;
    this.code = code;
  }
}

const toast = (title, level = "info") => notify({ title, level });

export default class RoadRavenPanel extends View {
  init(_props, cx) {
    this.state = "connecting";
    this.pending = new Map();
    this.seq = 0;
    this.fails = 0;
    this.sock = null;
    this.roadmap = null;
    this.key = null;
    this.P = M.AMBER;
    this.font = null;
    this.known = null;
    this.ui = { decided: {}, notesOpen: {}, backlogOpen: false, confirmId: "", starting: {}, sending: false, lastSent: null, chosen: null };
    this.itemText = {};
    this.inputs = new Map();
    // Each copy's own props (init's first argument is undefined in Herdr 0.1.21).
    this.role = M.roleOf(props());
    if (checking()) return;
    // The button in the tab row only draws: no socket, no polling, no file read.
    if (this.role === "toggle") return;
    this.scroll = ScrollHandle.new();
    this.batchInput = this.field("uat-note", "Note for the orchestrator (optional)", "", () => null);
    cx.spawn(async (cx) => this.run(cx));
    // "roadraven.<command>" (keys.json, or herdr-app do) presses what a click would.
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand(), cx);
        cx.notify();
      }
    });
  }

  async close(_cx) {
    this.closed = true;
    const sock = this.sock;
    this.sock = null;
    if (sock) await sock.close().catch(() => null);
  }

  // A text field kept on the panel (InputState lives across renders).
  field(id, placeholder, value, onChange) {
    const st = InputState.new({ placeholder, value });
    st.on("change", () => onChange(st.value()));
    st.on("focus", (_e, cx) => { this.typing = id; cx.notify(); });
    st.on("blur", (_e, cx) => { if (this.typing === id) this.typing = null; cx.notify(); });
    return st;
  }

  // --- talking to RoadRaven ---------------------------------------------------------------------

  async dataDir() {
    const own = props()?.dataDir;
    if (typeof own === "string" && own) return own.replace(/\\/g, "/");
    const platform = window()?.platform ?? "windows";
    let xdg = "";
    if (platform === "linux") xdg = (await exec("sh", ["-c", 'printf %s "$XDG_CONFIG_HOME"']).catch(() => null))?.stdout ?? "";
    return M.dataDirPath(platform, home().replace(/\\/g, "/"), xdg);
  }

  async connect(cx) {
    const raw = await readTextFile(`${await this.dataDir()}/event-api.json`);
    if (raw == null) throw new Failure("offline");
    let url;
    try {
      url = JSON.parse(raw).url;
    } catch {
      throw new Failure("offline");
    }
    const sock = await WebSocket.connect(String(url)).catch(() => null);
    if (!sock) throw new Failure(this.roadmap ? "lost" : "offline");
    this.sock = sock;
    await sock.write(HELLO);
    cx.spawn(async () => this.listen(sock));
  }

  async listen(sock) {
    for (;;) {
      const raw = await sock.read().catch(() => null);
      if (raw == null) break;
      let msg = null;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        continue;
      }
      const done = msg?.type === "response" ? this.pending.get(msg.id) : null;
      if (done) done(msg);
    }
    if (this.sock === sock) this.sock = null;
    for (const done of this.pending.values()) done(null);
  }

  async ask(cx, method, params = {}) {
    if (!this.sock) await this.connect(cx);
    const sock = this.sock;
    const id = `herdr-rr-${++this.seq}`;
    const reply = new Promise((r) => this.pending.set(id, r));
    const sent = await sock.write(JSON.stringify({ type: "request", id, method, params })).then(() => true, () => false);
    const msg = sent ? await Promise.race([reply, sleep(cx, REPLY_MS).then(() => undefined)]) : null;
    this.pending.delete(id);
    if (msg === null) throw new Failure("lost", "the connection to RoadRaven closed");
    if (msg === undefined) throw new Failure("other", `${method} took longer than ${REPLY_MS / 1000} s`);
    if (msg.error) throw new Failure(ERROR_KIND[msg.error.code] ?? "other", msg.error.message, msg.error.code);
    return msg.result;
  }

  // The tree and its statuses, read now.
  async fresh(cx) {
    const r = await this.ask(cx, "getRoadmap");
    const sc = await this.ask(cx, "getStatusConfig");
    const statuses = Array.isArray(sc?.statusConfig) ? sc.statusConfig : [];
    return { r, statuses, items: M.flatten(r.schema?.nodes ?? [], statuses) };
  }

  // One read; true when the roadmap changed since the last one.
  async poll(cx) {
    const asked = Date.now();
    const r = await this.ask(cx, "getRoadmap");
    const key = `${r.filePath ?? "untitled"}#${r.revision}`;
    if (key === this.key && this.roadmap) return false;
    const sc = await this.ask(cx, "getStatusConfig");
    this.roadmap = r.schema;
    this.filePath = r.filePath;
    this.statusConfig = Array.isArray(sc?.statusConfig) ? sc.statusConfig : [];
    this.key = key;
    this.asked = asked;
    this.announceUat();
    return true;
  }

  // The pane's toast for UAT that became ready; what is ready when the panel starts is taken as seen.
  announceUat() {
    const ready = M.flatten(this.roadmap?.nodes ?? [], this.statusConfig).filter(M.isReadyUat);
    const fresh = this.seenUat ? ready.filter((n) => !this.seenUat.has(n.id)) : [];
    if (fresh.length) toast(M.uatToast(fresh));
    this.seenUat = new Set(ready.map((n) => n.id));
  }

  // The theme: the app's (follow-app, re-read every poll) or the one the theme prop names; the mod's
  // copy of a built-in theme, else the person's own in RoadRaven's themes folder, else Amber.
  async syncTheme() {
    const choice = String(props()?.theme ?? "follow-app");
    const dir = await this.dataDir();
    const id = choice === "follow-app" ? M.themeIdOf((await readTextFile(`${dir}/settings.json`).catch(() => null)) ?? "{}") : choice;
    if (!id) return false;
    let file = null;
    for (const path of M.themePaths(`${appHome().replace(/\\/g, "/")}/mods/roadraven`, dir, id)) {
      try {
        file = JSON.parse(await readTextFile(path));
        M.toPalette(file);
        break;
      } catch {
        file = null; // not this file: try the next one
      }
    }
    const P = file ? M.toPalette(file) : M.AMBER;
    const font = M.pickFont(file ?? { meta: { description: "monospace UI" }, colors: {} }, fonts(), settings().font_family);
    const sig = JSON.stringify([P, font]);
    if (sig === this.themeSig) return false;
    this.themeSig = sig;
    this.P = P;
    this.font = font;
    return true;
  }

  async run(cx) {
    while (!this.closed) {
      let wait = POLL_MS;
      // Not a single request while the window or the docked panel is hidden; render wakes the loop.
      this.paused = window()?.visible === false || this.panelHidden();
      if (!this.paused) {
        const themed = await this.syncTheme().catch(() => false);
        try {
          const fresh = await this.poll(cx);
          this.fails = 0;
          if (fresh || themed || this.state !== "ok" || agents().length) {
            this.state = "ok";
            cx.notify();
          }
        } catch (e) {
          const kind = e instanceof Failure ? e.kind : "lost";
          if (GONE.has(kind)) wait = M.retryDelay(++this.fails);
          this.fail(kind, e?.message, cx);
          if (themed) cx.notify();
        }
      }
      await Promise.race([sleep(cx, wait), new Promise((r) => { this.wake = r; })]);
    }
  }

  // A dropped socket keeps the last picture, marked stale; anything else replaces it.
  fail(kind, detail, cx) {
    const next = kind === "lost" ? (this.roadmap ? "stale" : "offline") : kind;
    if (next !== "stale") {
      this.roadmap = null;
      this.key = null;
    }
    this.detail = detail;
    if (next === this.state) return;
    this.state = next;
    cx.notify();
  }

  // The docked panel's layout node is hidden (Herdr keeps a hidden copy running).
  panelHidden() {
    return this.role === "panel" && M.nodeState(layout(), M.PANEL_NODE_ID) === "hidden";
  }

  // The button and the close mark act on the panel's layout node; a layout without one gets a notice.
  layoutPanel(command) {
    if (M.nodeState(layout(), M.PANEL_NODE_ID) === "absent") return toast(`RoadRaven · this layout has no RoadRaven panel (a block with the id "${M.PANEL_NODE_ID}")`, "warning");
    run(command, { id: M.PANEL_NODE_ID });
  }

  // Poll now instead of at the next tick.
  refresh() {
    this.wake?.();
  }

  retry(cx) {
    this.fails = 0;
    this.state = "connecting";
    this.refresh();
    cx.notify();
  }

  // updateNodes from a fresh read; a stale revision reads again and rebuilds it once (the pane's batch).
  async batch(cx, plan) {
    for (let tries = 0; ; tries++) {
      const f = await this.fresh(cx);
      const p = plan(f.items, f.statuses);
      if (!p.updates.length) return p;
      try {
        await this.ask(cx, "updateNodes", { updates: p.updates, expectedRevision: f.r.revision });
        return p;
      } catch (e) {
        if (e?.code !== "stale_write" || tries > 0) throw e;
      }
    }
  }

  // --- what the buttons do (the pane's register.tsx, with Herdr in place of the session) ----------

  // A decision, and the note field under it (a field is made here, never while drawing).
  toggleDecision(id, d, cx) {
    const { [id]: was, ...rest } = this.ui.decided;
    this.ui.decided = was === d ? rest : { ...rest, [id]: d };
    const k = `${id}:${d}`;
    if (was !== d) {
      const field = this.inputs.get(k);
      if (!field) this.inputs.set(k, this.field(`why-${id}`, M.CHOICE[d].placeholder, this.noteOf(id), (v) => { this.itemText[id] = v; }));
      else if (field.value() !== this.noteOf(id)) field.set_value(this.noteOf(id));
    }
    cx.notify();
  }

  // An item's note: the one text both decisions' fields show and Send writes.
  noteOf(id) {
    return this.itemText[id] ?? "";
  }

  itemInput(id, d) {
    return this.inputs.get(`${id}:${d}`) ?? null;
  }

  toggleNotes(id, cx) {
    const { [id]: was, ...rest } = this.ui.notesOpen;
    this.ui.notesOpen = was ? rest : { ...rest, [id]: true };
    cx.notify();
  }

  toggleBacklog(cx) {
    this.ui.backlogOpen = !this.ui.backlogOpen;
    cx.notify();
  }

  markedCount() {
    return this.view.sections.uat.filter((n) => this.ui.decided[n.id]).length;
  }

  // Who hears Send, as the button names it.
  sendTarget() {
    const decided = this.view.sections.uat.filter((n) => this.ui.decided[n.id]).map((n) => n.id);
    return M.sendTarget({ decided, items: this.view.items, ties: this.view.ties, agents: [...this.view.agents.values()], chosen: this.ui.chosen });
  }

  cycleTarget(cx) {
    const list = [...this.view.agents.keys()];
    const at = list.indexOf(this.sendTarget()?.address ?? "");
    this.ui.chosen = list[(at + 1) % list.length] ?? null;
    cx.notify();
  }

  send(cx) {
    if (this.ui.sending) return;
    this.ui.sending = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.sendDecisions(cx);
      } catch (e) {
        toast(`RoadRaven · couldn't send UAT decisions: ${e?.message ?? e}`, "error");
      }
      this.ui.sending = false;
      this.refresh();
      cx.notify();
    });
  }

  async sendDecisions(cx) {
    const chosen = { ...this.ui.decided };
    const marked = this.view.sections.uat.filter((n) => chosen[n.id]);
    if (!marked.length) return toast("RoadRaven · mark Pass or Fail on at least one UAT item first");
    const target = this.sendTarget();
    if (target && !M.mayTell(this.view.agents.get(target.address))) {
      return toast(`RoadRaven · ${this.agentLabel(target.address)} is asking something in its terminal. Answer it there first, then Send again.`, "warning");
    }
    const plan = await this.batch(cx, (items, statuses) => M.sendPlan(marked, chosen, items, statuses));
    if (!plan.items.length) return toast(`RoadRaven · nothing sent${M.skippedToast(plan)}`);
    const why = Object.fromEntries(plan.items.map((n) => [n.id, this.noteOf(n.id).trim() || undefined]));
    this.drop([...plan.skipped.map((n) => n.id), ...plan.items.filter((n) => !why[n.id]).map((n) => n.id)]);
    const lines = [...plan.items.map((n) => M.decisionLine(n, chosen[n.id] ?? "pass", why[n.id])), ...plan.skipped.map(M.skippedLine)];
    const userNote = this.batchInput.value().trim();
    const text = `${M.reviewedText(plan, lines)}${userNote ? `\nUser note: ${userNote}` : ""}`;
    try {
      // Each appended note drops its decision at once, so a retry never appends it again.
      for (const n of plan.items) {
        if (!why[n.id]) continue;
        await this.ask(cx, "updateNodeNotes", { nodeId: n.id, mode: "append", notes: M.uatNoteLine(chosen[n.id] ?? "pass", why[n.id]) });
        this.drop([n.id]);
      }
    } catch (e) {
      const missing = plan.items.filter((n) => this.ui.decided[n.id]).map((n) => M.q(n.title));
      if (target) await hc(["send", target.address, M.framed(`${text}\nThe UAT note(s) of ${missing.join(", ")} could not be appended (${e?.message ?? e}); the user may send them again.`)]).catch(() => null);
      throw e;
    }
    // The pane's prompt, typed into one agent's terminal; with no agent the roadmap is written and nobody is told.
    const told = target ? (await hc(["send", target.address, M.framed(text)]).catch(() => null))?.code === 0 : false;
    this.ui.lastSent = { count: plan.items.length, at: Date.now(), told, name: target ? this.agentLabel(target.address) : "", isSaved: !target };
    this.ui.decided = {};
    this.itemText = {};
    this.inputs.clear();
    if (!target || told) this.batchInput.set_value("");
    if (target && !told) toast(`RoadRaven · statuses written, but ${this.agentLabel(target.address)} could not be told; your note is still in the field`, "warning");
    toast(`RoadRaven · UAT ${target ? "sent" : "saved"}: ${plan.items.length} item(s)${M.skippedToast(plan)}`, "success");
  }

  drop(ids) {
    this.ui.decided = Object.fromEntries(Object.entries(this.ui.decided).filter(([id]) => !ids.includes(id)));
  }

  // The agent Run starts: the agent prop, else the first installed one Herdr knows.
  runAgent() {
    return M.runAgent(props()?.agent, this.known ?? []);
  }

  // A first press of Run only asks; Start agent on the confirm row starts it.
  askRun(id, cx) {
    this.ui.confirmId = id;
    cx.notify();
    if (this.known || props()?.agent) return;
    cx.spawn(async (cx) => {
      this.known = await knownAgents().catch(() => []);
      cx.notify();
    });
  }

  cancelRun(cx) {
    this.ui.confirmId = "";
    cx.notify();
  }

  startAgent(n, cx) {
    this.ui.confirmId = "";
    if (this.ui.starting[n.id]) return;
    this.ui.starting = { ...this.ui.starting, [n.id]: true };
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.startIfStillOpen(n, cx);
      } catch (e) {
        toast(`RoadRaven · could not start an agent: ${e?.message ?? e}`, "error");
      }
      const { [n.id]: _, ...rest } = this.ui.starting;
      this.ui.starting = rest;
      this.refresh();
      cx.notify();
    });
  }

  async startIfStillOpen(n, cx) {
    const { items } = await this.fresh(cx);
    if (!M.isOpen(items, n.id)) return toast(M.goneToast(n));
    const who = this.runAgent();
    if (!who) return toast("RoadRaven · could not start an agent: no agent to start (set the agent prop)", "error");
    const before = new Set(terminals().map((t) => t.address));
    const folder = M.folderOf(this.filePath);
    run("tab.new", { name: M.runTabName(n), argv: who.argv, task: M.brief(n), ...(folder ? { folder } : {}), focus: false });
    // Herdr names no terminal back: the new one, in the tab just asked for, is the one.
    let address = null;
    for (let i = 0; i < 40 && !address; i++) {
      await sleep(cx, 250);
      address = M.newTerminalOfTab({ before, terminals: terminals(), panes: panes(), spaces: spaces(), tabName: M.runTabName(n) });
    }
    if (!address) throw new Error("its terminal did not appear");
    const file = this.filePath ? [`${M.FILE_LABEL}=${this.filePath.replace(/\\/g, "/")}`] : [];
    const r = await hc(["label", address, `${M.NODE_LABEL}=${n.id}`, ...file]);
    if (r.code !== 0) throw new Error(`could not label ${address}: ${r.stderr.trim()}`);
    toast(`RoadRaven · agent started on ${n.title}`, "success");
  }

  next(n, cx) {
    cx.spawn(async (cx) => {
      try {
        const { updates } = await this.batch(cx, (items) => M.nextPlan(items, n.id));
        toast(updates.length ? `RoadRaven · ${n.title} marked next` : M.goneToast(n));
      } catch (e) {
        toast(`RoadRaven · couldn't mark ${n.title} next: ${e?.message ?? e}`, "error");
      }
      this.refresh();
    });
  }

  goTo(id, cx) {
    cx.spawn(async (cx) => {
      await this.ask(cx, "revealNode", { nodeId: id }).catch((e) => toast(`RoadRaven · couldn't show it in RoadRaven: ${e?.message ?? e}`, "error"));
    });
  }

  // An agent's name, with its tab's when another agent has the same name.
  agentLabel(address) {
    const a = this.view.agents.get(address);
    const name = M.agentName(a);
    const twin = [...this.view.agents.values()].some((b) => b.address !== address && M.agentName(b) === name);
    return twin && a?.tab_name ? `${name} (${a.tab_name})` : name;
  }

  focusAgent(address) {
    run("agent.focus", { terminal: address });
  }

  statusLabel(id) {
    return M.clean(this.statusConfig?.find((e) => e.id === id)?.label || id);
  }

  // What a person would type into a field ("batch" or an item id), for screenshots without a keyboard.
  setText(target, value) {
    const st = target === "batch" ? this.batchInput : this.inputs.get(`${target}:${this.ui.decided[target]}`);
    if (!st) return;
    st.set_value(value);
    if (target !== "batch") this.itemText[target] = value;
  }

  // "roadraven.<command>": text-<field>=<value>, show-<row key>, toggle-backlog, pass-<id>, fail-<id>, more-<id>, send, target, run-<id>,
  // start-<id>, cancel, next-<id>, goto-<id>, retry. For keys and for screenshots without a mouse.
  command(c, cx) {
    const said = /^text-([^=]+)=(.*)$/s.exec(c);
    if (said) return this.setText(said[1], said[2]);
    const show = /^show-(.+)$/.exec(c);
    if (show) return this.scroll?.scroll_to_item(Math.max(0, (this.rows ?? []).findIndex((r) => r.key === show[1])));
    const [, verb, id] = /^([a-z]+)(?:-(.+))?$/.exec(c) ?? [];
    const item = id ? this.view?.byId.get(id) : undefined;
    if (verb === "toggle" && id === "backlog") this.toggleBacklog(cx);
    else if ((verb === "pass" || verb === "fail") && item) this.toggleDecision(id, verb, cx);
    else if (verb === "more" && item) this.toggleNotes(id, cx);
    else if (verb === "send" && this.view) this.send(cx);
    else if (verb === "target" && this.view) this.cycleTarget(cx);
    else if (verb === "run" && item) this.askRun(id, cx);
    else if (verb === "start" && item) this.startAgent(item, cx);
    else if (verb === "cancel") this.cancelRun(cx);
    else if (verb === "next" && item) this.next(item, cx);
    else if (verb === "goto" && item) this.goTo(id, cx);
    else if (verb === "retry") this.retry(cx);
  }

  // --- what to draw -------------------------------------------------------------------------------

  // The view, rebuilt only when the roadmap or what Herdr says about its agents changed.
  current() {
    const ag = agents();
    const pn = panes();
    const tm = terminals();
    const sig = [
      this.key,
      ag.map((a) => `${a.address}:${a.status}:${a.pane}:${a.title}:${a.focused}`).join(","),
      pn.map((p) => `${p.pane}:${p.branch ?? ""}:${p.cwd ?? ""}`).join(","),
      tm.map((t) => `${t.address}:${t.labels?.[M.NODE_LABEL] ?? ""}:${t.labels?.[M.FILE_LABEL] ?? ""}`).join(","),
    ].join("|");
    if (sig !== this.sig || !this.view) {
      this.sig = sig;
      this.view = M.buildView({ roadmap: this.roadmap, statusConfig: this.statusConfig, agents: ag, terminals: tm, panes: pn, filePath: this.filePath });
    }
    return this.view;
  }

  root() {
    const P = this.P;
    return v_flex().id("rr-root").size_full().min_h(0).bg(P.bg).text_color(P.primary).text_size(13).border_1().border_color(P.border).rounded(6).overflow_hidden()
      .when(Boolean(this.font), (el) => el.font_family(this.font))
      .when(Boolean(props()?.overlay), (el) => el.h(640))
      .on_size_change((size, cx) => {
        const w = Math.round(size.width / (Number(settings().zoom) || 1));
        if (w === this.width) return;
        this.width = w;
        cx.notify();
      });
  }

  render(_cx) {
    if (this.role === "toggle") return toggle(this, theme(), M.nodeState(layout(), M.PANEL_NODE_ID) === "shown");
    if (this.paused) this.refresh();
    if (!this.roadmap) {
      const kind = this.state === "offline" ? "offline" : this.state === "noFile" ? "noFile" : this.state === "connecting" ? "connecting" : "other";
      return this.root().child(full(this, CONN[kind], kind === "other" ? (this.detail ?? "") : ""));
    }
    this.current();
    const rows = M.panelRows(this.view, { ...this.ui, sent: Boolean(this.ui.lastSent) });
    this.rows = rows;
    const stale = this.state === "stale";
    const shown = this.root()
      .child(header(this))
      .when(stale, (el) => el.child(h_flex().flex_none().mx(10).mt(4).px(8).h(24).items_center().rounded(4).bg(`${this.P.blocked}26`).text_color(this.P.blocked)
        .child(div().truncate().child("Lost the connection to RoadRaven. This is the last picture."))))
      .child(div().flex_1().min_h(0).relative().when(stale, (el) => el.opacity(0.55))
        .child(v_flex().id("rr-list").absolute().inset_0().px(6).overflow_y_scroll().track_scroll(this.scroll).children(rows.map((r) => drawRow(this, r).flex_none())))
        .child(Scrollbar.vertical("rr-list").absolute().inset_0()));
    if (!props()?.debug) return shown;
    const ms = this.asked ? Date.now() - this.asked : 0;
    if (this.asked) this.drawn = `poll to redraw ${ms} ms · ${this.view.items.length} items · ${this.key}`;
    this.asked = 0;
    return shown.child(div().flex_none().px(10).py(4).border_t(1).border_color(this.P.border).text_size(10.5).text_color(this.P.tertiary).truncate().child(`${this.width ?? "?"} px · ${this.drawn ?? ""}`));
  }
}
