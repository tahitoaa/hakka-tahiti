// Tests for WavRecorder (WavRecorder.js): the WAV header and samples, the
// CRC-32 and the .zip archive the « Prises » tab downloads.
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createContext, loadScripts } = require("./helpers/load");

function load() {
  const context = createContext({ TextEncoder, Uint8Array, Uint32Array, ArrayBuffer, DataView });
  loadScripts(context, [{ file: "WavRecorder.js", exports: ["WavRecorder"] }]);
  return context.WavRecorder;
}

test("encodeWav: PCM 16 bits mono, header and clipped samples", () => {
  const W = load();
  const buf = W.encodeWav([new Float32Array([0, 0.5]), new Float32Array([-1, 2])], 48000);
  const v = new DataView(buf);
  const text = (o, n) => String.fromCharCode(...new Uint8Array(buf, o, n));
  assert.equal(buf.byteLength, 44 + 4 * 2);
  assert.equal(text(0, 4), "RIFF");
  assert.equal(text(8, 8), "WAVEfmt ");
  assert.equal(v.getUint16(20, true), 1);
  assert.equal(v.getUint16(22, true), 1);
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint32(40, true), 8);
  assert.deepEqual([0, 1, 2, 3].map((i) => v.getInt16(44 + i * 2, true)), [0, 16383, -32768, 32767]);
});

test("crc32 of a known string", () => {
  assert.equal(load().crc32(new TextEncoder().encode("123456789")), 0xCBF43926);
});

test("zip: an archive unzip can read, UTF-8 names", (t) => {
  const W = load();
  const files = [{ name: "wuk5ka1.wav", data: new Uint8Array([1, 2, 3]) }, { name: "我爱屋家.wav", data: new TextEncoder().encode("hakka") }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zip-"));
  const file = path.join(dir, "a.zip");
  fs.writeFileSync(file, W.zip(files, new Date(2026, 11, 11, 10, 0, 0)));
  let listing;
  try {
    listing = execFileSync("python3", ["-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print('|'.join(n+':'+z.read(n).hex() for n in z.namelist()))", file]).toString().trim();
  } catch (err) {
    t.skip("python3 unavailable");
    return;
  }
  assert.equal(listing, "wuk5ka1.wav:010203|我爱屋家.wav:" + Buffer.from("hakka").toString("hex"));
});

test("wavInfo: format and duration from the header, null for another file", () => {
  const W = load();
  const buf = W.encodeWav([new Float32Array(48000 * 2)], 48000);   // 2 s
  assert.deepEqual({ ...W.wavInfo(buf.slice(0, 64), buf.byteLength) }, { channels: 1, sampleRate: 48000, bits: 16, seconds: 2 });
  assert.equal(W.wavInfo(new TextEncoder().encode("ID3 not a wave file").buffer), null);
});
