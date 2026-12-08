/* WebGL2 sphere-impostor renderer: each instance is a ray-traced sphere on a camera-facing quad. */
(function (root) {
  "use strict";

  const VERT = `#version 300 es
  layout(location=0) in vec2 a_corner;
  layout(location=1) in vec4 a_sphere;
  layout(location=2) in vec4 a_color;
  uniform mat3 u_rot;
  uniform vec3 u_center;
  uniform vec2 u_pan;
  uniform float u_camDist;
  uniform mat4 u_proj;
  uniform float u_clipZ;
  uniform float u_persp;
  out vec3 v_center;
  out float v_radius;
  out vec3 v_quad;
  out vec3 v_color;
  out float v_flags;
  void main() {
    vec3 c = u_rot * (a_sphere.xyz - u_center);
    float flags = a_color.w;
    if (mod(flags, 2.0) > 0.5 && c.z > u_clipZ) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    c.xy += u_pan;
    c.z -= u_camDist;
    float r = a_sphere.w;
    vec3 q;
    if (u_persp > 0.5) {
      float zq = c.z + r;
      q = vec3(c.xy * (zq / c.z) + a_corner * r * 1.25, zq);
    } else {
      q = vec3(c.xy + a_corner * r * 1.02, c.z + r);
    }
    v_center = c; v_radius = r; v_quad = q; v_color = a_color.rgb; v_flags = flags;
    gl_Position = u_proj * vec4(q, 1.0);
  }`;

  const FRAG = `#version 300 es
  precision highp float;
  in vec3 v_center;
  in float v_radius;
  in vec3 v_quad;
  in vec3 v_color;
  in float v_flags;
  uniform mat4 u_proj;
  uniform float u_persp;
  uniform vec3 u_bg;
  uniform float u_fog;
  uniform float u_fogFront;
  uniform float u_fogBack;
  uniform vec3 u_highlight;
  out vec4 outColor;
  void main() {
    vec3 ro = u_persp > 0.5 ? vec3(0.0) : vec3(v_quad.xy, 0.0);
    vec3 rd = u_persp > 0.5 ? normalize(v_quad) : vec3(0.0, 0.0, -1.0);
    vec3 oc = ro - v_center;
    float b = dot(oc, rd);
    float c = dot(oc, oc) - v_radius * v_radius;
    float h = b * b - c;
    if (h < 0.0) discard;
    float t = -b - sqrt(h);
    vec3 hit = ro + t * rd;
    vec3 N = (hit - v_center) / v_radius;
    vec4 clip = u_proj * vec4(hit, 1.0);
    gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);

    vec3 V = -rd;
    vec3 L = normalize(vec3(-0.45, 0.62, 0.65));
    float diff = max(dot(N, L), 0.0);
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 56.0);
    float facing = max(dot(N, V), 0.0);
    vec3 col = v_color * (0.30 + 0.74 * diff);
    col *= mix(0.55, 1.0, smoothstep(0.0, 0.45, facing));
    col += vec3(0.32) * spec;
    float f = clamp((u_fogFront - hit.z) / max(u_fogFront - u_fogBack, 1e-3), 0.0, 1.0);
    col = mix(col, u_bg, f * u_fog);
    if (v_flags > 1.5) col = mix(col, u_highlight, (1.0 - smoothstep(0.2, 0.55, facing)) * 0.95);
    outColor = vec4(col, 1.0);
  }`;

  function compile(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }

  const mat3MulVec = (R, v) => [
    R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2],
    R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2],
    R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2]];

  class SphereView {
    constructor(canvas) {
      const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
      if (!gl) throw new Error("WebGL2 is not available in this browser.");
      this.gl = gl; this.canvas = canvas;
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      this.prog = prog;
      this.u = {};
      for (const name of ["u_rot", "u_center", "u_pan", "u_camDist", "u_proj", "u_clipZ", "u_persp", "u_bg", "u_fog", "u_fogFront", "u_fogBack", "u_highlight"]) {
        this.u[name] = gl.getUniformLocation(prog, name);
      }
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      const quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.inst = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
      gl.vertexAttribDivisor(1, 1);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
      gl.vertexAttribDivisor(2, 1);
      gl.bindVertexArray(null);
      this.count = 0;
      this.data = new Float32Array(0);
      this.cam = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], center: [0, 0, 0], pan: [0, 0], zoom: 1, extent: 10, perspective: false, cut: 1 };
      this.style = { bg: [1, 1, 1], fog: 0.45, highlight: [0.1, 0.1, 0.1], transparent: false };
    }

    // data: Float32Array of [x, y, z, r, red, green, blue, flags] per sphere. flags: 1 = clippable, 2 = highlighted.
    setInstances(data) {
      const gl = this.gl;
      this.data = data;
      this.count = data.length / 8;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    }

    frame(W, H) {
      const c = this.cam, e = c.extent;
      const fov = (30 * Math.PI) / 180, f = 1 / Math.tan(fov / 2);
      const portrait = Math.max(1, H / W); // fit the extent into the shorter side
      let camDist, proj, halfH = 0;
      if (c.perspective) {
        camDist = Math.max(e * 1.25, (e * 1.12 * f * portrait) / c.zoom);
        const near = Math.max(0.05, camDist - e * 1.6), far = camDist + e * 1.6;
        const a = W / H;
        proj = [f / a, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
      } else {
        camDist = e * 3;
        halfH = (e * 1.08 * portrait) / c.zoom;
        const halfW = halfH * (W / H), near = 0.1, far = camDist + e * 3;
        proj = [1 / halfW, 0, 0, 0, 0, 1 / halfH, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1];
      }
      return { camDist, proj, halfH, f, W, H };
    }

    render(W, H, dpr) {
      const gl = this.gl, c = this.cam, s = this.style;
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(s.bg[0], s.bg[1], s.bg[2], s.transparent ? 0 : 1);
      gl.clearDepth(1);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!this.count) return;
      const fr = this.frame(W, H);
      this.last = fr;
      gl.useProgram(this.prog);
      const R = c.R;
      gl.uniformMatrix3fv(this.u.u_rot, false, [R[0][0], R[1][0], R[2][0], R[0][1], R[1][1], R[2][1], R[0][2], R[1][2], R[2][2]]);
      gl.uniform3fv(this.u.u_center, c.center);
      gl.uniform2fv(this.u.u_pan, c.pan);
      gl.uniform1f(this.u.u_camDist, fr.camDist);
      gl.uniformMatrix4fv(this.u.u_proj, false, fr.proj);
      gl.uniform1f(this.u.u_clipZ, (2 * c.cut - 1) * c.extent);
      gl.uniform1f(this.u.u_persp, c.perspective ? 1 : 0);
      gl.uniform3fv(this.u.u_bg, s.bg);
      gl.uniform1f(this.u.u_fog, s.transparent ? 0 : s.fog);
      gl.uniform1f(this.u.u_fogFront, -fr.camDist + c.extent * 0.6);
      gl.uniform1f(this.u.u_fogBack, -fr.camDist - c.extent);
      gl.uniform3fv(this.u.u_highlight, s.highlight);
      gl.bindVertexArray(this.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
      gl.bindVertexArray(null);
    }

    // Screen position (CSS px), screen radius and view depth of sphere k, or null if it is cut away.
    project(k) {
      const fr = this.last, c = this.cam, d = this.data, o = k * 8;
      if (!fr) return null;
      const v = mat3MulVec(c.R, [d[o] - c.center[0], d[o + 1] - c.center[1], d[o + 2] - c.center[2]]);
      if ((d[o + 7] % 2) >= 1 && v[2] > (2 * c.cut - 1) * c.extent) return null;
      const x = v[0] + c.pan[0], y = v[1] + c.pan[1], z = v[2] - fr.camDist, r = d[o + 3];
      let sx, sy, sr;
      if (c.perspective) {
        const a = fr.W / fr.H;
        sx = (0.5 + (fr.f / a) * x / (-z) * 0.5) * fr.W;
        sy = (0.5 - fr.f * y / (-z) * 0.5) * fr.H;
        sr = (fr.f * r / (-z)) * 0.5 * fr.H;
      } else {
        const k2 = fr.H / (2 * fr.halfH);
        sx = fr.W / 2 + x * k2; sy = fr.H / 2 - y * k2; sr = r * k2;
      }
      return { x: sx, y: sy, r: sr, z };
    }

    // Front-most sphere under a screen point, restricted to [from, to).
    pick(px, py, from = 0, to = this.count) {
      let best = null;
      for (let k = from; k < to; k++) {
        const p = this.project(k);
        if (!p) continue;
        const dd = (px - p.x) ** 2 + (py - p.y) ** 2;
        if (dd > p.r * p.r) continue;
        const front = p.z + this.data[k * 8 + 3] * Math.sqrt(1 - dd / (p.r * p.r));
        if (!best || front > best.front) best = { k, front, p };
      }
      return best;
    }
  }

  root.SphereView = SphereView;
})(typeof self !== "undefined" ? self : this);
