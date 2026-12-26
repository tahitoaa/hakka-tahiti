/* SoundTrimmer -- ✂ Rogner : couper le début et la fin de l'audio de mots déjà
 * enregistrés, avec la vue de l'outil de découpage (AudioCutter.js).
 *
 *   SoundTrimmer.open({ title, items, load, save, restore, note })
 * `items` : [{ hanzi, pinyin, french, theme, trimmed }] ; un seul : pas de liste.
 * `load(item)` -> { buffer, cut } : l'audio entier et ses bornes déjà posées
 * ({ start, end } en secondes, ou null) ; `save(item, samples, rate, cut)`
 * envoie le son rogné ; `restore(item)` (facultatif) rétablit l'original.
 *
 * Sans bornes déjà posées, elles sont proposées (suggest) : à écouter, à
 * ajuster, puis « ✂ Rogner ». Rien ne part sans ce clic.
 *
 * Deux usages : les sons d'e-reo (page Plateforme, en bas de ce fichier) et les
 * versions enregistrées sur le site (RecordBoard.js). */
class SoundTrimmer {
    static BEFORE = 0.04;        // marges laissées autour de la voix (s) : une
    static AFTER = 0.08;         // consonne soufflée, une fin de mot sont faibles
    static RATE = 22050;         // les .mp3 des leçons (mp3-worker.js)
    static LIMIT = 300;          // lignes affichées dans la liste

    /** Les bornes proposées : du premier au dernier passage parlé, avec une
     *  marge ; tout l'audio si rien ne s'en détache. */
    static suggest(audio, sensitivity = 0.3) {
        const duration = audio.samples.length / audio.rate;
        const env = AudioCutter.envelope(audio.samples, audio.rate);
        // Le silence numérique (ajouté par le MP3) n'est pas le bruit de fond :
        // compté comme tel, il ferait passer le souffle pour de la voix.
        const heard = Array.from(env).filter((v) => v > 3e-5).sort((a, b) => a - b);
        const noise = heard[Math.floor(heard.length * 0.1)] || 0;
        const found = AudioCutter.detect(env.map((v) => Math.max(v, noise)), { sensitivity, minSilence: 0.3, minSound: 0.05 });
        if (!found.length) return { start: 0, end: +duration.toFixed(3) };
        return { start: +Math.max(0, found[0].start - SoundTrimmer.BEFORE).toFixed(3),
                 end: +Math.min(duration, found[found.length - 1].end + SoundTrimmer.AFTER).toFixed(3) };
    }

    // ---- les noms des sons d'e-reo (sounds.py) ---------------------------

    /** « w-1.0a1b2c3d.mp3 », { start: 0.12, end: 0.8 } → « w-1.0a1b2c3d.120-800.wav ». */
    static nameFor(original, cut) {
        const ms = (t) => Math.round(t * 1000);
        return original.replace(/\.mp3$/, `.${ms(cut.start)}-${ms(cut.end)}.wav`);
    }

    /** Les bornes d'un son rogné, lues dans son nom, ou null. */
    static cutOf(name) {
        const m = /\.(\d+)-(\d+)\.wav$/.exec(name);
        return m ? { start: m[1] / 1000, end: m[2] / 1000 } : null;
    }

    /** L'original et le son rogné parmi les fichiers d'un élément. */
    static files(names) {
        const original = names.find((n) => n.endsWith('.mp3')) || null;
        const base = original?.replace(/mp3$/, '');
        return { original, trimmed: (base && names.find((n) => n.startsWith(base) && SoundTrimmer.cutOf(n))) || null };
    }

    /** « Ngài² » et « ngai2 » se cherchent pareil. */
    static fold(text) {
        return String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[⁰¹²³⁴⁵⁶⁷⁸]/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸'.indexOf(d)).toLowerCase();
    }

    static matches(item, query) {
        const text = SoundTrimmer.fold([item.hanzi, item.pinyin, item.french, item.theme].join(' '));
        return SoundTrimmer.fold(query).split(/\s+/).every((part) => text.includes(part));
    }

    // ---- la fenêtre -------------------------------------------------------

    static open({ title, items, load, save, restore = null, note = '' }) {
        const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
        const secs = (s) => `${s.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} s`;
        const many = items.length > 1;
        const dlg = document.createElement('dialog');
        dlg.className = `ac-dialog st-dialog${many ? '' : ' is-single'}`;
        dlg.innerHTML = `<header class="ac-head"><b>✂ ${esc(title)}</b><span class="ac-state" data-st-state aria-live="polite"></span>
            <button type="button" class="rec-undo" data-st-close>✕ Fermer</button></header>
          <div class="ac-tools">
            <button type="button" class="rec-export-btn" data-st-play title="Espace">▶ Écouter rogné</button>
            <button type="button" class="rec-export-btn" data-st-whole>▶ Audio entier</button>
            <label title="Plus bas : garde les sons faibles. Plus haut : coupe plus près de la voix.">Sensibilité
              <input type="range" min="5" max="80" value="30" data-st-sens></label>
            ${restore ? '<button type="button" class="rec-export-btn" data-st-restore hidden>↺ Rétablir l’original</button>' : ''}
            <button type="button" class="rec-declare-btn" data-st-save title="Entrée">${many ? '✂ Rogner et passer au suivant' : '✂ Rogner'}</button>
          </div>
          <div class="ac-main">
            ${many ? `<div class="st-side"><div class="st-find">
              <input type="search" data-st-search placeholder="Mot, pinyin, français ou thème…" aria-label="Chercher un mot">
              <label><input type="checkbox" data-st-todo> Pas encore rognés</label><small data-st-count></small></div>
              <ol class="ac-list" data-st-list></ol></div>` : ''}
            <div class="ac-view" data-st-view></div></div>
          <p class="ac-help">Glisser une borne orange pour l’ajuster · <kbd>←</kbd><kbd>→</kbd> début ±20 ms ·
            <kbd>Maj</kbd>+<kbd>←</kbd><kbd>→</kbd> fin ±20 ms · <kbd>Espace</kbd> écouter · <kbd>Entrée</kbd> rogner${
            many ? ' · <kbd>↑</kbd><kbd>↓</kbd> mot précédent / suivant' : ''}. ${esc(note)}</p>`;
        document.body.appendChild(dlg);
        dlg.showModal();
        const $ = (sel) => dlg.querySelector(sel);
        const view = $('[data-st-view]'), buttons = ['play', 'whole', 'sens', 'save'].map((n) => $(`[data-st-${n}]`));
        let shown = items, current = null, cutter = null, audio = null, dirty = false, busy = false, turn = 0;

        const setState = (text) => { $('[data-st-state]').textContent = text; };
        const enable = (on) => buttons.forEach((b) => { b.disabled = !on; });
        const describe = () => {
            const c = cutter.cuts[0], whole = audio.samples.length / audio.rate;
            $('[data-st-save]').disabled = busy || !c;
            setState(`${current.trimmed && !dirty ? 'Rogné : ' : ''}${c ? `${secs(c.end - c.start)} gardées sur ${secs(whole)}` : 'Aucune borne : glisser sur l’onde'}`);
        };
        const row = (item) => {
            const li = document.createElement('li');
            li.innerHTML = `<span class="hanzi">${esc(item.hanzi)}</span><span class="ac-py">${esc(item.pinyin)}</span>
              <span class="ac-time">${esc(item.french)}</span>${item.trimmed ? '<span class="ac-has" title="Déjà rogné">✂</span>' : ''}`;
            li.classList.toggle('is-current', item === current);
            li.addEventListener('click', () => select(item));
            return li;
        };
        const paint = () => {
            if (!many) return;
            const query = $('[data-st-search]').value.trim(), todo = $('[data-st-todo]').checked;
            shown = items.filter((it) => (!todo || !it.trimmed || it === current) && SoundTrimmer.matches(it, query));
            // La fenêtre de la liste suit le mot choisi.
            const from = Math.max(0, Math.min(shown.indexOf(current) - 20, shown.length - SoundTrimmer.LIMIT));
            $('[data-st-list]').replaceChildren(...shown.slice(from, from + SoundTrimmer.LIMIT).map(row));
            $('[data-st-list] .is-current')?.scrollIntoView?.({ block: 'nearest' });
            $('[data-st-count]').textContent = `${shown.length} mot${shown.length > 1 ? 's' : ''} · ${items.filter((it) => it.trimmed).length} rogné(s) sur ${items.length}`
                + (shown.length > SoundTrimmer.LIMIT ? ` · ${SoundTrimmer.LIMIT} affichés : précisez la recherche` : '');
        };
        const leave = () => !busy && (!dirty || confirm('Les bornes ajustées ne sont pas enregistrées. Continuer quand même ?'));

        async function select(item) {
            if (!item || (item === current && cutter) || !leave()) return;
            const mine = ++turn;         // un autre mot choisi pendant le chargement : celui-ci est oublié
            cutter?.destroy();
            cutter = null; dirty = false; current = item;
            enable(false);
            if (restore) $('[data-st-restore]').hidden = !item.trimmed;
            paint();
            setState('Chargement…');
            view.innerHTML = `<p class="st-word"><span class="hanzi">${esc(item.hanzi)}</span> <b>${esc(item.pinyin)}</b> ${esc(item.french)}</p><div data-st-wave></div>`;
            try {
                const { buffer, cut } = await load(item);
                const decoded = AudioCutter.decodeWav(buffer) || await AudioCutter.decode(buffer, SoundTrimmer.RATE);
                if (mine !== turn) return;
                if (!decoded.samples.length) throw new Error('fichier vide');
                audio = decoded;
                const wave = view.querySelector('[data-st-wave]');
                wave.className = 'ac-view';
                cutter = new AudioCutter(wave, {
                    audio, items: [{ label: item.hanzi }], cuts: [cut || SoundTrimmer.suggest(audio, $('[data-st-sens]').value / 100)],
                    onChange: () => { dirty = true; describe(); },
                });
                enable(true);
                describe();
                wave.focus();
            } catch (err) {
                if (mine === turn) setState(`Audio illisible : ${err.message}`);
            }
        }
        const step = (d) => select(shown[shown.indexOf(current) + d]);

        async function run(text, action) {
            if (busy) return false;
            busy = true;
            enable(false);
            cutter?.stop();
            setState(text);
            try {
                await action();
                dirty = false;
                return true;
            } catch (err) {
                alert(`Échec : ${err.message}`);
                return false;
            } finally {
                busy = false;
                if (cutter) { enable(true); describe(); }
                if (restore) $('[data-st-restore]').hidden = !current?.trimmed;
                paint();
            }
        }
        async function trim() {
            const cut = cutter?.cuts[0];
            if (!cut || busy) return;
            const next = shown[shown.indexOf(current) + 1];
            const done = await run('Envoi…', async () => {
                await save(current, AudioCutter.clip(audio, cut, { pad: 0 }), audio.rate, cut);
                current.trimmed = true;
            });
            if (!done) return;
            if (!many) close();
            else if (next) select(next);
            else setState('Rogné. C’était le dernier mot de la liste.');
        }
        const close = () => { turn++; cutter?.destroy(); dlg.close(); dlg.remove(); };

        $('[data-st-close]').addEventListener('click', () => { if (leave()) close(); });
        dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (leave()) close(); });
        $('[data-st-play]').addEventListener('click', () => cutter?.play());
        $('[data-st-whole]').addEventListener('click', () => cutter?.play(0, audio.samples.length / audio.rate));
        $('[data-st-sens]').addEventListener('input', (e) => {
            if (!cutter) return;
            cutter.setCuts([SoundTrimmer.suggest(audio, e.target.value / 100)]);
            dirty = true;
            describe();
        });
        $('[data-st-save]').addEventListener('click', trim);
        $('[data-st-restore]')?.addEventListener('click', async () => {
            const item = current;
            if (await run('Retour à l’original…', async () => { await restore(item); item.trimmed = false; })) {
                current = null;          // rechargé, avec des bornes proposées
                select(item);
            }
        });
        $('[data-st-search]')?.addEventListener('input', paint);
        $('[data-st-todo]')?.addEventListener('change', paint);
        // Avant AudioCutter (capture) : ↑ ↓ changent de mot, Entrée rogne.
        dlg.addEventListener('keydown', (e) => {
            if (e.target.closest('input[type=search]') || (e.target.closest('button') && ['Enter', ' '].includes(e.key))) return;
            const act = { ArrowUp: () => step(-1), ArrowDown: () => step(1), Enter: trim }[e.key];
            if (act) { e.preventDefault(); e.stopPropagation(); act(); return; }
            if (cutter && !cutter.root.contains(e.target) && !e.target.closest('input')) cutter.key(e);
        }, true);
        select(items[0]);
        return { close };
    }
}

// Page Plateforme → « ✂ Rogner les sons… » (propriétaire).
(function () {
    'use strict';
    const box = document.getElementById('plat-sounds');
    const button = box?.querySelector('[data-sounds="trim"]');
    if (!button) return;
    const status = box.querySelector('[data-sounds="trim-status"]');
    const API = '/api/plateforme/sons', BATCH = 20;          // sounds.py
    const csrf = () => (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '';

    async function api(path, body) {
        const r = await fetch(API + path, { headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() } : {}) },
            ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
        const res = await r.json().catch(() => ({ error: `réponse ${r.status}` }));
        if (!r.ok) throw new Error(res.error || r.status);
        return res;
    }

    /** Ne garder, à côté de l'original, que `kept` (ou aucun son rogné). */
    async function clean(item, kept) {
        const old = item.names.filter((n) => SoundTrimmer.cutOf(n) && n !== kept);
        for (let i = 0; i < old.length; i += BATCH) await api('', { remove: old.slice(i, i + BATCH) });
        item.names = item.names.filter((n) => !old.includes(n));
    }

    button.addEventListener('click', async () => {
        button.disabled = true;
        status.textContent = 'Chargement des mots…';
        try {
            const items = (await api('/elements')).elements.filter((it) => SoundTrimmer.files(it.names).original);
            items.forEach((it) => { it.trimmed = Boolean(SoundTrimmer.files(it.names).trimmed); });
            status.textContent = items.length ? '' : 'Aucun son en ligne : envoyez d’abord ceux de l’export.';
            if (!items.length) return;
            SoundTrimmer.open({
                title: 'Rogner les sons', items,
                note: 'L’original est gardé : on peut toujours le rétablir. Les leçons prennent le changement en compte dans l’heure.',
                async load(item) {
                    const { original, trimmed } = SoundTrimmer.files(item.names);
                    const r = await fetch(`/api/apprendre/son/${original}`);
                    if (!r.ok) throw new Error(`stockage : ${r.status}`);
                    return { buffer: await r.arrayBuffer(), cut: trimmed && SoundTrimmer.cutOf(trimmed) };
                },
                async save(item, samples, rate, cut) {
                    const name = SoundTrimmer.nameFor(SoundTrimmer.files(item.names).original, cut);
                    if (!item.names.includes(name)) {
                        const { urls } = await api('', { names: [name] });
                        const wav = new Blob([WavRecorder.encodeWav([samples], rate)], { type: 'audio/wav' });
                        const r = await fetch(urls[name], { method: 'PUT', body: wav, headers: { 'Content-Type': 'audio/wav' } });
                        if (!r.ok) throw new Error(`envoi refusé (${r.status})`);
                        item.names.push(name);
                    }
                    await clean(item, name);
                },
                restore: (item) => clean(item, null),
            });
        } catch (err) {
            status.textContent = `Impossible : ${err.message}`;
        } finally {
            button.disabled = false;
        }
    });
})();
