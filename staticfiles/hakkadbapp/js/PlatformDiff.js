/* PlatformDiff.js — page Plateforme (propriétaire) :
   - window.PlatformDiff.render(diff, impact) : le HTML d'un diff de corpus
     (platform_diff.diff_corpora), utilisé par l'aperçu avant import
     (PlatformUpload.js) et par « Reçu au dernier import » ;
   - « Mises à jour » : sections chargées à leur ouverture
     (GET /api/plateforme/diff ; POST /api/plateforme/paquet pour « À envoyer
     au prochain zip ») ;
   - « Analyse du lexique » : fragment /plateforme/analyse, chargé à son
     ouverture (ou à l'arrivée sur #analyse), puis renderLexiconReport(). */
(function () {
    'use strict';
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const csrf = () => (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '';
    const chip = (text, cls = '') => `<span class="diff-chip ${cls}">${esc(text)}</span>`;
    const group = (title, n, items, open = false) => (n ? `<details class="diff-group"${open ? ' open' : ''}><summary>${esc(title)} (${n})</summary><ul>${items.join('')}</ul>${items.length < n ? `<p class="plat-hint">… ${n - items.length} de plus.</p>` : ''}</details>` : '');
    const brief = (r) => `<span class="hanzi">${esc(r.target)}</span> — ${esc(r.primary)} <small>${esc(r.id)}</small>`;

    function change(c) {
        if ('old' in c) return `${esc(c.label)} : <span class="diff-del">${esc(c.old)}</span> → <span class="diff-add">${esc(c.new)}</span>`;
        const parts = [...(c.removed || []).map((x) => `<span class="diff-del">${esc(x)}</span>`), ...(c.added || []).map((x) => `<span class="diff-add">+ ${esc(x)}</span>`)];
        return `${esc(c.label)} : ${parts.join(', ')}`;
    }

    function kind(name, d) {
        const c = d.counts;
        return `<h4 class="plat-hint" style="margin-top:.4rem"><b>${name}</b> : ${c.before} → ${c.after}</h4>
            <div class="diff-counts">${chip(`${c.added} ajouté(s)`)}${chip(`${c.removed} retiré(s)`)}${chip(`${c.changed} modifié(s)`)}
            ${c.recreated ? chip(`${c.recreated} recréé(s) sous un autre identifiant`, 'is-risk') : ''}
            ${c.duplicates ? chip(`${c.duplicates} doublon(s)`, 'is-risk') : ''}</div>
            ${group('Recréés : même contenu, nouvel identifiant', c.recreated, d.recreated.map((r) => `<li class="diff-risk"><span class="hanzi">${esc(r.target)}</span> <small>${esc(r.old_id)} → ${esc(r.new_id)}</small></li>`), true)}
            ${group('Doublons : même contenu, plusieurs identifiants', c.duplicates, d.duplicates.map((r) => `<li class="diff-risk"><span class="hanzi">${esc(r.target)}</span> <small>${esc(r.ids.join(', '))}</small></li>`), true)}
            ${group('Ajoutés', c.added, d.added.map((r) => `<li>${brief(r)}</li>`))}
            ${group('Retirés', c.removed, d.removed.map((r) => `<li class="diff-del">${brief(r)}</li>`))}
            ${group('Modifiés', c.changed, d.changed.map((r) => `<li>${brief(r)}<br>${r.changes.map(change).join('<br>')}</li>`))}`;
    }

    function render(diff, impact) {
        if (!diff) return '<p class="plat-hint">Pas encore deux imports à comparer.</p>';
        const fresh = diff.broken_links.filter((r) => r.new).length;
        let html = kind('Mots', diff.words) + kind('Expressions', diff.expressions);
        html += `<div class="diff-counts">${diff.broken_links_count
            ? chip(`${diff.broken_links_count} expression(s) avec un lien vers un mot absent${fresh ? `, dont ${fresh} nouvelle(s)` : ''}`, fresh ? 'is-risk' : '')
            : chip('Maillage : aucun lien vers un mot absent', 'is-ok')}</div>`;
        html += group('Liens du maillage vers un mot absent', diff.broken_links_count, diff.broken_links.map((r) => `<li${r.new ? ' class="diff-risk"' : ''}>${brief(r)}<br><small>${esc(r.missing.join(' ; '))}</small></li>`));
        if (impact) {
            html += `<h4 class="plat-hint" style="margin-top:.4rem"><b>Sur le site</b></h4><div class="diff-counts">
                ${chip(`${impact.orphaned_remarks} remarque(s) ou réglage(s) IA sans élément`, impact.orphaned_remarks ? 'is-risk' : 'is-ok')}
                ${chip(`${impact.orphaned_notes} maillage(s) / note(s) sans élément`, impact.orphaned_notes ? 'is-risk' : 'is-ok')}
                ${chip(`${impact.additions_on_platform} ajout(s) déjà reçu(s)`)}
                ${chip(`${impact.additions_relinked.length} ajout(s) relié(s) à leur nouvel identifiant`)}
                ${impact.additions_ambiguous.length ? chip(`${impact.additions_ambiguous.length} ajout(s) ambigu(s), non relié(s)`, 'is-risk') : ''}</div>
                ${group('Ajouts reliés', impact.additions_relinked.length, impact.additions_relinked.map((a) => `<li>${esc(a.label)} <small>→ ${esc(a.id)}</small></li>`))}
                ${group('Ajouts ambigus (plusieurs éléments, ou identifiant déjà pris)', impact.additions_ambiguous.length, impact.additions_ambiguous.map((a) => `<li class="diff-risk">${esc(a.label)} <small>${esc(a.ids.join(', '))}</small></li>`))}`;
        }
        return html;
    }

    function renderExport(r) {
        // Déjà dans un zip, à l'identique : plus « à envoyer » (en attente de l'import d'e-reo).
        const sent = (r.items || []).filter((i) => i.exported?.same);
        const items = (r.items || []).filter((i) => !i.exported?.same);
        const corr = items.filter((i) => i.origin === 'platform');
        const words = items.filter((i) => i.origin === 'addition' && i.kind === 'word');
        const exprs = items.filter((i) => i.origin === 'addition' && i.kind === 'expression');
        const risky = (w) => /déjà sur la plateforme|doublon/i.test(w);
        const warnings = r.warnings || [];
        const nRisk = warnings.filter(risky).length;
        const label = (i) => `${esc(i.label)} <small>${esc(i.id)}</small>`;
        return `<div class="diff-counts">${chip(`${corr.length} correction(s)`)}${chip(`${words.length} mot(s) nouveau(x)`)}${chip(`${exprs.length} expression(s) nouvelle(s)`)}
            ${nRisk ? chip(`${nRisk} doublon(s) possible(s)`, 'is-risk') : ''}${warnings.length - nRisk ? chip(`${warnings.length - nRisk} autre(s) avertissement(s)`) : ''}</div>
            ${group('Doublons possibles', nRisk, warnings.filter(risky).map((w) => `<li class="diff-risk">${esc(w)}</li>`), true)}
            ${group('Corrections (même identifiant)', corr.length, corr.map((i) => `<li>${label(i)}<br>${i.changes.map(esc).join('<br>')}</li>`))}
            ${group('Mots nouveaux', words.length, words.map((i) => `<li>${label(i)}</li>`))}
            ${group('Expressions nouvelles', exprs.length, exprs.map((i) => `<li>${label(i)}<br><small>${esc(Object.entries(i.payload.components || {}).map(([k, v]) => `${k} → ${v}`).join(' ; ') || 'aucun mot relié')}</small></li>`))}
            ${group('Autres avertissements', warnings.length - nRisk, warnings.filter((w) => !risky(w)).map((w) => `<li>${esc(w)}</li>`))}
            ${group('Déjà exportés, en attente de l’import d’e-reo', sent.length, sent.map((i) => `<li>${label(i)} <small>📦 ${new Date(i.exported.at).toLocaleDateString('fr-FR')}</small></li>`))}`;
    }

    window.PlatformDiff = { render };

    function lazy(details, load) {
        if (!details) return;
        let done = false;
        const go = async () => {
            if (done || !details.open) return;
            done = true;
            try { await load(); } catch (err) { done = false; details.querySelector('[data-diff="body"], [data-analysis-body], [data-case="body"]').innerHTML = `<p class="plat-hint">Échec : ${esc(err.message)}</p>`; }
        };
        details.addEventListener('toggle', go);
        go();
    }
    async function json(r) {
        const res = await r.json().catch(() => ({ error: `réponse ${r.status}` }));
        if (!r.ok) throw new Error(res.error || r.status);
        return res;
    }

    const imp = document.querySelector('[data-diff="import"]');
    lazy(imp, async () => {
        const res = await json(await fetch('/api/plateforme/diff'));
        const head = res.dates.length > 1 ? `<p class="plat-hint">Instantané du ${new Date(res.dates[0]).toLocaleString('fr-FR')} → ${new Date(res.dates[1]).toLocaleString('fr-FR')}.</p>` : '';
        imp.querySelector('[data-diff="body"]').innerHTML = head + render(res.diff);
    });

    const exp = document.querySelector('[data-diff="export"]');
    lazy(exp, async () => {
        const res = await json(await fetch('/api/plateforme/paquet', {
            method: 'POST', body: JSON.stringify({ additions: true, corrections: true, stored: false }),
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
        }));
        exp.querySelector('[data-diff="body"]').innerHTML = renderExport(res);
    });

    // « Majuscules signalées par l'IA » (case_fixes.py).
    const cas = document.querySelector('[data-case]');
    if (cas) {
        const body = cas.querySelector('[data-case="body"]');
        const applyBtn = cas.querySelector('[data-case="apply"]');
        const caseStatus = cas.querySelector('[data-case="status"]');
        const checked = () => [...body.querySelectorAll('input[data-case-id]:checked')].map((c) => +c.dataset.caseId);
        const refresh = () => {
            const n = checked().length;
            applyBtn.disabled = !n;
            applyBtn.textContent = n ? `Appliquer les ${n} correction(s) cochée(s)` : 'Appliquer les corrections cochées';
        };
        const load = async () => {
            const res = await json(await fetch('/api/plateforme/majuscules'));
            const items = res.items;
            body.innerHTML = items.length ? `<p class="plat-hint">${items.length} correction(s) de casse en attente.
                <button type="button" class="hover:underline" data-case="all">tout cocher</button> ·
                <button type="button" class="hover:underline" data-case="none">tout décocher</button></p>
                <div style="max-height:24rem; overflow-y:auto">${items.map((i) => `<div class="plat-item">
                <label><input type="checkbox" data-case-id="${i.id}"${i.first_only && !i.changed ? ' checked' : ''}${i.changed ? ' disabled' : ''}>
                <span class="hanzi">${esc(i.label)}</span></label> <small>${esc(i.status)} · ${esc(i.field_label)}</small>
                <span class="plat-change"><span class="diff-del">${esc(i.current)}</span> → <span class="diff-add">${esc(i.proposed)}</span>
                ${i.changed ? ' <span class="diff-risk">le champ a changé depuis la remarque : à faire à la main</span>' : ''}
                ${!i.first_only && !i.changed ? ' <span class="diff-risk">majuscule hors première lettre : nom propre ?</span>' : ''}</span></div>`).join('')}</div>`
                : '<p class="plat-hint">Aucune correction de casse en attente.</p>';
            refresh();
        };
        body.addEventListener('change', refresh);
        body.addEventListener('click', (e) => {
            const which = e.target.dataset?.case;
            if (which !== 'all' && which !== 'none') return;
            body.querySelectorAll('input[data-case-id]:not(:disabled)').forEach((c) => { c.checked = which === 'all'; });
            refresh();
        });
        applyBtn.addEventListener('click', async () => {
            const ids = checked();
            if (!ids.length) return;
            applyBtn.disabled = true;
            caseStatus.textContent = 'Application…';
            try {
                const res = await json(await fetch('/api/plateforme/majuscules', {
                    method: 'POST', body: JSON.stringify({ ids }),
                    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
                }));
                caseStatus.textContent = `${res.applied} correction(s) appliquée(s)`
                    + (res.skipped.length ? `, ${res.skipped.length} laissée(s) : ${res.skipped.map((s) => s.reason).join(' ; ')}.` : '.');
                await load();
            } catch (err) {
                caseStatus.textContent = `Échec : ${err.message}`;
                refresh();
            }
        });
        lazy(cas, load);
    }

    const ana = document.querySelector('[data-analysis]');
    if (ana && location.hash === '#analyse') ana.open = true;
    lazy(ana, async () => {
        const r = await fetch('/plateforme/analyse');
        if (!r.ok) throw new Error(`réponse ${r.status}`);
        ana.querySelector('[data-analysis-body]').innerHTML = await r.text();
        if (window.renderLexiconReport) window.renderLexiconReport();
    });
})();
