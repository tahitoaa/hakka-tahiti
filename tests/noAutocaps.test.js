const test = require('node:test');
const assert = require('node:assert');
const { fix } = require('../hakkadbapp/static/hakkadbapp/js/no_autocaps.js');

function el(tag, attrs = {}) {
    const a = { ...attrs };
    return { tagName: tag, isContentEditable: false, hasAttribute: (k) => k in a, getAttribute: (k) => (k in a ? a[k] : null),
        setAttribute: (k, v) => { a[k] = v; }, attrs: a };
}

test('no_autocaps : champs de texte sans majuscule automatique, le reste intact', () => {
    const text = el('INPUT', { type: 'text' }), bare = el('INPUT'), area = el('TEXTAREA'), search = el('INPUT', { type: 'search' });
    const box = el('INPUT', { type: 'checkbox' }), mail = el('INPUT', { type: 'email' });
    const kept = el('INPUT', { type: 'text', autocapitalize: 'sentences' });
    [text, bare, area, search, box, mail, kept].forEach(fix);
    assert.deepStrictEqual([text, bare, area, search].map((e) => e.attrs.autocapitalize), ['off', 'off', 'off', 'off']);
    assert.strictEqual(box.attrs.autocapitalize, undefined);
    assert.strictEqual(mail.attrs.autocapitalize, undefined);
    assert.strictEqual(kept.attrs.autocapitalize, 'sentences');
});
