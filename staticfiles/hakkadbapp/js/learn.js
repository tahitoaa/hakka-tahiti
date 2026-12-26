// Page « Apprendre » (learn.html, learning.py) : l'accueil par thèmes, puis une
// leçon, une révision ou un jeu, une étape à la fois. Le choix des mots, les
// questions et la notation sont dans LessonPlan.js ; ceux de « La phrase qui
// pousse » (syntax_game.py), dans SyntaxGame.js.
(function () {
  "use strict";

  const root = document.getElementById("learn");
  if (!root) return;
  const STORE = "hakka-apprendre-v1";
  const PATH_STORE = "hakka-phrases-v1";
  let plan = null;
  let game = null; // « La phrase qui pousse », chargé à la première visite
  let progress = readProgress(STORE);
  let pathProgress = readProgress(PATH_STORE);

  // -- Progression (dans ce navigateur) -------------------------------------
  function readProgress(store) {
    try {
      const saved = JSON.parse(localStorage.getItem(store));
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch (e) { return {}; }
  }
  function saveProgress(store, value) {
    try { localStorage.setItem(store, JSON.stringify(value)); } catch (e) { /* navigation privée */ }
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
  const chain = SoundChain.supported ? new SoundChain() : null; // les mots d'une phrase, sans blanc entre eux
  let coming = []; // à défaut, les mots suivants, l'un après l'autre
  player.addEventListener("ended", () => { if (coming.length) playInTurn(coming); });
  function playInTurn([url, ...rest]) {
    play(url);
    coming = rest;
  }
  function playAll(urls) {
    if (urls.length < 2 || !chain) { playInTurn(urls); return; }
    hush();
    chain.play(urls).then((ok) => { if (!ok) playInTurn(urls); });
  }
  /** Charge d'avance les sons d'une phrase, pour qu'elle réponde tout de suite. */
  function prepare(sentence) {
    const urls = SyntaxGame.sounds(sentence);
    if (chain && urls.length > 1) chain.load(urls).catch(() => {});
  }
  function hush() {
    coming = [];
    chain?.stop();
    player.pause();
  }
  /** Joue `url`. Rend une promesse : false si le son n'a pas pu être chargé. */
  function play(url) {
    if (!url) return Promise.resolve(true);
    hush();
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
    hush();
    root.replaceChildren(...nodes);
    window.scrollTo({ top: 0 });
  }

  const listening = createListening({ el, button, hakka, show, plural }); // learnListen.js

  // -- Accueil ----------------------------------------------------------------
  function home() {
    const today = LessonPlan.today();
    const due = plan.due(progress, today).length;
    const seen = plan.words.filter((w) => progress[w.id]).length;
    const passed = Object.values(pathProgress).filter((p) => p.passed).length;
    const phrases = button("ap-grow-card", () => { history.pushState({ path: true }, ""); path(); },
      el("span", "ap-grow-mark", passed ? "🌿" : "🌱"),
      el("span", "", el("strong", "", "La phrase qui pousse"),
        el("small", "", passed ? `${plural(passed, "étape franchie", "étapes franchies")} : continuez !`
          : "Faites des phrases, un mot de plus à la fois.")));
    if (!plan.words.length) {
      show(phrases, el("p", "ap-empty", "Le lexique est vide pour l'instant : il n'y a pas encore de leçon."));
      return;
    }
    const review = el("section", "ap-review",
      el("div", "", el("h2", "", seen ? plural(seen, "mot étudié", "mots étudiés") : "Bienvenue !"),
        el("p", "", due ? plural(due, "mot à revoir aujourd'hui.", "mots à revoir aujourd'hui.")
          : seen ? "Rien à revoir aujourd'hui : place aux mots nouveaux."
            : "Choisissez un thème : cinq mots nouveaux par leçon.")),
      due ? button("ap-main", () => start("Révision", plan.review(progress, today)), "Réviser") : null);

    const list = el("ul", "ap-themes", listening.tile(plan));
    const audible = new Set(ListenPlan.themes(plan).map((t) => t.name));
    for (const theme of plan.themes(progress)) {
      const bar = el("span", "ap-bar", el("span", ""));
      bar.firstChild.style.width = `${Math.round((100 * theme.seen) / theme.total)}%`;
      const lesson = button("ap-lesson", () => start(theme.name, plan.lesson(theme.name, progress)),
        picture(theme.image, "ap-theme-image") || el("span", "ap-theme-image ap-theme-mark hanzi", "客"),
        el("span", "ap-theme-text", el("strong", "", theme.name), bar,
          el("small", "", `${theme.seen} / ${plural(theme.total, "mot", "mots")}`)));
      const games = el("div", "ap-games",
        audible.has(theme.name) ? button("", () => listening.open(plan, theme.name), "🎧 Écouter") : null,
        theme.pairs ? button("", () => start(`Paires : ${theme.name}`, [{ type: "pairs", words: plan.pairs(theme.name, 6) }]), "Paires") : null,
        theme.sentences ? button("", () => start(`Phrases : ${theme.name}`, plan.sentenceSteps(theme.name, 5)), "Phrases") : null);
      list.append(el("li", "", lesson, games.childElementCount ? games : null));
    }
    show(review, phrases, el("h2", "ap-title", "Les thèmes"), list,
      el("p", "ap-note", "Votre progression est gardée sur cet appareil, dans ce navigateur."));
  }

  // -- Une leçon ----------------------------------------------------------------
  let run = null;

  /** `phrases` : une partie de « La phrase qui pousse », notée à la fin. */
  function start(title, steps, phrases = false) {
    run = new LessonRun(steps);
    run.title = title;
    run.steps = steps;
    run.phrases = phrases;
    history.pushState({ lesson: true }, "");
    step();
  }
  function quit() { history.back(); } // popstate ramène à l'accueil, ou au parcours des phrases
  window.addEventListener("popstate", (e) => {
    if (!plan) return;
    run = null;
    if (e.state?.path) path(); else home();
  });

  function next(ok) {
    const graded = run.answer(ok);
    if (graded) {
      progress = LessonPlan.grade(progress, graded.id, graded.ok, LessonPlan.today());
      saveProgress(STORE, progress);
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
    ({ discover, choice, pairs, sentence, model, pick, grow, build })[run.step.type](run.step, body, foot);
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

  /** Des mots à poser dans l'ordre. `check(rangs, cadre)` : les rangs des mots posés.
   *  `all` : il faut les poser tous (sinon certains sont en trop). */
  function board(words, order, all, check, body, foot) {
    const placed = [];
    const answer = el("div", "ap-answer");
    const bank = el("div", "ap-bank");
    const verify = button("ap-main", () => {
      body.querySelectorAll(".ap-tile").forEach((b) => { b.disabled = true; });
      check(placed, answer);
    }, "Vérifier");
    const tiles = new Map(order.map((i) => [i, button("ap-tile", () => {
      const at = placed.indexOf(i);
      if (at < 0) { placed.push(i); play(words[i].sound); } else placed.splice(at, 1);
      draw();
      tiles.get(i).focus({ preventScroll: true }); // déplacé dans la page, il perd le focus
    }, hakka(words[i]))]));
    function draw() {
      answer.replaceChildren(...placed.map((i) => tiles.get(i)));
      bank.replaceChildren(...order.filter((i) => !placed.includes(i)).map((i) => tiles.get(i)));
      verify.disabled = all ? placed.length !== order.length : !placed.length;
    }
    answer.setAttribute("role", "group");
    answer.setAttribute("aria-label", "Votre phrase");
    draw();
    body.append(answer, bank);
    foot.append(verify);
  }
  function gloss(words) {
    return el("div", "ap-gloss", ...words.map((w) => el("span", "", hakka(w), el("small", "", w.french))));
  }

  function sentence({ sentence: target, order }, body, foot) {
    body.append(el("h2", "", "Remettez la phrase dans l'ordre"), el("p", "ap-french", target.french));
    board(target.words, order, true, (placed, answer) => {
      const ok = LessonPlan.isOrdered(target, placed);
      answer.classList.add(ok ? "is-right" : "is-wrong");
      play(target.sound);
      proceed(foot, ok, ok ? "is-right" : "is-wrong",
        el("strong", "", ok ? "Bravo !" : "La phrase du lexique est :"), gloss(target.words), speaker(target.sound));
    }, body, foot);
  }

  // -- « La phrase qui pousse » -----------------------------------------------------
  const MARKS = ["🌱", "🌿", "🌳"];

  /** Une phrase, ses mots côte à côte ; `fresh` : le rang du mot nouveau. */
  function line(words, fresh = -1) {
    return el("span", "ap-line", ...words.map((w, i) => {
      const node = hakka(w);
      if (i === fresh) node.classList.add("is-new");
      return node;
    }));
  }

  /** Le parcours : les constructions par étape, présentées par ce qu'elles permettent de dire. */
  function path() {
    if (!game) { loadPath(); return; }
    const today = LessonPlan.today();
    const due = game.due(pathProgress, today).length;
    const current = game.current(pathProgress);
    const open = (s) => start(s.title, game.session(s.id, pathProgress), true);
    const main = due ? button("ap-main", () => start("Révision des phrases", game.review(pathProgress, today), true), "Réviser")
      : current ? button("ap-main", () => open(current), "Jouer") : null;
    const head = el("section", "ap-review",
      el("div", "", el("h2", "", "La phrase qui pousse"),
        el("p", "", due ? plural(due, "étape à revoir aujourd'hui.", "étapes à revoir aujourd'hui.")
          : current ? `À vous : ${current.title.toLowerCase()}.` : "Tout le parcours est franchi. Rejouez l'étape de votre choix.")),
      main);
    const back = button("ap-link", quit, "‹ Apprendre");
    if (!game.structures.length) {
      show(back, el("p", "ap-empty", "Les phrases sont en cours de relecture."));
      return;
    }
    const allBeta = game.structures.every((s) => s.beta); // la note en tête suffit
    const beta = game.structures.some((s) => s.beta)
      ? el("p", "ap-note", el("em", "ap-beta", "bêta"), " Version d'essai : des phrases sont encore en cours de relecture et peuvent contenir des erreurs.") : null;
    const nodes = [back, head, ...(beta ? [beta] : [])];
    game.stages.forEach((stage, n) => {
      const list = el("ol", "ap-steps");
      for (const s of stage.structures) {
        const passed = !!pathProgress[s.id]?.passed;
        const example = s.sentences[0];
        const node = button(`ap-stage-step${passed ? " is-passed" : ""}${s === current ? " is-current" : ""}`, () => open(s),
          el("span", "ap-step-mark", passed ? "✓" : game.isOpen(s.id, pathProgress) ? "▶" : "🔒"),
          el("span", "", el("strong", "", s.title, s.beta && !allBeta ? el("em", "ap-beta", "bêta") : null),
            el("small", "", example.french)));
        node.disabled = !game.isOpen(s.id, pathProgress);
        list.append(el("li", "", node));
      }
      nodes.push(el("h2", "ap-title", `${MARKS[n] || MARKS[MARKS.length - 1]} ${stage.title}`), list);
    });
    show(...nodes);
  }

  function loadPath() {
    const back = button("ap-link", quit, "‹ Apprendre");
    show(back, el("p", "ap-empty", "Chargement des phrases…"));
    const here = () => history.state?.path && !run; // reparti entre-temps ?
    fetch(root.dataset.syntax)
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((data) => { game = new SyntaxGame(data); if (here()) path(); })
      .catch(() => { if (here()) show(back, el("p", "ap-empty", "Les phrases n'ont pas pu être chargées. "), button("ap-main", loadPath, "Réessayer")); });
  }

  /** 🔊 pour toute la phrase, ou rien si un de ses mots n'a pas de son. */
  function sentenceSpeaker(said) {
    const sounds = SyntaxGame.sounds(said);
    if (!sounds.length) return null;
    const node = button("ap-speaker", () => playAll(sounds), "🔊");
    node.setAttribute("aria-label", "Écouter la phrase");
    return node;
  }

  function model({ sentence: target, from, at }, body, foot) {
    const card = el("div", "ap-card");
    if (from) card.append(el("div", "ap-before", line(from.words), el("span", "", from.french)), el("span", "ap-arrow", "↓"));
    card.append(line(target.words, from ? at : -1), el("p", "ap-french", target.french), sentenceSpeaker(target) || "");
    body.append(el("h2", "", from ? "La phrase pousse" : "Nouvelle phrase"), card);
    foot.append(button("ap-main", () => next(true), "Continuer"));
    playAll(SyntaxGame.sounds(target));
  }

  /** La réponse, avec le sens de chaque mot : ce qui tient lieu d'explication. */
  function reveal(foot, ok, said, word = null) {
    const sounds = SyntaxGame.sounds(said);
    if (sounds.length) playAll(sounds); else if (word) play(word.sound);
    proceed(foot, ok, ok ? "is-right" : "is-wrong", el("strong", "", ok ? "Bravo !" : "On dit :"),
      gloss(said.words), el("span", "", said.french), sentenceSpeaker(said));
  }

  function pick({ sentence: target, choices, ask }, body, foot) {
    prepare(target);
    const toFrench = ask === "french";
    body.append(el("h2", "", toFrench ? "Que veut dire cette phrase ?" : "Comment dit-on en hakka ?"),
      el("div", "ap-card", toFrench ? line(target.words) : el("p", "ap-french", target.french)));
    const list = el("div", "ap-choices is-sentences");
    choices.forEach((option, i) => {
      const node = button("ap-choice", () => {
        const ok = option === target;
        [...list.children].forEach((b, j) => {
          b.disabled = true;
          if (choices[j] === target) b.classList.add("is-right");
        });
        if (!ok) node.classList.add("is-wrong");
        reveal(foot, ok, target);
      }, el("kbd", "", String(i + 1)), toFrench ? el("span", "", option.french) : line(option.words));
      list.append(node);
    });
    body.append(list);
  }

  function grow({ sentence: target, from, at }, body, foot) {
    prepare(target);
    const word = target.words[at];
    const row = el("div", "ap-answer ap-grow");
    const gap = (i) => {
      const node = button("ap-gap", () => {
        const words = [...from.words.slice(0, i), word, ...from.words.slice(i)];
        const said = game.answer(target, words);
        row.replaceChildren(line(words, i));
        row.classList.add(said ? "is-right" : "is-wrong");
        reveal(foot, !!said, said || target, word); // au moins le mot posé
      }, "+");
      node.setAttribute("aria-label", i ? `Après ${from.words[i - 1].simp}` : "Au début");
      return node;
    };
    row.append(gap(0), ...from.words.flatMap((w, i) => [hakka(w), gap(i + 1)]));
    body.append(el("h2", "", "Où placer le nouveau mot ?"),
      el("div", "ap-card", el("span", "ap-before", from.french), el("span", "ap-arrow", "↓"), el("p", "ap-french", target.french),
        el("span", "ap-line", Object.assign(hakka(word), { className: "ap-hakka is-new" }))),
      row);
  }

  function build({ sentence: target, words, order }, body, foot) {
    prepare(target);
    body.append(el("h2", "", "Dites-le en hakka"), el("p", "ap-french", target.french),
      el("p", "ap-hint", words.length - target.words.length > 1 ? "Deux mots sont en trop." : words.length > target.words.length ? "Un mot est en trop." : ""));
    board(words, order, false, (placed, answer) => {
      const said = game.answer(target, placed.map((i) => words[i]));
      answer.classList.add(said ? "is-right" : "is-wrong");
      reveal(foot, !!said, said || target);
    }, body, foot);
  }

  function finish() {
    const { questions, firstTry, title, phrases } = run;
    if (phrases) {
      pathProgress = SyntaxGame.grade(pathProgress, run.steps, run.failed, LessonPlan.today());
      saveProgress(PATH_STORE, pathProgress);
    }
    const again = button("ap-main", quit, phrases ? "Continuer le parcours" : "Retour aux thèmes");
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
