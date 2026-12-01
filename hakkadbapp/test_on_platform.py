"""Un ajout validé que la plateforme a reçu (dernier import : son identifiant
est dans le lexique) sort des listes « en cours » : Validés (« on_platform »),
À enregistrer, Caractères.

Run: python manage.py test hakkadbapp.test_on_platform --settings=hakkadbapp.settings_test
"""
from django.test import TestCase

from .additions import _additions_json, on_platform_ids
from .char_review import addition_chars
from .models import LexiconAddition, Traces, Word
from .recordings import to_record


class OnPlatformTest(TestCase):
    def setUp(self):
        self.received = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1",
                                                       french="chez soi", english="home")
        self.waiting = LexiconAddition.objects.create(kind="word", status="validated", hanzi="斧", pinyin="bu3",
                                                      french="hache", english="axe")
        self.draft = LexiconAddition.objects.create(kind="word", status="draft", hanzi="猫", pinyin="miau1", french="chat")
        for a in (self.received, self.waiting, self.draft):
            a.refresh_from_db()
        # Le dernier import : le lexique reconstruit contient l'ajout reçu, sous son identifiant.
        Word.objects.create(french="chez soi", english="home", mandarin="", platform_id=self.received.platform_id)
        Traces.objects.create(platform_data={"words": {self.received.platform_id: {
            "audio": "a1", "translations": {"primary": "chez soi", "target": "wuk⁵ha¹ 屋下"}}}, "expressions": {}, "themes": {}})

    def test_flag_in_the_list(self):
        by_id = {a["id"]: a for a in _additions_json(LexiconAddition.objects.all())}
        self.assertTrue(by_id[self.received.id]["on_platform"])
        self.assertFalse(by_id[self.waiting.id]["on_platform"])
        self.assertFalse(by_id[self.draft.id]["on_platform"])
        self.assertEqual(on_platform_ids(), {self.received.platform_id})

    def test_not_to_record_any_more(self):
        words, _expressions, _covered, _date = to_record()
        self.assertEqual([w["hanzi"] for w in words if w["origin"] == "Ajout validé"], ["斧"])

    def test_characters_of_additions_on_their_way_only(self):
        chars = addition_chars()
        self.assertIn("斧", chars)
        self.assertIn("猫", chars)
        self.assertNotIn("屋", chars)
