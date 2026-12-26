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
    static STATES = [['todo', 'À faire'], ['inprise', 'Dans une prise'], ['tocheck', 'À écouter'], ['ready', 'Prêts'], ['covered', 'Couverts par un homophone'], ['', 'Tout']];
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

    /** todo (à enregistrer, ou coché sans être encore dans une prise) ·
     *  inprise (dans une prise déclarée, à découper : plus à enregistrer) ·
     *  ready (une version audio, ou sa prise est traitée) · covered (l'audio
     *  d'un homophone de la plateforme). */
    static state(it) {
        // Enregistré seul (hors prise), pas encore écouté et accepté : dans « 🎧 Prises ».
        if (it.rec?.to_check) return 'tocheck';
        if (it.step === 'pret') return !it.rec && it.homophone ? 'covered' : 'ready';
        if (it.rec?.session) return 'inprise';
        return 'todo';
    }

    /** Dans une prise pas encore traitée (l'étape « 🎧 Prises », découpé ou non). */
    static inPrise(it) {
        return it.rec?.session?.status === 'to_process';
    }

    /** L'étape du Suivi où l'élément compte, une seule : 'a_enregistrer',
     *  'prises', ou '' (prêt : il compte dans « Validés » / « Sur e-reo »). */
    static journeyStep(it) {
        if (!RecordBoard.recordable(it)) return '';
        if (RecordBoard.inPrise(it) || RecordBoard.state(it) === 'tocheck') return 'prises';
        return RecordBoard.state(it) === 'todo' ? 'a_enregistrer' : '';
    }

    /** ✎ Modifier un ajout depuis « À enregistrer » ou « Prises » : le même
     *  formulaire que les autres étapes (la table du Suivi, onEdit). `ref` :
     *  l'id de l'ajout, ou la clé « kind|fichier » d'un élément. */
    static editHtml(ref) {
        const t = typeof window !== 'undefined' ? window.validationTable : null;
        if (!t || ref === null || ref === undefined || ref === '') return '';
        let id = ref;
        if (typeof ref === 'string' && ref.includes('|')) {
            id = window.parcoursRec?.items.find((x) => x.key === ref && x.addition)?.addition;
        }
        const a = id ? t.additions.find((x) => x.id === Number(id)) : null;
        return a ? `<button type="button" class="rb-edit-btn" data-edit-addition="${a.id}" title="Modifier cet ajout"
            aria-label="Modifier ${RecordBoard.escape(a.hanzi)}">✎</button>` : '';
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

    /** L'expression mot par mot (comme Sentence.js) : [[[caractère, syllabe]…]…],
     *  un groupe par mot ; un seul groupe quand les mots ne s'alignent pas. */
    static cut(hanzi, pinyin) {
        const words = (t) => String(t || '').trim().split(/\s+/).filter(Boolean);
        const hs = words(hanzi);
        const ps = words(pinyin);
        if (hs.length > 1 && hs.length === ps.length) {
            const groups = hs.map((h, i) => RecordBoard.furigana(h, ps[i]));
            // Chaque mot s'aligne caractère par caractère (sinon : le tout).
            if (groups.every((g, i) => g.length > 1 || [...hs[i]].filter((c) => /\p{Script=Han}/u.test(c)).length <= 1)) return groups;
        }
        return [RecordBoard.furigana(hanzi, pinyin)];
    }

    /** Le HTML d'une expression, mot par mot. */
    static cutHtml(it, cls = 'rec-furigana', tag = 'div') {
        const e = RecordBoard.escape;
        return `<${tag} class="${cls}">${RecordBoard.cut(it.hanzi, it.pinyin).map((g) => `<span class="rec-word">${g
            .map(([c, y]) => `<ruby class="hanzi">${e(c)}<rt>${e(RecordBoard.tones(y))}</rt></ruby>`).join('')}</span>`).join('')}</${tag}>`;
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
            by: recorded.by, at: recorded.at, audio_at: recorded.audio_at, session, to_check: !!recorded.to_check };
        it.step = !recorded.to_check && (recorded.audio || session?.status === 'processed') ? 'pret' : 'prise';
        return it;
    }

    // ---- Navigateur ----

    /** search : le champ de recherche de la page hôte (sinon le sien) ;
     *  embedded : la page hôte affiche ses propres étapes (show(view)) ;
     *  onCounts({a_enregistrer, prises}) (prises : éléments dans les prises à traiter) ; onView(view). */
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
        this.facets = {};            // comme « À valider » : facette -> valeur choisie ('' = toutes)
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
        this.loadedOnce = true;
        // Les filtres d'un ajout viennent de la table du Suivi : on redessine quand elle arrive.
        const t = typeof window !== 'undefined' ? window.validationTable : null;
        if (t?.loaded?.then && !this.tableWatched) {
            this.tableWatched = true;
            t.loaded.then(() => { if (this.items.length) this.render(); }).catch(() => {});
        }
    }

    async load() {
        this.started = true;
        try {
            const res = await fetch('/api/parcours', { headers: { Accept: 'application/json' } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || res.status);
            this.take(data);
        } catch (err) {
            this.$('#rb-rows').innerHTML = `<tr><td colspan="11" class="vt-empty">Impossible de charger : ${RecordBoard.escape(err.message)}</td></tr>`;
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
        // Chaque élément à une seule étape (journeyStep) : les mêmes que le diaporama.
        // Prises : le nombre d'éléments dans les prises à traiter (pas le nombre de prises).
        const n = (step) => this.items.filter((it) => RecordBoard.journeyStep(it) === step).length;
        return { a_enregistrer: n('a_enregistrer'), prises: n('prises') };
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
        if (prises) { this.renderCheck(); return this.mountSessions(); }
        this.renderBar();
        this.renderRows();
    }

    // Les filtres de « À valider » (ValidationTable.FACETS) : un élément tiré d'un
    // ajout prend ses valeurs ; une entrée du lexique : « Lexique ».
    static FACETS = [['origin', 'Origine'], ['author', 'Auteur'], ['theme', 'Thème'], ['dup', 'Doublons'], ['visa', 'Visas']];

    /** L'ajout d'un élément (la table du Suivi), ou null. */
    static additionOf(it) {
        const t = typeof window !== 'undefined' ? window.validationTable : null;
        return it.addition && t ? t.additions.find((a) => a.id === it.addition) || null : null;
    }

    /** Bascule « Masquer les 👍 » : la table du Suivi le porte et prévient tout le monde. */
    static toggleApproved() {
        const t = typeof window !== 'undefined' ? window.validationTable : null;
        if (!t) return;
        if (typeof t.setHideApproved === 'function') t.setHideApproved(!t.hideApproved);
        else { t.hideApproved = !t.hideApproved; document.dispatchEvent(new CustomEvent('hide-approved-change')); }
    }

    static facetValues(it, facet) {
        if (facet === 'theme') { const t = RecordBoard.themes(it); return t.length ? t : ['Sans thème']; }
        const a = RecordBoard.additionOf(it);
        if (a && typeof ValidationTable !== 'undefined') return ValidationTable.facetValues(a, facet);
        return [{ origin: it.origin || 'Lexique', author: '—', dup: '—', visa: 'Sans visa' }[facet] || '—'];
    }

    /** « Masquer les 👍 » (le réglage de la table du Suivi, commun à tous les diaporamas). */
    static hidden(it) {
        const t = typeof window !== 'undefined' ? window.validationTable : null;
        if (!t?.hideApproved || typeof ValidationTable === 'undefined') return false;
        const a = RecordBoard.additionOf(it);
        return !!a && ValidationTable.approved(ValidationTable.visaCounts(a));
    }

    /** Les filtres (facettes) et « Masquer les 👍 », sans l'état ni l'onglet. */
    passes(it, except = '') {
        return !RecordBoard.hidden(it) && Object.entries(this.facets).every(([f, v]) => !v || f === except
            || RecordBoard.facetValues(it, f).includes(v));
    }

    renderFacets() {
        const box = this.$('#rb-filters');
        if (!box) return;
        const e = RecordBoard.escape;
        const base = RecordBoard.filter(this.items, { ...this.f, kind: '' });
        const selects = RecordBoard.FACETS.map(([facet, label]) => {
            const counts = new Map();
            base.filter((it) => this.passes(it, facet)).forEach((it) => RecordBoard.facetValues(it, facet).forEach((v) => counts.set(v, (counts.get(v) || 0) + 1)));
            const current = this.facets[facet] || '';
            if (current && !counts.has(current)) counts.set(current, 0);
            const options = [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], 'fr'))
                .map(([v, n]) => `<option value="${e(v)}" ${v === current ? 'selected' : ''}>${e(v)} (${n})</option>`).join('');
            return `<label class="${current ? 'is-on' : ''}"><span>${label}</span><select data-facet="${facet}">
                <option value="">Tous</option>${options}</select></label>`;
        }).join('');
        const t = window.validationTable;
        const approved = typeof ValidationTable !== 'undefined'
            ? base.filter((it) => { const a = RecordBoard.additionOf(it); return a && ValidationTable.approved(ValidationTable.visaCounts(a)); }).length : 0;
        const hide = t && (approved || t.hideApproved) ? `<button type="button" class="vt-facets-hide" data-hide-approved aria-pressed="${!!t.hideApproved}"
            title="Ne pas revoir les ajouts qui ont un visa favorable et aucun défavorable (tableaux et tous les diaporamas)">${t.hideApproved ? '👍 masqués' : 'Masquer les 👍'} (${approved})</button>` : '';
        const active = Object.values(this.facets).some(Boolean) || t?.hideApproved;
        box.innerHTML = hide + selects + (active ? '<button type="button" class="vt-facets-reset" data-facets-reset>✕ Effacer</button>' : '');
        const summary = this.$('#rb-settings-summary');
        if (summary) summary.textContent = [...Object.values(this.facets).filter(Boolean), t?.hideApproved ? '👍 masqués' : ''].filter(Boolean).map((v) => ` · ${v}`).join('');
    }

    renderBar() {
        const e = RecordBoard.escape;
        const base = RecordBoard.filter(this.items, { ...this.f, state: '', kind: '' }).filter((it) => this.passes(it));
        const byState = RecordBoard.values(base, (it) => RecordBoard.state(it));
        const n = Object.fromEntries(byState);
        this.$('#rb-states').innerHTML = RecordBoard.STATES
            .filter(([s]) => s !== 'covered' || n.covered)
            .map(([s, label]) => `<button type="button" data-state="${s}" aria-pressed="${this.f.state === s}">${label} <small>${s ? n[s] || 0 : base.length}</small></button>`).join('');
        this.renderFacets();
        const shown = RecordBoard.filter(this.items, { ...this.f, kind: '' }).filter((it) => this.passes(it));
        const kinds = { word: shown.filter((it) => it.kind === 'word').length, expression: shown.filter((it) => it.kind === 'expression').length };
        this.$('#rb-kinds').innerHTML = [['word', 'Mots'], ['expression', 'Expressions']].map(([k, label]) =>
            `<button type="button" role="tab" data-kind-tab="${k}" aria-selected="${this.f.kind === k}">${label} <span class="vt-kinds-n">${kinds[k]}</span></button>`).join('');
        const undeclared = [...this.recorded.values()].filter((r) => !r.session).length;
        const lines = this.visible().length;
        // Deux façons d'enregistrer les lignes affichées, puis ce qui suit une prise en série.
        this.$('#rb-tools').innerHTML = `
          <div class="rb-way"><span class="rb-way-lbl">Enregistrer ${lines > 1 ? `les ${lines} lignes affichées` : 'la ligne affichée'} :</span>
            <button type="button" class="rb-tool rb-tool-serie" data-tool="serie"><b>🎧 Tout d’une traite (une prise)</b>
              <small>Un seul enregistrement pour la série, ici ou sur un enregistreur : cocher chaque élément lu, puis déclarer la prise</small></button>
            <button type="button" class="rb-tool rb-tool-mot" data-tool="mot"><b>🎙 Élément par élément</b>
              <small>Un fichier par mot ou expression, au micro ici, envoyé aussitôt (rien à découper)</small></button></div>
          <div class="rb-way"><span class="rb-way-lbl">Après une prise en série :</span>
            <button type="button" class="rb-tool rb-tool-declare" data-tool="declare" ${undeclared ? '' : 'disabled'}><b>📋 Déclarer la prise (${undeclared} coché${undeclared > 1 ? 's' : ''})</b>
              <small>Les éléments cochés ✓ forment un enregistrement daté, à découper ensuite dans « 🎧 Prises »</small></button>
            <button type="button" class="rb-tool rb-tool-names" data-tool="names"><b>⤓ Copier les noms de fichiers</b>
              <small>Un nom par ligne affichée, sans .wav, pour nommer les morceaux dans Audacity</small></button></div>`;
    }

    visible() {
        return RecordBoard.filter(this.items, this.f).filter((it) => this.passes(it));
    }

    renderRows() {
        const rows = this.visible();
        this.shown = rows;
        const body = this.$('#rb-rows');
        if (!rows.length) {
            body.innerHTML = `<tr><td colspan="11" class="vt-empty">${this.f.state === 'todo' && !this.f.query && !this.f.theme && !this.f.origin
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
                    (v.mine || this.editor) && typeof SoundTrimmer !== 'undefined' ? `<button type="button" class="rb-x" data-ver-trim="${v.id}" title="Rogner : couper le début et la fin">✂</button>` : ''}${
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
            ? RecordBoard.cutHtml(it, 'rec-furigana', 'span')
            : `<span class="hanzi">${e(it.hanzi)}</span>`;
        const ex = it.example ? `${e(RecordBoard.tones(it.example.target))}<small>${e(it.example.french || '')}</small>` : '<span class="text-gray-400">—</span>';
        const audio = st === 'covered'
            ? `<span class="rb-cov" title="Lu comme ce mot de la plateforme, qui a un audio : repris dans le zip">≈ ${e(it.homophone)}</span>`
            : `<div class="rb-vers">${this.versionsHtml(it)}${typeof WavRecorder !== 'undefined' && WavRecorder.supported()
                ? `<button type="button" class="rb-rec" data-rec-row="${i}" title="Mot à mot : enregistrer ma version au micro">● ${(r?.versions || []).some((v) => v.mine) ? 'Refaire' : 'Enregistrer'}</button>` : ''}</div>
              ${inSession ? `<span class="rb-state">🎧 prise${inSession.status === 'processed' ? ' traitée' : ''}</span>` : r && !r.audio ? '<span class="rb-state">✓ coché, à déclarer</span>' : ''}`;
        const lex = it.origin === 'Lexique';
        return `<tr data-i="${i}" data-id="${e(it.id)}">
            <td class="rec-n">${i + 1}</td>
            <td class="rec-done">${done}</td>
            <td class="rb-hz">${hz}</td>
            <td class="rb-py">${e(RecordBoard.tones(it.pinyin))}</td>
            <td class="vt-french">${e(it.french) || '<i>—</i>'}</td>
            <td class="rec-example rb-opt">${ex}</td>
            <td class="vt-meta rb-opt">${e(it.theme)}</td>
            <td class="rec-file rb-opt">${e(it.filename)}</td>
            <td class="rb-audio">${audio}</td>
            <td class="rb-opt"><span class="rec-origin ${lex ? 'rec-origin-lexique' : 'rec-origin-ajout'}">${lex ? '① ' : '② '}${e(it.origin)}</span></td>
            <td class="rb-edit">${RecordBoard.editHtml(it.addition)}</td>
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

    /** ✂ Rogner une version (SoundTrimmer.js) : son fichier est remplacé ; elle
     *  garde son auteur et, si elle l'était, reste acceptée. */
    trim(id) {
        const it = this.items.find((x) => (x.rec?.versions || []).some((v) => v.id === id));
        if (!it) return;
        const key = `v|${id}`;
        SoundTrimmer.open({
            title: `Rogner ${it.filename}`,
            items: [{ hanzi: it.hanzi, pinyin: RecordBoard.tones(it.pinyin), french: it.french }],
            note: 'Le fichier rogné remplace cette version : ce qui est coupé n’est pas gardé.',
            load: async () => {
                const { urls } = await this.post('/api/a-enregistrer/audio/ecouter', { items: [key] });
                if (!urls[key]) throw new Error('pas d’audio');
                const r = await fetch(urls[key]);
                if (!r.ok) throw new Error(`stockage : ${r.status}`);
                return { buffer: await r.arrayBuffer(), cut: null };
            },
            save: async (_item, samples, rate) => {
                const { upload } = await this.post('/api/a-enregistrer/audio/envoi', { kind: it.kind, filename: it.filename });
                await RecordBoard.put(upload.url, new Blob([WavRecorder.encodeWav([samples], rate)], { type: 'audio/wav' }));
                const { recorded } = await this.post(`/api/a-enregistrer/audio/version/${id}`,
                    { action: 'trim', path: upload.path, seconds: samples.length / rate });
                this.remember(it, recorded);
                this.toast('✂ Version rognée');
            },
        });
    }

    /** « 🎧 Prises » : les éléments enregistrés un par un, à écouter puis accepter
     *  (ou à refaire) avant d'être prêts (Validés, zip). */
    toCheck() {
        // (Deux ajouts homophones partagent un fichier : une ligne.)
        const seen = new Set();
        return this.items.filter((it) => RecordBoard.state(it) === 'tocheck' && !seen.has(it.key) && seen.add(it.key));
    }

    renderCheck() {
        const box = this.$('#rb-check');
        if (!box) return;
        const list = this.toCheck();
        box.hidden = !list.length;
        if (!list.length) { box.innerHTML = ''; return; }
        const e = RecordBoard.escape;
        const editor = this.editor;
        box.innerHTML = `<div class="rb-check-head"><h3>🔊 Enregistrés un par un : à écouter <span class="rb-n">${list.length}</span></h3>
            <p>Chaque audio enregistré seul attend ici qu’un éditeur l’écoute : ✓ Accepter le fait passer « prêt » (Validés, zip) ; ↻ À refaire l’efface et le renvoie dans « À enregistrer ».</p>
            ${editor && list.length > 1 ? `<button type="button" class="rb-check-all" data-check-accept-all>✓ Tout accepter (${list.length})</button>` : ''}</div>
          <table class="rb-check-table no-auto-csv"><tbody>${list.map((it) => {
              const kept = (it.rec.versions || []).find((v) => v.retained) || {};
              const secs = it.rec.seconds ? `${String(Math.round(it.rec.seconds * 10) / 10).replace('.', ',')} s` : '';
              return `<tr data-check-key="${e(it.key)}">
                <td><button type="button" class="vt-audio-play" data-play="${e(it.key)}" aria-label="Écouter ${e(it.filename)}">▶</button></td>
                <td class="rb-check-hz"><span class="hanzi">${e(it.hanzi)}</span> <span class="rb-check-py">${e(RecordBoard.tones(it.pinyin))}</span></td>
                <td>${e(it.french)}</td>
                <td><code>${e(it.filename)}</code> <span class="rb-check-sub">${[secs, kept.by].filter(Boolean).map(e).join(' · ')}</span></td>
                <td class="rb-check-act">${RecordBoard.editHtml(it.addition)}${editor && kept.id && typeof SoundTrimmer !== 'undefined'
                    ? `<button type="button" class="rb-check-redo" data-ver-trim="${kept.id}" title="Couper le début et la fin">✂ Rogner</button>` : ''}${editor ? `<button type="button" class="rb-check-ok" data-check-accept="${e(it.key)}">✓ Accepter</button>
                  <button type="button" class="rb-check-redo" data-check-redo="${kept.id || ''}">↻ À refaire</button>` : '<span class="rb-check-sub">en attente d’un éditeur</span>'}</td></tr>`;
          }).join('')}</tbody></table>`;
    }

    /** ✓ Accepter : la version retenue de chacun (clés « kind|fichier »). */
    async accept(keys) {
        const { recorded } = await this.post('/api/a-enregistrer/audio/accepter', { items: keys });
        recorded.forEach((r) => {
            const it = this.items.find((x) => x.key === `${r.kind}|${r.filename}`);
            if (it) this.remember(it, r);
        });
        this.toast(`✓ ${recorded.length} audio${recorded.length > 1 ? 's' : ''} accepté${recorded.length > 1 ? 's' : ''} : prêt${recorded.length > 1 ? 's' : ''} pour le zip`);
        if (this.view === 'prises') this.renderCheck();
        this.renderCounts();
        this.listeners.forEach((f) => f());
        return recorded;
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
            const ok = ev.target.closest('[data-check-accept]');
            if (ok) { ok.disabled = true; this.accept([ok.dataset.checkAccept]).catch((err) => { ok.disabled = false; this.toast(err.message, true); }); return; }
            const all = ev.target.closest('[data-check-accept-all]');
            if (all) { all.disabled = true; this.accept(this.toCheck().map((it) => it.key)).catch((err) => { all.disabled = false; this.toast(err.message, true); }); return; }
            const redo = ev.target.closest('[data-check-redo]');
            if (redo && redo.dataset.checkRedo) {
                this.version(Number(redo.dataset.checkRedo), 'delete').then(() => { if (this.view === 'prises') this.renderCheck(); this.listeners.forEach((f) => f()); })
                    .catch((err) => this.toast(err.message, true));
                return;
            }
            if (ev.target.closest('[data-hide-approved]')) { RecordBoard.toggleApproved(); return; }
            if (ev.target.closest('[data-facets-reset]')) {
                this.facets = {};
                const t = window.validationTable;
                if (t?.hideApproved) RecordBoard.toggleApproved(); else { this.limit = RecordBoard.PAGE; this.render(); }
                return;
            }
            const tool = ev.target.closest('[data-tool]');
            if (tool) return this.tool(tool.dataset.tool);
            if (ev.target.closest('[data-declare-cancel]')) { this.$('#rb-declare').hidden = true; return; }
            const play = ev.target.closest('[data-play]');
            if (play && (this.root.querySelector('#rb-record').contains(play) || this.root.querySelector('#rb-check')?.contains(play))) {
                this.play(play.dataset.play).catch((err) => this.toast(`Écoute impossible : ${err.message}`, true));
                return;
            }
            const del = ev.target.closest('[data-ver-del]');
            if (del) { this.version(Number(del.dataset.verDel), 'delete').catch((err) => this.toast(err.message, true)); return; }
            const trim = ev.target.closest('[data-ver-trim]');
            if (trim) { this.trim(Number(trim.dataset.verTrim)); return; }
            const keep = ev.target.closest('[data-ver-keep]');
            if (keep) { this.version(Number(keep.dataset.verKeep), 'choose').catch((err) => this.toast(err.message, true)); return; }
            const rec = ev.target.closest('[data-rec-row]');
            if (rec) { this.studioOpen(Number(rec.dataset.recRow), 'mot'); return; }
            if (ev.target.closest('input, button, a, select, .rec-done')) return;
            const tr = ev.target.closest('#rb-rows tr[data-i]');
            if (tr) this.studioOpen(Number(tr.dataset.i));
        });
        this.root.addEventListener('change', async (ev) => {
            const sel = ev.target.closest('select[data-f]');
            if (sel) { this.f[sel.dataset.f] = sel.value; this.limit = RecordBoard.PAGE; this.render(); return; }
            const facet = ev.target.closest('select[data-facet]');
            if (facet) { this.facets[facet.dataset.facet] = facet.value; this.limit = RecordBoard.PAGE; this.render(); return; }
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
        if (name === 'serie' || name === 'mot') return this.studioOpen(0, name);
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
    //
    // Deux façons d'enregistrer, choisies en entrant (et affichées en haut) :
    //  🎧 SÉRIE — une seule prise pour toute la liste : on lit chaque élément puis
    //     « ✓ Lu → suivant » (il est coché, dans l'ordre de lecture) ; à la fin,
    //     « Terminer la prise » la déclare (date, nom). L'audio : enregistré ici,
    //     au micro, et envoyé avec la prise (+ étiquettes pour Audacity) ; ou sur
    //     un enregistreur à part, à joindre plus tard dans « 🎧 Prises ».
    //  🎙 MOT À MOT — un fichier par élément : ● Enregistrer / ■ Arrêter, réécouter,
    //     « ✓ Garder → suivant » ; chaque fichier part tout de suite (ma version).

    static MODES = {
        serie: { icon: '🎧', name: 'Une prise pour la série', short: 'Prise en série' },
        mot: { icon: '🎙', name: 'Mot à mot', short: 'Mot à mot' },
    };

    /** Les étiquettes Audacity (début, fin, nom) d'une prise en série, d'après
     *  les instants où chaque élément a été marqué « lu » : [{name, t}]. */
    static labels(marks) {
        let start = 0;
        return marks.map((m) => {
            const line = `${start.toFixed(3)}\t${m.t.toFixed(3)}\t${m.name.replace(/\.wav$/i, '')}`;
            start = m.t;
            return line;
        }).join('\r\n') + (marks.length ? '\r\n' : '');
    }

    static clock(sec) {
        const s = Math.floor(sec);
        return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }

    studioInit() {
        const dialog = document.getElementById('rec-show');
        if (!dialog) return;
        const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
            set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } } };
        this.studio = { dialog, card: document.getElementById('rec-show-card'), micBox: document.getElementById('rec-mic'),
            list: [], pos: 0, lockedUntil: 0, store, mode: null };
        this.mic = { rec: null, devices: [], deviceId: store.get('rec-mic-device') || '',
            phase: 'idle', clip: null, t0: 0, timer: null, error: '', sends: new Map() };
        this.serie = null;
        this.setTheme(store.get('rec-show-theme') || 'dark');
        const s = this.studio;
        s.micBox.addEventListener('click', (ev) => this.panelClick(ev));
        s.micBox.addEventListener('submit', (ev) => { ev.preventDefault(); this.serieDeclare(ev.target).catch((err) => this.toast(err.message, true)); });
        s.micBox.addEventListener('change', (ev) => {
            if (!ev.target.matches('[data-mic-device]')) return;
            this.mic.deviceId = ev.target.value;
            store.set('rec-mic-device', this.mic.deviceId);
            this.micOpen();
        });
        s.card.addEventListener('click', (ev) => {
            const play = ev.target.closest('[data-play]');
            if (play) { this.play(play.dataset.play).catch((err) => this.toast(err.message, true)); return; }
            const pick = ev.target.closest('[data-mode]');
            if (pick) this.studioMode(pick.dataset.mode, pick.dataset.where || '');
        });
        dialog.addEventListener('cancel', (ev) => { if (!this.studioCanLeave()) ev.preventDefault(); });
        dialog.addEventListener('close', () => { this.micClose(); this.serie = null; this.render(); this.changed(); });
        dialog.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-show]');
            if (!b || b.disabled) return;
            const what = b.dataset.show;
            if (what === 'close') { if (this.studioCanLeave()) dialog.close(); return; }
            if (what === 'mode') { if (this.studioCanLeave()) { this.micClose(); this.serie = null; s.mode = null; this.studioRender(); } return; }
            if (what === 'theme') { this.setTheme(dialog.dataset.theme === 'light' ? 'dark' : 'light'); return; }
            if (what === 'done') { this.serieRead(); return; }
            if (ev.detail <= 1) this.studioMove(Number(what));   // detail 2+ : le même double clic
        });
        document.addEventListener('hide-approved-change', () => { this.limit = RecordBoard.PAGE; if (this.items) this.render(); });
        document.addEventListener('keydown', (ev) => {
            if (!dialog.open || ev.repeat || !s.mode) return;
            if (ev.target.closest('select, audio, input, textarea')) return;
            if (s.mode === 'mot') {
                if (ev.key === ' ') { ev.preventDefault(); if (this.mic.phase === 'review') this.micDiscard(); this.micToggle(); return; }
                if (ev.key === 'Enter' && this.mic.phase === 'review') { ev.preventDefault(); this.micKeep(); return; }
            } else if (ev.key === 'Enter' || ev.key === ' ') {
                if (ev.target.closest('button') && ev.key === 'Enter') return;
                ev.preventDefault();
                this.serieRead();
                return;
            }
            if (ev.key === 'ArrowRight') { ev.preventDefault(); this.studioMove(1); }
            if (ev.key === 'ArrowLeft') { ev.preventDefault(); this.studioMove(-1); }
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

    /** Quitter le studio ou changer de mode : une prise en série en cours (ou
     *  enregistrée, pas encore déclarée) serait perdue. */
    studioCanLeave() {
        const sr = this.serie;
        if (sr && (sr.recording || sr.clip || sr.keys.length) && !sr.declared) {
            return confirm(sr.recording || sr.clip
                ? 'La prise en cours n’est pas déclarée : son enregistrement sera perdu. Quitter quand même ?'
                : `${sr.keys.length} élément(s) marqué(s) lu(s) restent cochés, à déclarer plus tard (bouton « Déclarer la prise »). Quitter ?`);
        }
        if (this.mic.phase === 'recording') return confirm('Un enregistrement est en cours : il sera perdu. Quitter ?');
        return true;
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

    /** Le studio sur les lignes affichées (sauf les homophones), à partir de la
     *  ligne i ; mode : 'serie', 'mot', ou null (on le choisit en entrant). */
    studioOpen(i = 0, mode = null) {
        const s = this.studio;
        if (!s) return;
        const rows = (this.shown || []).filter((it) => RecordBoard.state(it) !== 'covered');
        if (!rows.length) { this.toast('Aucune ligne à enregistrer avec ces filtres.', true); return; }
        s.list = rows;
        s.pos = Math.max(0, rows.indexOf(this.shown[i]));
        s.mode = null;
        this.serie = null;
        if (!s.dialog.open) s.dialog.showModal();
        if (mode) this.studioMode(mode); else this.studioRender();
    }

    studioMode(mode, where = '') {
        const s = this.studio;
        if (mode === 'serie' && !where) {
            // Une prise en série : au micro ici, ou sur un enregistreur à part.
            s.mode = 'serie-where';
            return this.studioRender();
        }
        s.mode = mode;
        s.store.set('rec-mode', mode);
        if (mode === 'serie') {
            this.serie = { where, keys: [], marks: [], recording: false, clip: null, declared: false, sending: '' };
            // On démarre sur le premier élément qui n'est pas déjà dans une prise.
            const free = this.serieFree(s.pos);
            s.pos = free >= 0 ? free : Math.max(0, this.serieFree(0));
        }
        if (mode === 'mot' || where === 'ici') this.micOpen();
        return this.studioRender();
    }

    studioMove(step) {
        const s = this.studio;
        const now = Date.now();
        if (now < s.lockedUntil || !s.mode || s.mode === 'serie-where') return;
        const next = Math.min(s.list.length - 1, Math.max(0, s.pos + step));
        if (next === s.pos || this.mic.phase === 'recording') return;
        if (this.mic.phase === 'review') this.micDiscard();
        s.lockedUntil = now + 350;
        s.pos = next;
        s.card.classList.add('is-changing');
        setTimeout(() => { this.studioRender(); s.card.classList.remove('is-changing'); }, 120);
    }

    /** L'écran d'entrée : les deux façons d'enregistrer. */
    chooserHtml() {
        const n = this.studio.list.length;
        const mic = typeof WavRecorder !== 'undefined' && WavRecorder.supported();
        if (this.studio.mode === 'serie-where') {
            return `<div class="rec-modes"><h3 class="rec-modes-title">🎧 Une prise pour la série — où enregistrez-vous ?</h3>
              <button type="button" class="rec-mode" data-mode="serie" data-where="ici" ${mic ? '' : 'disabled'}>
                <b>🔴 Ici, au micro de cet appareil</b>
                <span>Un seul enregistrement pour toute la série, en ligne. Lisez chaque élément puis « ✓ Lu → suivant ».
                  À la fin, « Terminer la prise » : elle est déclarée et son audio envoyé, avec les étiquettes pour Audacity.</span>
                ${mic ? '' : '<span class="rec-mic-err">Ce navigateur ne sait pas enregistrer le micro.</span>'}</button>
              <button type="button" class="rec-mode" data-mode="serie" data-where="apart">
                <b>📼 Sur un enregistreur à part</b>
                <span>L'enregistreur tourne pendant que vous lisez ; ici, « ✓ Lu → suivant » coche chaque élément dans l'ordre.
                  À la fin, « Terminer la prise » la déclare ; le fichier se joint plus tard dans « 🎧 Prises ».</span></button>
              <button type="button" class="rec-mode-back" data-mode="">← Retour</button></div>`;
        }
        return `<div class="rec-modes"><h3 class="rec-modes-title">Comment enregistrer ces ${n} élément${n > 1 ? 's' : ''} ?</h3>
          <button type="button" class="rec-mode" data-mode="serie">
            <b>🎧 1. Une prise pour toute la série</b>
            <span>Un seul fichier audio pour la liste. On lit les éléments à la suite et on marque chacun « lu » ;
              à la fin on déclare la prise (date, nom) : elle se découpe ensuite dans Audacity, avec les noms dans l'ordre.
              Au micro ici, ou sur un enregistreur (fichier importé plus tard).</span></button>
          <button type="button" class="rec-mode" data-mode="mot" ${mic ? '' : 'disabled'}>
            <b>🎙 2. Mot à mot</b>
            <span>Un fichier par élément, enregistré ici au micro : ● Enregistrer, ■ Arrêter, réécouter, « ✓ Garder → suivant ».
              Chaque fichier est envoyé tout de suite (votre version ; chacun peut déposer la sienne). Rien à découper.</span>
            ${mic ? '' : '<span class="rec-mic-err">Ce navigateur ne sait pas enregistrer le micro.</span>'}</button></div>`;
    }

    studioRender() {
        const s = this.studio;
        const e = RecordBoard.escape;
        const mode = s.mode;
        const choosing = !mode || mode === 'serie-where';
        const sr = this.serie;
        s.dialog.dataset.mode = choosing ? 'choose' : mode;
        const m = RecordBoard.MODES[mode];
        const modeBtn = s.dialog.querySelector('[data-show="mode"]');
        modeBtn.hidden = choosing;
        modeBtn.disabled = !!(sr?.recording || this.mic.phase === 'recording');
        s.dialog.querySelector('.rec-show-nav').hidden = choosing;
        s.micBox.hidden = choosing;
        if (choosing) {
            document.getElementById('rec-show-count').innerHTML = '<span class="rec-hide-sm">Enregistrer · </span><b>choisir le mode</b>';
            s.card.innerHTML = this.chooserHtml();
            return;
        }
        const live = mode === 'mot' ? this.mic.phase === 'recording' : sr?.recording;
        const where = mode === 'serie' ? (sr.where === 'ici' ? ' · 🔴 micro ici' : ' · 📼 enregistreur') : '';
        document.getElementById('rec-show-count').innerHTML = `<span class="rec-modebadge rec-modebadge-${mode}">${m.icon} ${m.short}${where}</span>
            ${live ? '<span class="rec-live">REC</span>' : ''}<b>${s.pos + 1} / ${s.list.length}</b>`;
        const it = this.studioItem();
        const main = it.kind === 'word'
            ? `<div class="hanzi rec-show-hanzi">${e(it.hanzi)}</div><div class="rec-show-pinyin">${e(RecordBoard.tones(it.pinyin))}</div>`
            : RecordBoard.cutHtml(it);
        const example = it.kind === 'word' && it.example
            ? `<div class="rec-show-example">${e(RecordBoard.tones(it.example.target))}<small>${e(it.example.french || '')}</small></div>` : '';
        const others = (it.rec?.versions || []).filter((v) => !v.mine);
        s.card.innerHTML = `${main}<div class="rec-show-french">${e(it.french)}</div>${example}
            <div class="rec-show-meta">${it.theme ? `${e(it.theme)} · ` : ''}<span class="rec-file">${e(it.filename)}</span> · ${e(it.origin)}</div>
            ${others.length ? `<div class="rec-show-vers">Déjà enregistré par : ${this.versionsHtml({ rec: { versions: others } }, true)}</div>` : ''}`;
        // Série : « ✓ Lu → suivant » ; mot à mot : le panneau du micro (le bouton est caché).
        const done = s.dialog.querySelector('[data-show="done"]');
        const read = mode === 'serie' && sr.keys.includes(it.key);
        const elsewhere = it.rec?.session && !read;
        done.setAttribute('aria-pressed', String(read));
        done.disabled = mode !== 'serie' || !!elsewhere || sr.declared || !!sr.clip || (sr.where === 'ici' && !sr.recording);
        done.innerHTML = sr?.declared ? '✓ Prise déclarée <small>· « ⇄ Changer de mode » pour une nouvelle</small>'
            : elsewhere ? '🎧 Déjà dans une prise déclarée'
            : read ? `✓ Lu <small>· n° ${sr.keys.indexOf(it.key) + 1} de la prise</small>`
                : sr && sr.where === 'ici' && !sr.recording && !sr.clip ? '● Démarrez d’abord la prise (en bas)'
                    : `✓ Lu${s.pos < s.list.length - 1 ? ' → suivant' : ''} <small>(Entrée)</small>`;
        const next = s.dialog.querySelector('[data-show="1"]');
        next.textContent = 'Passer →';
        next.classList.remove('is-next');
        s.dialog.querySelector('[data-show="-1"]').disabled = s.pos === 0 || this.mic.phase === 'recording';
        next.disabled = s.pos === s.list.length - 1 || this.mic.phase === 'recording';
        this.panelRender();
    }

    panelRender() {
        if (this.studio.mode === 'mot') return this.micRender();
        if (this.studio.mode === 'serie') return this.serieRender();
        return null;
    }

    panelClick(ev) {
        const play = ev.target.closest('[data-play]');
        if (play) { this.play(play.dataset.play).catch((err) => this.toast(err.message, true)); return; }
        const b = ev.target.closest('[data-mic], [data-serie]');
        if (!b) return;
        if (b.dataset.serie) return this.serieAction(b.dataset.serie);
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
        return null;
    }

    // ---- 🎧 Série : une prise pour toute la liste ----

    /** « ✓ Lu → suivant » : l'élément est coché (dans l'ordre de lecture), son
     *  instant noté (étiquettes Audacity), puis le suivant. */
    /** Série : l'indice du prochain élément (à partir de i) qui n'est ni dans
     *  une autre prise déclarée, ni déjà lu (deux ajouts du même fichier) ; -1
     *  s'il n'y en a plus. */
    serieFree(i) {
        const list = this.studio.list;
        const read = this.serie?.keys || [];
        for (let k = i; k < list.length; k++) if (!list[k].rec?.session && !read.includes(list[k].key)) return k;
        return -1;
    }

    async serieRead() {
        const s = this.studio;
        const sr = this.serie;
        const it = this.studioItem();
        const done = s.dialog.querySelector('[data-show="done"]');
        if (s.mode !== 'serie' || done.disabled || !it) return;
        if (!sr.keys.includes(it.key)) {
            sr.keys.push(it.key);
            sr.marks.push({ name: it.filename, t: sr.recording ? this.mic.rec.elapsed : 0 });
            if (!it.rec) {
                this.toggleDone(it, true).catch((err) => {
                    sr.keys = sr.keys.filter((k) => k !== it.key);
                    sr.marks = sr.marks.filter((m) => m.name !== it.filename);
                    this.toast(err.message, true);
                    this.studioRender();
                });
            }
        }
        const next = this.serieFree(s.pos + 1);
        if (next >= 0) { s.lockedUntil = 0; this.studioMove(next - s.pos); } else this.studioRender();
    }

    serieAction(what) {
        const sr = this.serie;
        if (what === 'start') {
            if (!this.mic.rec?.stream) return;
            this.player.pause();
            this.mic.rec.start();
            sr.recording = true;
            sr.started = Date.now();
            clearInterval(this.mic.timer);
            this.mic.timer = setInterval(() => {
                const t = this.studio.micBox.querySelector('[data-serie-time]');
                if (t && this.mic.rec) t.textContent = RecordBoard.clock(this.mic.rec.elapsed);
            }, 250);
            this.studioRender();
        } else if (what === 'finish') {
            if (sr.recording) {
                clearInterval(this.mic.timer);
                const clip = this.mic.rec.stop();
                sr.recording = false;
                sr.clip = { ...clip, url: URL.createObjectURL(clip.blob) };
            }
            sr.finishing = true;
            this.studioRender();
        } else if (what === 'continue') {
            sr.finishing = false;
            this.studioRender();
        } else if (what === 'wav' && sr.clip) {
            this.downloadBlob(sr.clip.blob, `prise-${new Date().toISOString().slice(0, 10)}.wav`);
        } else if (what === 'labels') {
            RecordingSessions.download(RecordBoard.labels(sr.marks), `etiquettes-${new Date().toISOString().slice(0, 10)}.txt`);
        } else if (what === 'names') {
            RecordingSessions.download(RecordingSessions.names(sr.marks.map((m) => m.name)), `noms-prise-${new Date().toISOString().slice(0, 10)}.txt`);
        } else if (what === 'prises') {
            this.studio.dialog.close();
            if (this.embedded) this.onView?.('prises', true); else this.show('prises');
        }
        return null;
    }

    downloadBlob(blob, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }

    /** La prise déclarée avec les éléments lus, dans l'ordre ; enregistrée ici :
     *  son audio est envoyé et joint à la prise. */
    async serieDeclare(form) {
        const sr = this.serie;
        if (!sr.keys.length) throw new Error('Aucun élément marqué « lu ».');
        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        try {
            // Les instants des « ✓ Lu » (enregistrée ici) guident la découpe en ligne.
            const marks = {};
            if (sr.clip) sr.keys.forEach((k, n) => { if (sr.marks[n]?.t) marks[k] = sr.marks[n].t; });
            const { session } = await this.post('/api/a-enregistrer/prises', { recorded_on: form.elements.recorded_on.value,
                label: form.elements.label.value, notes: form.elements.notes.value, items: sr.keys, marks });
            sr.declared = session;
            this.sessions = [session, ...this.sessions];
            if (sr.clip) {
                sr.sending = 'envoi';
                this.serieRender();
                try {
                    const { upload } = await this.post(`/api/a-enregistrer/prises/${session.id}/envoi`, {});
                    await RecordBoard.put(upload.url, sr.clip.blob, (p) => {
                        const el = this.studio.micBox.querySelector('[data-serie-progress]');
                        if (el) el.textContent = `${Math.round(p * 100)} %`;
                    });
                    const name = `prise-${session.recorded_on}${session.label ? `-${session.label}` : ''}.wav`;
                    const done = await this.post(`/api/a-enregistrer/prises/${session.id}`,
                        { audio: { path: upload.path, name, size: sr.clip.blob.size, seconds: sr.clip.seconds } });
                    if (done.session) this.sessions = this.sessions.map((x) => (x.id === session.id ? done.session : x));
                    sr.sending = 'ok';
                } catch (err) {
                    sr.sending = `raté : ${err.message}`;
                }
            }
            this.toast(`Prise du ${new Date(`${session.recorded_on}T12:00:00`).toLocaleDateString('fr-FR')} déclarée : ${session.items.length} élément(s)`);
            this.changed();
        } finally {
            button.disabled = false;
            this.studioRender();
        }
    }

    serieRender() {
        const box = this.studio.micBox;
        const sr = this.serie;
        const e = RecordBoard.escape;
        const n = sr.keys.length;
        const read = `<span>${n} élément${n > 1 ? 's' : ''} lu${n > 1 ? 's' : ''}</span>`;
        if (sr.declared) {
            const x = sr.declared;
            const sent = !sr.clip ? '📼 Joignez le fichier de l’enregistreur dans « 🎧 Prises » (📎 Joindre des .wav), quand vous l’aurez.'
                : sr.sending === 'ok' ? '<span class="rec-mic-ok">✓ Audio de la prise envoyé.</span>'
                    : sr.sending === 'envoi' ? '⤒ Envoi de l’audio… <span data-serie-progress></span>'
                        : `<span class="rec-mic-err">✕ Envoi ${e(sr.sending)}</span> — téléchargez le .wav et joignez-le dans « 🎧 Prises ».`;
            box.innerHTML = `<div class="rec-mic-line"><span class="rec-mic-ok">✓ Prise déclarée : ${e(x.label || 'sans nom')} (${x.items.length} élément${x.items.length > 1 ? 's' : ''})</span></div>
              <div class="rec-mic-line">${sent}</div>
              <div class="rec-mic-line">${sr.clip ? '<button type="button" class="rec-mic-redo" data-serie="wav">⤓ .wav</button>' : ''}
                ${sr.marks.some((m) => m.t) ? '<button type="button" class="rec-mic-redo" data-serie="labels" title="Étiquettes pour Audacity (Fichier › Importer › Étiquettes) : chaque élément à son instant">⤓ Étiquettes Audacity</button>' : ''}
                <button type="button" class="rec-mic-redo" data-serie="names">⤓ Noms</button>
                <button type="button" class="rec-mic-keep" data-serie="prises">Voir dans 🎧 Prises</button></div>`;
            return;
        }
        if (sr.finishing) {
            const d = new Date();
            const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            box.innerHTML = `${sr.clip ? `<audio controls src="${sr.clip.url}"></audio>
                <div class="rec-mic-line"><span>${RecordBoard.clock(sr.clip.seconds)}</span>${sr.clip.peak > 0.98 ? '<span class="rec-mic-warn">⚠ Saturé par endroits.</span>' : ''}
                  <button type="button" class="rec-mic-redo" data-serie="wav" title="Une copie sur cet appareil, par sécurité">⤓ .wav</button></div>` : ''}
              <form class="rec-serie-form">
                <p class="rec-mic-line">🎧 Déclarer la prise : ${n} élément${n > 1 ? 's' : ''} dans l'ordre de lecture${sr.clip ? ', avec son audio' : ''}.</p>
                <label>Date <input type="date" name="recorded_on" required value="${today}"></label>
                <label>Nom <input name="label" maxlength="200" placeholder="ex. Prise 1, ou le nom du fichier de l’enregistreur"></label>
                <label>Remarque <input name="notes" maxlength="2000" placeholder="facultatif : micro, lieu, qui parle…"></label>
                <div class="rec-mic-line"><button type="submit" class="rec-mic-keep" ${n ? '' : 'disabled'}>🎧 Déclarer la prise</button>
                  ${sr.clip ? '' : '<button type="button" class="rec-mic-redo" data-serie="continue">← Continuer à lire</button>'}</div>
              </form>`;
            return;
        }
        if (sr.where === 'apart') {
            box.innerHTML = `<div class="rec-mic-line">📼 L'enregistreur tourne : lisez, puis « ✓ Lu → suivant ». ${read}</div>
              <div class="rec-mic-line"><button type="button" class="rec-mic-go is-serie" data-serie="finish" ${n ? '' : 'disabled'}>■ Terminer la prise</button></div>`;
            return;
        }
        const mic = this.mic;
        const devices = mic.devices.length > 1 && !sr.recording ? `<select data-mic-device aria-label="Micro">${mic.devices.map((d, i) =>
            `<option value="${e(d.deviceId)}"${d.deviceId === mic.deviceId || (!mic.deviceId && i === 0) ? ' selected' : ''}>${e(d.label || `Micro ${i + 1}`)}</option>`).join('')}</select>`
            : `<span>🎙 ${e(mic.rec?.label || 'micro')}</span>`;
        if (mic.error) {
            box.innerHTML = `<div class="rec-mic-line rec-mic-err">${e(mic.error)} <button type="button" class="rec-mic-redo" data-mic="open">Réessayer</button></div>`;
            return;
        }
        box.innerHTML = `<div class="rec-mic-line">${devices}<span class="rec-meter"><i></i></span>${read}</div>
          <div class="rec-mic-line">${sr.recording
            ? `<span class="rec-serie-time">● <span data-serie-time>${RecordBoard.clock(mic.rec?.elapsed || 0)}</span></span>
               <button type="button" class="rec-mic-go is-on" data-serie="finish">■ Terminer la prise</button>`
            : `<button type="button" class="rec-mic-go" data-serie="start" ${mic.rec?.stream ? '' : 'disabled'}>● Démarrer la prise</button>`}</div>`;
    }

    // ---- 🎙 Mot à mot : ● Enregistrer / ■ Arrêter (Espace), réécouter, puis
    // « ✓ Garder → suivant » (Entrée) ou « ↺ Refaire ». Le .wav part en
    // arrière-plan pendant qu'on enregistre le suivant ; un envoi raté se réessaie.

    async micOpen() {
        const mic = this.mic;
        if (typeof WavRecorder === 'undefined' || !WavRecorder.supported()) { mic.error = 'Ce navigateur ne sait pas enregistrer le micro.'; return this.panelRender(); }
        try {
            mic.error = '';
            mic.rec = mic.rec || new WavRecorder({ onLevel: (p) => this.micLevel(p) });
            await mic.rec.open(mic.deviceId);
            mic.devices = await WavRecorder.devices();
        } catch (err) {
            if (mic.deviceId) { mic.deviceId = ''; this.studio.store.set('rec-mic-device', ''); return this.micOpen(); }   // micro débranché
            mic.error = err.name === 'NotAllowedError' ? 'Micro refusé : autorisez-le pour ce site (icône à gauche de l’adresse).' : `Micro indisponible : ${err.message}`;
        }
        return this.panelRender();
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
            this.studioRender();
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
        this.studioRender();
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
        if (s.mode !== 'mot' || !s.list.length) return;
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
