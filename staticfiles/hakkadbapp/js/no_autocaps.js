/* Téléphone et iPad : le clavier met une majuscule au début de chaque champ.
 * Le lexique s'écrit sans majuscule : chaque champ de texte reçoit
 * autocapitalize="off", y compris ceux créés après coup (Saisie, édition dans
 * le tableau, diaporama). Un champ qui fixe déjà son autocapitalize le garde.
 * Rien ne change sur ordinateur (l'attribut n'y fait rien). */
(function () {
    const TEXT = new Set(['', 'text', 'search']);

    function fix(el) {
        if (!el || el.hasAttribute('autocapitalize')) return;
        const tag = el.tagName;
        if (tag === 'TEXTAREA' || (tag === 'INPUT' && TEXT.has((el.getAttribute('type') || '').toLowerCase()))
            || el.isContentEditable) {
            el.setAttribute('autocapitalize', 'off');
        }
    }

    function scan(root) {
        if (!root || root.nodeType !== 1) return;
        if (root.matches('input, textarea, [contenteditable]')) fix(root);
        root.querySelectorAll('input, textarea, [contenteditable]').forEach(fix);
    }

    function start() {
        scan(document.body);
        new MutationObserver((records) => records.forEach((r) => r.addedNodes.forEach(scan)))
            .observe(document.body, { childList: true, subtree: true });
        // Filet de sécurité : au moment où le champ prend la main, avant le clavier.
        document.addEventListener('focusin', (ev) => fix(ev.target), true);
    }

    if (typeof module !== 'undefined') module.exports = { fix, scan };
    if (typeof document === 'undefined' || !document.addEventListener) return;
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
}());
