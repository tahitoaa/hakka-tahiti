"""Page « Apprendre » (learning.py) : ce que les apprenants reçoivent.

Run: python manage.py test hakkadbapp.test_learning --settings=hakkadbapp.settings_test
"""
from django.test import TestCase
from django.urls import reverse

from .models import Expression, ExpressionWord, Final, Initial, Pronunciation, Tone, Word, WordPronunciation


class LearningTests(TestCase):
    def word(self, hanzi, syllables, french, platform_id=None, category=None):
        word = Word.objects.create(french=french, english="", mandarin="", category=category, platform_id=platform_id)
        for i, (char, (initial, final, tone)) in enumerate(zip(hanzi, syllables)):
            pron, _ = Pronunciation.objects.get_or_create(
                hanzi=char, initial=Initial.objects.get_or_create(initial=initial)[0],
                final=Final.objects.get_or_create(final=final)[0], tone=Tone.objects.get_or_create(tone_number=tone)[0])
            WordPronunciation.objects.create(word=word, pronunciation=pron, position=i)
        return word

    def sentence(self, text, words, french="Je t'attends", **kw):
        expr = Expression.objects.create(text=text, french=french, **kw)
        for position, word in words.items():
            ExpressionWord.objects.create(expression=expr, word=word, position=position)
        return expr

    def setUp(self):
        self.me = self.word("我", [("ng", "ai", 1)], "je", "w-je", "Salutations, Famille")
        self.wait = self.word("等", [("t", "en", 3)], "attendre", "w-attendre")
        self.you = self.word("你", [("ng", "i", 1)], "tu", "w-tu", "Salutations")

    def catalog(self):
        response = self.client.get(reverse("learn_catalog"))
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_page_is_public_and_in_the_menu(self):
        response = self.client.get(reverse("learn"))
        self.assertContains(response, 'id="learn"')
        self.assertContains(response, f'href="{reverse("learn")}"')

    def test_word_fields(self):
        words = {w["id"]: w for w in self.catalog()["words"]}
        self.assertEqual(words["w-je"]["themes"], ["Salutations", "Famille"])
        self.assertEqual(words["w-attendre"]["themes"], [])
        self.assertIn('data-rom="', words["w-je"]["pinyin"])

    def test_both_scripts(self):
        self.word("饮", [("y", "im", 3)], "boire", "w-boire")
        word = next(w for w in self.catalog()["words"] if w["id"] == "w-boire")
        self.assertEqual((word["simp"], word["trad"]), ("饮", "飲"))

    def test_incomplete_words_are_left_out(self):
        self.word("去", [("h", "i", 4)], "  ", "w-sans-sens")
        Word.objects.create(french="sans caractères", english="", mandarin="", platform_id="w-vide")
        self.assertEqual({w["id"] for w in self.catalog()["words"]}, {"w-je", "w-attendre", "w-tu"})

    def test_sentence_in_order_without_punctuation(self):
        self.sentence("我 等 你 。", {2: self.you, 0: self.me, 1: self.wait}, platform_id="e1", category="Salutations")
        sentence = self.catalog()["sentences"][0]
        self.assertEqual([w["simp"] for w in sentence["words"]], ["我", "等", "你"])
        self.assertEqual((sentence["id"], sentence["themes"]), ("e1", ["Salutations"]))

    def test_sentences_with_an_unknown_word_or_too_short_are_left_out(self):
        self.sentence("我 等 佢", {0: self.me, 1: self.wait})
        self.sentence("等 你", {0: self.wait, 1: self.you})
        self.assertEqual(self.catalog()["sentences"], [])

    def test_number_of_queries_does_not_grow_with_the_lexicon(self):
        for i in range(5):
            self.sentence("我 等 你", {0: self.me, 1: self.wait, 2: self.you})
            self.word("去", [("h", "i", 4)], f"aller {i}")
        with self.assertNumQueries(4):
            self.catalog()
