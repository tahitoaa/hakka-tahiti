/* PlatformSounds.js — page Plateforme → « 🔊 Sons des leçons » (propriétaire).
   Lit les audios de l'export d'e-reo (PlatformExport.js), les compresse en MP3
   (mp3-worker.js) et les envoie au stockage (sounds.py), pour la page
   « Apprendre ». Seuls les audios nouveaux ou changés partent : un envoi
   interrompu se reprend en choisissant le même zip. */
class PlatformSounds {
    static BATCH = 20;     // sounds.py
    static PARALLEL = 4;

    /** « audios/F47EC58A.wav » → « f47ec58a » (e-reo nomme aussi ses audios sans extension). */
    static stem(name) {
        return String(name || '').split(/[/\\]/).pop().toLowerCase().replace(/\.(wav|mp3|m4a|ogg|webm|aac|flac)$/, '');
    }

    /** Ce qu'il y a à faire : { todo: [{ name, entry }], stale: [noms remplacés], ready, missing }.
     *  Un audio se trouve par le champ « audio » de l'élément, sinon par son identifiant. */
    static plan(corpora, entries, stored) {
        const files = new Map();
        for (const entry of entries) {
            const stem = PlatformSounds.stem(entry.name);
            if (!/\.json$/i.test(entry.name) && !files.has(stem)) files.set(stem, entry);
        }
        const have = new Map();
        for (const name of stored) {
            const id = name.split('.')[0];
            have.set(id, [...(have.get(id) || []), name]);
        }
        const out = { todo: [], stale: [], ready: 0, missing: 0 };
        for (const [id, item] of [...Object.entries(corpora.words), ...Object.entries(corpora.expressions)]) {
            if (!item.audio) continue;
            const entry = files.get(PlatformSounds.stem(item.audio)) || files.get(id.toLowerCase());
            if (!entry || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) { out.missing++; continue; }
            const name = `${id}.${entry.crc.toString(16).padStart(8, '0')}.mp3`;
            const before = have.get(id) || [];
            if (before.includes(name)) out.ready++; else out.todo.push({ name, entry });
            // Même crc : l'original et le son rogné (SoundTrimmer.js) restent.
            out.stale.push(...before.filter((n) => n.split('.')[1] !== name.split('.')[1]));
        }
        return out;
    }
}

(function () {
    'use strict';
    const box = document.getElementById('plat-sounds');
    if (!box) return;
    const input = box.querySelector('input[type=file]');
    const pick = box.querySelector('[data-sounds="pick"]');
    const go = box.querySelector('[data-sounds="go"]');
    const status = box.querySelector('[data-sounds="status"]');
    const API = '/api/plateforme/sons';
    const csrf = () => (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '';
    let file = null, plan = null, busy = false;

    async function api(body) {
        const r = await fetch(API, body ? {
            method: 'POST', body: JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRFToken': csrf() },
        } : { headers: { Accept: 'application/json' } });
        const res = await r.json().catch(() => ({ error: `réponse ${r.status}` }));
        if (!r.ok) throw new Error(res.error || r.status);
        return res;
    }

    pick.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
        file = input.files[0];
        input.value = '';      // rechoisir le même zip relance la lecture
        go.hidden = true;
        if (!file) return;
        status.textContent = 'Lecture du zip…';
        try {
            const entries = await PlatformExport.entries(file);
            plan = PlatformSounds.plan(await PlatformExport.corpora(file, entries), entries, (await api()).stored);
        } catch (err) {
            status.textContent = `Impossible : ${err.message}`;
            return;
        }
        status.textContent = `${file.name} : ${plan.todo.length} son(s) à envoyer, ${plan.ready} déjà en ligne`
            + (plan.missing ? `, ${plan.missing} audio(s) introuvable(s) dans le zip.` : '.');
        go.hidden = !plan.todo.length && !plan.stale.length;
    });

    /** Un compresseur : un worker qui traite un audio à la fois. */
    function compressor() {
        const worker = new Worker(box.dataset.worker);
        return {
            close: () => worker.terminate(),
            async mp3(blob) {
                const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await blob.arrayBuffer());
                const pcm = new Float32Array(audio.length);
                for (let c = 0; c < audio.numberOfChannels; c++) {
                    const channel = audio.getChannelData(c);
                    for (let i = 0; i < pcm.length; i++) pcm[i] += channel[i] / audio.numberOfChannels;
                }
                return new Promise((resolve, reject) => {
                    worker.onmessage = ({ data }) => {
                        if (data.error) reject(new Error(data.error));
                        else if (data.blob) resolve(data.blob);
                    };
                    worker.onerror = (e) => reject(new Error(e.message || 'compression impossible'));
                    worker.postMessage({ pcm, rate: audio.sampleRate, lameUrl: box.dataset.lame }, [pcm.buffer]);
                });
            },
        };
    }

    go.addEventListener('click', async () => {
        busy = true;
        go.disabled = pick.disabled = true;
        const total = plan.todo.length, failed = [];
        let sent = 0;
        const workers = Array.from({ length: PlatformSounds.PARALLEL }, compressor);
        try {
            for (let i = 0; i < total; i += PlatformSounds.BATCH) {
                const batch = plan.todo.slice(i, i + PlatformSounds.BATCH);
                const { urls } = await api({ names: batch.map((t) => t.name) });
                const queue = batch.slice();
                await Promise.all(workers.map(async (worker) => {
                    for (let task = queue.shift(); task; task = queue.shift()) {
                        try {
                            const mp3 = await worker.mp3(await PlatformExport.read(file, task.entry));
                            const r = await fetch(urls[task.name], { method: 'PUT', body: mp3, headers: { 'Content-Type': 'audio/mpeg' } });
                            if (!r.ok) throw new Error(`envoi refusé (${r.status})`);
                            sent++;
                        } catch (err) {
                            failed.push({ name: task.name, why: `${task.entry.name} : ${err.message}` });
                        }
                        status.textContent = `Envoi des sons : ${sent + failed.length} / ${total}. Gardez cette page ouverte.`;
                    }
                }));
            }
            // L'ancienne version d'un son ne part que si la nouvelle est arrivée.
            const kept = new Set(failed.map((f) => f.name.split('.')[0]));
            const stale = plan.stale.filter((n) => !kept.has(n.split('.')[0]));
            for (let i = 0; i < stale.length; i += PlatformSounds.BATCH) await api({ remove: stale.slice(i, i + PlatformSounds.BATCH) });
            go.hidden = true;
            status.textContent = `Terminé : ${sent} son(s) envoyé(s).`
                + (failed.length ? ` ${failed.length} en échec, par exemple ${failed[0].why}. Choisissez le même zip pour réessayer.` : '')
                + ' Les leçons les prennent en compte dans l\'heure.';
        } catch (err) {
            status.textContent = `Arrêté après ${sent} son(s) : ${err.message}. Choisissez le même zip pour reprendre.`;
            go.hidden = true;
        } finally {
            workers.forEach((w) => w.close());
            busy = false;
            go.disabled = pick.disabled = false;
        }
    });
    window.addEventListener('beforeunload', (e) => { if (busy) e.preventDefault(); });
})();
