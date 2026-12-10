// "Mix sends grid" widget (design/mix-sends.figcraft, option B): every
// output at once. Rows are the sources routed to any picked output, columns
// the outputs (as the console names the matrices); each cell steps that
// one send in 1 dB (hold to repeat), last row the outputs' own faders.
// "—" = not routed there (routing stays on the console). Amber = changed
// since this page opened; double-tap the number to put it back. Narrow
// boxes (a phone held upright) show one output at a time with tabs.
(function () {
  "use strict";
  var W = window.Wing, JK = window.JK, M = window.MixSends;
  if (!W || !M) return;
  var tabsEl = document.getElementById("outs"), gridEl = document.getElementById("grid"), hintEl = document.getElementById("hint");
  var NARROW = 520;
  var seg = null, cur = "", structKey = "", cells = {}, raf = 0;
  var store = "wing-sendgrid:" + (location.search || "");

  function narrow() { return (gridEl.clientWidth || window.innerWidth) < NARROW; }

  // stepper: − value + ; returns {el, set(db, routed, changed, off)}
  function stepper(key, write) {
    var box = JK.el("div", "ms-step");
    var minus = JK.el("button", "ms-b jk-live", box, "−"), val = JK.el("button", "ms-v jk-live", box, ""), plus = JK.el("button", "ms-b jk-live", box, "+");
    minus.type = val.type = plus.type = "button";
    minus.setAttribute("aria-label", "Down 1 dB");
    plus.setAttribute("aria-label", "Up 1 dB");
    var now = null, lastTap = 0;
    function nudge(dir) {
      if (!M.canWrite() || now == null) return;
      now = M.step(now, dir);
      write(now, true);
      paintOne();
    }
    function repeat(btn, dir) {
      var t1 = 0, t2 = 0;
      function stop() { clearTimeout(t1); clearInterval(t2); t1 = t2 = 0; }
      btn.addEventListener("pointerdown", function (e) {
        if (JK.editing) return;
        e.preventDefault();
        nudge(dir);
        t1 = setTimeout(function () { t2 = setInterval(function () { nudge(dir); }, 140); }, 450);
      });
      ["pointerup", "pointercancel", "pointerleave"].forEach(function (ev) { btn.addEventListener(ev, stop); });
      btn.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); nudge(dir); } });
    }
    repeat(minus, -1);
    repeat(plus, 1);
    val.addEventListener("click", function () {
      var t = Date.now();
      if (t - lastTap < 350) {
        var b = M.base(key);
        if (b != null && M.canWrite()) { now = b; write(b, true); paintOne(); }
        lastTap = 0;
      } else lastTap = t;
    });
    var st = {};
    function paintOne() {
      val.textContent = now == null ? "–" : W.dbText(now);
      box.classList.toggle("changed", !!st.changed);
      box.classList.toggle("off", !!st.off);
      minus.disabled = plus.disabled = val.disabled = !!st.off;
      val.title = st.changed ? "Changed (was " + W.dbText(M.base(key)) + " dB): double-tap to put it back" : "Level in dB";
    }
    return {
      el: box,
      set: function (db, changed, off) { now = db; st.changed = changed; st.off = off; paintOne(); },
    };
  }

  function outNames(d) {
    var names = {};
    ((d && d.outputs) || []).forEach(function (o) { names[o.id] = M.name(o); });
    return names;
  }

  function tabs(d, show) {
    tabsEl.style.display = show ? "" : "none";
    if (!show) return;
    var outs = M.outs(), names = outNames(d);
    if (outs.indexOf(cur) < 0) {
      var saved = "";
      try { saved = sessionStorage.getItem(store) || ""; } catch (e) { /* storage off */ }
      cur = outs.indexOf(saved) >= 0 ? saved : outs[0];
    }
    var opts = outs.map(function (id) { return { value: id, label: names[id] || id.replace("mtx:", "Matrix ") }; });
    if (!seg) {
      seg = JK.segmented({ options: opts, value: cur, onChange: function (v) {
        cur = v;
        try { sessionStorage.setItem(store, v); } catch (e) { /* storage off */ }
        structKey = "";
        draw(M.data());
      } });
      tabsEl.appendChild(seg);
    } else if (seg.value() !== cur || JSON.stringify(opts) !== seg._opts) seg.set(cur, opts);
    seg._opts = JSON.stringify(opts);
  }

  function build(d, outs, small) {
    gridEl.textContent = "";
    cells = {};
    gridEl.classList.toggle("small", small);
    if (!d) { JK.el("div", "jk-empty", gridEl, "Connecting…"); return; }
    var names = outNames(d);
    gridEl.style.gridTemplateColumns = "minmax(72px, 1.1fr) repeat(" + outs.length + ", minmax(0, 1fr))";
    JK.el("div", "ms-h", gridEl, "");
    outs.forEach(function (id) { JK.el("div", "ms-h", gridEl, names[id] || id); });
    (d.sources || []).forEach(function (row) {
      var mine = outs.map(function (id) { return row.sends.filter(function (c) { return c.out === id; })[0]; });
      if (small && !(mine[0] && mine[0].routed)) return; // one output: only what's routed there
      var lab = JK.el("div", "ms-src", gridEl);
      var dot = JK.el("i", "", lab);
      dot.style.background = row.strip.color || "#707070";
      JK.el("span", "ms-nm", lab, M.name(row.strip));
      JK.el("span", "ms-tag", lab, row.strip.tag);
      mine.forEach(function (c) {
        if (!c || !c.routed) {
          var n = JK.el("div", "ms-none", gridEl, "—");
          n.title = "Not routed here (routing stays on the console)";
          return;
        }
        var s = stepper(c.path, function (db, final) { M.setSend(c.path, db, final); });
        gridEl.appendChild(s.el);
        cells[c.path] = { s: s, src: row.strip.id, out: c.out };
      });
    });
    var lab = JK.el("div", "ms-src ms-total", gridEl);
    JK.el("span", "ms-nm", lab, "Whole output");
    outs.forEach(function (id) {
      var key = id + "/fdr", s = stepper(key, function (db, final) { M.setOut(id, db, final); });
      s.el.classList.add("ms-total");
      gridEl.appendChild(s.el);
      cells[key] = { s: s, out: id, total: true };
    });
  }

  function paint(d) {
    if (!d) return;
    var bySrc = {}, byOut = {};
    (d.sources || []).forEach(function (row) { row.sends.forEach(function (c) { bySrc[c.path] = c; }); });
    (d.outputs || []).forEach(function (o) { byOut[o.id] = o; });
    var off = !M.canWrite();
    Object.keys(cells).forEach(function (key) {
      var c = cells[key], consoleDb = c.total ? (byOut[c.out] || {}).db : (bySrc[key] || {}).db;
      c.s.set(M.level(key, consoleDb), M.changed(key, consoleDb), off);
    });
    M.status();
  }

  function draw(d) {
    var small = narrow(), outs = M.outs();
    tabs(d, small);
    if (small) outs = [cur];
    var names = outNames(d);
    var key = (small ? "s" : "w") + outs.join() + "|" + outs.map(function (o) { return names[o] || ""; }).join() + "|" +
      ((d && d.sources) || []).map(function (r) { return r.strip.id + ":" + M.name(r.strip) + ":" + r.sends.map(function (c) { return c.routed ? 1 : 0; }).join(""); }).join();
    if (!d) key = "none";
    if (key !== structKey) { structKey = key; build(d, outs, small); }
    hintEl.textContent = small ? "− / + = 1 dB (hold to repeat) · amber = changed, double-tap the number to undo" :
      "Each cell is one send: − / + = 1 dB (hold to repeat). Amber = changed since this page opened; double-tap the number to put it back. “—” = not routed there.";
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(function () { paint(d); });
  }

  M.on(draw);
  W.on(function (kind) {
    if (kind === "init") { structKey = ""; draw(M.data()); M.start(); }
    else if (kind === "size" || kind === "state") { structKey = ""; draw(M.data()); }
  });
  window.addEventListener("resize", function () { structKey = ""; draw(M.data()); });
})();
