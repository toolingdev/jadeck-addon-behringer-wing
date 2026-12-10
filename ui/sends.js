// "Mix sends" widget (design/mix-sends.figcraft, option A): one output at
// a time. Tabs pick the output (Room / Stream / Nursery / Atrium, as the
// console names the matrices); below, a fader per source routed there
// (its send level to that output only, with the source's meter) and, last,
// the output's own fader. Only what is routed shows; mutes aren't here on
// purpose (a stray tap must not silence the stream). Shared fader strip:
// the kit's (JK.Strip).
(function () {
  "use strict";
  var W = window.Wing, JK = window.JK, M = window.MixSends;
  if (!W || !M) return;
  var tabsEl = document.getElementById("outs"), stripsEl = document.getElementById("strips"), moreEl = document.getElementById("more");
  var seg = null, segKey = "", cur = "", rows = {}, layoutKey = "", raf = 0;
  var store = "wing-mixsends:" + (location.search || "");

  function pickOut(outs) {
    if (cur && outs.indexOf(cur) >= 0) return cur;
    var saved = "";
    try { saved = sessionStorage.getItem(store) || ""; } catch (e) { /* storage off */ }
    var start = W.ctx.settings.start;
    return outs.indexOf(saved) >= 0 ? saved : outs.indexOf(start) >= 0 ? start : outs[0];
  }

  function tabs(d) {
    var outs = M.outs(), names = {};
    ((d && d.outputs) || []).forEach(function (o) { names[o.id] = M.name(o); });
    cur = pickOut(outs);
    var opts = outs.map(function (id) { return { value: id, label: names[id] || id.replace("mtx:", "Matrix "), title: names[id] || id }; });
    var key = JSON.stringify(opts) + cur;
    if (key === segKey) return;
    segKey = key;
    if (!seg) {
      seg = JK.segmented({ options: opts, value: cur, onChange: function (v) {
        cur = v;
        try { sessionStorage.setItem(store, v); } catch (e) { /* storage off */ }
        segKey = "";
        layoutKey = "";
        draw(M.data());
      } });
      tabsEl.appendChild(seg);
    } else seg.set(cur, opts);
  }

  // what to show for the current output: [{key, kind:"src"|"out", view, cell}]
  function items(d) {
    var list = [];
    if (!d) return list;
    var oi = M.outs().indexOf(cur);
    (d.sources || []).forEach(function (row) {
      var c = row.sends.filter(function (x) { return x.out === cur; })[0];
      if (c && c.routed) list.push({ key: c.path, kind: "src", view: row.strip, cell: c });
    });
    var o = (d.outputs || []).filter(function (x) { return x.id === cur; })[0] || (oi >= 0 && d.outputs ? d.outputs[oi] : null);
    if (o) list.push({ key: o.id + "/fdr", kind: "out", view: o });
    return list;
  }

  function layout(n) {
    var w = stripsEl.clientWidth || W.ctx.size.w || window.innerWidth;
    return JK.stripLayout(w, stripsEl.clientHeight || 300, n, { readout: true, mute: false, minW: w < 520 ? 84 : 56 });
  }

  function build(list) {
    stripsEl.textContent = "";
    rows = {};
    if (!list.length) {
      JK.el("div", "jk-empty", stripsEl, M.data() ? "Nothing is routed to this output." : "Connecting…");
      moreEl.textContent = "";
      stripsEl.style.gridTemplateColumns = stripsEl.style.gridTemplateRows = "minmax(0, 1fr)";
      return;
    }
    var L = layout(list.length);
    JK.stripGrid(stripsEl, L);
    moreEl.textContent = list.length > L.shown ? "+" + (list.length - L.shown) + " more: make the widget bigger" : "";
    list.slice(0, L.shown).forEach(function (it) {
      var st = new JK.Strip(stripsEl, {
        width: L.colW, height: L.rowH, law: W.law, scale: W.ctx.settings.scale !== "none", meter: W.ctx.settings.meters !== false,
        readout: true, mute: false, gain: null, canWrite: M.canWrite,
        onLevel: function (db, final) {
          if (it.kind === "out") M.setOut(it.view.id, db, final);
          else M.setSend(it.cell.path, db, final);
        },
      });
      st.root.classList.toggle("ms-out", it.kind === "out");
      rows[it.key] = { st: st, kind: it.kind };
    });
  }

  function paint(list) {
    list.forEach(function (it) {
      var r = rows[it.key];
      if (!r) return;
      var v = it.view, consoleDb = it.kind === "out" ? v.db : it.cell.db, db = M.level(it.key, consoleDb);
      r.st.set({
        tag: it.kind === "out" ? "OUTPUT" : v.tag, name: M.name(v), color: v.color || "#707070", stereo: v.stereo,
        db: db, muted: it.kind === "out" ? v.emuted : false, l: v.l, r: v.r,
      });
      r.st.root.classList.toggle("ms-changed", M.changed(it.key, consoleDb));
    });
    M.status();
  }

  function draw(d) {
    tabs(d);
    var list = items(d);
    var L = list.length ? layout(list.length) : null;
    var key = cur + "|" + list.map(function (x) { return x.key; }).join() + "|" + (L ? L.rows + "x" + L.cols + ":" + L.shown + ":" + Math.round(L.colW) : "");
    if (key !== layoutKey) { layoutKey = key; build(list); }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(function () { paint(list); });
  }

  M.on(draw);
  W.on(function (kind) {
    if (kind === "init") { segKey = ""; layoutKey = ""; draw(M.data()); M.start(); }
    else if (kind === "size" || kind === "state") { layoutKey = ""; draw(M.data()); }
  });
  window.addEventListener("resize", function () { layoutKey = ""; draw(M.data()); });
})();
