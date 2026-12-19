// The panel's drawing: every row of the Claude Code pane (plugins/roadraven-hud/hooks/draw.tsx and
// register.tsx), its marks, words and colours, drawn with Herdr's elements. `p` is the panel: its
// palette (p.P), the view, what is pressed and typed, and the actions the buttons call.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Button, Input, TextView } from "gpui-base";
import { agentLine, CHOICE, hasMoreNotes, lastFailure, progressLabel } from "./model.js";

const ASSET = "mods/roadraven";
// One column of the pane's monospace grid, for its indents.
const COL = 8;
const stop = (_e, cx) => cx.stop_propagation();
const sentTime = (at) => new Date(at).toTimeString().slice(0, 5);

const line = () => h_flex().min_w(0).items_center();
const text = (color, s) => div().flex_none().text_color(color).child(s);
const grow = (color, s) => div().flex_1().min_w(0).truncate().text_color(color).child(s);

// A real button: focusable, pressed with the mouse or Enter, with the pane's look.
function button(P, id, label, onPress, kind = "plain", shrink = false) {
  const b = Button.new(id).flex().items_center()
    .when(shrink, (el) => el.min_w(0).flex_shrink(1)).when(!shrink, (el) => el.flex_none()).rounded(5).cursor_pointer().on_mouse_down("left", stop)
    .on_click((_e, cx) => onPress(cx));
  if (kind === "primary") {
    return b.h(28).px(12).bg(P.accent).text_color(P.onAccent).font_semibold()
      .hover((s) => s.opacity(0.88)).focus((s) => s.border_2().border_color(P.primary)).child(div().min_w(0).truncate().child(label));
  }
  if (kind === "outline") {
    return b.h(24).px(9).border_1().border_color(P.border).text_color(P.secondary)
      .hover((s) => s.border_color(P.accent).text_color(P.accent)).focus((s) => s.border_color(P.accent)).child(label);
  }
  return b.h(20).px(4).text_color(P.tertiary).hover((s) => s.text_color(P.accent).bg(`${P.accent}1f`))
    .focus((s) => s.text_color(P.accent)).child(label);
}

// The docked panel's close mark: hides the panel's layout node; the tab row's button brings it back.
function closeMark(p) {
  const P = p.P;
  return div().id("rr-close").size(20).flex_none().self_start().flex().items_center().justify_center().rounded(4)
    .text_size(16).text_color(P.tertiary).hover((s) => s.text_color(P.accent).bg(`${P.accent}1f`))
    .accessibility_label("Hide RoadRaven").tooltip("Hide RoadRaven").on_mouse_down("left", stop)
    .on_click(() => p.layoutPanel("layout.hide")).child("×");
}

function goTo(p, n) {
  const label = (p.width ?? 360) < 420 ? "↗" : "↗ Show in app";
  return button(p.P, `goto-${n.id}`, label, (cx) => p.goTo(n.id, cx)).text_size(11.5).tooltip("Show in app");
}

function pill(p, row) {
  const P = p.P;
  return h_flex().h(row.h).items_end().pb(2).px(4).gap(0)
    .child(div().px(6).bg(P.accent).text_color(P.onAccent).font_semibold().child(row.label))
    .child(text(P.tertiary, ` ${row.count}`).pr(4))
    .when(Boolean(row.toggle), (el) => el.child(button(P, "backlog-toggle", row.toggle, (cx) => p.toggleBacklog(cx))));
}

function icon(program, size) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(size).flex_none() : image(program.icon).w(size).h(size).flex_none();
}

// The agent on an item: its program, name, state and time, a click focuses it; what it is doing below.
function agent(p, row) {
  const P = p.P;
  const a = p.view.agents.get(row.address);
  const l = agentLine(a ?? { address: row.address, status: "gone" }, Date.now());
  const done = a?.status === "done";
  const mark = a?.status === "working"
    ? svg(`${ASSET}/spinner.svg`).size(11).flex_none().text_color(P.inProgress).spin(900)
    : null;
  return v_flex().id(`agent-${row.key}`).h(row.h).pl(4 * COL).pr(4).justify_center().cursor_pointer().rounded(4)
    .hover((s) => s.bg(`${P.accent}14`)).on_click(() => p.focusAgent(row.address))
    .child(line().h(20).gap(6)
      .when(Boolean(icon(a?.program, 13)), (el) => el.child(icon(a?.program, 13)))
      .child(text(P.secondary, a ? p.agentLabel(row.address) : l.label).max_w(170).truncate())
      .child(grow(P.tertiary, [l.meta, ...(row.loose && row.item ? [`on ${row.item.title}`] : [])].join(" · ")))
      .when(Boolean(mark), (el) => el.child(mark))
      .when(done, (el) => el.child(text(P.completed, "✓ done"))))
    .when(Boolean(l.doing), (el) => el.child(line().h(20).child(grow(P.tertiary, `↳ ${l.doing}`))));
}

function progress(p, row) {
  const P = p.P;
  const n = row.item;
  const pct = Math.round((n.done / n.total) * 100);
  return line().h(row.h).pl(4 * COL).gap(8)
    .child(div().w(12 * COL).h(6).flex_none().rounded(3).overflow_hidden().bg(`${P.notStarted}55`)
      .child(div().id(`bar-${n.id}`).h_full().w(`${pct}%`).rounded(3).bg(P.completed).transition("width", 400)))
    .child(text(P.tertiary, progressLabel(n.done, n.total)).whitespace_nowrap());
}

const titleRow = (p, row, mark, ink, tail) => line().h(row.h).pl(2 * COL).pr(2).gap(0)
  .child(text(ink, `${mark} `))
  .child(grow(p.P.primary, row.item.title))
  .when(Boolean(tail), (el) => el.child(text(tail?.[0], tail?.[1]).max_w(140).truncate()))
  .child(goTo(p, row.item));

function uatMark(P, choice) {
  if (choice === "pass") return ["✓", P.completed];
  if (choice === "fail") return ["✗", P.blocked];
  return ["◆", P.accent];
}

function notes(p, row) {
  const P = p.P;
  const n = row.item;
  const more = hasMoreNotes(n.notes) ? button(P, `notes-${n.id}`, row.open ? "less" : "more", (cx) => p.toggleNotes(n.id, cx)) : null;
  if (!row.open) {
    return line().h(row.h).pl(4 * COL).pr(2).gap(4)
      .child(div().min_w(0).truncate().text_color(P.tertiary).child(n.notes.split("\n")[0]))
      .when(Boolean(more), (el) => el.child(more.text_color(P.accent)));
  }
  return v_flex().h(row.h).pl(4 * COL).pr(6).py(2).gap(2).text_color(P.tertiary)
    .child(div().flex_1().min_h(0).rounded(4).border_1().border_color(`${P.border}`).px(6).py(4)
      .child(TextView.markdown(`notes-md-${n.id}`, n.notes).scrollable(true).selectable(true).size_full()))
    .child(line().child(more.text_color(P.accent)));
}

function choice(p, n, d, isOn) {
  const P = p.P;
  const ink = P[CHOICE[d].ink];
  return Button.new(`${d}-${n.id}`).h(28).px(12).mr(8).flex_none().flex().items_center().rounded(6).cursor_pointer()
    .border_1().border_color(ink).font_semibold().on_mouse_down("left", stop)
    .when(isOn, (el) => el.bg(ink).text_color(P.bg).border_2())
    .when(!isOn, (el) => el.text_color(ink).hover((s) => s.bg(`${ink}22`)))
    .focus((s) => s.border_2())
    .on_click((_e, cx) => p.toggleDecision(n.id, d, cx))
    .child(CHOICE[d].label);
}

function field(p, id, state) {
  const P = p.P;
  return div().id(id).flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(5).border_1()
    .border_color(p.typing === id ? P.accent : P.border).bg(`${P.primary}08`).cursor_text().on_mouse_down("left", stop)
    .child(Input.new(state).h_full().w_full().text_color(P.primary));
}

function send(p, row) {
  const P = p.P;
  const t = p.sendTarget();
  const marked = p.markedCount();
  let label = t ? `Send ${marked} decision(s) to ${p.agentLabel(t.address)}` : `Save ${marked} decision(s)`;
  if (p.ui.sending) label = "Sending…";
  const canChoose = t && t.via !== "tie" && p.view.agents.size > 1;
  return line().h(row.h).pl(COL).gap(8)
    .child(button(P, "uat-submit", label, (cx) => p.send(cx), "primary", true))
    .when(Boolean(canChoose), (el) => el.child(button(P, "uat-target", "change", (cx) => p.cycleTarget(cx)).tooltip("Send to another agent")));
}

function sent(p, row) {
  const s = p.ui.lastSent;
  if (!s) return div().h(row.h);
  const verb = s.isSaved ? "Saved" : "Sent";
  const then = s.told ? `${s.name} is on it` : "no agent was told";
  return line().h(row.h).pl(COL).child(grow(p.P.completed, `✓ ${verb} ${s.count} decision(s) at ${sentTime(s.at)} — ${then}`));
}

function backlog(p, row) {
  const P = p.P;
  const n = row.item;
  const pad = 2 * (Math.min(n.depth, 4) + 1) * COL;
  return line().h(row.h).pl(pad).pr(2).gap(0)
    .child(text(P.notStarted, "○ "))
    .child(grow(P.primary, n.title))
    .when(n.priority === "next", (el) => el.child(text(P.accent, " ↑ next").font_semibold()))
    .child(div().w(6).flex_none())
    .child(row.busy ? text(P.inProgress, " running ") : button(P, `run-${n.id}`, "Run", (cx) => p.askRun(n.id, cx), "outline"))
    .child(div().w(4).flex_none())
    .child(button(P, `next-${n.id}`, "Next", (cx) => p.next(n, cx), "outline"))
    .child(goTo(p, n));
}

function confirm(p, row) {
  const P = p.P;
  const n = row.item;
  const who = p.runAgent();
  const first = (n.notes ?? "").split("\n")[0];
  return v_flex().h(row.h).pl(2 * COL).pr(4).justify_center().gap(2)
    .child(line().h(20).child(text(P.accent, "Start an agent on ")).child(grow(P.primary, n.title)))
    .child(line().h(20).child(grow(P.tertiary, first || (who ? "" : "No agent to start: set the agent prop, or install one Herdr knows."))))
    .child(line().h(32).gap(8)
      .child(who ? button(P, `run-start-${n.id}`, `Start agent: ${who.name}`, (cx) => p.startAgent(n, cx), "primary", true) : text(P.tertiary, "Start agent").opacity(0.5))
      .child(button(P, `run-cancel-${n.id}`, "Cancel", (cx) => p.cancelRun(cx), "outline")));
}

export function drawRow(p, row) {
  const P = p.P;
  const n = row.item;
  switch (row.kind) {
    case "pill": return pill(p, row);
    case "quiet": return line().h(row.h).pl(COL).child(grow(P.tertiary, row.text));
    case "active": return titleRow(p, row, "●", P.inProgress);
    case "progress": return progress(p, row);
    case "agent": return agent(p, row);
    case "unowned": return line().h(row.h).pl(4 * COL).child(grow(row.text === "no agent" ? P.tertiary : P.accent, row.text));
    case "waiting": return titleRow(p, row, "◼", P.blocked, [P.tertiary, ` · ${p.statusLabel(n.status)}`]);
    case "uat": { const [m, ink] = uatMark(P, row.choice); return titleRow(p, row, m, ink); }
    case "notes": return notes(p, row);
    case "failure": { const f = lastFailure(n.notes); return line().h(row.h).pl(2 * COL).child(grow(P.blocked, `✗ failed (${f.date}): ${f.reason}`)); }
    case "choices": return line().h(row.h).pl(4 * COL).child(choice(p, n, "pass", row.choice === "pass")).child(choice(p, n, "fail", row.choice === "fail"));
    case "itemNote": { const st = p.itemInput(n.id, row.choice); return line().h(row.h).pl(4 * COL).pr(6).when(Boolean(st), (el) => el.child(field(p, `why-${n.id}`, st))); }
    case "fixing": return line().h(row.h).pl(2 * COL).pr(2).child(text(P.blocked, "✗ ")).child(grow(P.primary, n.title)).child(text(P.blocked, " · failed, waiting for a fix").max_w("45%").truncate());
    case "sendNote": return line().h(row.h).pl(COL).pr(6).child(field(p, "uat-note", p.batchInput));
    case "send": return send(p, row);
    case "sent": return sent(p, row);
    case "backlog": return backlog(p, row);
    case "confirm": return confirm(p, row);
    default: return div().h(row.h);
  }
}

// The header: the raven, RoadRaven in accent beside the roadmap's title, the counts and the theme's name.
export function header(p) {
  const P = p.P;
  const busy = [...p.view.agents.values()].some((a) => a.status === "working");
  return h_flex().flex_none().px(10).pt(10).pb(4).gap(10).items_center()
    .child(svg(`${ASSET}/raven-logo.svg`).w(30).h(26).flex_none().text_color(P.accent).when(busy, (el) => el.opacity(1)).when(!busy, (el) => el.opacity(0.85)))
    .child(v_flex().flex_1().min_w(0)
      .child(line().child(text(P.accent, "RoadRaven").font_semibold()).child(grow(P.primary, ` ${p.view.title}`)))
      .child(div().text_color(P.tertiary).child(`${p.view.counts} · ${P.name}`)))
    .when(p.role === "panel", (el) => el.child(closeMark(p)));
}

// The tab row's button: the raven and "RoadRaven", drawn as the tab bar (sheet-tabs) draws Files and
// Changes: 28 px high, 12.5 px text, Herdr's theme colours, selected while the panel shows, a hover tint.
export function toggle(p, t, shown) {
  const label = shown ? "Hide RoadRaven" : "Show RoadRaven";
  return h_flex().size_full().items_end().justify_center()
    .child(h_flex().h(35).flex_none().items_center()
      .child(h_flex().id("rr-toggle").h(28).px(9).gap(6).flex_none().items_center().rounded(7).text_size(12.5)
        .when(shown, (el) => el.bg(t.selected)).text_color(shown ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover)).accessibility_label(label).tooltip(label).on_mouse_down("left", stop)
        .on_click(() => p.layoutPanel("layout.toggle"))
        .child(svg(`${ASSET}/raven-logo.svg`).w(16).h(14).flex_none())
        .child("RoadRaven")));
}

// Why there is no roadmap to draw, in the pane's box and words (register.tsx drawError), with Retry.
export function full(p, c, detail) {
  const P = p.P;
  const ink = P[c.ink];
  return v_flex().p(8)
    .when(p.role === "panel", (el) => el.pt(4).child(h_flex().justify_end().child(closeMark(p))))
    .child(v_flex().px(10).py(6).gap(2).rounded(6).border_1().border_color(ink)
    .child(h_flex().min_w(0).items_start().gap(8).child(div().flex_1().min_w(0).text_color(ink).child(`RoadRaven · ${c.text}`)).child(button(P, "rr-retry", "Retry", (cx) => p.retry(cx), "outline")))
    .when(Boolean(detail), (el) => el.child(div().text_color(P.tertiary).opacity(0.8).child(detail))));
}
