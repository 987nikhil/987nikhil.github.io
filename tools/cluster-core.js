/* Geometry core for the cluster builder: cluster generation and site analysis.
   Loaded both by the page and by cluster-worker.js (importScripts). */
(function (root) {
  "use strict";

  const PHI = (1 + Math.sqrt(5)) / 2;
  const MAX_SHELLS = 13;
  // [atoms, centre, A, B] in half-lattice units: |x|+|y|+|z| <= A cuts {111}, max|x_i| <= B cuts {100}
  const TRUNC_OCT = [[38, "octa", 3, 2], [79, "atom", 4, 3], [140, "octa", 5, 4], [201, "atom", 6, 4],
    [314, "octa", 7, 5], [405, "atom", 8, 5], [586, "octa", 9, 6], [1289, "atom", 12, 8],
    [2406, "octa", 15, 10], [4033, "atom", 18, 12], [6266, "octa", 21, 14]];
  const CN_MAX_SITE = { top: 12, bridge: 18, hollow3: 22, hollow4: 26 };

  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.sqrt(dot(a, a));
  const dist = (a, b) => len(sub(a, b));
  const unit = (a) => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 1]; };
  const centroid = (ps) => mul(ps.reduce(add, [0, 0, 0]), 1 / ps.length);

  function shellCount(k) { return (10 * k ** 3 + 15 * k ** 2 + 11 * k + 3) / 3; }

  function sizeOptions(shape) {
    if (shape === "to") return TRUNC_OCT.map((t, i) => ({ value: i, n: t[0], label: `${t[0]} atoms` }));
    return Array.from({ length: MAX_SHELLS }, (_, i) => ({ value: i, n: shellCount(i + 1), label: `${shellCount(i + 1)} atoms · ${i + 1} shell${i ? "s" : ""}` }));
  }

  function mackay(shells, d) {
    const v = [];
    for (const s1 of [-1, 1]) for (const s2 of [-1, 1]) {
      v.push([0, s1 / 2, (s2 * PHI) / 2], [s1 / 2, (s2 * PHI) / 2, 0], [(s2 * PHI) / 2, 0, s1 / 2]);
    }
    const isEdge = (a, b) => Math.abs(dist(a, b) - 1) < 1e-6;
    const faces = [];
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
      if (isEdge(v[i], v[j]) && isEdge(v[i], v[k]) && isEdge(v[j], v[k])) faces.push([v[i], v[j], v[k]]);
    }
    const pts = new Map();
    const put = (p) => pts.set(p.map((x) => x.toFixed(4)).join(","), p);
    put([0, 0, 0]);
    for (let s = 1; s <= shells; s++) {
      for (const [A, B, C] of faces) {
        for (let a = 0; a <= s; a++) for (let b = 0; b <= s - a; b++) put(add(add(mul(A, a), mul(B, b)), mul(C, s - a - b)));
      }
    }
    return [...pts.values()].map((p) => mul(p, d));
  }

  function fccCut(centre, A, B, d) {
    const c = centre === "octa" ? [1, 0, 0] : [0, 0, 0];
    const L = A + 2, out = [];
    for (let x = -L; x <= L; x++) for (let y = -L; y <= L; y++) for (let z = -L; z <= L; z++) {
      if ((((x + y + z) % 2) + 2) % 2 !== 0) continue;
      const r = [x - c[0], y - c[1], z - c[2]];
      if (Math.abs(r[0]) + Math.abs(r[1]) + Math.abs(r[2]) <= A + 1e-9 && Math.max(Math.abs(r[0]), Math.abs(r[1]), Math.abs(r[2])) <= B + 1e-9) {
        out.push(mul(r, d / Math.SQRT2));
      }
    }
    return out;
  }

  // Ino/Marks decahedron (same construction as ase.cluster.Decahedron): p atoms on the (100) edges
  // perpendicular to the five-fold axis, q along it, r = Marks re-entrance depth. Large q gives pentatwinned rods.
  function decahedron(p, q, r, d) {
    const t = (2 * Math.PI) / 5, b = d, a = (b * Math.sqrt(3)) / 2;
    const verts = [0, 1, 2, 3, 4].map((k) => [a * Math.cos(t * k + Math.PI / 2), a * Math.sin(t * k + Math.PI / 2)]);
    const h = p + q + 2 * r - 1, g = h - q + 1, out = [];
    for (let j = 0; j < h; j++) out.push([0, 0, j * b - ((h - 1) * b) / 2]);
    for (let n = 1; n < h; n++) {
      if (n >= g) continue;
      for (let m = 0; m < 5; m++) {
        const v1 = verts[(m + 4) % 5], v2 = verts[m];
        for (let i = 0; i < n; i++) {
          if (!(n - i < g - r && i < g - r)) continue;
          for (let j = 0; j < h - n; j++) {
            out.push([(n - i) * v1[0] + i * v2[0], (n - i) * v1[1] + i * v2[1], j * b - ((h - n - 1) * b) / 2]);
          }
        }
      }
    }
    return out;
  }

  // fcc lattice points in half-lattice units (integer, even coordinate sum; nearest-neighbour vector (1,1,0)).
  // keep() sees coordinates relative to `offset` in half-lattice units; offset [1,0,0] centres on an octahedral hole.
  function fccSelect(L, keep, d, offset = [0, 0, 0]) {
    const s = d / Math.SQRT2, out = [];
    const [Lx, Ly, Lz] = L.map((b) => Math.ceil(b) + 2);
    for (let x = -Lx; x <= Lx; x++) for (let y = -Ly; y <= Ly; y++) for (let z = -Lz; z <= Lz; z++) {
      if ((((x + y + z) % 2) + 2) % 2 !== 0) continue;
      const r = [x - offset[0], y - offset[1], z - offset[2]];
      if (keep(Math.abs(r[0]), Math.abs(r[1]), Math.abs(r[2]))) out.push(mul(r, s));
    }
    return out;
  }

  // Close-packed (111) layers stacked along z: ABC… with an optional mirror (twin) plane in the middle layer.
  // inLayer(u, v) receives coordinates in units of d along a1 = (1,0) and a2 = (1/2, √3/2).
  function stackLayers(layers, twin, inLayer, span, d) {
    const out = [], hz = d * Math.sqrt(2 / 3), mid = Math.floor((layers - 1) / 2);
    for (let k = 0; k < layers; k++) {
      const seq = twin && k > mid ? 2 * mid - k : k;
      const sh = (((seq % 3) + 3) % 3) / 3;
      for (let i = -span; i <= span; i++) for (let j = -span; j <= span; j++) {
        const u = i + sh, v = j + sh;
        if (inLayer(u, v)) out.push([d * (u + v / 2), d * (v * Math.sqrt(3)) / 2, k * hz]);
      }
    }
    return out;
  }

  const recenter = (pts) => { const c = centroid(pts); return pts.map((p) => sub(p, c)); };
  const E = 1e-6;
  const parity = (n) => (n % 2 ? [1, 0, 0] : [0, 0, 0]);

  // Parameter schema per shape. Lengths are in nm; counts are atoms or atomic layers.
  const SHAPES = {
    ico: { label: "Mackay icosahedron", group: "Magic-number clusters", magic: true },
    cubo: { label: "Cuboctahedron", group: "Magic-number clusters", magic: true },
    to: { label: "Truncated octahedron", group: "Magic-number clusters", magic: true },
    deca: {
      label: "Decahedron (Ino / Marks)", group: "Twinned particles",
      params: [
        { key: "p", label: "Atoms on (100) edge ⊥ axis", min: 2, max: 14, step: 1, value: 3 },
        { key: "q", label: "Atoms on edge ∥ 5-fold axis", min: 1, max: 14, step: 1, value: 2 },
        { key: "r", label: "Marks re-entrance depth", min: 0, max: 5, step: 1, value: 1 },
      ],
    },
    ptrod: {
      label: "Pentatwinned nanorod", group: "Twinned particles",
      params: [
        { key: "p", label: "Atoms on (100) side edge", min: 2, max: 10, step: 1, value: 4 },
        { key: "length", label: "Length (nm)", min: 1.5, max: 40, step: 0.5, value: 8 },
        { key: "r", label: "Marks re-entrance depth", min: 0, max: 3, step: 1, value: 0 },
      ],
    },
    rod: {
      label: "Single-crystal nanorod", group: "Single-crystal fcc",
      params: [
        { key: "diameter", label: "Diameter (nm)", min: 1, max: 6, step: 0.1, value: 2 },
        { key: "length", label: "Length (nm)", min: 1.5, max: 30, step: 0.5, value: 6 },
        { key: "chamfer", label: "End chamfer (0–1)", min: 0, max: 1, step: 0.1, value: 0.5 },
      ],
    },
    cube: {
      label: "Nanocube", group: "Single-crystal fcc",
      params: [
        { key: "n", label: "Atoms on cube edge", min: 2, max: 30, step: 1, value: 8 },
        { key: "corner", label: "Corner cut, {111} layers", min: 0, max: 12, step: 1, value: 1 },
        { key: "edge", label: "Edge cut, {110} layers", min: 0, max: 12, step: 1, value: 0 },
      ],
    },
    octa: {
      label: "Octahedron", group: "Single-crystal fcc",
      params: [
        { key: "n", label: "Atoms on octahedron edge", min: 2, max: 34, step: 1, value: 8 },
        { key: "corner", label: "Corner cut, {100} layers", min: 0, max: 15, step: 1, value: 0 },
      ],
    },
    sphere: {
      label: "Sphere (fcc cut)", group: "Single-crystal fcc",
      params: [{ key: "diameter", label: "Diameter (nm)", min: 0.8, max: 8, step: 0.1, value: 2.5 }],
    },
    prism: {
      label: "Triangular nanoprism", group: "Plates",
      params: [
        { key: "n", label: "Atoms on triangle edge", min: 3, max: 70, step: 1, value: 20 },
        { key: "layers", label: "(111) layers", min: 1, max: 20, step: 1, value: 4 },
        { key: "corner", label: "Corner truncation (atoms)", min: 0, max: 23, step: 1, value: 2 },
        { key: "twin", label: "Central twin plane", type: "bool", value: 1 },
      ],
    },
  };

  const GENERATORS = {
    deca: ({ p, q, r }, d) => decahedron(p, q, r, d),
    // h atoms along the axis span (h-1)·d; the tips come out as {111} pentagonal pyramids.
    ptrod: ({ p, length, r }, d) => {
      const h = Math.max(p + 2 * r, Math.round((length * 10) / d) + 1);
      return decahedron(p, Math.max(1, h - p - 2 * r + 1), r, d);
    },
    // Octagonal {100}/{110} cross-section along [001], {111} chamfers at the ends.
    rod: ({ diameter, length, chamfer }, d) => {
      const s = d / Math.SQRT2;
      const R = ((diameter * 10) / 2 - d / 2) / s, Lz = ((length * 10) / 2 - d / 2) / s;
      const C = Lz + R * (1 - chamfer) * 1.2 + (chamfer === 0 ? 1e9 : 0);
      return fccSelect([R, R, Lz], (x, y, z) => x <= R + E && y <= R + E && x + y <= R * Math.SQRT2 + E &&
        z <= Lz + E && x + y + z <= C + E, d);
    },
    cube: ({ n, corner, edge }, d) => {
      const B = n - 1;
      return fccSelect([B, B, B], (x, y, z) => Math.max(x, y, z) <= B + E && x + y + z <= 3 * B - 2 * corner + E &&
        x + y <= 2 * B - edge + E && y + z <= 2 * B - edge + E && x + z <= 2 * B - edge + E, d, parity(B));
    },
    octa: ({ n, corner }, d) => {
      const A = n - 1;
      return fccSelect([A, A, A], (x, y, z) => x + y + z <= A + E && Math.max(x, y, z) <= A - corner + E, d, parity(A));
    },
    sphere: ({ diameter }, d) => {
      const R = ((diameter * 10) / 2 - d / 2) / (d / Math.SQRT2);
      return fccSelect([R, R, R], (x, y, z) => x * x + y * y + z * z <= R * R + E, d);
    },
    // Triangle i·a1 + j·a2 with i, j ≥ 0 and i + j ≤ n-1, corners cut by t atoms; t ≈ n/3 gives a hexagonal plate.
    prism: ({ n, layers, corner, twin }, d) => {
      const m = n - 1, t = Math.min(corner, Math.floor(m / 2));
      return stackLayers(layers, !!twin, (u, v) => u >= -E && v >= -E && u + v <= m + E &&
        u <= m - t + E && v <= m - t + E && u + v >= t - E, n + 2, d);
    },
  };

  const MAX_ATOMS = 20000;

  // spec: { shape, size } for magic-number shapes, { shape, params } otherwise.
  function generate(spec, d) {
    const { shape } = spec;
    let pts;
    if (shape === "ico") pts = mackay(spec.size + 1, d);
    else if (shape === "cubo") pts = fccCut("atom", 2 * (spec.size + 1), spec.size + 1, d);
    else if (shape === "to") { const [, centre, A, B] = TRUNC_OCT[spec.size]; pts = fccCut(centre, A, B, d); }
    else if (GENERATORS[shape]) {
      const params = {};
      for (const p of SHAPES[shape].params) params[p.key] = spec.params && Number.isFinite(+spec.params[p.key]) ? +spec.params[p.key] : p.value;
      pts = recenter(GENERATORS[shape](params, d));
    } else throw new Error(`Unknown shape "${shape}".`);
    if (pts.length > MAX_ATOMS) throw new Error(`${pts.length} atoms is above the ${MAX_ATOMS}-atom limit; choose a smaller size.`);
    if (pts.length < 4) throw new Error("These settings give fewer than four atoms; choose a larger size.");
    return pts;
  }

  // Uniform grid for fixed-radius neighbour queries.
  function makeGrid(atoms, cell) {
    let lo = [Infinity, Infinity, Infinity];
    for (const p of atoms) lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1]), Math.min(lo[2], p[2])];
    const key = (i, j, k) => `${i},${j},${k}`;
    const idx = (p) => [0, 1, 2].map((a) => Math.floor((p[a] - lo[a]) / cell));
    const cells = new Map();
    atoms.forEach((p, n) => {
      const c = idx(p), k = key(c[0], c[1], c[2]);
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(n);
    });
    function near(p, r, fn) {
      const c = idx(p), reach = Math.ceil(r / cell), r2 = r * r;
      for (let i = c[0] - reach; i <= c[0] + reach; i++)
        for (let j = c[1] - reach; j <= c[1] + reach; j++)
          for (let k = c[2] - reach; k <= c[2] + reach; k++) {
            const list = cells.get(key(i, j, k));
            if (!list) continue;
            for (const n of list) {
              const a = atoms[n], dx = a[0] - p[0], dy = a[1] - p[1], dz = a[2] - p[2];
              const q = dx * dx + dy * dy + dz * dz;
              if (q <= r2) fn(n, q);
            }
          }
    }
    return { near };
  }

  function analyze(atoms, d) {
    const n = atoms.length;
    const grid = makeGrid(atoms, 1.2 * d);
    const nb = Array.from({ length: n }, () => []);
    atoms.forEach((p, i) => grid.near(p, 1.2 * d, (j) => { if (j !== i) nb[i].push(j); }));
    const nbSet = nb.map((l) => new Set(l));
    const cn = nb.map((l) => l.length);
    const gcn = nb.map((l) => l.reduce((s, j) => s + cn[j], 0) / 12);
    const surf = cn.map((c) => c < 12);
    const surfIdx = [];
    for (let i = 0; i < n; i++) if (surf[i]) surfIdx.push(i);
    const sites = [];

    const siteGcn = (idx, kind) => {
      const set = new Set();
      for (const i of idx) for (const j of nb[i]) set.add(j);
      for (const i of idx) set.delete(i);
      let s = 0;
      for (const j of set) s += cn[j];
      return s / CN_MAX_SITE[kind];
    };

    const makeSite = (kind, idx) => {
      const pos = centroid(idx.map((i) => atoms[i]));
      const local = [];
      grid.near(pos, 1.8 * d, (j) => local.push(atoms[j]));
      let w = sub(pos, centroid(local));
      if (len(w) < 1e-3 * d) w = pos;
      let normal;
      if (idx.length >= 3) {
        const [a, b, c] = idx.map((i) => atoms[i]);
        const plane = idx.length === 4
          ? cross(sub(atoms[idx[2]], atoms[idx[0]]), sub(atoms[idx[3]], atoms[idx[1]]))
          : cross(sub(b, a), sub(c, a));
        normal = unit(dot(plane, w) < 0 ? mul(plane, -1) : plane);
      } else if (idx.length === 2) {
        const axis = unit(sub(atoms[idx[1]], atoms[idx[0]]));
        normal = unit(sub(w, mul(axis, dot(w, axis))));
      } else {
        normal = unit(w);
      }
      let type = kind;
      if (kind === "hollow3") {
        let hcp = false;
        grid.near(pos, 1.2 * d, (k) => {
          if (hcp || idx.includes(k)) return;
          const r = sub(atoms[k], pos), h = dot(r, normal);
          if (h < -0.3 * d && h > -1.1 * d && len(sub(r, mul(normal, h))) < 0.35 * d) hcp = true;
        });
        type = hcp ? "hollow-hcp" : "hollow-fcc";
      }
      const g = siteGcn(idx, kind);
      const sig = idx.map((i) => cn[i]).sort((a, b) => a - b).join("–");
      sites.push({ type, atoms: idx, pos, normal, sig, gcn: g, key: `${type}|${sig}|${g.toFixed(2)}` });
    };

    for (const i of surfIdx) makeSite("top", [i]);
    for (const i of surfIdx) for (const j of nb[i]) if (j > i && surf[j]) makeSite("bridge", [i, j]);
    for (const i of surfIdx) for (const j of nb[i]) {
      if (j <= i || !surf[j]) continue;
      for (const k of nb[j]) if (k > j && surf[k] && nbSet[i].has(k)) makeSite("hollow3", [i, j, k]);
    }
    const lo = 1.29 * d, hi = 1.53 * d, seen = new Set();
    for (const i of surfIdx) {
      grid.near(atoms[i], hi, (j, q) => {
        if (j <= i || !surf[j] || q < lo * lo) return;
        const common = nb[i].filter((x) => surf[x] && nbSet[j].has(x));
        for (let p = 0; p < common.length; p++) for (let r = p + 1; r < common.length; r++) {
          const k = common[p], l = common[r], dkl = dist(atoms[k], atoms[l]);
          if (dkl < lo || dkl > hi) continue;
          const key = [i, j, k, l].sort((x, y) => x - y).join(",");
          if (seen.has(key)) continue;
          seen.add(key);
          makeSite("hollow4", [i, k, j, l]);
        }
      });
    }

    const order = ["top", "bridge", "hollow-fcc", "hollow-hcp", "hollow4"];
    const classes = new Map();
    for (const s of sites) {
      if (!classes.has(s.key)) classes.set(s.key, { key: s.key, type: s.type, sig: s.sig, gcn: s.gcn, count: 0 });
      classes.get(s.key).count++;
    }
    const classList = [...classes.values()].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.gcn - b.gcn);
    return { nb, cn, gcn, surf, surfCount: surfIdx.length, sites, classList };
  }

  // ---------- EMT (port of ase.calculators.emt, ASE 3.28, single element, asap_cutoff = False) ----------
  const EMT_PAR = { // E0 eV, s0 bohr, V0 eV, eta2 1/bohr, kappa 1/bohr, lambda 1/bohr, n0 1/bohr^3
    Al: [-3.28, 3.00, 1.493, 1.240, 2.000, 1.169, 0.00700], Cu: [-3.51, 2.67, 2.476, 1.652, 2.740, 1.906, 0.00910],
    Ag: [-2.96, 3.01, 2.132, 1.652, 2.790, 1.892, 0.00547], Au: [-3.80, 3.00, 2.321, 1.674, 2.873, 2.182, 0.00703],
    Ni: [-4.44, 2.60, 3.673, 1.669, 2.757, 1.948, 0.01030], Pd: [-3.90, 2.87, 2.773, 1.818, 3.107, 2.155, 0.00688],
    Pt: [-5.85, 2.90, 4.067, 1.812, 3.145, 2.192, 0.00802],
  };
  const ASE_BOHR = 0.52917721067; // ase.units.Bohr (CODATA 2014)
  const EMT_BETA = 1.809;
  const EMT_MAXS0 = 3.01; // largest s0 of ASE's full table (Ag); asap_cutoff=False uses the whole table

  function emtModel(el) {
    const p = EMT_PAR[el];
    if (!p) throw new Error(`No EMT parameters for ${el}.`);
    const r1nn = EMT_BETA * EMT_MAXS0 * ASE_BOHR, rc = r1nn * 0.5 * (Math.sqrt(3) + 2);
    const acut = Math.log(1 / 1e-4 - 1) / (2 * r1nn - rc), rcList = rc + 0.5;
    const s0 = p[1] * ASE_BOHR, eta2 = p[3] / ASE_BOHR, kappa = p[4] / ASE_BOHR, lambda = p[5] / ASE_BOHR;
    let g1 = 0, g2 = 0;
    [12, 6, 24].forEach((n, k) => {
      const r = EMT_BETA * s0 * Math.sqrt(k + 1), w = 1 / (1 + Math.exp(acut * (r - rc)));
      g1 += (n * w / 12) * Math.exp(-eta2 * (r - EMT_BETA * s0));
      g2 += (n * w / 12) * Math.exp((-kappa / EMT_BETA) * (r - EMT_BETA * s0));
    });
    return { E0: p[0], V0: p[2], s0, eta2, kappa, lambda, rc, acut, rcList, inv12g1: 1 / (12 * g1), c2: (-0.5 * p[2]) / g2 };
  }

  // Half pair list within rcut (cell list on a flat Float64Array of positions).
  function pairList(X, n, rcut) {
    const lo = [Infinity, Infinity, Infinity];
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) lo[a] = Math.min(lo[a], X[3 * i + a]);
    const cells = new Map(), key = (i, j, k) => (i * 4096 + j) * 4096 + k;
    const cidx = new Int32Array(3 * n);
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < 3; a++) cidx[3 * i + a] = Math.floor((X[3 * i + a] - lo[a]) / rcut);
      const k = key(cidx[3 * i], cidx[3 * i + 1], cidx[3 * i + 2]);
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(i);
    }
    const I = [], J = [], r2 = rcut * rcut;
    for (let i = 0; i < n; i++) {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const list = cells.get(key(cidx[3 * i] + dx, cidx[3 * i + 1] + dy, cidx[3 * i + 2] + dz));
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const ex = X[3 * j] - X[3 * i], ey = X[3 * j + 1] - X[3 * i + 1], ez = X[3 * j + 2] - X[3 * i + 2];
          if (ex * ex + ey * ey + ez * ez < r2) { I.push(i); J.push(j); }
        }
      }
    }
    return { I: Int32Array.from(I), J: Int32Array.from(J) };
  }

  // Energy (eV, ASE convention: E0 subtracted per atom) and forces (eV/Å) into F.
  function emtEval(m, X, n, pl, F) {
    const { I, J } = pl, np = I.length, B = EMT_BETA;
    const sig1 = new Float64Array(n), eAS = new Float64Array(n), deds = new Float64Array(n);
    const R = new Float64Array(np), S1 = new Float64Array(np), S2 = new Float64Array(np), DW = new Float64Array(np);
    for (let k = 0; k < np; k++) {
      const i = I[k], j = J[k];
      const dx = X[3 * j] - X[3 * i], dy = X[3 * j + 1] - X[3 * i + 1], dz = X[3 * j + 2] - X[3 * i + 2];
      const r = Math.sqrt(dx * dx + dy * dy + dz * dz);
      R[k] = r;
      if (r >= m.rcList) continue;
      const w = 1 / (1 + Math.exp(m.acut * (r - m.rc)));
      DW[k] = m.acut * (w - 1);
      S1[k] = Math.exp(-m.eta2 * (r - B * m.s0)) * w;
      S2[k] = Math.exp(-m.kappa * (r / B - m.s0)) * w;
      sig1[i] += S1[k]; sig1[j] += S1[k];
      eAS[i] += m.c2 * S2[k]; eAS[j] += m.c2 * S2[k];
    }
    let E = 0;
    for (let i = 0; i < n; i++) {
      if (sig1[i] <= 0) continue; // isolated atom: E = E0 - E0 = 0
      const ds = -Math.log(sig1[i] * m.inv12g1) / (B * m.eta2), lds = m.lambda * ds, ex = Math.exp(-lds);
      const v = 6 * m.V0 * Math.exp(-m.kappa * ds);
      E += m.E0 * (1 + lds) * ex + v + eAS[i] - m.E0;
      deds[i] = (-m.E0 * m.lambda * lds * ex - m.kappa * v) / (-B * m.eta2 * sig1[i]);
    }
    F.fill(0);
    for (let k = 0; k < np; k++) {
      const r = R[k];
      if (r >= m.rcList) continue;
      const i = I[k], j = J[k];
      const dEdr = (deds[i] + deds[j]) * S1[k] * (DW[k] - m.eta2) + 2 * m.c2 * S2[k] * (DW[k] - m.kappa / B);
      const g = dEdr / r;
      for (let a = 0; a < 3; a++) {
        const f = g * (X[3 * j + a] - X[3 * i + a]);
        F[3 * i + a] += f; F[3 * j + a] -= f;
      }
    }
    return E;
  }

  // FIRE minimizer with ASE's default parameters (dt 0.1, maxstep 0.2 Å, dtmax 1, Nmin 5, finc 1.1, fdec 0.5, a 0.1, fa 0.99).
  function relax(atoms, el, { fmax = 0.01, maxSteps = 2000, onProgress = null } = {}) {
    const m = emtModel(el), n = atoms.length;
    const X = new Float64Array(3 * n), V = new Float64Array(3 * n), F = new Float64Array(3 * n);
    atoms.forEach((p, i) => { X[3 * i] = p[0]; X[3 * i + 1] = p[1]; X[3 * i + 2] = p[2]; });
    const X0 = X.slice(), skin = 0.6;
    let pl = pairList(X, n, m.rcList + skin), Xref = X.slice();
    const fmaxOf = () => { let f = 0; for (let i = 0; i < n; i++) f = Math.max(f, Math.hypot(F[3 * i], F[3 * i + 1], F[3 * i + 2])); return f; };
    const e0 = emtEval(m, X, n, pl, F);
    let E = e0, fm = fmaxOf(), dt = 0.1, a = 0.1, Npos = 0, step = 0;
    while (fm > fmax && step < maxSteps) {
      step++;
      let vf = 0, vv = 0, ff = 0;
      for (let k = 0; k < 3 * n; k++) { vf += V[k] * F[k]; vv += V[k] * V[k]; ff += F[k] * F[k]; }
      if (step === 1) { /* ASE: v starts at zero, no mixing on the first step */ } else if (vf > 0) {
        const s = Math.sqrt(vv / ff);
        for (let k = 0; k < 3 * n; k++) V[k] = (1 - a) * V[k] + a * F[k] * s;
        if (Npos > 5) { dt = Math.min(dt * 1.1, 1.0); a *= 0.99; }
        Npos++;
      } else { V.fill(0); a = 0.1; dt *= 0.5; Npos = 0; }
      for (let k = 0; k < 3 * n; k++) V[k] += dt * F[k];
      let dr2 = 0;
      const dr = new Float64Array(3 * n);
      for (let k = 0; k < 3 * n; k++) { dr[k] = dt * V[k]; dr2 += dr[k] * dr[k]; }
      const norm = Math.sqrt(dr2);
      const scale = norm > 0.2 ? 0.2 / norm : 1; // ASE FIRE caps the norm of the whole step at maxstep
      let moved = 0;
      for (let k = 0; k < 3 * n; k++) X[k] += dr[k] * scale;
      for (let i = 0; i < n; i++) moved = Math.max(moved, Math.hypot(X[3 * i] - Xref[3 * i], X[3 * i + 1] - Xref[3 * i + 1], X[3 * i + 2] - Xref[3 * i + 2]));
      if (moved > skin / 2) { pl = pairList(X, n, m.rcList + skin); Xref = X.slice(); }
      E = emtEval(m, X, n, pl, F);
      fm = fmaxOf();
      if (onProgress && step % 25 === 0) onProgress({ step, fmax: fm, energy: E });
    }
    let maxDisp = 0;
    const out = atoms.map((_, i) => {
      maxDisp = Math.max(maxDisp, Math.hypot(X[3 * i] - X0[3 * i], X[3 * i + 1] - X0[3 * i + 1], X[3 * i + 2] - X0[3 * i + 2]));
      return [X[3 * i], X[3 * i + 1], X[3 * i + 2]];
    });
    return { atoms: out, e0, e1: E, steps: step, fmax: fm, converged: fm <= fmax, maxDisp, target: fmax };
  }

  function emtEnergy(atoms, el) {
    const m = emtModel(el), n = atoms.length, X = new Float64Array(atoms.flat()), F = new Float64Array(3 * n);
    const E = emtEval(m, X, n, pairList(X, n, m.rcList + 0.1), F);
    return { energy: E, forces: atoms.map((_, i) => [F[3 * i], F[3 * i + 1], F[3 * i + 2]]) };
  }

  // extra: atoms appended after the generated particle (adatoms), in Å in the particle frame.
  // opts.relax: EMT-relax the whole metal particle (adatoms included) before the site analysis.
  function build(spec, d, extra = [], opts = {}) {
    const t0 = Date.now();
    let atoms = generate(spec, d).concat(extra);
    let relaxInfo = null;
    if (opts.relax) {
      relaxInfo = relax(atoms, opts.element, { fmax: opts.fmax || 0.01, onProgress: opts.onProgress });
      atoms = relaxInfo.atoms; // forces sum to zero, so FIRE keeps the centre of mass and the frame
    }
    const info = analyze(atoms, d);
    return { atoms, info, ms: Date.now() - t0, nBase: atoms.length - extra.length, relax: relaxInfo };
  }

  root.ClusterCore = { build, generate, analyze, sizeOptions, relax, emtEnergy, SHAPES, MAX_ATOMS, EMT_PAR, vec: { add, sub, mul, dot, cross, len, dist, unit, centroid } };
})(typeof self !== "undefined" ? self : this);
