"""Page « Plateforme » → « Mises à jour » : ce qui change entre deux corpus
de la plateforme (wordCorpus / expressionCorpus), élément par élément, par
identifiant plateforme -- la seule identité d'un élément (voir
doc/spec_plateforme_identifiants.md).

- avant un import : le zip choisi comparé au dernier instantané
  (platform_upload.import_corpus avec "preview") ;
- après : les deux derniers instantanés (GET /api/plateforme/diff).

Pour chaque nature (mots, expressions) : ajoutés, retirés, modifiés (champ
par champ ; listes et liens en éléments ajoutés / retirés), et les risques :
- « recreated » : un élément retiré et un élément ajouté de même contenu
  (mêmes caractères, même pinyin) -- l'identifiant a changé : remarques,
  maillage édité et notes de l'ancien ne suivent pas ;
- « duplicates » : plusieurs éléments de même contenu dont un nouveau ;
- « broken_links » : une expression dont components pointe vers un mot
  absent du corpus.
Et l'effet sur le site (impact) : remarques / réglages IA et maillages
édités qui resteront sans élément, ajouts validés qui seront reliés."""
from django.http import JsonResponse

from .audio_names import safe_stem
from .permissions import owner_required

FIELDS = {
    "word": [("translations.primary", "Français"), ("translations.secondary", "Anglais"),
             ("translations.target", "Hakka"), ("themes", "Thèmes"), ("audio", "Audio"), ("level", "Niveau"),
             ("part_of_speech", "Nature"), ("in_expression", "Dans les expressions")],
    "expression": [("translations.primary", "Français"), ("translations.secondary", "Anglais"),
                   ("translations.target", "Hakka"), ("themes", "Thèmes"), ("audio", "Audio"), ("level", "Niveau"),
                   ("components", "Maillage (components)")],
}
LIMIT = 500  # éléments listés par catégorie (les comptes restent exacts)


def _get(payload, path):
    value = payload
    for part in path.split("."):
        value = (value or {}).get(part) if isinstance(value, dict) else None
    return value


def _target(payload):
    return (_get(payload, "translations.target") or "").strip()


def content_key(payload):
    """Mêmes caractères et même pinyin, sans signe ni espace (comme
    platform_package.relink_additions)."""
    from .views import split_target

    pinyin, hanzi = split_target(_target(payload))
    return safe_stem(hanzi), safe_stem(pinyin).lower()


def _brief(item_id, payload):
    return {"id": item_id, "target": _target(payload), "primary": _get(payload, "translations.primary") or ""}


def _change(field, label, old, new):
    if field == "components":
        old, new = old or {}, new or {}
        added = [f"{k} → {v}" for k, v in sorted(new.items()) if old.get(k) != v]
        removed = [f"{k} → {v}" for k, v in sorted(old.items()) if new.get(k) != v]
        return {"field": field, "label": label, "added": added, "removed": removed}
    if field in ("themes", "in_expression"):
        old, new = list(old or []), list(new or [])
        return {"field": field, "label": label, "added": [x for x in new if x not in old],
                "removed": [x for x in old if x not in new]}
    if field == "audio":
        return {"field": field, "label": label,
                "old": "présent" if old else "aucun", "new": ("changé" if old else "ajouté") if new else "retiré"}
    return {"field": field, "label": label, "old": "" if old is None else old, "new": "" if new is None else new}


def _diff_kind(kind, old, new):
    added = [i for i in new if i not in old]
    removed = [i for i in old if i not in new]
    changed = []
    for item_id in new:
        if item_id not in old:
            continue
        changes = [_change(f, label, _get(old[item_id], f), _get(new[item_id], f))
                   for f, label in FIELDS[kind]
                   if (_get(old[item_id], f) or None) != (_get(new[item_id], f) or None)]
        changes = [c for c in changes if c.get("added") or c.get("removed") or "old" in c]
        if changes:
            changed.append({**_brief(item_id, new[item_id]), "changes": changes})

    removed_by_key = {}
    for i in removed:
        removed_by_key.setdefault(content_key(old[i]), []).append(i)
    recreated = []
    for i in added:
        for j in removed_by_key.get(content_key(new[i]), []):
            recreated.append({"old_id": j, "new_id": i, "target": _target(new[i])})

    by_key = {}
    for i, payload in new.items():
        key = content_key(payload)
        if any(key):
            by_key.setdefault(key, []).append(i)
    added_set = set(added)
    duplicates = [{"ids": ids, "target": _target(new[ids[0]])}
                  for ids in by_key.values() if len(ids) > 1 and added_set.intersection(ids)]

    def brief(ids, corpus):
        return sorted((_brief(i, corpus[i]) for i in ids), key=lambda r: r["target"])[:LIMIT]

    return {
        "counts": {"before": len(old), "after": len(new), "added": len(added), "removed": len(removed),
                   "changed": len(changed), "recreated": len(recreated), "duplicates": len(duplicates)},
        "added": brief(added, new), "removed": brief(removed, old),
        "changed": sorted(changed, key=lambda r: r["target"])[:LIMIT],
        "recreated": recreated[:LIMIT], "duplicates": duplicates[:LIMIT],
    }


def broken_links(words, expressions):
    """[{id, target, missing: [« pinyin hanzi → id »]}] : les liens de
    components vers un mot absent de wordCorpus."""
    out = []
    for item_id, payload in expressions.items():
        missing = [f"{k} → {v}" for k, v in sorted((payload.get("components") or {}).items()) if v not in words]
        if missing:
            out.append({**_brief(item_id, payload), "missing": missing})
    return sorted(out, key=lambda r: r["target"])


def diff_corpora(old_words, old_expressions, new_words, new_expressions):
    old_words, old_expressions = old_words or {}, old_expressions or {}
    new_words, new_expressions = new_words or {}, new_expressions or {}
    links = broken_links(new_words, new_expressions)
    before = {(r["id"], m) for r in broken_links(old_words, old_expressions) for m in r["missing"]}
    for r in links:
        r["new"] = any((r["id"], m) not in before for m in r["missing"])
    return {
        "words": _diff_kind("word", old_words, new_words),
        "expressions": _diff_kind("expression", old_expressions, new_expressions),
        "broken_links": links[:LIMIT],
        "broken_links_count": len(links),
    }


def site_impact(words, expressions):
    """Ce que l'import de ces corpus ferait aux données du site gardées
    d'un import à l'autre (indexées par identifiant plateforme)."""
    from .management.commands.platform_to_vercel import Command
    from .models import ExpressionNote, LexiconAddition, WordNote

    corpus = {"word": words or {}, "expression": expressions or {}}
    orphaned = [(t, pid) for _m, _id, t, pid in Command.lexicon_targets() if pid and pid not in corpus[t]]
    notes = [pid for pid in ExpressionNote.objects.values_list("platform_id", flat=True) if pid not in corpus["expression"]]
    word_notes = [pid for pid in WordNote.objects.values_list("platform_id", flat=True) if pid not in corpus["word"]]
    # Comme relink_additions, sans rien enregistrer.
    found = {}
    for kind, items in corpus.items():
        for item_id, payload in items.items():
            found.setdefault((kind,) + content_key(payload), []).append(item_id)
    taken = set(LexiconAddition.objects.values_list("platform_id", flat=True))
    on_platform, relinked, ambiguous = 0, [], []
    for a in LexiconAddition.objects.filter(status=LexiconAddition.STATUS_VALIDATED):
        if a.platform_id in corpus[a.kind]:
            on_platform += 1
            continue
        ids = found.get((a.kind, safe_stem(a.hanzi), safe_stem(a.pinyin).lower()), [])
        label = f"{a.hanzi} {a.pinyin}".strip()
        if len(ids) == 1 and ids[0] not in taken:
            relinked.append({"label": label, "id": ids[0]})
        elif ids:
            ambiguous.append({"label": label, "ids": ids})
    return {
        "orphaned_remarks": len(orphaned),
        "orphaned_notes": len(notes) + len(word_notes),
        "additions_on_platform": on_platform,
        "additions_relinked": relinked[:LIMIT],
        "additions_ambiguous": ambiguous[:LIMIT],
    }


def last_import_diff():
    """(diff des deux derniers instantanés, leurs dates) ; diff None s'il y
    en a moins de deux."""
    from .models import Traces

    rows = list(Traces.objects.exclude(platform_data__isnull=True).order_by("-timestamp", "-id")
                .values_list("id", "timestamp")[:2])
    if len(rows) < 2:
        return None, [r[1].isoformat() for r in rows]
    from .views import get_latest_platform_snapshot

    latest = get_latest_platform_snapshot()
    new, old = ((latest.platform_data if latest and latest.id == r[0]
                 else Traces.objects.only("platform_data").get(id=r[0]).platform_data) or {} for r in rows)
    diff = diff_corpora(old.get("words"), old.get("expressions"), new.get("words"), new.get("expressions"))
    diff["sources"] = [old.get("corpus_dir", ""), new.get("corpus_dir", "")]
    return diff, [rows[1][1].isoformat(), rows[0][1].isoformat()]


@owner_required
def api_last_import(request):
    """GET /api/plateforme/diff : ce qu'a apporté le dernier import."""
    diff, dates = last_import_diff()
    return JsonResponse({"diff": diff, "dates": dates}, json_dumps_params={"ensure_ascii": False})
