"""« Parcours » : chaque élément à son étape (parcours.items_for, /api/parcours).

Run: python manage.py test hakkadbapp.test_parcours --settings=hakkadbapp.settings_test
"""
from django.contrib.auth.models import Group, User
from django.test import TestCase

from .models import LexiconAddition, RecordedItem, RecordingSession, ReviewComment, Traces, Word
from .parcours import addition_key
from .permissions import READERS_GROUP


class ParcoursTest(TestCase):
    def setUp(self):
        mk = lambda **kw: LexiconAddition.objects.create(kind="word", french="x", **kw)
        self.draft = mk(status="draft", hanzi="猫", pinyin="miau1")
        self.review = mk(status="review", hanzi="狗", pinyin="gieu3")
        self.rejected = mk(status="rejected", hanzi="牛", pinyin="ngiu2")
        self.to_record = mk(status="validated", hanzi="斧", pinyin="bu3")
        self.taken = mk(status="validated", hanzi="刀", pinyin="do1")
        self.ready = mk(status="validated", hanzi="碗", pinyin="von3")
        self.received = mk(status="validated", hanzi="屋下", pinyin="wuk5 ha1")
        for a in LexiconAddition.objects.all():
            a.refresh_from_db()
        self.received.refresh_from_db()
        Word.objects.create(french="chez soi", english="", mandarin="", platform_id=self.received.platform_id)
        # Le dernier import : une entrée du lexique sans audio, l'ajout reçu avec.
        Traces.objects.create(platform_data={"words": {
            "lex1": {"translations": {"primary": "eau", "target": "sui³ 水"}},
            self.received.platform_id: {"audio": "a1", "translations": {"primary": "chez soi", "target": "wuk⁵ha¹ 屋下"}},
        }, "expressions": {}, "themes": {}})
        session = RecordingSession.objects.create(recorded_on="2026-12-01")
        k, f = addition_key(self.taken).split("|")
        RecordedItem.objects.create(kind=k, filename=f, session=session)
        k, f = addition_key(self.ready).split("|")
        RecordedItem.objects.create(kind=k, filename=f, audio_path="enregistrements/word/x.wav", audio_seconds=1.2)
        ReviewComment.objects.create(target_type="addition", target_id=self.review.id, text="ton ?")

    def test_steps(self):
        self.assertEqual(self.client.get("/api/parcours").status_code, 403)
        self.client.force_login(User.objects.create_user("ed"))
        d = self.client.get("/api/parcours").json()
        self.assertEqual([s["id"] for s in d["steps"]],
                         ["brouillon", "a_valider", "a_enregistrer", "prise", "pret", "ereo", "rejete"])
        step = {it["hanzi"]: it["step"] for it in d["items"]}
        self.assertEqual(step, {"猫": "brouillon", "狗": "a_valider", "牛": "rejete", "斧": "a_enregistrer",
                                "刀": "prise", "碗": "pret", "屋下": "ereo", "水": "a_enregistrer"})
        by = {it["hanzi"]: it for it in d["items"]}
        self.assertEqual(by["水"]["origin"], "Lexique")
        self.assertIsNone(by["水"]["addition"])
        self.assertEqual(by["刀"]["rec"]["session"]["on"], "2026-12-01")
        self.assertTrue(by["碗"]["rec"]["audio"])
        self.assertEqual([c["text"] for c in by["狗"]["remarks"]], ["ton ?"])
        self.assertEqual(by["斧"]["key"], "word|bu3.wav")

    def test_readers_see_what_to_record_only(self):
        reader = User.objects.create_user("lect")
        reader.groups.add(Group.objects.get_or_create(name=READERS_GROUP)[0])
        self.client.force_login(reader)
        step = {it["hanzi"]: it["step"] for it in self.client.get("/api/parcours").json()["items"]}
        self.assertEqual(step, {"斧": "a_enregistrer", "刀": "prise", "碗": "pret", "水": "a_enregistrer"})
        self.assertEqual(self.client.get("/parcours/").status_code, 200)
