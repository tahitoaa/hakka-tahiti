"""The "Mots à enregistrer" page: what is still to record --
- words: lexicon words with no audio on the platform (latest platform
  snapshot, the same source as the "Analyse du lexique" page) and validated
  word additions not on the platform yet; each with an expression it
  appears in, when there is one, to record it in context;
- expressions: the same, for expressions;
- covered: the words with no audio that read exactly like a platform word
  that has one (same pinyin, tone included: chon1 / chon1): nothing to
  record, the zip for e-reo takes that audio (platform_package), flagged.
Each with the file name the platform export expects: digit-tone pinyin for
a word ("on1lok6.wav"), the hanzi for an expression ("我爱屋家.wav"),
with no sign at all (see audio_names)."""
import json
import re

from django.contrib.auth.views import redirect_to_login
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_POST

from .audio_names import audio_key, homophone_label, homophones_with_audio, wav_name
from .models import Expression, LexiconAddition, RecordedItem, Word


SYLLABLE_RE = re.compile(r"[a-zA-Züāáǎàēéěèīíǐìōóǒòūúǔù'’]+[0-8¹²³⁴⁵⁶⁷⁸]?")
HAN_RE = re.compile(r"[㐀-鿿豈-﫿𠀀-𯿿]")
TO_SUPERSCRIPT = str.maketrans("12345678", "¹²³⁴⁵⁶⁷⁸")


def furigana(hanzi, pinyin):
    """[(character, its syllable)] to show the reading above each
    character; one pair for the whole expression when the syllables and
    the characters don't line up one to one."""
    chars = HAN_RE.findall(hanzi or "")
    syllables = [s.translate(TO_SUPERSCRIPT) for s in SYLLABLE_RE.findall(pinyin or "")]
    if chars and len(chars) == len(syllables):
        return list(zip(chars, syllables))
    return [("".join(chars) or hanzi, (pinyin or "").translate(TO_SUPERSCRIPT))]


def _example_from_lexicon(hanzi, expressions):
    """The first lexicon expression with `hanzi` as one of its words."""
    for e in expressions:
        if hanzi in (e.text or "").split():
            return {"target": f"{e.rendering or ''}".strip() or e.text, "french": e.french}
    return None


def to_record():
    """(words, expressions, covered, snapshot date or None)."""
    from .views import get_latest_platform_snapshot, split_target

    snapshot = get_latest_platform_snapshot()
    data = (snapshot.platform_data or {}) if snapshot else {}
    platform_words = data.get("words", {}) or {}
    platform_expressions = data.get("expressions", {}) or {}
    word_themes = dict(Word.objects.exclude(platform_id=None).values_list("platform_id", "category"))
    expr_themes = dict(Expression.objects.exclude(platform_id=None).values_list("platform_id", "category"))
    lexicon_expressions = list(Expression.objects.only("text", "rendering", "french"))
    # Les ajouts validés, y compris ceux que la plateforme a reçus : ils
    # gardent leur place (ordre de validation) avant comme après l'import.
    validated = {a.platform_id: a for a in LexiconAddition.objects.filter(status=LexiconAddition.STATUS_VALIDATED)}

    def order(a, theme, reading):
        """Clé de tri stable : d'abord les entrées du lexique sans audio (par
        thème), puis les ajouts dans l'ordre de leur validation -- un nouvel
        ajout validé vient à la fin, sans déplacer les autres."""
        if a is None:
            return (0, theme.lower(), reading, 0)
        when = a.validated_at or a.created_at
        return (1, when.isoformat() if when else "", "", a.id)

    def example(payload):
        for expr_id in payload.get("in_expression") or []:
            tr = (platform_expressions.get(expr_id) or {}).get("translations", {}) or {}
            if tr.get("target"):
                return {"target": tr["target"], "french": tr.get("primary", "")}
        return None

    words = []
    for platform_id, payload in platform_words.items():
        if payload.get("audio"):
            continue
        tr = payload.get("translations", {}) or {}
        pinyin, hanzi = split_target(tr.get("target", ""))
        a = validated.get(platform_id)
        theme = word_themes.get(platform_id) or (a.themes if a else "")
        words.append({"hanzi": hanzi, "pinyin": pinyin, "french": tr.get("primary", ""),
                      "theme": theme, "filename": wav_name(pinyin), "origin": "Ajout validé" if a else "Lexique",
                      "example": example(payload) or _example_from_lexicon(hanzi, lexicon_expressions),
                      "_order": order(a, theme, pinyin)})
    expressions = []
    for platform_id, payload in platform_expressions.items():
        if payload.get("audio"):
            continue
        tr = payload.get("translations", {}) or {}
        pinyin, hanzi = split_target(tr.get("target", ""))
        a = validated.get(platform_id)
        theme = expr_themes.get(platform_id) or (a.themes if a else "")
        expressions.append({"hanzi": hanzi, "pinyin": pinyin, "french": tr.get("primary", ""),
                            "furigana": furigana(hanzi, pinyin), "theme": theme,
                            "filename": wav_name(hanzi), "origin": "Ajout validé" if a else "Lexique",
                            "_order": order(a, theme, hanzi)})
    # Validated additions the platform doesn't have yet: one it received (last
    # import, the lexicon rebuilt from it) is in the lexicon, not to record.
    from .additions import on_platform_ids

    in_lexicon = on_platform_ids()
    for a in validated.values():
        if a.platform_id in platform_words or a.platform_id in platform_expressions or a.platform_id in in_lexicon:
            continue
        hanzi = "".join(a.hanzi.split())
        if a.kind == LexiconAddition.KIND_WORD:
            words.append({"hanzi": hanzi, "pinyin": "".join(a.pinyin.split()), "french": a.french, "theme": a.themes,
                          "filename": wav_name(a.pinyin), "origin": "Ajout validé",
                          "example": _example_from_lexicon(hanzi, lexicon_expressions), "_order": order(a, "", "")})
        else:
            expressions.append({"hanzi": a.hanzi, "pinyin": a.pinyin, "french": a.french, "theme": a.themes,
                                "furigana": furigana(a.hanzi, a.pinyin),
                                "filename": wav_name(hanzi), "origin": "Ajout validé", "_order": order(a, "", "")})
    # A word reading like a platform word that has an audio: covered by it.
    homophones = homophones_with_audio(platform_words)
    covered = []
    for r in words:
        found = homophones.get(audio_key(r["pinyin"]))
        if found:
            covered.append({**r, "homophone": homophone_label(found[1])})
    words = [r for r in words if not homophones.get(audio_key(r["pinyin"]))]
    # Priority 1: the lexicon's own entries with no audio, by theme; then the
    # validated additions, in the order they were validated (order()).
    for rows in (words, expressions, covered):
        rows.sort(key=lambda r: r["_order"])
        for r in rows:
            r.pop("_order", None)
    return words, expressions, covered, (snapshot.timestamp if snapshot else None)


def page(request):
    """Logged-in members (readers included: they may be the ones recording)."""
    if not request.user.is_authenticated:
        return redirect_to_login(request.get_full_path())
    words, expressions, covered, snapshot_date = to_record()
    # Coché « enregistré » (RecordedItem) : hors de la liste à enregistrer,
    # dans « Enregistrés », dans l'ordre de la prise ; un élément qui n'est
    # plus à enregistrer (son audio est sur la plateforme) n'y est plus.
    recorded = [_recorded_json(r) for r in RecordedItem.objects.select_related("recorded_by")]
    return render(request, "hakkadbapp/recordings.html", {
        "title": "Mots à enregistrer", "page": "recordings", "words": words, "expressions": expressions,
        "covered": covered, "recorded": recorded, "snapshot_date": snapshot_date,
        "themes": sorted({r["theme"] for r in words + expressions if r["theme"]}, key=str.lower),
        "added": sum(1 for r in words + expressions if r["origin"] != "Lexique"),
    })


def _recorded_json(r):
    who = r.recorded_by
    return {"kind": r.kind, "filename": r.filename, "at": r.recorded_at.isoformat(),
            "by": (who.get_full_name() or who.username) if who else ""}


@require_POST
def api_recorded(request):
    """POST {kind: word|expression, filename, hanzi, pinyin, french, done: bool} :
    coché « enregistré » (à la fin de la liste), ou décoché. Tout membre
    connecté : c'est peut-être lui qui enregistre."""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    try:
        data = json.loads(request.body or b"{}")
    except ValueError:
        return JsonResponse({"error": "Requête illisible."}, status=400)
    kind, filename = data.get("kind"), str(data.get("filename") or "").strip()[:255]
    if kind not in ("word", "expression") or not filename:
        return JsonResponse({"error": "Élément invalide."}, status=400)
    if not data.get("done"):
        RecordedItem.objects.filter(kind=kind, filename=filename).delete()
        return JsonResponse({"ok": True, "recorded": None})
    item, _ = RecordedItem.objects.get_or_create(kind=kind, filename=filename, defaults={
        "hanzi": str(data.get("hanzi") or "")[:500], "pinyin": str(data.get("pinyin") or "")[:500],
        "french": str(data.get("french") or "")[:500], "recorded_by": request.user})
    return JsonResponse({"ok": True, "recorded": _recorded_json(item)})
