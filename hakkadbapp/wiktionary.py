"""Wiktionary (anglais) : les entrées chinoises qui ont une prononciation hakka,
pour les Dictionnaires (⚡ recherche rapide, colonne des lectures) et 🔎 Rechercher.

    GET /api/wiktionary?q=屋   -> {"credit", "licence", "count", "words": [...]}
        chaque mot : word, simp, trad, url (sa page sur en.wiktionary.org), pos,
        glosses (anglais), meixian [{p, wenfa}], sixian [{d, s, p}], row

Les données : private_data/wiktionary_words.json (manage.py fetch_wiktionary puis
build_dict_index wiktionary), extraites par Wiktextract (kaikki.org). Licence
CC BY-SA 4.0 : public, mais toujours cité avec sa source et un lien vers la page ;
ses définitions ne se recopient pas dans le lexique (partage à l'identique).
Lectures de Meixian en romanisation du Guangdong, lue comme le 梅惠 (système
"meihui" de romanization.json) pour l'approcher en Wenfa.
"""
import json
import re
import unicodedata
from urllib.parse import quote

from django.http import JsonResponse
from django.views.decorators.http import require_GET

from .meihui import HAN, wenfa
from .pronunciation_sources import PRIVATE_DIR, _s2t, _t2s

FILE = PRIVATE_DIR / "wiktionary_words.json"
NAME = "Wiktionary"
SITE = "https://en.wiktionary.org/wiki/"
LICENCE = "CC BY-SA 4.0"
LICENCE_URL = "https://creativecommons.org/licenses/by-sa/4.0/deed.fr"
CREDIT = (f"Source : Wiktionary (en.wiktionary.org), contributeurs du Wiktionnaire anglais, licence {LICENCE} ; "
          "extraction Wiktextract (kaikki.org). Ne pas recopier ses définitions dans le lexique : les reformuler.")
DIALECTS = {"meixian": "Meixian", "sixian": "Sixian", "hailu": "Hailu", "dabu": "Dabu", "raoping": "Raoping",
            "zhao'an": "Zhao'an"}
SYSTEMS = {"gd": "romanisation du Guangdong", "pfs": "Pha̍k-fa-sṳ", "hrs": "Hakka Romanization System"}
POS = {"character": "caractère", "noun": "nom", "verb": "verbe", "adj": "adjectif", "adv": "adverbe",
       "name": "nom propre", "phrase": "locution", "proverb": "proverbe", "idiom": "expression figée",
       "classifier": "classificateur", "num": "numéral", "pron": "pronom", "particle": "particule",
       "intj": "interjection", "prep": "préposition", "conj": "conjonction", "suffix": "suffixe", "prefix": "préfixe",
       "soft-redirect": "renvoi"}
SUPER = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789")
LIMIT = 40
_cache = {}


def _key(text):
    """A reading reduced to its letters: "vug⁵" -> "vug", "vu̍k" -> "vuk", "ṳ" -> "u"."""
    plain = unicodedata.normalize("NFD", (text or "").lower())
    return re.sub(r"[^a-z]", "", plain)


def meixian(w):
    """The entry's Meixian readings, digits for tones: ["vug5", "vug5 ka1"]."""
    out = []
    for s in w["h"]:
        if s["s"] == "gd":
            out += [r.strip() for r in re.split(r"[,/;]", s["p"].translate(SUPER).lower()) if r.strip()]
    return list(dict.fromkeys(out))


def words():
    """The entries, loaded once per server instance (reloaded when the file changes)."""
    if not FILE.exists():
        return []
    stamp = FILE.stat().st_mtime_ns
    if _cache.get("stamp") != stamp:
        data = json.loads(FILE.read_text(encoding="utf-8"))["words"]
        for k, w in enumerate(data, 1):
            han = "".join(HAN.findall(w["w"]))
            w["row"] = k
            w["simp"], w["trad"] = _t2s.convert(han), _s2t.convert(han)
            w["mx"] = meixian(w)
            w["wf"] = [wenfa(r) for r in w["mx"]]
            w["keys"] = {_key(r) for r in w["mx"] + w["wf"] + [s["p"] for s in w["h"]]} - {""}
            w["en"] = " ".join(w["g"]).lower()
        _cache.update(stamp=stamp, words=data)
    return _cache["words"]


def score(w, forms, reading, sense):
    """3 = the same word, 2 = it starts with the query, 1 = it contains it; 0 = no match."""
    if forms:
        f = w["simp"]
        if not f:
            return 0
        if f in forms or w["trad"] in forms:
            return 3
        if any(f.startswith(q) for q in forms):
            return 2
        return 1 if any(q in f for q in forms) else 0
    best = 0
    for k in w["keys"]:
        if k == reading:
            return 3
        if len(reading) >= 2 and k.startswith(reading):
            best = 2
    if not best and sense and re.search(rf"\b{re.escape(sense)}\b", w["en"]):
        best = 1
    return best


def search(text, limit=LIMIT):
    """[(score, word)], best first, then shortest."""
    text = (text or "").strip()
    han = "".join(HAN.findall(text))
    forms = {_t2s.convert(han), han, _s2t.convert(han)} - {""} if han else set()
    reading = "" if han else _key(text)
    sense = "" if han else text.lower()
    if not forms and len(reading) < 2:
        return []
    found = [(s, w) for w in words() if (s := score(w, forms, reading, sense))]
    found.sort(key=lambda pair: (-pair[0], len(pair[1]["simp"]), pair[1]["row"]))
    return found[:limit]


def as_json(w):
    return {"word": w["w"], "simp": w["simp"], "trad": w["trad"] if w["trad"] != w["simp"] else "",
            "url": SITE + quote(w["w"]), "row": w["row"],
            "pos": [{"en": p, "fr": POS.get(p, p)} for p in w["pos"]],
            "glosses": w["g"],
            "meixian": [{"p": r, "wenfa": wf if wf != r else ""} for r, wf in zip(w["mx"], w["wf"])],
            "others": others(w)}


def others(w):
    """The non-Meixian readings: Pha̍k-fa-sṳ, or the Hakka Romanization System (its « ^ »
    dropped) for a dialect that has no Pha̍k-fa-sṳ reading (Hailu)."""
    pfs = {s["d"] for s in w["h"] if s["s"] == "pfs"}
    return [{"dialect": DIALECTS.get(s["d"], s["d"]), "system": SYSTEMS.get(s["s"], s["s"]), "p": s["p"].replace("^", "")}
            for s in w["h"] if s["s"] == "pfs" or (s["s"] == "hrs" and s["d"] not in pfs)]


def payload(text):
    found = [as_json(w) for _s, w in search(text)]
    return {"credit": CREDIT, "name": NAME, "licence": LICENCE, "licence_url": LICENCE_URL,
            "count": len(found), "words": found}


@require_GET
def api_lookup(request):
    response = JsonResponse(payload(request.GET.get("q", "")), json_dumps_params={"ensure_ascii": False})
    response["Cache-Control"] = "public, max-age=3600"
    return response


def search_items(text):
    """Les mots pour 🔎 Rechercher (search_sources)."""
    out = []
    for _s, w in search(text, limit=200):
        j = as_json(w)
        readings = [r["p"] for r in j["meixian"]] + [f"{o['p']} ({o['dialect']})" for o in j["others"]]
        out.append({"hanzi": j["simp"] + (f" ({j['trad']})" if j["trad"] else ""),
                    "pinyin": " / ".join(readings),
                    "english": " ; ".join(j["glosses"][:3]),
                    "link": j["url"],
                    "detail": " · ".join(x for x in (
                        ", ".join(p["fr"] for p in j["pos"]),
                        f"Wenfa ≈ {' / '.join(r['wenfa'] for r in j['meixian'] if r['wenfa'])}"
                        if any(r["wenfa"] for r in j["meixian"]) else "") if x)})
    return out
