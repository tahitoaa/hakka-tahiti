"""« La phrase qui pousse » (syntax_game.py) : le parcours servi aux apprenants.

Run: python manage.py test hakkadbapp.test_syntax_game --settings=hakkadbapp.settings_test
"""
from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse

from . import grammar_import, syntax_game
from .models import Expression, ExpressionWord, Final, GrammarExample, GrammarRule, Initial, PhraseReview, Pronunciation, Tone, Word, WordPronunciation


def add_word(hanzi, syllables, french, platform_id=None):
    word = Word.objects.create(french=french, english="", mandarin="", platform_id=platform_id)
    for i, (char, (initial, final, tone)) in enumerate(zip(hanzi, syllables)):
        pron, _ = Pronunciation.objects.get_or_create(
            hanzi=char, initial=Initial.objects.get_or_create(initial=initial)[0],
            final=Final.objects.get_or_create(final=final)[0], tone=Tone.objects.get_or_create(tone_number=tone)[0])
        WordPronunciation.objects.create(word=word, pronunciation=pron, position=i)
    return word


def fill_lexicon(without=()):
    """Un lexique qui a les mots du parcours, sauf `without` et ceux dont le parcours ignore la lecture."""
    for key, entry in syntax_game.seed()["words"].items():
        if entry.get("reading") and key not in without:
            add_word(key, syntax_game._syllables(entry["reading"]), entry["french"])


class SyntaxGameTests(TestCase):
    word = staticmethod(add_word)

    @classmethod
    def setUpTestData(cls):
        # Toutes les phrases validées (phrase_review.py) : sinon les apprenants n'en ont aucune.
        PhraseReview.objects.bulk_create(
            PhraseReview(seed_key=p["seed_key"], text=p["text"], french=p["french"], status=PhraseReview.STATUS_VALIDATED)
            for phrases in syntax_game.current_phrases(syntax_game.seed()).values() for p in phrases)

    def path(self):
        response = self.client.get(reverse("learn_syntax"))
        self.assertEqual(response.status_code, 200)
        return response

    def structures(self):
        return {s["id"]: s for stage in self.path().json()["stages"] for s in stage["structures"]}

    def test_seed_is_consistent(self):
        data = syntax_game.seed()
        structures = [s for stage in data["stages"] for s in stage["structures"]]
        self.assertEqual(len({s["id"] for s in structures}), len(structures))
        texts = [text for s in structures for text, _french in s["sentences"]]
        self.assertEqual(len(set(texts)), len(texts))
        self.assertEqual({w for t in texts for w in t.split()}, set(data["words"]))
        titles = {r["title"] for c in grammar_import.seed()["chapters"] for r in c["rules"]}
        self.assertLessEqual({r for s in structures for r in s["rules"]}, titles)
        for entry in data["words"].values():
            self.assertTrue(all(len(s) == 3 for s in syntax_game._syllables(entry.get("reading", ""))))

    def test_every_word_comes_from_the_lexicon(self):
        self.assertEqual(self.path().json(), {"words": {}, "stages": []})
        fill_lexicon(without=("乜介", "㖠", "鱼"))
        structures = self.structures()
        self.assertIn("oui-non", structures)
        self.assertNotIn("quoi", structures)
        self.assertNotIn("ou", structures)
        self.assertNotIn("鱼", self.path().json()["words"])

    def test_syllabic_ng_written_either_way(self):
        fill_lexicon(without=("唔",))
        self.assertNotIn("non", self.structures())
        self.word("唔", [("ng", "", 1)], "ne pas")
        self.assertIn("non", self.structures())
        self.assertIn("ng¹", self.path().json()["words"]["唔"]["pinyin"])

    def test_words_without_a_reading_wait_for_the_lexicon(self):
        fill_lexicon()
        self.assertNotIn("a-qui", self.structures())
        self.word("爸爸", [("b", "a", 1), ("b", "a", 1)], "papa")
        self.word("吾", [("ng", "a", 1)], "mon")
        self.word("若", [("ng", "ia", 1)], "ton")
        self.assertIn("a-qui", self.structures())

    def test_the_lexicon_reading_wins_but_not_another_word(self):
        fill_lexicon(without=("我", "过", "好", "無"))
        self.word("我", [("ng", "ai", 2)], "je, moi")
        self.word("過", [("g", "o", 1)], "passer", "autre-ton")
        self.word("好", [("h", "ao", 4)], "aimer faire")
        self.word("好", [("h", "ao", 3)], "bien")
        self.word("無", [("w", "u", 2)], "néant")
        words = self.path().json()["words"]
        self.assertIn("ngai²", words["我"]["pinyin"])
        self.assertIn("hao³", words["好"]["pinyin"])
        self.assertNotIn("無", words)
        self.assertNotIn("oui-non", self.structures())
        self.assertEqual(words["我"]["french"], "je")

    def test_constructions_to_check_are_for_the_owner(self):
        fill_lexicon()
        response = self.path()
        self.assertNotIn("pourquoi", response.content.decode())
        self.assertIn("public", response["Cache-Control"])
        self.client.force_login(get_user_model().objects.create_superuser("tahit", password="x"))
        response = self.path()
        self.assertTrue(self.structures()["pourquoi"]["review"])
        self.assertIn("private", response["Cache-Control"])
        self.assertNotIn("public", response["Cache-Control"])

    def test_grammar_examples_join_the_game(self):
        fill_lexicon(without=("我", "你"))
        me, wait, you = (self.word("我", [("ng", "ai", 1)], "je"), self.word("等", [("t", "en", 3)], "attendre"),
                         self.word("你", [("ng", "i", 1)], "tu"))
        expr = Expression.objects.create(text="我 等 你", french="Je t'attends", platform_id="e1")
        for position, word in enumerate((me, wait, you)):
            ExpressionWord.objects.create(expression=expr, word=word, position=position)
        rule = GrammarRule.objects.create(title="L'ordre des constituants")
        GrammarExample.objects.create(rule=rule, target_type=GrammarExample.TARGET_EXPRESSION, target_key="e1")
        GrammarExample.objects.create(rule=rule, target_type=GrammarExample.TARGET_ADDITION, target_key="12",
                                      label="brouillon secret")
        data = self.path().json()
        added = [s for s in data["stages"][0]["structures"][1]["sentences"] if s["french"] == "Je t'attends"]
        self.assertEqual(["".join(data["words"][k]["simp"] for k in s["words"]) for s in added], ["我等你"])
        self.assertNotIn("secret", str(data))
