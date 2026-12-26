// « Apprendre » (learn.js) : ce qui ne touche pas à la page -- choisir les mots
// d'une leçon, fabriquer les questions, suivre la progression.
//
// La progression : { idMot: { box, due } }. Un mot réussi monte d'une boîte et
// revient après INTERVALS[box] jours ; un mot raté redescend à la boîte 1 et
// revient le lendemain. `due` est un numéro de jour (LessonPlan.today).
class LessonPlan {
  static INTERVALS = [0, 1, 3, 7, 14, 30];
  static NEW_WORDS = 5;
  static REVIEW_WORDS = 10;
  static CHOICES = 4;
  static OTHER = "Autres mots";

  constructor(catalog, random = Math.random) {
    this.words = catalog.words || [];
    this.sentences = catalog.sentences || [];
    this.random = random;
    this.byId = new Map(this.words.map((w) => [w.id, w]));
  }

  /** Le jour local, en nombre de jours : change à minuit chez l'apprenant. */
  static today(date = new Date()) {
    return Math.floor((date.getTime() - date.getTimezoneOffset() * 60000) / 86400000);
  }

  /** Les sens d'un mot : « réduction, remise » -> [reduction, remise]. */
  static senses(french) {
    return String(french || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/\([^)]*\)/g, " ").split(/[,;/]/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  }

  /** Deux mots que l'on ne peut pas proposer ensemble : mêmes caractères, ou
   *  un sens en commun (« aimer » se dit 爱 et 中意) -- les deux seraient justes. */
  static confusable(a, b) {
    if (a.simp === b.simp || a.french === b.french) return true;
    const other = new Set(LessonPlan.senses(b.french));
    return LessonPlan.senses(a.french).some((s) => other.has(s));
  }

  shuffle(list) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  static inTheme(item, theme) {
    return theme === LessonPlan.OTHER ? !item.themes.length : item.themes.includes(theme);
  }

  /** Les thèmes par ordre alphabétique, avec leur avancement. */
  themes(progress = {}) {
    const names = new Set(this.words.flatMap((w) => (w.themes.length ? w.themes : [LessonPlan.OTHER])));
    return [...names]
      .sort((a, b) => (a === LessonPlan.OTHER) - (b === LessonPlan.OTHER) || a.localeCompare(b, "fr"))
      .map((name) => {
        const words = this.words.filter((w) => LessonPlan.inTheme(w, name));
        return {
          name, total: words.length, seen: words.filter((w) => progress[w.id]).length,
          image: (words.find((w) => w.image) || {}).image || "",
          pairs: this.pairs(name).length >= 3,
          sentences: this.sentences.filter((s) => LessonPlan.inTheme(s, name)).length,
        };
      });
  }

  /** Les mots à revoir aujourd'hui, les moins sûrs d'abord. */
  due(progress, today) {
    return this.words.filter((w) => progress[w.id] && progress[w.id].due <= today)
      .sort((a, b) => progress[a.id].box - progress[b.id].box || progress[a.id].due - progress[b.id].due);
  }

  /** `count` mots de `pool` que rien ne fait confondre entre eux, ni avec `words`. */
  distinct(pool, count, words = []) {
    const out = [];
    for (const w of pool) {
      if (out.length >= count) break;
      if (![...words, ...out].some((o) => LessonPlan.confusable(w, o))) out.push(w);
    }
    return out;
  }

  /** Une question à choix. `ask` : "french" (du hakka au français), "hakka", ou
   *  "listen" (du son au français : pas d'homophone parmi les choix). */
  question(word, ask) {
    const words = ask === "listen" ? this.words.filter((w) => w.pinyin !== word.pinyin) : this.words;
    const near = this.shuffle(words.filter((w) => w.themes.some((t) => word.themes.includes(t))));
    const choices = this.distinct(near, LessonPlan.CHOICES - 1, [word]);
    if (choices.length < LessonPlan.CHOICES - 1) {
      choices.push(...this.distinct(this.shuffle(words), LessonPlan.CHOICES - 1 - choices.length, [word, ...choices]));
    }
    return { type: "choice", ask, word, choices: this.shuffle([word, ...choices]) };
  }

  pairs(theme, count = 5) {
    return this.distinct(this.shuffle(this.words.filter((w) => LessonPlan.inTheme(w, theme))), count);
  }

  sentenceSteps(theme, count) {
    const pool = this.sentences.filter((s) => LessonPlan.inTheme(s, theme));
    return this.shuffle(pool).slice(0, count).map((sentence) => this.sentenceStep(sentence));
  }

  /** Les mots mélangés, jamais déjà dans l'ordre (sauf s'ils sont tous pareils). */
  sentenceStep(sentence) {
    let order = this.shuffle(sentence.words.map((_, i) => i));
    if (LessonPlan.isOrdered(sentence, order)) order = order.slice(1).concat(order[0]);
    return { type: "sentence", sentence, order };
  }

  /** `order` : les rangs des mots, tels que placés. Deux mots identiques s'échangent. */
  static isOrdered(sentence, order) {
    return order.length === sentence.words.length
      && order.every((from, to) => sentence.words[from].simp === sentence.words[to].simp);
  }

  /** Une leçon : cinq mots nouveaux du thème (complétés par les moins sûrs),
   *  découverts, puis reconnus (à l'oreille quand ils ont un son) dans les
   *  deux sens, et une ou deux phrases. */
  lesson(theme, progress) {
    const inTheme = this.words.filter((w) => LessonPlan.inTheme(w, theme));
    const fresh = inTheme.filter((w) => !progress[w.id]);
    const known = inTheme.filter((w) => progress[w.id])
      .sort((a, b) => progress[a.id].box - progress[b.id].box || progress[a.id].due - progress[b.id].due);
    const words = [...fresh, ...known].slice(0, LessonPlan.NEW_WORDS);
    const pairs = this.distinct(words, LessonPlan.NEW_WORDS);
    return [
      ...words.filter((w) => !progress[w.id]).map((word) => ({ type: "discover", word })),
      ...this.shuffle(words).map((w) => this.question(w, w.sound ? "listen" : "french")),
      ...(pairs.length >= 3 ? [{ type: "pairs", words: pairs }] : []),
      ...this.shuffle(words).map((w) => this.question(w, "hakka")),
      ...this.sentenceSteps(theme, 2),
    ];
  }

  review(progress, today) {
    const words = this.due(progress, today).slice(0, LessonPlan.REVIEW_WORDS);
    return this.shuffle(words).map((w, i) => {
      const asks = w.sound ? ["french", "hakka", "listen"] : ["french", "hakka"];
      return this.question(w, asks[i % asks.length]);
    });
  }

  /** La progression après une réponse ; l'objet reçu n'est pas modifié. */
  static grade(progress, id, ok, today) {
    const before = progress[id] ? progress[id].box : 0;
    const box = ok ? Math.min(before + 1, LessonPlan.INTERVALS.length - 1) : 1;
    return { ...progress, [id]: { box, due: today + LessonPlan.INTERVALS[box] } };
  }
}

// Le déroulé d'une leçon : une question ratée revient à la fin, et un mot est
// noté à sa dernière question réussie (raté une fois = raté).
class LessonRun {
  // Les étapes où l'on répond ; les autres (mot ou phrase à découvrir, paires) se terminent toujours.
  static QUESTIONS = new Set(["choice", "sentence", "pick", "grow", "build"]);

  constructor(steps) {
    this.queue = steps.slice();
    this.total = steps.length;
    this.done = 0;
    this.missed = new Set();
    this.failed = []; // les étapes ratées, une fois chacune
    this.questions = steps.filter((s) => LessonRun.QUESTIONS.has(s.type)).length;
    this.firstTry = 0;
  }

  get step() { return this.queue[0] || null; }

  /** Passe à la suite. Rend { id, ok } quand un mot vient d'être noté, sinon null. */
  answer(ok) {
    const step = this.queue.shift();
    if (!LessonRun.QUESTIONS.has(step.type)) {
      this.done++;
      return null;
    }
    if (!ok) {
      if (step.word) this.missed.add(step.word.id);
      if (!step.again) this.failed.push(step);
      this.queue.push({ ...step, again: true });
      return null;
    }
    this.done++;
    if (!step.again) this.firstTry++;
    if (!step.word || this.queue.some((s) => s.type === "choice" && s.word.id === step.word.id)) return null;
    return { id: step.word.id, ok: !this.missed.has(step.word.id) };
  }
}
