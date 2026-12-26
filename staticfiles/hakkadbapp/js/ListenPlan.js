// « Écouter » (learnListen.js) : ce qui ne touche pas à la page -- quels sons, dans
// quel ordre, et l'enchaînement automatique.
//
// Un élément à écouter : { sound, french, words } ; un mot ou une phrase, donc
// `words` a un mot ou plusieurs. Sans son, il n'est pas dans la liste.
class ListenPlan {
  static DEFAULTS = { format: "repeat", french: "after", sentences: false, shuffle: false, loop: false };
  /** Ce qui est dit pour chaque mot ; « pause » est le blanc où l'on répète. */
  static FORMATS = {
    chain: { label: "À la suite", steps: ["hakka"] },
    repeat: { label: "Un blanc pour répéter", steps: ["hakka", "pause"] },
    drill: { label: "Deux fois, un blanc, une fois", steps: ["hakka", "hakka", "pause", "hakka"] },
  };
  static FRENCH = { after: "Après le hakka", before: "Avant le hakka", none: "Sans traduction" };
  /** Entre deux mots, en secondes. */
  static GAP = 0.8;

  /** Des réglages lus dans le navigateur, sans rien d'inconnu. */
  static settings(saved) {
    const out = { ...ListenPlan.DEFAULTS };
    if (!saved || typeof saved !== "object") return out;
    if (Object.hasOwn(ListenPlan.FORMATS, saved.format)) out.format = saved.format;
    if (Object.hasOwn(ListenPlan.FRENCH, saved.french)) out.french = saved.french;
    for (const key of ["sentences", "shuffle", "loop"]) out[key] = saved[key] === true;
    return out;
  }

  /** Les étapes d'un mot. La traduction « après » vient avant le blanc : on
   *  répète en sachant ce que l'on dit. */
  static steps({ format, french }) {
    const steps = ListenPlan.FORMATS[format].steps.slice();
    if (french === "before") return ["french", ...steps];
    if (french === "after") {
      const pause = steps.indexOf("pause");
      steps.splice(pause < 0 ? steps.length : pause, 0, "french");
    }
    return steps;
  }

  /** Le blanc, en secondes, pour redire un son qui dure `seconds`. */
  static pause(seconds) {
    return Math.min(12, Math.max(2, seconds * 1.5 + 0.8));
  }

  /** Le français tel qu'on le lit à voix haute : « Père (poli) » -> « Père, poli ». */
  static spoken(french) {
    return String(french || "")
      .replace(/\b(?:qqn|qn)\b\.?/gi, "quelqu'un").replace(/\b(?:qqch|qqc|qch)\b\.?/gi, "quelque chose")
      .replace(/[()[\]/;]+/g, ", ").replace(/\s+/g, " ").replace(/(?:\s*,)+/g, ",").replace(/^[\s,]+|[\s,]+$/g, "");
  }

  /** Les thèmes qui ont au moins un son : [{ name, words, sentences }]. */
  static themes(plan) {
    const count = (list, name) => list.filter((x) => x.sound && LessonPlan.inTheme(x, name)).length;
    return plan.themes()
      .map(({ name }) => ({ name, words: count(plan.words, name), sentences: count(plan.sentences, name) }))
      .filter((t) => t.words || t.sentences);
  }

  /** Ce que l'on écoute : thème après thème, les mots puis les phrases, une fois chacun. */
  static items(plan, themes, { sentences = false, shuffle = false } = {}) {
    const items = new Map();
    const add = (list, name, words) => list.filter((x) => x.sound && LessonPlan.inTheme(x, name))
      .forEach((x) => items.set(x.sound, { sound: x.sound, french: x.french, words: words(x) }));
    for (const name of themes) {
      add(plan.words, name, (w) => [w]);
      if (sentences) add(plan.sentences, name, (s) => s.words);
    }
    return shuffle ? plan.shuffle([...items.values()]) : [...items.values()];
  }
}

// L'enchaînement. `out` fait entendre :
//   sound(url)      -> promesse de la durée en secondes, null si le son manque
//   speak(texte)    -> promesse, à la fin de la phrase française
//   silence(sec.)   -> promesse
//   stop()          -> tait tout ; les promesses en cours peuvent ne jamais finir
// `onChange` est appelé à chaque étape. Reprendre redit le mot depuis le début.
class ListenPlayer {
  static MAX_FAILURES = 3;

  constructor(out, onChange = () => {}) {
    this.out = out;
    this.onChange = onChange;
    this.items = [];
    this.index = 0;
    this.settings = { ...ListenPlan.DEFAULTS };
    this.turn = 0; // change dès qu'on interrompt : l'ancien enchaînement s'arrête
    this.reset();
  }

  reset() { this.step = ""; this.playing = false; this.finished = false; this.failed = false; }
  get item() { return this.items[this.index] || null; }

  load(items) { this.pause(); this.items = items; this.index = 0; return this.play(); }

  pause() {
    this.turn++;
    this.out.stop();
    this.reset();
    this.onChange();
  }

  /** Va au mot d'à côté, et le lit. */
  move(by) {
    if (!this.items.length) return Promise.resolve();
    const last = this.items.length - 1;
    const to = this.index + by;
    this.index = to > last ? (this.settings.loop ? 0 : last) : Math.max(0, to);
    return this.play();
  }

  async play() {
    if (!this.items.length) return;
    if (this.finished) this.index = 0;
    this.out.stop();
    this.reset();
    this.playing = true;
    const turn = ++this.turn;
    const stopped = () => turn !== this.turn;
    let failures = 0;
    while (true) {
      const { sound, french } = this.item;
      let seconds = 0;
      let missing = false;
      for (const step of ListenPlan.steps(this.settings)) {
        this.step = step;
        this.onChange();
        if (step === "french") await this.out.speak(ListenPlan.spoken(french));
        else if (step === "pause") await this.out.silence(ListenPlan.pause(seconds));
        else {
          const length = await this.out.sound(sound);
          missing = length === null;
          seconds = length || 0;
        }
        if (stopped()) return;
        if (missing) break;
      }
      // Un son absent se saute ; plusieurs de suite, c'est le réseau.
      failures = missing ? failures + 1 : 0;
      if (failures >= Math.min(ListenPlayer.MAX_FAILURES, this.items.length)) {
        this.pause();
        this.index = Math.max(0, this.index - failures + 1); // relancer reprend au premier son manqué
        this.failed = true;
        this.onChange();
        return;
      }
      await this.out.silence(ListenPlan.GAP);
      if (stopped()) return;
      if (this.index + 1 < this.items.length) this.index++;
      else if (this.settings.loop) this.index = 0;
      else {
        this.reset();
        this.finished = true;
        this.onChange();
        return;
      }
    }
  }
}
