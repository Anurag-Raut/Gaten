/* Gaten website — shared behaviour: theme toggle, circle-to-look-up, workflow clips. */
(function () {
  "use strict";

  var STORAGE_KEY = "gaten-theme";

  /* Theme toggle ---------------------------------------------------------- */

  var root = document.documentElement;
  var themeToggle = document.querySelector("[data-theme-toggle]");
  var themeLabel = themeToggle ? themeToggle.querySelector(".theme-toggle-label") : null;

  function systemPrefersDark() {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function currentTheme() {
    var attr = root.getAttribute("data-theme");
    if (attr === "dark" || attr === "light") return attr;
    return systemPrefersDark() ? "dark" : "light";
  }

  function syncThemeToggle() {
    if (!themeToggle) return;
    var isDark = currentTheme() === "dark";
    if (themeLabel) themeLabel.textContent = isDark ? "Light" : "Dark";
    themeToggle.setAttribute(
      "aria-label",
      isDark ? "Switch to light theme" : "Switch to dark theme"
    );
  }

  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      var next = currentTheme() === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch (err) {
        /* Storage can be unavailable (private mode); theme still switches. */
      }
      syncThemeToggle();
    });

    if (window.matchMedia) {
      var media = window.matchMedia("(prefers-color-scheme: dark)");
      var onSystemChange = function () {
        if (!root.getAttribute("data-theme")) syncThemeToggle();
      };
      if (media.addEventListener) media.addEventListener("change", onSystemChange);
      else if (media.addListener) media.addListener(onSystemChange);
    }

    syncThemeToggle();
  }

  /* Circle to look up ------------------------------------------------------ */

  // word: [reading, part of speech, meaning, note]
  var WORDS = {
    "待つ": ["まつ", "Godan verb", "to wait", "待って is the te-form, used here as “wait!”"],
    "まだ": ["まだ", "Adverb", "still; not yet", ""],
    "終わる": ["おわる", "Godan verb", "to end, to finish", "終わってない: is not over"],
    "ドキッ": ["どきっ", "Adverb, sound effect", "with a start", "A heart that skips a beat"],
    "夕焼け": ["ゆうやけ", "Noun", "sunset glow", ""],
    "帰り道": ["かえりみち", "Noun", "the way home", ""]
  };
  var SVG_NS = "http://www.w3.org/2000/svg";
  var added = new Set();

  function el(tag, className, text, lang) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    if (lang) node.lang = lang;
    return node;
  }

  function addButton(word) {
    var button = el("button", "btn btn-primary");
    button.type = "button";
    button.dataset.add = word;
    paintAddButton(button);
    return button;
  }

  function paintAddButton(button) {
    var on = added.has(button.dataset.add);
    button.textContent = on ? "Added" : "Add to Anki";
    button.setAttribute("aria-label", (on ? "Added: " : "Add to Anki: ") + button.dataset.add);
    button.setAttribute("aria-pressed", String(on));
  }

  function fillSheet(slot, word, animate) {
    var entry = WORDS[word];
    var sheet = el("div", animate ? "sheet pop" : "sheet");
    sheet.append(
      el("p", "head", word, "ja"),
      el("p", "read", entry[0], "ja"),
      el("p", "pos", entry[1]),
      el("p", "mean", entry[2])
    );
    if (entry[3]) sheet.append(el("p", "note", entry[3]));
    sheet.append(addButton(word));
    slot.replaceChildren(sheet);
  }

  document.addEventListener("click", function (event) {
    var button = event.target.closest("[data-add]");
    if (!button) return;
    var word = button.dataset.add;
    if (!added.delete(word)) added.add(word);
    document.querySelectorAll('[data-add="' + word + '"]').forEach(paintAddButton);
  });

  // One quadratic per point through the segment midpoints, as the app smooths its own trail.
  function smooth(points) {
    var d = "M" + points[0].x + " " + points[0].y;
    for (var i = 1; i < points.length - 1; i++) {
      d += "Q" + points[i].x + " " + points[i].y + " " + (points[i].x + points[i + 1].x) / 2 + " " + (points[i].y + points[i + 1].y) / 2;
    }
    return d;
  }

  // A slightly open, tilted loop around a word, for taps and keyboard use.
  function loopAround(box, fontSize) {
    var rx = box.width / 2 + fontSize * 0.24;
    var ry = box.height / 2 + fontSize * 0.2;
    var points = [];
    for (var i = 0; i <= 44; i++) {
      var t = i / 44;
      var angle = -2 + t * (Math.PI * 2 + 0.45);
      var grow = 0.97 + t * 0.09;
      var x = rx * grow * Math.cos(angle);
      var y = ry * grow * Math.sin(angle);
      points.push({ x: box.x + box.width / 2 + x + y * 0.06, y: box.y + box.height / 2 + y - x * 0.06 });
    }
    return points;
  }

  function inside(polygon, x, y) {
    var hit = false;
    for (var i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      var a = polygon[i];
      var b = polygon[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  }

  /*
   * Wires one circling surface: a mouse or pen draws a freehand loop, a tap or Enter draws one for
   * you. Either way the word inside is looked up into the section's sheet.
   * Touch only taps, so a finger can still scroll the page.
   */
  function setUpInk(ink) {
    var page = ink.closest("[data-page]");
    var slot = page.querySelector("[data-sheet]");
    var words = Array.from(ink.querySelectorAll("[data-w]"));
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "loop");
    svg.setAttribute("aria-hidden", "true");
    var paths = ["key", "core"].map(function (name) {
      var path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("class", name);
      path.setAttribute("pathLength", "1");
      svg.append(path);
      return path;
    });
    ink.append(svg);
    var active = null;
    var trail = null;
    var dragged = false;

    function boxOf(node) {
      var rect = node.getBoundingClientRect();
      var origin = ink.getBoundingClientRect();
      return { x: rect.x - origin.x, y: rect.y - origin.y, width: rect.width, height: rect.height };
    }

    function draw(points, mode) {
      svg.setAttribute("class", "loop " + mode);
      var d = smooth(points);
      paths.forEach(function (path) { path.setAttribute("d", d); });
    }

    function drawAround(node, animate) {
      svg.setAttribute("class", "loop");
      void svg.getBoundingClientRect(); // restart the draw animation
      draw(loopAround(boxOf(node), parseFloat(getComputedStyle(node).fontSize)), animate ? "auto" : "");
    }

    function lookUp(node, animate) {
      active = node;
      words.forEach(function (word) { word.setAttribute("aria-pressed", String(word === node)); });
      if (slot) fillSheet(slot, node.dataset.w, animate);
    }

    function choose(node) {
      lookUp(node, true);
      drawAround(node, true);
    }

    words.forEach(function (word) {
      word.tabIndex = 0;
      word.setAttribute("role", "button");
      word.setAttribute("aria-pressed", "false");
      word.addEventListener("click", function () {
        if (!dragged) choose(word);
      });
      word.addEventListener("keydown", function (event) {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        choose(word);
      });
    });

    ink.addEventListener("pointerdown", function (event) {
      dragged = false;
      if (event.pointerType === "touch" || event.button !== 0 || event.target.closest(".sheet, button")) return;
      trail = [];
    });

    window.addEventListener("pointermove", function (event) {
      if (!trail) return;
      var origin = ink.getBoundingClientRect();
      trail.push({ x: event.clientX - origin.x, y: event.clientY - origin.y });
      var first = trail[0];
      var last = trail[trail.length - 1];
      if (Math.hypot(last.x - first.x, last.y - first.y) > 8) dragged = true;
      if (dragged) draw(trail, "");
    });

    function endTrail() {
      if (!trail) return;
      var loop = trail;
      trail = null;
      if (!dragged) return;
      var middle = {
        x: loop.reduce(function (sum, p) { return sum + p.x; }, 0) / loop.length,
        y: loop.reduce(function (sum, p) { return sum + p.y; }, 0) / loop.length
      };
      var best = null;
      var bestDistance = Infinity;
      words.forEach(function (word) {
        var box = boxOf(word);
        var x = box.x + box.width / 2;
        var y = box.y + box.height / 2;
        var distance = Math.hypot(x - middle.x, y - middle.y);
        if (inside(loop, x, y) && distance < bestDistance) {
          best = word;
          bestDistance = distance;
        }
      });
      if (best) {
        lookUp(best, true);
        return;
      }
      svg.setAttribute("class", "loop miss");
      setTimeout(function () {
        if (!trail && active && svg.classList.contains("miss")) drawAround(active, false);
      }, 700);
    }
    window.addEventListener("pointerup", endTrail);
    window.addEventListener("pointercancel", endTrail);

    // Start with one word looked up; its loop draws itself when the section comes into view.
    var start = words.find(function (word) { return slot && word.dataset.w === slot.dataset.sheet; }) || words[0];
    lookUp(start, false);
    var seen = false;
    new IntersectionObserver(function (entries, observer) {
      if (!entries[0].isIntersecting) return;
      observer.disconnect();
      document.fonts.ready.then(function () {
        seen = true;
        drawAround(active, true);
      });
    }, { threshold: 0.4 }).observe(start);

    var width = ink.clientWidth;
    new ResizeObserver(function () {
      if (!seen || ink.clientWidth === width) return;
      width = ink.clientWidth;
      drawAround(active, false);
    }).observe(ink);
  }

  document.querySelectorAll("[data-ink]").forEach(setUpInk);

  /* Workflow clips --------------------------------------------------------- */

  var calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /*
   * Wires one workflow: its clip plays while it is on screen, the step being shown is highlighted,
   * and choosing a step jumps the clip to it. A clip the visitor paused stays paused.
   */
  function setUpFlow(flow) {
    var video = flow.querySelector("video");
    var toggle = flow.querySelector("[data-toggle]");
    var steps = Array.from(flow.querySelectorAll("[data-t]"));
    var link = document.querySelector('.flow-nav a[href="#' + flow.id + '"]');
    var stopped = calm;

    function play() {
      video.play().catch(function () { /* Autoplay is blocked: the Play button still works. */ });
    }

    function markStep() {
      var now = steps.filter(function (step) { return video.currentTime >= Number(step.dataset.t); }).pop();
      steps.forEach(function (step) {
        if (step === now) step.setAttribute("aria-current", "step");
        else step.removeAttribute("aria-current");
      });
    }

    video.controls = false;
    video.muted = true;
    toggle.hidden = false;
    video.addEventListener("timeupdate", markStep);
    video.addEventListener("play", function () { toggle.textContent = "Pause"; });
    video.addEventListener("pause", function () { toggle.textContent = "Play"; });
    toggle.addEventListener("click", function () {
      stopped = !video.paused;
      if (stopped) video.pause();
      else play();
    });
    steps.forEach(function (step) {
      step.addEventListener("click", function () {
        stopped = false;
        video.currentTime = Number(step.dataset.t) + 0.05;
        play();
      });
    });

    new IntersectionObserver(function (entries) {
      if (!entries[0].isIntersecting) video.pause();
      else if (!stopped) play();
    }, { threshold: 0.5 }).observe(video);

    // The workflow crossing the middle of the window is the current one in the pinned bar.
    new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }, { rootMargin: "-50% 0px -50% 0px" }).observe(flow);
  }

  document.querySelectorAll("[data-flow]").forEach(setUpFlow);
})();
