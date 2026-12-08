(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const { add, sub, mul, dot, cross, len, dist, unit, centroid } = ClusterCore.vec;
  const BOHR = 1.8897261246;
  const NN = { Au: 2.884, Ag: 2.889, Cu: 2.556, Pt: 2.775, Pd: 2.751 };
  const DEFAULT_BOND = { none: 2.2, CO: 2.0, N2: 2.1, NO: 2.0, py: 2.25, bpy: 2.25, custom: 2.2 };
  const SITE_COLORS = { top: "#3d86ad", bridge: "#5f9447", "hollow-fcc": "#c0564b", "hollow-hcp": "#8270b8", hollow4: "#d08a1c" };
  const SITE_LABELS = { top: "Top", bridge: "Bridge", "hollow-fcc": "Hollow (fcc)", "hollow-hcp": "Hollow (hcp)", hollow4: "4-fold hollow" };
  const SITE_ORDER = ["top", "bridge", "hollow-fcc", "hollow-hcp", "hollow4"];
  const ZONE_COLORS = ["#f0b429", "#d9734a", "#6f9bc0", "#8a8f99"];
  const RAMP = ["#8e2c3a", "#d9734a", "#f0b429", "#efe3c0", "#9aa0a8"];
  const ELEMENT_COLORS = { Au: "#d4a73a", Ag: "#c4c8cc", Cu: "#c8783c", Pt: "#a9adb3", Pd: "#7f97ab",
    H: "#f2f2f2", C: "#6e6e6e", N: "#3b62d6", O: "#d6453d", S: "#e0c13a", Cl: "#3fa34d", F: "#8fd16b" };
  const DRAW_RADIUS = { H: 0.3, C: 0.55, N: 0.55, O: 0.53, S: 0.75, Cl: 0.7, F: 0.48 };
  const COVALENT = { H: 0.31, C: 0.76, N: 0.71, O: 0.66, S: 1.05, Cl: 1.02, F: 0.57, P: 1.07, B: 0.84, Si: 1.11, Br: 1.2, I: 1.39 };
  const METAL_RADIUS = 1.3;

  const matVec = (M, v) => [dot(M[0], v), dot(M[1], v), dot(M[2], v)];
  const matMul = (A, B) => A.map((row) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
  const rotX = (t) => [[1, 0, 0], [0, Math.cos(t), -Math.sin(t)], [0, Math.sin(t), Math.cos(t)]];
  const rotY = (t) => [[Math.cos(t), 0, Math.sin(t)], [0, 1, 0], [-Math.sin(t), 0, Math.cos(t)]];

  function rotationBetween(a, b) {
    const v = cross(a, b), c = dot(a, b);
    if (c < -0.999999) {
      const axis = unit(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]));
      return [0, 1, 2].map((i) => [0, 1, 2].map((j) => 2 * axis[i] * axis[j] - (i === j ? 1 : 0)));
    }
    const K = [[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]];
    const K2 = matMul(K, K), f = 1 / (1 + c);
    return [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + K[i][j] + K2[i][j] * f));
  }

  const hexToRgb = (h) => { const n = parseInt(h.replace("#", "").slice(0, 6), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  function ramp(t) {
    t = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
    const i = Math.min(RAMP.length - 2, Math.floor(t)), f = t - i;
    const a = hexToRgb(RAMP[i]), b = hexToRgb(RAMP[i + 1]);
    return a.map((x, k) => x + (b[k] - x) * f);
  }
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  // ---------- adsorbates ----------
  const PYRIDINE = [["N", 0, 1.4239], ["C", 1.1404, 0.7173], ["C", -1.1404, 0.7173], ["C", 1.1981, -0.6758],
    ["C", -1.1981, -0.6758], ["C", 0, -1.3866], ["H", 2.0592, 1.3014], ["H", -2.0592, 1.3014],
    ["H", 2.16, -1.1748], ["H", -2.16, -1.1748], ["H", 0, -2.474]].map(([el, x, y]) => ({ el, p: [x, 0, 1.4239 - y] }));

  function bipyridine(torsionDeg) {
    const ring = PYRIDINE.slice(0, -1);
    const zN2 = 2 * PYRIDINE[5].p[2] + 1.49;
    const t = (torsionDeg * Math.PI) / 180;
    return ring.concat(ring.map(({ el, p }) => ({ el, p: [p[0] * Math.cos(t), p[0] * Math.sin(t), zN2 - p[2]] })));
  }

  function parseXyz(text) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length && /^\d+$/.test(lines[0])) lines.splice(0, 2);
    const atoms = [];
    for (const line of lines) {
      const t = line.split(/\s+/);
      if (t.length < 4) continue;
      const p = t.slice(1, 4).map(Number);
      if (!/^[A-Za-z]{1,2}$/.test(t[0]) || p.some((v) => !Number.isFinite(v))) continue;
      atoms.push({ el: t[0][0].toUpperCase() + t[0].slice(1).toLowerCase(), p });
    }
    return atoms;
  }

  function internalFrame(atoms, anchorIdx) {
    const o = atoms[anchorIdx].p;
    const others = atoms.filter((_, i) => i !== anchorIdx).map((a) => sub(a.p, o));
    const z = others.length && len(centroid(others)) > 1e-3 ? unit(centroid(others)) : [0, 0, 1];
    let best = null, bestLen = 1e-3;
    for (const w of others) { const perp = sub(w, mul(z, dot(w, z))); if (len(perp) > bestLen) { best = perp; bestLen = len(perp); } }
    const x = best ? unit(best) : unit(Math.abs(z[0]) < 0.9 ? cross(z, [1, 0, 0]) : cross(z, [0, 1, 0]));
    const y = cross(z, x);
    const ordered = [atoms[anchorIdx], ...atoms.filter((_, i) => i !== anchorIdx)];
    return ordered.map((a) => { const w = sub(a.p, o); return { el: a.el, p: [dot(w, x), dot(w, y), dot(w, z)] }; });
  }

  function adsorbateTemplate() {
    switch (state.ads) {
      case "CO": return [{ el: "C", p: [0, 0, 0] }, { el: "O", p: [0, 0, 1.128] }];
      case "N2": return [{ el: "N", p: [0, 0, 0] }, { el: "N", p: [0, 0, 1.098] }];
      case "NO": return [{ el: "N", p: [0, 0, 0] }, { el: "O", p: [0, 0, 1.151] }];
      case "py": return PYRIDINE;
      case "bpy": return bipyridine(state.torsion);
      case "custom": {
        const atoms = parseXyz($("custom-xyz").value);
        if (!atoms.length) return [];
        const k = Math.min(Math.max(1, Math.round(state.anchor)), atoms.length) - 1;
        return internalFrame(atoms, k);
      }
      default: return [];
    }
  }

  // ---------- state ----------
  const SHAPES = ClusterCore.SHAPES;
  const state = {
    element: "Au", d: 2.884, shape: "ico", size: 1,
    params: Object.fromEntries(Object.entries(SHAPES).filter(([, s]) => s.params)
      .map(([k, s]) => [k, Object.fromEntries(s.params.map((p) => [p.key, p.value]))])),
    adatoms: [], nBase: 0,
    atoms: [], metal: [], info: null, classSites: new Map(), site: null, extent: 10, center: [0, 0, 0],
    ads: "py", bond: 2.25, tilt: 0, azimuth: 0, autoAz: true, torsion: 0, anchor: 1,
    jMode: "off", gap: 8, junction: null,
    relaxOn: true, fmax: 0.01, relaxInfo: null,
    scheme: "fourzone", k2: 1, k3: 1, fz: null, bondAuto: true,
    nZones: 4, radii: [3.0, 5.5, 8.0], colorBy: "zone", showSites: true,
    order: "metal-first", freeze: "none", sortMetal: true,
    placed: null, zone: null, ex: null, measure: [],
  };

  // ---------- building (worker with main-thread fallback) ----------
  let worker = null, buildId = 0, pending = null;
  try {
    worker = new Worker("cluster-worker.js?v=4");
    worker.onmessage = (e) => {
      if (e.data.id !== buildId) return;
      if (e.data.progress) {
        const p = e.data.progress;
        setStatus(`EMT relaxation: step ${p.step}, max force ${p.fmax.toFixed(3)} eV/Å`);
        return;
      }
      if (e.data.error) { buildFailed(e.data.error); return; }
      applyBuild(e.data.result, pending);
    };
    worker.onerror = (e) => { e.preventDefault(); worker = null; requestBuild(pending.keepKey, pending.selectAtom, pending.after); };
  } catch (err) { worker = null; }

  function setStatus(text) {
    $("status").hidden = !text;
    $("status").textContent = text || "";
  }

  function buildFailed(msg) {
    setStatus("");
    $("cluster-info").textContent = msg;
    $("cluster-info").classList.add("warn-text");
  }

  const spec = () => (SHAPES[state.shape].magic ? { shape: state.shape, size: state.size } : { shape: state.shape, params: { ...state.params[state.shape] } });

  // after(): optional hook run once the new particle is analysed (presets use it to pick their site)
  function requestBuild(keepKey, selectAtom = null, after = null) {
    const id = ++buildId;
    pending = { keepKey, selectAtom, after };
    const extra = state.adatoms.map((p) => p.slice());
    const opts = { relax: state.relaxOn, element: state.element, fmax: state.fmax };
    setStatus(`Building ${state.element} ${SHAPES[state.shape].label.toLowerCase()}…`);
    if (worker) worker.postMessage({ id, spec: spec(), d: state.d, extra, opts });
    else {
      setTimeout(() => {
        if (id !== buildId) return;
        try { applyBuild(ClusterCore.build(spec(), state.d, extra, opts), pending); } catch (err) { buildFailed(err.message); }
      }, 30);
    }
  }

  function sizeText(atoms) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of atoms) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
    const ext = [0, 1, 2].map((a) => (hi[a] - lo[a] + state.d) / 10).sort((a, b) => b - a);
    return ext[0] / ext[2] > 1.25 ? `${ext.map((e) => e.toFixed(1)).join(" × ")} nm` : `≈ ${ext[0].toFixed(1)} nm`;
  }

  function applyBuild(result, { keepKey, selectAtom, after }) {
    state.atoms = result.atoms;
    state.nBase = result.nBase;
    state.info = result.info;
    state.relaxInfo = result.relax;
    state.classSites = new Map();
    for (const s of state.info.sites) {
      if (!state.classSites.has(s.key)) state.classSites.set(s.key, []);
      state.classSites.get(s.key).push(s);
    }
    const classes = state.info.classList;
    const adatomTop = selectAtom !== null ? state.info.sites.find((s) => s.type === "top" && s.atoms[0] === selectAtom) : null;
    if (adatomTop) state.site = adatomTop;
    else {
      const keepType = keepKey ? keepKey.split("|")[0] : "top";
      const cls = classes.find((c) => c.key === keepKey) || classes.find((c) => c.type === keepType) || classes[0];
      state.site = representative(cls.key);
    }
    state.measure = [];
    renderClassOptions();
    const nAd = state.atoms.length - state.nBase;
    $("cluster-info").classList.remove("warn-text");
    $("cluster-info").textContent = `${state.nBase} atoms${nAd ? ` + ${nAd} adatom${nAd > 1 ? "s" : ""}` : ""} (${sizeText(state.atoms)}), ${state.info.surfCount} on the surface, ${state.info.sites.length} sites in ${classes.length} classes. Built in ${result.ms} ms.`;
    const R = result.relax;
    $("relax-info").textContent = R
      ? `EMT ${R.converged ? "converged" : "stopped"} after ${R.steps} FIRE steps: max force ${R.fmax.toFixed(3)} eV/Å, energy ${R.e0.toFixed(2)} → ${R.e1.toFixed(2)} eV, largest move ${R.maxDisp.toFixed(2)} Å.`
      : "Ideal lattice positions (not relaxed).";
    $("relax-info").classList.toggle("warn-text", !!R && !R.converged);
    $("clear-adatoms").hidden = !nAd;
    setStatus("");
    if (after) after();
    applyPaperBond();
    update();
    resetView();
    requestRender();
  }

  function representative(key) {
    const sites = state.classSites.get(key);
    return sites.reduce((best, s) => (s.pos[2] + 1e-6 * s.pos[0] > best.pos[2] + 1e-6 * best.pos[0] ? s : best), sites[0]);
  }

  function renderClassOptions() {
    const sel = $("site-class");
    sel.replaceChildren();
    const groups = new Map();
    for (const c of state.info.classList) {
      if (!groups.has(c.type)) {
        const g = document.createElement("optgroup");
        g.label = SITE_LABELS[c.type];
        groups.set(c.type, g);
        sel.appendChild(g);
      }
      groups.get(c.type).appendChild(Object.assign(document.createElement("option"), {
        value: c.key,
        textContent: `${SITE_LABELS[c.type]} · CN ${c.sig} · GCN ${c.gcn.toFixed(2)} (${c.count})`,
        selected: c.key === state.site.key,
      }));
    }
  }

  // ---------- placement ----------
  // Mirror image of particle A through the plane at P0 with normal n gives particle B (atoms nA … 2nA-1).
  function buildJunction(site, h, local, result) {
    state.junction = null;
    state.metal = state.atoms;
    if (state.jMode === "off") return;
    const n = site.normal, A = state.atoms, nA = A.length;
    let g = state.gap, far = -1;
    if (state.jMode === "bridge") {
      let best = -Infinity;
      local.forEach((q, k) => { if (k > 0 && local.length > 1 && q[2] > best && result.tmpl[k].el !== "H") { best = q[2]; far = k; } });
      if (far < 0) result.warnings.push("Bridging needs a molecule with a second heavy atom; the set gap is used instead.");
      else g = 2 * h + local[far][2];
    }
    const P0 = add(site.pos, mul(n, g / 2));
    const mirror = (p) => sub(p, mul(n, 2 * dot(sub(p, P0), n)));
    const B = A.map(mirror);
    // closest metal–metal contact across the gap: only atoms near the mirror plane can be involved
    const depth = A.map((p) => dot(sub(P0, p), n));
    const dmin = Math.min(...depth);
    const front = [];
    depth.forEach((t, i) => { if (t < dmin + 4) front.push(i); });
    let across = Infinity;
    for (const i of front) for (const j of front) across = Math.min(across, dist(A[i], B[j]));
    if (across < 0.9 * state.d) result.warnings.push(`The two particles overlap (closest ${state.element}–${state.element} ${across.toFixed(2)} Å); increase the gap.`);
    state.junction = { P0, n, gap: g, nA, far, site2: mirror(site.pos), across };
    state.metal = A.concat(B);
  }

  function place() {
    const site = state.site, n = site.normal;
    const tmpl = adsorbateTemplate();
    const result = { atoms: [], h: null, bondLengths: [], farBonds: [], warnings: [], minOther: null, tmpl };
    if (!tmpl.length) {
      if (state.ads === "custom") result.warnings.push("Paste an XYZ structure to place.");
      if (state.jMode === "bridge") result.warnings.push("Bridging needs a molecule; the set gap is used instead.");
      buildJunction(site, 0, [], result);
      return result;
    }

    let h = 0, bad = false;
    for (const i of site.atoms) {
      const a = state.atoms[i], c = dot(n, sub(a, site.pos)), q = dot(sub(site.pos, a), sub(site.pos, a));
      const disc = c * c - q + state.bond * state.bond;
      if (disc < 0) bad = true;
      h += c + Math.sqrt(Math.max(disc, 0));
    }
    h /= site.atoms.length;
    if (bad) result.warnings.push("Bond too short for this site; anchor placed at the site plane.");
    const tiltM = rotY((state.tilt * Math.PI) / 180);
    buildJunction(site, h, tmpl.map(({ p }) => matVec(tiltM, p)), result);
    const metal = state.metal, J = state.junction;
    const skip = new Set([0]);
    if (J && J.far > 0) skip.add(J.far);

    const nbs = state.info.nb[site.atoms[0]];
    const ref = site.atoms.length > 1 ? metal[site.atoms[0]] : metal[nbs.find((j) => state.info.surf[j]) ?? nbs[0]];
    let u0 = sub(sub(ref, site.pos), mul(n, dot(sub(ref, site.pos), n)));
    u0 = len(u0) > 1e-6 ? unit(u0) : unit(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]));
    u0 = cross(n, u0);
    const anchor = add(site.pos, mul(n, h));
    const local = tmpl.map(({ p }) => matVec(tiltM, p));
    const orient = (deg) => {
      const phi = (deg * Math.PI) / 180;
      const u = add(mul(u0, Math.cos(phi)), mul(cross(n, u0), Math.sin(phi)));
      const v = cross(n, u);
      return local.map((q) => add(anchor, add(add(mul(u, q[0]), mul(v, q[1])), mul(n, q[2]))));
    };
    let reach = 0;
    for (const q of local) reach = Math.max(reach, len(q));
    const near = metal.filter((a) => dist(a, anchor) < reach + 4);
    const clearance = (pts) => {
      let m = Infinity;
      for (let k = 1; k < pts.length; k++) if (!skip.has(k)) for (const a of near) m = Math.min(m, dist(pts[k], a));
      return m;
    };

    let az = state.azimuth;
    if (state.autoAz && tmpl.length > 1) {
      let best = -1;
      for (let deg = 0; deg < 360; deg += 5) {
        const m = clearance(orient(deg));
        if (m > best + 1e-6) { best = m; az = deg; }
      }
    }
    const pts = orient(az);
    result.azimuth = az;
    result.atoms = tmpl.map(({ el }, k) => ({ el, p: pts[k] }));
    result.h = h;
    result.bondLengths = site.atoms.map((i) => dist(anchor, metal[i]));
    if (J && J.far > 0) {
      result.farBonds = site.atoms.map((i) => dist(pts[J.far], metal[J.nA + i]));
      result.farEl = tmpl[J.far].el;
    }

    let minAnchorOther = Infinity;
    for (const a of near) if (!site.atoms.some((i) => metal[i] === a)) minAnchorOther = Math.min(minAnchorOther, dist(pts[0], a));
    const minOther = clearance(pts);
    result.minOther = Number.isFinite(minOther) ? minOther : null;
    if (result.minOther !== null && result.minOther < 2.0) result.warnings.push(`An adsorbate atom is ${result.minOther.toFixed(2)} Å from the metal.`);
    if (minAnchorOther < state.bond - 0.25) result.warnings.push(`The anchor is ${minAnchorOther.toFixed(2)} Å from a metal atom outside the site.`);
    return result;
  }

  function zoneOf(r) {
    for (let k = 0; k < state.nZones - 1; k++) if (r <= state.radii[k]) return k;
    return state.nZones - 1;
  }

  // ---------- PCDEM-KXC four-zone partition (paper: zone 2 = k neighbour shells around the site; zone 3 = complete
  // distance shells around zone 2, a gap of >= 0.6 bohr starts a new shell, as select_qm_region.distance_shells) ----------
  const SHELL_GAP_BOHR = 0.6;
  const FZ_COLORS = ["#d99a1e", "#efe1b4", "#9a6a3a"];   // rich gold (19e QM), pale champagne (1e QM), bronze (bricks)
  const FZ_LABELS = ["Zone 2 · 19e QM Au", "Zone 3 · 1e QM Au", "Zone 4 · frozen bricks"];

  function fourZone() {
    const metal = state.metal, nA = state.atoms.length, J = state.junction;
    const nbOf = (i) => { const off = i >= nA ? nA : 0; return state.info.nb[i - off].map((j) => j + off); };
    const seed = state.site.atoms.concat(J ? state.site.atoms.map((i) => i + nA) : []);
    const inZ2 = new Uint8Array(metal.length);
    let z2 = seed.slice(), frontier = seed.slice();
    seed.forEach((i) => { inZ2[i] = 1; });
    for (let k = 0; k < state.k2; k++) {
      const next = [];
      for (const i of frontier) for (const j of nbOf(i)) if (!inZ2[j]) { inZ2[j] = 1; next.push(j); }
      z2 = z2.concat(next);
      frontier = next;
    }
    const sitePts = J ? [state.site.pos, J.site2] : [state.site.pos];
    const dSite = (i) => Math.min(...sitePts.map((p) => dist(metal[i], p)));
    z2 = seed.concat(z2.slice(seed.length).sort((a, b) => dSite(a) - dSite(b)));
    const rest = [];
    for (let i = 0; i < metal.length; i++) if (!inZ2[i]) rest.push(i);
    const dB = new Map();
    for (const i of rest) {
      let m = Infinity;
      for (const j of z2) m = Math.min(m, dist(metal[i], metal[j]));
      dB.set(i, m * BOHR);
    }
    rest.sort((a, b) => dB.get(a) - dB.get(b));
    const shells = [];
    rest.forEach((i, k) => {
      if (k === 0 || dB.get(i) - dB.get(rest[k - 1]) >= SHELL_GAP_BOHR) shells.push([]);
      shells[shells.length - 1].push(i);
    });
    const n3 = Math.min(state.k3, shells.length);
    const z3 = shells.slice(0, n3).flat(), z4 = shells.slice(n3).flat();
    const zone = new Int8Array(metal.length).fill(2);
    z2.forEach((i) => { zone[i] = 0; });
    z3.forEach((i) => { zone[i] = 1; });
    const span = (list) => (list.length ? [dB.get(list[0]), dB.get(list[list.length - 1])] : [NaN, NaN]);
    const [d3lo, d3hi] = span(z3), [d4lo] = span(z4);
    return { z2, z3, z4, zone, d3: [d3lo, d3hi], d4: d4lo, gap: d4lo - d3hi, shellsAvail: shells.length, n3 };
  }

  const ZMOL = { H: 1, C: 6, N: 7, O: 8, F: 9, S: 16 };   // all-electron molecule atoms accepted by make_4zone_inputs.py
  const VALENCE = { Au: 19, Ag: 19, Cu: 29, Pt: 18, Pd: 18 }; // def2 basis sets: ECP-60 (Au, Pt), ECP-28 (Ag, Pd), all-electron Cu
  const Z_ALL = { H: 1, He: 2, Li: 3, B: 5, C: 6, N: 7, O: 8, F: 9, Si: 14, P: 15, S: 16, Cl: 17, Br: 35, I: 53 };

  function electronCounts() {
    const ads = state.placed.atoms;
    const nmol = ads.reduce((s, a) => s + (Z_ALL[a.el] || 0), 0);
    const unknownMol = [...new Set(ads.map((a) => a.el).filter((e) => !Z_ALL[e]))];
    const full = state.metal.length * VALENCE[state.element] + nmol;
    const out = { full, nmol, unknownMol };
    if (state.fz) {
      const n2 = state.fz.z2.length, n3 = state.fz.z3.length;
      out.role2 = 19 * n2 + n3;
      out.role1 = out.role2 + nmol;
      out.role3 = nmol;
      out.molOk = ads.every((a) => ZMOL[a.el]);
    }
    return out;
  }

  // ---------- export ----------
  function buildExport() {
    const site = state.site, metal = state.metal, J = state.junction;
    const dSite = metal.map((p) => (J ? Math.min(dist(p, site.pos), dist(p, J.site2)) : dist(p, site.pos)));
    const FZ = state.fz;
    let order = metal.map((_, i) => i);
    // four-zone: zone 2 (site atoms first), zone 3, zone 4, then the molecule, so make_4zone_inputs.py takes --real 1-N.
    // otherwise: zone first (each zone stays one contiguous block), then particle, then distance
    const nA0 = state.atoms.length;
    if (FZ) order = FZ.z2.concat(FZ.z3, FZ.z4);
    else if (state.sortMetal) order.sort((a, b) => state.zone[a] - state.zone[b] || (a >= nA0) - (b >= nA0) || dSite[a] - dSite[b]);
    const metalRows = order.map((i) => ({ el: state.element, p: metal[i], zone: state.zone[i], src: i }));
    const adsRows = state.placed.atoms.map((a, k) => ({ el: a.el, p: a.p, zone: null, src: k }));
    const rows = state.order === "ads-first" && !FZ ? adsRows.concat(metalRows) : metalRows.concat(adsRows);
    const metalNum = new Int32Array(metal.length), adsNum = [];
    rows.forEach((r, k) => { if (r.zone === null) adsNum[r.src] = k + 1; else metalNum[r.src] = k + 1; });
    const zones = Array.from({ length: FZ ? 3 : state.nZones }, () => []);
    for (const r of metalRows) zones[r.zone].push(metalNum[r.src]);
    const nA = state.atoms.length, nB = state.nBase;
    const pick = (from, to) => { const out = []; for (let i = from; i < to; i++) out.push(metalNum[i]); return out; };
    return {
      rows, zones, ads: adsNum.slice(), metalNum, adsNum, dSite,
      siteNums: site.atoms.map((i) => metalNum[i]).sort((a, b) => a - b),
      site2Nums: J ? site.atoms.map((i) => metalNum[nA + i]).sort((a, b) => a - b) : [],
      particles: J ? [pick(0, nA), pick(nA, 2 * nA)] : null,
      adatoms: nA > nB ? pick(nB, nA).concat(J ? pick(nA + nB, 2 * nA) : []) : [],
    };
  }

  function ranges(nums) {
    if (!nums.length) return "—";
    const s = [...nums].sort((a, b) => a - b), out = [];
    let start = s[0], prev = s[0];
    for (const x of s.slice(1).concat([Infinity])) {
      if (x === prev + 1) { prev = x; continue; }
      out.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = prev = x;
    }
    return out.join(",");
  }

  function shapeText() {
    const S = SHAPES[state.shape];
    if (S.magic) return S.label;
    const p = state.params[state.shape];
    return `${S.label} (${S.params.map((q) => `${q.key}=${q.type === "bool" ? (p[q.key] ? "yes" : "no") : p[q.key]}`).join(", ")})`;
  }

  function describe() {
    const ads = $("ads").selectedOptions[0].textContent;
    const nAd = state.atoms.length - state.nBase;
    const J = state.junction;
    const particle = `${state.element}${state.atoms.length} ${shapeText()}${nAd ? ` with ${nAd} adatom${nAd > 1 ? "s" : ""}` : ""}`;
    const junction = J ? `mirror dimer, site-to-site gap ${J.gap.toFixed(2)} A; ` : "";
    return `${J ? "2 x " : ""}${particle}, d_NN = ${state.d} A; ${junction}${ads} on ${SITE_LABELS[state.site.type]} site (CN ${state.site.sig}, GCN ${state.site.gcn.toFixed(2)})`;
  }

  const zoneNumber = (z) => (state.fz ? z + 2 : z + 1);

  // Same layout as the PARTITION.txt written by make_4zone_inputs.py, plus the command that rebuilds it.
  function partitionText(ex) {
    const F = state.fz, e = electronCounts(), real = ranges(ex.zones[0]);
    const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : "—");
    const lines = [
      `# ${describe()}`,
      "# PCDEM-KXC four-zone partition, preview of make_4zone_inputs.py (all distances in bohr)",
      `# geometry: ${state.relaxInfo ? `EMT-relaxed metal (ASE parameters, fmax ${state.relaxInfo.fmax.toFixed(3)} eV/A)` : "ideal lattice, not relaxed"}; molecule rigid`,
      `zone 1 (molecule, all-electron QM): ${ex.ads.length ? ranges(ex.ads) : "-"}`,
      `zone 2 (19e QM, k=${state.k2} neighbour shell${state.k2 > 1 ? "s" : ""} around the site): ${real}  [${ex.zones[0].length} atoms; site atoms ${ex.siteNums.join(",")}${state.junction ? ` and ${ex.site2Nums.join(",")}` : ""}]`,
      `zone 3 (1e QM, ${F.n3} complete shell(s)): ${ranges(ex.zones[1])}  [${ex.zones[1].length} atoms; distance to zone 2 ${f3(F.d3[0])}-${f3(F.d3[1])} bohr]`,
      `zone 4 (1e bricks): ${ranges(ex.zones[2])}  [${ex.zones[2].length} atoms; nearest ${f3(F.d4)} bohr; gap ${f3(F.gap)} bohr]`,
    ];
    if (ex.particles) ex.particles.forEach((p, k) => lines.push(`particle ${k + 1} (${p.length}): ${ranges(p)}`));
    if (ex.adatoms.length) lines.push(`adatoms (${ex.adatoms.length}): ${ranges(ex.adatoms)}`);
    lines.push(`electrons: role1 ${e.role1}, role2 ${e.role2}, role3 ${e.role3}  (full DFT, def2 ECP: ${e.full})`);
    lines.push(`command: make_4zone_inputs.py coord V2_SRC_DIR OUTDIR --real ${real} --shells ${F.n3} --roles role2,role1,role3`);
    return lines.join("\n");
  }

  function zoneText(ex) {
    if (state.fz) return partitionText(ex);
    const lines = [`# ${describe()}`];
    const bounds = state.radii.slice(0, state.nZones - 1).map((r) => r.toFixed(2));
    lines.push(`# zones by distance from the ${state.junction ? "nearer of the two site points" : "site point"}${bounds.length ? `; boundaries at ${bounds.join(", ")} A` : ""}`);
    lines.push(`site atoms${state.junction ? " (particle 1)" : ""}: ${ex.siteNums.join(",")}`);
    if (state.junction) lines.push(`site atoms (particle 2): ${ex.site2Nums.join(",")}`);
    if (ex.particles) ex.particles.forEach((p, k) => lines.push(`particle ${k + 1} (${p.length}): ${ranges(p)}`));
    if (ex.adatoms.length) lines.push(`adatoms (${ex.adatoms.length}): ${ranges(ex.adatoms)}`);
    if (ex.ads.length) lines.push(`adsorbate (${ex.ads.length}): ${ranges(ex.ads)}`);
    ex.zones.forEach((z, k) => lines.push(`zone ${k + 1} (${z.length}): ${ranges(z)}`));
    return lines.join("\n");
  }

  // toFixed without the "-0.000…" that tiny negative coordinates would otherwise print.
  function fixed(x, n) {
    const s = x.toFixed(n);
    return /^-0\.0*$/.test(s) ? s.slice(1) : s;
  }

  function xyzText(ex) {
    const f = (x) => fixed(x, 6).padStart(13);
    return [String(ex.rows.length), describe(), ...ex.rows.map((r) => `${r.el.padEnd(3)}${f(r.p[0])}${f(r.p[1])}${f(r.p[2])}`)].join("\n") + "\n";
  }

  // Same number format as the coord files of the four-zone scripts (bohr, 14 decimals).
  function coordText(ex, withFreeze = true) {
    const f = (x) => fixed(x * BOHR, 14).padStart(20);
    const frozen = (r) => withFreeze && r.zone !== null &&
      (state.freeze === "all" || (state.freeze !== "none" && zoneNumber(r.zone) >= Number(state.freeze)));
    return ["$coord", ...ex.rows.map((r) => `${f(r.p[0])}  ${f(r.p[1])}  ${f(r.p[2])}      ${r.el.toLowerCase()}${frozen(r) ? " f" : ""}`), "$end"].join("\n") + "\n";
  }

  function fillFreeze() {
    const sel = $("freeze"), keep = state.freeze;
    const opts = [["none", "Nothing"], ["all", "All metal atoms"]];
    if (state.fz) opts.push(["3", "Metal in zones 3 and 4"], ["4", "Metal in zone 4 (bricks)"]);
    else for (let z = 2; z <= state.nZones; z++) opts.push([String(z), z === state.nZones ? `Metal in zone ${z}` : `Metal in zone ≥ ${z}`]);
    sel.replaceChildren(...opts.map(([v, t]) => Object.assign(document.createElement("option"), { value: v, textContent: t })));
    state.freeze = opts.some(([v]) => v === keep) ? keep : "none";
    sel.value = state.freeze;
  }

  // Minimal ZIP writer (stored, no compression) so the four-zone bundle downloads as one file.
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zipBlob(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    const now = new Date(), dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    for (const [name, text] of files) {
      const data = enc.encode(text), nm = enc.encode(name), crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20, 2], [6, 0, 2], [8, 0, 2], [10, dosTime, 2], [12, dosDate, 2], [14, crc, 4],
        [18, data.length, 4], [22, data.length, 4], [26, nm.length, 2], [28, 0, 2]]
        .forEach(([o, v, s]) => (s === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true)));
      const c = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0, 2], [10, 0, 2], [12, dosTime, 2], [14, dosDate, 2], [16, crc, 4],
        [20, data.length, 4], [24, data.length, 4], [28, nm.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2],
        [38, 0, 4], [42, offset, 4]].forEach(([o, v, s]) => (s === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true)));
      parts.push(h, nm, data);
      central.push(c, nm);
      offset += 30 + nm.length + data.length;
    }
    const size = central.reduce((s, p) => s + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4]]
      .forEach(([o, v, s]) => (s === 4 ? end.setUint32(o, v, true) : end.setUint16(o, v, true)));
    return new Blob([...parts, ...central, end], { type: "application/zip" });
  }

  function fourZoneBundle(ex) {
    const name = fileBase();
    const F = state.fz, real = ranges(ex.zones[0]);
    const script = [
      "#!/bin/bash",
      `# Four-zone PCDEM-KXC inputs for ${describe()}`,
      "# Set the two paths, then run this from the folder that holds `coord`.",
      "MAKE=/path/to/scripts/fourzone/make_4zone_inputs.py   # the four-zone input generator",
      "V2SRC=/path/to/v2_basis_folder                         # basis/auxbasis with the 19e and 1e Au blocks",
      `python3 "$MAKE" coord "$V2SRC" fourzone_${name} --real ${real} --shells ${F.n3} --roles role2,role1,role3`,
      "# Run role2 first (QM gold + ghost molecule, writes vref), copy role2/vref into role1, then role1 and role3.",
      "",
    ].join("\n");
    const readme = [
      `Four-zone PCDEM-KXC starting point: ${describe()}`,
      "",
      "coord                 full system in bohr: zone 2 first (19e QM Au, site atoms first), then zone 3, zone 4, molecule",
      "PARTITION_preview.txt zones as make_4zone_inputs.py will write them, electron counts and the command",
      "make_4zone.sh         the command, with placeholders for the two paths",
      "structure.xyz         the same structure in Angstrom",
      "",
      "Zone 3 is recomputed by make_4zone_inputs.py from --shells with the same 0.6 bohr gap rule; compare its",
      "PARTITION.txt with PARTITION_preview.txt before running.",
      state.relaxInfo ? `Metal pre-relaxed with EMT (ASE parameters, FIRE, fmax ${state.relaxInfo.fmax.toFixed(3)} eV/A).` : "Metal at ideal lattice positions (not relaxed).",
      "The molecule is rigid at its template geometry. This is a starting geometry: check it before production.",
      "",
    ].join("\n");
    return zipBlob([["coord", coordText(ex, false)], ["PARTITION_preview.txt", partitionText(ex) + "\n"],
      ["make_4zone.sh", script], ["structure.xyz", xyzText(ex)], ["README.txt", readme]]);
  }

  function downloadBlob(name, blob) {
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const download = (name, text) => downloadBlob(name, new Blob([text], { type: "text/plain" }));

  // ---------- viewer ----------
  const canvas = $("view");
  let view = null;
  try { view = new SphereView(canvas); } catch (err) {
    $("viewer-wrap").insertAdjacentHTML("beforeend", '<div class="empty" style="display:grid">This viewer needs WebGL2, which this browser does not provide. Geometry export still works.</div>');
  }
  const layout = { metalEnd: 0, adsEnd: 0, markerStart: 0, markers: [] };
  let frameQueued = false;

  function viewSize() {
    const W = $("viewer-wrap").clientWidth;
    return [W, Math.round(Math.min(680, Math.max(360, W * 0.68)))];
  }

  function requestRender() {
    if (frameQueued || !view) return;
    frameQueued = true;
    requestAnimationFrame(() => { frameQueued = false; renderNow(); });
  }

  function renderNow(scale = 1) {
    if (!view) return;
    const [W, H] = viewSize();
    canvas.style.height = `${H}px`;
    view.style.bg = hexToRgb(cssVar("--paper-raised") || "#ffffff");
    view.style.highlight = hexToRgb(cssVar("--gold") || "#a07419");
    view.render(W, H, (window.devicePixelRatio || 1) * scale);
  }

  // particle B is a mirror image of A, so its CN and GCN are those of the mirrored atom
  const infoIdx = (i) => (i >= state.atoms.length ? i - state.atoms.length : i);

  function metalColor(i) {
    switch (state.colorBy) {
      case "element": return hexToRgb(ELEMENT_COLORS[state.element]);
      case "cn": return ramp((state.info.cn[infoIdx(i)] - 3) / 9);
      case "gcn": return ramp((state.info.gcn[infoIdx(i)] - 2) / 9);
      default: return hexToRgb((state.fz ? FZ_COLORS : ZONE_COLORS)[state.zone[i]]);
    }
  }

  function buildInstances() {
    const metal = state.metal, ads = state.placed.atoms, J = state.junction;
    const measured = new Set(state.measure.map((m) => `${m.kind}:${m.i}`));
    const out = [];
    const push = (p, r, c, flags) => out.push(p[0], p[1], p[2], r, c[0], c[1], c[2], flags);

    metal.forEach((p, i) => push(p, METAL_RADIUS, metalColor(i), 1 + (measured.has(`metal:${i}`) ? 2 : 0)));
    layout.metalEnd = metal.length;
    ads.forEach((a, k) => push(a.p, DRAW_RADIUS[a.el] || 0.65, hexToRgb(ELEMENT_COLORS[a.el] || "#b07cc6"), measured.has(`ads:${k}`) ? 2 : 0));
    layout.adsEnd = metal.length + ads.length;

    const bondColor = [0.6, 0.58, 0.55];
    for (let i = 0; i < ads.length; i++) for (let j = i + 1; j < ads.length; j++) {
      const lim = 1.2 * ((COVALENT[ads[i].el] || 0.8) + (COVALENT[ads[j].el] || 0.8));
      const L = dist(ads[i].p, ads[j].p);
      if (L >= lim) continue;
      const steps = Math.ceil(L / 0.07);
      for (let s = 1; s < steps; s++) push(add(ads[i].p, mul(sub(ads[j].p, ads[i].p), s / steps)), 0.13, bondColor, 0);
    }
    if (ads.length) {
      const faint = hexToRgb(cssVar("--ink-faint") || "#888888");
      const contacts = state.site.atoms.map((i) => [0, i]);
      if (J && J.far > 0) for (const i of state.site.atoms) contacts.push([J.far, J.nA + i]);
      for (const [k, i] of contacts) {
        const L = dist(ads[k].p, metal[i]), steps = Math.max(2, Math.round(L / 0.28));
        for (let s = 1; s < steps; s++) push(add(ads[k].p, mul(sub(metal[i], ads[k].p), s / steps)), 0.06, faint, 0);
      }
    }

    layout.markerStart = out.length / 8;
    layout.markers = [];
    const sites = state.showSites ? state.info.sites : [state.site];
    for (const s of sites) {
      const lat = dist(s.pos, metal[s.atoms[0]]);
      const h = Math.sqrt(Math.max(0, (METAL_RADIUS + 0.35) ** 2 - lat * lat)) + 0.05;
      const sel = s === state.site;
      push(add(s.pos, mul(s.normal, h)), sel ? 0.5 : 0.3, sel ? hexToRgb(cssVar("--ink") || "#222222") : hexToRgb(SITE_COLORS[s.type]), 1 + (sel ? 2 : 0));
      layout.markers.push(s);
    }
    view && view.setInstances(new Float32Array(out));
  }

  function setCamera() {
    if (!view) return;
    view.cam.extent = state.extent;
  }

  // Single particle: site normal points up, tilted 22° towards the viewer. Junction: the axis runs left to right.
  function resetView() {
    if (!view) return;
    const J = state.junction;
    view.cam.R = J ? matMul(rotX((12 * Math.PI) / 180), rotationBetween(J.n, [1, 0, 0]))
      : matMul(rotX((22 * Math.PI) / 180), rotationBetween(state.site.normal, [0, 1, 0]));
    view.cam.center = state.center.slice();
    view.cam.pan = [0, 0];
    view.cam.zoom = 1;
  }

  function focusSite() {
    if (!view) return;
    const J = state.junction;
    view.cam.R = J ? matMul(rotX((12 * Math.PI) / 180), rotationBetween(J.n, [1, 0, 0]))
      : matMul(rotX((22 * Math.PI) / 180), rotationBetween(state.site.normal, [0, 1, 0]));
    view.cam.center = J ? J.P0.slice() : add(state.site.pos, mul(state.site.normal, 2));
    view.cam.pan = [0, 0];
    view.cam.zoom = Math.max(1, state.extent / 11);
    requestRender();
  }

  function renderLegend() {
    const lg = $("legend");
    lg.replaceChildren();
    const item = (color, text) => {
      const span = document.createElement("span");
      const dotEl = document.createElement("i");
      dotEl.style.background = color;
      span.append(dotEl, text);
      lg.appendChild(span);
    };
    const rampItem = (label, lo, hi) => {
      const span = document.createElement("span");
      const bar = document.createElement("i");
      bar.className = "ramp";
      bar.style.background = `linear-gradient(90deg, ${RAMP.join(",")})`;
      span.append(`${label} ${lo}`, bar, hi);
      lg.appendChild(span);
    };
    if (state.colorBy === "zone" && state.fz) FZ_LABELS.forEach((t, k) => item(FZ_COLORS[k], t));
    else if (state.colorBy === "zone") for (let k = 0; k < state.nZones; k++) item(ZONE_COLORS[k], `Zone ${k + 1}`);
    else if (state.colorBy === "cn") rampItem("CN", "3", "12");
    else if (state.colorBy === "gcn") rampItem("GCN", "2", "11");
    if (state.showSites) {
      const present = new Set(state.info.sites.map((s) => s.type));
      for (const t of SITE_ORDER) if (present.has(t)) item(SITE_COLORS[t], SITE_LABELS[t]);
    }
  }

  // ---------- facts ----------
  function measureText() {
    const P = state.measure.map((m) => (m.kind === "metal" ? state.metal[m.i] : state.placed.atoms[m.i] && state.placed.atoms[m.i].p)).filter(Boolean);
    const lbl = state.measure.map((m) => (m.kind === "metal" ? `${state.element}${state.ex.metalNum[m.i]}` : `${state.placed.atoms[m.i].el}${state.ex.adsNum[m.i]}`));
    if (P.length === 2) return `d(${lbl[0]}–${lbl[1]}) = ${dist(P[0], P[1]).toFixed(3)} Å`;
    if (P.length === 3) {
      const a = unit(sub(P[0], P[1])), b = unit(sub(P[2], P[1]));
      const ang = (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI;
      return `∠(${lbl.join("–")}) = ${ang.toFixed(1)}°, d = ${dist(P[0], P[1]).toFixed(2)} / ${dist(P[1], P[2]).toFixed(2)} Å`;
    }
    return P.length === 1 ? `${lbl[0]} selected; Shift-click another atom` : null;
  }

  function renderFacts() {
    const f = $("facts");
    f.replaceChildren();
    const fact = (k, v, warn) => {
      const d = document.createElement("div");
      d.append(Object.assign(document.createElement("div"), { className: "k", textContent: k }),
        Object.assign(document.createElement("div"), { className: "v" + (warn ? " warn" : ""), textContent: v }));
      f.appendChild(d);
    };
    const site = state.site, p = state.placed, ex = state.ex, J = state.junction;
    fact("Site", `${SITE_LABELS[site.type]} · CN ${site.sig} · GCN ${site.gcn.toFixed(2)}`);
    fact("Total atoms", `${ex.rows.length} (${state.metal.length} ${state.element})`);
    if (J) {
      fact("Site-to-site gap", `${J.gap.toFixed(2)} Å`);
      fact(`Closest ${state.element}–${state.element} across gap`, `${J.across.toFixed(2)} Å`, J.across < 0.9 * state.d);
    }
    if (p.atoms.length) {
      fact("Anchor height", `${p.h.toFixed(2)} Å above site`);
      if (p.atoms.length > 1) fact("Azimuth", `${p.azimuth}°${state.autoAz ? " (auto)" : ""}`);
      fact("Anchor–metal", p.bondLengths.map((b) => b.toFixed(2)).join(", ") + " Å");
      if (p.farBonds.length) fact(`Far ${p.farEl}–particle 2`, p.farBonds.map((b) => b.toFixed(2)).join(", ") + " Å");
      if (p.minOther !== null) fact("Closest other contact", `${p.minOther.toFixed(2)} Å`, p.minOther < 2.0);
    }
    fact("Zone sizes", ex.zones.map((z) => z.length).join(" / "));
    const m = measureText();
    if (m) fact("Measurement", m);
    for (const w of p.warnings) fact("Check", w, true);
  }

  // ---------- paper N–Au distances (rigid full-DFT scans): vertex 4.28, edge 4.54, facet 4.75 bohr ----------
  function paperBond() {
    if (!["py", "bpy"].includes(state.ads) || !state.site || state.site.type !== "top") return null;
    const cn = state.info.cn[state.site.atoms[0]];
    const [bohr, where] = cn <= 6 ? [4.28, "vertex"] : cn <= 8 ? [4.54, "edge"] : [4.75, "facet"];
    return { value: +(bohr / BOHR).toFixed(3), bohr, where, cn };
  }

  function applyPaperBond() {
    const pb = paperBond();
    $("bond-auto").disabled = !pb;
    if (pb && state.bondAuto) { state.bond = pb.value; $("bond").value = pb.value; }
    $("bond-note").textContent = pb
      ? `Paper value for an atop ${pb.where} site (CN ${pb.cn}): N–Au ${pb.bohr} bohr = ${pb.value} Å, from rigid full-DFT scans.`
      : "Paper distances exist for pyridine and bipyridine on top sites.";
  }

  // ---------- readiness checks: what to look at before the structure goes into a calculation ----------
  function readiness() {
    const out = [], add = (level, title, detail) => out.push({ level, title, detail });
    const R = state.relaxInfo, info = state.info, nA = state.atoms.length, nB = state.nBase;
    if (R && R.converged) add("ok", "Metal pre-relaxed with EMT", `FIRE to ${R.fmax.toFixed(3)} eV/Å in ${R.steps} steps (ASE EMT parameters, as for the paper's particles). Atoms moved up to ${R.maxDisp.toFixed(2)} Å.`);
    else if (R) add("warn", "EMT relaxation did not converge", `Stopped at ${R.fmax.toFixed(3)} eV/Å after ${R.steps} steps.`);
    else add("warn", "Ideal lattice positions", "Turn on EMT pre-relaxation: unrelaxed surfaces carry forces of about 1–2 eV/Å, so a DFT optimization starts far from its minimum.");

    let dmin = Infinity;
    for (let i = 0; i < nA; i++) for (const j of info.nb[i]) if (j > i) dmin = Math.min(dmin, dist(state.atoms[i], state.atoms[j]));
    add(dmin > 0.85 * state.d ? "ok" : "warn", `Shortest ${state.element}–${state.element} ${dmin.toFixed(3)} Å`,
      dmin > 0.85 * state.d ? "No compressed contacts." : "Strongly compressed contact; check the structure.");

    let low = 0;
    for (let i = 0; i < nB; i++) if (info.cn[i] <= 3) low++;
    if (low) add("warn", `${low} metal atom${low > 1 ? "s" : ""} with CN ≤ 3`, "Such corner atoms often move in DFT. A corner cut or a larger particle avoids them.");
    if (nA > nB) add("info", `${nA - nB} adatom${nA - nB > 1 ? "s" : ""} (CN ${info.cn[nB]})`, "Adatoms are metastable; check that they stay on their hollow during the DFT optimization.");

    const p = state.placed;
    if (p.atoms.length) {
      if (p.minOther !== null) add(p.minOther >= 2.0 ? "ok" : "warn", `Closest non-bonded contact ${p.minOther.toFixed(2)} Å`,
        p.minOther >= 2.0 ? "No clash between the molecule and the metal." : "The molecule clashes with the metal; change tilt, azimuth or site.");
      const pb = paperBond();
      if (pb) {
        const same = Math.abs(state.bond - pb.value) < 0.005;
        add(same ? "ok" : "info", `N–Au ${state.bond.toFixed(3)} Å`, same ? `Paper value for an atop ${pb.where} site (${pb.bohr} bohr).` : `Paper value for this site: ${pb.value} Å (${pb.bohr} bohr).`);
      }
      add("info", "Molecule kept rigid", "Template geometry, placed rigidly as in the paper's spectra. Optimize it with the gold fixed if you need the adsorbed geometry.");
    }
    if (state.junction) {
      const J = state.junction, ok = J.across >= 0.9 * state.d;
      add(ok ? "ok" : "warn", `Closest ${state.element}–${state.element} across the gap ${J.across.toFixed(2)} Å`, ok ? "The two particles do not overlap. Inter-particle forces are not relaxed." : "The particles overlap; increase the gap.");
    }

    const e = electronCounts();
    add("info", `${e.full} electrons in full DFT`, `${VALENCE[state.element]} per ${state.element} (def2 basis${state.element === "Cu" ? ", all-electron" : " with ECP"}) plus ${e.nmol} in the molecule; ${e.full % 2 ? "odd: use Fermi smearing (the paper uses 0.01 Ha) or an open-shell calculation" : "even"}.${e.unknownMol.length ? ` Unknown element(s) not counted: ${e.unknownMol.join(", ")}.` : ""}`);
    if (state.fz) {
      const F = state.fz;
      if (state.element !== "Au") add("warn", "Four-zone parameters exist for Au only", "The 1e ECP and the Au147 brick library are fitted for gold.");
      add("info", `Four-zone: ${F.z2.length} + ${F.z3.length} QM Au, ${F.z4.length} bricks`, `QM electrons: role1 ${e.role1}, role2 ${e.role2}, role3 ${e.role3}. Zone 3 ends ${Number.isFinite(F.gap) ? `${F.gap.toFixed(2)} bohr before zone 4 (gap rule ≥ 0.6 bohr)` : "at the particle surface"}.`);
      if (!F.z4.length) add("warn", "No frozen zone left", "Zones 2 and 3 cover the whole particle; make_4zone_inputs.py needs at least one shell beyond zone 3. Use fewer shells or a larger particle.");
      if (p.atoms.length && !e.molOk) add("warn", "Molecule element not handled by make_4zone_inputs.py", "Its electron count covers H, C, N, O, F and S only.");
    }
    return out;
  }

  function renderChecks() {
    const ul = $("checks");
    ul.replaceChildren(...readiness().map((c) => {
      const li = document.createElement("li");
      li.className = c.level;
      li.append(Object.assign(document.createElement("strong"), { textContent: c.title }), Object.assign(document.createElement("span"), { textContent: c.detail }));
      return li;
    }));
  }

  // ---------- update ----------
  function update() {
    if (!state.info) return;
    state.placed = place();
    state.ex = null;
    const J = state.junction;
    if (state.scheme === "fourzone") {
      state.fz = fourZone();
      state.zone = state.fz.zone;
    } else {
      state.fz = null;
      state.zone = new Int8Array(state.metal.length);
      state.metal.forEach((p, i) => {
        state.zone[i] = zoneOf(J ? Math.min(dist(p, state.site.pos), dist(p, J.site2)) : dist(p, state.site.pos));
      });
    }
    state.ex = buildExport();
    state.center = J ? J.P0.slice() : [0, 0, 0];
    let e = 0;
    for (const p of state.metal) e = Math.max(e, dist(p, state.center));
    for (const a of state.placed.atoms) e = Math.max(e, dist(a.p, state.center));
    state.extent = e + 2;
    const isHollow = state.site.type.startsWith("hollow");
    $("add-adatom").disabled = !isHollow;
    $("adatom-note").textContent = isHollow
      ? "Adds one metal atom on this hollow, at nearest-neighbour distance from the site atoms (a picocavity-type protrusion)."
      : "Select a 3-fold or 4-fold hollow site to add an adatom (picocavity). Its top site is then selected.";
    setCamera();
    renderFacts();
    renderChecks();
    $("fz-only").hidden = !state.fz;
    $("shells-only").hidden = !!state.fz;
    $("dl-fourzone").hidden = !state.fz;
    $("order").disabled = $("sort-metal").disabled = !!state.fz;
    $("zone-pre").textContent = zoneText(state.ex);
    buildInstances();
    renderLegend();
    requestRender();
  }

  function refreshInstances() { if (state.info) { buildInstances(); renderLegend(); requestRender(); } }

  // ---------- interaction ----------
  const pointers = new Map();
  let drag = null, pinch = null;

  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", (e) => {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointer already released */ }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: view.cam.zoom };
      drag = null;
    } else {
      drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, pan: e.button === 2 || e.ctrlKey || e.metaKey };
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!view) return;
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      view.cam.zoom = Math.min(40, Math.max(0.3, pinch.zoom * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d));
      requestRender();
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      if (drag.pan) {
        const fr = view.last, H = fr ? fr.H : 500;
        const unitsPerPx = view.cam.perspective ? (2 * fr.camDist) / (fr.f * H) : (2 * fr.halfH) / H;
        view.cam.pan = [view.cam.pan[0] + dx * unitsPerPx, view.cam.pan[1] - dy * unitsPerPx];
      } else {
        view.cam.R = matMul(matMul(rotX(dy * 0.008), rotY(dx * 0.008)), view.cam.R);
      }
      hideTip();
      requestRender();
      return;
    }
    hover(e);
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    const d = drag;
    drag = null;
    if (e.type !== "pointerup" || !d || d.pan || Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 4) return;
    click(e);
  };
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("pointerleave", hideTip);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (!view) return;
    view.cam.zoom = Math.min(40, Math.max(0.3, view.cam.zoom * Math.exp(-e.deltaY * 0.0015)));
    requestRender();
  }, { passive: false });

  function localXY(e) {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  function click(e) {
    if (!view || !state.info) return;
    const [x, y] = localXY(e);
    const hit = view.pick(x, y, 0, layout.adsEnd);
    if (e.shiftKey) {
      if (!hit) return;
      const m = hit.k < layout.metalEnd ? { kind: "metal", i: hit.k } : { kind: "ads", i: hit.k - layout.metalEnd };
      const idx = state.measure.findIndex((q) => q.kind === m.kind && q.i === m.i);
      if (idx >= 0) state.measure.splice(idx, 1);
      else { state.measure.push(m); if (state.measure.length > 3) state.measure.shift(); }
      renderFacts(); refreshInstances();
      return;
    }
    let best = null, bestD = 16;
    for (let k = 0; k < layout.markers.length; k++) {
      const p = view.project(layout.markerStart + k);
      if (!p) continue;
      if (hit && p.z + 0.6 < hit.front - 1.4) continue;
      const dd = Math.hypot(p.x - x, p.y - y);
      if (dd < bestD) { bestD = dd; best = layout.markers[k]; }
    }
    if (best && best !== state.site) {
      state.site = best;
      $("site-class").value = best.key;
      applyPaperBond();
      update();
    }
  }

  function hideTip() { $("tip").classList.remove("on"); }

  function hover(e) {
    if (!view || !state.info || !state.ex) return;
    const [x, y] = localXY(e);
    const hit = view.pick(x, y, 0, layout.adsEnd);
    const tip = $("tip");
    if (!hit) { hideTip(); return; }
    let text;
    if (hit.k < layout.metalEnd) {
      const i = hit.k, j = infoIdx(i);
      const tags = [];
      if (state.junction) tags.push(`particle ${i === j ? 1 : 2}`);
      if (j >= state.nBase) tags.push("adatom");
      text = `${state.element} #${state.ex.metalNum[i]}${tags.length ? ` (${tags.join(", ")})` : ""} · CN ${state.info.cn[j]} · GCN ${state.info.gcn[j].toFixed(2)} · zone ${state.zone[i] + 1} · ${state.ex.dSite[i].toFixed(2)} Å from site`;
    } else {
      const k = hit.k - layout.metalEnd;
      text = `${state.placed.atoms[k].el} #${state.ex.adsNum[k]} · adsorbate`;
    }
    tip.textContent = text;
    tip.classList.add("on");
    const W = $("viewer-wrap").clientWidth;
    let left = x + 14;
    if (left + tip.offsetWidth > W - 8) left = x - tip.offsetWidth - 14;
    tip.style.left = `${left}px`;
    tip.style.top = `${y + 14}px`;
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.measure.length) { state.measure = []; renderFacts(); refreshInstances(); }
  });

  // ---------- controls ----------
  function fillShapes() {
    const sel = $("shape"), groups = new Map();
    sel.replaceChildren();
    for (const [key, s] of Object.entries(SHAPES)) {
      if (!groups.has(s.group)) { groups.set(s.group, Object.assign(document.createElement("optgroup"), { label: s.group })); sel.appendChild(groups.get(s.group)); }
      groups.get(s.group).appendChild(Object.assign(document.createElement("option"), { value: key, textContent: s.label }));
    }
    sel.value = state.shape;
  }

  function fillSizes() {
    const sel = $("size");
    sel.replaceChildren();
    for (const o of ClusterCore.sizeOptions(state.shape)) {
      sel.appendChild(Object.assign(document.createElement("option"), { value: o.value, textContent: `${state.element}${o.n} · ${o.label}` }));
    }
    state.size = Math.min(state.size, sel.options.length - 1);
    sel.value = state.size;
  }

  function fillParams() {
    const S = SHAPES[state.shape], box = $("params-box");
    $("size-box").hidden = !S.magic;
    box.hidden = !!S.magic;
    box.replaceChildren();
    if (S.magic) { fillSizes(); return; }
    const vals = state.params[state.shape];
    for (const p of S.params) {
      if (p.type === "bool") {
        const lab = Object.assign(document.createElement("label"), { className: "row" });
        const cb = Object.assign(document.createElement("input"), { type: "checkbox", checked: !!vals[p.key] });
        cb.addEventListener("change", () => { vals[p.key] = cb.checked ? 1 : 0; geometryChanged(); });
        lab.append(cb, ` ${p.label}`);
        box.appendChild(lab);
        continue;
      }
      const lab = Object.assign(document.createElement("label"), { className: "field" });
      const inp = Object.assign(document.createElement("input"), { type: "number", min: p.min, max: p.max, step: p.step, value: vals[p.key] });
      inp.addEventListener("change", () => {
        let v = parseFloat(inp.value);
        if (!Number.isFinite(v)) v = vals[p.key];
        v = Math.min(p.max, Math.max(p.min, p.step >= 1 ? Math.round(v) : v));
        inp.value = v;
        if (v !== vals[p.key]) { vals[p.key] = v; geometryChanged(); }
      });
      lab.append(Object.assign(document.createElement("span"), { textContent: p.label }), inp);
      box.appendChild(lab);
    }
  }

  // Any change to the particle itself drops the adatoms, which were placed on the old surface.
  function geometryChanged() {
    state.adatoms = [];
    requestBuild(state.site && state.site.key);
  }

  $("element").addEventListener("change", () => {
    state.element = $("element").value;
    state.d = NN[state.element]; $("dnn").value = state.d;
    if (SHAPES[state.shape].magic) fillSizes();
    geometryChanged();
  });
  $("dnn").addEventListener("change", () => {
    const v = parseFloat($("dnn").value);
    if (v >= 1.5 && v <= 4) { state.d = v; geometryChanged(); }
  });
  $("shape").addEventListener("change", () => {
    const wasMagic = SHAPES[state.shape].magic;
    const nOld = wasMagic ? ClusterCore.sizeOptions(state.shape)[state.size].n : state.atoms.length;
    state.shape = $("shape").value;
    if (SHAPES[state.shape].magic) {
      const opts = ClusterCore.sizeOptions(state.shape);
      state.size = opts.reduce((best, o) => (Math.abs(o.n - nOld) < Math.abs(opts[best].n - nOld) ? o.value : best), 0);
    }
    fillParams();
    geometryChanged();
  });
  $("size").addEventListener("change", () => { state.size = Number($("size").value); geometryChanged(); });

  $("add-adatom").addEventListener("click", () => {
    const s = state.site;
    if (!s || !s.type.startsWith("hollow")) return;
    const lat = dist(s.pos, state.atoms[s.atoms[0]]);
    const p = add(s.pos, mul(s.normal, Math.sqrt(Math.max(0, state.d * state.d - lat * lat))));
    if (state.atoms.some((a) => dist(a, p) < 0.8 * state.d)) { setStatus("That hollow is already occupied."); setTimeout(() => setStatus(""), 1800); return; }
    state.adatoms.push(p);
    requestBuild(null, state.atoms.length);
  });
  $("clear-adatoms").addEventListener("click", () => { state.adatoms = []; requestBuild(null); });

  function junctionChanged() {
    state.jMode = $("junction").value;
    junctionNote();
    state.measure = [];
    update(); resetView(); requestRender();
  }
  function junctionNote() {
    $("gap-box").hidden = state.jMode !== "gap";
    const note = $("junction-note");
    note.hidden = state.jMode === "off";
    note.textContent = state.jMode === "bridge"
      ? "The second particle is the mirror image of the first, placed so that the molecule's far heavy atom binds the mirrored site at the same bond length. Use 4,4′-bipyridine for a molecular junction."
      : "The second particle is the mirror image of the first through a plane halfway along the gap; the gap is measured between the two site points (for a top site, between the apex nuclei).";
  }
  $("junction").addEventListener("change", junctionChanged);
  $("gap").addEventListener("change", () => {
    const v = parseFloat($("gap").value);
    if (Number.isFinite(v) && v > 0) { state.gap = v; update(); resetView(); requestRender(); }
  });
  $("site-class").addEventListener("change", () => {
    state.site = representative($("site-class").value);
    state.measure = [];
    applyPaperBond();
    update(); resetView(); requestRender();
  });
  $("show-sites").addEventListener("change", () => { state.showSites = $("show-sites").checked; refreshInstances(); });
  $("color-by").addEventListener("change", () => { state.colorBy = $("color-by").value; refreshInstances(); });
  $("perspective").addEventListener("change", () => { if (view) { view.cam.perspective = $("perspective").checked; requestRender(); } });
  $("cut").addEventListener("input", () => {
    const v = Number($("cut").value);
    $("cut-val").textContent = v >= 100 ? "off" : `${100 - v}%`;
    if (view) { view.cam.cut = v / 100; requestRender(); }
  });
  $("ads").addEventListener("change", () => {
    state.ads = $("ads").value;
    state.bond = DEFAULT_BOND[state.ads]; $("bond").value = state.bond;
    $("custom-box").hidden = state.ads !== "custom";
    $("torsion-box").hidden = state.ads !== "bpy";
    state.measure = state.measure.filter((m) => m.kind === "metal");
    applyPaperBond();
    update();
  });
  const num = (id, key) => $(id).addEventListener("input", () => {
    const v = parseFloat($(id).value);
    if (Number.isFinite(v)) { state[key] = v; update(); }
  });
  $("bond").addEventListener("input", () => { if (state.bondAuto && paperBond()) { state.bondAuto = false; $("bond-auto").checked = false; } });
  $("bond-auto").addEventListener("change", () => { state.bondAuto = $("bond-auto").checked; applyPaperBond(); update(); });
  num("bond", "bond"); num("tilt", "tilt"); num("azimuth", "azimuth"); num("torsion", "torsion"); num("anchor", "anchor");
  $("custom-xyz").addEventListener("input", update);
  $("auto-az").addEventListener("change", () => {
    state.autoAz = $("auto-az").checked;
    $("azimuth").disabled = state.autoAz;
    if (!state.autoAz && state.placed && state.placed.azimuth !== undefined) { state.azimuth = state.placed.azimuth; $("azimuth").value = state.azimuth; }
    update();
  });
  $("nzones").addEventListener("change", () => {
    state.nZones = Number($("nzones").value);
    ["r1", "r2", "r3"].forEach((id, k) => { $(id).closest("label").hidden = k >= state.nZones - 1; });
    update();
  });
  ["r1", "r2", "r3"].forEach((id, k) => $(id).addEventListener("input", () => {
    const v = parseFloat($(id).value);
    if (Number.isFinite(v)) { state.radii[k] = v; update(); }
  }));
  $("scheme").addEventListener("change", () => { state.scheme = $("scheme").value; update(); fillFreeze(); });
  $("k2").addEventListener("change", () => { state.k2 = Number($("k2").value); update(); });
  $("k3").addEventListener("change", () => { state.k3 = Number($("k3").value); update(); });
  $("relax").addEventListener("change", () => { state.relaxOn = $("relax").checked; $("fmax").disabled = !state.relaxOn; geometryChanged(); });
  $("fmax").addEventListener("change", () => { state.fmax = Number($("fmax").value); if (state.relaxOn) geometryChanged(); });
  $("order").addEventListener("change", () => { state.order = $("order").value; update(); });
  $("freeze").addEventListener("change", () => { state.freeze = $("freeze").value; });
  $("sort-metal").addEventListener("change", () => { state.sortMetal = $("sort-metal").checked; update(); });
  $("reset-view").addEventListener("click", () => { resetView(); requestRender(); });
  $("focus-site").addEventListener("click", focusSite);

  const fileBase = () => `${state.element}${state.atoms.length}_${state.shape}${state.junction ? "_dimer" : ""}_${state.ads}_${state.site.type}`;
  $("dl-coord").addEventListener("click", () => download("coord", coordText(state.ex)));
  $("dl-xyz").addEventListener("click", () => download(`${fileBase()}.xyz`, xyzText(state.ex)));
  $("dl-zones").addEventListener("click", () => download(`${fileBase()}_zones.txt`, zoneText(state.ex)));
  $("dl-png").addEventListener("click", () => {
    if (!view) return;
    view.style.transparent = $("png-transparent").checked;
    renderNow(Math.max(2, 3 / (window.devicePixelRatio || 1)));
    canvas.toBlob((blob) => {
      view.style.transparent = false;
      renderNow();
      if (blob) downloadBlob(`${fileBase()}.png`, blob);
    }, "image/png");
  });

  $("dl-fourzone").addEventListener("click", () => { if (state.fz) downloadBlob(`fourzone_${fileBase()}.zip`, fourZoneBundle(state.ex)); });

  // ---------- target size: pick the size or main parameter whose atom count or extent is closest ----------
  const PRIMARY = { deca: ["p", "q"], ptrod: ["length"], rod: ["length"], cube: ["n"], octa: ["n"], sphere: ["diameter"], prism: ["n"] };
  const extentNm = (pts) => {
    let e = 0;
    for (let a = 0; a < 3; a++) { let lo = Infinity, hi = -Infinity; for (const p of pts) { lo = Math.min(lo, p[a]); hi = Math.max(hi, p[a]); } e = Math.max(e, hi - lo); }
    return (e + state.d) / 10;
  };
  function fitTarget() {
    const t = parseFloat($("target").value), unit = $("target-unit").value, S = SHAPES[state.shape];
    if (!(t > 0)) { $("target-note").textContent = "Enter a number of atoms or a size in nm."; return; }
    const metric = (pts) => (unit === "atoms" ? pts.length : extentNm(pts));
    let best = null;
    const consider = (spec) => {
      let pts;
      try { pts = ClusterCore.generate(spec, state.d); } catch (err) { return false; }
      const m = metric(pts), err = Math.abs(Math.log(m / t));
      if (!best || err < best.err) best = { err, spec, n: pts.length, nm: extentNm(pts) };
      return m > 1.6 * t; // counts grow with the size, so stop well past the target
    };
    if (S.magic) {
      for (const o of ClusterCore.sizeOptions(state.shape)) if (consider({ shape: state.shape, size: o.value })) break;
    } else {
      const keys = PRIMARY[state.shape], def = S.params.find((p) => p.key === keys[0]);
      for (let v = def.min; v <= def.max + 1e-9; v += def.step) {
        const params = { ...state.params[state.shape] };
        keys.forEach((k) => { const pk = S.params.find((p) => p.key === k); params[k] = Math.min(pk.max, Math.max(pk.min, +v.toFixed(3))); });
        if (consider({ shape: state.shape, params })) break;
      }
    }
    if (!best) { $("target-note").textContent = "No size of this shape fits under the 20 000-atom limit."; return; }
    if (S.magic) state.size = best.spec.size; else state.params[state.shape] = best.spec.params;
    $("target-note").textContent = `Closest: ${best.n} atoms, ${best.nm.toFixed(1)} nm across.`;
    fillParams();
    geometryChanged();
  }
  $("fit-target").addEventListener("click", fitTarget);
  $("target").addEventListener("keydown", (e) => { if (e.key === "Enter") fitTarget(); });

  // ---------- presets: the paper's benchmark setups and typical NOA geometries ----------
  const PRESETS = {
    py55: { shape: "ico", size: 1, ads: "py", site: { type: "top", cn: 6 } },
    py147: { shape: "ico", size: 2, ads: "py", site: { type: "top", cn: 6 } },
    py147e: { shape: "ico", size: 2, ads: "py", site: { type: "top", cn: 8 } },
    py147f: { shape: "ico", size: 2, ads: "py", site: { type: "top", cn: 9 } },
    bpy55: { shape: "ico", size: 1, ads: "bpy", site: { type: "top", cn: 6 } },
    bpyjx: { shape: "ico", size: 2, ads: "bpy", site: { type: "top", cn: 6 }, jMode: "bridge" },
    pico: { shape: "ico", size: 3, ads: "none", site: { type: "hollow-fcc", maxGcn: true }, adatom: true, jMode: "gap", gap: 8 },
    rod: { shape: "ptrod", params: { p: 5, length: 10, r: 0 }, ads: "py", site: { type: "top", minCn: true } },
  };

  function pickSite(spec) {
    const classes = state.info.classList.filter((c) => c.type === spec.type && (spec.cn === undefined || c.sig === String(spec.cn)));
    if (!classes.length) return;
    let cls = classes[0];
    if (spec.maxGcn) cls = classes.reduce((a, b) => (b.gcn > a.gcn ? b : a));
    if (spec.minCn) cls = classes.reduce((a, b) => (Number(b.sig) < Number(a.sig) ? b : a));
    state.site = representative(cls.key);
    $("site-class").value = cls.key;
  }

  function syncControls() {
    $("element").value = state.element; $("dnn").value = state.d;
    $("shape").value = state.shape; fillParams();
    $("ads").value = state.ads; $("bond").value = state.bond;
    $("custom-box").hidden = state.ads !== "custom"; $("torsion-box").hidden = state.ads !== "bpy";
    $("junction").value = state.jMode; $("gap").value = state.gap; $("gap-box").hidden = state.jMode !== "gap";
    $("junction-note").hidden = state.jMode === "off";
    $("scheme").value = state.scheme; $("k2").value = state.k2; $("k3").value = state.k3;
    $("relax").checked = state.relaxOn; $("fmax").disabled = !state.relaxOn; $("bond-auto").checked = state.bondAuto;
  }

  $("preset").addEventListener("change", () => {
    const P = PRESETS[$("preset").value];
    if (!P) return;
    Object.assign(state, { element: "Au", d: NN.Au, shape: P.shape, ads: P.ads, bond: DEFAULT_BOND[P.ads], jMode: P.jMode || "off",
      gap: P.gap || state.gap, scheme: "fourzone", k2: 1, k3: 1, relaxOn: true, bondAuto: true, adatoms: [], tilt: 0, autoAz: true });
    if (P.size !== undefined) state.size = P.size;
    if (P.params) state.params[P.shape] = { ...state.params[P.shape], ...P.params };
    syncControls();
    junctionNote();
    const selectSite = () => pickSite(P.site);
    if (P.adatom) {
      requestBuild(null, null, () => {
        selectSite();
        const s = state.site, lat = dist(s.pos, state.atoms[s.atoms[0]]);
        state.adatoms = [add(s.pos, mul(s.normal, Math.sqrt(Math.max(0, state.d * state.d - lat * lat))))];
        requestBuild(null, state.atoms.length);
      });
    } else requestBuild(null, null, selectSite);
    fillFreeze();
    $("preset").value = "";
  });

  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(requestRender, 80); });
  new MutationObserver(refreshInstances).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", refreshInstances);

  fillShapes();
  fillParams();
  fillFreeze();
  requestBuild(null, null, () => pickSite({ type: "top", cn: 6 }));
})();
