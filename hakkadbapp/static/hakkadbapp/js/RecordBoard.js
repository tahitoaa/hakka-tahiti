/* RecordBoard -- l'enregistrement, en deux étapes :
 *   🎙 À enregistrer : le tableau (comme Brouillons / À valider), Mots et
 *      Expressions en onglets, filtré par état, thème et origine ; ✓ coche ce
 *      qui est enregistré sur un enregistreur ; le studio plein écran
 *      (« 🎙 Commencer l'enregistrement », ou une ligne) enregistre au micro,
 *      un élément à la fois ; noms pour Audacity ; déclarer la prise.
 *   🎧 Prises : RecordingSessions.js.
 * Chaque membre dépose SA version audio d'un élément (une au plus ; la refaire
 * la remplace), en même temps que les autres ; tout membre connecté les écoute.
 * ★ : la version retenue pour le zip (choisie par un éditeur, sinon la plus récente).
 *
 * Données : GET /api/parcours (parcours.py) ; actions : /api/a-enregistrer/…
 * La partie sans navigateur (RecordBoard.* statiques) est testée dans
 * tests/recordBoard.test.js. */
class RecordBoard {
    static STATES = [['todo', 'À faire'], ['ready', 'Prêts'], ['covered', 'Couverts par un homophone'], ['', 'Tout']];
    static PAGE = 200;

    static escape(s) {
        return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    /** Le pinyin affiché (système choisi dans « J'affiche en »), tons en exposants. */
    static tones(p) {
        const shown = typeof Romanization !== 'undefined' && Romanization.systems?.().length ? Romanization.fromPinyin(p) : p;
        return String(shown ?? '').replace(/[1-8]/g, (d) => '¹²³⁴⁵⁶⁷⁸'[d - 1]);
    }

    /** Un élément du Parcours est-il à enregistrer (ou l'a-t-il été) ? */
    static recordable(it) {
        return ['a_enregistrer', 'prise', 'pret'].includes(it.step);
    }

    /** todo (à enregistrer, ou coché sans audio) · ready (une version audio, ou
     *  sa prise est traitée) · covered (l'audio d'un homophone de la plateforme). */
    static state(it) {
        if (it.step === 'pret') return !it.rec && it.homophone ? 'covered' : 'ready';
        return 'todo';
    }

    static themes(it) {
        return String(it.theme || '').split(/[,;]/).map((t) => t.trim()).filter(Boolean);
    }

    /** f : {state, kind, theme, origin, query} ('' : tous). */
    static filter(items, f = {}) {
        const q = String(f.query || '').trim().toLowerCase();
        return items.filter((it) => RecordBoard.recordable(it)
            && (!f.state || RecordBoard.state(it) === f.state)
            && (!f.kind || it.kind === f.kind)
            && (!f.theme || RecordBoard.themes(it).includes(f.theme))
            && (!f.origin || it.origin === f.origin)
            && (!q || [it.hanzi, it.pinyin, it.french, it.theme, it.filename, it.origin]
                .some((v) => String(v || '').toLowerCase().includes(q))));
    }

    /** [[caractère, syllabe]] d'une expression, pour l'afficher en furigana ;
     *  [[hanzi, pinyin]] quand ils ne s'alignent pas. */
    static furigana(hanzi, pinyin) {
        const chars = [...String(hanzi || '')].filter((c) => /\p{Script=Han}/u.test(c));
        const syl = [...String(pinyin || '').matchAll(/[a-zA-Züāáǎàēéěèīíǐìōóǒòūúǔù'’?]+[0-8]?/gu)].map((m) => m[0]);
        if (!chars.length || chars.length !== syl.length) return [[String(hanzi || '').replace(/\s+/g, ''), String(pinyin || '')]];
        return chars.map((c, i) => [c, syl[i]]);
    }

    /** La valeur d'un filtre parmi les éléments : [[valeur, nombre]], triées. */
    static values(items, pick) {
        const n = new Map();
        items.forEach((it) => [].concat(pick(it)).filter(Boolean).forEach((v) => n.set(v, (n.get(v) || 0) + 1)));
        return [...n].sort((a, b) => a[0].localeCompare(b[0], 'fr'));
    }

    /** L'élément après un enregistrement (rec : la réponse de l'API, ou null). */
    static applyRecorded(it, recorded) {
        if (!recorded) {
            it.rec = null;
            it.step = 'a_enregistrer';
            return it;
        }
        const session = it.rec?.session || (recorded.session ? { id: recorded.session } : null);
        it.rec = { audio: recorded.audio, seconds: recorded.seconds, versions: recorded.versions || [],
            by: recorded.by, at: recorded.at, audio_at: recorded.audio_at, session };
        it.step = recorded.audio || session?.status === 'processed' ? 'pret' : 'prise';
        return it;
    }

    // ---- Navigateur ----

    /** search : le champ de recherche de la page hôte (sinon le sien) ;
     *  embedded : la page hôte affiche ses propres étapes (show(view)) ;
     *  onCounts({a_enregistrer, prises}) ; onView(view). */
    constructor(root, { search = null, embedded = false, onCounts = null, onView = null } = {}) {
        this.root = root;
        this.$ = (sel) => root.querySelector(sel) || document.querySelector(sel);
        this.embedded = embedded;
        this.onCounts = onCounts;
        this.onView = onView;
        this.items = [];
        this.sessions = [];
        this.recorded = new Map();
        this.listeners = [];
        this.editor = false;
        this.started = false;
        this.view = 'a_enregistrer';
        this.f = { state: 'todo', kind: 'word', theme: '', origin: '', query: '' };
        this.limit = RecordBoard.PAGE;
        this.player = new Audio();
        this.search = search || this.$('#rb-q');
        if (!search) this.search.hidden = false;
        if (!embedded) {
            this.$('#rb-tabs').hidden = false;
            const v = new URLSearchParams(location.search).get('etape');
            if (v === 'prises') this.view = 'prises';
        }
        this.f.query = this.search.value || '';
        this.bind();
        this.studioInit();
    }

    csrf() {
        return decodeURIComponent((document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '');
    }

    async post(url, body) {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': this.csrf() }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `erreur ${res.status}`);
        return data;
    }

    toast(text, bad = false) {
        const t = this.$('#rb-toast');
        t.textContent = text;
        t.classList.toggle('is-bad', bad);
        t.hidden = false;
        clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 2500);
    }

    take(data) {
        this.items = (data.items || []).filter((it) => RecordBoard.recordable(it));
        this.sessions = data.sessions || [];
        this.recorded = new Map((data.recorded || []).map((r) => [`${r.kind}|${r.filename}`, r]));
        this.editor = !!data.editor;
    }

    async load() {
        this.started = true;
        try {
            const res = await fetch('/api/parcours', { headers: { Accept: 'application/json' } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || res.status);
            this.take(data);
        } catch (err) {
            this.$('#rb-rows').innerHTML = `<tr><td colspan="9" class="vt-empty">Impossible de charger : ${RecordBoard.escape(err.message)}</td></tr>`;
            return;
        }
        this.render();
        this.listeners.forEach((f) => f());
    }

    /** Une prise ou un audio a changé : relu en arrière-plan. */
    changed() {
        this.renderCounts();
        clearTimeout(this.reloadTimer);
        this.reloadTimer = setTimeout(() => this.reload(), 600);
    }

    async reload() {
        if (this.studio?.dialog.open) return;      // relu à la fermeture du studio
        try {
            this.take(await (await fetch('/api/parcours', { headers: { Accept: 'application/json' } })).json());
            this.render();
            this.listeners.forEach((f) => f());
        } catch (err) { /* la page reste telle quelle */ }
    }

    /** La vue choisie par la page hôte : 'a_enregistrer' ou 'prises'. */
    show(view) {
        this.view = view === 'prises' ? 'prises' : 'a_enregistrer';
        if (!this.started) return this.load();
        this.render();
        return null;
    }

    counts() {
        return { a_enregistrer: RecordBoard.filter(this.items, { state: 'todo' }).length,
            prises: this.sessions.filter((x) => x.status === 'to_process').length };
    }

    renderCounts() {
        const n = this.counts();
        this.root.querySelectorAll('[data-rb-count]').forEach((el) => { el.textContent = n[el.dataset.rbCount] || 0; });
        this.onCounts?.(n);
    }

    render() {
        const prises = this.view === 'prises';
        this.$('#rb-record').hidden = prises;
        this.$('#rb-sessions').hidden = !prises;
        this.root.querySelectorAll('[data-rb-view]').forEach((a) => {
            if (a.dataset.rbView === this.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
        });
        this.renderCounts();
        this.onView?.(this.view);
        if (!this.embedded) {
            const url = new URL(location.href);
            url.searchParams.set('etape', this.view);
            try { history.replaceState(null, '', url); } catch (e) { /* ignore */ }
        }
        if (prises) return this.mountSessions();
        this.renderBar();
        this.renderRows();
    }

    renderBar() {
        const e = RecordBoard.escape;
        const base = RecordBoard.filter(this.items, { ...this.f, state: '', kind: '' });
        const byState = RecordBoard.values(base, (it) => RecordBoard.state(it));
        const n = Object.fromEntries(byState);
        this.$('#rb-states').innerHTML = RecordBoard.STATES
            .filter(([s]) => s !== 'covered' || n.covered)
            .map(([s, label]) => `<button type="button" data-state="${s}" aria-pressed="${this.f.state === s}">${label} <small>${s ? n[s] || 0 : base.length}</small></button>`).join('');
        const select = (name, label, options) => `<select data-f="${name}" aria-label="${label}"${this.f[name] ? ' class="is-on"' : ''}>
            <option value="">${label}</option>${options.map(([v, c]) => `<option value="${e(v)}"${this.f[name] === v ? ' selected' : ''}>${e(v)} (${c})</option>`).join('')}</select>`;
        this.$('#rb-filters').innerHTML = select('theme', 'Tous les thèmes', RecordBoard.values(this.items, RecordBoard.themes))
            + select('origin', 'Toutes les origines', RecordBoard.values(this.items, (it) => it.origin));
        const shown = RecordBoard.filter(this.items, { ...this.f, kind: '' });
        const kinds = { word: shown.filter((it) => it.kind === 'word').length, expression: shown.filter((it) => it.kind === 'expression').length };
        this.$('#rb-kinds').innerHTML = [['word', 'Mots'], ['expression', 'Expressions']].map(([k, label]) =>
            `<button type="button" role="tab" data-kind-tab="${k}" aria-selected="${this.f.kind === k}">${label} <span class="vt-kinds-n">${kinds[k]}</span></button>`).join('');
        const undeclared = [...this.recorded.values()].filter((r) => !r.session).length;
        this.$('#rb-tools').innerHTML = `
          <button type="button" class="rec-show-btn" data-tool="start" title="Les lignes affichées une par une, en grand, pour les enregistrer à la suite">🎙 Commencer l’enregistrement</button>
          <button type="button" class="rec-export-btn" data-tool="names" title="Les noms de fichiers des lignes affichées (onglet et filtres), un par ligne, sans .wav : pour renommer dans Audacity">⤓ Noms (Audacity)</button>
          <button type="button" class="rec-declare-btn" data-tool="declare" ${undeclared ? '' : 'disabled'}
            title="Les éléments cochés ✓, pas encore dans une prise, forment un enregistrement daté à découper dans Audacity">🎧 Déclarer la prise (${undeclared})</button>`;
    }

    visible() {
        return RecordBoard.filter(this.items, this.f);
    }

    renderRows() {
        const rows = this.visible();
        this.shown = rows;
        const body = this.$('#rb-rows');
        if (!rows.length) {
            body.innerHTML = `<tr><td colspan="9" class="vt-empty">${this.f.state === 'todo' && !this.f.query && !this.f.theme && !this.f.origin
                ? `Tout est enregistré ici 🎉` : 'Rien ne correspond.'}</td></tr>`;
        } else body.innerHTML = rows.slice(0, this.limit).map((it, i) => this.rowHtml(it, i)).join('');
        const more = this.$('#rb-more');
        more.hidden = rows.length <= this.limit;
        more.textContent = `Afficher plus (${rows.length - this.limit} de plus)`;
    }

    versionsHtml(it, compact = false) {
        const e = RecordBoard.escape;
        const vers = it.rec?.versions || [];
        const many = vers.length > 1;
        return vers.map((v) => `<span class="rb-ver${v.retained ? ' is-kept' : ''}${v.mine ? ' is-mine' : ''}">
            <button type="button" class="rec-play" data-play="v|${v.id}" title="Écouter la version de ${e(v.by || '?')}${v.retained ? ' (retenue pour le zip)' : ''}">▶ ${
                many && v.retained ? '★ ' : ''}${e(v.mine ? 'moi' : v.by || '?')}${v.seconds ? ` ${v.seconds.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s` : ''}</button>${
                compact ? '' : `${this.editor && many && !v.retained ? `<button type="button" class="rb-x" data-ver-keep="${v.id}" title="Retenir cette version pour le zip e-reo">★</button>` : ''}${
                    v.mine || this.editor ? `<button type="button" class="rb-x" data-ver-del="${v.id}" title="Supprimer ${v.mine ? 'ma version' : 'cette version'}">✕</button>` : ''}`}</span>`).join('');
    }

    rowHtml(it, i) {
        const e = RecordBoard.escape;
        const st = RecordBoard.state(it);
        const r = it.rec;
        const inSession = r?.session;
        const done = st === 'covered' ? '' : `<input type="checkbox" data-done ${r ? 'checked' : ''} ${inSession ? 'disabled' : ''}
            aria-label="${e(it.hanzi)} enregistré" title="${inSession ? `Dans la prise${inSession.on ? ` du ${new Date(`${inSession.on}T12:00:00`).toLocaleDateString('fr-FR')}` : ''}` : 'Enregistré sur un enregistreur : à déclarer dans une prise'}">`;
        const hz = it.kind === 'expression'
            ? `<span class="rec-furigana">${RecordBoard.furigana(it.hanzi, it.pinyin).map(([c, s]) => `<ruby class="hanzi">${e(c)}<rt>${e(RecordBoard.tones(s))}</rt></ruby>`).join('')}</span>`
            : `<span class="hanzi">${e(it.hanzi)}</span>`;
        const ex = it.example ? `${e(RecordBoard.tones(it.example.target))}<small>${e(it.example.french || '')}</small>` : '<span class="text-gray-400">—</span>';
        const audio = st === 'covered'
            ? `<span class="rb-cov" title="Lu comme ce mot de la plateforme, qui a un audio : repris dans le zip">≈ ${e(it.homophone)}</span>`
            : `<div class="rb-vers">${this.versionsHtml(it)}${typeof WavRecorder !== 'undefined' && WavRecorder.supported()
                ? `<button type="button" class="rb-rec" data-rec-row="${i}" title="Enregistrer ma version au micro">● ${(r?.versions || []).some((v) => v.mine) ? 'Refaire' : 'Enregistrer'}</button>` : ''}</div>
              ${inSession ? `<span class="rb-state">🎧 prise${inSession.status === 'processed' ? ' traitée' : ''}</span>` : r && !r.audio ? '<span class="rb-state">✓ coché, à déclarer</span>' : ''}`;
        const lex = it.origin === 'Lexique';
        return `<tr data-i="${i}" data-id="${e(it.id)}">
            <td class="rec-done">${done}</td>
            <td class="rb-hz">${hz}</td>
            <td class="rb-py">${e(RecordBoard.tones(it.pinyin))}</td>
            <td class="vt-french">${e(it.french) || '<i>—</i>'}</td>
            <td class="rec-example rb-opt">${ex}</td>
            <td class="vt-meta rb-opt">${e(it.theme)}</td>
            <td class="rec-file rb-opt">${e(it.filename)}</td>
            <td class="rb-audio">${audio}</td>
            <td class="rb-opt"><span class="rec-origin ${lex ? 'rec-origin-lexique' : 'rec-origin-ajout'}">${lex ? '① ' : '② '}${e(it.origin)}</span></td>
          </tr>`;
    }

    rowItem(el) {
        const tr = el.closest('tr[data-i]');
        return tr ? this.shown[Number(tr.dataset.i)] : null;
    }

    redrawRow(it) {
        const i = this.shown?.indexOf(it);
        const tr = i >= 0 ? this.$(`#rb-rows tr[data-i="${i}"]`) : null;
        if (tr) tr.outerHTML = this.rowHtml(it, i);
        this.renderCounts();
    }

    payload(it) {
        return { kind: it.kind, filename: it.filename, hanzi: it.hanzi, pinyin: it.pinyin, french: it.french };
    }

    /** ✓ Enregistré (sur un enregistreur) : coché / décoché. */
    async toggleDone(it, on) {
        const mine = (it.rec?.versions || []).filter((v) => v.mine).length;
        if (!on && mine && !confirm(`Décocher « ${it.hanzi} » supprime aussi votre version audio. Continuer ?`)) return false;
        const { recorded } = await this.post('/api/a-enregistrer/enregistre', { ...this.payload(it), done: on });
        this.remember(it, recorded);
        return true;
    }

    remember(it, recorded) {
        RecordBoard.applyRecorded(it, recorded);
        if (recorded) this.recorded.set(it.key, recorded); else this.recorded.delete(it.key);
        this.redrawRow(it);
        if (!this.studio?.dialog.open) this.renderBar();
        this.changed();
    }

    /** PUT d'un .wav vers l'adresse signée du stockage. */
    static put(url, blob, onProgress) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('PUT', url);
            xhr.setRequestHeader('Content-Type', 'audio/wav');
            if (onProgress) xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) onProgress(ev.loaded / ev.total); };
            xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve()
                : reject(new Error(`envoi refusé (${xhr.status}) ${xhr.responseText.slice(0, 150)}`)));
            xhr.onerror = () => reject(new Error('envoi interrompu (connexion ?)'));
            xhr.send(blob);
        });
    }

    /** Ma version d'un élément : envoyée au stockage, puis déclarée. */
    async saveAudio(item, blob, seconds, onProgress = null) {
        const { upload } = await this.post('/api/a-enregistrer/audio/envoi', item);
        await RecordBoard.put(upload.url, blob, onProgress);
        const { recorded } = await this.post('/api/a-enregistrer/audio/enregistre', { ...item, path: upload.path, seconds });
        const it = this.items.find((x) => x.key === `${recorded.kind}|${recorded.filename}`);
        if (it) this.remember(it, recorded); else { this.recorded.set(`${recorded.kind}|${recorded.filename}`, recorded); this.changed(); }
        return recorded;
    }

    async version(id, action) {
        if (action === 'delete' && !confirm('Supprimer cette version audio ? Elle est effacée du stockage.')) return;
        const { recorded } = await this.post(`/api/a-enregistrer/audio/version/${id}`, { action });
        const it = this.items.find((x) => x.key === `${recorded.kind}|${recorded.filename}`);
        if (it) this.remember(it, recorded);
        this.toast(action === 'choose' ? '★ Version retenue pour le zip' : 'Version supprimée');
    }

    async play(key) {
        const { urls } = await this.post('/api/a-enregistrer/audio/ecouter', { items: [key] });
        if (!urls[key]) throw new Error('pas d’audio');
        this.player.pause();
        this.player.src = urls[key];
        await this.player.play();
    }

    /** « 🎧 Prises » : RecordingSessions.js, branché sur ces données. */
    mountSessions() {
        if (this.sessionsView) return this.sessionsView.render();
        const self = this;
        const key = (it) => `${it.kind}|${it.filename}`;
        const store = {
            sessions: () => self.sessions,
            entries: () => [...self.recorded.values()],
            candidates: () => self.items.filter((it) => RecordBoard.state(it) !== 'covered').map((it) => self.payload(it)),
            onChange: (f) => self.listeners.push(f),
            async updateSession(id, payload) {
                const { session } = await self.post(`/api/a-enregistrer/prises/${id}`, payload);
                self.sessions = session ? self.sessions.map((x) => (x.id === id ? session : x)) : self.sessions.filter((x) => x.id !== id);
                const inside = new Set((session?.items || []).map(key));
                self.recorded.forEach((e, k) => {
                    if (inside.has(k)) e.session = id;
                    else if (e.session === id) e.session = null;
                });
                self.changed();
                return session;
            },
            async saveItemAudio(item, blob, seconds, onProgress = null) {
                const recorded = await self.saveAudio(item, blob, seconds, onProgress);
                self.sessions.forEach((x) => x.items.forEach((it) => {
                    if (key(it) === key(recorded)) Object.assign(it, { audio: true, seconds: recorded.seconds, versions: recorded.versions });
                }));
                return recorded;
            },
            async attachSessionAudio(id, file, seconds, onProgress = null) {
                const { upload } = await self.post(`/api/a-enregistrer/prises/${id}/envoi`, {});
                await RecordBoard.put(upload.url, file, onProgress);
                return this.updateSession(id, { audio: { path: upload.path, name: file.name, size: file.size, seconds } });
            },
            audioUrls: async (keys) => (await self.post('/api/a-enregistrer/audio/ecouter', { items: keys })).urls,
            play: (k) => self.play(k),
            mark: () => self.changed(),
        };
        this.sessionsView = RecordingSessions.mount(this.$('#rb-sessions'), store);
        return null;
    }

    async declare(form) {
        // Dans l'ordre du tableau (celui de la prise), ceux qui sont cochés sans prise, puis les autres.
        const keys = this.items.filter((it) => this.recorded.get(it.key) && !this.recorded.get(it.key).session).map((it) => it.key);
        const rest = [...this.recorded.values()].filter((r) => !r.session).map((r) => `${r.kind}|${r.filename}`).filter((k) => !keys.includes(k));
        const { session } = await this.post('/api/a-enregistrer/prises', { recorded_on: form.elements.recorded_on.value,
            label: form.elements.label.value, notes: form.elements.notes.value, items: [...keys, ...rest] });
        form.hidden = true;
        this.toast(`Prise du ${new Date(`${session.recorded_on}T12:00:00`).toLocaleDateString('fr-FR')} déclarée : ${session.items.length} élément(s)`);
        await this.reload();
        if (this.embedded) this.onView?.('prises', true); else this.show('prises');
    }

    bind() {
        let t;
        this.search.addEventListener('input', () => {
            clearTimeout(t);
            t = setTimeout(() => { this.f.query = this.search.value; this.limit = RecordBoard.PAGE; if (this.view !== 'prises') this.render(); }, 150);
        });
        this.root.addEventListener('click', (ev) => {
            const tab = ev.target.closest('[data-rb-view]');
            if (tab) { ev.preventDefault(); this.show(tab.dataset.rbView); return; }
            const st = ev.target.closest('[data-state]');
            if (st) { this.f.state = st.dataset.state; this.limit = RecordBoard.PAGE; this.render(); return; }
            const k = ev.target.closest('[data-kind-tab]');
            if (k) { this.f.kind = k.dataset.kindTab; this.limit = RecordBoard.PAGE; this.render(); return; }
            if (ev.target.closest('#rb-more')) { this.limit += RecordBoard.PAGE; this.renderRows(); return; }
            const tool = ev.target.closest('[data-tool]');
            if (tool) return this.tool(tool.dataset.tool);
            if (ev.target.closest('[data-declare-cancel]')) { this.$('#rb-declare').hidden = true; return; }
            const play = ev.target.closest('[data-play]');
            if (play && this.root.querySelector('#rb-record').contains(play)) {
                this.play(play.dataset.play).catch((err) => this.toast(`Écoute impossible : ${err.message}`, true));
                return;
            }
            const del = ev.target.closest('[data-ver-del]');
            if (del) { this.version(Number(del.dataset.verDel), 'delete').catch((err) => this.toast(err.message, true)); return; }
            const keep = ev.target.closest('[data-ver-keep]');
            if (keep) { this.version(Number(keep.dataset.verKeep), 'choose').catch((err) => this.toast(err.message, true)); return; }
            const rec = ev.target.closest('[data-rec-row]');
            if (rec) { this.studioOpen(Number(rec.dataset.recRow), true); return; }
            if (ev.target.closest('input, button, a, select, .rec-done')) return;
            const tr = ev.target.closest('#rb-rows tr[data-i]');
            if (tr) this.studioOpen(Number(tr.dataset.i));
        });
        this.root.addEventListener('change', async (ev) => {
            const sel = ev.target.closest('select[data-f]');
            if (sel) { this.f[sel.dataset.f] = sel.value; this.limit = RecordBoard.PAGE; this.render(); return; }
            const box = ev.target.closest('[data-done]');
            if (!box) return;
            const it = this.rowItem(box);
            box.disabled = true;
            try {
                if (!(await this.toggleDone(it, box.checked))) box.checked = !box.checked;
                else this.toast(box.checked ? 'Coché : à déclarer dans une prise' : 'Décoché : de nouveau à enregistrer');
            } catch (err) {
                box.checked = !box.checked;
                this.toast(err.message, true);
            } finally { box.disabled = false; }
        });
        this.$('#rb-declare').addEventListener('submit', (ev) => {
            ev.preventDefault();
            this.declare(ev.target).catch((err) => this.toast(err.message, true));
        });
    }

    tool(name) {
        if (name === 'start') return this.studioOpen(0);
        if (name === 'names') {
            const names = this.visible().filter((it) => RecordBoard.state(it) !== 'covered').map((it) => it.filename);
            return RecordingSessions.download(RecordingSessions.names(names), `noms-${this.f.kind === 'word' ? 'mots' : 'expressions'}.txt`);
        }
        if (name === 'declare') {
            const form = this.$('#rb-declare');
            const n = [...this.recorded.values()].filter((r) => !r.session).length;
            form.querySelector('[data-declare-what]').textContent = `${n} élément${n > 1 ? 's' : ''} coché${n > 1 ? 's' : ''}, dans l'ordre du tableau, forme${n > 1 ? 'nt' : ''} la prise.`;
            const d = new Date();
            form.elements.recorded_on.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            form.hidden = false;
            form.elements.label.focus();
        }
        return null;
    }

    // ---- 🎙 Le studio : un élément à la fois, en grand (fond sombre, voyant REC) ----

    studioInit() {
        const dialog = document.getElementById('rec-show');
        if (!dialog) return;
        const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
            set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } } };
        this.studio = { dialog, card: document.getElementById('rec-show-card'), micBox: document.getElementById('rec-mic'),
            list: [], pos: 0, lockedUntil: 0, store };
        this.mic = { on: store.get('rec-mic') !== 'off', rec: null, devices: [], deviceId: store.get('rec-mic-device') || '',
            phase: 'idle', clip: null, t0: 0, timer: null, error: '', sends: new Map() };
        this.setTheme(store.get('rec-show-theme') || 'dark');
        const s = this.studio;
        s.micBox.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-mic]');
            const play = ev.target.closest('[data-play]');
            if (play) { this.play(play.dataset.play).catch((err) => this.toast(err.message, true)); return; }
            if (!b) return;
            const what = b.dataset.mic;
            if (what === 'go') this.micToggle();
            if (what === 'keep') this.micKeep();
            if (what === 'redo') { this.micDiscard(); this.micToggle(); }
            if (what === 'open') this.micOpen();
            if (what === 'retry') {
                const failed = this.mic.sends.get(this.studioItem()?.key);
                if (failed?.clip) this.micSend(failed.it, failed.clip);
                this.micRender();
            }
        });
        s.micBox.addEventListener('change', (ev) => {
            if (!ev.target.matches('[data-mic-device]')) return;
            this.mic.deviceId = ev.target.value;
            store.set('rec-mic-device', this.mic.deviceId);
            this.micOpen();
        });
        s.card.addEventListener('click', (ev) => {
            const play = ev.target.closest('[data-play]');
            if (play) this.play(play.dataset.play).catch((err) => this.toast(err.message, true));
        });
        dialog.addEventListener('close', () => { this.micClose(); this.render(); this.changed(); });
        dialog.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-show]');
            if (!b) return;
            const what = b.dataset.show;
            if (what === 'close') { dialog.close(); return; }
            if (what === 'mic') { this.micSet(!this.mic.on); return; }
            if (what === 'theme') { this.setTheme(dialog.dataset.theme === 'light' ? 'dark' : 'light'); return; }
            if (what === 'done') {
                if (b.disabled) return;
                const it = this.studioItem();
                b.disabled = true;
                this.toggleDone(it, !it.rec).then(() => this.studioRender())
                    .catch((err) => this.toast(err.message, true)).finally(() => { b.disabled = false; });
                return;
            }
            if (ev.detail <= 1) this.studioMove(Number(what));   // detail 2+ : le même double clic
        });
        document.addEventListener('keydown', (ev) => {
            if (!dialog.open || ev.repeat) return;
            if (ev.target.closest('select, audio')) return;
            if (this.mic.on && ev.key === ' ') { ev.preventDefault(); if (this.mic.phase === 'review') this.micDiscard(); this.micToggle(); return; }
            if (this.mic.on && ev.key === 'Enter' && this.mic.phase === 'review') { ev.preventDefault(); this.micKeep(); return; }
            if (ev.key === 'ArrowRight' || ev.key === ' ') { ev.preventDefault(); this.studioMove(1); }
            if (ev.key === 'ArrowLeft') { ev.preventDefault(); this.studioMove(-1); }
            if (ev.key === 'Enter' && !ev.target.closest('button') && !this.mic.on) { ev.preventDefault(); dialog.querySelector('[data-show="done"]').click(); }
        });
        let x0 = null;
        s.card.addEventListener('touchstart', (ev) => { x0 = ev.touches[0].clientX; }, { passive: true });
        s.card.addEventListener('touchend', (ev) => {
            if (x0 === null) return;
            const dx = ev.changedTouches[0].clientX - x0;
            x0 = null;
            if (Math.abs(dx) > 60) this.studioMove(dx < 0 ? 1 : -1);
        });
    }

    setTheme(name) {
        const { dialog } = this.studio;
        dialog.dataset.theme = name;
        const b = dialog.querySelector('[data-show="theme"]');
        b.innerHTML = name === 'light' ? '☾<span class="rec-hide-sm"> Sombre</span>' : '☀<span class="rec-hide-sm"> Clair</span>';
        b.title = name === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair';
        this.studio.store.set('rec-show-theme', name);
    }

    studioItem() {
        return this.studio.list[this.studio.pos];
    }

    /** Le studio sur les lignes affichées (sauf les homophones), à partir de la ligne i. */
    studioOpen(i = 0, withMic = false) {
        const s = this.studio;
        if (!s) return;
        const rows = (this.shown || []).filter((it) => RecordBoard.state(it) !== 'covered');
        if (!rows.length) { this.toast('Aucune ligne à enregistrer avec ces filtres.', true); return; }
        s.list = rows;
        s.pos = Math.max(0, rows.indexOf(this.shown[i]));
        if (withMic && !this.mic.on) this.micSet(true);
        this.studioRender();
        if (!s.dialog.open) s.dialog.showModal();
        if (this.mic.on && !this.mic.rec?.stream) this.micOpen();
    }

    studioMove(step) {
        const s = this.studio;
        const now = Date.now();
        if (now < s.lockedUntil) return;
        const next = Math.min(s.list.length - 1, Math.max(0, s.pos + step));
        if (next === s.pos || this.mic.phase === 'recording') return;
        if (this.mic.phase === 'review') this.micDiscard();
        s.lockedUntil = now + 450;
        s.pos = next;
        s.card.classList.add('is-changing');
        setTimeout(() => { this.studioRender(); s.card.classList.remove('is-changing'); }, 120);
    }

    studioRender() {
        const s = this.studio;
        const e = RecordBoard.escape;
        const it = this.studioItem();
        document.getElementById('rec-show-count').innerHTML = `<span class="rec-live">REC</span><span class="rec-hide-sm">${
            it.kind === 'word' ? 'Mots' : 'Expressions'} · </span><b>${s.pos + 1} / ${s.list.length}</b>`;
        const main = it.kind === 'word'
            ? `<div class="hanzi rec-show-hanzi">${e(it.hanzi)}</div><div class="rec-show-pinyin">${e(RecordBoard.tones(it.pinyin))}</div>`
            : `<div class="rec-furigana">${RecordBoard.furigana(it.hanzi, it.pinyin).map(([c, y]) => `<ruby class="hanzi">${e(c)}<rt>${e(RecordBoard.tones(y))}</rt></ruby>`).join('')}</div>`;
        const example = it.kind === 'word' && it.example
            ? `<div class="rec-show-example">${e(RecordBoard.tones(it.example.target))}<small>${e(it.example.french || '')}</small></div>` : '';
        const others = (it.rec?.versions || []).filter((v) => !v.mine);
        s.card.innerHTML = `${main}<div class="rec-show-french">${e(it.french)}</div>${example}
            <div class="rec-show-meta">${it.theme ? `${e(it.theme)} · ` : ''}<span class="rec-file">${e(it.filename)}</span> · ${e(it.origin)}</div>
            ${others.length ? `<div class="rec-show-vers">Déjà enregistré par : ${this.versionsHtml({ rec: { versions: others } }, true)}</div>` : ''}`;
        const isDone = !!it.rec;
        const done = s.dialog.querySelector('[data-show="done"]');
        done.setAttribute('aria-pressed', String(isDone));
        done.disabled = !!it.rec?.session;
        done.innerHTML = it.rec?.session ? '🎧 Dans une prise déclarée' : isDone ? '✓ Enregistré <small>· toucher pour annuler</small>' : '● Marquer comme enregistré';
        const next = s.dialog.querySelector('[data-show="1"]');
        next.textContent = isDone ? 'Suivant →' : 'Passer →';
        next.classList.toggle('is-next', isDone);
        s.dialog.querySelector('[data-show="-1"]').disabled = s.pos === 0;
        next.disabled = s.pos === s.list.length - 1;
        this.micRender();
    }

    // 🎙 Micro : ● Enregistrer / ■ Arrêter (Espace), réécouter, puis « ✓ Garder →
    // suivant » (Entrée) ou « ↺ Refaire ». Le .wav part en arrière-plan pendant
    // qu'on enregistre le suivant ; un envoi raté se réessaie.

    micSet(on) {
        this.mic.on = on;
        this.studio.store.set('rec-mic', on ? 'on' : 'off');
        if (on) this.micOpen(); else this.micClose();
        this.micRender();
    }

    async micOpen() {
        const mic = this.mic;
        if (typeof WavRecorder === 'undefined' || !WavRecorder.supported()) { mic.error = 'Ce navigateur ne sait pas enregistrer le micro.'; return this.micRender(); }
        try {
            mic.error = '';
            mic.rec = mic.rec || new WavRecorder({ onLevel: (p) => this.micLevel(p) });
            await mic.rec.open(mic.deviceId);
            mic.devices = await WavRecorder.devices();
        } catch (err) {
            if (mic.deviceId) { mic.deviceId = ''; this.studio.store.set('rec-mic-device', ''); return this.micOpen(); }   // micro débranché
            mic.error = err.name === 'NotAllowedError' ? 'Micro refusé : autorisez-le pour ce site (icône à gauche de l’adresse).' : `Micro indisponible : ${err.message}`;
        }
        return this.micRender();
    }

    micLevel(peak) {
        this.lastLevel = Math.max((this.lastLevel || 0) * 0.85, peak);
        if (this.levelFrame) return;
        this.levelFrame = requestAnimationFrame(() => {
            this.levelFrame = 0;
            const bar = this.studio.micBox.querySelector('.rec-meter i');
            if (bar) { bar.style.width = `${Math.min(100, Math.round(this.lastLevel * 100))}%`; bar.classList.toggle('is-hot', this.lastLevel > 0.97); }
        });
    }

    micClose() {
        const mic = this.mic;
        if (!mic) return;
        clearInterval(mic.timer);
        mic.rec?.close();
        mic.rec = null;
        if (mic.clip) URL.revokeObjectURL(mic.clip.url);
        mic.phase = 'idle';
        mic.clip = null;
    }

    micDiscard() {
        if (this.mic.clip) URL.revokeObjectURL(this.mic.clip.url);
        this.mic.clip = null;
        this.mic.phase = 'idle';
    }

    micToggle() {
        const mic = this.mic;
        if (!mic.rec?.stream) return;
        if (mic.phase === 'recording') {
            clearInterval(mic.timer);
            const clip = mic.rec.stop();
            mic.clip = { ...clip, url: URL.createObjectURL(clip.blob), it: this.studioItem() };
            mic.phase = 'review';
            this.micRender();
            this.studio.micBox.querySelector('audio')?.play().catch(() => {});
            return;
        }
        this.micDiscard();
        this.player.pause();
        mic.rec.start();
        mic.phase = 'recording';
        mic.t0 = Date.now();
        mic.timer = setInterval(() => {
            const t = this.studio.micBox.querySelector('[data-mic-time]');
            if (t) t.textContent = RecordBoard.secs((Date.now() - mic.t0) / 1000);
        }, 100);
        this.micRender();
    }

    static secs(n) {
        return `${n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
    }

    micSend(it, clip) {
        const k = it.key;
        this.mic.sends.set(k, { state: 'sending', clip, it });
        this.saveAudio(this.payload(it), clip.blob, clip.seconds)
            .then(() => { this.mic.sends.set(k, { state: 'ok' }); URL.revokeObjectURL(clip.url); })
            .catch((err) => this.mic.sends.set(k, { state: 'error', message: err.message, clip, it }))
            .finally(() => { if (this.studio.dialog.open && this.mic.phase !== 'review') this.studioRender(); });
    }

    micKeep() {
        const mic = this.mic;
        if (mic.phase !== 'review' || !mic.clip) return;
        const clip = mic.clip;
        mic.clip = null;
        mic.phase = 'idle';
        if (clip.seconds < 0.3) { this.toast('Trop court : rien gardé.', true); this.micRender(); return; }
        this.micSend(clip.it, clip);
        if (this.studio.pos < this.studio.list.length - 1) this.studioMove(1); else this.studioRender();
    }

    micRender() {
        const s = this.studio;
        const mic = this.mic;
        const e = RecordBoard.escape;
        const box = s.micBox;
        s.dialog.querySelector('[data-show="mic"]').setAttribute('aria-pressed', String(mic.on));
        box.hidden = !mic.on;
        s.dialog.dataset.mic = mic.on ? 'on' : 'off';
        if (!mic.on || !s.list.length) return;
        const it = this.studioItem();
        const sending = mic.sends.get(it.key);
        const mine = (it.rec?.versions || []).find((v) => v.mine);
        const devices = mic.devices.length > 1 ? `<select data-mic-device aria-label="Micro">${mic.devices.map((d, n) =>
            `<option value="${e(d.deviceId)}"${d.deviceId === mic.deviceId || (!mic.deviceId && n === 0) ? ' selected' : ''}>${e(d.label || `Micro ${n + 1}`)}</option>`).join('')}</select>`
            : `<span>🎙 ${e(mic.rec?.label || 'micro')}</span>`;
        let status = '';
        if (sending?.state === 'sending') status = '<span>⤒ Envoi…</span>';
        else if (sending?.state === 'error') status = `<span class="rec-mic-err">✕ Envoi raté (${e(sending.message)})</span> <button type="button" class="rec-mic-redo" data-mic="retry">↻ Réessayer</button>`;
        else if (mine) status = `<span class="rec-mic-ok">✓ Ma version</span>${RecordingSessions.play(`v|${mine.id}`, mine.seconds)}`;
        let body;
        if (mic.error) body = `<div class="rec-mic-line rec-mic-err">${e(mic.error)} <button type="button" class="rec-mic-redo" data-mic="open">Réessayer</button></div>`;
        else if (mic.phase === 'review' && mic.clip) {
            const c = mic.clip;
            const warn = c.peak > 0.98 ? '<span class="rec-mic-warn">⚠ Saturé : baissez le gain du micro ou éloignez-vous.</span>'
                : c.peak < 0.05 ? '<span class="rec-mic-warn">⚠ Très faible : rapprochez-vous ou montez le gain.</span>' : '';
            body = `<audio controls src="${c.url}"></audio>
              <div class="rec-mic-line"><span>${RecordBoard.secs(c.seconds)}</span>${warn}</div>
              <div class="rec-mic-line"><button type="button" class="rec-mic-keep" data-mic="keep" title="Entrée">✓ Garder${s.pos < s.list.length - 1 ? ' → suivant' : ''}</button>
                <button type="button" class="rec-mic-redo" data-mic="redo" title="Espace">↺ Refaire</button></div>`;
        } else {
            const on = mic.phase === 'recording';
            body = `<button type="button" class="rec-mic-go${on ? ' is-on' : ''}" data-mic="go" ${mic.rec?.stream ? '' : 'disabled'} title="Espace">
                ${on ? `■ Arrêter <span data-mic-time>${RecordBoard.secs((Date.now() - mic.t0) / 1000)}</span>` : mine ? '● Refaire ma version' : '● Enregistrer'}</button>`;
        }
        box.innerHTML = `<div class="rec-mic-line">${devices}<span class="rec-meter"><i></i></span>${status}</div>${body}`;
    }
}

if (typeof module !== 'undefined') module.exports = RecordBoard;
