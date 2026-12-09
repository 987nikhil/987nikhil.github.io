/* Four-zone explainer (research/four-zones.html): the viewer on the right follows the step in view on the left. */
(function () {
  "use strict";
  var V = window.SiteViewer, R = window.SiteResearch3D, box = document.getElementById("explainer");
  if (!box) return;
  var canvas = box.querySelector(".ex-canvas"), viewer = V && R && V.create(canvas, { spin: 0.09 });
  if (!viewer) { box.classList.add("no-3d"); }

  var ZC = { 2: V && V.hex("F08A1C"), 3: V && V.hex("F6CC4A"), 4: V && V.hex("B5C7D8") };
  var DIM = V && V.hex("E4DED3"), GOLD = V && V.CPK.A;
  // per step: colour for each gold zone (null = plain gold, "dim" = faded), zones hidden, camera ("all" or "contact"), counter
  var STEPS = [
    { col: { 2: GOLD, 3: GOLD, 4: GOLD }, hide: {}, cam: "all", count: 17579, sub: "if every atom is quantum" },
    { col: { 2: DIM, 3: DIM, 4: DIM }, hide: {}, cam: "contact", count: 42, sub: "zone 1 · the molecule" },
    { col: { 2: ZC[2], 3: DIM, 4: DIM }, hide: {}, cam: "contact", count: 175, sub: "+ zone 2 · 7 Au × 19" },
    { col: { 2: ZC[2], 3: ZC[3], 4: DIM }, hide: {}, cam: "contact", count: 191, sub: "+ zone 3 · 16 Au × 1" },
    { col: { 2: ZC[2], 3: ZC[3], 4: ZC[4] }, hide: {}, cam: "all", count: 191, sub: "+ zone 4 · 900 Au, response only" },
    { col: { 2: ZC[2], 3: ZC[3], 4: ZC[4] }, hide: { 4: true }, cam: "qm", count: 191, sub: "of 17 579 · about 1 %" }
  ];
  var countEl = document.getElementById("ex-count"), subEl = document.getElementById("ex-sub"), shown = 17579;
  function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " "); }
  function countTo(n) {
    var a = shown, t0 = performance.now(), ms = 700;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { shown = n; countEl.textContent = fmt(n); return; }
    (function tick(t) {
      var x = Math.min((t - t0) / ms, 1), e = 1 - Math.pow(1 - x, 3);
      countEl.textContent = fmt(a + (n - a) * e);
      if (x < 1) requestAnimationFrame(tick); else shown = n;
    })(t0);
  }

  var G = null, cur = -1;
  function apply(i, ms) {
    var st = STEPS[i];
    countTo(st.count); subEl.textContent = st.sub;
    if (!G) return;
    var S = G.S, rad = new Float32Array(S.rad), col = new Float32Array(S.col);
    for (var k = 0; k < rad.length; k++) {
      var z = G.zone[k];
      if (st.hide[z]) rad[k] = 0;
      if (z > 1 && k < S.natoms) { var c = st.col[z]; col[3 * k] = c[0]; col[3 * k + 1] = c[1]; col[3 * k + 2] = c[2]; }
    }
    viewer.transition(rad, col, ms);
    var sel = new Float32Array(rad.length);
    for (k = 0; k < rad.length; k++) sel[k] = (st.cam === "all" ? rad[k] : (G.zone[k] <= 3 ? rad[k] : 0));
    var b = viewer.bounds(sel);
    viewer.focus(b.c, b.r * (st.cam === "all" ? 1.04 : 1.5), ms);
  }
  function setStep(i) {
    if (i === cur) return; cur = i;
    box.querySelectorAll(".ex-step").forEach(function (s, k) { s.classList.toggle("on", k === i); });
    apply(i, 900);
  }

  if (viewer) {
    R.load("au923_pyridine").then(function (d) {
      G = R.goldScene(d);
      viewer.setScene(G.S, 19, [0, 2.5, 0]);
      apply(cur < 0 ? 0 : cur, 0);
      box.classList.add("ready");
    }).catch(function () { box.classList.add("no-3d"); });
  }

  var steps = box.querySelectorAll(".ex-step");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (en) {
      en.forEach(function (e) { if (e.isIntersecting) setStep(+e.target.dataset.step); });
    }, { rootMargin: "-45% 0px -45% 0px" });
    steps.forEach(function (s) { io.observe(s); });
  }
  setStep(0);
})();
