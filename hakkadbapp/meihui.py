"""梅惠客家話詞表 (Meizhou–Huizhou Hakka Wordlist): its words, for the
Dictionnaires (⚡ recherche rapide) and 🔎 Rechercher. Members only, cited with
its source (the dataset's licence isn't checked yet).

    GET /api/meihui?q=屋   -> {"credit", "words": [{forms, readings, wenfa, mandarin, kinds, note, common, row}], "count"}

The words come from private_data/meihui_words.json (manage.py build_dict_index
meihui, from the CSV). A form is matched by its characters (simplified or
traditional), its reading (as written, or read in Wenfa) or its Mandarin sense.
"""
import json
import re

from django.http import JsonResponse
from django.views.decorators.http import require_GET

from . import romanization
from .pronunciation_sources import PRIVATE_DIR, _s2t, _t2s

FILE = PRIVATE_DIR / "meihui_words.json"
NAME = "梅惠客家話詞表"
CREDIT = (f"Source : {NAME} (Meizhou–Huizhou Hakka Wordlist: A Chinese Dialect Vocabulary Dataset) — "
          "cité à titre de référence ; licence du jeu de données à vérifier.")
LIMIT = 40
SYLLABLE = re.compile(r"([a-z]+)([0-9]*)")
HAN = re.compile(r"[\u3400-\u9fff\uf900-\ufaff\U00020000-\U0003134f]")
_cache = {}


def _key(text):
    return re.sub(r"[^a-z]", "", (text or "").lower())


def wenfa(reading):
    """A reading as written in the list ("vug5 ha1") -> its Wenfa spelling
    ("wuk5 ha1"), through the "meihui" system of romanization.json; a syllable
    the system can't read stays as it is."""
    out = []
    for syllable in reading.split():
        m = SYLLABLE.fullmatch(syllable)
        found = romanization.source_to_stored(m.group(1), m.group(2) or None, "meihui", attested=False) if m else []
        if found:
            initial, final, tones = found[0]
            out.append(initial + final + (m.group(2) if tones else ""))
        else:
            out.append(syllable)
    return " ".join(out)


def words():
    """The list, loaded once per server instance (reloaded when the file changes),
    each word with its simplified forms and reading keys for the search."""
    if not FILE.exists():
        return []
    stamp = FILE.stat().st_mtime_ns
    if _cache.get("stamp") != stamp:
        data = json.loads(FILE.read_text(encoding="utf-8"))["words"]
        for k, w in enumerate(data, 1):
            w["row"] = k
            w["simp"] = [_t2s.convert("".join(HAN.findall(f))) for f in w["h"]]
            w["w"] = [wenfa(p) for p in w["p"]]
            w["keys"] = {_key(p) for p in w["p"] + w["w"] if p}
            w["msimp"] = _t2s.convert(w["m"])
        _cache.update(stamp=stamp, words=data)
    return _cache["words"]


def score(w, forms, reading, han):
    """3 = the same word, 2 = it starts with the query, 1 = it contains it / its
    Mandarin sense does; 0 = no match."""
    best = 0
    if han:
        for f in w["simp"]:
            if f in forms:
                return 3
            if any(f.startswith(q) for q in forms):
                best = max(best, 2)
            elif any(q in f for q in forms):
                best = max(best, 1)
        if not best and any(q in w["msimp"].split("/") for q in forms):
            best = 2
        elif not best and any(q in w["msimp"] for q in forms):
            best = 1
    elif reading:
        for k in w["keys"]:
            if k == reading:
                return 3
            if k.startswith(reading):
                best = max(best, 2)
    return best


def search(text, limit=LIMIT):
    """[(score, word)], best first, then shortest."""
    text = (text or "").strip()
    han = "".join(HAN.findall(text))
    forms = {_t2s.convert(han), han, _s2t.convert(han)} - {""} if han else set()
    reading = "" if han else _key(text)
    if not forms and len(reading) < 2:
        return []
    found = [(s, w) for w in words() if (s := score(w, forms, reading, bool(han)))]
    found.sort(key=lambda pair: (-pair[0], len(pair[1]["simp"][0] if pair[1]["simp"] else ""), pair[1]["row"]))
    return found[:limit]


def as_json(w):
    return {"forms": w["h"], "readings": w["p"], "wenfa": w["w"], "mandarin": w["m"], "kinds": w["c"],
            "note": w["n"], "common": w["t"], "row": w["row"]}


@require_GET
def api_lookup(request):
    if not request.user.is_authenticated:
        return JsonResponse({"error": f"{NAME} : réservé aux membres connectés."}, status=403)
    found = search(request.GET.get("q", ""))
    response = JsonResponse({"credit": CREDIT, "name": NAME, "count": len(found),
                             "words": [as_json(w) for _s, w in found]}, json_dumps_params={"ensure_ascii": False})
    response["Cache-Control"] = "private, max-age=600"
    return response


def search_items(text):
    """Les mots pour 🔎 Rechercher (search_sources)."""
    return [{"hanzi": " / ".join(w["h"]), "pinyin": " / ".join(w["p"]),
             "detail": " · ".join(x for x in (f"普通話 {w['m']}" if w["m"] else "", "/".join(w["c"]),
                                             f"Wenfa ≈ {' / '.join(w['w'])}" if w["w"] != w["p"] else "") if x)}
            for _s, w in search(text, limit=200)]
