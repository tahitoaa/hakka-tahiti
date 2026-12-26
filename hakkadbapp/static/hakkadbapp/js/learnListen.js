// « Écouter » dans la page « Apprendre » (learn.js) : les sons d'un ou de
// plusieurs thèmes à la suite, mains libres, avec la traduction lue par la voix
// française de l'appareil (speechSynthesis : rien à héberger ni à payer).
// L'ordre et l'enchaînement sont dans ListenPlan.js.

/** Ce qui fait entendre (voir ListenPlayer). `onInterrupt` : le son a été coupé
 *  de l'extérieur (appel, casque débranché, autre application). */
function createListenOutput(onInterrupt) {
  const RATE = 8000;
  const audio = new Audio();
  const voice = window.speechSynthesis || null;
  const silences = new Map();
  let utterance = null; // gardé ici : sans référence, Chrome peut oublier d'annoncer la fin
  let timer = 0;

  /** Un vrai fichier de silence, et non une minuterie : le téléphone garde
   *  la lecture ouverte, et ne ralentit pas les blancs écran éteint. */
  function silenceUrl(seconds) {
    const samples = Math.round(seconds * 10) * (RATE / 10);
    if (!silences.has(samples)) {
      const bytes = new Uint8Array(44 + samples).fill(128, 44);
      const view = new DataView(bytes.buffer);
      const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
      text(0, "RIFF"); view.setUint32(4, 36 + samples, true); text(8, "WAVEfmt ");
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, RATE, true); view.setUint32(28, RATE, true);
      view.setUint16(32, 1, true); view.setUint16(34, 8, true);
      text(36, "data"); view.setUint32(40, samples, true);
      silences.set(samples, URL.createObjectURL(new Blob([bytes], { type: "audio/wav" })));
    }
    return silences.get(samples);
  }

  function playFile(url, limit) {
    return new Promise((resolve) => {
      let over = false; // une erreur arrive deux fois (onerror, puis play()) : la seconde toucherait le son suivant
      const done = (value) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        audio.onended = audio.onerror = audio.onpause = null;
        resolve(value);
      };
      clearTimeout(timer);
      timer = setTimeout(() => done(null), limit); // réseau bloqué
      audio.onended = () => done(Number.isFinite(audio.duration) ? audio.duration : 1);
      audio.onerror = () => done(null);
      audio.onpause = () => { if (audio.paused && !audio.ended) onInterrupt(); };
      audio.src = url;
      audio.play().catch((e) => {
        if (over) return;
        if (e.name === "NotAllowedError") onInterrupt(); // le navigateur veut un clic
        else if (e.name !== "AbortError") done(null);
      });
    });
  }

  function frenchVoice() {
    const french = voice.getVoices().filter((v) => /^fr\b/i.test(v.lang.replace("_", "-")));
    return french.find((v) => v.localService && /^fr.FR/i.test(v.lang)) || french.find((v) => v.localService) || french[0] || null;
  }

  return {
    /** Faux si l'appareil dit ne pas avoir de voix française (certains donnent leur liste plus tard). */
    speaksFrench() { return !!voice && (!voice.getVoices().length || !!frenchVoice()); },
    onVoices(callback) { if (voice) voice.onvoiceschanged = callback; },
    /** À appeler dans le clic : l'iPhone n'autorise ensuite que ce qui a déjà joué. */
    unlock() {
      if (!voice) return;
      const empty = new SpeechSynthesisUtterance(" ");
      empty.volume = 0;
      voice.speak(empty);
      if (audio.src) return;
      audio.src = silenceUrl(0.1);
      audio.play().catch(() => {});
    },
    sound: (url) => playFile(url, 20000),
    async silence(seconds) { await playFile(silenceUrl(seconds), seconds * 1000 + 3000); },
    speak(text) {
      if (!text || !this.speaksFrench()) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => { clearTimeout(timer); resolve(); };
        voice.cancel();
        utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = "fr-FR";
        const chosen = frenchVoice();
        if (chosen) utterance.voice = chosen;
        utterance.onend = utterance.onerror = done;
        clearTimeout(timer);
        timer = setTimeout(() => { voice.cancel(); done(); }, 4000 + text.length * 150); // certains appareils n'annoncent pas la fin
        voice.speak(utterance);
      });
    },
    stop() {
      clearTimeout(timer);
      audio.onended = audio.onerror = audio.onpause = null;
      audio.pause();
      if (utterance) utterance.onend = utterance.onerror = null;
      voice?.cancel();
    },
  };
}

/** Les écrans. `ui` : les outils de learn.js. Rend { tile, open }. */
function createListening({ el, button, hakka, show, plural }) {
  const STORE = "hakka-ecoute-v1";
  let settings = ListenPlan.settings(readSettings());
  let plan = null;
  let themes = [];
  let view = null; // l'écran de lecture affiché
  let shown = null; // le mot affiché
  let wakeLock = null;

  const player = new ListenPlayer(createListenOutput(() => player.pause()), draw);
  const out = player.out;

  function readSettings() {
    try { return JSON.parse(localStorage.getItem(STORE)); } catch (e) { return null; }
  }
  function saveSettings() {
    try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch (e) { /* navigation privée */ }
  }

  // -- Écran allumé, boutons du casque et de l'écran verrouillé ----------------
  async function keepAwake() {
    if (!player.playing || wakeLock || document.hidden || !navigator.wakeLock) return;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (!player.playing || wakeLock) { lock.release(); return; }
      wakeLock = lock;
      lock.addEventListener("release", () => { if (wakeLock === lock) wakeLock = null; });
    } catch (e) { /* batterie faible : l'écran s'éteindra */ }
  }
  document.addEventListener("visibilitychange", keepAwake);

  function mediaSession(on) {
    const session = navigator.mediaSession;
    if (!session) return;
    const actions = { play: () => player.play(), pause: () => player.pause(),
      nexttrack: () => player.move(1), previoustrack: () => player.move(-1) };
    for (const [name, action] of Object.entries(actions)) {
      try { session.setActionHandler(name, on ? action : null); } catch (e) { /* action inconnue ici */ }
    }
    if (!on) { session.metadata = null; session.playbackState = "none"; }
  }

  // -- Réglages ---------------------------------------------------------------
  function select(label, options, key, onChange) {
    const node = el("select", "");
    for (const [value, text] of Object.entries(options)) node.append(new Option(text, value, false, settings[key] === value));
    node.addEventListener("change", () => { settings[key] = node.value; onChange(key); });
    return el("label", "ap-listen-field", el("span", "", label), node);
  }
  function check(label, key, onChange) {
    const node = el("input", "");
    node.type = "checkbox";
    node.checked = settings[key];
    node.addEventListener("change", () => { settings[key] = node.checked; onChange(key); });
    return el("label", "ap-listen-check", node, el("span", "", label));
  }
  function settingsForm(onChange) {
    const changed = (key) => { saveSettings(); onChange(key); };
    const formats = Object.fromEntries(Object.entries(ListenPlan.FORMATS).map(([k, f]) => [k, f.label]));
    const warning = el("p", "ap-listen-warning", "Cet appareil n'a pas de voix française : la traduction s'affiche sans être lue.");
    const update = () => { warning.hidden = out.speaksFrench(); };
    update();
    out.onVoices(update);
    return el("div", "ap-listen-settings",
      select("Chaque mot", formats, "format", changed), select("Traduction", ListenPlan.FRENCH, "french", changed),
      el("div", "ap-listen-checks", check("Avec les phrases", "sentences", changed),
        check("Dans le désordre", "shuffle", changed), check("En boucle", "loop", changed)),
      warning);
  }

  // -- Choix des thèmes ---------------------------------------------------------
  function choose() {
    const listed = ListenPlan.themes(plan);
    const picked = new Set(themes);
    const go = button("ap-main", () => play([...picked]), "");
    const boxes = listed.map((theme) => {
      const node = el("input", "");
      node.type = "checkbox";
      node.checked = picked.has(theme.name);
      node.addEventListener("change", () => { if (node.checked) picked.add(theme.name); else picked.delete(theme.name); count(); });
      return { node, theme, row: el("label", "ap-listen-check ap-listen-theme", node, el("span", "", theme.name), el("small", "")) };
    });
    const all = button("ap-link", () => {
      const on = picked.size < listed.length;
      boxes.forEach(({ node, theme }) => { node.checked = on; if (on) picked.add(theme.name); else picked.delete(theme.name); });
      count();
    }, "");
    function count() {
      const total = ListenPlan.items(plan, picked, settings).length;
      boxes.forEach(({ row, theme }) => { row.lastChild.textContent = theme.words + (settings.sentences ? theme.sentences : 0); });
      all.textContent = picked.size < listed.length ? "Tout choisir" : "Tout enlever";
      go.textContent = total ? `▶ Écouter (${total})` : "▶ Écouter";
      go.disabled = !total;
    }
    count();
    view = null;
    show(button("ap-link", () => history.back(), "‹ Apprendre"),
      el("h2", "", "Écouter en mains libres"),
      el("p", "", "Les mots choisis s'enchaînent tout seuls, avec leur traduction."),
      settingsForm(count),
      el("div", "ap-listen-pick", el("h2", "ap-title", "Quels thèmes ?"), all),
      el("div", "ap-listen-themes", ...boxes.map((b) => b.row)),
      el("div", "ap-listen-go", go));
  }

  // -- Lecture --------------------------------------------------------------------
  function play(names) {
    out.unlock();
    themes = names;
    const bar = el("div", "ap-bar ap-run-bar", el("span", ""));
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", "Avancement");
    const control = (label, sign, onClick, className = "ap-speaker") => {
      const node = button(className, onClick, sign);
      node.setAttribute("aria-label", label);
      return node;
    };
    const quit = control("Quitter l'écoute", "✕", () => history.back(), "ap-quit");
    const toggle = control("Pause", "⏸\uFE0E", () => { if (player.playing) player.pause(); else { out.unlock(); player.play(); } }, "ap-speaker is-big");
    const card = el("div", "ap-card");
    // Un clic sur le mot ne lance pas un second son par-dessus la lecture.
    card.addEventListener("click", (e) => e.stopPropagation());
    view = { bar, card, toggle, count: el("small", ""), hint: el("p", "ap-listen-hint") };
    shown = null;
    show(el("div", "ap-run-head", quit, bar, view.count),
      el("section", "ap-step",
        el("h2", "", themes.length > 2 ? plural(themes.length, "thème", "thèmes") : themes.join(", ")),
        card, view.hint,
        el("div", "ap-listen-controls", control("Mot précédent", "⏮\uFE0E", () => player.move(-1)), toggle,
          control("Mot suivant", "⏭\uFE0E", () => player.move(1))),
        settingsForm((key) => { if (key === "sentences" || key === "shuffle") reload(); })));
    mediaSession(true);
    reload();
    toggle.focus({ preventScroll: true });
  }
  function reload() {
    player.settings = settings;
    player.load(ListenPlan.items(plan, themes, settings));
  }

  function draw() {
    if (!view) return;
    const { item, items, index, playing, step } = player;
    view.bar.firstChild.style.width = `${items.length ? Math.round((100 * (index + 1)) / items.length) : 0}%`;
    view.bar.setAttribute("aria-valuemin", "0");
    view.bar.setAttribute("aria-valuemax", String(items.length));
    view.bar.setAttribute("aria-valuenow", String(items.length ? index + 1 : 0));
    view.count.textContent = items.length ? `${index + 1} / ${items.length}` : "";
    view.toggle.textContent = playing ? "⏸\uFE0E" : "▶\uFE0E";
    view.toggle.setAttribute("aria-label", playing ? "Pause" : "Lire");
    view.toggle.disabled = !items.length;
    view.hint.classList.toggle("is-turn", step === "pause");
    view.hint.textContent = !items.length ? "Ce thème n'a que des phrases : cochez « Avec les phrases »."
      : player.failed ? "Les sons ne se chargent pas. Vérifiez le réseau, puis relancez."
        : player.finished ? "C'est terminé !" : !playing ? "En pause" : step === "pause" ? "À vous : répétez" : "Écoutez";
    if (item !== shown) {
      shown = item;
      view.card.replaceChildren(...(item
        ? [el("div", "ap-listen-line", ...item.words.map((w) => hakka(w))), el("p", "ap-french", item.french)] : []));
      const session = navigator.mediaSession;
      if (session && item && window.MediaMetadata) {
        session.metadata = new MediaMetadata({ title: `${item.words.map((w) => w.simp).join("")} · ${item.french}`,
          artist: "Hakka Tahiti", album: themes.join(", ") });
      }
    }
    if (navigator.mediaSession) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    if (playing) keepAwake(); else { wakeLock?.release(); wakeLock = null; }
  }

  // Quitter (✕, bouton retour) : learn.js redessine l'accueil, le son s'arrête.
  window.addEventListener("popstate", () => {
    if (!view) return;
    view = null;
    player.pause();
    wakeLock?.release();
    wakeLock = null;
    mediaSession(false);
  });

  return {
    /** Ouvre l'écoute : le thème `name` tout de suite, ou le choix des thèmes. */
    open(from, name = null) {
      plan = from;
      history.pushState({ listen: true }, "");
      if (name) play([name]); else choose();
    },
    /** La première case de l'accueil, ou rien s'il n'y a pas de son. */
    tile(from) {
      if (!ListenPlan.themes(from).length) return null;
      return el("li", "ap-listen-tile", button("ap-lesson", () => this.open(from),
        el("span", "ap-theme-image ap-theme-mark", "🎧"),
        el("span", "ap-theme-text", el("strong", "", "Écouter en mains libres"),
          el("small", "", "Plusieurs thèmes à la suite, avec la traduction"))));
    },
  };
}
