/* Interactive 3D versions of the research movies (uses viewer.js). A figure with data-3d="gold" or "solvent"
   gets a Movie | 3D switch; the structure loads only when 3D is chosen. Without WebGL2 the switch is not shown. */
(function () {
  "use strict";
  var V = window.SiteViewer;
  if (!V) return;
  var root = document.body.dataset.root || "";
  var ZC = { 1: null, 2: V.hex("F08A1C"), 3: V.hex("F6CC4A"), 4: V.hex("B5C7D8") };
  var GOLD = V.CPK.A;
  var cache = {};
  var T = document.documentElement.lang === "de" ? {
    z4: "Zone 4 · 900 Au, eingefroren + Antwort", z3: "Zone 3 · 16 Au, je 1 e⁻", z2: "Zone 2 · 7 Au, je 19 e⁻", colours: "Zonenfarben",
    water: "Explizites Wasser · 50 H₂O", cosmo: "COSMO-Kavität · 597 Segmente", movie: "Film", rotate: "In 3D drehen", view: "Ansicht",
    canvas: "Interaktive 3D-Struktur. Ziehen oder Pfeiltasten zum Drehen, + und − zum Zoomen.",
    zin: "Vergrößern", zout: "Verkleinern", reset: "Ansicht zurücksetzen", hint: "Ziehen zum Drehen · Strg + Mausrad oder Tasten zum Zoomen"
  } : {
    z4: "Zone 4 · 900 Au, frozen + response", z3: "Zone 3 · 16 Au, 1 e⁻ each", z2: "Zone 2 · 7 Au, 19 e⁻ each", colours: "Zone colours",
    water: "Explicit water · 50 H₂O", cosmo: "COSMO cavity · 597 segments", movie: "Movie", rotate: "Rotate in 3D", view: "View",
    canvas: "Interactive 3D structure. Drag or use the arrow keys to rotate; + and − to zoom.",
    zin: "Zoom in", zout: "Zoom out", reset: "Reset view", hint: "Drag to rotate · Ctrl + wheel or the buttons to zoom"
  };
  function load(name) {
    if (!cache[name]) cache[name] = fetch(root + "assets/3d/" + name + ".json").then(function (r) {
      if (!r.ok) throw new Error(r.status); return r.json();
    });
    return cache[name];
  }
  function diverging(q, qmax) {
    var t = Math.max(-1, Math.min(1, q / qmax)), m = V.hex("F3F1EE"), n = V.hex("2F6DB5"), p = V.hex("C8323A");
    return t >= 0 ? m.map(function (v, i) { return v + t * (p[i] - v); }) : m.map(function (v, i) { return v - t * (n[i] - v); });
  }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function chip(label, pressed) {
    var b = el("button", "chip", label); b.type = "button"; b.setAttribute("aria-pressed", pressed ? "true" : "false"); return b;
  }

  /* ---------------- gold: Au923 + pyridine, four zones ---------------- */
  function goldScene(d) {
    var S = V.buildSpheres(d.pos, d.el, d.bonds);
    var zone = new Int8Array(S.rad.length);
    for (var i = 0; i < S.rad.length; i++) zone[i] = +d.zone[S.owner[i]];
    return { S: S, zone: zone };
  }
  function goldState(G, show, colored) {
    var S = G.S, rad = new Float32Array(S.rad), col = new Float32Array(S.col);
    for (var i = 0; i < rad.length; i++) {
      var z = G.zone[i];
      if (!show[z]) rad[i] = 0;
      if (z > 1 && i < S.natoms) {
        var c = colored ? ZC[z] : GOLD; col[3 * i] = c[0]; col[3 * i + 1] = c[1]; col[3 * i + 2] = c[2];
      }
    }
    return { rad: rad, col: col };
  }
  function mountGold(box, viewer, controls) {
    load("au923_pyridine").then(function (d) {
      var G = goldScene(d), show = { 1: true, 2: true, 3: true, 4: true }, colored = true;
      viewer.setScene(G.S, 19, [0, 2.5, 0]);
      function apply(ms) {
        var s = goldState(G, show, colored), b = viewer.bounds(s.rad);
        viewer.transition(s.rad, s.col, ms); viewer.focus(b.c, b.r * 1.06, ms);
      }
      apply(0);
      var names = { 4: T.z4, 3: T.z3, 2: T.z2 };
      var bColor = chip(T.colours, true);
      bColor.addEventListener("click", function () {
        colored = !colored; bColor.setAttribute("aria-pressed", colored); apply(500);
      });
      controls.appendChild(bColor);
      [4, 3, 2].forEach(function (z) {
        var b = chip(names[z], true);
        b.addEventListener("click", function () {
          show[z] = !show[z]; b.setAttribute("aria-pressed", show[z]); apply(700);
        });
        controls.appendChild(b);
      });
    }).catch(function () { box.dataset.failed = "1"; });
  }

  /* ---------------- solvent: explicit box vs COSMO cavity ---------------- */
  function solventScenes(d) {
    // explicit: aniline + waters + box edges
    var ex = V.buildSpheres(d.pos, d.el, d.bonds, { radius: function (i, e) { return i >= d.nmol ? ({ O: 0.36, H: 0.24 })[e] : null; } });
    var c = d.cell, edges = [];
    var corners = [];
    [-0.5, 0.5].forEach(function (a) { [-0.5, 0.5].forEach(function (b) { [-0.5, 0.5].forEach(function (g) {
      corners.push([0, 1, 2].map(function (k) { return a * c[k] + b * c[3 + k] + g * c[6 + k]; }));
    }); }); });
    for (var i = 0; i < 8; i++) for (var j = i + 1; j < 8; j++) {
      var diff = (i ^ j); if (diff === 1 || diff === 2 || diff === 4) edges.push([corners[i], corners[j]]);
    }
    var P = Array.from(ex.pos), R = Array.from(ex.rad), C = Array.from(ex.col), kind = [];
    for (i = 0; i < ex.rad.length; i++) {
      kind.push(ex.owner[i] < d.nmol ? 0 : 1);
      if (ex.owner[i] >= d.nmol) for (var q3 = 0; q3 < 3; q3++) C[3 * i + q3] = C[3 * i + q3] * 0.72 + 0.28;  // soften water
    }
    edges.forEach(function (e) {
      var n = 90;
      for (var s = 0; s <= n; s++) { var t = s / n; P.push(e[0][0] + t * (e[1][0] - e[0][0]), e[0][1] + t * (e[1][1] - e[0][1]), e[0][2] + t * (e[1][2] - e[0][2])); R.push(0.045); C.push(0.62, 0.66, 0.72); kind.push(2); }
    });
    // COSMO: its own (very similar) aniline geometry + segment dots
    var cm = d.cosmo, nca = cm.el.length, cb = [];
    for (i = 0; i < nca; i++) for (j = i + 1; j < nca; j++) {
      var dx = cm.atoms[3 * i] - cm.atoms[3 * j], dy = cm.atoms[3 * i + 1] - cm.atoms[3 * j + 1], dz = cm.atoms[3 * i + 2] - cm.atoms[3 * j + 2];
      var r = Math.hypot(dx, dy, dz); if (r < ((cm.el[i] === "H" || cm.el[j] === "H") ? 1.2 : 1.75)) cb.push(i, j);
    }
    var co = V.buildSpheres(cm.atoms, cm.el, cb);
    Array.prototype.push.apply(P, co.pos); Array.prototype.push.apply(R, co.rad); Array.prototype.push.apply(C, co.col);
    for (i = 0; i < co.rad.length; i++) kind.push(3);
    for (i = 0; i < cm.q.length; i++) {
      P.push(cm.seg[3 * i], cm.seg[3 * i + 1], cm.seg[3 * i + 2]); R.push(0.13);
      var q = diverging(cm.q[i], cm.qmax); C.push(q[0], q[1], q[2]); kind.push(4);
    }
    var S = { pos: new Float32Array(P), rad: new Float32Array(R), col: new Float32Array(C), natoms: 0 };
    return { S: S, kind: kind };
  }
  function solventRad(X, mode) {
    var r = new Float32Array(X.S.rad);
    for (var i = 0; i < r.length; i++) {
      var k = X.kind[i], on = mode === "box" ? (k <= 2) : (k >= 3);
      if (!on) r[i] = 0;
    }
    return r;
  }
  function mountSolvent(box, viewer, controls) {
    load("aniline_water").then(function (d) {
      var X = solventScenes(d), mode = "box";
      viewer.setScene(X.S, 10.5, [0, 0, 0]);
      viewer.transition(solventRad(X, mode), null, 0);
      var b0 = viewer.bounds(solventRad(X, mode)); viewer.focus(b0.c, b0.r * 0.92, 0);
      var bBox = chip(T.water, true), bCos = chip(T.cosmo, false);
      function set(m) {
        mode = m; bBox.setAttribute("aria-pressed", m === "box"); bCos.setAttribute("aria-pressed", m === "cosmo");
        var r = solventRad(X, m), b = viewer.bounds(r); viewer.transition(r, null, 700); viewer.focus(b.c, b.r * (m === "box" ? 0.92 : 1.05), 700);
      }
      bBox.addEventListener("click", function () { set("box"); });
      bCos.addEventListener("click", function () { set("cosmo"); });
      controls.appendChild(bBox); controls.appendChild(bCos);
    }).catch(function () { box.dataset.failed = "1"; });
  }

  window.SiteResearch3D = { load: load, goldScene: goldScene, goldState: goldState };

  /* ---------------- wiring ---------------- */
  var test = document.createElement("canvas");
  if (!test.getContext || !test.getContext("webgl2")) return;

  document.querySelectorAll("figure[data-3d]").forEach(function (fig) {
    var frame = fig.querySelector(".film-frame"), video = frame.querySelector("video");
    var sw = el("div", "film-switch"); sw.setAttribute("role", "group"); sw.setAttribute("aria-label", T.view);
    var bMovie = chip(T.movie, true), b3d = chip(T.rotate, false);
    sw.appendChild(bMovie); sw.appendChild(b3d);
    fig.insertBefore(sw, frame);
    var stage = null, viewer = null;
    function to3d() {
      bMovie.setAttribute("aria-pressed", "false"); b3d.setAttribute("aria-pressed", "true");
      if (video) video.pause();
      frame.classList.add("is-3d");
      if (!stage) {
        stage = el("div", "viewer-stage");
        var canvas = el("canvas", "viewer-canvas"); canvas.tabIndex = 0;
        canvas.setAttribute("aria-label", T.canvas);
        var tools = el("div", "viewer-tools");
        var zin = el("button", "viewer-btn", "+"), zout = el("button", "viewer-btn", "−"), rs = el("button", "viewer-btn", "⟲");
        zin.type = zout.type = rs.type = "button";
        zin.setAttribute("aria-label", T.zin); zout.setAttribute("aria-label", T.zout); rs.setAttribute("aria-label", T.reset);
        tools.appendChild(zin); tools.appendChild(zout); tools.appendChild(rs);
        var hint = el("p", "viewer-hint", T.hint);
        var controls = el("div", "viewer-controls chips");
        stage.appendChild(canvas); stage.appendChild(tools); stage.appendChild(hint);
        frame.appendChild(stage);
        frame.parentNode.insertBefore(controls, frame.nextSibling);
        viewer = V.create(canvas, { spin: 0.15 });
        if (!viewer) { to2d(); sw.remove(); return; }
        zin.addEventListener("click", function () { viewer.zoomBy(1.2); });
        zout.addEventListener("click", function () { viewer.zoomBy(1 / 1.2); });
        rs.addEventListener("click", function () { viewer.reset(); });
        (fig.dataset["3d"] === "gold" ? mountGold : mountSolvent)(frame, viewer, controls);
        fig._controls = controls; fig._viewer = viewer;
      }
      stage.hidden = false; if (fig._controls) fig._controls.hidden = false;
    }
    function to2d() {
      bMovie.setAttribute("aria-pressed", "true"); b3d.setAttribute("aria-pressed", "false");
      frame.classList.remove("is-3d");
      if (stage) stage.hidden = true; if (fig._controls) fig._controls.hidden = true;
      if (video) { var p = video.play(); if (p && p.catch) p.catch(function () {}); }
    }
    b3d.addEventListener("click", to3d); bMovie.addEventListener("click", to2d);
  });
})();
