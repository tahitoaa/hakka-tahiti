/* RecordingSessions -- les prises déclarées (RecordingSession), à découper
 * dans Audacity puis traitées : leur liste dans l'ordre de la prise (les noms
 * des étiquettes), l'export des noms, les .wav joints (un par élément, ou
 * l'enregistrement de la séance), le zip, l'ordre, insérer / retirer un
 * élément, « Marquer traitée », supprimer la déclaration.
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
        const of = sessions.filter((x) => !status || x.status === status);
        return { prises: of.length, items: of.reduce((n, x) => n + (x.items || []).length, 0) };
    }

    /** « 2 prises · 35 éléments ». */
    static totalsText({ prises, items }) {
        return `${prises} prise${prises > 1 ? 's' : ''} · ${items} élément${items > 1 ? 's' : ''}`;
    }

    /** ▶ 1,4 s : écouter un .wav (clé « word|wuk5ka1.wav » ou « prise|3 »). */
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
  /** Ce qu'on peut insérer dans la prise x : ses propres éléments (pour les
   *  déplacer), ceux qui sont cochés sans prise, et tout ce qui reste à
   *  enregistrer (coché au passage) -- pas ceux d'une autre prise. */
  function candidates(x) {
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
  const label = (c) => `${c.filename} · ${c.hanzi}${c.pinyin ? ` · ${c.pinyin}` : ''}`;
  function card(x) {
    const processed = x.status === 'processed';
    const last = x.items.length - 1;
    const rows = x.items.map((it, n) => `<tr data-key="${esc(itemKey(it))}">
        <td class="rec-n">${String(n + 1).padStart(Math.max(2, String(x.items.length).length), '0')}</td>
        <td class="hanzi">${esc(it.hanzi)}</td><td class="rec-hk">${esc(RecordingSessions.pinyin(it.pinyin))}</td><td>${esc(it.french)}</td>
        <td class="rec-file">${esc(it.filename)}${it.audio ? RecordingSessions.play(itemKey(it), it.seconds) : ''}</td>
        <td class="text-gray-600 text-xs">${esc(when(it.at))}</td>
        <td class="rec-moves">
          <button type="button" class="rec-undo" data-move="-1" ${n ? '' : 'disabled'} title="Monter d'une place" aria-label="Monter">↑</button>
          <button type="button" class="rec-undo" data-move="1" ${n < last ? '' : 'disabled'} title="Descendre d'une place" aria-label="Descendre">↓</button>
          <button type="button" class="rec-undo" data-after="${n + 1}" title="Insérer un élément juste après celui-ci">＋ après</button>
          <button type="button" class="rec-undo" data-remove="${esc(itemKey(it))}" title="Pas dans cet audio : le retirer de la prise (de nouveau à déclarer)">Retirer</button></td></tr>`).join('');
    return `<details class="rec-session" data-session="${x.id}"${opened.has(x.id) ? ' open' : ''}>
      <summary><span class="rec-session-title">🎧 Prise du ${esc(day(x.recorded_on))}${x.label ? ` · ${esc(x.label)}` : ''}</span>
        <span class="rec-session-state${processed ? ' is-processed' : ''}">${processed ? '✓ traitée' : 'à traiter'}</span>
        <span class="rec-session-meta">${x.items.length} fichier${x.items.length > 1 ? 's' : ''}${x.by ? ` · déclarée par ${esc(x.by)}` : ''}${
          processed && x.processed_at ? ` · traitée le ${esc(when(x.processed_at))}${x.processed_by ? ` par ${esc(x.processed_by)}` : ''}` : ''}</span></summary>
      ${x.notes ? `<p class="rec-session-notes">${esc(x.notes)}</p>` : ''}
      ${x.audio ? `<p class="rec-session-audio">🎧 Enregistrement de la séance : <b>${esc(x.audio.name || 'audio.wav')}</b>${
        x.audio.seconds ? ` · ${esc(duration(x.audio.seconds))}` : ''}${x.audio.size ? ` · ${esc(bytes(x.audio.size))}` : ''}
        ${RecordingSessions.play(`prise|${x.id}`, 0)}
        <button type="button" class="rec-undo" data-get-audio title="Télécharger le .wav de la séance">⤓ Télécharger</button>
        <button type="button" class="rec-undo" data-drop-audio title="Retirer l'enregistrement de la prise (supprimé du stockage)">Retirer</button></p>` : ''}
      <div class="rec-session-tools">
        <button type="button" class="rec-export-btn" data-attach title="L'enregistrement de la séance (à découper dans Audacity) et/ou les .wav découpés : un fichier qui porte le nom d'un élément lui est joint">📎 Joindre des .wav</button>
        <input type="file" accept=".wav,audio/wav,audio/x-wav,audio/wave" multiple hidden data-attach-input>
        <button type="button" class="rec-export-btn" data-names title="Un nom par ligne, dans l'ordre de la prise, sans numéro ni .wav : les étiquettes à poser dans Audacity">⤓ Noms (Audacity)</button>
        ${x.items.some((it) => it.audio) ? `<button type="button" class="rec-export-btn" data-zip title="Les .wav des éléments, nommés pour la plateforme, et la liste des noms dans l'ordre">⤓ Fichiers .wav (zip) · ${x.items.filter((it) => it.audio).length}</button>` : ''}
        <button type="button" class="${processed ? 'rec-export-btn' : 'rec-declare-btn'}" data-status="${processed ? 'to_process' : 'processed'}">${processed ? '↺ De nouveau à traiter' : '✓ Marquer traitée'}</button>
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
      b.querySelector('[data-sessions-n]').textContent = RecordingSessions.totals(all, b.dataset.sessions).prises;
    });
    root.querySelector('[data-sessions-total]').textContent = RecordingSessions.totalsText(RecordingSessions.totals(all, pick));
    const shown = all.filter((x) => !pick || x.status === pick);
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
    } else if (b.dataset.status) payload = { status: b.dataset.status };
    else if (b.dataset.remove) payload = { remove: b.dataset.remove };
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
  box.addEventListener('change', async (e) => {
    const input = e.target.closest('[data-attach-input]');
    if (!input || !input.files.length) return;
    const d = input.closest('[data-session]'), id = Number(d.dataset.session);
    const x = store.sessions().find((s) => s.id === id);
    const files = [...input.files];
    input.value = '';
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
  });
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
