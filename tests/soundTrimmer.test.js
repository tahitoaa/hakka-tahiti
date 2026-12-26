// SoundTrimmer (SoundTrimmer.js) : les bornes proposées et les noms des sons rognés.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts, makeDocumentStub } = require("./helpers/load");

const context = createContext({ document: makeDocumentStub(), ArrayBuffer, DataView, Float32Array });
loadScripts(context, [
  { file: "AudioCutter.js", exports: ["AudioCutter"] },
  { file: "SoundTrimmer.js", exports: ["SoundTrimmer"] },
]);
const { SoundTrimmer } = context;
const plain = (x) => JSON.parse(JSON.stringify(x));

/** [[secondes, amplitude], …] → { rate, samples } (un sifflement à 200 Hz). */
function audio(parts, rate = 8000) {
  const out = [];
  for (const [seconds, level] of parts) for (let i = 0; i < seconds * rate; i++) out.push(level * Math.sin((2 * Math.PI * 200 * out.length) / rate));
  return { rate, samples: Float32Array.from(out) };
}
const near = (cut, start, end) => {
  assert.ok(Math.abs(cut.start - start) < 0.03, `début ${cut.start}, attendu ${start}`);
  assert.ok(Math.abs(cut.end - end) < 0.03, `fin ${cut.end}, attendue ${end}`);
};

test("les bornes proposées entourent la voix, avec une marge", () => {
  near(SoundTrimmer.suggest(audio([[0.5, 0.001], [0.6, 0.5], [0.7, 0.001]])), 0.46, 1.18);
});

test("deux syllabes séparées par un silence restent ensemble", () => {
  near(SoundTrimmer.suggest(audio([[0.4, 0.001], [0.3, 0.5], [0.5, 0.001], [0.3, 0.5], [0.4, 0.001]])), 0.36, 1.58);
});

test("le silence numérique d'un MP3 ne fait pas passer le souffle pour de la voix", () => {
  near(SoundTrimmer.suggest(audio([[0.3, 0], [0.5, 0.002], [0.5, 0.5], [0.4, 0.002], [0.2, 0]])), 0.76, 1.38);
});

test("sans silence à couper, ou sans son : tout l'audio", () => {
  assert.deepEqual(plain(SoundTrimmer.suggest(audio([[0.8, 0.5]]))), { start: 0, end: 0.8 });
  assert.deepEqual(plain(SoundTrimmer.suggest(audio([[0.8, 0]]))), { start: 0, end: 0.8 });
});

test("les bornes se lisent dans le nom du fichier", () => {
  const original = "w-1.0a1b2c3d.mp3", name = SoundTrimmer.nameFor(original, { start: 0.12, end: 0.8 });
  assert.equal(name, "w-1.0a1b2c3d.120-800.wav");
  assert.deepEqual(plain(SoundTrimmer.cutOf(name)), { start: 0.12, end: 0.8 });
  assert.equal(SoundTrimmer.cutOf(original), null);
  assert.deepEqual(plain(SoundTrimmer.files([name, original])), { original, trimmed: name });
  assert.deepEqual(plain(SoundTrimmer.files(["w-1.ffffffff.1-2.wav", original])), { original, trimmed: null });
});

test("chercher un mot : caractères, pinyin sans accent ni exposant, français, thème", () => {
  const item = { hanzi: "我", pinyin: "ngai²", french: "Élève", theme: "école" };
  for (const query of ["", "我", "ngai2", "eleve", "NGAI eco"]) assert.ok(SoundTrimmer.matches(item, query), query);
  assert.ok(!SoundTrimmer.matches(item, "maison"));
});
