/* LexiconReport.js — page Plateforme → « Analyse du lexique » : barres par thème et
   jauges de couverture, à partir du JSON #dashboard-data du fragment
   components/lexicon_report.html (chargé à l'ouverture de la section).
   window.renderLexiconReport() une fois le fragment inséré. */
window.renderLexiconReport = function () {
  "use strict";
  var dataEl = document.getElementById("dashboard-data");
  if (!dataEl) return;
  var DATA = JSON.parse(dataEl.textContent);
  var fmt = function (n) { return n.toLocaleString("fr-FR"); };
  var pct1 = function (n) { return (Math.round(n * 10) / 10).toLocaleString("fr-FR"); };

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // One fixed hue per chart (not per bar): this is a single-series ranked
  // list -- magnitude by category, not identity between bars -- so no
  // legend box is needed (the card title already says what's plotted), see
  // dataviz skill / choosing-a-form.md. catClass picks the chart's hue.
  function renderBarChart(elId, rows, catClass) {
    var el = document.getElementById(elId);
    if (!el) return;
    if (!rows || !rows.length) {
      el.innerHTML = '<p class="hint" style="margin:0">Aucune donnée.</p>';
      return;
    }
    var max = Math.max.apply(null, rows.map(function (r) { return r.n; }));
    el.innerHTML = rows.map(function (r) {
      var widthPct = max ? (100 * r.n / max) : 0;
      return '<div class="bar-row ' + catClass + '" title="' + escapeHtml(r.category) + ' : ' + r.n + '">' +
        '<div class="bar-label">' + escapeHtml(r.category) + '</div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + widthPct.toFixed(1) + '%"></div></div>' +
        '<div class="bar-value">' + fmt(r.n) + '</div>' +
        '</div>';
    }).join("");
  }

  renderBarChart("dash-words-chart", DATA.words_by_category, "cat-words");
  var wordsSub = document.getElementById("dash-words-sub");
  if (wordsSub) {
    wordsSub.textContent = DATA.words_by_category.length + " thèmes -- " +
      fmt(DATA.words_total) + " mots au total, triés par effectif décroissant.";
  }

  renderBarChart("dash-expr-chart", DATA.expressions_by_category, "cat-expr");
  var exprSub = document.getElementById("dash-expr-sub");
  if (exprSub) {
    exprSub.textContent = DATA.expressions_by_category.length + " thèmes -- " +
      fmt(DATA.expressions_total) + " expressions au total (une expression peut porter plusieurs thèmes).";
  }

  // Meters: each is a ratio against its own total, not a severity judgment
  // the app doesn't otherwise make -- one neutral accent hue throughout
  // (--meter-fill/--meter-track), never good/warning/critical.
  var meters = [{
    label: "Mots couverts par au moins une expression",
    pct: DATA.words_total ? 100 * DATA.words_in_expressions / DATA.words_total : 0,
    detail: fmt(DATA.words_in_expressions) + " / " + fmt(DATA.words_total) + " mots",
  }];
  if (DATA.audio) {
    var wordsWithAudio = DATA.audio.total_words - DATA.audio.missing_words;
    var exprWithAudio = DATA.audio.total_expressions - DATA.audio.missing_expressions;
    meters.push({
      label: "Mots avec audio (plateforme)",
      pct: DATA.audio.total_words ? 100 * wordsWithAudio / DATA.audio.total_words : 0,
      detail: fmt(wordsWithAudio) + " / " + fmt(DATA.audio.total_words) + " mots",
    });
    meters.push({
      label: "Expressions avec audio (plateforme)",
      pct: DATA.audio.total_expressions ? 100 * exprWithAudio / DATA.audio.total_expressions : 0,
      detail: fmt(exprWithAudio) + " / " + fmt(DATA.audio.total_expressions) + " expressions",
    });
  }
  var meterGrid = document.getElementById("dash-meter-grid");
  if (meterGrid) {
    meterGrid.innerHTML = meters.map(function (m) {
      return '<div class="meter-item">' +
        '<div class="meter-label">' + escapeHtml(m.label) + '</div>' +
        '<div class="meter-pct">' + pct1(m.pct) + ' %</div>' +
        '<div class="meter-track"><div class="meter-fill" style="width:' + m.pct.toFixed(1) + '%"></div></div>' +
        '<div class="meter-detail">' + m.detail + '</div>' +
        '</div>';
    }).join("");
  }
};
