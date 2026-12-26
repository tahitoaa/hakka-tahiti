// Le zip d'e-reo lu dans le navigateur (PlatformExport.js) et ce qu'il y a à
// envoyer pour les leçons (PlatformSounds.js).
const test = require("node:test");
const assert = require("node:assert");
const zlib = require("node:zlib");
const { Duplex } = require("node:stream");
const { createContext, loadScripts, makeDocumentStub } = require("./helpers/load.js");

/** « deflate-raw », connu des navigateurs, manque à DecompressionStream dans les
    Node 20 anciens : zlib le remplace alors. */
function inflateStream() {
  try { new DecompressionStream("deflate-raw"); return DecompressionStream; } catch { /* Node ancien */ }
  return function () { return Duplex.toWeb(zlib.createInflateRaw()); };
}

const { PlatformExport, PlatformSounds } = loadScripts(
  createContext({ document: makeDocumentStub(), TextDecoder, Response, DecompressionStream: inflateStream(), Blob }),
  [{ file: "PlatformExport.js", exports: ["PlatformExport"] }, { file: "PlatformSounds.js", exports: ["PlatformSounds"] }],
);

/** CRC-32 à la main : zlib.crc32 n'existe qu'à partir de Node 20.15 / 22.2. */
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Un zip minimal ; `deflate` : les fichiers à compresser. */
function zip(files, deflate = []) {
  const locals = [], central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content), n = Buffer.from(name);
    const data = deflate.includes(name) ? zlib.deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(n.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(deflate.includes(name) ? 8 : 0, 10); cd.writeUInt32LE(crc32(raw), 16);
    cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(offset, 42);
    locals.push(local, n, data); central.push(cd, n);
    offset += 30 + n.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Blob([...locals, directory, end]);
}

const WORDS = { "w-1": { audio: "F47E.wav" }, "w-2": { audio: "" }, "w-3": { audio: "perdu.wav" }, "w-4": { audio: "autre" } };
const FILES = {
  "export/wordCorpus.json": JSON.stringify(WORDS),
  "export/expressionCorpus.json": JSON.stringify({ "e-1": { audio: "abcd" } }),
  "export/themeCorpus.json": "{}",
  "export/audio/f47e": "son 1", "export/audio/abcd.wav": "son 2", "export/audio/W-4.wav": "son 4", "__MACOSX/audio/perdu.wav": "x",
};
const crc = (text) => crc32(Buffer.from(text)).toString(16).padStart(8, "0");

test("le zip : corpus et audios, compressés ou non, sans les fichiers de macOS", async () => {
  const file = zip(FILES, ["export/wordCorpus.json", "export/audio/f47e"]);
  const entries = await PlatformExport.entries(file);
  assert.strictEqual(entries.length, 6);
  const corpora = await PlatformExport.corpora(file);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(corpora.words)), WORDS);
  assert.strictEqual(corpora.folder, "export");
  assert.strictEqual(await (await PlatformExport.read(file, entries.find((e) => e.name.endsWith("f47e")))).text(), "son 1");
});

test("un zip sans corpus, ou qui n'en est pas un, est refusé", async () => {
  await assert.rejects(() => PlatformExport.corpora(zip({ "a.txt": "a" })), /wordCorpus\.json absent/);
  await assert.rejects(() => PlatformExport.entries(new Blob(["x".repeat(100)])), /pas un zip/);
});

async function plan(stored) {
  const file = zip(FILES), entries = await PlatformExport.entries(file);
  return PlatformSounds.plan(await PlatformExport.corpora(file, entries), entries, stored);
}

test("les sons à envoyer : par le champ audio, sinon par l'identifiant", async () => {
  const p = await plan([]);
  assert.deepStrictEqual([...p.todo].map((t) => t.name),
    [`w-1.${crc("son 1")}.mp3`, `w-4.${crc("son 4")}.mp3`, `e-1.${crc("son 2")}.mp3`]);
  assert.deepStrictEqual([p.ready, p.missing, p.stale.length], [0, 1, 0]);
});

test("un son déjà en ligne ne repart pas ; un audio changé remplace l'ancien", async () => {
  const p = await plan([`w-1.${crc("son 1")}.mp3`, "e-1.00000000.mp3", "retiré.00000000.mp3"]);
  assert.strictEqual(p.ready, 1);
  assert.deepStrictEqual([...p.todo].map((t) => t.name), [`w-4.${crc("son 4")}.mp3`, `e-1.${crc("son 2")}.mp3`]);
  assert.deepStrictEqual([...p.stale], ["e-1.00000000.mp3"]);
});

test("un son rogné survit à un nouvel envoi, sauf si l'audio a changé sur e-reo", async () => {
  const p = await plan([`w-1.${crc("son 1")}.mp3`, `w-1.${crc("son 1")}.120-800.wav`, "e-1.00000000.mp3", "e-1.00000000.5-90.wav"]);
  assert.strictEqual(p.ready, 1);
  assert.deepStrictEqual([...p.stale], ["e-1.00000000.mp3", "e-1.00000000.5-90.wav"]);
});
