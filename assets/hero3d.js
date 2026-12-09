/* Home page: a slowly turning Au147 Mackay icosahedron behind the portrait (uses viewer.js).
   Decorative only: aria-hidden, no pointer events, still for prefers-reduced-motion, paused when off screen. */
(function () {
  "use strict";
  var V = window.SiteViewer, host = document.querySelector(".hero");
  if (!V || !host || !window.matchMedia("(min-width: 801px)").matches) return;
  var c = document.createElement("canvas");
  c.className = "hero-cluster"; c.setAttribute("aria-hidden", "true");
  host.insertBefore(c, host.firstChild);
  var v = V.create(c, { spin: 0.1, rot: V.mul(V.rotX(0.35), V.rotY(0.4)) });
  if (!v) { c.remove(); return; }
  var M = V.mackay(3, 2.88), n = M.shell.length, el = "";
  for (var i = 0; i < n; i++) el += "A";
  var S = V.buildSpheres(M.pos, el, [], { radius: function () { return 1.36; } });
  // shade shells slightly differently so the layered structure reads at a glance
  var tone = [V.hex("F08A1C"), V.hex("F08A1C"), V.hex("F6CC4A"), V.hex("E2B33C")];
  for (i = 0; i < n; i++) { var t = tone[M.shell[i]]; S.col[3 * i] = t[0]; S.col[3 * i + 1] = t[1]; S.col[3 * i + 2] = t[2]; }
  v.setScene(S, 10.6, [0, 0, 0]);
  c.classList.add("ready");
})();
