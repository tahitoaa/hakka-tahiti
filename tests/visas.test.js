// Tests for Visas.html (visas.js): the reason of a 👎 shown as a warning.
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts, makeDocumentStub } = require("./helpers/load");

async function load(visas) {
  const context = createContext({ document: makeDocumentStub(), localStorage: { getItem: () => null, setItem: () => {} },
    answer: { me: "toa", can_decide: false, decisions: [], visas: visas.map((v) => ({ target_type: "addition", target_key: "1", comment: "", ...v })) } });
  loadScripts(context, [{ file: "AdditionList.js", exports: ["AdditionList"] }, { file: "visas.js", exports: ["Visas"] }]);
  context.AdditionList.request = async () => context.answer;
  await context.Visas.load();
  return context.Visas;
}

test("la raison d'un 👎 est affichée, échappée, avec le nom", async () => {
  const V = await load([{ user: "toa", name: "Toa", opinion: "ko", comment: "ton <5> et non 1" }]);
  const html = V.html("addition", 1);
  assert.match(html, /class="vz-warn">⚠ <b>Toa<\/b> : ton &lt;5&gt; et non 1</);
  assert.doesNotMatch(html, /💬/);
});

test("pas d'avertissement pour un 👍, ni pour un 👎 sans raison", async () => {
  const V = await load([{ user: "toa", name: "Toa", opinion: "ko" }, { user: "ana", name: "Ana", opinion: "ok", comment: "bien" }]);
  const html = V.html("addition", 1);
  assert.doesNotMatch(html, /vz-warn/);
  assert.match(html, /💬 1/);
});