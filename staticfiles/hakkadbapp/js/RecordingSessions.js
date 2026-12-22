/* RecordingSessions -- les prises déclarées (RecordingSession), à découper
 * en ligne (✂ Découper, AudioCutter.js) ou dans Audacity, puis traitées : leur liste dans l'ordre de la prise (les noms
 * des étiquettes), l'export des noms, les .wav joints (un par élément, ou
 * l'enregistrement de la séance), le zip, l'ordre, insérer / retirer un
 * élément, supprimer la déclaration ; « traitée » d'elle-même quand chaque élément a son .wav.
 *
 *   RecordingSessions.mount(root, store)
 * `root` reçoit les boutons À traiter / Traitées / Toutes et la liste ;
 * `store` (RecordBoard) : sessions(), entries(), candidates(), updateSession(id,
 * payload), saveItemAudio(item, blob, seconds, onProgress),
 * attachSessionAudio(id, file, seconds, onProgress), audioUrls(keys),
 * play(key), mark(c), onChange(f). Les API : /api/a-enregistrer/… */
class RecordingSessions {
    /** Les noms pour renommer dans Audacity : un par ligne, dans l'ordre, sans
     *  numéro ni « .wav » (Audacity ajoute l'extension à l'export). */
    static names(names) {
        return names.map((n) => n.replace(/\.wav$/i, '')).join('\r\n') + '\r\n';
    }

    /** {prises, items} : combien de prises à cet état ('' : toutes), et combien
     *  d'éléments elles contiennent. */
    static totals(sessions, status = '') {
        const of = sessions.filter((x) => !status || RecordingSessions.status(x) === status);
        return { prises: of.length, items: of.reduce((n, x) => n + (x.items || []).length, 0) };
    }

    /** L'état d'une prise, automatique : « traitée » quand chacun de ses éléments
     *  a son fichier audio (les « enregistrés »), sinon « à traiter »
     *  (recordings.auto_status, le même critère côté serveur). */
    static status(x) {
        const items = x.items || [];
        return items.length && items.every((it) => it.audio) ? 'processed' : 'to_process';
    }

    /** Ce qu'on peut insérer dans la prise x : ses propres éléments (pour les
     *  déplacer), ceux qui sont cochés sans prise, et tout ce qui reste à
     *  enregistrer (coché au passage) -- pas ceux d'une autre prise. */
    static candidates(x, store) {
        const itemKey = (it) => `${it.kind}|${it.filename}`;
        const out = new Map(), elsewhere = new Set();
        store.entries().forEach((e) => { if (e.session && e.session !== x.id) elsewhere.add(itemKey(e)); });
        const add = (kind, r) => {
            const k = itemKey({ kind, filename: r.filename });
            if (!out.has(k) && !elsewhere.has(k)) out.set(k, { kind, filename: r.filename, hanzi: r.hanzi, pinyin: r.pinyin, french: r.french });
        };
        x.items.forEach((it) => add(it.kind, it));
        store.entries().filter((e) => !e.session).forEach((e) => add(e.kind, e));
        store.candidates().forEach((r) => add(r.kind, r));
        return out;
    }

    static candLabel(c) {
        return `${c.filename} · ${c.hanzi}${c.pinyin ? ` · ${c.pinyin}` : ''}`;
    }

    /** « 2 prises · 35 éléments ». */
    static totalsText({ prises, items }) {
        return `${prises} prise${prises > 1 ? 's' : ''} · ${items} élément${items > 1 ? 's' : ''}`;
    }

    /** ▶ 1,4 s : écouter un .wav (clé « word|wuk5ka1.wav » ou « prise|3 »). */
    /** Dans la liste, d'un coup d'œil : l'enregistrement de la séance (🎧 ou 🔇)
     *  et combien d'éléments ont leur .wav. */
    static audioBadges(x) {
        const n = x.items.length, done = x.items.filter((it) => it.audio).length;
        const session = x.audio
            ? '<span class="rec-audio-badge is-yes" title="L\'enregistrement de la séance est joint">🎧 audio de séance</span>'
            : '<span class="rec-audio-badge is-no" title="Aucun enregistrement de la séance joint">🔇 sans audio de séance</span>';
        const cls = !n ? 'is-no' : done === n ? 'is-yes' : done ? 'is-part' : 'is-no';
        const files = `<span class="rec-audio-badge ${cls}" title="Éléments qui ont leur propre .wav (découpé ou joint)">${
            done === n && n ? '✓' : done ? '◐' : '○'} ${done} / ${n} .wav</span>`;
        return session + files;
    }

    static play(k, seconds) {
        return `<button type="button" class="rec-play" data-play="${k.replace(/"/g, '&quot;')}" title="Écouter">▶${
            seconds ? ` ${seconds.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s` : ''}</button>`;
    }

    static download(text, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
        a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    static pinyin(p) {
        const shown = typeof Romanization !== 'undefined' && Romanization.display ? Romanization.display(p) : p;
        return String(shown ?? '').replace(/[1-8]/g, (d) => '¹²³⁴⁵⁶⁷⁸'[d - 1]);
    }

    /** ✂ Découper : la prise x dans une fenêtre plein écran (AudioCutter). La
     *  découpe se propose toute seule (silences, et les « ✓ Lu » du mode
     *  série), s'ajuste à la souris ou au clavier, s'enregistre (des bornes :
     *  l'audio entier reste), puis fabrique un .wav par élément, envoyé comme
     *  la version de la personne qui découpe. */
    static async cutter(x, store) {
        if (!x.audio) {
            alert('Cette prise n’a pas d’enregistrement joint : ajoutez-le d’abord avec « 📎 Joindre des .wav ».');
            return;
        }
        const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
        const key = (it) => `${it.kind}|${it.filename}`;
        const dlg = document.createElement('dialog');
        dlg.className = 'ac-dialog';
        dlg.innerHTML = `<header class="ac-head"><b>✂ Découper · Prise du ${esc(new Date(`${x.recorded_on}T12:00:00`).toLocaleDateString('fr-FR'))}${x.label ? ` · ${esc(x.label)}` : ''}</b>
            <span class="ac-state" data-ac-state></span>
            <button type="button" class="rec-undo ac-fs" data-ac-fs title="Plein écran (tout l'écran, sans le navigateur) ; Échap pour en sortir">⛶ Plein écran</button>
            <button type="button" class="rec-undo" data-ac-close aria-label="Fermer">✕ Fermer</button></header>
          <div class="ac-tools">
            <label title="Plus bas : les mots doux sont trouvés, mais le bruit aussi. Plus haut : seulement les passages forts.">Sensibilité
              <input type="range" min="5" max="80" value="30" data-ac-sens></label>
            <button type="button" class="rec-export-btn" data-ac-redo title="Retrouver les mots dans l'audio avec cette sensibilité (remplace la découpe affichée)">↻ Redécouper</button>
            <button type="button" class="rec-export-btn" data-ac-play title="Écouter l'élément choisi (Espace)">▶ Écouter</button>
            <button type="button" class="rec-export-btn" data-ac-save>💾 Enregistrer la découpe</button>
            <button type="button" class="rec-declare-btn" data-ac-files title="Un .wav par élément découpé, envoyé comme votre version (remplace votre version précédente)">✂ Créer les fichiers des mots</button>
          </div>
          <div class="ac-actions ac-sel" role="group" aria-label="Sélection">
            <span>Glisser dans le zoom pour :</span>
            <span class="ac-mode" role="radiogroup"><button type="button" class="rec-undo" data-ac-mode="cut" aria-pressed="true" title="Poser ou ajuster les bornes du mot choisi">↔ Bornes du mot</button><button
              type="button" class="rec-undo" data-ac-mode="select" aria-pressed="false" title="Sélectionner un morceau de son (aussi : Alt + glisser)">▭ Sélectionner</button></span>
            <button type="button" class="rec-undo" data-ac-sel-play disabled title="Écouter la sélection telle quelle (touche L)">▶ Lire la sélection</button>
            <button type="button" class="rec-undo" data-ac-mute disabled title="Le morceau sélectionné est sauté dans le fichier du mot (toux, bruit…) ; l'audio affiché ne change pas (touche M)">🔇 Ignorer la sélection</button>
            <button type="button" class="rec-undo" data-ac-unmute disabled title="Ce qui est muet dans la sélection redevient audible (un clic dans un morceau muet le sélectionne)">🔈 Rétablir</button>
            <button type="button" class="rec-undo" data-ac-undo disabled title="Revenir en arrière sur le dernier morceau rendu muet ou rétabli (Ctrl+Z)">↶ Annuler</button>
            <span class="ac-sel-info" data-ac-sel-info></span>
          </div>
          <div class="ac-actions" role="group" aria-label="Le mot choisi"><span>Mot choisi :</span>
            <button type="button" class="rec-undo" data-ac-ignore title="Ce son est raté (ou en trop) : il est ignoré, le mot prend le son suivant et la suite se décale (touche I)">🚫 Son raté : prendre le suivant</button>
            <button type="button" class="rec-undo" data-ac-reflow title="Les bornes de ce mot sont justes : les mots suivants reprennent les sons qui viennent après (touche R)">↧ Reprendre la suite après ce mot</button>
            <button type="button" class="rec-undo" data-ac-remove="bad" title="Le mot est dans l'audio mais mal enregistré : il sort de la prise (à réenregistrer), son son est ignoré, les autres ne bougent pas">✕ Retirer · mal enregistré</button>
            <button type="button" class="rec-undo" data-ac-remove="skip" title="Le mot n'a pas été lu : il sort de la prise (à réenregistrer), les mots suivants reprennent la suite">✕ Retirer · pas lu</button>
            <form class="ac-insert" data-ac-insert>
              <input name="what" list="ac-cands-${x.id}" placeholder="＋ mot lu, absent de la liste…" autocomplete="off" required
                aria-label="Mot à insérer après le mot choisi" title="Fichier, caractères ou pinyin : le mot est inséré après le mot choisi et prend le son suivant">
              <button type="submit" class="rec-undo">＋ Insérer après</button>
              <datalist id="ac-cands-${x.id}"></datalist>
            </form>
          </div>
          <div class="ac-main"><ol class="ac-list" data-ac-list></ol><div class="ac-view" data-ac-view><p class="ac-loading">Chargement de l'audio…</p></div></div>
          <p class="ac-help">Choisir un élément dans la liste ou sur l'onde ·
            <kbd>Espace</kbd> écouter · <kbd>↑</kbd><kbd>↓</kbd> élément précédent / suivant ·
            <kbd>Alt</kbd>+glisser ou « ▭ Sélectionner » : une sélection · <kbd>L</kbd> la lire · <kbd>M</kbd> l'ignorer (muette) · <kbd>Ctrl</kbd>+<kbd>Z</kbd> annuler ·
            <kbd>←</kbd><kbd>→</kbd> début ±20 ms · <kbd>Maj</kbd>+<kbd>←</kbd><kbd>→</kbd> fin ±20 ms · <kbd>I</kbd> son raté · <kbd>R</kbd> reprendre la suite · <kbd>Suppr</kbd> effacer les bornes ·
            glisser une borne orange pour l'ajuster, ou ailleurs dans le zoom pour en poser de nouvelles.</p>`;
        document.body.appendChild(dlg);
        dlg.showModal();
        const $ = (sel) => dlg.querySelector(sel);
        const list = $('[data-ac-list]'), view = $('[data-ac-view]'), state = $('[data-ac-state]');
        let cutter = null, dirty = false;
        let items = [...x.items];      // la liste découpée (un mot retiré en sort aussitôt)
        const close = () => { cutter?.destroy(); dlg.close(); dlg.remove(); };
        const leave = () => (!dirty || confirm('La découpe a changé et n’est pas enregistrée. Fermer quand même ?'));
        $('[data-ac-close]').addEventListener('click', () => { if (leave()) close(); });
        dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (leave()) close(); });
        const setState = (text) => { state.textContent = text; };
        const time = (c) => (c ? `${AudioCutter.time(c.start)} · ${(c.end - c.start).toFixed(2)} s` : '— pas trouvé');
        const row = (it, n, c) => `<li data-ac-i="${n}" class="${c ? '' : 'is-empty'}">
            <span class="rec-n">${n + 1}</span><span class="hanzi">${esc(it.hanzi)}</span>
            <span class="ac-py">${esc(RecordingSessions.pinyin(it.pinyin))}</span><span class="rec-file">${esc(it.filename)}</span>
            <span class="ac-time" data-ac-time>${time(c)}</span>${it.audio ? '<span class="ac-has" title="A déjà un fichier">✓</span>' : ''}
            <span class="ac-moves"><button type="button" class="rec-undo" data-ac-move="-1" ${n ? '' : 'disabled'} title="Monter : le mot prend le son d'avant" aria-label="Monter">↑</button><button
              type="button" class="rec-undo" data-ac-move="1" ${n < items.length - 1 ? '' : 'disabled'} title="Descendre : le mot prend le son d'après" aria-label="Descendre">↓</button></span></li>`;
        const paint = () => {
            list.innerHTML = items.length ? items.map((it, n) => row(it, n, cutter.cuts[n])).join('') : '<li class="ac-none">Plus aucun mot dans la prise.</li>';
            const done = cutter.cuts.filter(Boolean).length;
            $('[data-ac-files]').textContent = `✂ Créer les fichiers des mots (${done})`;
            $('[data-ac-files]').disabled = !done;
            select(cutter.current);
        };
        const select = (n) => {
            list.querySelectorAll('[data-ac-i]').forEach((li) => li.classList.toggle('is-current', Number(li.dataset.acI) === n));
            list.querySelector(`[data-ac-i="${n}"]`)?.scrollIntoView?.({ block: 'nearest' });
        };
        // L'audio de la séance, en entier.
        let audio;
        try {
            const url = (await store.audioUrls([`prise|${x.id}`]))[`prise|${x.id}`];
            if (!url) throw new Error('pas d’audio pour cette prise');
            const res = await fetch(url);
            if (!res.ok) throw new Error(`stockage : ${res.status}`);
            const total = Number(res.headers.get('content-length')) || x.audio?.size || 0;
            const reader = res.body?.getReader?.();
            let buffer;
            if (reader) {
                const parts = [];
                let got = 0;
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    parts.push(value);
                    got += value.length;
                    view.querySelector('.ac-loading').textContent = `Chargement de l'audio… ${total ? `${Math.round((got / total) * 100)} %` : `${Math.round(got / 1e6)} Mo`}`;
                }
                const all = new Uint8Array(got);
                let o = 0;
                parts.forEach((p) => { all.set(p, o); o += p.length; });
                buffer = all.buffer;
            } else buffer = await res.arrayBuffer();
            view.querySelector('.ac-loading').textContent = 'Analyse de l’audio…';
            await new Promise((r) => setTimeout(r, 30));
            audio = AudioCutter.decodeWav(buffer) || await AudioCutter.decode(buffer);
        } catch (err) {
            view.innerHTML = `<p class="ac-loading">Audio illisible : ${esc(err.message)}</p>`;
            return;
        }
        const env = AudioCutter.envelope(audio.samples, audio.rate);
        let found = [];
        const auto = () => AudioCutter.align(found = AudioCutter.detect(env, { sensitivity: Number($('[data-ac-sens]').value) / 100 }),
                                             items.length, items.map((it) => it.mark));
        const saved = items.some((it) => it.cut);
        const cuts = saved ? items.map((it) => (it.cut ? { start: it.cut[0], end: it.cut[1] } : null)) : auto();
        view.innerHTML = '';
        cutter = new AudioCutter(view, {
            audio, cuts, found, items: items.map((it) => ({ label: it.hanzi || it.filename })),
            onSelect: select,
            onChange: (n, c) => {
                dirty = true;
                setState('Découpe modifiée, pas encore enregistrée');
                if (n == null) { paint(); return; }
                const li = list.querySelector(`[data-ac-i="${n}"]`);
                if (li) { li.querySelector('[data-ac-time]').textContent = time(c); li.classList.toggle('is-empty', !c); }
                const done = cutter.cuts.filter(Boolean).length;
                $('[data-ac-files]').textContent = `✂ Créer les fichiers des mots (${done})`;
                $('[data-ac-files]').disabled = !done;
            },
        });
        paint();
        if (saved) found = AudioCutter.detect(env, { sensitivity: Number($('[data-ac-sens]').value) / 100 });
        cutter.found = found;
        cutter.ignored = (x.ignored || []).map(([start, end]) => ({ start, end }));     // gardés avec la prise
        cutter.muted = (x.muted || []).map(([start, end]) => ({ start, end }));
        // La sélection : la lire, la rendre muette (sautée dans les fichiers des mots), la rétablir, annuler.
        const selButtons = () => {
            const sel = cutter.selection;
            $('[data-ac-sel-play]').disabled = !sel;
            $('[data-ac-mute]').disabled = !sel;
            $('[data-ac-unmute]').disabled = !sel || !cutter.muted.some((m) => m.start < sel.end && m.end > sel.start);
            $('[data-ac-undo]').disabled = !cutter.history.length;
            const total = cutter.muted.reduce((n, m) => n + m.end - m.start, 0);
            $('[data-ac-sel-info]').textContent = [sel ? `Sélection ${AudioCutter.time(sel.start)} → ${AudioCutter.time(sel.end)} (${(sel.end - sel.start).toFixed(2)} s)` : '',
                cutter.muted.length ? `🔇 ${cutter.muted.length} morceau${cutter.muted.length > 1 ? 'x' : ''} muet${cutter.muted.length > 1 ? 's' : ''} (${total.toFixed(2)} s)` : ''].filter(Boolean).join(' · ');
        };
        cutter.onSelection = selButtons;
        cutter.onMute = () => { dirty = true; setState('Morceaux muets modifiés, pas encore enregistrés'); selButtons(); };
        const setMode = (mode) => {
            cutter.selecting = mode === 'select';
            dlg.querySelectorAll('[data-ac-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.acMode === mode)));
            view.focus();
        };
        dlg.querySelectorAll('[data-ac-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.acMode)));
        $('[data-ac-sel-play]').addEventListener('click', () => { const sel = cutter.selection; if (sel) cutter.play(sel.start, sel.end, { raw: true }); view.focus(); });
        $('[data-ac-mute]').addEventListener('click', () => { if (cutter.mute()) cutter.selection = null; cutter.draw(); selButtons(); view.focus(); });
        $('[data-ac-unmute]').addEventListener('click', () => { cutter.unmute(); selButtons(); view.focus(); });
        $('[data-ac-undo]').addEventListener('click', () => { cutter.undo(); selButtons(); view.focus(); });
        selButtons();
        cutter.draw();
        setState(saved ? 'Découpe enregistrée' : `Découpe automatique${items.some((it) => it.mark) ? ' (avec les « ✓ Lu »)' : ''} : à vérifier`);
        dirty = !saved;
        view.focus();
        dlg.addEventListener('keydown', (e) => {
            if (e.target.closest('input, select, textarea')) return;
            if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'i' || e.key === 'I')) { e.preventDefault(); $('[data-ac-ignore]').click(); return; }
            if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'r' || e.key === 'R')) { e.preventDefault(); $('[data-ac-reflow]').click(); return; }
            if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'l' || e.key === 'L')) { e.preventDefault(); $('[data-ac-sel-play]').click(); return; }
            if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'm' || e.key === 'M')) { e.preventDefault(); $('[data-ac-mute]').click(); return; }
            if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); $('[data-ac-undo]').click(); return; }
            if (view.contains(e.target) || e.target.closest('button')) return;
            cutter.key(e);
        });
        $('[data-ac-ignore]').addEventListener('click', () => {
            if (!cutter.ignoreCurrent()) alert('Ce mot n’a pas de son à ignorer : posez d’abord ses bornes, ou « Reprendre la suite ».');
            view.focus();
        });
        $('[data-ac-reflow]').addEventListener('click', () => { cutter.reflowAfter(); view.focus(); });
        dlg.querySelectorAll('[data-ac-remove]').forEach((b) => b.addEventListener('click', async () => {
            const n = cutter.current, it = items[n];
            if (!it) return;
            const bad = b.dataset.acRemove === 'bad';
            if (!confirm(`Retirer « ${it.hanzi || it.filename} » (${it.filename}) de la prise ? Il redevient à enregistrer.${
              bad ? '\nSon son est ignoré ; les autres mots gardent les leurs.' : '\nLes mots suivants reprennent les sons qui viennent après.'}`)) return;
            b.disabled = true;
            try {
                await store.updateSession(x.id, { remove: key(it) });
                items.splice(n, 1);
                cutter.removeAt(n, { ignore: bad });
            } catch (err) {
                alert(`Échec : ${err.message}`);
            } finally {
                b.disabled = false;
                view.focus();
            }
        }));
        const form = $('[data-ac-insert]');
        form.elements.what.addEventListener('focus', () => {
            form.querySelector('datalist').innerHTML = [...RecordingSessions.candidates(x, store).values()]
                .filter((c) => !items.some((it) => key(it) === key(c)))
                .map((c) => `<option value="${esc(RecordingSessions.candLabel(c))}"></option>`).join('');
        });
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const typed = form.elements.what.value.trim(), filename = typed.split(' · ')[0];
            const all = [...RecordingSessions.candidates(x, store).values()].filter((c) => !items.some((it) => key(it) === key(c)));
            const found = all.filter((c) => c.filename === filename);
            const c = found.length === 1 ? found[0] : all.find((c) => RecordingSessions.candLabel(c) === typed);
            if (!c) { alert(`« ${typed} » : rien à insérer sous ce nom. Choisissez dans la liste proposée.`); return; }
            const at = items.length ? cutter.current + 1 : 0;
            busy(true);
            try {
                const session = await store.updateSession(x.id, { add: c, at });
                store.mark(c);
                const added = session?.items.find((it) => key(it) === key(c)) || { ...c, audio: false };
                sync(session);
                items.splice(at, 0, added);
                cutter.insertAt(at, { label: added.hanzi || added.filename });
                form.reset();
                dirty = true;
                setState(`« ${added.hanzi || added.filename} » inséré : il prend le son suivant ; la découpe est à enregistrer`);
            } catch (err) { alert(`Échec : ${err.message}`); } finally { busy(false); paint(); view.focus(); }
        });
        $('[data-ac-fs]').addEventListener('click', () => {
            if (document.fullscreenElement) document.exitFullscreen?.();
            else dlg.requestFullscreen?.().catch(() => {});
        });
        // La liste de la prise, éditée ici : réordonner, insérer (retirer : les boutons ✕ du mot choisi).
        const sync = (session) => {
            if (!session) return;
            x = session;
            const byKey = new Map(x.items.map((it) => [key(it), it]));
            items = items.map((it) => byKey.get(key(it)) || it);
        };
        const busy = (on) => dlg.querySelectorAll('[data-ac-move], [data-ac-insert] button').forEach((b) => { b.disabled = on; });
        list.addEventListener('click', async (e) => {
            const mv = e.target.closest('[data-ac-move]');
            if (mv) {
                e.stopPropagation();
                const n = Number(mv.closest('[data-ac-i]').dataset.acI), m = n + Number(mv.dataset.acMove);
                if (m < 0 || m >= items.length) return;
                const order = items.map(key);
                [order[n], order[m]] = [order[m], order[n]];
                busy(true);
                try {
                    sync(await store.updateSession(x.id, { order }));
                    [items[n], items[m]] = [items[m], items[n]];
                    cutter.moveItem(n, m);
                    dirty = true;
                    setState('Liste réordonnée : la découpe est à enregistrer');
                } catch (err) { alert(`Échec : ${err.message}`); } finally { busy(false); paint(); }
                return;
            }
            const li = e.target.closest('[data-ac-i]');
            if (!li) return;
            cutter.select(Number(li.dataset.acI));
            cutter.play();
            view.focus();
        });
        $('[data-ac-play]').addEventListener('click', () => { cutter.play(); view.focus(); });
        $('[data-ac-redo]').addEventListener('click', () => {
            if ((saved || dirty) && !confirm('Remplacer la découpe affichée par une nouvelle découpe automatique ? (les sons ignorés sont oubliés)')) return;
            cutter.setCuts(auto());
            cutter.found = found;
            cutter.ignored = [];
            paint();
            dirty = true;
            setState('Nouvelle découpe automatique : à vérifier');
        });
        const save = async () => {
            const payload = {};
            items.forEach((it, n) => { const c = cutter.cuts[n]; payload[key(it)] = c ? [c.start, c.end] : null; });
            const ignored = cutter.ignored.map((g) => [g.start, g.end]);
            const muted = cutter.muted.map((m) => [m.start, m.end]);
            const session = await store.updateSession(x.id, { cuts: payload, ignored, muted });
            if (session) {
                x = session;
                const byKey = new Map(x.items.map((it) => [key(it), it]));
                items = items.map((it) => byKey.get(key(it)) || it);
            }
            dirty = false;
            setState('Découpe enregistrée');
        };
        $('[data-ac-save]').addEventListener('click', async (e) => {
            e.target.disabled = true;
            try { await save(); } catch (err) { alert(`Échec : ${err.message}`); } finally { e.target.disabled = false; }
        });
        $('[data-ac-files]').addEventListener('click', async (e) => {
            const b = e.target;
            const todo = items.map((it, n) => ({ it, c: cutter.cuts[n] })).filter(({ c }) => c);
            const missing = items.length - todo.length;
            if (!confirm(`${todo.length} fichier${todo.length > 1 ? 's' : ''} .wav ${todo.length > 1 ? 'seront créés' : 'sera créé'} et ${todo.length > 1 ? 'envoyés' : 'envoyé'} comme votre version${
              missing ? ` (${missing} élément${missing > 1 ? 's' : ''} sans découpe : pas de fichier)` : ''}. L'enregistrement entier reste joint à la prise. Continuer ?`)) return;
            b.disabled = true;
            const failed = [];
            try {
                await save();
                for (const [n, { it, c }] of todo.entries()) {
                    b.textContent = `⤒ ${n + 1} / ${todo.length}…`;
                    const samples = AudioCutter.clip(audio, c, { muted: cutter.muted });
                    const blob = new Blob([WavRecorder.encodeWav([samples], audio.rate)], { type: 'audio/wav' });
                    try {
                        await store.saveItemAudio({ kind: it.kind, filename: it.filename, hanzi: it.hanzi, pinyin: it.pinyin, french: it.french },
                                                  blob, samples.length / audio.rate,
                                                  (p) => { b.textContent = `⤒ ${n + 1} / ${todo.length} · ${Math.round(p * 100)} %`; });
                        it.audio = true;
                    } catch (err) { failed.push(`${it.filename} : ${err.message}`); }
                }
            } catch (err) {
                failed.push(err.message);
            } finally {
                b.disabled = false;
                paint();
            }
            if (failed.length) { alert(`Envoi raté :\n${failed.join('\n')}`); return; }
            setState(`${todo.length} fichier${todo.length > 1 ? 's' : ''} créé${todo.length > 1 ? 's' : ''}`);
            if (!missing) setState('Tous les fichiers sont créés : la prise est traitée.');
        });
    }

    static mount(root, store) {
  root.innerHTML = `<div class="rec-done-tools" role="group" aria-label="Quelles prises">
      <button type="button" class="rec-pick" data-sessions="to_process" aria-pressed="true">À traiter <small data-sessions-n></small></button>
      <button type="button" class="rec-pick" data-sessions="processed" aria-pressed="false">Traitées <small data-sessions-n></small></button>
      <button type="button" class="rec-pick" data-sessions="" aria-pressed="false">Toutes <small data-sessions-n></small></button>
      <b data-sessions-total aria-live="polite"></b>
    </div><div data-sessions-box></div>`;
  const box = root.querySelector('[data-sessions-box]');
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-play]');
    if (!b) return;
    e.stopPropagation();
    store.play(b.dataset.play).catch((err) => alert(`Écoute impossible : ${err.message}`));
  }, true);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR');
  const when = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  let pick = 'to_process';
  const opened = new Set();
  const itemKey = (it) => `${it.kind}|${it.filename}`;
  const duration = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, '0')} s` : `${s.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s`);
  const bytes = (n) => (n >= 1e6 ? `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo` : `${Math.max(1, Math.round(n / 1e3))} Ko`);
  /** Un fichier choisi -> l'élément de la prise qui porte son nom : « wuk5ka1.wav »,
   *  « wuk5ka1 », ou avec un numéro devant (« 01-wuk5ka1.wav », export d'Audacity). */
  function matchItem(x, name) {
    const base = (n) => n.normalize('NFC').toLowerCase().replace(/\.wav$/i, '').trim();
    const byName = new Map(x.items.map((it) => [base(it.filename), it]));
    return byName.get(base(name)) || byName.get(base(name).replace(/^\d+[\s._-]*/, '')) || null;
  }
  async function wavSeconds(file) {
    const info = WavRecorder.wavInfo(await file.slice(0, 65536).arrayBuffer(), file.size);
    return info ? info.seconds : null;
  }
  const candidates = (x) => RecordingSessions.candidates(x, store);
  const label = RecordingSessions.candLabel;
  function card(x) {
    const processed = RecordingSessions.status(x) === 'processed';
    const last = x.items.length - 1;
    const rows = x.items.map((it, n) => `<tr data-key="${esc(itemKey(it))}">
        <td class="rec-n">${String(n + 1).padStart(Math.max(2, String(x.items.length).length), '0')}</td>
        <td class="hanzi">${esc(it.hanzi)}</td><td class="rec-hk">${esc(RecordingSessions.pinyin(it.pinyin))}</td><td>${esc(it.french)}</td>
        <td class="rec-file">${esc(it.filename)}${it.audio ? RecordingSessions.play(itemKey(it), it.seconds)
          : '<span class="rec-noaudio" title="Pas encore de .wav pour cet élément">sans audio</span>'}</td>
        <td class="text-gray-600 text-xs">${esc(when(it.at))}</td>
        <td class="rec-moves">
          <button type="button" class="rec-undo" data-move="-1" ${n ? '' : 'disabled'} title="Monter d'une place" aria-label="Monter">↑</button>
          <button type="button" class="rec-undo" data-move="1" ${n < last ? '' : 'disabled'} title="Descendre d'une place" aria-label="Descendre">↓</button>
          <button type="button" class="rec-undo" data-after="${n + 1}" title="Insérer un élément juste après celui-ci">＋ après</button>
          <button type="button" class="rec-undo" data-remove="${esc(itemKey(it))}" title="Pas dans cet audio : le retirer de la prise (de nouveau à déclarer)">Retirer</button>${
          typeof RecordBoard !== 'undefined' ? RecordBoard.editHtml(itemKey(it)) : ''}</td></tr>`).join('');
    return `<details class="rec-session" data-session="${x.id}"${opened.has(x.id) ? ' open' : ''}>
      <summary><span class="rec-session-title">Prise du ${esc(day(x.recorded_on))}${x.label ? ` · ${esc(x.label)}` : ''}</span>
        <span class="rec-session-state${processed ? ' is-processed' : ''}">${processed ? '✓ traitée' : 'à traiter'}</span>
        ${RecordingSessions.audioBadges(x)}
        <span class="rec-session-meta">${x.items.length} fichier${x.items.length > 1 ? 's' : ''}${x.by ? ` · déclarée par ${esc(x.by)}` : ''}${
          processed && x.processed_at ? ` · traitée le ${esc(when(x.processed_at))}` : ''}</span></summary>
      ${x.notes ? `<p class="rec-session-notes">${esc(x.notes)}</p>` : ''}
      ${x.audio ? `<p class="rec-session-audio">🎧 Enregistrement de la séance : <b>${esc(x.audio.name || 'audio.wav')}</b>${
        x.audio.seconds ? ` · ${esc(duration(x.audio.seconds))}` : ''}${x.audio.size ? ` · ${esc(bytes(x.audio.size))}` : ''}
        ${RecordingSessions.play(`prise|${x.id}`, 0)}
        ${typeof AudioCutter !== 'undefined' && x.items.length ? `<button type="button" class="rec-declare-btn" data-cut title="Découper l'enregistrement en ligne : un fichier par élément, sans Audacity">✂ Découper${
          x.items.some((it) => it.cut) ? ` · ${x.items.filter((it) => it.cut).length} / ${x.items.length}` : ''}</button>` : ''}
        <button type="button" class="rec-undo" data-get-audio title="Télécharger le .wav de la séance">⤓ Télécharger</button>
        <button type="button" class="rec-undo" data-drop-audio title="Retirer l'enregistrement de la prise (supprimé du stockage)">Retirer</button></p>` : ''}
      <div class="rec-session-tools">
        <button type="button" class="rec-export-btn" data-attach title="L'enregistrement de la séance (à découper dans Audacity) et/ou les .wav découpés : un fichier qui porte le nom d'un élément lui est joint">📎 Joindre des .wav</button>
        <input type="file" accept=".wav,audio/wav,audio/x-wav,audio/wave" multiple hidden data-attach-input>
        <span class="rec-drop-hint">ou glissez-déposez les .wav sur la prise</span>
        <button type="button" class="rec-export-btn" data-names title="Un nom par ligne, dans l'ordre de la prise, sans numéro ni .wav : les étiquettes à poser dans Audacity">⤓ Noms (Audacity)</button>
        ${x.items.some((it) => it.audio) ? `<button type="button" class="rec-export-btn" data-zip title="Les .wav des éléments, nommés pour la plateforme, et la liste des noms dans l'ordre">⤓ Fichiers .wav (zip) · ${x.items.filter((it) => it.audio).length}</button>` : ''}
        <button type="button" class="rec-export-btn" data-delete title="Les éléments redeviennent « à déclarer » dans « Enregistrés »">Supprimer la déclaration</button>
      </div>
      <form class="rec-insert" data-insert>
        <label>Insérer <input name="what" list="rec-cands-${x.id}" placeholder="fichier, caractères ou pinyin…" autocomplete="off" required></label>
        <label>en N° <input name="at" type="number" min="1" max="${x.items.length + 1}" value="${x.items.length + 1}" required></label>
        <button type="submit" class="rec-export-btn">＋ Insérer</button>
        <small>Un élément déjà dans la prise y est déplacé.</small>
        <datalist id="rec-cands-${x.id}"></datalist>
      </form>
      <table class="rec-table">
        <thead><tr><th class="rec-n">N°</th><th class="rec-hk">Caractères</th><th class="rec-hk">Pinyin</th><th>Français</th><th>Fichier</th><th>Coché</th><th>Ordre</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7" class="rec-empty">Plus aucun élément.</td></tr>'}</tbody></table>
    </details>`;
  }
  function render() {
    const all = store.sessions();
    root.querySelectorAll('[data-sessions]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.sessions === pick));
      const t = RecordingSessions.totals(all, b.dataset.sessions);
      // Le nombre d'éléments dans ces prises (le nombre de prises en infobulle).
      b.querySelector('[data-sessions-n]').textContent = t.items;
      b.title = RecordingSessions.totalsText(t);
    });
    root.querySelector('[data-sessions-total]').textContent = RecordingSessions.totalsText(RecordingSessions.totals(all, pick));
    const shown = all.filter((x) => !pick || RecordingSessions.status(x) === pick);
    box.innerHTML = shown.length ? shown.map(card).join('')
      : `<p class="rec-empty">${pick === 'to_process' ? 'Aucune prise à traiter.' : pick === 'processed' ? 'Aucune prise traitée.' : 'Aucune prise déclarée.'}
         Déclarez-en une depuis l'étape « Prise ».</p>`;
  }
  store.onChange(render);
  root.querySelectorAll('[data-sessions]').forEach((b) => b.addEventListener('click', () => { pick = b.dataset.sessions; render(); }));
  box.addEventListener('toggle', (e) => {
    const d = e.target.closest?.('[data-session]');
    if (d) { if (d.open) opened.add(Number(d.dataset.session)); else opened.delete(Number(d.dataset.session)); }
  }, true);
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    const d = b?.closest('[data-session]');
    if (!d) return;
    const id = Number(d.dataset.session);
    const x = store.sessions().find((s) => s.id === id);
    if (b.hasAttribute('data-attach')) { d.querySelector('[data-attach-input]').click(); return; }
    if (b.hasAttribute('data-cut')) { RecordingSessions.cutter(x, store); return; }
    if (b.hasAttribute('data-get-audio')) {
      try {
        const url = (await store.audioUrls([`prise|${id}`]))[`prise|${id}`];
        window.open(`${url}${url.includes('?') ? '&' : '?'}download=${encodeURIComponent(x.audio.name || `prise-${x.recorded_on}.wav`)}`, '_blank');
      } catch (err) { alert(`Téléchargement impossible : ${err.message}`); }
      return;
    }
    if (b.hasAttribute('data-drop-audio')) {
      if (!confirm(`Retirer l'enregistrement « ${x.audio.name} » de la prise ? Il est supprimé du stockage.`)) return;
      try { await store.updateSession(id, { audio: null }); } catch (err) { alert(`Échec : ${err.message}`); }
      return;
    }
    if (b.hasAttribute('data-zip')) {
      const withAudio = x.items.filter((it) => it.audio), missing = x.items.length - withAudio.length;
      if (missing && !confirm(`${missing} élément${missing > 1 ? 's' : ''} sans enregistrement fait depuis la page : le zip ne contiendra que les ${withAudio.length} autres. Continuer ?`)) return;
      const text = b.textContent;
      b.disabled = true;
      try {
        const urls = await store.audioUrls(withAudio.map(itemKey));
        const files = [];
        for (const [n, it] of withAudio.entries()) {
          b.textContent = `⤓ ${n + 1} / ${withAudio.length}…`;
          const res = await fetch(urls[itemKey(it)]);
          if (!res.ok) throw new Error(`${it.filename} : ${res.status}`);
          files.push({ name: it.filename, data: new Uint8Array(await res.arrayBuffer()) });
        }
        files.push({ name: 'liste.txt', data: new TextEncoder().encode(RecordingSessions.names(x.items.map((it) => it.filename))) });
        const label = `${x.recorded_on}${x.label ? `-${x.label}` : ''}`.replace(/[^\p{L}\p{N}_-]+/gu, '-');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([WavRecorder.zip(files)], { type: 'application/zip' }));
        a.download = `prise-${label}.zip`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      } catch (err) {
        alert(`Échec du zip : ${err.message}`);
      } finally {
        b.disabled = false;
        b.textContent = text;
      }
      return;
    }
    if (b.hasAttribute('data-names')) {
      const label = `${x.recorded_on}${x.label ? `-${x.label}` : ''}`.replace(/[^\p{L}\p{N}_-]+/gu, '-');
      RecordingSessions.download(RecordingSessions.names(x.items.map((it) => it.filename)), `prise-${label}.txt`);
      return;
    }
    if (b.dataset.after) {
      const f = d.querySelector('[data-insert]');
      f.elements.at.value = Number(b.dataset.after) + 1;
      f.elements.what.focus();
      return;
    }
    let payload = null;
    if (b.dataset.move) {
      const keys = x.items.map(itemKey), from = keys.indexOf(b.closest('tr').dataset.key), to = from + Number(b.dataset.move);
      if (from < 0 || to < 0 || to >= keys.length) return;
      [keys[from], keys[to]] = [keys[to], keys[from]];
      payload = { order: keys };
    } else if (b.dataset.remove) payload = { remove: b.dataset.remove };
    else if (b.hasAttribute('data-delete')) {
      if (!confirm(`Supprimer la déclaration de la prise du ${day(x.recorded_on)} ? Ses ${x.items.length} éléments redeviennent « à déclarer ».`)) return;
      payload = { action: 'delete' };
    }
    if (!payload) return;
    b.disabled = true;
    try {
      await store.updateSession(id, payload);
    } catch (err) {
      b.disabled = false;
      alert(`Échec : ${err.message}`);
    }
  });
  // 📎 Joindre des .wav : un fichier au nom d'un élément devient le sien ; un
  // seul autre fichier devient l'enregistrement de la séance.
  box.addEventListener('change', (e) => {
    const input = e.target.closest('[data-attach-input]');
    if (!input || !input.files.length) return;
    const files = [...input.files];
    input.value = '';
    attach(input.closest('[data-session]'), files);
  });
  // Glisser-déposer : des .wav lâchés sur une prise (ouverte ou non) y sont joints, comme par 📎.
  let dragTarget = null;
  const dropZone = (e) => (e.dataTransfer?.types || []).includes('Files') ? e.target.closest?.('[data-session]') : null;
  box.addEventListener('dragover', (e) => {
    const d = dropZone(e);
    if (!d) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (dragTarget !== d) { dragTarget?.classList.remove('is-drop'); dragTarget = d; d.classList.add('is-drop'); }
  });
  box.addEventListener('dragleave', (e) => {
    if (dragTarget && !dragTarget.contains(e.relatedTarget)) { dragTarget.classList.remove('is-drop'); dragTarget = null; }
  });
  box.addEventListener('drop', (e) => {
    const d = dropZone(e);
    if (!d) return;
    e.preventDefault();
    d.classList.remove('is-drop');
    dragTarget = null;
    const files = [...(e.dataTransfer.files || [])];
    if (files.length) attach(d, files);
  });
  // Ailleurs dans la page, un fichier lâché ne doit pas l'ouvrir à la place de la page.
  if (!RecordingSessions.dropGuard) {
    RecordingSessions.dropGuard = true;
    ['dragover', 'drop'].forEach((t) => window.addEventListener(t, (e) => {
      if ((e.dataTransfer?.types || []).includes('Files') && !e.defaultPrevented) e.preventDefault();
    }));
  }
  async function attach(d, files) {
    const id = Number(d.dataset.session);
    const x = store.sessions().find((s) => s.id === id);
    if (!x) return;
    const notWav = files.filter((f) => !/\.wav$/i.test(f.name));
    if (notWav.length) { alert(`Seuls les .wav sont acceptés : ${notWav.map((f) => f.name).join(', ')}.`); return; }
    const forItems = [], others = [];
    files.forEach((f) => { const it = matchItem(x, f.name); if (it) forItems.push({ f, it }); else others.push(f); });
    if (others.length > 1) {
      alert(`${others.length} fichiers ne portent le nom d'aucun élément de la prise (${others.map((f) => f.name).join(', ')}) : un seul peut être l'enregistrement de la séance.`);
      return;
    }
    const lines = [];
    if (forItems.length) lines.push(`${forItems.length} fichier${forItems.length > 1 ? 's' : ''} joint${forItems.length > 1 ? 's' : ''} à ${forItems.length > 1 ? 'leurs éléments' : 'son élément'}${
      forItems.some(({ it }) => it.audio) ? ' (remplace l’audio existant)' : ''}`);
    if (others.length) lines.push(`« ${others[0].name} » (${bytes(others[0].size)}) comme enregistrement de la séance${x.audio ? ', à la place de « ' + x.audio.name + ' »' : ''}`);
    if (!confirm(`Prise du ${day(x.recorded_on)} :\n- ${lines.join('\n- ')}\n\nEnvoyer ?`)) return;
    const button = d.querySelector('[data-attach]'), label = button.textContent;
    button.disabled = true;
    const failed = [];
    const total = files.length;
    let n = 0;
    const progress = (p) => { button.textContent = `⤒ ${n + 1} / ${total} · ${Math.round(p * 100)} %`; };
    for (const { f, it } of forItems) {
      progress(0);
      try {
        await store.saveItemAudio({ kind: it.kind, filename: it.filename, hanzi: it.hanzi, pinyin: it.pinyin, french: it.french },
                                    f, await wavSeconds(f), progress);
      } catch (err) { failed.push(`${f.name} : ${err.message}`); }
      n += 1;
    }
    if (others.length) {
      progress(0);
      try { await store.attachSessionAudio(id, others[0], await wavSeconds(others[0]), progress); } catch (err) { failed.push(`${others[0].name} : ${err.message}`); }
    }
    button.disabled = false;
    button.textContent = label;
    render();
    if (failed.length) alert(`Envoi raté :\n${failed.join('\n')}`);
  }
  // La liste des candidats n'est remplie qu'à la saisie (des centaines de mots).
  box.addEventListener('focusin', (e) => {
    const input = e.target.closest('[data-insert] [name="what"]');
    if (!input) return;
    const x = store.sessions().find((s) => s.id === Number(input.closest('[data-session]').dataset.session));
    input.form.querySelector('datalist').innerHTML = [...candidates(x).values()].map((c) => `<option value="${esc(label(c))}"></option>`).join('');
  });
  box.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-insert]');
    if (!f) return;
    e.preventDefault();
    const id = Number(f.closest('[data-session]').dataset.session);
    const x = store.sessions().find((s) => s.id === id);
    const typed = f.elements.what.value.trim(), filename = typed.split(' · ')[0];
    const all = [...candidates(x).values()];
    const found = all.filter((c) => c.filename === filename);
    const c = found.length === 1 ? found[0] : all.find((c) => label(c) === typed);
    if (!c) { alert(`« ${typed} » : rien à insérer sous ce nom. Choisissez dans la liste proposée.`); return; }
    const button = f.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await store.updateSession(id, { add: c, at: Number(f.elements.at.value) - 1 });
      store.mark(c);
    } catch (err) {
      button.disabled = false;
      alert(`Échec : ${err.message}`);
    }
  });
  render();
  return { render };
    }
}

if (typeof module !== 'undefined') module.exports = RecordingSessions;
