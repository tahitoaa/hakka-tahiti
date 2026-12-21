/* VariantPanel.js — variantes / équivalents (variants.py).

   Des entrées (mots et expressions du lexique, ajouts) déclarées variantes
   l'une de l'autre : autre prononciation, autres caractères. Repérées par
   leur identifiant plateforme. Deux variantes ne sont plus signalées comme
   doublons (Suivi, diaporama, zip pour e-reo).

   - VariantPanel.mount(el, platformId) : la liste des variantes de l'entrée
     (✕ pour en retirer une), une recherche dans le lexique et les ajouts, et
     « ⇄ Lier » sur chaque résultat ;
   - un bouton [data-variant-link="<id a>"][data-variant-with="<id b>"] lie
     deux entrées (depuis une liste de doublons) ;
   - un bouton [data-variant-toggle="<id>"] ouvre / ferme le panneau
     [data-variant-panel="<id>"] (fiches du lexique) ;
   - après chaque changement : l'évènement « variants-change » sur document. */
const VariantPanel = (() => {
    'use strict';
    const API = '/api/variantes';
    const KIND = { word: 'mot', expression: 'expression' };
    const STATUS = { draft: 'brouillon', review: 'à valider', validated: 'validé', rejected: 'rejeté' };
    const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const csrf = () => decodeURIComponent((document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '');
    const hanzi = (t) => String(t || '').replace(/:[^\s«»]*/g, '');

    async function request(url, body) {
        const res = await fetch(url, body === undefined
            ? { headers: { Accept: 'application/json' } }
            : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }

    const changed = (ids) => document.dispatchEvent(new CustomEvent('variants-change', { detail: { ids } }));

    async function link(a, b) {
        const data = await request(`${API}/lier`, { a, b });
        changed([a, b]);
        return data;
    }

    async function unlink(platformId) {
        await request(`${API}/delier`, { platform_id: platformId });
        changed([platformId]);
    }

    async function of(ids) {
        const list = [...new Set(ids.filter(Boolean))];
        if (!list.length) return {};
        return (await request(`${API}?ids=${encodeURIComponent(list.join(','))}`)).variants || {};
    }

    /** « 屋家 wuk⁵ka¹ — maison · mot du lexique » */
    function label(it) {
        const where = it.type === 'addition' ? `ajout ${KIND[it.kind] || ''} (${STATUS[it.status] || it.status})` : `${KIND[it.type] || it.type} du lexique`;
        return `<span class="hanzi">${esc(hanzi(it.hanzi)) || '—'}</span> ${esc(it.pinyin)} — ${esc(it.french) || '…'} <small class="vp-where">${esc(where)}</small>`;
    }

    function style() {
        if (document.getElementById('vp-style')) return;
        const s = document.createElement('style');
        s.id = 'vp-style';
        s.textContent = `
            .vp { border: 1px solid #ddd6fe; background: #faf5ff; border-radius: .6rem; padding: .5rem .7rem; margin: .4rem 0; font-size: .85rem; }
            .vp-head { font-weight: 700; color: #5b21b6; margin-bottom: .25rem; }
            .vp ul { list-style: none; padding: 0; margin: .2rem 0; }
            .vp li { display: flex; gap: .4rem; align-items: baseline; flex-wrap: wrap; padding: .15rem 0; }
            .vp-kind { font-size: .7rem; font-weight: 700; padding: 0 .4rem; border-radius: 9999px; background: #ede9fe; color: #5b21b6; white-space: nowrap; }
            .vp-where { color: #8C8478; }
            .vp-search { width: 100%; max-width: 24rem; padding: .3rem .5rem; border: 1px solid #c4b5fd; border-radius: .4rem; background: #fff; }
            .vp-btn { border: 1px solid #c4b5fd; background: #fff; color: #5b21b6; border-radius: .4rem; padding: 0 .45rem; font-size: .75rem; cursor: pointer; }
            .vp-btn:hover { background: #ede9fe; }
            .vp-msg { color: #8C8478; font-size: .75rem; }
            .vp-msg.is-error { color: #991b1b; }`;
        document.head.appendChild(s);
    }

    /** Le panneau des variantes de `platformId` dans `el`. */
    async function mount(el, platformId) {
        style();
        if (!platformId) { el.innerHTML = '<div class="vp"><p class="vp-msg">Enregistrez d’abord l’ajout pour lui lier des variantes.</p></div>'; return; }
        el.dataset.vpMounted = platformId;
        el.innerHTML = '<div class="vp"><p class="vp-msg">Variantes : chargement…</p></div>';
        let members = [];
        try { members = (await of([platformId]))[platformId] || []; } catch (err) {
            el.innerHTML = `<div class="vp"><p class="vp-msg is-error">Variantes : ${esc(err.message)}</p></div>`;
            return;
        }
        const q = el.querySelector('.vp-search')?.value || '';
        el.innerHTML = `<div class="vp">
            <div class="vp-head">⇄ Variantes / équivalents${members.length ? ` (${members.length})` : ''}</div>
            ${members.length ? `<ul>${members.map((m) => `<li><span class="vp-kind">${esc(m.variant_label)}</span> ${label(m)}
                <button type="button" class="vp-btn" data-vp-unlink="${esc(m.platform_id)}" title="Ne plus la compter comme variante">✕</button></li>`).join('')}</ul>`
                : '<p class="vp-msg">Aucune variante déclarée.</p>'}
            <input type="search" class="vp-search" placeholder="Lier une variante : 屋家, vuk ka, maison…" aria-label="Chercher une variante" value="${esc(q)}">
            <ul class="vp-results"></ul>
            <p class="vp-msg" role="status"></p></div>`;
        const input = el.querySelector('.vp-search');
        const results = el.querySelector('.vp-results');
        const msg = el.querySelector('.vp-msg[role=status]');
        const known = new Set([platformId, ...members.map((m) => m.platform_id)]);
        let timer = null, seq = 0;
        const find = async () => {
            const text = input.value.trim();
            const mine = ++seq;
            if (!text) { results.innerHTML = ''; return; }
            try {
                const items = (await request(`${API}/recherche?q=${encodeURIComponent(text)}`)).items || [];
                if (mine !== seq) return;
                const rows = items.filter((it) => !known.has(it.platform_id));
                results.innerHTML = rows.length ? rows.map((it) => `<li><button type="button" class="vp-btn" data-vp-link="${esc(it.platform_id)}">⇄ Lier</button> ${label(it)}</li>`).join('')
                    : '<li class="vp-msg">Aucune entrée trouvée.</li>';
            } catch (err) { results.innerHTML = `<li class="vp-msg is-error">${esc(err.message)}</li>`; }
        };
        input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(find, 300); });
        if (q) find();
        el.onclick = async (e) => {
            const add = e.target.closest('[data-vp-link]');
            const drop = e.target.closest('[data-vp-unlink]');
            if (!add && !drop) return;
            e.stopPropagation();
            try {
                if (add) { add.disabled = true; await link(platformId, add.dataset.vpLink); input.value = ''; }
                else if (confirm('Ne plus compter cette entrée comme variante ?')) await unlink(drop.dataset.vpUnlink);
                else return;
                mount(el, platformId);
            } catch (err) { msg.textContent = `Échec : ${err.message}`; msg.classList.add('is-error'); }
        };
    }

    // ≈ « C'est une variante » depuis une liste de doublons ; ⇄ sur une fiche du lexique.
    document.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-variant-link]');
        if (b) {
            e.preventDefault();
            e.stopPropagation();
            if (!confirm(`Déclarer ces deux entrées variantes l’une de l’autre ?\n\n${b.dataset.variantLabel || ''}\n\nElles ne seront plus signalées comme doublons.`)) return;
            b.disabled = true;
            try { await link(b.dataset.variantLink, b.dataset.variantWith); } catch (err) { alert(`Échec : ${err.message}`); b.disabled = false; }
            return;
        }
        const t = e.target.closest('[data-variant-toggle]');
        if (t) {
            const pid = t.dataset.variantToggle;
            const panel = document.querySelector(`[data-variant-panel="${CSS.escape(pid)}"]`);
            if (!panel) return;
            panel.hidden = !panel.hidden;
            const row = panel.closest('.lx-panel-row');
            if (row && !panel.hidden) row.hidden = false;
            if (!panel.hidden && panel.dataset.vpMounted !== pid) mount(panel, pid);
        }
    });

    /** Le bouton ≈ d'une liste de doublons (`a`, `b` : identifiants plateforme). */
    function button(a, b, text = '') {
        if (!a || !b) return '';
        return `<button type="button" class="saisie-btn saisie-btn-neutral dup-open" data-variant-link="${esc(a)}" data-variant-with="${esc(b)}"
            data-variant-label="${esc(text)}" title="C’est une variante (autre prononciation, autres caractères) : plus un doublon">≈ Variante</button>`;
    }

    return { mount, link, unlink, of, button };
})();
