// Tests for variant_mention.js: the « Variantes : … » mention proposed in the
// observations of every addition of a variant group (an equivalence relation).
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts } = require("./helpers/load");

function load(groups) {
  const store = {};
  const context = createContext({
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    VariantPanel: { of: async () => groups },
  });
  loadScripts(context, [{ file: "variant_mention.js", exports: ["VariantMention"] }]);
  return context.VariantMention;
}

const M = (pid, hanzi, pinyin, type = "addition") => ({ platform_id: pid, hanzi, pinyin, type, french: "", variant_label: "variante" });

test("line: the other members, sorted, no duplicates", () => {
  const V = load({});
  assert.equal(V.line([]), "");
  assert.equal(V.line([M("b", "狗", "keu3"), M("c", "碗", "von3"), M("d", "碗", "von3")]), "Variantes : 狗 keu3 · 碗 von3");
});

test("withLine: added, replaced in place, removed", () => {
  const V = load({});
  assert.equal(V.withLine("", "Variantes : 狗 keu3"), "Variantes : 狗 keu3");
  assert.equal(V.withLine("Mot rare.", "Variantes : 狗 keu3"), "Mot rare.\nVariantes : 狗 keu3");
  assert.equal(V.withLine("Mot rare.\nVariantes : 狗 keu3\nVu à Papeete.", "Variantes : 狗 keu3 · 犬 kian3"),
    "Mot rare.\nVariantes : 狗 keu3 · 犬 kian3\nVu à Papeete.");
  assert.equal(V.withLine("Mot rare.\nVariantes : 狗 keu3", ""), "Mot rare.");
});

test("proposal: add, then nothing once written, update when the group changes, remove when alone", async () => {
  const V = load({ a: [M("b", "狗", "keu3")] });
  const a = { id: 1, platform_id: "a", observations: "" };
  assert.equal(V.proposal(a), null);              // not loaded yet
  await V.load([a]);
  assert.equal(V.proposal(a).action, "add");
  a.observations = V.proposal(a).next;
  assert.equal(V.proposal(a), null);
  a.observations = "Variantes : 犬 kian3";
  assert.equal(V.proposal(a).action, "update");
  const alone = { id: 2, platform_id: "z", observations: "Variantes : 狗 keu3" };
  assert.equal(V.proposal(alone).action, "remove");
  assert.equal(V.proposal(alone).next, "");
});

test("dismiss: the same proposal no longer shown, a new one is", async () => {
  const groups = { a: [M("b", "狗", "keu3")] };
  const V = load(groups);
  const a = { id: 1, platform_id: "a", observations: "" };
  await V.load([a]);
  V.dismiss(a);
  assert.equal(V.proposal(a), null);
  groups.a = [M("b", "狗", "keu3"), M("c", "犬", "kian3")];
  await V.load([a]);
  assert.equal(V.proposal(a).action, "add");
});

test("targets: the whole group gets the mention (equivalence)", async () => {
  const V = load({ a: [M("b", "狗", "keu3"), M("w", "犬", "kian3", "word")], b: [M("a", "狗", "gieu2"), M("w", "犬", "kian3", "word")] });
  const a = { id: 1, platform_id: "a", observations: "" };
  const b = { id: 2, platform_id: "b", observations: "" };
  V.setFinder((pid) => ({ a, b }[pid] || null));
  await V.load([a, b]);
  assert.equal(V.targets(a).map((x) => x.id).join(","), "1,2");   // the lexicon word has no observations here
});
