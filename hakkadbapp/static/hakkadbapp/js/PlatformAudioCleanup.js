/* PlatformAudioCleanup.js — page Plateforme → « 🧹 Audios déjà sur e-reo »
   (propriétaire). Liste les enregistrements du site (versions audio des
   éléments, enregistrements des prises) dont l'élément a déjà son audio sur
   e-reo d'après le dernier import (/api/a-enregistrer/sur-ereo), puis les
   supprime du stockage après confirmation. Les éléments restent. */
(function () {
    'use strict';
    const root = document.getElementById('plat-clean');
    if (!root) return;
    const $ = (sel) => root.querySelector(sel);
    const body = $('[data-clean="body"]'), go = $('[data-clean="go"]'), status = $('[data-clean="status"]');
    const csrf = () => (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '';
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    let data = null;

    async function load() {
        body.innerHTML = '<p class="plat-hint">Chargement…</p>';
        go.disabled = true;
        try {
            const res = await fetch('/api/a-enregistrer/sur-ereo', { headers: { Accept: 'application/json' } });
            data = await res.json();
            if (!res.ok) throw new Error(data.error || res.status);
        } catch (e) {
            body.innerHTML = `<p class="plat-hint">Erreur : ${esc(e.message)}</p>`;
            return;
        }
        const { items, sessions } = data;
        if (!items.length && !sessions.length) {
            body.innerHTML = '<p class="plat-hint">Rien à supprimer : aucun enregistrement du site n\'a son audio sur e-reo.</p>';
            return;
        }
        const versions = items.reduce((n, it) => n + it.versions, 0);
        body.innerHTML = `
            <p class="plat-hint">${items.length} élément(s), ${versions} version(s) audio${sessions.length ? `, ${sessions.length} enregistrement(s) de prise` : ''}.</p>
            <ul>${items.map((it) => `<li>${esc(it.hanzi)} <span class="plat-mono">${esc(it.pinyin || it.filename)}</span> — ${esc(it.french)} (${it.versions} version${it.versions > 1 ? 's' : ''})</li>`).join('')}
            ${sessions.map((s) => `<li>Prise du ${esc(s.recorded_on)}${s.label ? ` « ${esc(s.label)} »` : ''} (${s.items} éléments, tous sur e-reo)</li>`).join('')}</ul>`;
        go.disabled = false;
    }

    go.addEventListener('click', async () => {
        if (!data) return;
        const n = data.items.reduce((k, it) => k + it.versions, 0) + data.sessions.length;
        if (!confirm(`Supprimer définitivement ${n} fichier(s) audio du stockage ? Les éléments restent ; leurs audios sont déjà sur e-reo.`)) return;
        go.disabled = true;
        status.textContent = 'Suppression…';
        try {
            const res = await fetch('/api/a-enregistrer/sur-ereo', {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
                body: JSON.stringify({ confirm: true }),
            });
            const out = await res.json();
            if (!res.ok) throw new Error(out.error || res.status);
            status.textContent = `Supprimé : ${out.deleted_audios} version(s) audio, ${out.deleted_sessions} enregistrement(s) de prise.`;
        } catch (e) {
            status.textContent = `Erreur : ${e.message}`;
        }
        load();
    });

    root.querySelector('details').addEventListener('toggle', (e) => { if (e.target.open && !data) load(); });
})();
