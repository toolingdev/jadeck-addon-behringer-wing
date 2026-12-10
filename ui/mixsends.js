// Mix sends: the data both "Mix sends" widgets share. Polls the add-on's
// "sends" resource (sends.go): the picked matrix outputs and every source
// that feeds them, with each send's level. Writes go through set_param
// (a send's level) and set_fader (an output's own fader); the console's
// reading comes back on the next poll. Sends that are off on the console
// show as "not routed" and are never switched on from here.
(function () {
  "use strict";
  var W = window.Wing;
  if (!W) return;
  var DEFAULT_OUTS = ["mtx:1", "mtx:2", "mtx:3", "mtx:4"];
  var listeners = [], data = null, timer = 0, busy = false, base = {}, local = {}, err = null;

  function outs() {
    var s = W.ctx.settings && W.ctx.settings.outputs, ids = [];
    if (Array.isArray(s)) ids = s.filter(function (x) { return typeof x === "string" && x.indexOf("mtx:") === 0; });
    else if (typeof s === "string" && s.trim()) ids = s.split(",").map(function (x) { return x.trim(); }).filter(function (x) { return x.indexOf("mtx:") === 0; });
    return ids.length ? ids.slice(0, 8) : DEFAULT_OUTS.slice();
  }
  function meters() { return W.ctx.settings.meters !== false; }

  // remember the first level seen per send (this page's "before")
  function learn(d) {
    if (!d || !d.sources) return;
    d.sources.forEach(function (row) {
      row.sends.forEach(function (c) { if (c.routed && c.db != null && !(c.path in base)) base[c.path] = c.db; });
    });
    (d.outputs || []).forEach(function (o) { var k = o.id + "/fdr"; if (o.db != null && !(k in base)) base[k] = o.db; });
  }

  function emit() { for (var i = 0; i < listeners.length; i++) listeners[i](data); }

  function poll(now) {
    clearTimeout(timer);
    if (busy && !now) return;
    if (document.hidden || !W.ctx.ready) { timer = setTimeout(poll, 500); return; }
    busy = true;
    var m = meters(), started = Date.now();
    var path = "res:sends?outs=" + encodeURIComponent(outs().join(",")) + "&meters=" + (m ? 1 : 0) + "&t=" + Math.floor(Date.now() / 50);
    W.resource(path).then(function (d) {
      busy = false;
      data = d || W.ctx.state.previewSends || null;
      learn(data);
      emit();
      timer = setTimeout(poll, Math.max(0, (m ? 80 : 300) - (Date.now() - started)));
    });
  }

  function canWrite() { return !W.ctx.editing && data && data.connected && !data.readOnly && !data.locked; }

  function note(text) { err = { text: text, until: Date.now() + 6000 }; W.note(text, true); }

  // level reads the value to draw: the one just sent wins for 1.5 s (until
  // the console catches up), then the console's.
  function level(key, consoleDb) {
    var l = local[key];
    if (l && Date.now() < l.until) return l.db;
    delete local[key];
    return consoleDb;
  }

  function setSend(path, db, final) {
    db = Math.max(-144, Math.min(10, db));
    local[path] = { db: db, until: Date.now() + 1500 };
    emit();
    return W.action("set_param", { path: path, value: db }).then(function (res) {
      if (!res.ok && final !== false) note(res.error || "The console refused the change");
      return res;
    });
  }
  function setOut(id, db, final) {
    db = Math.max(-144, Math.min(10, db));
    local[id + "/fdr"] = { db: db, until: Date.now() + 1500 };
    emit();
    return W.action("set_fader", { strip: id, db: db }).then(function (res) {
      if (!res.ok && final !== false) note(res.error || "The console refused the change");
      return res;
    });
  }

  // status puts the connection's state in the header note.
  function status() {
    if (err && Date.now() < err.until) W.note(err.text, true);
    else if (!data) W.note("Connecting…");
    else if (data.error) W.note(data.error, true);
    else if (data.locked) W.note(data.locked, true);
    else if (data.readOnly) W.note("Read only");
    else if (data.sources && !data.sources.length && data.connected) W.note("Nothing is routed to these outputs");
    else W.note(data.transport === "polling" ? "checking every 2 s" : "");
  }

  function name(v) { return v ? (v.name || v.tag) : ""; }

  window.MixSends = {
    outs: outs,
    on: function (fn) { listeners.push(fn); },
    start: function () { poll(true); },
    poll: poll,
    data: function () { return data; },
    canWrite: canWrite,
    level: level,
    setSend: setSend,
    setOut: setOut,
    base: function (key) { return base[key]; },
    changed: function (key, db) { return key in base && db != null && Math.abs(base[key] - db) > 0.05; },
    status: status,
    name: name,
    // 1 dB steps that land on whole dB; from -inf a step up starts at -30
    step: function (db, dir) {
      if (db == null || db <= -143.9) return dir > 0 ? -30 : -144;
      var n = dir > 0 ? Math.floor(db + 1e-6) + 1 : Math.ceil(db - 1e-6) - 1;
      if (n < -60) return dir > 0 ? -60 : -144;
      return Math.max(-144, Math.min(10, n));
    },
  };
  document.addEventListener("visibilitychange", function () { if (!document.hidden) poll(true); });
})();
