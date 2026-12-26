"""« La phrase qui pousse » : la syntaxe par la pratique (page Apprendre).

L'apprenant ne lit aucune règle : il voit des phrases courtes qui s'allongent
d'un mot à la fois, les reconstruit, et passe à la construction suivante.
Le parcours et ses phrases sont dans syntax_seed.json (voir « about » : d'où
vient l'ordre des étapes) ; le déroulé d'une partie est dans SyntaxGame.js.

- Les mots viennent du lexique, comme les leçons : caractères, lecture et son
  d'aujourd'hui. Un mot absent du lexique prend la lecture du parcours ; s'il
  n'en a pas, les phrases qui l'emploient sont laissées de côté.
- La Grammaire nourrit le jeu : les exemples d'une règle citée par le parcours
  (« rules ») s'ajoutent à ses phrases. Seulement les expressions du lexique,
  déjà publiques : ni ajout en cours, ni segment de transcription.
- Une construction marquée « review » n'est montrée qu'au propriétaire.
- Les phrases du parcours sont relues par les membres (phrase_review.py) : les
  apprenants n'ont que celles qu'un validateur a validées, le propriétaire
  essaie aussi celles à relire. Une phrase corrigée remplace l'originale."""
import hashlib
import json
from pathlib import Path

from django.http import JsonResponse
from django.utils.cache import patch_cache_control
from django.views.decorators.gzip import gzip_page
from django.views.decorators.http import require_GET

from .learning import lexicon, lexicon_sentences
from .models import Expression, GrammarExample, PhraseReview, to_simp, to_trad
from .permissions import is_owner
from .romanization import romanize_all_html
from .sounds import urls_by_id

SEED_PATH = Path(__file__).with_name("syntax_seed.json")
MIN_SENTENCES = 4  # en dessous, une partie répéterait les mêmes phrases


def seed():
    return json.loads(SEED_PATH.read_text(encoding="utf-8"))


def phrase_key(structure_id, text, french):
    """L'identité d'une phrase : sa construction et son contenu. Une phrase
    corrigée en change, donc un visa ne vaut que pour ce qui a été lu."""
    return hashlib.sha256("\n".join((structure_id, text, french)).encode()).hexdigest()[:32]


def current_phrases(data):
    """{id de construction: [phrases]} : celles du parcours, avec leurs
    corrections et leur statut (PhraseReview)."""
    reviews = {r.seed_key: r for r in PhraseReview.objects.select_related("corrected_by", "decided_by")}
    out = {}
    for stage in data["stages"]:
        for structure in stage["structures"]:
            phrases = out[structure["id"]] = []
            for text, french in structure["sentences"]:
                seed_key = phrase_key(structure["id"], text, french)
                review = reviews.get(seed_key)
                now = (review.text, review.french) if review else (text, french)
                phrases.append({"seed_key": seed_key, "key": phrase_key(structure["id"], *now), "text": now[0],
                                "french": now[1], "status": review.status if review else PhraseReview.STATUS_REVIEW,
                                "seed": (text, french), "review": review})
    return out


def _syllables(reading):
    """« h+ok+5 s+ang+1 » -> [(h, ok, 5), (s, ang, 1)]"""
    return [tuple(s.split("+")) for s in reading.split()]


def _pick(entry, candidates):
    """Le mot du lexique qui correspond : la même lecture d'abord, puis la même
    au ton près. Un autre mot écrit pareil ne remplace jamais un mot
    grammatical (« grammatical ») ; pour les autres, le lexique a raison."""
    wanted = _syllables(entry.get("reading", ""))

    def distance(word):
        prons = [wp.pronunciation for wp in word.wordpronunciation_set.all()]
        base = [(p.initial.initial or "", p.final.final or "") for p in prons]
        if not wanted:
            return 0
        if base != [s[:2] for s in wanted]:
            return 2
        return 0 if [str(p.tone.tone_number) if p.tone else "" for p in prons] == [s[2] for s in wanted] else 1

    ranked = sorted(((distance(word), n) for n, (word, _data) in enumerate(candidates)))
    if not ranked or (ranked[0][0] == 2 and entry.get("grammatical")):
        return None
    return candidates[ranked[0][1]][1]


def _words(entries, lexicon_words):
    """{clé du parcours: mot pour la page}, sans les mots que rien ne permet de lire."""
    by_hanzi = {}
    for word, data in lexicon_words:
        by_hanzi.setdefault(data["simp"], []).append((word, data))
    out = {}
    for key, entry in entries.items():
        forms = [key, *entry.get("also", [])]
        found = next(filter(None, (_pick(entry, by_hanzi.get(to_simp(f), [])) for f in forms)), None)
        if found:
            out[key] = {"simp": found["simp"], "trad": found["trad"], "pinyin": found["pinyin"], "sound": found["sound"]}
        elif entry.get("reading"):
            out[key] = {"simp": to_simp(key), "trad": to_trad(key), "sound": "",
                        "pinyin": "".join(romanize_all_html(*s) for s in _syllables(entry["reading"]))}
        else:
            continue
        # Le sens dans ces phrases-ci : 想 y veut dire « vouloir », pas « réfléchir ».
        out[key]["french"] = entry["french"]
    return out


def add_lexicon_words(words, entries, lexicon_words, texts):
    """Ajoute à `words` les mots des phrases corrigées que le parcours n'a pas :
    ceux du lexique écrits pareil. Un mot du parcours laissé de côté (_words)
    le reste : le lexique n'a pas le bon."""
    missing = {k for text in texts for k in text.split()} - set(entries)
    if not missing:
        return
    by_hanzi = {}
    for _word, data in lexicon_words:
        by_hanzi.setdefault(data["simp"], data)
    for key in missing:
        found = by_hanzi.get(to_simp(key))
        if found:
            words[key] = {k: found[k] for k in ("simp", "trad", "pinyin", "sound", "french")}


def _examples(titles, words, sounds):
    """{titre de règle: [phrases]} : les exemples de la Grammaire qui sont des
    expressions du lexique, si tous leurs mots sont connus."""
    links = list(GrammarExample.objects.filter(rule__title__in=titles, target_type=GrammarExample.TARGET_EXPRESSION)
                 .order_by("position", "id").values_list("rule__title", "target_key"))
    if not links:
        return {}
    found = {s["id"]: s for s in lexicon_sentences(
        Expression.objects.filter(platform_id__in={key for _title, key in links}), words, sounds)}
    out = {}
    for title, key in links:
        if key in found:
            out.setdefault(title, []).append(found[key])
    return out


def game_path(with_review=False):
    """{words, stages: [{title, structures: [{id, title, review, sentences}]}]}.
    `with_review` : aussi ce qui reste à valider, constructions et phrases.
    Une phrase donne ses mots par leur clé dans `words`."""
    data, sounds = seed(), urls_by_id()
    lexicon_words = lexicon(sounds)
    words = _words(data["words"], lexicon_words.values())
    shown = {PhraseReview.STATUS_VALIDATED, *([PhraseReview.STATUS_REVIEW] if with_review else [])}
    phrases = {structure: [p for p in found if p["status"] in shown] for structure, found in current_phrases(data).items()}
    add_lexicon_words(words, data["words"], lexicon_words.values(), [p["text"] for found in phrases.values() for p in found])
    structures = [s for stage in data["stages"] for s in stage["structures"]]
    examples = _examples({r for s in structures for r in s["rules"]},
                         {pk: json_ for pk, (_word, json_) in lexicon_words.items()}, sounds)

    def sentences(structure):
        out, seen = [], set()
        for phrase in phrases[structure["id"]]:
            keys = phrase["text"].split()
            if all(k in words for k in keys):
                seen.add("".join(words[k]["simp"] for k in keys))
                out.append({"french": phrase["french"], "words": keys, "sound": ""})
        for rule in structure["rules"]:
            for example in examples.get(rule, []):
                text = "".join(w["simp"] for w in example["words"])
                if text in seen:
                    continue
                seen.add(text)
                keys = []
                for n, word in enumerate(example["words"]):
                    key = f"{example['id']}#{n}"
                    words[key] = {"sound": "", **word}
                    keys.append(key)
                out.append({"french": example["french"], "words": keys, "sound": example["sound"]})
        return out

    stages = []
    for stage in data["stages"]:
        kept = []
        for s in stage["structures"]:
            if s.get("review") and not with_review:
                continue
            found = sentences(s)
            if len(found) >= MIN_SENTENCES:
                kept.append({"id": s["id"], "title": s["title"], "review": bool(s.get("review")), "sentences": found})
        if kept:
            stages.append({"title": stage["title"], "structures": kept})
    used = {k for stage in stages for s in stage["structures"] for x in s["sentences"] for k in x["words"]}
    return {"words": {k: w for k, w in words.items() if k in used}, "stages": stages}


@require_GET
@gzip_page
def api_path(request):
    owner = is_owner(request.user)
    response = JsonResponse(game_path(with_review=owner))
    # Le parcours du propriétaire a des constructions à valider : jamais dans un cache partagé.
    if owner:
        patch_cache_control(response, private=True, no_store=True)
    else:
        patch_cache_control(response, public=True, max_age=3600)
    return response
