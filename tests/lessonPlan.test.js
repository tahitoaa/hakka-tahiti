// « Apprendre » : choix des mots, questions, progression (LessonPlan.js).
const test = require("node:test");
const assert = require("node:assert");
const { createContext, loadScripts } = require("./helpers/load.js");

const { LessonPlan, LessonRun } = loadScripts(createContext(), [
  { file: "LessonPlan.js", exports: ["LessonPlan", "LessonRun"] },
]);
// Les objets viennent d'un autre contexte vm : comparés par leur contenu.
const same = (a, b) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b);

const word = (id, simp, french, themes = ["Verbes"]) => ({ id, simp, trad: simp, pinyin: simp, french, themes, image: "" });
const WORDS = [
  word("aimer1", "爱", "aimer"), word("aimer2", "中意", "aimer, apprécier"), word("aller", "去", "aller"),
  word("boire", "饮", "boire"), word("attendre", "等", "attendre"), word("attraper", "捉", "attraper"),
  word("je", "我", "je", ["Salutations"]), word("tu", "你", "tu", []),
];
const SENTENCE = { id: "s1", french: "Je t'attends", themes: ["Verbes"], words: [WORDS[6], WORDS[4], WORDS[7]] };
// Un hasard répétable, pour essayer beaucoup de tirages.
const seeded = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const planOf = (seed = 1, words = WORDS) => new LessonPlan({ words, sentences: [SENTENCE] }, seeded(seed));

test("deux mots de même sens ou de mêmes caractères se confondent", () => {
  assert.ok(LessonPlan.confusable(WORDS[0], WORDS[1]));
  assert.ok(LessonPlan.confusable(word("a", "长", "long"), word("b", "长", "grandir")));
  assert.ok(LessonPlan.confusable(word("a", "甲", "Père (poli)"), word("b", "乙", "pere")));
  assert.ok(!LessonPlan.confusable(WORDS[2], WORDS[3]));
});

test("une question : quatre choix, une seule bonne réponse", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { choices } = planOf(seed).question(WORDS[0], "french");
    assert.strictEqual(choices.length, 4);
    assert.ok(choices.includes(WORDS[0]));
    assert.ok(!choices.includes(WORDS[1]), "un synonyme serait juste aussi");
    assert.strictEqual(new Set(choices).size, 4);
  }
});

test("une question d'un petit thème prend ses autres choix dans tout le lexique", () => {
  assert.strictEqual(planOf().question(WORDS[6], "hakka").choices.length, 4);
});

test("les thèmes : ordre alphabétique, les mots sans thème à la fin", () => {
  const themes = planOf().themes({ aller: { box: 1, due: 0 } });
  same(themes.map((t) => [t.name, t.seen, t.total, t.sentences]),
    [["Salutations", 0, 1, 0], ["Verbes", 1, 6, 1], ["Autres mots", 0, 1, 0]]);
});

test("une leçon découvre les mots nouveaux, puis les demande dans les deux sens", () => {
  const steps = planOf().lesson("Verbes", { aimer1: { box: 2, due: 9 } });
  const discovered = steps.filter((s) => s.type === "discover").map((s) => s.word.id);
  same(discovered, ["aimer2", "aller", "boire", "attendre", "attraper"]);
  for (const ask of ["french", "hakka"]) {
    same(steps.filter((s) => s.ask === ask).map((s) => s.word.id).sort(), [...discovered].sort());
  }
  assert.strictEqual(steps.at(-1).type, "sentence");
});

test("un thème déjà vu : la leçon reprend les mots les moins sûrs, sans les redécouvrir", () => {
  const progress = Object.fromEntries(WORDS.map((w, i) => [w.id, { box: w.id === "boire" ? 1 : 3, due: i }]));
  const steps = planOf().lesson("Verbes", progress);
  assert.ok(!steps.some((s) => s.type === "discover"));
  assert.ok(steps.some((s) => s.word?.id === "boire"));
});

test("les paires ne contiennent jamais deux mots de même sens", () => {
  for (let seed = 1; seed <= 100; seed++) {
    const ids = planOf(seed).pairs("Verbes").map((w) => w.id);
    assert.strictEqual(ids.length, 5);
    assert.ok(!(ids.includes("aimer1") && ids.includes("aimer2")));
  }
});

test("une phrase n'est jamais proposée déjà dans l'ordre", () => {
  for (let seed = 1; seed <= 100; seed++) {
    const { order } = planOf(seed).sentenceStep(SENTENCE);
    same([...order].sort(), [0, 1, 2]);
    assert.ok(!LessonPlan.isOrdered(SENTENCE, order));
  }
});

test("deux mots identiques d'une phrase s'échangent", () => {
  const twice = { words: [WORDS[2], WORDS[7], WORDS[2]] };
  assert.ok(LessonPlan.isOrdered(twice, [2, 1, 0]));
  assert.ok(!LessonPlan.isOrdered(twice, [0, 2, 1]));
  assert.ok(!LessonPlan.isOrdered(twice, [0, 1]));
});

test("la notation : réussi, le mot s'espace ; raté, il revient demain", () => {
  let progress = {};
  const dues = [];
  for (let i = 0; i < 6; i++) { progress = LessonPlan.grade(progress, "a", true, 100); dues.push(progress.a.due - 100); }
  same(dues, [1, 3, 7, 14, 30, 30]);
  same(LessonPlan.grade(progress, "a", false, 100).a, { box: 1, due: 101 });
});

test("à revoir : les mots échus, les moins sûrs d'abord", () => {
  const progress = { aller: { box: 3, due: 10 }, boire: { box: 1, due: 10 }, je: { box: 1, due: 11 } };
  same(planOf().due(progress, 10).map((w) => w.id), ["boire", "aller"]);
  assert.strictEqual(planOf().review(progress, 10).length, 2);
});

test("le jour change à minuit chez l'apprenant", () => {
  const at = (iso, offset) => ({ getTime: () => Date.parse(iso), getTimezoneOffset: () => offset });
  const tahiti = 600; // UTC-10
  assert.strictEqual(LessonPlan.today(at("2026-12-26T09:59:00Z", tahiti)) + 1, LessonPlan.today(at("2026-12-26T10:00:00Z", tahiti)));
});

test("le déroulé : une question ratée revient, le mot est noté une fois, comme raté", () => {
  const [a, b] = WORDS.slice(2, 4);
  const run = new LessonRun([{ type: "discover", word: a }, { type: "choice", word: a }, { type: "choice", word: b }, { type: "choice", word: a }]);
  assert.strictEqual(run.answer(true), null);   // découvert
  assert.strictEqual(run.answer(false), null);  // a, raté : revient à la fin
  same(run.answer(true), { id: "boire", ok: true });
  assert.strictEqual(run.answer(true), null);   // a, encore une question à venir
  same(run.answer(true), { id: "aller", ok: false });
  assert.strictEqual(run.step, null);
  same([run.done, run.total, run.firstTry, run.questions], [4, 4, 2, 3]);
});

test("à l'écoute : jamais un homophone parmi les choix", () => {
  const spoken = WORDS.map((w) => ({ ...w, sound: `/son/${w.id}`, pinyin: ["boire", "attendre"].includes(w.id) ? "ten3" : w.pinyin }));
  for (let seed = 1; seed <= 100; seed++) {
    const { choices } = planOf(seed, spoken).question(spoken[3], "listen");
    assert.strictEqual(choices.length, 4);
    assert.ok(!choices.some((w) => w.id === "attendre"));
  }
});

test("les mots qui ont un son sont d'abord demandés à l'oreille", () => {
  const words = WORDS.map((w) => ({ ...w, sound: w.id === "boire" ? "/son/boire" : "" }));
  const asks = planOf(1, words).lesson("Verbes", {}).filter((s) => s.type === "choice" && s.word.id === "boire").map((s) => s.ask);
  same(asks, ["listen", "hakka"]);
});
