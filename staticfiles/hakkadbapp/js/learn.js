// Page « Apprendre » (learn.html, learning.py) : l'accueil par thèmes, puis une
// leçon, une révision ou un jeu, une étape à la fois. Le choix des mots, les
// questions et la notation sont dans LessonPlan.js.
(function () {
  "use strict";

  const root = document.getElementById("learn");
  if (!root) return;
  const STORE = "hakka-apprendre-v1";
  let plan = null;
  let progress = readProgress();

  // -- Progression (dans ce navigateur) -------------------------------------
  function readProgress() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE));
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch (e) { return {}; }
  }
  function saveProgress() {
    try { localStorage.setItem(STORE, JSON.stringify(progress)); } catch (e) { /* navigation privée */ }
  }

  // -- Petits outils ----------------------------------------------------------
  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }
  function button(className, onClick, ...children) {
    const node = el("button", className, ...children);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  /** Les caractères, dans l'écriture choisie en haut de page (base.html échange .simp et .trad). */
  function hanzi(word) {
    const trad = document.getElementById("toggle-hanzi")?.getAttribute("aria-pressed") === "true";
    const simple = el("span", trad ? "simp hidden" : "simp", word.simp);
    const full = el("span", trad ? "trad" : "trad hidden", word.trad);
    return el("span", "hanzi hanzi-block", simple, full);
  }
  function pinyin(word) {
    const node = el("span", "ap-pinyin");
    node.innerHTML = word.pinyin; // fait par le serveur (romanization.py)
    return node;
  }
  const sounds = new WeakMap(); // le son de chaque mot affiché (voir « Un clic sur un mot »)
  function hakka(word) {
    const node = el("span", "ap-hakka", hanzi(word), pinyin(word));
    if (word.sound) {
      sounds.set(node, word.sound);
      node.classList.add("has-sound");
    }
    return node;
  }
  // Un seul son à la fois ; il s'arrête quand on change d'étape.
  const player = new Audio();
  /** Joue `url`. Rend une promesse : false si le son n'a pas pu être chargé. */
  function play(url) {
    if (!url) return Promise.resolve(true);
    player.src = url;
    return player.play().then(() => true, (e) => e.name === "NotAllowedError" || e.name === "AbortError");
  }
  function speaker(url, className = "ap-speaker") {
    if (!url) return null;
    const node = button(className, () => play(url), "🔊");
    node.setAttribute("aria-label", "Écouter");
    return node;
  }
  function picture(url, className) {
    if (!url) return null;
    const img = el("img", className);
    img.src = url;
    img.alt = "";
    img.addEventListener("error", () => img.remove());
    return img;
  }
  function plural(n, one, many) { return `${n} ${n > 1 ? many : one}`; }
  function show(...nodes) {
    player.pause();
    root.replaceChildren(...nodes);
    window.scrollTo({ top: 0 });
  }

  // -- Accueil ----------------------------------------------------------------
  function home() {
    const today = LessonPlan.today();
    const due = plan.due(progress, today).length;
    const seen = plan.words.filter((w) => progress[w.id]).length;
    if (!plan.words.length) {
      show(el("p", "ap-empty", "Le lexique est vide pour l'instant : il n'y a pas encore de leçon."));
      return;
    }
    const review = el("section", "ap-review",
      el("div", "", el("h2", "", seen ? plural(seen, "mot étudié", "mots étudiés") : "Bienvenue !"),
        el("p", "", due ? plural(due, "mot à revoir aujourd'hui.", "mots à revoir aujourd'hui.")
          : seen ? "Rien à revoir aujourd'hui : place aux mots nouveaux."
            : "Choisissez un thème : cinq mots nouveaux par leçon.")),
      due ? button("ap-main", () => start("Révision", plan.review(progress, today)), "Réviser") : null);

    const list = el("ul", "ap-themes");
    for (const theme of plan.themes(progress)) {
      const bar = el("span", "ap-bar", el("span", ""));
      bar.firstChild.style.width = `${Math.round((100 * theme.seen) / theme.total)}%`;
      const lesson = button("ap-lesson", () => start(theme.name, plan.lesson(theme.name, progress)),
        picture(theme.image, "ap-theme-image") || el("span", "ap-theme-image ap-theme-mark hanzi", "客"),
        el("span", "ap-theme-text", el("strong", "", theme.name), bar,
          el("small", "", `${theme.seen} / ${plural(theme.total, "mot", "mots")}`)));
      const games = el("div", "ap-games",
        theme.pairs ? button("", () => start(`Paires : ${theme.name}`, [{ type: "pairs", words: plan.pairs(theme.name, 6) }]), "Paires") : null,
        theme.sentences ? button("", () => start(`Phrases : ${theme.name}`, plan.sentenceSteps(theme.name, 5)), "Phrases") : null);
      list.append(el("li", "", lesson, games.childElementCount ? games : null));
    }
    show(review, el("h2", "ap-title", "Les thèmes"), list,
      el("p", "ap-note", "Votre progression est gardée sur cet appareil, dans ce navigateur."));
  }

  // -- Une leçon ----------------------------------------------------------------
  let run = null;

  function start(title, steps) {
    run = new LessonRun(steps);
    run.title = title;
    history.pushState({ lesson: true }, "");
    step();
  }
  function quit() { history.back(); } // popstate ramène à l'accueil
  window.addEventListener("popstate", () => { if (plan) { run = null; home(); } });

  function next(ok) {
    const graded = run.answer(ok);
    if (graded) {
      progress = LessonPlan.grade(progress, graded.id, graded.ok, LessonPlan.today());
      saveProgress();
    }
    step();
  }

  function step() {
    if (!run.step) { finish(); return; }
    const bar = el("div", "ap-bar ap-run-bar", el("span", ""));
    bar.firstChild.style.width = `${Math.round((100 * run.done) / run.total)}%`;
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", "Avancement");
    bar.setAttribute("aria-valuenow", String(run.done));
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", String(run.total));
    const quitButton = button("ap-quit", quit, "✕");
    quitButton.setAttribute("aria-label", "Quitter la leçon");
    const body = el("section", "ap-step");
    const foot = el("div", "ap-foot");
    foot.setAttribute("aria-live", "polite");
    show(el("div", "ap-run-head", quitButton, bar), body, foot);
    ({ discover, choice, pairs, sentence })[run.step.type](run.step, body, foot);
    const heading = body.querySelector("h2");
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }

  function proceed(foot, ok, className, ...message) {
    const go = button("ap-main", () => next(ok), "Continuer");
    foot.className = `ap-foot ${className}`;
    foot.replaceChildren(el("div", "ap-message", ...message), go);
    go.focus({ preventScroll: true });
    foot.scrollIntoView({ block: "nearest" });
  }

  function discover({ word }, body, foot) {
    body.append(el("h2", "", "Nouveau mot"),
      el("div", "ap-card", picture(word.image, "ap-image"), hakka(word), el("p", "ap-french", word.french), speaker(word.sound)));
    foot.append(button("ap-main", () => next(true), "Continuer"));
    play(word.sound);
  }

  function choice({ word, choices, ask }, body, foot) {
    const toFrench = ask !== "hakka";
    const card = el("div", "ap-card");
    if (ask === "listen") {
      // Sans son (réseau, appareil muet), le mot s'affiche : la question reste faisable.
      const reveal = button("ap-link", () => reveal.replaceWith(hakka(word)), "Afficher le mot");
      card.append(speaker(word.sound, "ap-speaker is-big"), reveal);
      play(word.sound).then((ok) => { if (!ok && reveal.isConnected) reveal.click(); });
    } else if (toFrench) {
      card.append(hakka(word), speaker(word.sound) || "");
    } else {
      card.append(picture(word.image, "ap-image") || "", el("p", "ap-french", word.french));
    }
    body.append(el("h2", "", ask === "listen" ? "Écoutez : que veut dire ce mot ?"
      : toFrench ? "Que veut dire ce mot ?" : "Comment dit-on en hakka ?"), card);
    const list = el("div", "ap-choices");
    choices.forEach((option, i) => {
      const pick = button("ap-choice", () => {
        const ok = option === word;
        [...list.children].forEach((b, j) => {
          b.disabled = true;
          if (choices[j] === word) b.classList.add("is-right");
        });
        if (!ok) pick.classList.add("is-wrong");
        play(word.sound);
        proceed(foot, ok, ok ? "is-right" : "is-wrong",
          el("strong", "", ok ? "Bravo !" : "Pas tout à fait."), hakka(word), el("span", "", word.french), speaker(word.sound));
      }, el("kbd", "", String(i + 1)), toFrench ? el("span", "", option.french) : hakka(option));
      list.append(pick);
    });
    body.append(list);
  }

  function pairs({ words }, body, foot) {
    let picked = null;
    let left = words.length;
    const card = (word, side, content) => {
      const node = button("ap-choice ap-pair", () => {
        if (!picked || picked.side === side) {
          picked?.node.classList.remove("is-picked");
          picked?.node.setAttribute("aria-pressed", "false");
          picked = picked?.node === node ? null : { word, side, node };
          node.classList.toggle("is-picked", !!picked);
          node.setAttribute("aria-pressed", String(!!picked));
          return;
        }
        const both = [picked.node, node];
        const ok = picked.word === word;
        picked = null;
        both.forEach((n) => { n.classList.remove("is-picked"); n.setAttribute("aria-pressed", "false"); });
        if (!ok) {
          both.forEach((n) => n.classList.add("is-wrong"));
          setTimeout(() => both.forEach((n) => n.classList.remove("is-wrong")), 600);
          return;
        }
        both.forEach((n) => { n.classList.add("is-right"); n.disabled = true; });
        play(word.sound); // aussi quand la paire se termine par le français
        if (--left === 0) proceed(foot, true, "is-right", el("strong", "", "Toutes les paires sont trouvées !"));
      }, content);
      node.setAttribute("aria-pressed", "false");
      return node;
    };
    body.append(el("h2", "", "Reliez chaque mot à son sens"),
      el("div", "ap-pairs",
        el("div", "", ...plan.shuffle(words).map((w) => card(w, "hakka", hakka(w)))),
        el("div", "", ...plan.shuffle(words).map((w) => card(w, "french", w.french)))));
  }

  function sentence({ sentence: target, order }, body, foot) {
    const placed = [];
    const answer = el("div", "ap-answer");
    const bank = el("div", "ap-bank");
    const check = button("ap-main", () => {
      const ok = LessonPlan.isOrdered(target, placed);
      body.querySelectorAll(".ap-tile").forEach((b) => { b.disabled = true; });
      answer.classList.add(ok ? "is-right" : "is-wrong");
      play(target.sound);
      proceed(foot, ok, ok ? "is-right" : "is-wrong",
        el("strong", "", ok ? "Bravo !" : "La phrase du lexique est :"),
        el("div", "ap-gloss", ...target.words.map((w) => el("span", "", hakka(w), el("small", "", w.french)))), speaker(target.sound));
    }, "Vérifier");
    const tiles = new Map(order.map((i) => [i, button("ap-tile", () => {
      const at = placed.indexOf(i);
      if (at < 0) placed.push(i); else placed.splice(at, 1);
      draw();
      tiles.get(i).focus({ preventScroll: true }); // déplacé dans la page, il perd le focus
    }, hakka(target.words[i]))]));
    function draw() {
      answer.replaceChildren(...placed.map((i) => tiles.get(i)));
      bank.replaceChildren(...order.filter((i) => !placed.includes(i)).map((i) => tiles.get(i)));
      check.disabled = placed.length !== order.length;
    }
    answer.setAttribute("role", "group");
    answer.setAttribute("aria-label", "Votre phrase");
    draw();
    body.append(el("h2", "", "Remettez la phrase dans l'ordre"), el("p", "ap-french", target.french), answer, bank);
    foot.append(check);
  }

  function finish() {
    const { questions, firstTry, title } = run;
    const again = button("ap-main", quit, "Retour aux thèmes");
    show(el("section", "ap-end",
      el("p", "ap-end-mark hanzi", "好"),
      el("h2", "", "C'est terminé !"),
      el("p", "", title),
      questions ? el("p", "ap-score", `${firstTry} / ${questions}`, el("small", "", " du premier coup")) : null,
      again));
    again.focus({ preventScroll: true });
  }

  // Un clic sur un mot hakka le fait entendre, partout : réponses, paires, mots
  // d'une phrase, corrigé. Dans un bouton, tout le bouton compte, s'il ne porte
  // qu'un mot. Vient après l'action du bouton : on entend ce que l'on a choisi.
  root.addEventListener("click", (e) => {
    const holder = e.target.closest("button");
    const inside = holder ? holder.querySelectorAll(".ap-hakka") : [];
    const node = holder ? (inside.length === 1 ? inside[0] : null) : e.target.closest(".ap-hakka");
    if (sounds.has(node)) play(sounds.get(node));
  });

  // 1 à 4 au clavier : les réponses d'une question à choix.
  document.addEventListener("keydown", (e) => {
    if (!run || e.ctrlKey || e.metaKey || e.altKey || !/^[1-4]$/.test(e.key)) return;
    root.querySelectorAll(".ap-choices .ap-choice")[Number(e.key) - 1]?.click();
  });

  // -- Chargement -----------------------------------------------------------------
  function load() {
    show(el("p", "ap-empty", "Chargement des leçons…"));
    fetch(root.dataset.catalog)
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((catalog) => { plan = new LessonPlan(catalog); home(); })
      .catch(() => show(el("p", "ap-empty", "Les leçons n'ont pas pu être chargées. "), button("ap-main", load, "Réessayer")));
  }
  load();
})();
