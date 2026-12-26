// « Écouter » : la liste des sons et leur enchaînement (ListenPlan.js).
const test = require("node:test");
const assert = require("node:assert");
const { createContext, loadScripts } = require("./helpers/load.js");

const { LessonPlan, ListenPlan, ListenPlayer } = loadScripts(createContext(), [
  { file: "LessonPlan.js", exports: ["LessonPlan"] },
  { file: "ListenPlan.js", exports: ["ListenPlan", "ListenPlayer"] },
]);
// Les objets viennent d'un autre contexte vm : comparés par leur contenu.
const same = (a, b) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b);

const word = (id, themes, sound = `/${id}.mp3`) => ({ id, simp: id, trad: id, pinyin: id, french: `fr-${id}`, themes, sound });
const WORDS = [word("a", ["Un", "Deux"]), word("b", ["Un"]), word("muet", ["Un"], ""), word("c", ["Deux"]), word("seul", ["Trois"], "")];
const SENTENCE = { id: "p", french: "fr-p", themes: ["Un"], sound: "/p.mp3", words: [WORDS[0], WORDS[1]] };
const plan = new LessonPlan({ words: WORDS, sentences: [SENTENCE] });
const sounds = (items) => items.map((i) => i.sound);

/** Une sortie qui note ce qu'on entend. `hold` : une étape qui ne finit pas. */
function recorder({ missing = [], hold = null } = {}) {
  const log = [];
  const say = (what, value) => { log.push(what); return what === hold ? new Promise(() => {}) : Promise.resolve(value); };
  return {
    log, stop() {},
    sound: (url) => say(url, missing.includes(url) ? null : 2),
    speak: (text) => say(text),
    silence: (s) => (s === ListenPlan.GAP ? Promise.resolve() : say(`blanc ${s}`)),
  };
}
function playerOf(out, settings = {}) {
  const player = new ListenPlayer(out);
  player.settings = { ...ListenPlan.DEFAULTS, ...settings };
  return player;
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("les étapes d'un mot, selon la formule et la place du français", () => {
  const steps = (format, french) => ListenPlan.steps({ format, french });
  same(steps("chain", "after"), ["hakka", "french"]);
  same(steps("chain", "none"), ["hakka"]);
  same(steps("repeat", "after"), ["hakka", "french", "pause"]);
  same(steps("repeat", "before"), ["french", "hakka", "pause"]);
  same(steps("drill", "after"), ["hakka", "hakka", "french", "pause", "hakka"]);
  same(steps("drill", "after"), ["hakka", "hakka", "french", "pause", "hakka"]); // FORMATS n'est pas modifié
});

test("seulement ce qui a un son, une fois, thème après thème", () => {
  same(sounds(ListenPlan.items(plan, ["Un", "Deux"])), ["/a.mp3", "/b.mp3", "/c.mp3"]);
  same(sounds(ListenPlan.items(plan, ["Un"], { sentences: true })), ["/a.mp3", "/b.mp3", "/p.mp3"]);
  same(sounds(ListenPlan.items(plan, ["Un", "Deux"], { shuffle: true })).sort(), ["/a.mp3", "/b.mp3", "/c.mp3"]);
  same(ListenPlan.themes(plan), [{ name: "Deux", words: 2, sentences: 0 }, { name: "Un", words: 2, sentences: 1 }]);
});

test("le français lu à voix haute", () => {
  assert.strictEqual(ListenPlan.spoken("Père (poli)"), "Père, poli");
  assert.strictEqual(ListenPlan.spoken("(fam.) aider qqn ; assister / seconder"), "fam., aider quelqu'un, assister, seconder");
  assert.strictEqual(ListenPlan.spoken(null), "");
});

test("des réglages abîmés ou inconnus reviennent à ceux de départ", () => {
  same(ListenPlan.settings(null), { ...ListenPlan.DEFAULTS });
  same(ListenPlan.settings({ format: "constructor", french: "none", loop: "oui", shuffle: true }),
    { format: "repeat", french: "none", sentences: false, shuffle: true, loop: false });
});

test("le blanc suit la durée du son, sans excès", () => {
  assert.strictEqual(ListenPlan.pause(0.2), 2);
  assert.strictEqual(ListenPlan.pause(2), 3.8);
  assert.strictEqual(ListenPlan.pause(60), 12);
});

test("la liste s'enchaîne jusqu'au bout, puis se relance du début", async () => {
  const out = recorder();
  const player = playerOf(out);
  await player.load(ListenPlan.items(plan, ["Un"]));
  assert.deepStrictEqual(out.log, ["/a.mp3", "fr-a", "blanc 3.8", "/b.mp3", "fr-b", "blanc 3.8"]);
  assert.ok(player.finished && !player.playing);
  out.log.length = 0;
  await player.play();
  assert.strictEqual(out.log[0], "/a.mp3");
});

test("pause puis lecture : le mot est redit, un seul enchaînement continue", async () => {
  const out = recorder({ hold: "fr-b" });
  const player = playerOf(out, { format: "chain" });
  player.load(ListenPlan.items(plan, ["Un", "Deux"]));
  await tick();
  assert.strictEqual(out.log.at(-1), "fr-b");
  player.pause();
  assert.ok(!player.playing);
  out.log.length = 0;
  player.play();
  await tick();
  assert.deepStrictEqual(out.log, ["/b.mp3", "fr-b"]);
  player.move(1);
  await tick();
  assert.deepStrictEqual(out.log.slice(2), ["/c.mp3", "fr-c"]);
});

test("suivant et précédent restent dans la liste, ou bouclent", () => {
  const player = playerOf(recorder({ hold: "/a.mp3" }), { format: "chain" });
  player.load(ListenPlan.items(plan, ["Un"]));
  player.move(-1);
  assert.strictEqual(player.index, 0);
  player.move(5);
  assert.strictEqual(player.index, 1);
  player.settings.loop = true;
  player.move(1);
  assert.strictEqual(player.index, 0);
  player.pause();
});

test("un son absent se saute ; si tous manquent, la lecture s'arrête, même en boucle", async () => {
  const out = recorder({ missing: ["/a.mp3"] });
  await playerOf(out, { format: "chain" }).load(ListenPlan.items(plan, ["Un"]));
  assert.deepStrictEqual(out.log, ["/a.mp3", "/b.mp3", "fr-b"]);
  const down = playerOf(recorder({ missing: ["/a.mp3", "/b.mp3"] }), { loop: true });
  await down.load(ListenPlan.items(plan, ["Un"]));
  assert.ok(down.failed && !down.playing);
  assert.strictEqual(down.index, 0);
});

test("une liste vide ne lance rien", async () => {
  const player = playerOf(recorder());
  await player.load([]);
  assert.ok(!player.playing && player.item === null);
});
