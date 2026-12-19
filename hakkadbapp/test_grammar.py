"""« Grammaire » (grammar.py) : l'arbre, les exemples, les droits.

Ces tests ont besoin d'une base : ils ne tournent qu'avec SQLite en mémoire,
jamais sur la base de production de .env. Lancer :
    python manage.py test hakkadbapp --settings=hakkadbapp.settings_test
Avec les réglages normaux, ils sont sautés, sans créer de base de test.
"""
import json
import unittest
import uuid

from django.conf import settings
from django.contrib.auth.models import User
from django.test import SimpleTestCase, TestCase
from django.urls import reverse

from . import grammar_analysis as ga
from . import search_sources
from .models import GrammarExample, GrammarRule, GrammarTag, LexiconAddition, SentenceAnalysis, SharedTranscript

SQLITE = settings.DATABASES["default"]["ENGINE"].endswith("sqlite3")


@unittest.skipUnless(SQLITE, "réglages de test (SQLite) seulement")
class GrammarTests(TestCase):
    databases = {"default"} if SQLITE else set()

    def setUp(self):
        search_sources._cache.clear()
        self.owner = User.objects.create_superuser("owner", password="x")
        self.client.force_login(self.owner)

    def post(self, name, **body):
        return self.client.post(reverse(name), json.dumps(body), content_type="application/json")

    def titles(self, parent=None):
        return list(GrammarRule.objects.filter(parent_id=parent).order_by("position").values_list("title", flat=True))

    def test_owner_only(self):
        editor = User.objects.create_user("editor", password="x")
        self.client.force_login(editor)
        self.assertEqual(self.client.get(reverse("grammar_tree"), HTTP_ACCEPT="application/json").status_code, 403)
        self.assertEqual(self.post("grammar_rule", action="create", title="x").status_code, 403)
        self.assertEqual(self.client.get(reverse("grammar")).status_code, 403)

    def test_pages_render(self):
        self.assertContains(self.client.get(reverse("grammar")), "gr-tree")
        self.assertContains(self.client.get(reverse("rechercher"), {"q": "唔"}), "rs-results")
        self.assertEqual(self.client.get(reverse("api_rechercher"), {"q": "maison"}).status_code, 200)

    def test_tree_create_move_delete(self):
        neg = self.post("grammar_rule", action="create", parent=None, title="La négation").json()["id"]
        a = self.post("grammar_rule", action="create", parent=neg, title="Au présent").json()["id"]
        b = self.post("grammar_rule", action="create", parent=neg, title="Au passé").json()["id"]
        self.assertEqual(self.titles(neg), ["Au présent", "Au passé"])
        self.post("grammar_rule", action="move", id=b, direction="up")
        self.assertEqual(self.titles(neg), ["Au passé", "Au présent"])
        # → : « Au présent » under « Au passé » ; ← : back after it.
        self.assertEqual(self.post("grammar_rule", action="move", id=a, direction="indent").status_code, 200)
        self.assertEqual(GrammarRule.objects.get(id=a).parent_id, b)
        self.post("grammar_rule", action="move", id=a, direction="outdent")
        self.assertEqual(self.titles(neg), ["Au passé", "Au présent"])
        self.assertEqual(self.post("grammar_rule", action="move", id=neg, direction="outdent").status_code, 409)
        # A rule with children isn't deleted by accident.
        self.assertEqual(self.post("grammar_rule", action="delete", id=neg).status_code, 409)
        self.post("grammar_rule", action="update", id=a, title="  Au   présent ", pattern="S + ng² + V")
        self.assertEqual(GrammarRule.objects.get(id=a).title, "Au présent")
        self.assertEqual(self.post("grammar_rule", action="delete", id=neg, with_children=True).status_code, 200)
        self.assertFalse(GrammarRule.objects.exists())

    def test_examples_follow_the_sentence(self):
        rule = GrammarRule.objects.create(title="La négation")
        addition = LexiconAddition.objects.create(kind="expression", status="review", hanzi="我 唔 食",
                                                  pinyin="ngai1 m2 shit6", french="je ne mange pas")
        transcript = SharedTranscript.objects.create(eaf_urn="urn:x", title="Repas", data={
            "participants": [{"name": "A"}],
            "segments": [{"start": 0, "end": 900, "speaker": 0, "hanzi": "你好", "translation": "bonjour"},
                         {"start": 1000, "end": 2000, "speaker": 0, "hanzi": "佢唔来", "translation": "il ne vient pas"}]})
        found = self.client.get(reverse("grammar_sentences"), {"q": "唔"}).json()["items"]
        keys = {(s["target_type"], s["target_key"]) for s in found}
        self.assertIn(("addition", str(addition.id)), keys)
        self.assertIn(("segment", f"{transcript.id}@1000"), keys)
        self.assertNotIn(("segment", f"{transcript.id}@0"), keys)
        segment = next(s for s in found if s["target_type"] == "segment")
        self.assertTrue(segment["link"].endswith("?seg=2"))

        self.post("grammar_example", action="add", rule=rule.id, target_type="addition", target_key=str(addition.id), focus="唔")
        self.post("grammar_example", action="add", rule=rule.id, target_type="segment", target_key=f"{transcript.id}@1000")
        self.assertEqual(self.post("grammar_example", action="add", rule=rule.id, target_type="segment",
                                   target_key=f"{uuid.uuid4()}@5").status_code, 404)
        # The sentence corrected: the example shows it as it is now.
        addition.french = "je ne mange point"
        addition.save()
        examples = self.client.get(reverse("grammar_tree"), HTTP_ACCEPT="application/json").json()["rules"][0]["examples"]
        self.assertEqual([e["french"] for e in examples], ["je ne mange point", "il ne vient pas"])
        self.assertEqual(examples[0]["focus"], "唔")
        # Gone: shown from its label.
        transcript.data = {"participants": [], "segments": []}
        transcript.save()
        examples = self.client.get(reverse("grammar_tree"), HTTP_ACCEPT="application/json").json()["rules"][0]["examples"]
        self.assertTrue(examples[1]["missing"])
        self.assertIn("佢唔来", examples[1]["label"])
        # « libres » : the sentences no rule quotes yet.
        free = self.client.get(reverse("grammar_sentences"), {"q": "唔", "libres": "1"}).json()["items"]
        self.assertNotIn(("addition", str(addition.id)), {(s["target_type"], s["target_key"]) for s in free})
        self.assertEqual(GrammarExample.objects.count(), 2)


# ---- Étiquettes, analyses, schémas (grammar_analysis.py) -------------------------------------------

def _tags():
    raw = [(1, "category", "PRO", "pronom", None), (2, "category", "NÉG", "négation", None), (3, "category", "V", "verbe", None),
           (4, "category", "Vmvt", "verbe de mouvement", 3), (5, "phrase", "GN", "groupe nominal", None),
           (6, "phrase", "GV", "groupe verbal", None), (7, "function", "sujet", "sujet", None), (8, "phrase", "P", "phrase", None)]
    return ga.Tags([GrammarTag(id=i, kind=k, code=c, name=n, parent_id=p) for i, k, c, n, p in raw])


class PatternTests(SimpleTestCase):
    # 佢 唔 來 : [P [GN:sujet 佢/PRO] [GV 唔/NÉG 來/Vmvt]]
    tokens = [{"t": "佢", "p": "ki2", "c": 1, "f": None}, {"t": "唔", "p": "m2", "c": 2, "f": None},
              {"t": "來", "p": "loi2", "c": 4, "f": None}]
    groups = [{"s": 0, "e": 3, "c": 8, "f": None}, {"s": 0, "e": 1, "c": 5, "f": 7}, {"s": 1, "e": 3, "c": 6, "f": None}]

    def match(self, pattern):
        return ga.match(ga.parse_pattern(pattern, _tags()), self.tokens, self.groups, _tags())

    def test_parts(self):
        parts = ga.parse_pattern("GN:sujet + négation + V (+ GN:obj)", _tags())
        self.assertEqual([p["kind"] for p in parts], ["tag", "tag", "tag", "unknown"])
        self.assertTrue(parts[3]["optional"])
        self.assertEqual([p["kind"] for p in ga.parse_pattern("唔 + … + ng2", _tags())], ["word", "any", "reading"])

    def test_match(self):
        self.assertEqual(self.match("GN:sujet + NÉG + V"), (0, 3))      # V accepte « V de mouvement »
        self.assertEqual(self.match("NÉG + V"), (1, 3))
        self.assertEqual(self.match("GN + GV"), (0, 3))
        self.assertEqual(self.match("唔 + V"), (1, 3))
        self.assertEqual(self.match("m + loi2"), (1, 3))               # lecture sans ton, avec ton
        self.assertEqual(self.match("PRO + … + V"), (0, 3))
        self.assertEqual(self.match("PRO + (NÉG) + V"), (0, 3))
        self.assertIsNone(self.match("V + NÉG"))
        self.assertIsNone(self.match("GV:sujet"))
        self.assertEqual(self.match("PRO|V + NÉG"), (0, 2))
        # Mots cités entre guillemets (format commun tumu-kin) : toutes les langues.
        self.assertEqual(self.match('"唔" + V'), (1, 3))
        self.assertEqual(self.match('«唔來» + …'), (1, 3))
        self.assertIsNone(self.match('"來" + NÉG'))
        self.assertEqual([p["kind"] for p in ga.parse_pattern("\"'ua\" + V", _tags())], ["quoted", "tag"])

    def test_check(self):
        tags = _tags()
        self.assertIsInstance(ga.check(self.tokens, self.groups, tags), tuple)
        self.assertIn("chevauchent", ga.check(self.tokens, [{"s": 0, "e": 2}, {"s": 1, "e": 3}], tags))
        self.assertIn("sort", ga.check(self.tokens, [{"s": 0, "e": 4}], tags))
        # An id of the wrong kind is dropped: a function as a category.
        tokens, _groups = ga.check([{"t": "佢", "c": 7}], [], tags)
        self.assertIsNone(tokens[0]["c"])
        self.assertEqual(ga.bracketed(self.tokens, self.groups, tags), "[P [GN:sujet 佢/PRO] [GV 唔/NÉG 來/Vmvt]]")


@unittest.skipUnless(SQLITE, "réglages de test (SQLite) seulement")
class AnalysisTests(TestCase):
    databases = {"default"} if SQLITE else set()

    def setUp(self):
        search_sources._cache.clear()
        self.client.force_login(User.objects.create_superuser("owner", password="x"))
        self.addition = LexiconAddition.objects.create(kind="expression", status="review", hanzi="佢 唔 來",
                                                       pinyin="ki2 m2 loi2", french="il ne vient pas")
        self.key = {"target_type": "addition", "target_key": str(self.addition.id)}

    def post(self, name, **body):
        return self.client.post(reverse(name), json.dumps(body), content_type="application/json")

    def tag(self, code):
        return GrammarTag.objects.get(code=code).id

    def test_tags(self):
        # One already written by hand: kept, only its empty fields are filled in.
        GrammarTag.objects.create(kind="category", code="N", name="nom", description="ma définition")
        self.assertEqual(self.post("grammar_tag", action="seed").json()["created"], len(ga.SEED) - 1)
        noun = GrammarTag.objects.get(code="N")
        self.assertEqual(noun.description, "ma définition")
        self.assertIn("classificateur", noun.tests)
        self.assertEqual(noun.equivalent, "NOUN")
        self.post("grammar_tag", action="update", id=noun.id, tests="mon test")
        self.post("grammar_tag", action="seed")
        self.assertEqual(GrammarTag.objects.get(code="N").tests, "mon test")
        self.assertEqual(self.post("grammar_tag", action="seed").json()["created"], 0)
        self.assertEqual(self.post("grammar_tag", action="create", kind="category", code="v").status_code, 409)
        vm = self.post("grammar_tag", action="create", kind="category", code="Vmvt", parent=self.tag("V")).json()["id"]
        self.assertEqual(self.post("grammar_tag", action="update", id=self.tag("V"), parent=vm).status_code, 400)
        self.assertEqual(self.post("grammar_tag", action="create", kind="phrase", code="X", parent=vm).status_code, 400)

    def test_draft_save_conform_search(self):
        self.post("grammar_tag", action="seed")
        data = self.client.get(reverse("grammar_analysis"), {"type": "addition", "key": str(self.addition.id)}).json()
        self.assertIsNone(data["analysis"])
        self.assertEqual([t["t"] for t in data["draft"]], ["佢", "唔", "來"])
        self.assertEqual([t["p"] for t in data["draft"]], ["ki2", "m2", "loi2"])
        tokens = [{"t": "佢", "p": "ki2", "c": self.tag("PRO")}, {"t": "唔", "p": "m2", "c": self.tag("NÉG")},
                  {"t": "來", "p": "loi2", "c": self.tag("V")}]
        bad = self.post("grammar_analysis_save", action="save", **self.key, tokens=tokens, groups=[{"s": 0, "e": 2}, {"s": 1, "e": 3}])
        self.assertEqual(bad.status_code, 400)
        ok = self.post("grammar_analysis_save", action="save", **self.key, tokens=tokens,
                       groups=[{"s": 0, "e": 1, "c": self.tag("GN"), "f": self.tag("sujet")}, {"s": 1, "e": 3, "c": self.tag("GV")}])
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.json()["bracketed"], "[GN:sujet 佢/PRO] [GV 唔/NÉG 來/V]")
        # The categories already given are guessed for the next sentence.
        self.assertEqual(ga.guesses()["唔"], self.tag("NÉG"))

        rule = GrammarRule.objects.create(title="La négation", pattern="GN:sujet + NÉG + V")
        self.post("grammar_example", action="add", rule=rule.id, **self.key)
        example = self.client.get(reverse("grammar_tree"), HTTP_ACCEPT="application/json").json()["rules"][0]["examples"][0]
        self.assertEqual(example["conforms"], {"ok": True, "span": [0, 3]})
        found = self.client.get(reverse("grammar_sentences"), {"schema": rule.id}).json()["items"]
        self.assertEqual([s["target_key"] for s in found], [str(self.addition.id)])
        rule.pattern = "V + NÉG"
        rule.save()
        self.assertEqual(self.client.get(reverse("grammar_sentences"), {"schema": rule.id}).json()["items"], [])
        # A used tag isn't deleted by accident; forced, it leaves the analyses.
        self.assertEqual(self.post("grammar_tag", action="delete", id=self.tag("NÉG")).status_code, 409)
        self.post("grammar_tag", action="delete", id=self.tag("NÉG"), force=True)
        self.assertIsNone(SentenceAnalysis.objects.get().tokens[1]["c"])

    def test_ai_proposal_applied(self):
        self.post("grammar_tag", action="seed")
        tokens = [{"t": "佢", "p": "ki2"}, {"t": "唔", "p": "m2"}, {"t": "來", "p": "loi2"}]
        out = ga.apply_proposal({
            "words": [{"category": "PRO", "function": "", "gloss": "il"}, {"category": "NÉGX", "function": "", "gloss": "ne…pas"},
                      {"category": "V", "function": "", "gloss": "venir"}],
            "groups": [{"start": 0, "end": 1, "category": "GN", "function": "sujet"},
                       {"start": 1, "end": 3, "category": "GV", "function": "préd"},
                       {"start": 0, "end": 2, "category": "GV", "function": ""}],
            "new_tags": [{"kind": "category", "code": "NÉGX", "name": "négation x", "description": ""}],
            "explanation": "x", "confidence": "haute"}, ga.check(tokens, [], ga.Tags())[0], ga.Tags())
        self.assertEqual(out["new_tags"], ["NÉGX"])
        self.assertEqual(GrammarTag.objects.get(code="NÉGX").status, GrammarTag.STATUS_PROPOSED)
        self.assertEqual(out["tokens"][1]["c"], self.tag("NÉGX"))
        # The crossing group (0–2 against 1–3) is dropped.
        self.assertEqual([(g["s"], g["e"]) for g in out["groups"]], [(0, 1), (1, 3)])
        # A pronoun the AI left with its own function becomes a one-word GN.
        out = ga.apply_proposal({
            "words": [{"category": "PRO", "function": "sujet", "gloss": "il"}, {"category": "V", "function": "", "gloss": "venir"}],
            "groups": [], "new_tags": [], "explanation": "", "confidence": "haute"},
            ga.check(tokens[::2], [], ga.Tags())[0], ga.Tags())
        self.assertIsNone(out["tokens"][0]["f"])
        self.assertEqual(out["groups"], [{"s": 0, "e": 1, "c": self.tag("GN"), "f": self.tag("sujet")}])

    def test_functions_go_to_groups(self):
        """Consigne : les fonctions aux groupes ; un nom ou pronom seul devient un GN d'un mot."""
        from io import StringIO
        from django.core.management import call_command

        self.post("grammar_tag", action="seed")
        tags = ga.Tags()
        T = self.tag
        tokens = [{"t": "佢", "c": T("PRO"), "f": T("sujet")}, {"t": "好", "c": T("ADV"), "f": T("mod")},
                  {"t": "食", "c": T("V"), "f": None}, {"t": "飯", "c": T("N"), "f": T("obj")}]
        # 飯 is already alone in a group without a function: the function moves up to it.
        groups = [{"s": 3, "e": 4, "c": T("GN"), "f": None}]
        new_tokens, new_groups, changed, left = ga.wrap_word_functions(tokens, groups, tags)
        self.assertEqual(changed, [0, 3])
        self.assertEqual(left, [(1, "ni nom ni pronom")])          # the adverb is only reported
        self.assertEqual([t["f"] for t in new_tokens], [None, T("mod"), None, None])
        self.assertEqual(new_groups, [{"s": 0, "e": 1, "c": T("GN"), "f": T("sujet")},
                                      {"s": 3, "e": 4, "c": T("GN"), "f": T("obj")}])
        self.assertEqual(tokens[0]["f"], T("sujet"))                # the input is left untouched
        # A group that already has another function is not overwritten.
        _t, _g, changed, left = ga.wrap_word_functions(tokens[:1], [{"s": 0, "e": 1, "c": T("GN"), "f": T("obj")}], tags)
        self.assertEqual((changed, left), ([], [(0, "son groupe a déjà une autre fonction")]))

        # The command: a preview writes nothing, --appliquer saves.
        target = GrammarExample.TARGET_CHOICES[0][0]
        a = SentenceAnalysis.objects.create(target_type=target, target_key="1", text="佢好食飯", tokens=tokens, groups=groups)
        out = StringIO()
        call_command("grammaire_fonctions_aux_groupes", stdout=out)
        self.assertIn("[GN:sujet 佢/PRO]", out.getvalue())
        self.assertIn("rien d'écrit", out.getvalue())
        self.assertEqual(SentenceAnalysis.objects.get(id=a.id).tokens[0]["f"], T("sujet"))
        call_command("grammaire_fonctions_aux_groupes", "--appliquer", stdout=StringIO())
        a.refresh_from_db()
        self.assertIsNone(a.tokens[0]["f"])
        self.assertEqual([(g["s"], g["e"], g["f"]) for g in a.groups], [(0, 1, T("sujet")), (3, 4, T("obj"))])
        # The schema now finds the pronoun subject.
        self.assertIsNotNone(ga.match(ga.parse_pattern("GN:sujet + … + V", tags), a.tokens, a.groups, tags))


@unittest.skipUnless(SQLITE, "réglages de test (SQLite) seulement")
class ImportTests(TestCase):
    databases = {"default"} if SQLITE else set()

    def test_import_links_and_never_duplicates(self):
        from . import grammar_import

        search_sources._cache.clear()
        self.client.force_login(User.objects.create_superuser("owner", password="x"))
        # 𠊎冇看 in the notebook, 我冇看 in the corpus: the same sentence.
        found = LexiconAddition.objects.create(kind="expression", status="review", hanzi="我 冇 看", pinyin="ngai1 mo2 kon4",
                                               french="je n'ai pas vu")
        post = lambda action: self.client.post(reverse("grammar_import"), json.dumps({"action": action}),
                                               content_type="application/json").json()
        preview = post("preview")
        self.assertFalse(GrammarRule.objects.exists())
        self.assertGreater(preview["new_rules"], 20)
        done = post("run")
        self.assertEqual(done["new_rules"], preview["new_rules"])
        rule = GrammarRule.objects.get(title__startswith="La négation au passé")
        self.assertEqual(list(rule.examples.values_list("target_key", flat=True)), [str(found.id)])
        self.assertIn("pas encore trouvés dans le corpus", rule.explanation)
        self.assertTrue(GrammarTag.objects.filter(code="NÉG").exists())   # the schemas' tags
        # Every schema of the import reads with the tags of the base.
        tags = ga.Tags()
        unread = [(r.title, p["text"]) for r in GrammarRule.objects.exclude(pattern="")
                  for p in ga.parse_pattern(r.pattern, tags) if p["kind"] == "unknown"]
        self.assertEqual(unread, [])
        count = GrammarRule.objects.count()
        self.assertEqual(post("run")["new_rules"], 0)
        self.assertEqual(GrammarRule.objects.count(), count)
        self.assertEqual(grammar_import.seed()["chapters"][0]["title"], GrammarRule.objects.filter(parent=None).first().title)


@unittest.skipUnless(SQLITE, "réglages de test (SQLite) seulement")
class CorpusTests(TestCase):
    """Le parcours d'analyse et les règles induites (grammar_corpus.py)."""
    databases = {"default"} if SQLITE else set()

    def setUp(self):
        search_sources._cache.clear()
        self.client.force_login(User.objects.create_superuser("owner", password="x"))
        self.client.post(reverse("grammar_tag"), json.dumps({"action": "seed"}), content_type="application/json")
        self.a = LexiconAddition.objects.create(kind="expression", status="review", hanzi="佢 唔 來", pinyin="ki2 m2 loi2",
                                                french="il ne vient pas")
        self.b = LexiconAddition.objects.create(kind="expression", status="review", hanzi="我 唔 食", pinyin="ngai1 m2 shit6",
                                                french="je ne mange pas")

    def post(self, name, **body):
        return self.client.post(reverse(name), json.dumps(body), content_type="application/json")

    def tag(self, code):
        return GrammarTag.objects.get(code=code).id

    def analyse(self, addition, words):
        tokens = [{"t": t, "p": "", "c": self.tag(c)} for t, c in words]
        groups = [{"s": 0, "e": 1, "c": self.tag("GN"), "f": self.tag("sujet")}, {"s": 1, "e": 3, "c": self.tag("GV")},
                  {"s": 0, "e": 3, "c": self.tag("P")}]
        self.assertEqual(self.post("grammar_analysis_save", action="save", target_type="addition",
                                   target_key=str(addition.id), tokens=tokens, groups=groups).status_code, 200)

    def test_corpus_states_and_documents(self):
        self.analyse(self.a, [("佢", "PRO"), ("唔", "NÉG"), ("來", "V")])
        data = self.client.get(reverse("grammar_corpus"), {"etat": "todo", "source": "addition"}).json()
        self.assertEqual([s["target_key"] for s in data["items"]], [str(self.b.id)])
        self.assertEqual(data["counts"]["done"], 1)
        self.assertGreater(data["counts"]["document"], 20)          # the notebook sentences not in the corpus
        docs = self.client.get(reverse("grammar_corpus"), {"source": "document", "q": "冇"}).json()["items"]
        self.assertTrue(all("冇" in d["hanzi"] for d in docs) and docs)

    def test_enter_a_notebook_sentence(self):
        rule = GrammarRule.objects.create(title="La négation au passé 冇 + V")
        out = self.post("grammar_enter", hanzi="佢冇來", french="Il n'est pas venu.", source="Cahier de grammaire",
                        rule=rule.title).json()
        addition = LexiconAddition.objects.get(id=out["id"])
        self.assertEqual((addition.status, addition.kind, addition.french), ("draft", "expression", "Il n'est pas venu."))
        self.assertEqual(out["rule"], rule.title)
        self.assertEqual(list(rule.examples.values_list("target_key", flat=True)), [str(addition.id)])
        # Now in the corpus: no longer « à saisir », and not entered twice.
        self.assertEqual(self.post("grammar_enter", hanzi="佢冇來").status_code, 409)
        docs = self.client.get(reverse("grammar_corpus"), {"source": "document", "q": "佢冇來"}).json()["items"]
        self.assertNotIn("佢冇來", [d["hanzi"] for d in docs])

    def test_enter_a_written_sentence(self):
        """Écrite avec la méthode de saisie : la lecture épinglée est gardée ;
        une phrase déjà dans le corpus est rouverte plutôt que refusée."""
        out = self.post("grammar_enter", hanzi="佢(ki2)行(hong2)。", source="Grammaire (phrase écrite)", open_existing=True).json()
        addition = LexiconAddition.objects.get(id=out["id"])
        self.assertEqual(addition.hanzi.split()[:2], ["佢", "行"])
        self.assertEqual(addition.pinyin.split()[:2], ["ki2", "hong2"])
        again = self.post("grammar_enter", hanzi="佢(ki2)行(hong2)。", open_existing=True).json()
        self.assertTrue(again["existing"])
        self.assertEqual((again["target_type"], again["target_key"]), ("addition", str(addition.id)))

    def test_induced_rules(self):
        self.analyse(self.a, [("佢", "PRO"), ("唔", "NÉG"), ("來", "V")])
        self.analyse(self.b, [("我", "PRO"), ("唔", "NÉG"), ("食", "V")])
        data = self.client.get(reverse("grammar_induced")).json()
        by = {(p["lhs"], p["pattern"]): p for p in data["productions"]}
        self.assertEqual(by[("P", "GN:sujet + GV")]["count"], 2)
        self.assertEqual(by[("GV", "NÉG + V")]["count"], 2)
        self.assertEqual(by[("GN:sujet", "PRO")]["count"], 2)       # a one-word group
        words = self.client.get(reverse("grammar_induced"), {"mots": "1"}).json()
        self.assertIn(("GV", "唔 + V"), {(p["lhs"], p["pattern"]) for p in words["productions"]})
        inventory = {t["tag"]: dict(t["words"]) for t in data["inventory"]}
        self.assertEqual(inventory["NÉG"], {"唔": 2})
        p = by[("GV", "NÉG + V")]
        made = self.post("grammar_induced_create", pattern=p["pattern"], title="La négation 唔", parent=None,
                         examples=p["examples"]).json()
        rule = GrammarRule.objects.get(id=made["id"])
        self.assertEqual((rule.parent.title, rule.pattern, rule.examples.count()), ("Règles induites", "NÉG + V", 2))
        # Known now: the construction points at its rule, and the examples follow the schema.
        again = {(x["lhs"], x["pattern"]): x for x in self.client.get(reverse("grammar_induced")).json()["productions"]}
        self.assertEqual(again[("GV", "NÉG + V")]["rule"]["id"], rule.id)
        examples = [r for r in self.client.get(reverse("grammar_tree"), HTTP_ACCEPT="application/json").json()["rules"]
                    if r["id"] == rule.id][0]["examples"]
        self.assertTrue(all(e["conforms"]["ok"] for e in examples))

    def test_rule_scope_retain_and_learner_texts(self):
        from types import SimpleNamespace
        from unittest import mock

        from . import ai

        self.analyse(self.a, [("佢", "PRO"), ("唔", "NÉG"), ("來", "V")])
        self.analyse(self.b, [("我", "PRO"), ("唔", "NÉG"), ("食", "V")])
        chapter = GrammarRule.objects.create(title="La négation")
        self.post("grammar_example", action="add", rule=chapter.id, target_type="addition", target_key=str(self.a.id))
        # Only this chapter's example: one sentence, not two.
        data = self.client.get(reverse("grammar_induced"), {"regle": chapter.id, "mots": "1"}).json()
        self.assertEqual(data["analyses"], 1)
        p = {(x["lhs"], x["pattern"]): x for x in data["productions"]}[("GV", "唔 + V")]
        self.assertEqual(p["count"], 1)
        self.post("grammar_induced_create", pattern=p["pattern"], title="Avec 唔", parent=chapter.id, examples=p["examples"])
        again = {(x["lhs"], x["pattern"]): x for x in
                 self.client.get(reverse("grammar_induced"), {"regle": chapter.id, "mots": "1"}).json()["productions"]}
        self.assertTrue(again[("GV", "唔 + V")]["rule"]["here"])
        self.assertEqual(chapter.children.get().title, "Avec 唔")

        # The learner's texts: written by hand, or by the AI from the rule's own examples.
        self.post("grammar_rule", action="update", id=chapter.id, learner_text="Pour dire non :\n唔 + verbe")
        self.assertEqual(GrammarRule.objects.get(id=chapter.id).learner_text, "Pour dire non :\n唔 + verbe")
        reply = SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text="Dire **non** : 佢唔來")])
        client = mock.MagicMock()
        client.beta.messages.create.return_value = reply
        # anthropic itself is only needed in production: a stand-in with its error classes.
        fake = SimpleNamespace(**{n: type(n, (Exception,), {}) for n in ("RateLimitError", "APIConnectionError", "APIStatusError")})
        with mock.patch.object(ai, "ai_enabled", return_value=True), mock.patch.object(ai, "_client", return_value=client),                 mock.patch.dict("sys.modules", {"anthropic": fake}):
            out = self.post("grammar_rule_ai", id=chapter.id, kind="post").json()
        self.assertEqual(out["text"], "Dire non : 佢唔來")
        self.assertEqual(GrammarRule.objects.get(id=chapter.id).post_text, "Dire non : 佢唔來")
        sent = client.beta.messages.create.call_args.kwargs["messages"][0]["content"]
        self.assertIn("il ne vient pas", sent)
        self.assertIn("Facebook", sent)
        empty = GrammarRule.objects.create(title="Vide")
        with mock.patch.object(ai, "ai_enabled", return_value=True):
            self.assertEqual(self.post("grammar_rule_ai", id=empty.id, kind="learner").status_code, 400)


# ---- Export au format d'échange tumu-kin (grammar_exchange.py) ---------------------------------------

@unittest.skipUnless(SQLITE, "réglages de test (SQLite) seulement")
class ExchangeTests(TestCase):
    databases = {"default"} if SQLITE else set()

    def setUp(self):
        search_sources._cache.clear()

    def make_grammar(self):
        """Une petite grammaire : V › Vmvt, NÉG, GV ; « La négation › Au présent »,
        deux exemples (un ajout, un segment disparu), une analyse."""
        v = GrammarTag.objects.create(kind="category", code="V", name="verbe", equivalent="VERB")
        GrammarTag.objects.create(kind="category", code="Vmvt", name="verbe de mouvement", parent=v)
        neg = GrammarTag.objects.create(kind="category", code="NÉG", name="négation")
        gv = GrammarTag.objects.create(kind="phrase", code="GV", name="groupe verbal")
        chapter = GrammarRule.objects.create(title="La négation", position=0)
        rule = GrammarRule.objects.create(title="Au présent", parent=chapter, pattern='"唔" + V', position=0)
        addition = LexiconAddition.objects.create(kind="expression", status="review", hanzi="唔 來",
                                                  pinyin="m2 loi2", french="ne pas venir")
        GrammarExample.objects.create(rule=rule, target_type="addition", target_key=str(addition.id), focus="唔")
        GrammarExample.objects.create(rule=rule, target_type="segment", target_key=f"{uuid.uuid4()}@5", label="佢唔去")
        SentenceAnalysis.objects.create(target_type="addition", target_key=str(addition.id), text="唔來",
                                        tokens=[{"t": "唔", "p": "m2", "c": neg.id, "f": None, "g": ""},
                                                {"t": "來", "p": "loi2", "c": v.id, "f": None, "g": "venir"}],
                                        groups=[{"s": 0, "e": 2, "c": gv.id, "f": None}])
        return addition

    def test_export(self):
        from .grammar_exchange import export_grammar
        addition = self.make_grammar()
        data = export_grammar()
        json.dumps(data)  # sérialisable tel quel
        self.assertEqual((data["format"], data["version"], data["language"]), ("tumu-kin/grammaire", 1, "hak"))
        tags = {t["code"]: t for t in data["tags"]}
        self.assertEqual(tags["Vmvt"]["parent"], "V")
        self.assertEqual(tags["V"]["equivalent"], "VERB")
        self.assertEqual([r["title"] for r in data["rules"]], ["La négation", "Au présent"])
        self.assertEqual(data["rules"][1]["parent"], data["rules"][0]["id"])
        self.assertEqual(data["rules"][1]["examples"][0], {"sentence": f"addition:{addition.id}", "focus": "唔", "note": ""})
        sentences = {s["id"]: s for s in data["sentences"]}
        self.assertEqual(sentences[f"addition:{addition.id}"]["translation"], "ne pas venir")
        missing = next(s for s in data["sentences"] if s["id"].startswith("segment:"))
        self.assertEqual(missing["text"], "佢唔去")  # disparue : son texte du jour du lien
        analysis = data["analyses"][0]
        self.assertEqual([t["c"] for t in analysis["tokens"]], ["NÉG", "V"])
        self.assertEqual(analysis["groups"], [{"s": 0, "e": 2, "c": "GV", "f": None}])

    # ---- Import (grammar_exchange.validate, import_grammar) ----

    def export(self):
        from .grammar_exchange import export_grammar
        return json.loads(json.dumps(export_grammar()))

    def test_reimport_changes_nothing(self):
        from .grammar_exchange import import_grammar
        self.make_grammar()
        data = self.export()
        report = import_grammar(data, apply=True)
        self.assertTrue(report.ok, report.errors)
        for what, counts in report.counts.items():
            self.assertEqual((counts["créées"], counts["modifiées"]), (0, 0), what)
        self.assertEqual(self.export(), data)

    def test_round_trip_into_empty_base(self):
        from .grammar_exchange import import_grammar
        self.make_grammar()
        data = self.export()
        GrammarRule.objects.all().delete()
        GrammarTag.objects.all().delete()
        SentenceAnalysis.objects.all().delete()
        report = import_grammar(data, apply=True)
        self.assertTrue(report.ok, report.errors)
        self.assertEqual(report.counts["étiquettes"]["créées"], 4)
        self.assertEqual(report.counts["règles"]["créées"], 2)
        self.assertEqual(report.counts["exemples"]["créées"], 2)
        self.assertEqual(report.counts["analyses"]["créées"], 1)
        again = self.export()
        # Les règles ont de nouveaux numéros ; le reste est identique.
        renumber = {old["id"]: new["id"] for old, new in zip(data["rules"], again["rules"])}
        for r in data["rules"]:
            r["id"] = renumber[r["id"]]
            r["parent"] = renumber.get(r["parent"])
        self.assertEqual(again, data)
        # Importé une deuxième fois (sans les anciens numéros) : rien ne double.
        report = import_grammar(data, apply=True)
        self.assertEqual(GrammarRule.objects.count(), 2)
        self.assertEqual(report.counts["règles"]["à jour"], 2)

    def test_dry_run_writes_nothing(self):
        from .grammar_exchange import import_grammar
        self.make_grammar()
        data = self.export()
        data["tags"][0]["name"] = "autre nom"
        data["rules"].append({"id": "nouvelle", "parent": data["rules"][0]["id"], "title": "Au passé",
                              "pattern": "\"冇\" + V", "status": "draft", "examples": []})
        report = import_grammar(data)
        self.assertTrue(report.ok, report.errors)
        self.assertEqual(report.counts["étiquettes"]["modifiées"], 1)
        self.assertEqual(report.counts["règles"]["créées"], 1)
        self.assertEqual(GrammarRule.objects.count(), 2)
        self.assertFalse(GrammarTag.objects.filter(name="autre nom").exists())
        report = import_grammar(data, apply=True)
        self.assertEqual(self.titles(GrammarRule.objects.get(title="La négation").id), ["Au présent", "Au passé"])
        self.assertTrue(GrammarTag.objects.filter(name="autre nom").exists())

    def titles(self, parent):
        return list(GrammarRule.objects.filter(parent_id=parent).order_by("position").values_list("title", flat=True))

    def test_validate_errors(self):
        from .grammar_exchange import import_grammar, validate
        self.make_grammar()
        data = self.export()
        self.assertTrue(validate(data).ok)
        self.assertIn("tumu-kin/grammaire", validate({"format": "autre"}).errors[0])

        def errors(change):
            broken = json.loads(json.dumps(data))
            change(broken)
            return " ".join(validate(broken).errors)
        self.assertIn("étiquette inconnue « ADJ »", errors(lambda d: d["analyses"][0]["tokens"][1].update(c="ADJ")))
        self.assertIn("étiquette inconnue « V » (phrase)", errors(lambda d: d["analyses"][0]["groups"][0].update(c="V")))
        self.assertIn("chevauchent", errors(lambda d: d["analyses"][0].update(tokens=d["analyses"][0]["tokens"] * 2,
                                                                                groups=[{"s": 0, "e": 2}, {"s": 1, "e": 3}])))
        self.assertIn("boucle", errors(lambda d: d["rules"][0].update(parent=d["rules"][1]["id"])))
        self.assertIn("pas dans « sentences »", errors(lambda d: d["rules"][1]["examples"].append({"sentence": "expression:x"})))
        self.assertIn("parent « W » introuvable", errors(lambda d: d["tags"][0].update(parent="W")))
        self.assertIn("en double", errors(lambda d: d["tags"].append(dict(d["tags"][0]))))
        # Refusé : rien n'est écrit.
        broken = json.loads(json.dumps(data))
        broken["tags"][0]["name"] = "changé"
        broken["analyses"][0]["tokens"][1]["c"] = "ADJ"
        self.assertFalse(import_grammar(broken, apply=True).ok)
        self.assertFalse(GrammarTag.objects.filter(name="changé").exists())

    def test_other_language_is_only_checked(self):
        from .grammar_exchange import import_grammar, validate
        tahitien = {
            "format": "tumu-kin/grammaire", "version": 1, "language": "ty",
            "tags": [{"kind": "category", "code": "ASP", "name": "aspect"},
                     {"kind": "category", "code": "V", "name": "verbe"},
                     {"kind": "phrase", "code": "GV", "name": "groupe verbal"}],
            "rules": [{"id": "aspect", "parent": None, "title": "L'aspect", "pattern": "\"'ua\" + V",
                       "examples": [{"sentence": "corpus:1", "focus": "'ua", "note": ""}]}],
            "sentences": [{"id": "corpus:1", "text": "'ua himene.", "input": "'ua himene."}],
            "analyses": [{"sentence": "corpus:1", "text": "'ua himene.", "source": "parser",
                          "tokens": [{"t": "'ua", "c": "ASP"}, {"t": "himene", "c": "V"}],
                          "groups": [{"s": 0, "e": 2, "c": "GV", "f": None}]}],
        }
        self.assertTrue(validate(tahitien).ok, validate(tahitien).errors)
        report = import_grammar(tahitien, apply=True)
        self.assertIn("Le fichier est valide", report.errors[0])
        self.assertEqual(GrammarTag.objects.count(), 0)
