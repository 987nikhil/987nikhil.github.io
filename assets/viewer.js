/* SiteViewer: a small WebGL2 sphere renderer for the 3D structures on this site.
   Atoms (and bonds, as chains of small spheres) are drawn as ray-cast sphere impostors with the same
   two-light shading as the movies. Orthographic camera, drag to rotate, buttons or Ctrl+wheel to zoom.
   No dependencies. Returns null when WebGL2 is not available, so callers can keep the movie instead. */
(function () {
  "use strict";

  var VS = "#version 300 es\n" +
    "in vec2 corner; in vec3 center; in float radius; in vec3 color;\n" +
    "uniform mat3 rot; uniform vec2 zoom; uniform vec3 shift;\n" +
    "out vec2 uv; out vec3 col; out float vz; out float vr;\n" +
    "void main() {\n" +
    "  vec3 c = rot * (center - shift);\n" +
    "  uv = corner; col = color; vz = c.z; vr = radius;\n" +
    "  vec2 p = c.xy + corner * radius;\n" +
    "  gl_Position = vec4(p * zoom, 0.0, 1.0);\n" +
    "}\n";

  var FS = "#version 300 es\nprecision highp float;\n" +
    "in vec2 uv; in vec3 col; in float vz; in float vr;\n" +
    "uniform float depthRange;\n" +
    "out vec4 frag;\n" +
    "void main() {\n" +
    "  float d2 = dot(uv, uv); if (d2 > 1.0 || vr <= 0.0) discard;\n" +
    "  float nz = sqrt(1.0 - d2); vec3 n = vec3(uv, nz);\n" +
    "  float z = vz + nz * vr;\n" +
    "  gl_FragDepth = clamp(0.5 - 0.5 * z / depthRange, 0.0, 1.0);\n" +
    "  vec3 L1 = normalize(vec3(-0.45, 0.6, 0.66)); vec3 L2 = normalize(vec3(0.6, -0.2, 0.77));\n" +
    "  vec3 H = normalize(L1 + vec3(0.0, 0.0, 1.0));\n" +
    "  float d1 = max(dot(n, L1), 0.0), dd2 = max(dot(n, L2), 0.0);\n" +
    "  float spec = pow(max(dot(n, H), 0.0), 48.0) * 0.55;\n" +
    "  float rim = pow(1.0 - nz, 3.0);\n" +
    "  float cue = mix(0.70, 1.0, clamp(0.5 + 0.5 * z / depthRange, 0.0, 1.0));\n" +
    "  float lum = (0.42 + 0.55 * d1 + 0.22 * dd2) * (1.0 - 0.35 * rim) * cue;\n" +
    "  frag = vec4(min(col * lum + spec, 1.0), 1.0);\n" +
    "}\n";

  function shader(gl, type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }

  // 3x3 rotation helpers (row-major arrays of 9)
  function mul(a, b) {
    var r = new Array(9);
    for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++)
      r[3 * i + j] = a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j];
    return r;
  }
  function rotX(t) { var c = Math.cos(t), s = Math.sin(t); return [1, 0, 0, 0, c, -s, 0, s, c]; }
  function rotY(t) { var c = Math.cos(t), s = Math.sin(t); return [c, 0, s, 0, 1, 0, -s, 0, c]; }
  function orthonorm(m) {  // keep the accumulated rotation orthonormal (Gram-Schmidt on rows)
    var a = [m[0], m[1], m[2]], b = [m[3], m[4], m[5]];
    var la = Math.hypot(a[0], a[1], a[2]); a = a.map(function (v) { return v / la; });
    var d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; b = [b[0] - d * a[0], b[1] - d * a[1], b[2] - d * a[2]];
    var lb = Math.hypot(b[0], b[1], b[2]); b = b.map(function (v) { return v / lb; });
    var c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    return a.concat(b, c);
  }

  function hex(h) { h = h.replace("#", ""); return [0, 2, 4].map(function (i) { return parseInt(h.substr(i, 2), 16) / 255; }); }
  var CPK = { H: hex("F4F4F4"), C: hex("5A5F66"), N: hex("3D63D6"), O: hex("D93A2B"), A: hex("E2B33C") };
  var RAD = { H: 0.30, C: 0.42, N: 0.44, O: 0.42, A: 1.30 };
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* Build sphere lists. atoms: {pos:[x,y,z,...], el:"CHN..."}; bonds: flat index pairs. Bonds are chains of
     small spheres coloured half and half; they are tagged with the atom they belong to (owner) so that hiding
     an atom hides its half-bonds too. */
  function buildSpheres(pos, el, bonds, opt) {
    opt = opt || {};
    var n = el.length, P = [], R = [], C = [], owner = [];
    for (var i = 0; i < n; i++) {
      P.push(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
      R.push((opt.radius && opt.radius(i, el[i])) || RAD[el[i]] || 0.4);
      var c = CPK[el[i]] || [0.6, 0.6, 0.6]; C.push(c[0], c[1], c[2]); owner.push(i);
    }
    var step = opt.bondStep || 0.07, rb = opt.bondRadius || 0.13;
    for (var k = 0; k < (bonds || []).length; k += 2) {
      var a = bonds[k], b = bonds[k + 1];
      var dx = pos[3 * b] - pos[3 * a], dy = pos[3 * b + 1] - pos[3 * a + 1], dz = pos[3 * b + 2] - pos[3 * a + 2];
      var m = Math.max(2, Math.floor(Math.hypot(dx, dy, dz) / step));
      for (var s = 0; s <= m; s++) {
        var t = s / m, o = t < 0.5 ? a : b, cc = CPK[el[o]] || [0.6, 0.6, 0.6];
        P.push(pos[3 * a] + t * dx, pos[3 * a + 1] + t * dy, pos[3 * a + 2] + t * dz);
        R.push(rb); C.push(cc[0], cc[1], cc[2]); owner.push(o);
      }
    }
    return { pos: new Float32Array(P), rad: new Float32Array(R), col: new Float32Array(C), owner: new Int32Array(owner), natoms: n };
  }

  function create(canvas, opts) {
    opts = opts || {};
    var gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true });
    if (!gl) return null;
    var prog = gl.createProgram();
    try {
      gl.attachShader(prog, shader(gl, gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, shader(gl, gl.FRAGMENT_SHADER, FS));
    } catch (e) { return null; }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    var U = {}; ["rot", "zoom", "shift", "depthRange"].forEach(function (k) { U[k] = gl.getUniformLocation(prog, k); });
    var A = {}; ["corner", "center", "radius", "color"].forEach(function (k) { A[k] = gl.getAttribLocation(prog, k); });

    var vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    var quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(A.corner); gl.vertexAttribPointer(A.corner, 2, gl.FLOAT, false, 0, 0);
    var inst = gl.createBuffer();
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);

    var S = null, cur = null, from = null, to = null, tStart = 0, tDur = 0, cam = null;
    var rot = opts.rot ? opts.rot.slice() : mul(rotX(0.25), rotY(-0.5));
    var extent = 10, zoomF = 1, shift = [0, 0, 0], spin = opts.autoRotate === false || reduceMotion ? 0 : (opts.spin || 0.12);
    var visible = true, dirty = true, raf = 0, dpr = 1, last = 0, interacted = false;

    function upload() {
      var n = cur.rad.length, d = new Float32Array(n * 7);
      for (var i = 0; i < n; i++) {
        d[7 * i] = S.pos[3 * i]; d[7 * i + 1] = S.pos[3 * i + 1]; d[7 * i + 2] = S.pos[3 * i + 2];
        d[7 * i + 3] = cur.rad[i];
        d[7 * i + 4] = cur.col[3 * i]; d[7 * i + 5] = cur.col[3 * i + 1]; d[7 * i + 6] = cur.col[3 * i + 2];
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, inst);
      gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
      var st = 28;
      gl.enableVertexAttribArray(A.center); gl.vertexAttribPointer(A.center, 3, gl.FLOAT, false, st, 0); gl.vertexAttribDivisor(A.center, 1);
      gl.enableVertexAttribArray(A.radius); gl.vertexAttribPointer(A.radius, 1, gl.FLOAT, false, st, 12); gl.vertexAttribDivisor(A.radius, 1);
      gl.enableVertexAttribArray(A.color); gl.vertexAttribPointer(A.color, 3, gl.FLOAT, false, st, 16); gl.vertexAttribDivisor(A.color, 1);
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      var w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; dirty = true; }
    }

    function draw() {
      if (!S) return;
      resize();
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      var asp = canvas.width / canvas.height, half = extent / zoomF;
      var zx = asp >= 1 ? 1 / (half * asp) : 1 / half, zy = asp >= 1 ? 1 / half : asp / half;
      // column-major for GLSL: transpose of our row-major rotation
      gl.uniformMatrix3fv(U.rot, false, [rot[0], rot[3], rot[6], rot[1], rot[4], rot[7], rot[2], rot[5], rot[8]]);
      gl.uniform2f(U.zoom, zx, zy);
      gl.uniform3f(U.shift, shift[0], shift[1], shift[2]);
      gl.uniform1f(U.depthRange, extent * 1.6);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cur.rad.length);
    }

    function frame(t) {
      raf = 0;
      if (!visible) return;
      var dt = last ? Math.min((t - last) / 1000, 0.05) : 0; last = t;
      if (spin && !interacted) { rot = orthonorm(mul(rotY(spin * dt), rot)); dirty = true; }
      if (cam) {
        var ca = Math.min((t - cam.t0) / cam.ms, 1), ce = ca * ca * (3 - 2 * ca);
        extent = cam.e0 + ce * (cam.e1 - cam.e0);
        for (var q = 0; q < 3; q++) shift[q] = cam.s0[q] + ce * (cam.s1[q] - cam.s0[q]);
        dirty = true; if (ca >= 1) cam = null;
      }
      if (to) {
        var a = Math.min((t - tStart) / tDur, 1), e = a * a * (3 - 2 * a);
        for (var i = 0; i < cur.rad.length; i++) cur.rad[i] = from.rad[i] + e * (to.rad[i] - from.rad[i]);
        for (i = 0; i < cur.col.length; i++) cur.col[i] = from.col[i] + e * (to.col[i] - from.col[i]);
        upload(); dirty = true;
        if (a >= 1) to = null;
      }
      if (dirty) { draw(); dirty = false; }
      if ((spin && !interacted) || to || cam) raf = requestAnimationFrame(frame);
    }
    function kick() { if (!raf && visible) { last = 0; raf = requestAnimationFrame(frame); } }

    // pointer interaction: drag rotates (mouse: both axes; touch: horizontal only so the page still scrolls)
    var drag = null;
    canvas.addEventListener("pointerdown", function (e) {
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType === "touch" };
      if (!drag.touch) canvas.setPointerCapture(e.pointerId);
      interacted = true; canvas.classList.add("grabbing");
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x, dy = drag.touch ? 0 : e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      rot = orthonorm(mul(rotX(dy * 0.01), mul(rotY(dx * 0.01), rot)));
      dirty = true; kick();
    });
    function end() { drag = null; canvas.classList.remove("grabbing"); }
    canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("wheel", function (e) {
      if (!(e.ctrlKey || e.metaKey)) return;  // plain wheel keeps scrolling the page
      e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });
    canvas.addEventListener("keydown", function (e) {
      var k = e.key, step = 0.12, hit = true;
      if (k === "ArrowLeft") rot = orthonorm(mul(rotY(-step), rot));
      else if (k === "ArrowRight") rot = orthonorm(mul(rotY(step), rot));
      else if (k === "ArrowUp") rot = orthonorm(mul(rotX(-step), rot));
      else if (k === "ArrowDown") rot = orthonorm(mul(rotX(step), rot));
      else if (k === "+" || k === "=") zoomBy(1.15);
      else if (k === "-") zoomBy(1 / 1.15);
      else hit = false;
      if (hit) { e.preventDefault(); interacted = true; dirty = true; kick(); }
    });
    function zoomBy(f) { zoomF = Math.min(Math.max(zoomF * f, 0.5), 6); dirty = true; kick(); }

    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (en) {
        visible = en[0].isIntersecting; if (visible) { dirty = true; kick(); }
      }).observe(canvas);
    }
    if ("ResizeObserver" in window) new ResizeObserver(function () { dirty = true; kick(); }).observe(canvas);

    var api = {
      gl: gl,
      setScene: function (sph, ext, sh) {
        S = sph; extent = ext || extent; shift = sh || [0, 0, 0];
        cur = { rad: new Float32Array(sph.rad), col: new Float32Array(sph.col) }; to = null;
        upload(); dirty = true; kick();
      },
      // animate radii/colours to new values (Float32Arrays of the scene's length); ms = 0 for instant
      transition: function (rad, col, ms) {
        if (!S) return;
        if (!ms) { cur.rad.set(rad || cur.rad); cur.col.set(col || cur.col); to = null; upload(); dirty = true; kick(); return; }
        from = { rad: new Float32Array(cur.rad), col: new Float32Array(cur.col) };
        to = { rad: rad || from.rad, col: col || from.col }; tStart = performance.now(); tDur = ms; kick();
      },
      zoomBy: zoomBy,
      reset: function () { rot = opts.rot ? opts.rot.slice() : mul(rotX(0.25), rotY(-0.5)); zoomF = 1; interacted = false; dirty = true; kick(); },
      setSpin: function (v) { spin = reduceMotion ? 0 : v; interacted = false; kick(); },
      setExtent: function (e) { extent = e; dirty = true; kick(); },
      // glide the camera centre and half-height (Angstrom) to new values
      focus: function (sh, ext, ms) {
        if (!ms) { shift = sh.slice(); extent = ext; dirty = true; kick(); return; }
        cam = { s0: shift.slice(), s1: sh.slice(), e0: extent, e1: ext, t0: performance.now(), ms: ms }; kick();
      },
      // centre and radius of the spheres with radius > 0 in a radius array
      bounds: function (rad) {
        var c = [0, 0, 0], n = 0, r = 0, i;
        for (i = 0; i < rad.length; i++) if (rad[i] > 0) { c[0] += S.pos[3 * i]; c[1] += S.pos[3 * i + 1]; c[2] += S.pos[3 * i + 2]; n++; }
        if (!n) return { c: [0, 0, 0], r: 1 };
        c = c.map(function (v) { return v / n; });
        for (i = 0; i < rad.length; i++) if (rad[i] > 0)
          r = Math.max(r, Math.hypot(S.pos[3 * i] - c[0], S.pos[3 * i + 1] - c[1], S.pos[3 * i + 2] - c[2]) + rad[i]);
        return { c: c, r: r };
      },
      scene: function () { return S; },
      snapshot: function () { draw(); return canvas.toDataURL("image/png"); }
    };
    canvas._siteViewer = api;
    return api;
  }

  /* Mackay icosahedron with k shells (k = 1..), positions in Angstrom, nearest-neighbour distance nn. */
  function mackay(k, nn) {
    var p = (1 + Math.sqrt(5)) / 2, V = [];
    [-1, 1].forEach(function (a) { [-1, 1].forEach(function (b) { V.push([0, a, b * p], [a, b * p, 0], [b * p, 0, a]); }); });
    V = V.map(function (v) { return v.map(function (x) { return x / 2; }); });
    var E = [], F = [];
    function d(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
    for (var i = 0; i < 12; i++) for (var j = i + 1; j < 12; j++) if (Math.abs(d(V[i], V[j]) - 1) < 1e-6) E.push([i, j]);
    function isE(i, j) { return E.some(function (e) { return (e[0] === i && e[1] === j) || (e[0] === j && e[1] === i); }); }
    E.forEach(function (e) { for (var l = e[1] + 1; l < 12; l++) if (isE(e[0], l) && isE(e[1], l)) F.push([e[0], e[1], l]); });
    var out = [[0, 0, 0]], shellOf = [0];
    for (var s = 1; s <= k; s++) {
      V.forEach(function (v) { out.push(v.map(function (x) { return x * s; })); shellOf.push(s); });
      E.forEach(function (e) {
        for (var m = 1; m < s; m++) {
          out.push([0, 1, 2].map(function (c) { return V[e[0]][c] * s + (V[e[1]][c] - V[e[0]][c]) * m; })); shellOf.push(s);
        }
      });
      F.forEach(function (f) {
        for (var a = 1; a < s; a++) for (var b = 1; b < s - a; b++) {
          out.push([0, 1, 2].map(function (c) { return V[f[0]][c] * s + (V[f[1]][c] - V[f[0]][c]) * a + (V[f[2]][c] - V[f[0]][c]) * b; }));
          shellOf.push(s);
        }
      });
    }
    var pos = []; out.forEach(function (v) { pos.push(v[0] * nn, v[1] * nn, v[2] * nn); });
    return { pos: pos, shell: shellOf };
  }

  window.SiteViewer = { create: create, buildSpheres: buildSpheres, mackay: mackay, CPK: CPK, hex: hex, rotX: rotX, rotY: rotY, mul: mul };
})();
