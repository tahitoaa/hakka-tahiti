/* variant_mention.js — les variantes d'un ajout, visibles partout, et la
   mention « Variantes : … » à porter dans ses observations (proposée, jamais
   écrite sans accord).

   Les variantes sont une relation d'équivalence (variants.py : un groupe =
   des entrées toutes variantes l'une de l'autre). Chaque ajout du groupe
   reçoit donc la même information : la liste des AUTRES membres. Quand le
   groupe change (≈ Variante, ⇄ Lier, ✕), la mention proposée suit : à
   ajouter, à mettre à jour, ou à retirer quand l'ajout n'a plus de variante.

   - VariantMention.load(additions) : lit les groupes (VariantPanel.of) ;
   - VariantMention.members(a) : les autres membres décrits (avec leur sorte) ;
   - VariantMention.proposal(a) : { action: 'add'|'update'|'remove', line, next }
     ou null (déjà à jour, ou écartée) ;
   - VariantMention.details(a) : l'encart des diapos (liste + proposition) ;
   - VariantMention.badge(a) : la pastille de la table ;
   - boutons [data-variant-mention="apply|dismiss"][data-id] (gérés par la page). */
const VariantMention = (() => {
    'use strict';
    const PREFIX = 'Variantes :';
    const LINE_RE = /^[ \t]*Variantes\s*:.*$/m;
    const STORE = 'variant-mention-dismissed';
    let map = {};
    let ready = false;
    let find = () => null;      // platform_id -> l'ajout chargé dans la page (setFinder)

    const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const hz = (t) => (typeof AdditionList !== 'undefined' ? AdditionList.platformHanzi(t) : String(t || '').replace(/:[^\s«»]*/g, ''));
    const py = (t) => (typeof AdditionList !== 'undefined' ? AdditionList.platformPinyin(t) : String(t || ''));

    async function load(additions) {
        if (typeof VariantPanel === 'undefined') return;
        const ids = [...new Set((additions || []).map((a) => a.platform_id).filter(Boolean))];
        const next = {};
        for (let i = 0; i < ids.length; i += 400) Object.assign(next, await VariantPanel.of(ids.slice(i, i + 400)));
        map = next;
        ready = true;
    }

    function setFinder(fn) { find = fn; }

    /** L'ajout et les autres ajouts du groupe dont la mention est à poser :
     *  la relation vaut pour tout le groupe, la mention aussi. */
    function targets(a) {
        const out = proposal(a, true) ? [a] : [];
        for (const m of members(a)) {
            if (m.type !== 'addition') continue;
            const other = find(m.platform_id);
            if (other && other.id !== a.id && proposal(other)) out.push(other);
        }
        return out;
    }

    function members(a) {
        return (a && map[a.platform_id]) || [];
    }

    /** « Variantes : 牛 ngiu² · 𤘅 ngau² » — les autres membres, dans un ordre stable. */
    function line(list) {
        if (!list.length) return '';
        const parts = list.map((m) => `${hz(m.hanzi)} ${py(m.pinyin)}`.trim())
            .sort((x, y) => x.localeCompare(y, 'zh'));
        return `${PREFIX} ${[...new Set(parts)].join(' · ')}`;
    }

    function current(observations) {
        const m = String(observations || '').match(LINE_RE);
        return m ? m[0].trim() : '';
    }

    /** Les observations avec `wanted` à la place de l'ancienne mention (ou ajoutée, ou retirée). */
    function withLine(observations, wanted) {
        const obs = String(observations || '');
        if (LINE_RE.test(obs)) {
            return obs.replace(LINE_RE, wanted).replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '');
        }
        if (!wanted) return obs;
        return obs.trim() ? `${obs.replace(/\s+$/, '')}\n${wanted}` : wanted;
    }

    function dismissed() {
        try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; }
    }

    function dismiss(a) {
        const p = proposal(a, true);
        if (!p) return;
        const all = dismissed();
        all[a.id] = p.line || '-';
        try { localStorage.setItem(STORE, JSON.stringify(all)); } catch (e) { /* navigation privée */ }
    }

    function proposal(a, ignoreDismissed = false) {
        if (!ready || !a) return null;
        const wanted = line(members(a));
        const have = current(a.observations);
        if (wanted === have) return null;
        if (!wanted && !have) return null;
        if (!ignoreDismissed && dismissed()[a.id] === (wanted || '-')) return null;
        const action = !wanted ? 'remove' : have ? 'update' : 'add';
        return { action, line: wanted, old: have, next: withLine(a.observations, wanted) };
    }

    const LABELS = { add: 'Ajouter la mention', update: 'Mettre la mention à jour', remove: 'Retirer la mention' };

    function proposalHtml(a) {
        const p = proposal(a);
        if (!p) return '';
        const what = p.action === 'remove'
            ? `Il n’a plus de variante : retirer « ${esc(p.old)} » de ses observations ?`
            : p.action === 'update'
                ? `Le groupe a changé : remplacer « ${esc(p.old)} » par <b>« ${esc(p.line)} »</b> dans ses observations ?`
                : `Mentionner dans ses observations : <b>« ${esc(p.line)} »</b> ?`;
        const more = targets(a).length - 1;
        return `<div class="vm-proposal"><span>💡 ${what}</span>
            <span class="vm-actions"><button type="button" class="saisie-btn saisie-btn-validate" data-variant-mention="apply" data-id="${a.id}">✓ ${LABELS[p.action]}${
              more > 0 ? ` <small>(+ ${more} autre${more > 1 ? 's' : ''} ajout${more > 1 ? 's' : ''} du groupe)</small>` : ''}</button>
            <button type="button" class="saisie-btn saisie-btn-neutral" data-variant-mention="dismiss" data-id="${a.id}">Écarter</button></span></div>`;
    }

    /** L'encart des diapos : les autres membres du groupe, et la mention proposée. */
    function details(a) {
        const list = members(a);
        const prop = proposalHtml(a);
        if (!list.length && !prop) return '';
        return `<div class="vm-box">${list.length ? `<div class="vm-head">⇄ Variantes / équivalents (${list.length})</div>
            <ul class="vm-list">${list.map((m) => `<li><span class="vm-kind">${esc(m.variant_label)}</span>
              <span class="hanzi">${esc(hz(m.hanzi))}</span> ${esc(py(m.pinyin))} — ${esc(m.french) || '…'}
              <small>${m.type === 'addition' ? 'ajout' : m.type === 'word' ? 'mot du lexique' : 'expression du lexique'}</small></li>`).join('')}</ul>` : ''}
            ${prop}</div>`;
    }

    /** Pour le résumé des détails : « ⇄ 2 variantes ». */
    function summary(a) {
        const n = members(a).length;
        return n ? `⇄ ${n} variante${n > 1 ? 's' : ''}` : '';
    }

    /** La pastille de la table : le groupe au survol, et la mention à proposer. */
    function badge(a) {
        const list = members(a);
        const p = proposal(a);
        if (!list.length && !p) return '';
        const title = list.map((m) => `${hz(m.hanzi)} ${py(m.pinyin)} — ${m.french || '…'} (${m.variant_label})`).join('\n');
        return `<div class="vm-badge-row">${list.length ? `<span class="vm-badge" title="${esc(title)}">⇄ ${list.length} variante${list.length > 1 ? 's' : ''}</span>` : ''}${
            p ? `<button type="button" class="vm-badge is-todo" data-variant-mention="apply" data-id="${a.id}" data-confirm="1"
              title="${esc(p.action === 'remove' ? `Retirer « ${p.old} »` : `« ${p.line} »`)}">💡 ${p.action === 'remove' ? 'mention à retirer' : 'mention à ajouter'}</button>` : ''}</div>`;
    }

    return { load, setFinder, targets, members, line, current, withLine, proposal, dismiss, details, summary, badge, LABELS,
             get ready() { return ready; } };
})();
