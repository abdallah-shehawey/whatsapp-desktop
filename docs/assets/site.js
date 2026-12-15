/* whatsapp-desktop landing page.
 *
 * Everything version-shaped on this page is a placeholder until this script
 * replaces it with the newest GitHub release: the tag in the header, the
 * filenames in the install commands, and the four download cards. Without
 * JavaScript the cards still point at /releases/latest, which serves the same
 * set of files -- one click further along.
 */
(function () {
  "use strict";

  var REPO = "abdallah-shehawey/whatsapp-desktop";
  var API = "https://api.github.com/repos/" + REPO + "/releases/latest";
  var RELEASES = "https://github.com/" + REPO + "/releases";
  var CACHE_KEY = "wad:latest";
  var CACHE_MS = 30 * 60 * 1000;

  /* --------------------------------------------------------- utilities -- */

  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function humanSize(bytes) {
    if (!bytes) return "";
    var mb = bytes / 1048576;
    return mb >= 1 ? mb.toFixed(1) + " MB" : Math.round(bytes / 1024) + " KB";
  }

  function humanDate(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  }

  /* ------------------------------------------------- the latest release -- */

  function cached() {
    try {
      var raw = sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var box = JSON.parse(raw);
      return Date.now() - box.at < CACHE_MS ? box.data : null;
    } catch (e) { return null; }
  }

  function remember(data) {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data: data }));
    } catch (e) { /* private mode, or a full quota -- the page works without it */ }
  }

  function apply(release) {
    var tag = release.tag_name || "";
    var version = tag.replace(/^v/, "");
    var assets = release.assets || [];

    $$("[data-tag], [data-tag-pill]").forEach(function (el) { el.textContent = tag; });
    $$("[data-version]").forEach(function (el) { el.textContent = version; });
    $$("[data-release-link]").forEach(function (el) { el.href = RELEASES + "/tag/" + tag; });

    var when = humanDate(release.published_at);
    $$("[data-release-date]").forEach(function (el) {
      el.textContent = when ? ", published " + when : "";
    });
    $$("[data-release-meta]").forEach(function (el) {
      el.textContent = [tag, when && "released " + when, "x86_64",
                        "rpm, deb and a native Arch package"]
        .filter(Boolean).join(" · ");
    });

    /* One card per format. `data-match` is a filename suffix and `data-skip` a
       substring to reject, which is how the Arch card takes the client and not
       the debug package that shares its suffix. */
    $$("[data-assets] .dl").forEach(function (card) {
      var suffix = card.getAttribute("data-match");
      var skip = card.getAttribute("data-skip");
      var hit = null;

      for (var i = 0; i < assets.length; i++) {
        var name = assets[i].name;
        if (name.slice(-suffix.length) !== suffix) continue;
        if (skip && name.indexOf(skip) !== -1) continue;
        hit = assets[i];
        break;
      }
      if (!hit) return;

      card.href = hit.browser_download_url;
      var nameEl = card.querySelector("[data-name]");
      var sizeEl = card.querySelector("[data-size]");
      var sumEl = card.querySelector("[data-digest]");
      if (nameEl) nameEl.textContent = hit.name;
      if (sizeEl) sizeEl.textContent = humanSize(hit.size);
      if (sumEl && hit.digest) {
        sumEl.textContent = "sha256 " + hit.digest.replace(/^sha256:/, "").slice(0, 20) + "…";
        sumEl.title = hit.digest;
      }
    });

    var sums = assets.filter(function (a) { return a.name === "SHA256SUMS"; })[0];
    if (sums) {
      $$("[data-sums-link]").forEach(function (el) { el.href = sums.browser_download_url; });
      $$("[data-sums-url]").forEach(function (el) { el.textContent = sums.browser_download_url; });
    }
  }

  function loadRelease() {
    var hot = cached();
    if (hot) { apply(hot); return; }

    fetch(API, { headers: { Accept: "application/vnd.github+json" } })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (data) { remember(data); apply(data); })
      .catch(function () {
        /* Rate-limited, offline, or blocked. The static markup already points
           at /releases/latest, so leave it exactly as it is. */
        $$("[data-tag]").forEach(function (el) {
          if (el.textContent === "latest") el.textContent = "releases";
        });
      });
  }

  /* ------------------------------------------------------------- tabs --- */

  function initTabs() {
    $$('[role="tablist"]').forEach(function (list) {
      var tabs = $$('[role="tab"]', list);

      function select(tab) {
        tabs.forEach(function (t) {
          var on = t === tab;
          t.setAttribute("aria-selected", on ? "true" : "false");
          t.tabIndex = on ? 0 : -1;
          var panel = document.getElementById(t.getAttribute("aria-controls"));
          if (panel) panel.hidden = !on;
        });
      }

      tabs.forEach(function (tab, i) {
        tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;
        tab.addEventListener("click", function () { select(tab); });
        tab.addEventListener("keydown", function (e) {
          var step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          var next = tabs[(i + step + tabs.length) % tabs.length];
          select(next);
          next.focus();
        });
      });
    });
  }

  /* ------------------------------------------------------ copy buttons -- */

  var COPY_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<rect x="9" y="9" width="12" height="12" rx="2"/>' +
    '<path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
  var OK_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 13 4 4L19 7"/></svg>';

  function initCopy() {
    /* The hero terminal is a picture of a session, prompts and output and all;
       copying it would hand over junk. Skip it. */
    $$("pre:not(.term-body)").forEach(function (pre) {
      var wrap = document.createElement("div");
      wrap.className = "codewrap";
      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(pre);

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "copy";
      btn.innerHTML = COPY_ICON + "<span>Copy</span>";
      btn.setAttribute("aria-label", "Copy to clipboard");
      wrap.appendChild(btn);

      /* The room the button needs, measured rather than guessed: a reader whose
         browser forces a font of its own draws this label wider than any number
         written into the stylesheet, and the first line of the command then runs
         underneath it. */
      requestAnimationFrame(function () {
        var room = btn.offsetWidth;
        if (room) pre.style.paddingRight = (room + 20) + "px";
      });

      btn.addEventListener("click", function () {
        var text = (pre.textContent || "").replace(/\s+$/, "");
        var done = function (ok) {
          btn.className = "copy " + (ok ? "ok" : "err");
          btn.innerHTML = (ok ? OK_ICON : COPY_ICON) +
            "<span>" + (ok ? "Copied" : "Press Ctrl+C") + "</span>";
          setTimeout(function () {
            btn.className = "copy";
            btn.innerHTML = COPY_ICON + "<span>Copy</span>";
          }, 1600);
        };

        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(text).then(function () { done(true); },
                                                   function () { done(false); });
        } else {
          /* http:// and file:// have no clipboard API -- select the block so
             Ctrl+C still works. */
          var range = document.createRange();
          range.selectNodeContents(pre);
          var sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          done(false);
        }
      });
    });
  }

  /* -------------------------------------------------------- nav marker -- */

  /* The link of the last section whose top has passed 40% of the window, or
     the last one of all once the page can scroll no further: the Report
     section is too short to ever reach that line. Worked out from the scroll
     position rather than an IntersectionObserver band, which a jump of a
     whole page could fly over without reporting the section it landed in. */
  function initNavMarker() {
    var links = $$(".topnav a");
    var pairs = links.map(function (a) {
      return { link: a, section: document.getElementById(a.getAttribute("href").slice(1)) };
    }).filter(function (p) { return p.section; });
    if (!pairs.length) return;

    function mark() {
      var line = window.innerHeight * 0.4;
      var root = document.documentElement;
      var atEnd = window.scrollY + window.innerHeight >= root.scrollHeight - 2;
      var current = null;
      pairs.forEach(function (p) {
        if (p.section.getBoundingClientRect().top <= line) current = p;
      });
      if (atEnd) current = pairs[pairs.length - 1];
      pairs.forEach(function (p) { p.link.classList.toggle("on", p === current); });
    }
    window.addEventListener("scroll", mark, { passive: true });
    window.addEventListener("resize", mark);
    mark();
  }

  /* ------------------------------------------------------- top bar ---- */

  /* A hairline under the bar once the page has moved under it, and the menu
     that stands in for the section links on a narrow window. */
  function initBar() {
    var bar = document.querySelector(".topbar");
    var btn = document.querySelector(".menu-btn");
    var menu = document.getElementById("mnav");
    if (!bar) return;

    var onScroll = function () { bar.classList.toggle("scrolled", window.scrollY > 8); };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    if (!btn || !menu) return;
    function setOpen(open) {
      menu.hidden = !open;
      bar.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.setAttribute("aria-label", open ? "Close menu" : "Menu");
    }
    btn.addEventListener("click", function () { setOpen(menu.hidden); });
    $$("a", menu).forEach(function (a) {
      a.addEventListener("click", function () { setOpen(false); });
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !menu.hidden) { setOpen(false); btn.focus(); }
    });
    /* Widened past the point where the links fit in the bar again. */
    window.matchMedia("(min-width: 1121px)").addEventListener("change", function (q) {
      if (q.matches) setOpen(false);
    });
  }

  /* ------------------------------------------------------ to the top --- */

  /* The brand and "Back to top" glide to the top of the page. The header a
     #top link aims at is sticky, so it went nowhere, and the brand's "./"
     reloaded the page instead of scrolling. */
  function initTop() {
    var still = window.matchMedia("(prefers-reduced-motion: reduce)");
    $$("[data-top]").forEach(function (a) {
      a.addEventListener("click", function (e) {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: still.matches ? "auto" : "smooth" });
        if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      });
    });
  }

  /* --------------------------------------------------------------- go --- */

  $$("[data-year]").forEach(function (el) {
    el.textContent = String(new Date().getFullYear());
  });
  initTop();
  initBar();
  initTabs();
  initCopy();
  initNavMarker();
  loadRelease();
})();
