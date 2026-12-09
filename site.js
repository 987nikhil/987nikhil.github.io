/* Shared behaviour for every page: theme, mobile menu, search palette, toggles, copy, filters. */
(function () {
  "use strict";
  var body = document.body;
  var ROOT = body.dataset.root || "";
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };

  /* ---- theme ---- */
  function toggleTheme() {
    var root = document.documentElement;
    var dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("theme", root.dataset.theme); } catch (e) {}
    themeMedia();
  }
  function isDark() {
    var r = document.documentElement;
    return r.dataset.theme ? r.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  }
  /* videos with data-dark="<stem>" have a version rendered on the dark page colour (<stem>.mp4 / .jpg) */
  function themeMedia() {
    var dark = isDark();
    $$("video[data-dark]").forEach(function (v) {
      var s = v.querySelector("source");
      if (!v.dataset.light) v.dataset.light = s.getAttribute("src").replace(/\.mp4$/, "");
      var stem = dark ? v.dataset.dark : v.dataset.light;
      v.classList.toggle("is-dark-variant", dark);
      if (s.getAttribute("src") === stem + ".mp4") return;
      var playing = !v.paused;
      s.setAttribute("src", stem + ".mp4"); v.poster = stem + ".jpg"; v.load();
      if (playing) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
    });
  }
  themeMedia();
  if (window.matchMedia) {
    var mq = matchMedia("(prefers-color-scheme: dark)");
    if (mq.addEventListener) mq.addEventListener("change", themeMedia);
  }
  var tb = $("#theme-btn");
  if (tb) tb.addEventListener("click", toggleTheme);

  /* ---- active nav + mobile menu ---- */
  var page = body.dataset.page;
  $$(".nav a").forEach(function (a) { if (a.dataset.nav === page) a.setAttribute("aria-current", "page"); });
  var head = $(".site-head"), mb = $("#menu-btn");
  if (mb) mb.addEventListener("click", function () {
    var open = head.classList.toggle("open");
    mb.setAttribute("aria-expanded", open);
  });

  /* ---- toast ---- */
  var toastEl;
  function toast(msg) {
    if (!toastEl) { toastEl = document.createElement("div"); toastEl.className = "toast"; toastEl.setAttribute("role", "status"); body.appendChild(toastEl); }
    toastEl.textContent = msg;
    toastEl.classList.add("on");
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { toastEl.classList.remove("on"); }, 1600);
  }
  function copy(text, msg) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
      function () { toast(msg || "Copied"); },
      function () { toast("Copy failed: select the text instead"); });
  }

  /* ---- toggles and copy buttons ---- */
  document.addEventListener("click", function (e) {
    var t = e.target.closest("[data-toggle]");
    if (t) {
      var panel = document.getElementById(t.dataset.toggle);
      var show = panel.hidden;
      panel.hidden = !show;
      t.setAttribute("aria-expanded", show);
      return;
    }
    var c = e.target.closest("[data-copy]");
    if (c) {
      var src = document.getElementById(c.dataset.copy);
      copy(src ? src.textContent.trim() : c.dataset.copy, c.dataset.msg || "Copied");
      return;
    }
    if (e.target.closest("[data-bib-export]")) {
      var entries = $$(".bib pre").map(function (p) { return p.textContent.trim(); });
      var blob = new Blob([entries.join("\n\n") + "\n"], { type: "application/x-bibtex" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "nikhil_kumar_publications.bib";
      body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      toast(entries.length + " BibTeX entries downloaded");
      return;
    }
    if (e.target.closest("[data-print]")) window.print();
  });

  /* ---- talk videos: a "Watch here" button per YouTube link; nothing loads from YouTube until it is clicked,
         and then only from the no-cookie domain ---- */
  $$("[data-item] a[href*='youtu']").forEach(function (a) {
    var m = a.href.match(/(?:youtu\.be\/|[?&]v=)([\w-]{11})/);
    if (!m) return;
    var id = m[1], item = a.closest("[data-item]");
    var b = document.createElement("button");
    b.type = "button"; b.className = "watch";
    b.innerHTML = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>Watch here';
    b.setAttribute("aria-expanded", "false");
    b.addEventListener("click", function () {
      var box = item.querySelector(".yt");
      if (box) { box.remove(); b.setAttribute("aria-expanded", "false"); b.lastChild.textContent = "Watch here"; return; }
      box = document.createElement("div"); box.className = "yt";
      var f = document.createElement("iframe");
      f.src = "https://www.youtube-nocookie.com/embed/" + id + "?autoplay=1&rel=0";
      f.title = (item.querySelector("strong") || a).textContent.trim() + " (video)";
      f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen"; f.allowFullscreen = true;
      f.referrerPolicy = "strict-origin-when-cross-origin";
      box.appendChild(f);
      var note = document.createElement("p"); note.className = "yt-note";
      note.innerHTML = 'Played from youtube-nocookie.com. <a href="' + a.href + '">Open on YouTube</a>';
      box.appendChild(note);
      item.appendChild(box);
      b.setAttribute("aria-expanded", "true"); b.lastChild.textContent = "Close video";
    });
    (item.querySelector(".what") || item).appendChild(b);
  });

  /* ---- list filters (publications, talks) ---- */
  $$("[data-filter]").forEach(function (box) {
    var list = document.getElementById(box.dataset.filter);
    var input = $(".filter", box), chips = $$(".chip", box), count = $(".count", box), empty = $(".empty", list.parentNode);
    var items = $$("[data-item]", list);
    var kind = "all";
    function apply() {
      var q = (input ? input.value : "").toLowerCase().trim().split(/\s+/).filter(Boolean);
      var n = 0;
      items.forEach(function (it) {
        var text = it.textContent.toLowerCase();
        var ok = (kind === "all" || (it.dataset.kind || "").split(" ").indexOf(kind) >= 0) && q.every(function (w) { return text.indexOf(w) >= 0; });
        it.hidden = !ok;
        if (ok) n++;
      });
      $$("[data-group]", list).forEach(function (g) { g.hidden = !$$("[data-item]", g).some(function (it) { return !it.hidden; }); });
      if (count) count.textContent = n + " of " + items.length;
      if (empty) empty.style.display = n ? "none" : "block";
    }
    if (input) input.addEventListener("input", apply);
    chips.forEach(function (c) {
      c.addEventListener("click", function () {
        kind = c.dataset.kind;
        chips.forEach(function (o) { o.setAttribute("aria-pressed", o === c); });
        apply();
      });
    });
    apply();
  });

  /* ---- search palette ---- */
  var PAGES = ["", "research/", "research/four-zones.html", "publications/", "talks/", "cv/", "tools/", "tools/cluster.html", "tools/vibrational.html", "notes/", "notes/molecule-movies.html", "notes/webgl-spheres.html"];
  var ACTIONS = [
    { t: "Copy email address", d: "nikhil.kumar@uni-jena.de", run: function () { copy("nikhil.kumar@uni-jena.de", "Email copied"); } },
    { t: "Switch light / dark theme", d: "Theme", run: toggleTheme },
    { t: "Print or save the CV as PDF", d: "CV", run: function () { location.href = ROOT + "cv/#print"; } }
  ];
  var index = null, dlg, input, list, sel = 0, shown = [];

  function clean(s) { return s.replace(/\s+/g, " ").trim(); }
  function buildIndex() {
    if (index) return Promise.resolve(index);
    return Promise.all(PAGES.map(function (p) {
      return fetch(ROOT + p).then(function (r) { return r.ok ? r.text() : ""; }).catch(function () { return ""; }).then(function (html) {
        if (!html) return [];
        var doc = new DOMParser().parseFromString(html, "text/html");
        var title = clean((doc.title || p).replace(/\s*·\s*Nikhil Kumar.*$/, "").replace(/^Nikhil Kumar\s*·\s*/, "")) || "Home";
        if (!p) title = "About";
        var out = [{ page: title, t: title, d: (doc.querySelector('meta[name="description"]') || {}).content || "", url: ROOT + p, w: 3 }];
        var seen = {};
        $$("main h2, main h3, main .pub .title, main .timeline li, main .news li, main dt, main .teasers .t", doc).forEach(function (el) {
          if (el.closest("[data-noindex]")) return;
          var text = clean(el.textContent);
          if (!text || text.length < 3 || seen[text]) return;
          seen[text] = 1;
          var anc = el.closest("[id]");
          if (anc && anc.tagName === "MAIN") anc = null;
          var d = "";
          if (el.matches("h2, h3")) {
            for (var nx = el.nextElementSibling; nx && !d; nx = nx.nextElementSibling) d = clean(nx.textContent);
          } else {
            var ctx = el.closest(".pub, li, .entry");
            if (ctx && ctx !== el) d = clean(ctx.textContent).replace(text, "").trim();
          }
          out.push({ page: title, t: text.length > 140 ? text.slice(0, 140) + "…" : text, d: d.slice(0, 160), url: ROOT + p + (anc ? "#" + anc.id : ""), w: el.matches("h2, h3") ? 2 : 1 });
        });
        return out;
      });
    })).then(function (all) { index = [].concat.apply([], all); return index; });
  }

  function esc(s) { return s.replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function hl(s, words) {
    var h = esc(s);
    words.forEach(function (w) { if (w.length > 1) h = h.replace(new RegExp("(" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig"), "<mark>$1</mark>"); });
    return h;
  }

  function render() {
    var q = input.value.toLowerCase().trim();
    var words = q.split(/\s+/).filter(Boolean);
    var res = [];
    ACTIONS.forEach(function (a) {
      if (!words.length || words.every(function (w) { return (a.t + " " + a.d).toLowerCase().indexOf(w) >= 0; })) res.push({ page: "Actions", t: a.t, d: a.d, run: a.run, s: 0 });
    });
    if (words.length && index) {
      index.forEach(function (e) {
        var hay = (e.t + " " + e.d + " " + e.page).toLowerCase();
        if (!words.every(function (w) { return hay.indexOf(w) >= 0; })) return;
        var tl = e.t.toLowerCase();
        var s = e.w + words.reduce(function (a, w) { return a + (tl.indexOf(w) >= 0 ? 3 : 0) + (tl.indexOf(w) === 0 ? 2 : 0); }, 0);
        res.push({ page: e.page, t: e.t, d: e.d, url: e.url, s: s });
      });
    } else if (!words.length && index) {
      index.filter(function (e) { return e.w === 3; }).forEach(function (e) { res.push({ page: "Pages", t: e.t, d: e.d, url: e.url, s: 0 }); });
    }
    var acts = res.filter(function (r) { return r.run; });
    var rest = res.filter(function (r) { return !r.run; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 40);
    var groups = {};
    rest.forEach(function (r) { (groups[r.page] = groups[r.page] || []).push(r); });
    shown = [];
    var html = "";
    Object.keys(groups).forEach(function (g) {
      html += '<li class="grp">' + esc(g) + "</li>";
      groups[g].forEach(function (r) { shown.push(r); html += item(r, shown.length - 1, words); });
    });
    if (acts.length) {
      html += '<li class="grp">Actions</li>';
      acts.forEach(function (r) { shown.push(r); html += item(r, shown.length - 1, words); });
    }
    if (!shown.length) html = '<li class="grp">' + (index ? "Nothing found" : "Loading…") + "</li>";
    list.innerHTML = html;
    sel = 0;
    mark();
  }
  function item(r, i, words) {
    return '<li><a href="' + esc(r.url || "#") + '" data-i="' + i + '"><span class="r1">' + hl(r.t, words) + "</span>" +
      (r.d ? '<span class="r2">' + hl(r.d, words) + "</span>" : "") + "</a></li>";
  }
  function mark() {
    $$("a", list).forEach(function (a) { a.classList.toggle("on", +a.dataset.i === sel); });
    var on = $("a.on", list);
    if (on) on.scrollIntoView({ block: "nearest" });
  }
  function choose(i, e) {
    var r = shown[i];
    if (!r) return;
    if (r.run) { if (e) e.preventDefault(); dlg.close(); r.run(); }
    else if (e && e.type === "click") { dlg.close(); }
    else { dlg.close(); location.href = r.url; }
  }

  function openSearch() {
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.className = "search";
      dlg.setAttribute("aria-label", "Search this site");
      dlg.innerHTML = '<div class="search-top"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
        '<input type="text" placeholder="Search papers, talks, tools, pages…" aria-label="Search" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></div>' +
        '<ul class="results" role="listbox"></ul><div class="search-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>';
      body.appendChild(dlg);
      input = $("input", dlg);
      list = $(".results", dlg);
      input.addEventListener("input", render);
      input.addEventListener("keydown", function (e) {
        if (e.key === "ArrowDown") { sel = Math.min(sel + 1, shown.length - 1); mark(); e.preventDefault(); }
        else if (e.key === "ArrowUp") { sel = Math.max(sel - 1, 0); mark(); e.preventDefault(); }
        else if (e.key === "Enter") { choose(sel, null); e.preventDefault(); }
      });
      list.addEventListener("click", function (e) { var a = e.target.closest("a[data-i]"); if (a) choose(+a.dataset.i, e); });
      dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });
    }
    dlg.showModal();
    input.value = "";
    render();
    input.focus();
    buildIndex().then(function () { if (dlg.open) render(); });
  }
  var sb = $("#search-btn");
  if (sb) sb.addEventListener("click", openSearch);
  document.addEventListener("keydown", function (e) {
    var typing = /INPUT|TEXTAREA|SELECT/.test((e.target.tagName || "")) || e.target.isContentEditable;
    if ((e.key === "k" || e.key === "K") && (e.ctrlKey || e.metaKey)) { e.preventDefault(); openSearch(); }
    else if (e.key === "/" && !typing) { e.preventDefault(); openSearch(); }
  });

  /* ---- research movies: play only while on screen; pause button (always shown with reduced motion) ---- */
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.querySelectorAll(".film video, .reel video, .pub-thumb video, .lost video").forEach(function (v) {
    var btn = v.parentNode.querySelector(".film-toggle");
    var held = false;                              // paused by the user
    if (reduceMotion && btn) btn.classList.add("shown");
    function sync() {
      if (!btn) return;
      btn.dataset.state = v.paused ? "paused" : "playing";
      var de = document.documentElement.lang === "de";
      btn.setAttribute("aria-label", v.paused ? (de ? "Animation abspielen" : "Play animation") : (de ? "Animation anhalten" : "Pause animation"));
    }
    function play() { if (v.closest(".is-3d")) return; var p = v.play(); if (p && p.catch) p.catch(function () {}); }
    v.addEventListener("play", sync); v.addEventListener("pause", sync); sync();
    if (btn) btn.addEventListener("click", function () {
      if (v.paused) { held = false; play(); } else { held = true; v.pause(); }
    });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { if (en.isIntersecting) { if (!held) play(); } else if (!v.paused) v.pause(); });
      }, { threshold: 0.3 }).observe(v);
    } else if (!held) play();
  });

  if (location.hash === "#print") setTimeout(function () { window.print(); }, 400);
})();
