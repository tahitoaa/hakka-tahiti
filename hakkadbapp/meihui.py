"""梅惠客家話詞表 (Meizhou–Huizhou Hakka Wordlist): its words, for the
Dictionnaires (⚡ recherche rapide) and 🔎 Rechercher. Members only, cited with
its source (the dataset's licence isn't checked yet).

    GET  /api/meihui?q=屋              -> {"credit", "words": [...], "count", "untranslated"}
         each word: forms [{simp, trad}], readings, wenfa, mandarin [senses], kinds [{zh, fr}],
         note, common, row, fr / note_fr (the AI's French, once asked), lexicon
         (the lexicon's French for that word) and licence (⚠ when it repeats the source)
    POST /api/meihui/traduction {q}   -> translates (AI, editors) the words of that search
         not yet in French, a batch at a time; kept (SourceTranslation)

The words come from private_data/meihui_words.json (manage.py build_dict_index
meihui, from the CSV). A form is matched by its characters (simplified or
traditional), its reading (as written, or read in Wenfa) or its Mandarin sense.
"""
import json
import re

from django.http import JsonResponse
from django.views.decorators.http import require_GET, require_POST

from . import romanization
from .permissions import editor_required
from .pronunciation_sources import PRIVATE_DIR, _s2t, _t2s

FILE = PRIVATE_DIR / "meihui_words.json"
NAME = "梅惠客家話詞表"
TITLE = "Meizhou–Huizhou Hakka Wordlist: A Chinese Dialect Vocabulary Dataset"
CREDIT = (f"Source : {NAME} ({TITLE}) — cité à titre de référence, avec sa source ; licence du jeu de données "
          "à vérifier. Ne pas recopier ses définitions dans le lexique : les reformuler.")
TRANSLATE_BATCH = 30

# 詞類 of the list, in French.
KINDS = {
    "名詞": "nom", "動詞": "verbe", "形容詞": "adjectif", "副詞": "adverbe", "虛詞": "mot grammatical",
    "量詞": "classificateur", "量詞搭配": "classificateur (emploi)", "代詞": "pronom", "數詞": "numéral",
    "短語": "locution", "俗語": "dicton", "器物": "objet", "物品": "objet", "人": "personne", "食物": "nourriture",
    "身體": "corps", "動物": "animal", "植物": "plante", "空間": "lieu", "時間": "temps", "自然": "nature",
    "文化": "culture", "真菌": "champignon", "地名": "toponyme", "詈詞": "injure", "底層": "substrat ancien",
    "替字": "caractère de substitution", "象聲": "onomatopée", "合音": "contraction", "L音節詞": "mot en l-",
}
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


def _note(w):
    """The note, without the bare « ［名詞］ » the list puts before most of them."""
    return re.sub(r"^［[^］]*］\s*", "", w["n"]).strip()


def as_json(w, french=None, lexicon=None):
    """A word for the page. `french`: its SourceTranslation, if any; `lexicon`:
    {simplified word: [French]} of the lexicon, to show and to check."""
    from . import licence

    fr = french.french if french else ""
    lex = []
    for simp in dict.fromkeys(w["simp"]):
        lex += [f for f in (lexicon or {}).get(simp, []) if f]
    warn = ""
    if fr:
        for f in lex:
            if licence.similarity(f, fr) >= licence.THRESHOLD and len(licence.normalize(f).split()) >= licence.MIN_WORDS:
                warn = (f"La définition du lexique « {f[:80]} » est trop proche de celle de {NAME} (ouvrage sous licence) : "
                        "reformulez-la.")
                break
    return {"forms": [{"simp": _t2s.convert(f), "trad": _s2t.convert(f) if _s2t.convert(f) != _t2s.convert(f) else ""}
                      for f in w["h"]],
            "readings": w["p"], "wenfa": w["w"],
            "mandarin": [m.strip() for m in w["m"].split("/") if m.strip()],
            "kinds": [{"zh": k, "fr": KINDS.get(k, "")} for k in w["c"]],
            "note": _note(w), "common": w["t"], "row": w["row"],
            "fr": fr, "note_fr": french.note if french else "", "lexicon": lex[:3], "licence": warn}


def _lexicon_french():
    """{simplified word: [French definitions]} of the lexicon (Rechercher's cache)."""
    from .search_sources import lexicon

    out = {}
    for e in lexicon()["words"]:
        out.setdefault(_t2s.convert(e["hanzi"]), []).append(e["french"])
    return out


def payload(text):
    from .models import SourceTranslation

    found = [w for _s, w in search(text)]
    done = {t.key: t for t in SourceTranslation.objects.filter(source="meihui", key__in=[str(w["row"]) for w in found])}
    lexicon = _lexicon_french()
    words = [as_json(w, done.get(str(w["row"])), lexicon) for w in found]
    return {"credit": CREDIT, "name": NAME, "title": TITLE, "count": len(words), "words": words,
            "untranslated": sum(1 for w in words if not w["fr"])}


TRANSLATE_SYSTEM = f"""You translate into French the entries of {NAME} ({TITLE}), a list of Hakka words
(Meizhou–Huizhou) defined in Mandarin, for French-speaking editors of a Hakka lexicon (Tahiti).

Each item: "hakka" (the Hakka word, sometimes with variants separated by /), "mandarin" (its sense,
given as Mandarin words separated by /) and "note" (optional: grammar, usage, examples written
« Hakka sentence——Mandarin translation », quotations of old dictionaries).
- "fr": the meaning of the Hakka word in French, short (a few words; several senses separated by « ; »).
  Base it on the Mandarin sense; don't explain the Mandarin words.
- "note_fr": the note in French, faithful and concise; keep the Hakka of an example in characters and
  give its French: « 雨𤄔𤄔滾，吂出去了。 — Il pleut à verse, ne sors pas encore. » Keep quoted works
  as titles (《集韻》). Empty when there is no note.
Answer every id."""


def _translate_schema():
    return {"type": "object", "additionalProperties": False, "required": ["items"], "properties": {"items": {
        "type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["id", "fr", "note_fr"],
                                   "properties": {"id": {"type": "integer"}, "fr": {"type": "string"},
                                                  "note_fr": {"type": "string"}}}}}}


def translate(text, user=None, batch=TRANSLATE_BATCH):
    """Translates the next batch of the words found for `text` (AI), keeps them."""
    from .assistant import _call
    from .models import SourceTranslation
    from . import licence

    found = [w for _s, w in search(text)]
    done = set(SourceTranslation.objects.filter(source="meihui", key__in=[str(w["row"]) for w in found])
               .values_list("key", flat=True))
    todo = [w for w in found if str(w["row"]) not in done][:batch]
    if todo:
        lines = "\n".join(json.dumps({"id": i, "hakka": " / ".join(w["h"]), "mandarin": w["m"], "note": _note(w)[:800]},
                                     ensure_ascii=False) for i, w in enumerate(todo))
        answer = _call(TRANSLATE_SYSTEM, lines, _translate_schema(), max_tokens=12000)
        for item in answer.get("items", []):
            i = item.get("id")
            if not isinstance(i, int) or not 0 <= i < len(todo) or not str(item.get("fr", "")).strip():
                continue
            SourceTranslation.objects.update_or_create(
                source="meihui", key=str(todo[i]["row"]),
                defaults={"french": str(item["fr"]).strip()[:400], "note": str(item.get("note_fr", "")).strip()[:2000],
                          "created_by": user if user and user.is_authenticated else None})
        licence.forget()
    return payload(text)


@require_POST
@editor_required
def api_translate(request):
    from .assistant import AssistantError

    try:
        body = json.loads(request.body.decode("utf-8") or "{}")
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JsonResponse({"error": "JSON invalide."}, status=400)
    try:
        return JsonResponse(translate(str(body.get("q", ""))[:40], request.user), json_dumps_params={"ensure_ascii": False})
    except AssistantError as err:
        return JsonResponse({"error": str(err)}, status=503)


@require_GET
def api_lookup(request):
    if not request.user.is_authenticated:
        return JsonResponse({"error": f"{NAME} : réservé aux membres connectés."}, status=403)
    response = JsonResponse(payload(request.GET.get("q", "")), json_dumps_params={"ensure_ascii": False})
    response["Cache-Control"] = "private, no-cache"
    return response


def search_items(text):
    """Les mots pour 🔎 Rechercher (search_sources) : forme simplifiée (traditionnelle), français de l'IA."""
    from .models import SourceTranslation

    found = [w for _s, w in search(text, limit=200)]
    fr = dict(SourceTranslation.objects.filter(source="meihui", key__in=[str(w["row"]) for w in found])
              .values_list("key", "french"))
    out = []
    for w in found:
        forms = []
        for f in w["h"]:
            simp, trad = _t2s.convert(f), _s2t.convert(f)
            forms.append(simp + (f" ({trad})" if trad != simp else ""))
        out.append({"hanzi": " / ".join(forms), "pinyin": " / ".join(w["p"]),
                    "french": (fr.get(str(w["row"])) or "") and f"{fr[str(w['row'])]} (IA)",
                    "detail": " · ".join(x for x in (f"普通話 : {w['m']}" if w["m"] else "",
                                                     ", ".join(KINDS.get(k, k) for k in w["c"]),
                                                     f"Wenfa ≈ {' / '.join(w['w'])}" if w["w"] != w["p"] else "",
                                                     f"ligne {w['row']}") if x)})
    return out
