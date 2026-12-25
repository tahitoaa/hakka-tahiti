/* notifications.js — la cloche 🔔 de l'en-tête (notifications.py).

   Les ajouts et les changements de statut des AUTRES éditeurs : le nombre
   de nouveautés sur la cloche (déjà calculé par la page), la liste à
   l'ouverture (GET api/notifications), tout marqué lu en l'ouvrant
   (POST api/notifications/vues). Le nombre se met à jour toutes les
   POLL_MS tant que l'onglet est visible (une petite requête, rien en
   arrière-plan). Option : une notification du navigateur quand il y a du
   nouveau, si la personne l'a permise (seulement quand un onglet du site
   est ouvert : il n'y a pas de notification « push »). */
(() => {
    'use strict';
    const bell = document.getElementById('notif-bell');
    const panel = document.getElementById('notif-panel');
    if (!bell || !panel) return;
    const API = '/api/notifications';
    const POLL_MS = 3 * 60 * 1000;
    const BROWSER_KEY = 'notif-browser';
    const STATUS = { draft: 'Brouillon', review: 'À valider', validated: 'Validé', rejected: 'Rejeté' };
    const ICON = { added: '＋', draft: '↺', review: '↑', validated: '✓', rejected: '✕' };
    const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸' };
    const py = (t) => String(t || '').replace(/\d/g, (d) => SUP[d] || d);
    const hz = (t) => String(t || '').replace(/:[^\s«»]*/g, '').replace(/\s+/g, '');
    const csrf = () => decodeURIComponent((document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '');
    const baseTitle = document.title.replace(/^\(\d+\+?\)\s*/, '');
    let unread = Number(bell.dataset.count || 0);

    function ago(iso) {
        const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
        if (s < 60) return 'à l’instant';
        if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
        if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
        const d = Math.round(s / 86400);
        return d < 7 ? `il y a ${d} j` : new Date(iso).toLocaleDateString('fr-FR');
    }

    function show(n) {
        unread = n;
        const badge = bell.querySelector('.notif-count');
        badge.textContent = n > 99 ? '99+' : String(n);
        badge.hidden = !n;
        bell.setAttribute('aria-label', n ? `Notifications : ${n} nouvelle${n > 1 ? 's' : ''}` : 'Notifications');
        document.title = n ? `(${n > 99 ? '99+' : n}) ${baseTitle}` : baseTitle;
    }

    function render(data) {
        const groups = data.groups || [];
        const browser = 'Notification' in window;
        const on = browser && Notification.permission === 'granted' && localStorage.getItem(BROWSER_KEY) === '1';
        panel.innerHTML = `<div class="notif-head"><b>Notifications</b>
              <span class="notif-sub">ajouts et statuts changés par les autres</span>
              <button type="button" class="notif-x" data-notif="close" aria-label="Fermer">✕</button></div>
            ${groups.length ? `<ul class="notif-list">${groups.map((g) => `<li class="notif-item${g.new ? ' is-new' : ''}">
                <a href="/validation/${g.step ? `?etape=${esc(g.step)}` : ''}" class="notif-link">
                  <span class="notif-icon is-${esc(g.kind === 'added' ? 'added' : g.status)}" aria-hidden="true">${ICON[g.kind === 'added' ? 'added' : g.status] || '•'}</span>
                  <span class="notif-body"><span><b>${esc(g.who)}</b> ${esc(g.text)}
                    ${g.kind === 'added' ? `<span class="notif-st">${esc(STATUS[g.status] || '')}</span>` : ''}</span>
                    <span class="notif-words">${g.items.map((it) => `<span class="notif-w"><span class="hanzi">${esc(hz(it.hanzi))}</span> ${esc(py(it.pinyin))}${it.french ? ` <i>${esc(it.french)}</i>` : ''}</span>`).join('')}${g.count > g.items.length ? `<span class="notif-w">… +${g.count - g.items.length}</span>` : ''}</span>
                    <span class="notif-at">${esc(ago(g.at))}</span></span></a></li>`).join('')}</ul>`
                : '<p class="notif-empty">Rien de nouveau de la part des autres ces derniers temps.</p>'}
            ${browser ? `<label class="notif-opt"><input type="checkbox" data-notif="browser"${on ? ' checked' : ''}>
                Me prévenir aussi par une notification du navigateur (quand un onglet du site est ouvert)</label>` : ''}`;
    }

    async function open() {
        panel.hidden = false;
        bell.setAttribute('aria-expanded', 'true');
        panel.innerHTML = '<p class="notif-empty">Chargement…</p>';
        try {
            const res = await fetch(API, { headers: { Accept: 'application/json' } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            render(data);
            if (data.unread) {
                await fetch(`${API}/vues`, { method: 'POST', headers: { 'X-CSRFToken': csrf() } });
            }
            show(0);
        } catch (err) {
            panel.innerHTML = `<p class="notif-empty">Notifications indisponibles : ${esc(err.message)}</p>`;
        }
    }

    function close() {
        panel.hidden = true;
        bell.setAttribute('aria-expanded', 'false');
    }

    bell.addEventListener('click', (e) => {
        e.stopPropagation();
        if (panel.hidden) open(); else close();
    });
    panel.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (e.target.closest('[data-notif="close"]')) close();
    });
    panel.addEventListener('change', async (e) => {
        const box = e.target.closest('[data-notif="browser"]');
        if (!box) return;
        if (box.checked && Notification.permission !== 'granted') {
            const p = await Notification.requestPermission();
            if (p !== 'granted') { box.checked = false; return; }
        }
        localStorage.setItem(BROWSER_KEY, box.checked ? '1' : '0');
    });
    document.addEventListener('click', (e) => { if (!panel.hidden && !panel.contains(e.target)) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) close(); });

    // Le nombre, de temps en temps, tant que l'onglet est visible.
    let lastPoll = Date.now();
    async function poll() {
        if (document.visibilityState !== 'visible' || !panel.hidden || Date.now() - lastPoll < 60 * 1000) return;
        lastPoll = Date.now();
        try {
            const res = await fetch(`${API}?count=1`, { headers: { Accept: 'application/json' } });
            if (!res.ok) return;
            const n = (await res.json()).unread || 0;
            if (n > unread && 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem(BROWSER_KEY) === '1') {
                const fresh = n - unread;
                const note = new Notification('Hakka Tahiti', {
                    body: `${fresh} nouveauté${fresh > 1 ? 's' : ''} : ajouts ou statuts changés par les autres.`,
                    tag: 'hakka-notif',
                });
                note.onclick = () => { window.focus(); open(); note.close(); };
            }
            show(n);
        } catch (e) { /* hors ligne : on réessaiera */ }
    }
    show(unread);
    setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); });
})();
