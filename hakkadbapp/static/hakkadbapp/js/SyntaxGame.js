// « La phrase qui pousse » (learn.js, syntax_game.py) : ce qui ne touche pas à
// la page -- quelles constructions sont ouvertes, et les étapes d'une partie.
//
// Aucune règle n'est montrée : la même construction revient avec d'autres mots,
// et une phrase connue s'allonge d'un mot (« je mange » -> « je mange du riz »
// -> « je ne mange pas de riz »). Les phrases proposées ensemble se ressemblent
// le plus possible : seule la construction les distingue.
//
// La progression : { idConstruction: { box, due, passed } }, avec les mêmes
// intervalles que les mots (LessonPlan.grade). `passed` ouvre la suivante.
class SyntaxGame {
  static MODELS = 3;
  static CHOICES = 3;
  static REVIEW_STEPS = 10;
  static MAX_FAILED = 0.3; // au-delà, la construction est à refaire

  constructor(path, random = Math.random) {
    this.random = random;
    this.stages = (path.stages || []).map((stage) => ({
      title: stage.title,
      structures: stage.structures.map((s) => ({
        ...s,
        sentences: s.sentences.map((x) => {
          const words = x.words.map((key) => path.words[key]);
          return { ...x, structure: s.id, words, text: SyntaxGame.text(words) };
        }),
      })),
    }));
    this.structures = this.stages.flatMap((s) => s.structures);
  }

  static text(words) { return words.map((w) => w.simp).join(" "); }

  /** Les sons à jouer à la suite : celui de la phrase, sinon ceux de ses mots.
   *  Aucun s'il en manque un : « 我 唔 食 » sans 唔 se comprendrait à l'envers. */
  static sounds(sentence) {
    if (sentence.sound) return [sentence.sound];
    const sounds = sentence.words.map((w) => w.sound);
    return sounds.every(Boolean) ? sounds : [];
  }

  shuffle(list) { return LessonPlan.prototype.shuffle.call(this, list); }

  /** Ouverte : déjà réussie, ou toutes celles d'avant le sont. */
  isOpen(id, progress) {
    const at = this.structures.findIndex((s) => s.id === id);
    return !!progress[id]?.passed || this.structures.slice(0, at).every((s) => progress[s.id]?.passed);
  }

  /** La première construction pas encore réussie, ou null à la fin du parcours. */
  current(progress) { return this.structures.find((s) => !progress[s.id]?.passed) || null; }

  due(progress, today) {
    return this.structures.filter((s) => progress[s.id]?.passed && progress[s.id].due <= today)
      .sort((a, b) => progress[a.id].box - progress[b.id].box || progress[a.id].due - progress[b.id].due);
  }

  /** Les phrases d'une construction et de toutes celles d'avant. */
  upTo(id) {
    const at = this.structures.findIndex((s) => s.id === id);
    return this.structures.slice(0, at + 1).flatMap((s) => s.sentences);
  }

  /** Les phrases qui se disent pareil en français : toutes justes (« 你去無 », « 你去唔去 »). */
  accepted(sentence) {
    return this.structures.flatMap((s) => s.sentences).filter((s) => s.french === sentence.french);
  }

  /** La phrase connue dont celle-ci est sortie en gagnant un mot : { from, at }, ou null. */
  parent(sentence) {
    const known = new Map(this.upTo(sentence.structure).map((s) => [s.text, s]));
    const found = [];
    sentence.words.forEach((_, at) => {
      const from = known.get(SyntaxGame.text(sentence.words.filter((_w, i) => i !== at)));
      if (from && from.french !== sentence.french) found.push({ from, at });
    });
    return found.length ? found[Math.floor(this.random() * found.length)] : null;
  }

  /** `count` phrases connues, les plus proches d'abord, de sens tous différents. */
  near(sentence, count) {
    const mine = new Set(sentence.words.map((w) => w.simp));
    const score = (s) => 2 * s.words.filter((w) => mine.has(w.simp)).length - Math.abs(s.words.length - sentence.words.length);
    const senses = new Set([sentence.french]);
    return this.shuffle(this.upTo(sentence.structure)).sort((a, b) => score(b) - score(a))
      .filter((s) => !senses.has(s.french) && senses.add(s.french)).slice(0, count);
  }

  pick(sentence, ask) {
    return { type: "pick", ask, sentence, choices: this.shuffle([sentence, ...this.near(sentence, SyntaxGame.CHOICES - 1)]) };
  }

  /** Les mots de la phrase, mélangés, avec un ou deux mots en trop pris dans les phrases voisines. */
  build(sentence) {
    const mine = new Set(sentence.words.map((w) => w.simp));
    const extras = [];
    for (const word of this.near(sentence, 6).flatMap((s) => s.words)) {
      if (extras.length < (sentence.words.length > 2 ? 2 : 1) && !mine.has(word.simp)) {
        mine.add(word.simp);
        extras.push(word);
      }
    }
    const words = [...sentence.words, ...extras];
    const order = this.shuffle(words.map((_, i) => i));
    // Jamais la réponse toute faite au début de la réserve.
    if (order.slice(0, sentence.words.length).every((from, i) => words[from].simp === words[i].simp)) order.push(order.shift());
    return { type: "build", sentence, words, order };
  }

  /** Placer le mot nouveau dans la phrase connue ; sans phrase d'origine, la construire. */
  grow(sentence) {
    const parent = this.parent(sentence);
    return parent ? { type: "grow", sentence, ...parent } : this.build(sentence);
  }

  /** Une partie : voir la construction, la reconnaître, la faire pousser, la
   *  produire avec d'autres mots, puis retrouver deux phrases plus anciennes. */
  session(id, progress = {}) {
    const all = this.shuffle(this.structures.find((s) => s.id === id).sentences);
    const at = (i) => all[i % all.length];
    const models = all.slice(0, SyntaxGame.MODELS).sort((a, b) => a.words.length - b.words.length);
    const growing = this.shuffle(all).sort((a, b) => !!this.parent(b) - !!this.parent(a));
    const older = this.structures.filter((s) => s.id !== id && progress[s.id]?.passed)
      .sort((a, b) => progress[a.id].due - progress[b.id].due).slice(0, 2);
    return [
      ...models.map((sentence) => ({ type: "model", sentence, ...this.parent(sentence) })),
      this.pick(at(0), "french"), this.pick(at(3), "french"),
      this.grow(growing[0]), this.grow(growing[1]),
      this.pick(at(4), "hakka"),
      this.build(at(1)), this.build(at(5)), this.build(at(6)),
      ...older.map((s) => this.build(this.shuffle(s.sentences)[0])),
    ];
  }

  /** Les constructions à revoir, mélangées : une même forme ne se suit pas. */
  review(progress, today) {
    const due = this.due(progress, today).slice(0, SyntaxGame.REVIEW_STEPS);
    if (!due.length) return [];
    const makers = [(s) => this.build(s), (s) => this.grow(s), (s) => this.pick(s, "hakka")];
    const pools = due.map((s) => this.shuffle(s.sentences));
    return Array.from({ length: SyntaxGame.REVIEW_STEPS }, (_, i) => {
      const pool = pools[i % pools.length];
      const round = Math.floor(i / pools.length);
      return makers[(i + round) % makers.length](pool[round % pool.length]);
    });
  }

  /** Juste si c'est l'une des phrases qui ont ce sens. Rend la phrase dite, ou null. */
  answer(sentence, words) {
    const text = SyntaxGame.text(words);
    return this.accepted(sentence).find((s) => s.text === text) || null;
  }

  /** La progression après une partie. `steps` : ses étapes ; `failed` : celles
   *  ratées du premier coup. Refaire avant l'heure n'espace pas les révisions. */
  static grade(progress, steps, failed, today) {
    const count = (list) => list.filter((s) => s.type !== "model")
      .reduce((n, s) => n.set(s.sentence.structure, (n.get(s.sentence.structure) || 0) + 1), new Map());
    const missed = count(failed);
    let out = progress;
    for (const [id, total] of count(steps)) {
      const before = progress[id];
      const ok = (missed.get(id) || 0) / total <= SyntaxGame.MAX_FAILED;
      if (ok && before?.passed && before.due > today) continue;
      out = LessonPlan.grade(out, id, ok, today);
      out[id].passed = ok || !!before?.passed;
    }
    return out;
  }
}
