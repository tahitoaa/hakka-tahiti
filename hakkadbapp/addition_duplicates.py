"""Possible duplicates of the additions on their way (Suivi): for each one,
the lexicon words and expressions and the other additions that share its
hakka (same characters), its pinyin, a sense of its French or a sense of
its English. Shown in the Suivi table, its slideshow and its « Doublons »
filter (addition_duplicates.js).

No AI: plain normalised comparisons (characters simplified, pinyin without
spaces or superscripts, senses without articles or brackets).

Each match gets a relation (classify), most serious first:
  "exact"       same characters, same pinyin (and a sense in common, or no
                sense to compare): the same entry.
  "translation" same characters, same pinyin, no sense in common: the same
                hakka word translated otherwise (French synonym, or another
                sense of the word).
  "reading"     same characters, another pinyin: another reading, or a
                wrong tone.
  "spelling"    same pinyin, a sense in common, other characters: the same
                word written otherwise.
  "synonym"     a French sense in common, other characters and pinyin:
                a hakka synonym.
  "homophone"   same pinyin (two syllables or more), other characters and
                meaning. A one-syllable pinyin alone is not reported:
                homophones are the rule, not a duplicate.
  "sense_en"    an English sense in common only.
An addition the platform received (its platform_id is in the lexicon: the
« Sur e-reo » step) is its lexicon entry now: neither reported nor compared
with. A validated addition whose exact duplicate is a lexicon entry it was
never linked to can be linked to it (lexicon_twins, relink_to_lexicon):
it moves from « Validés » to « Sur e-reo ».
Levels (colours): "exact"; "strong" (translation, reading, spelling);
"weak" (synonym, homophone, sense_en). An addition takes the relation and
level of its most serious match."""
import re
from collections import defaultdict

from django.db.models import Prefetch
from django.db import transaction
from django.http import JsonResponse
from django.views.decorators.gzip import gzip_page
from django.views.decorators.http import require_POST

from .models import Expression, LexiconAddition, Word, WordPronunciation, to_simp
from .permissions import editor_required, is_editor, is_validator
from .text_to_words import split_rendering

SCOPE = (LexiconAddition.STATUS_DRAFT, LexiconAddition.STATUS_REVIEW, LexiconAddition.STATUS_VALIDATED)
MAX_MATCHES = 8
SUPERSCRIPTS = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789")
TEXT_BLOCK = re.compile(r"«[^»]*»?")
FR_ARTICLES = re.compile(r"^(?:le |la |les |l'|l’|un |une |des |du |de la |se |s'|s’)")
EN_ARTICLES = re.compile(r"^(?:to |a |an |the )")


def _is_han(c):
    return "㐀" <= c <= "鿿" or "\U00020000" <= c <= "\U0002ffff" or "豈" <= c <= "﫿"


def hanzi_key(text):
    """The characters alone, simplified: « 屋家 », « 若 爸爸:père 在 » -> 若爸爸在."""
    text = re.sub(r":\S*", "", TEXT_BLOCK.sub(" ", text or ""))
    return to_simp("".join(c for c in text if _is_han(c)))


def pinyin_key(text):
    """« wuk⁵ ga¹ », « wuk5 ga1 » -> wuk5ga1; the number of syllables."""
    text = TEXT_BLOCK.sub(" ", (text or "").lower()).translate(SUPERSCRIPTS)
    key = re.sub(r"[^a-zü0-9_]", "", text)
    return key, len(re.findall(r"[a-zü]+[0-9_]?", text))


def senses(text, articles):
    """« la maison, le foyer (familial) » -> {"maison", "foyer"}."""
    text = re.sub(r"\([^)]*\)|\[[^]]*\]", " ", (text or "").lower())
    out = set()
    for part in re.split(r"[,;/|]| ou | or ", text):
        part = articles.sub("", " ".join(part.replace("…", " ").split()).strip(" .!?"))
        if len(part) > 1:
            out.add(part)
    return out


RELATIONS = ("exact", "translation", "reading", "spelling", "synonym", "homophone", "sense_en")
LEVELS = {"exact": "exact", "translation": "strong", "reading": "strong", "spelling": "strong",
          "synonym": "weak", "homophone": "weak", "sense_en": "weak"}


def classify(a, b, fields):
    """The relation of b to a (normalised items, see _items) given the fields
    they share; None when not worth reporting."""
    same_sense = "french" in fields or "english" in fields
    comparable = bool((a["_fr"] and b["_fr"]) or (a["_en"] and b["_en"]))
    if "hakka" in fields:
        if "pinyin" not in fields and a["_pinyin"] and b["_pinyin"]:
            return "reading"
        return "exact" if same_sense or not comparable else "translation"
    if "pinyin" in fields:
        if same_sense:
            return "spelling" if a["_hanzi"] and b["_hanzi"] else "exact"
        return "homophone" if a["_syllables"] >= 2 else None
    if "french" in fields:
        return "synonym"
    return "sense_en" if "english" in fields else None


def _items():
    """Everything to compare with: [{type, id, kind, hanzi, pinyin, french, english, status?}]."""
    items = []
    word_prons = WordPronunciation.objects.select_related("pronunciation__initial", "pronunciation__final", "pronunciation__tone")
    for w in Word.objects.prefetch_related(Prefetch("wordpronunciation_set", queryset=word_prons)):
        items.append({"type": "word", "id": w.id, "kind": "word", "hanzi": w.char(), "pinyin": w.pinyin(),
                      "french": w.french or "", "english": w.english or "", "platform_id": w.platform_id})
    for e in Expression.objects.all():
        pinyin, hanzi = split_rendering(e.rendering or "")
        items.append({"type": "expression", "id": e.id, "kind": "expression", "hanzi": hanzi or e.text or "",
                      "pinyin": pinyin, "french": e.french or "", "english": e.english or "", "platform_id": e.platform_id})
    for a in LexiconAddition.objects.all():
        items.append({"type": "addition", "id": a.id, "kind": a.kind, "hanzi": a.hanzi, "pinyin": a.pinyin,
                      "french": a.french, "english": a.english, "status": a.status, "ai_pending": a.ai_pending,
                      "platform_id": a.platform_id})
    # Received by the platform: the addition is its lexicon entry now (« Sur e-reo »).
    in_lexicon = {it["platform_id"] for it in items if it["type"] != "addition" and it["platform_id"]}
    for it in items:
        it["_received"] = it["type"] == "addition" and it["platform_id"] in in_lexicon
        it["_hanzi"] = hanzi_key(it["hanzi"])
        it["_pinyin"], it["_syllables"] = pinyin_key(it["pinyin"])
        it["_fr"] = senses(it["french"], FR_ARTICLES)
        it["_en"] = senses(it["english"], EN_ARTICLES)
    return items


def report():
    """{addition id: {"level", "count", "matches": [{type, id, hanzi, pinyin,
    french, english, status?, fields}]}} for the additions on their way."""
    items = _items()
    index = {"hanzi": defaultdict(list), "pinyin": defaultdict(list), "french": defaultdict(list), "english": defaultdict(list)}
    for k, it in enumerate(items):
        if it["_hanzi"]:
            index["hanzi"][it["_hanzi"]].append(k)
        if it["_pinyin"]:
            index["pinyin"][it["_pinyin"]].append(k)
        for s in it["_fr"]:
            index["french"][(it["kind"], s)].append(k)
        for s in it["_en"]:
            index["english"][(it["kind"], s)].append(k)

    # Déclarées variantes l'une de l'autre (variants.py) : plus des doublons.
    from .variants import groups

    variant_of = groups()
    out = {}
    for k, it in enumerate(items):
        if (it["type"] != "addition" or it["status"] not in SCOPE or it["_received"]
                or (it["ai_pending"] and it["status"] == LexiconAddition.STATUS_DRAFT)):
            continue
        found = defaultdict(set)
        for j in index["hanzi"].get(it["_hanzi"], []) if it["_hanzi"] else []:
            found[j].add("hakka")
        for j in index["pinyin"].get(it["_pinyin"], []) if it["_pinyin"] else []:
            found[j].add("pinyin")
        for s in it["_fr"]:
            for j in index["french"].get((it["kind"], s), []):
                found[j].add("french")
        for s in it["_en"]:
            for j in index["english"].get((it["kind"], s), []):
                found[j].add("english")
        found.pop(k, None)
        matches = []
        for j, fields in found.items():
            other = items[j]
            if other["type"] == "addition" and (other["_received"] or (other.get("ai_pending") and other["status"] == LexiconAddition.STATUS_DRAFT)):
                continue      # received: its lexicon entry is already among the matches
            if other["platform_id"] and other["platform_id"] in variant_of.get(it["platform_id"], ()):
                continue      # a declared variant
            relation = classify(it, other, fields)
            if not relation:
                continue
            matches.append({
                "type": other["type"], "id": other["id"], "platform_id": other["platform_id"],
                "hanzi": other["hanzi"], "pinyin": other["pinyin"],
                "french": other["french"], "english": other["english"], "status": other.get("status", ""),
                "fields": [f for f in ("hakka", "pinyin", "french", "english") if f in fields],
                "relation": relation, "level": LEVELS[relation],
            })
        if not matches:
            continue
        # Most serious first, a lexicon entry before an addition (the addition may be useless), then by how much matches.
        matches.sort(key=lambda m: (RELATIONS.index(m["relation"]), m["type"] == "addition", -len(m["fields"])))
        out[it["id"]] = {"level": matches[0]["level"], "relation": matches[0]["relation"],
                         "count": len(matches), "matches": matches[:MAX_MATCHES]}
    return out


def _fields(a, b):
    fields = set()
    if a["_hanzi"] and a["_hanzi"] == b["_hanzi"]:
        fields.add("hakka")
    if a["_pinyin"] and a["_pinyin"] == b["_pinyin"]:
        fields.add("pinyin")
    if a["_fr"] & b["_fr"]:
        fields.add("french")
    if a["_en"] & b["_en"]:
        fields.add("english")
    return fields


def lexicon_twins():
    """[(addition, lexicon item)] : the validated additions not received yet
    whose exact duplicate (same kind, characters and pinyin, a sense in
    common or none to compare) is one lexicon entry -- only one, and not
    already the platform_id of another addition."""
    items = _items()
    lexicon = defaultdict(list)
    for it in items:
        if it["type"] != "addition" and it["platform_id"] and it["_hanzi"] and it["_pinyin"]:
            lexicon[(it["kind"], it["_hanzi"], it["_pinyin"])].append(it)
    taken = {it["platform_id"] for it in items if it["type"] == "addition" and it["platform_id"]}
    out = []
    for it in items:
        if it["type"] != "addition" or it["status"] != LexiconAddition.STATUS_VALIDATED or it["_received"]:
            continue
        twins = [x for x in lexicon.get((it["kind"], it["_hanzi"], it["_pinyin"]), [])
                 if classify(it, x, _fields(it, x)) == "exact"]
        if len(twins) == 1 and twins[0]["platform_id"] not in taken:
            taken.add(twins[0]["platform_id"])
            out.append((it, twins[0]))
    return out


def relink_to_lexicon(ids=None):
    """Each lexicon twin (lexicon_twins) takes the platform_id of its entry:
    « Sur e-reo », out of « Validés » (and of the next export). `ids`: only
    these additions. Returns the additions linked [(id, platform_id)]."""
    from .variants import rename

    linked = []
    with transaction.atomic():
        for it, twin in lexicon_twins():
            if ids is not None and it["id"] not in ids:
                continue
            LexiconAddition.objects.filter(id=it["id"]).update(platform_id=twin["platform_id"])
            rename(it["platform_id"], twin["platform_id"])
            linked.append((it["id"], twin["platform_id"]))
    return linked


@require_POST
@editor_required
def api_lexicon_twins(request):
    """POST {} : les ajouts validés doublons exacts d'une entrée du lexique
    (sans rien changer) ; {link: [ids]} : les relie à leur entrée (« Sur
    e-reo »). Relier : validateurs seulement."""
    import json
    try:
        data = json.loads(request.body or b"{}")
    except ValueError:
        return JsonResponse({"error": "Requête illisible."}, status=400)
    if "link" in data:
        if not is_validator(request.user):
            return JsonResponse({"error": "Seuls les validateurs (groupe « Validateurs ») peuvent faire passer un ajout « Sur e-reo »."}, status=403)
        ids = {int(i) for i in data["link"] or [] if str(i).isdigit()}
        return JsonResponse({"ok": True, "linked": [i for i, _p in relink_to_lexicon(ids)]})
    return JsonResponse({"ok": True, "twins": [
        {"id": it["id"], "hanzi": it["hanzi"], "pinyin": it["pinyin"], "french": it["french"],
         "lexicon": {"type": tw["type"], "id": tw["id"], "platform_id": tw["platform_id"], "hanzi": tw["hanzi"],
                     "pinyin": tw["pinyin"], "french": tw["french"]}}
        for it, tw in lexicon_twins()]}, json_dumps_params={"ensure_ascii": False})


@gzip_page
@editor_required
def api_duplicates(request):
    if not is_editor(request.user):
        return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
    response = JsonResponse({"duplicates": report()}, json_dumps_params={"ensure_ascii": False})
    response["Cache-Control"] = "private, no-cache"
    return response


@gzip_page
@editor_required
def api_lexicon_expressions(request):
    """Les expressions du lexique (caractères, pinyin, traductions) : la Saisie
    les compare à ce qui est tapé, le plus tôt possible (DuplicateAlert.js).
    Les mots du lexique sont déjà dans la page (components/data.html)."""
    if not is_editor(request.user):
        return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
    expressions = []
    for e in Expression.objects.only("id", "text", "rendering", "french", "english"):
        pinyin, hanzi = split_rendering(e.rendering or "")
        expressions.append({"id": e.id, "hanzi": hanzi or e.text or "", "pinyin": pinyin,
                            "french": e.french or "", "english": e.english or ""})
    response = JsonResponse({"expressions": expressions}, json_dumps_params={"ensure_ascii": False})
    response["Cache-Control"] = "private, max-age=300"
    return response
