/* PlatformExport.js — lit dans le navigateur le zip téléchargé sur e-reo, sans
   le charger en entier (il contient les audios) : la liste de ses fichiers,
   puis seulement ceux qu'on demande. Partagé par l'import (PlatformUpload.js)
   et les sons des leçons (PlatformSounds.js). */
class PlatformExport {
    static NAMES = { 'wordcorpus.json': 'words', 'expressioncorpus.json': 'expressions', 'themecorpus.json': 'themes' };

    /** [{ name, method, crc, compSize, local }] : les fichiers du zip `file` (un File). */
    static async entries(file) {
        // Fin du zip : l'enregistrement « fin du répertoire central ».
        const tailSize = Math.min(file.size, 65557);
        const tail = new DataView(await file.slice(file.size - tailSize).arrayBuffer());
        let eocd = -1;
        for (let i = tailSize - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        if (eocd < 0) throw new Error('ce fichier n\'est pas un zip.');
        const count = tail.getUint16(eocd + 10, true);
        const cdSize = tail.getUint32(eocd + 12, true), cdOffset = tail.getUint32(eocd + 16, true);
        if (cdOffset === 0xFFFFFFFF) throw new Error('zip trop gros (zip64) : non pris en charge.');
        const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
        const dec = new TextDecoder();
        const out = [];
        for (let i = 0, p = 0; i < count; i++) {
            const nameLen = cd.getUint16(p + 28, true), extraLen = cd.getUint16(p + 30, true), commentLen = cd.getUint16(p + 32, true);
            const name = dec.decode(new Uint8Array(cd.buffer, p + 46, nameLen));
            if (!name.endsWith('/') && !name.split('/').some((part) => part.startsWith('__MACOSX'))) {
                out.push({ name, method: cd.getUint16(p + 10, true), crc: cd.getUint32(p + 16, true),
                    compSize: cd.getUint32(p + 20, true), local: cd.getUint32(p + 42, true) });
            }
            p += 46 + nameLen + extraLen + commentLen;
        }
        return out;
    }

    /** Le contenu décompressé d'un fichier du zip, en Blob. */
    static async read(file, entry) {
        const head = new DataView(await file.slice(entry.local, entry.local + 30).arrayBuffer());
        const start = entry.local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        const blob = file.slice(start, start + entry.compSize);
        if (entry.method === 0) return blob;
        if (entry.method === 8) return new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
        throw new Error(`${entry.name} : méthode de compression ${entry.method} non prise en charge.`);
    }

    /** {words, expressions, themes, folder} : les trois corpus, n'importe où dans le zip. */
    static async corpora(file, entries = null) {
        const NAMES = PlatformExport.NAMES;
        const found = {};
        for (const entry of entries || await PlatformExport.entries(file)) {
            const key = NAMES[entry.name.split('/').pop().toLowerCase()];
            if (!key) continue;
            if (found[key]) throw new Error(`${entry.name} : présent deux fois dans le zip.`);
            found[key] = entry;
        }
        const out = { folder: '' };
        for (const key of ['words', 'expressions', 'themes']) {
            const e = found[key];
            if (!e) throw new Error(`${Object.keys(NAMES).find((n) => NAMES[n] === key).replace('corpus', 'Corpus')} absent du zip.`);
            const text = await (await PlatformExport.read(file, e)).text();
            try { out[key] = JSON.parse(text); } catch { throw new Error(`${e.name} : JSON illisible.`); }
            if (key === 'words') out.folder = e.name.split('/').slice(0, -1).join('/');
        }
        return out;
    }
}
