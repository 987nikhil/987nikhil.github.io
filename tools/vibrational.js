(() => {
  "use strict";

  const PALETTE = ["#c08a1e", "#3d86ad", "#c0564b", "#5f9447", "#8270b8", "#8c7b64"];
  const HC_OVER_K = 1.438777; // second radiation constant, cm K
  const SVGNS = "http://www.w3.org/2000/svg";
  const $ = (id) => document.getElementById(id);

  const state = {
    datasets: [], nextId: 1,
    shape: "lorentz", fwhm: 10, xmin: 400, xmax: 3600, reverse: false,
    envelope: true, sticks: true, normalize: true, stack: false,
    laser: 532, temp: 298.15,
    refId: null, window: 30, minRel: 5,
    view: null,
  };

  // ---------- parsing ----------
  function parseSpectrum(text) {
    const isVib = /\$vibrational spectrum/i.test(text);
    const rows = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line[0] === "#" || line[0] === "$" || line.startsWith("//")) continue;
      const nums = line.split(/[\s,;\t]+/).filter(Boolean).map(Number).filter(Number.isFinite);
      if (nums.length >= 2) rows.push(nums);
    }
    if (!rows.length) throw new Error("No rows with at least two numbers were found.");

    const indexed = isVib || (rows.length > 1 && rows.every((r, i) =>
      r.length >= 3 && Number.isInteger(r[0]) && (i === 0 || r[0] === rows[i - 1][0] + 1)));

    const all = rows.map((r) => (indexed ? { f: r[1], I: r[2] } : { f: r[0], I: r[1] }));
    const imaginary = all.filter((p) => p.f < -0.5).length;
    const peaks = all.filter((p) => p.f >= 0.5).sort((a, b) => a.f - b.f);
    if (!peaks.length) throw new Error("No real vibrational modes (≥ 0.5 cm⁻¹) were found.");
    return { peaks, imaginary, format: isVib ? "TURBOMOLE vibspectrum" : "columns" };
  }

  function addDataset(name, text, kind) {
    const parsed = parseSpectrum(text);
    const ds = {
      id: state.nextId++,
      name: name || `Spectrum ${state.nextId - 1}`,
      color: PALETTE[(state.nextId - 2) % PALETTE.length],
      visible: true, scale: 1, kind: kind || "as-given",
      ...parsed,
    };
    state.datasets.push(ds);
    if (state.refId === null) state.refId = ds.id;
    if (state.datasets.length === 1) fitRange(false);
    return ds;
  }

  // ---------- physics ----------
  function effectivePeaks(ds) {
    const nu0 = 1e7 / state.laser;
    return ds.peaks.map((p) => {
      const f = p.f * ds.scale;
      let I = p.I;
      if (ds.kind === "raman") {
        I = f > 0 && f < nu0
          ? p.I * Math.pow((nu0 - f) / nu0, 4) * (1000 / f) / (1 - Math.exp(-HC_OVER_K * f / state.temp))
          : 0;
      }
      return { f, I };
    });
  }

  function lineShape() {
    const w = state.fwhm;
    if (state.shape === "gauss") {
      const a = (4 * Math.LN2) / (w * w);
      return { fn: (d) => Math.exp(-a * d * d), cut: 3 * w };
    }
    const h = 2 / w;
    return { fn: (d) => 1 / (1 + (h * d) * (h * d)), cut: 60 * w };
  }

  function compute() {
    const { xmin, xmax } = state;
    const step = Math.max(0.1, (xmax - xmin) / 2000);
    const n = Math.floor((xmax - xmin) / step) + 1;
    const grid = Float64Array.from({ length: n }, (_, j) => xmin + j * step);
    const { fn, cut } = lineShape();

    const series = state.datasets.filter((d) => d.visible).map((ds) => {
      const peaks = effectivePeaks(ds);
      const env = new Float64Array(n);
      for (const p of peaks) {
        if (!p.I || p.f + cut < xmin || p.f - cut > xmax) continue;
        const j0 = Math.max(0, Math.floor((p.f - cut - xmin) / step));
        const j1 = Math.min(n - 1, Math.ceil((p.f + cut - xmin) / step));
        for (let j = j0; j <= j1; j++) env[j] += p.I * fn(grid[j] - p.f);
      }
      const inRange = peaks.filter((p) => p.f >= xmin && p.f <= xmax);
      let norm = 1;
      if (state.normalize) {
        let m = 0;
        if (state.envelope) for (const v of env) m = Math.max(m, Math.abs(v));
        else for (const p of inRange) m = Math.max(m, Math.abs(p.I));
        norm = m > 0 ? m : 1;
      }
      return { ds, env, peaks: inRange, norm };
    });

    let top = 0;
    for (const s of series) {
      for (const v of s.env) top = Math.max(top, v / s.norm);
      for (const p of s.peaks) top = Math.max(top, p.I / s.norm);
    }
    if (top <= 0) top = 1;
    const gap = top * 1.12;
    series.forEach((s, i) => { s.offset = state.stack ? (series.length - 1 - i) * gap : 0; });
    const ymax = state.stack ? gap * (series.length - 1) + top * 1.05 : top * 1.05;
    return { grid, series, ymax };
  }

  // ---------- plotting ----------
  function niceStep(range, target) {
    const raw = range / target;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const r = raw / p;
    return (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * p;
  }

  function el(tag, attrs, parent) {
    const node = document.createElementNS(SVGNS, tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(node);
    return node;
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function render() {
    const svg = $("plot");
    svg.replaceChildren();
    $("empty").style.display = state.datasets.length ? "none" : "grid";

    const W = Math.max(320, $("plot-wrap").clientWidth - 16);
    const H = Math.round(Math.min(520, Math.max(300, W * 0.52)));
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("width", W);
    svg.setAttribute("height", H);

    const ink = cssVar("--ink"), faint = cssVar("--ink-faint"), rule = cssVar("--rule");
    const font = "IBM Plex Sans, Segoe UI, sans-serif";
    const m = { l: 58, r: 18, t: 14, b: 46 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;

    if (!(state.xmax > state.xmin)) return;
    const view = compute();
    state.view = { ...view, m, pw, ph, W, H };

    const X = (x) => m.l + (state.reverse ? (state.xmax - x) : (x - state.xmin)) / (state.xmax - state.xmin) * pw;
    const Y = (y) => m.t + ph - (y / view.ymax) * ph;
    state.view.X = X;

    // axes and ticks
    const xs = niceStep(state.xmax - state.xmin, Math.max(4, Math.round(pw / 90)));
    for (let t = Math.ceil(state.xmin / xs) * xs; t <= state.xmax + 1e-9; t += xs) {
      el("line", { x1: X(t), x2: X(t), y1: m.t, y2: m.t + ph, stroke: rule, "stroke-width": 1 }, svg);
      const lab = el("text", { x: X(t), y: m.t + ph + 18, "text-anchor": "middle", "font-size": 11, fill: faint, "font-family": font }, svg);
      lab.textContent = +t.toFixed(6);
    }
    if (!state.stack) {
      const ys = niceStep(view.ymax, 5);
      for (let t = 0; t <= view.ymax + 1e-12; t += ys) {
        const lab = el("text", { x: m.l - 8, y: Y(t) + 4, "text-anchor": "end", "font-size": 11, fill: faint, "font-family": font }, svg);
        lab.textContent = +t.toPrecision(3);
      }
    }
    el("line", { x1: m.l, x2: m.l + pw, y1: m.t + ph, y2: m.t + ph, stroke: faint, "stroke-width": 1 }, svg);
    el("line", { x1: m.l, x2: m.l, y1: m.t, y2: m.t + ph, stroke: faint, "stroke-width": 1 }, svg);
    const xl = el("text", { x: m.l + pw / 2, y: H - 8, "text-anchor": "middle", "font-size": 12, fill: ink, "font-family": font }, svg);
    xl.textContent = "Wavenumber (cm⁻¹)";
    const yl = el("text", { x: 14, y: m.t + ph / 2, "text-anchor": "middle", "font-size": 12, fill: ink, "font-family": font, transform: `rotate(-90 14 ${m.t + ph / 2})` }, svg);
    yl.textContent = state.normalize ? "Normalized intensity" : "Intensity (arb. units)";

    const clipId = "clip-plot";
    const clip = el("clipPath", { id: clipId }, el("defs", {}, svg));
    el("rect", { x: m.l, y: m.t, width: pw, height: ph }, clip);
    const g = el("g", { "clip-path": `url(#${clipId})` }, svg);

    for (const s of view.series) {
      const base = Y(s.offset);
      if (state.stack) el("line", { x1: m.l, x2: m.l + pw, y1: base, y2: base, stroke: rule, "stroke-width": 1 }, g);
      if (state.sticks) {
        for (const p of s.peaks) {
          el("line", {
            x1: X(p.f), x2: X(p.f), y1: base, y2: Y(s.offset + p.I / s.norm),
            stroke: s.ds.color, "stroke-width": 1.2, "stroke-opacity": state.envelope ? 0.55 : 1,
          }, g);
        }
      }
      if (state.envelope) {
        let d = "";
        view.grid.forEach((x, j) => {
          d += (j ? "L" : "M") + X(x).toFixed(2) + " " + Y(s.offset + s.env[j] / s.norm).toFixed(2);
        });
        el("path", { d, fill: "none", stroke: s.ds.color, "stroke-width": 1.8, "stroke-linejoin": "round" }, g);
      }
    }

    // legend
    let ly = m.t + 14;
    for (const s of view.series) {
      const lx = m.l + pw - 10;
      const t = el("text", { x: lx, y: ly, "text-anchor": "end", "font-size": 12, fill: ink, "font-family": font }, svg);
      t.textContent = s.ds.name;
      el("line", { x1: lx - textWidth(s.ds.name, 12) - 26, x2: lx - textWidth(s.ds.name, 12) - 8, y1: ly - 4, y2: ly - 4, stroke: s.ds.color, "stroke-width": 2.5 }, svg);
      ly += 18;
    }

    // hover layer
    const cross = el("line", { x1: 0, x2: 0, y1: m.t, y2: m.t + ph, stroke: faint, "stroke-width": 1, "stroke-dasharray": "3 3", visibility: "hidden", "data-hover": "1" }, svg);
    const hit = el("rect", { x: m.l, y: m.t, width: pw, height: ph, fill: "transparent", "data-hover": "1" }, svg);
    hit.addEventListener("mousemove", (e) => hover(e, cross));
    hit.addEventListener("mouseleave", () => { cross.setAttribute("visibility", "hidden"); $("tip").classList.remove("on"); });
  }

  let measureCtx;
  function textWidth(str, size) {
    measureCtx = measureCtx || document.createElement("canvas").getContext("2d");
    measureCtx.font = `${size}px IBM Plex Sans, Segoe UI, sans-serif`;
    return measureCtx.measureText(str).width;
  }

  function hover(e, cross) {
    const v = state.view;
    const svg = $("plot");
    const rect = svg.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (v.W / rect.width);
    let frac = (px - v.m.l) / v.pw;
    if (state.reverse) frac = 1 - frac;
    const x = state.xmin + frac * (state.xmax - state.xmin);
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");

    const tip = $("tip");
    tip.replaceChildren();
    const head = document.createElement("div");
    head.innerHTML = "<b></b> cm⁻¹";
    head.querySelector("b").textContent = x.toFixed(1);
    tip.appendChild(head);
    const reach = Math.max(3 * state.fwhm, 15);
    for (const s of v.series) {
      let best = null;
      for (const p of s.peaks) if (Math.abs(p.f - x) <= reach && (!best || Math.abs(p.f - x) < Math.abs(best.f - x))) best = p;
      if (!best) continue;
      const line = document.createElement("div");
      line.style.color = s.ds.color;
      line.textContent = `${s.ds.name}: ${best.f.toFixed(1)} cm⁻¹ · I ${(best.I / s.norm).toPrecision(3)}`;
      tip.appendChild(line);
    }
    const wrap = $("plot-wrap").getBoundingClientRect();
    let left = e.clientX - wrap.left + 14;
    tip.classList.add("on");
    if (left + tip.offsetWidth > wrap.width - 8) left = e.clientX - wrap.left - tip.offsetWidth - 14;
    tip.style.left = `${left}px`;
    tip.style.top = `${e.clientY - wrap.top + 12}px`;
  }

  // ---------- dataset list ----------
  function renderDatasets() {
    const list = $("datasets");
    list.replaceChildren();
    for (const ds of state.datasets) {
      const li = document.createElement("li");

      const color = Object.assign(document.createElement("input"), { type: "color", value: ds.color, title: "Colour" });
      color.addEventListener("input", () => { ds.color = color.value; render(); });

      const vis = Object.assign(document.createElement("input"), { type: "checkbox", checked: ds.visible, title: "Show" });
      vis.setAttribute("aria-label", `Show ${ds.name}`);
      vis.addEventListener("change", () => { ds.visible = vis.checked; update(); });

      const name = Object.assign(document.createElement("input"), { type: "text", value: ds.name });
      name.setAttribute("aria-label", "Spectrum name");
      name.addEventListener("input", () => { ds.name = name.value; render(); renderShifts(); renderRefOptions(); });

      const scaleWrap = document.createElement("label");
      scaleWrap.className = "scale";
      scaleWrap.append("×");
      const scale = Object.assign(document.createElement("input"), { type: "number", value: ds.scale, step: "0.001", min: "0.5", max: "1.5", title: "Frequency scale factor" });
      scale.setAttribute("aria-label", "Frequency scale factor");
      scale.addEventListener("input", () => { const v = parseFloat(scale.value); if (v > 0) { ds.scale = v; update(); } });
      scaleWrap.append(scale);

      const kind = document.createElement("select");
      kind.setAttribute("aria-label", "Intensity type");
      for (const [v, label] of [["as-given", "Intensity as given"], ["raman", "Raman activity"]]) {
        const o = Object.assign(document.createElement("option"), { value: v, textContent: label, selected: ds.kind === v });
        kind.appendChild(o);
      }
      kind.addEventListener("change", () => { ds.kind = kind.value; update(); });

      const rm = Object.assign(document.createElement("button"), { type: "button", className: "btn quiet", textContent: "Remove" });
      rm.addEventListener("click", () => {
        state.datasets = state.datasets.filter((d) => d !== ds);
        if (state.refId === ds.id) state.refId = state.datasets[0] ? state.datasets[0].id : null;
        renderDatasets(); update();
      });

      const meta = document.createElement("div");
      meta.className = "meta";
      meta.textContent = `${ds.peaks.length} modes · ${ds.format} · ${ds.peaks[0].f.toFixed(0)}–${ds.peaks[ds.peaks.length - 1].f.toFixed(0)} cm⁻¹`;
      if (ds.imaginary) {
        const w = document.createElement("span");
        w.className = "warn";
        w.textContent = ` · ${ds.imaginary} imaginary mode${ds.imaginary > 1 ? "s" : ""} not plotted`;
        meta.appendChild(w);
      }

      li.append(color, vis, name, scaleWrap, kind, rm, meta);
      list.appendChild(li);
    }
    renderRefOptions();
  }

  function renderRefOptions() {
    const sel = $("ref");
    sel.replaceChildren();
    for (const ds of state.datasets) {
      sel.appendChild(Object.assign(document.createElement("option"), { value: ds.id, textContent: ds.name, selected: ds.id === state.refId }));
    }
  }

  // ---------- shift table ----------
  function strongPeaks(ds) {
    const peaks = effectivePeaks(ds).filter((p) => p.f >= state.xmin && p.f <= state.xmax);
    const max = Math.max(0, ...peaks.map((p) => Math.abs(p.I)));
    if (max <= 0) return [];
    return peaks.map((p) => ({ f: p.f, rel: (100 * p.I) / max })).filter((p) => p.rel >= state.minRel);
  }

  function shiftRows() {
    const ref = state.datasets.find((d) => d.id === state.refId);
    if (!ref) return null;
    const others = state.datasets.filter((d) => d !== ref && d.visible);
    const refPeaks = strongPeaks(ref);
    const otherPeaks = others.map(strongPeaks);
    const rows = refPeaks.map((rp) => ({
      ref: rp,
      matches: otherPeaks.map((list) => {
        let best = null;
        for (const p of list) if (Math.abs(p.f - rp.f) <= state.window && (!best || Math.abs(p.f - rp.f) < Math.abs(best.f - rp.f))) best = p;
        return best;
      }),
    }));
    return { ref, others, rows };
  }

  function renderShifts() {
    const table = $("shifts");
    table.replaceChildren();
    const data = shiftRows();
    if (!data || !data.rows.length) {
      const td = table.insertRow().insertCell();
      td.textContent = data ? "No reference bands above the intensity cut-off in this range." : "Add spectra to compare band positions.";
      td.style.fontFamily = "inherit";
      return;
    }
    const head = table.createTHead().insertRow();
    const th = (t) => { const c = document.createElement("th"); c.textContent = t; head.appendChild(c); };
    th(`${data.ref.name} (cm⁻¹)`); th("rel. I (%)");
    for (const o of data.others) { th(`${o.name} (cm⁻¹)`); th("Δν"); th("rel. I (%)"); }
    const body = table.createTBody();
    for (const r of data.rows) {
      const tr = body.insertRow();
      tr.insertCell().textContent = r.ref.f.toFixed(1);
      tr.insertCell().textContent = r.ref.rel.toFixed(0);
      r.matches.forEach((mt) => {
        if (!mt) { ["—", "—", "—"].forEach((t) => (tr.insertCell().textContent = t)); return; }
        tr.insertCell().textContent = mt.f.toFixed(1);
        const d = mt.f - r.ref.f;
        const c = tr.insertCell();
        c.textContent = (d > 0 ? "+" : "") + d.toFixed(1);
        if (Math.abs(d) >= 0.05) c.className = d > 0 ? "pos" : "neg";
        tr.insertCell().textContent = mt.rel.toFixed(0);
      });
    }
  }

  // ---------- export ----------
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const csvCell = (s) => `"${String(s).replace(/"/g, '""')}"`;

  function exportSvg() {
    if (!state.datasets.length) return;
    const clone = $("plot").cloneNode(true);
    clone.querySelectorAll("[data-hover]").forEach((n) => n.remove());
    clone.setAttribute("xmlns", SVGNS);
    const bg = document.createElementNS(SVGNS, "rect");
    Object.entries({ x: 0, y: 0, width: "100%", height: "100%", fill: cssVar("--paper-raised") }).forEach(([k, v]) => bg.setAttribute(k, v));
    clone.insertBefore(bg, clone.firstChild);
    download("vibrational_spectra.svg", new XMLSerializer().serializeToString(clone), "image/svg+xml");
  }

  function exportCsv() {
    const v = state.view;
    if (!v || !v.series.length) return;
    const lines = [["wavenumber_cm-1", ...v.series.map((s) => s.ds.name)].map(csvCell).join(",")];
    v.grid.forEach((x, j) => lines.push([x.toFixed(2), ...v.series.map((s) => (s.env[j] / s.norm).toPrecision(6))].join(",")));
    download("broadened_spectra.csv", lines.join("\n"), "text/csv");
  }

  function exportShifts() {
    const data = shiftRows();
    if (!data || !data.rows.length) return;
    const head = [`${data.ref.name} (cm-1)`, "rel_I_%"];
    for (const o of data.others) head.push(`${o.name} (cm-1)`, `${o.name} shift`, `${o.name} rel_I_%`);
    const lines = [head.map(csvCell).join(",")];
    for (const r of data.rows) {
      const cells = [r.ref.f.toFixed(1), r.ref.rel.toFixed(1)];
      r.matches.forEach((mt) => cells.push(...(mt ? [mt.f.toFixed(1), (mt.f - r.ref.f).toFixed(1), mt.rel.toFixed(1)] : ["", "", ""])));
      lines.push(cells.join(","));
    }
    download("frequency_shifts.csv", lines.join("\n"), "text/csv");
  }

  // ---------- controls ----------
  function fitRange(redraw = true) {
    const all = state.datasets.filter((d) => d.visible).flatMap(effectivePeaks).map((p) => p.f);
    if (!all.length) return;
    const lo = Math.min(...all), hi = Math.max(...all);
    const pad = Math.max(50, 0.05 * (hi - lo), 4 * state.fwhm);
    state.xmin = Math.max(0, Math.floor((lo - pad) / 10) * 10);
    state.xmax = Math.ceil((hi + pad) / 10) * 10;
    $("xmin").value = state.xmin; $("xmax").value = state.xmax;
    if (redraw) update();
  }

  function update() { render(); renderShifts(); }

  function readFiles(files) {
    const errors = [];
    let pending = files.length;
    for (const file of files) {
      const reader = new FileReader();
      reader.onload = () => {
        try { addDataset(file.name, reader.result); } catch (err) { errors.push(`${file.name}: ${err.message}`); }
        if (--pending === 0) {
          renderDatasets(); update();
          if (errors.length) alert(errors.join("\n"));
        }
      };
      reader.readAsText(file);
    }
  }

  function bindNumber(id, key, after) {
    $(id).addEventListener("input", () => {
      const v = parseFloat($(id).value);
      if (Number.isFinite(v)) { state[key] = v; (after || update)(); }
    });
  }

  bindNumber("fwhm", "fwhm");
  bindNumber("xmin", "xmin");
  bindNumber("xmax", "xmax");
  bindNumber("laser", "laser");
  bindNumber("temp", "temp");
  bindNumber("window", "window", renderShifts);
  bindNumber("minrel", "minRel", renderShifts);

  document.querySelectorAll('input[name="shape"]').forEach((r) =>
    r.addEventListener("change", () => { state.shape = r.value; update(); }));
  for (const key of ["envelope", "sticks", "normalize", "stack", "reverse"]) {
    $(key).addEventListener("change", () => { state[key] = $(key).checked; render(); });
  }
  $("ref").addEventListener("change", () => { state.refId = Number($("ref").value); renderShifts(); });
  $("fit").addEventListener("click", () => fitRange());

  const drop = $("drop"), fileInput = $("file");
  fileInput.addEventListener("change", () => { if (fileInput.files.length) readFiles([...fileInput.files]); fileInput.value = ""; });
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } });
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) readFiles([...e.dataTransfer.files]); });

  $("paste-add").addEventListener("click", () => {
    const text = $("paste").value;
    if (!text.trim()) return;
    try {
      addDataset($("paste-name").value.trim(), text);
      $("paste").value = ""; $("paste-name").value = "";
      renderDatasets(); update();
    } catch (err) { alert(err.message); }
  });

  $("demo").addEventListener("click", () => {
    const free = "$vibrational spectrum\n#  mode  symmetry  wave number  IR intensity\n" +
      [[1, 405, 2.1], [2, 605, 4.0], [3, 653, 1.2], [4, 705, 38.0], [5, 750, 52.0], [6, 885, 0.4], [7, 945, 0.1],
       [8, 992, 4.9], [9, 1031, 7.3], [10, 1069, 5.1], [11, 1148, 2.7], [12, 1218, 0.6], [13, 1438, 26.0],
       [14, 1483, 3.6], [15, 1574, 9.8], [16, 1583, 14.2], [17, 3062, 13.0], [18, 3086, 21.0]]
        .map(([i, f, I]) => `${i}  a  ${f}.00  ${I}`).join("\n") + "\n$end";
    const ads = "wavenumber intensity\n" +
      [[412, 3.0], [622, 6.1], [655, 1.9], [701, 30.2], [754, 47.5], [889, 0.8], [960, 0.4], [1012, 9.8],
       [1037, 6.2], [1071, 8.3], [1151, 3.9], [1220, 2.5], [1448, 31.0], [1487, 6.4], [1580, 11.0],
       [1603, 33.5], [3071, 9.0], [3095, 17.5]].map(([f, I]) => `${f}.0, ${I}`).join("\n");
    try {
      addDataset("Free molecule (synthetic demo)", free);
      addDataset("Adsorbed (synthetic demo)", ads);
      renderDatasets(); fitRange();
    } catch (err) { alert(err.message); }
  });

  $("demo-empty").addEventListener("click", () => $("demo").click());
  if (location.hash === "#example") $("demo").click();

  $("dl-svg").addEventListener("click", exportSvg);
  $("dl-csv").addEventListener("click", exportCsv);
  $("dl-shifts").addEventListener("click", exportShifts);

  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 120); });
  new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", render);

  update();
})();
