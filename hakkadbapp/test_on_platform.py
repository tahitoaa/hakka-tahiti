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


class LexiconTwinsTest(TestCase):
    """« Sur e-reo » : un ajout reçu n'est plus un « doublon exact » de sa
    propre entrée ; un ajout validé identique à une entrée du lexique, jamais
    relié, y passe (addition_duplicates.lexicon_twins / relink_to_lexicon)."""

    def setUp(self):
        from .models import Expression
        self.received = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="我 爱 屋家",
                                                       pinyin="ngai2 oi4 wuk5ka1", french="j'aime la maison")
        self.received.refresh_from_db()
        Expression.objects.create(text="我 爱 屋家", rendering="ngai2 oi4 wuk5ka1 我爱屋家", french="j'aime la maison",
                                  platform_id=self.received.platform_id)
        # Reçu (ou déjà présent) sous un autre identifiant, jamais relié.
        self.twin = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="食 饭",
                                                   pinyin="sit8 fan6", french="manger (le repas)")
        Expression.objects.create(text="食 饭", rendering="sit8 fan6 食饭", french="manger", platform_id="e-old")
        # Mêmes caractères et pinyin, autre sens : pas la même entrée.
        self.other_sense = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="行 路",
                                                          pinyin="hang2 lu6", french="voyager")
        Expression.objects.create(text="行 路", rendering="hang2 lu6 行路", french="marcher", platform_id="e-walk")

    def test_received_is_not_a_duplicate_of_its_entry(self):
        from .addition_duplicates import report
        dups = report()
        self.assertNotIn(self.received.id, dups)
        self.assertEqual(dups[self.twin.id]["relation"], "exact")

    def test_twins_move_to_on_platform(self):
        from django.contrib.auth.models import Group, User
        from .addition_duplicates import lexicon_twins

        self.assertEqual([(it["id"], tw["platform_id"]) for it, tw in lexicon_twins()], [(self.twin.id, "e-old")])
        url = "/api/ajouts/doublons-lexique"
        editor = User.objects.create_user("ed")
        self.client.force_login(editor)
        twins = self.client.post(url, {}, content_type="application/json")
        self.assertEqual([t["id"] for t in twins.json()["twins"]], [self.twin.id])
        self.assertEqual(self.client.post(url, {"link": [self.twin.id]}, content_type="application/json").status_code, 403)
        editor.groups.add(Group.objects.get_or_create(name="Validateurs")[0])
        self.assertEqual(self.client.post(url, {"link": [self.twin.id]}, content_type="application/json").json()["linked"], [self.twin.id])
        self.twin.refresh_from_db()
        self.assertEqual(self.twin.platform_id, "e-old")
        by_id = {a["id"]: a for a in _additions_json(LexiconAddition.objects.all())}
        self.assertTrue(by_id[self.twin.id]["on_platform"])
        self.assertFalse(by_id[self.other_sense.id]["on_platform"])
        self.assertEqual(lexicon_twins(), [])
