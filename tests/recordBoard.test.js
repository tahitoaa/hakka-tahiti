// Tests for RecordBoard (RecordBoard.js): what is to record, the states, the
// filters and the furigana of an expression.
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts } = require("./helpers/load");

function load() {
  const context = createContext({});
  loadScripts(context, [{ file: "RecordBoard.js", exports: ["RecordBoard"] }]);
  return context.RecordBoard;
}

const items = [
  { id: "1", step: "a_enregistrer", kind: "word", hanzi: "斧", pinyin: "bu3", french: "hache", theme: "Outils", origin: "Lexique", filename: "bu3.wav" },
  { id: "2", step: "prise", kind: "word", hanzi: "刀", pinyin: "do1", french: "couteau", theme: "Outils, Cuisine", origin: "Ajout", rec: { audio: false }, filename: "do1.wav" },
  { id: "3", step: "pret", kind: "expression", hanzi: "我 爱", pinyin: "ngai2 oi4", french: "j'aime", theme: "", origin: "Ajout", rec: { audio: true }, filename: "我爱.wav" },
  { id: "4", step: "pret", kind: "word", hanzi: "涯", pinyin: "ngai2", french: "moi", theme: "", origin: "Lexique", rec: null, homophone: "𠊎", filename: "ngai2.wav" },
  { id: "5", step: "a_valider", kind: "word", hanzi: "猫", pinyin: "miau1", french: "chat", theme: "", origin: "Ajout", filename: "miau1.wav" },
];

test("states: dans une prise, ce n'est plus à enregistrer (ni compté)", () => {
  const R = load();
  const inPrise = { id: "6", step: "prise", kind: "word", hanzi: "屋", pinyin: "wuk5", rec: { audio: false, session: { id: 1, status: "to_process" } } };
  const checked = { id: "7", step: "prise", kind: "word", hanzi: "家", pinyin: "ka1", rec: { audio: false, session: null } };
  assert.equal(R.state(inPrise), "inprise");
  assert.equal(R.state(checked), "todo");
  assert.deepEqual([...R.filter([inPrise, checked], { state: "todo" })].map((it) => it.id), ["7"]);
});

test("states: à faire (rien, ou coché), prêts, couverts ; le reste n'est pas à enregistrer", () => {
  const R = load();
  assert.deepEqual(items.filter((it) => R.recordable(it)).map((it) => R.state(it)), ["todo", "todo", "ready", "covered"]);
  assert.deepEqual([...R.filter(items, { state: "todo" })].map((it) => it.id), ["1", "2"]);
  assert.deepEqual([...R.filter(items, {})].map((it) => it.id), ["1", "2", "3", "4"]);
});

test("filter: type, thème (plusieurs par élément), origine, recherche", () => {
  const R = load();
  const ids = (f) => [...R.filter(items, f)].map((it) => it.id);
  assert.deepEqual(ids({ kind: "expression" }), ["3"]);
  assert.deepEqual(ids({ theme: "Cuisine" }), ["2"]);
  assert.deepEqual(ids({ origin: "Lexique" }), ["1", "4"]);
  assert.deepEqual(ids({ query: "couteau" }), ["2"]);
  assert.deepEqual(ids({ query: "我爱.wav" }), ["3"]);
});

test("furigana: un caractère, une syllabe ; sinon le tout", () => {
  const R = load();
  assert.deepEqual([...R.furigana("我 爱 屋家", "ngai2 oi4 wuk5ka1")].map((p) => [...p]), [["我", "ngai2"], ["爱", "oi4"], ["屋", "wuk5"], ["家", "ka1"]]);
  assert.deepEqual([...R.furigana("我爱", "ngai2")].map((p) => [...p]), [["我爱", "ngai2"]]);
});

test("applyRecorded: coché, une version, décoché", () => {
  const R = load();
  const it = { step: "a_enregistrer", rec: null };
  R.applyRecorded(it, { audio: false, versions: [], session: null });
  assert.equal(it.step, "prise");
  R.applyRecorded(it, { audio: true, seconds: 1.2, versions: [{ id: 3, mine: true }], session: null });
  assert.equal(it.step, "pret");
  assert.equal(it.rec.versions.length, 1);
  R.applyRecorded(it, null);
  assert.equal(it.step, "a_enregistrer");
  assert.equal(it.rec, null);
});

test("labels: étiquettes Audacity d'une prise en série (début, fin, nom sans .wav)", () => {
  const R = load();
  assert.equal(R.labels([{ name: "bu3.wav", t: 2.5 }, { name: "我爱.wav", t: 5 }]), "0.000\t2.500\tbu3\r\n2.500\t5.000\t我爱\r\n");
  assert.equal(R.labels([]), "");
  assert.equal(R.clock(125.7), "02:05");
});

test("cut: l'expression mot par mot, sinon d'un seul bloc", () => {
  const R = load();
  const plain = (groups) => [...groups].map((g) => [...g].map((p) => [...p]));
  assert.deepEqual(plain(R.cut("我 爱 屋家", "ngai2 oi4 wuk5ka1")), [[["我", "ngai2"]], [["爱", "oi4"]], [["屋", "wuk5"], ["家", "ka1"]]]);
  // Les mots ne s'alignent pas : un seul groupe, caractère par caractère.
  assert.deepEqual(plain(R.cut("我爱 屋家", "ngai2 oi4 wuk5ka1")), [[["我", "ngai2"], ["爱", "oi4"], ["屋", "wuk5"], ["家", "ka1"]]]);
  assert.match(R.cutHtml({ hanzi: "我 屋家", pinyin: "ngai2 wuk5ka1" }), /<span class="rec-word"><ruby class="hanzi">我.*<\/span><span class="rec-word"><ruby class="hanzi">屋/);
});

test("counts: chaque élément à une seule étape -- Prises = les éléments des prises à traiter, découpés ou non", () => {
  const R = load();
  const board = Object.create(R.prototype);
  const s1 = { id: 1, status: "to_process" }, done = { id: 3, status: "processed" };
  board.items = [
    ...items,
    { id: "6", step: "prise", kind: "word", rec: { audio: false, session: s1 }, filename: "a.wav" },
    // Déjà découpé, sa prise pas encore traitée : toujours dans « Prises », pas dans « Validés ».
    { id: "7", step: "pret", kind: "word", rec: { audio: true, session: s1 }, filename: "b.wav" },
    { id: "8", step: "pret", kind: "word", rec: { audio: true, session: done }, filename: "c.wav" },
  ];
  board.sessions = [];
  assert.deepEqual(JSON.parse(JSON.stringify(board.counts())), { a_enregistrer: 2, prises: 2 });
  assert.equal(R.journeyStep(board.items[6]), "prises");
  assert.equal(R.journeyStep(board.items[7]), "");
  assert.equal(R.journeyStep(items[4]), "");     // à valider : pas une étape d'enregistrement
});
