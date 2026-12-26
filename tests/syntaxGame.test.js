// « La phrase qui pousse » : parcours, parties et progression (SyntaxGame.js),
// sur les vraies phrases du parcours (syntax_seed.json).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { createContext, loadScripts } = require("./helpers/load.js");

const { LessonRun, SyntaxGame } = loadScripts(createContext(), [
  { file: "LessonPlan.js", exports: ["LessonPlan", "LessonRun"] },
  { file: "SyntaxGame.js", exports: ["SyntaxGame"] },
]);

const seed = JSON.parse(fs.readFileSync(path.join(__dirname, "../hakkadbapp/syntax_seed.json"), "utf8"));
const PATH = {
  words: Object.fromEntries(Object.entries(seed.words).map(([k, w]) => [k, { simp: k, trad: k, pinyin: k, french: w.french, sound: "" }])),
  stages: seed.stages.map((s) => ({ title: s.title, structures: s.structures.map((x) => ({
    id: x.id, title: x.title, review: !!x.review, sentences: x.sentences.map(([zh, french]) => ({ french, words: zh.split(" "), sound: "" })) })) })),
};
const seeded = (n) => () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
const gameOf = (n = 1) => new SyntaxGame(PATH, seeded(n));
const find = (game, text) => game.structures.flatMap((s) => s.sentences).find((s) => s.text === text);
const passedAll = (game, due = 0) => Object.fromEntries(game.structures.map((s) => [s.id, { box: 1, due, passed: true }]));

test("une phrase vient d'une phrase connue, un mot en moins", () => {
  const game = gameOf();
  const { from, at } = game.parent(find(game, "我 唔 食 鱼"));
  assert.deepStrictEqual([from.text, at], ["我 食 鱼", 1]);
  assert.strictEqual(game.parent(find(game, "我 去")), null);
});

test("deux façons de dire la même chose sont justes toutes les deux", () => {
  const game = gameOf();
  const target = find(game, "你 去 無");
  assert.ok(game.answer(target, find(game, "你 去 唔 去").words));
  assert.strictEqual(game.answer(target, find(game, "你 去").words), null);
});

test("chaque partie est faisable, avec une seule bonne réponse par choix", () => {
  for (let n = 1; n <= 40; n++) {
    const game = gameOf(n);
    for (const { id } of game.structures) {
      const steps = game.session(id, passedAll(game));
      for (const step of steps) {
        assert.ok(step.sentence, id);
        if (step.type === "pick") {
          assert.strictEqual(step.choices.length, 3, id);
          assert.strictEqual(new Set(step.choices.map((c) => c.french)).size, 3);
          assert.ok(step.choices.includes(step.sentence));
        } else if (step.type === "grow") {
          const words = [...step.from.words.slice(0, step.at), step.sentence.words[step.at], ...step.from.words.slice(step.at)];
          assert.strictEqual(game.answer(step.sentence, words), step.sentence);
        } else if (step.type === "build") {
          assert.strictEqual([...step.order].sort((a, b) => a - b).join(), step.words.map((_, i) => i).join());
          assert.ok(step.words.length > step.sentence.words.length);
          const start = step.order.slice(0, step.sentence.words.length).map((i) => step.words[i]);
          assert.notStrictEqual(SyntaxGame.text(start), step.sentence.text, "réponse toute faite");
        }
      }
    }
  }
});

test("une partie n'emploie que des constructions déjà vues", () => {
  const game = gameOf(3);
  const known = new Set(game.upTo("non").map((s) => s.structure));
  for (const step of game.session("non", { agir: { box: 1, due: 5, passed: true } })) {
    for (const s of [step.sentence, ...(step.choices || []), ...(step.from ? [step.from] : [])]) assert.ok(known.has(s.structure));
  }
});

test("réussir ouvre la suite ; trop d'erreurs, non", () => {
  const game = gameOf();
  assert.ok(game.isOpen("agir", {}));
  assert.ok(!game.isOpen("objet", {}));
  const steps = game.session("agir");
  const questions = steps.filter((s) => s.type !== "model");
  const won = SyntaxGame.grade({}, steps, questions.slice(0, 2), 100);
  assert.ok(won.agir.passed && game.isOpen("objet", won));
  assert.strictEqual(won.agir.due, 101);
  const lost = SyntaxGame.grade({}, steps, questions.slice(0, 5), 100);
  assert.ok(!lost.agir.passed && !game.isOpen("objet", lost));
});

test("rejouer avant l'heure n'espace pas les révisions, rater rapproche sans refermer", () => {
  const game = gameOf();
  const steps = game.session("agir");
  const before = { agir: { box: 3, due: 107, passed: true } };
  assert.strictEqual(SyntaxGame.grade(before, steps, [], 100).agir.box, 3);
  const after = SyntaxGame.grade(before, steps, steps.filter((s) => s.type !== "model"), 100).agir;
  assert.deepStrictEqual({ ...after }, { box: 1, due: 101, passed: true });
});

test("la révision mêle les constructions à revoir", () => {
  const game = gameOf(5);
  const progress = { ...passedAll(game, 200), non: { box: 1, due: 90, passed: true }, objet: { box: 2, due: 100, passed: true } };
  assert.deepStrictEqual([...new Set(game.review(progress, 100).map((s) => s.sentence.structure))].sort(), ["non", "objet"]);
  assert.strictEqual(game.review(passedAll(game, 200), 100).length, 0);
});

test("une étape ratée revient, et n'est comptée qu'une fois", () => {
  const steps = gameOf().session("agir").filter((s) => s.type !== "model").slice(0, 2);
  const run = new LessonRun(steps);
  run.answer(false); run.answer(true); run.answer(false); run.answer(true);
  assert.strictEqual(run.step, null);
  assert.deepStrictEqual([run.failed.length, run.failed[0] === steps[0], run.firstTry], [1, true, 1]);
});

test("une phrase s'entend mot à mot, jamais avec un mot manquant", () => {
  const word = (simp, sound) => ({ simp, sound });
  const words = [word("我", "a.mp3"), word("唔", "b.mp3"), word("食", "c.mp3")];
  const sounds = (sentence) => [...SyntaxGame.sounds(sentence)];
  assert.deepStrictEqual(sounds({ sound: "", words }), ["a.mp3", "b.mp3", "c.mp3"]);
  assert.deepStrictEqual(sounds({ sound: "phrase.mp3", words }), ["phrase.mp3"]);
  assert.deepStrictEqual(sounds({ sound: "", words: [words[0], word("唔", ""), words[2]] }), []);
});
