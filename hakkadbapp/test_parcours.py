"""« Parcours » : chaque élément à son étape (parcours.items_for, /api/parcours).

Run: python manage.py test hakkadbapp.test_parcours --settings=hakkadbapp.settings_test
"""
from django.contrib.auth.models import Group, User
from django.test import TestCase
from django.utils import timezone

from .models import LexiconAddition, RecordedAudio, RecordedItem, RecordingSession, ReviewComment, Traces, Word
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
        ready = RecordedItem.objects.create(kind=k, filename=f)
        # Enregistré seul, déjà écouté et accepté : prêt.
        RecordedAudio.objects.create(item=ready, path="a-enregistrer/word/x.wav", seconds=1.2, accepted_at=timezone.now())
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


class AudioVersionsTest(TestCase):
    """Chacun sa version audio d'un élément (une au plus), lisible par tous les membres."""

    def setUp(self):
        from unittest import mock

        self.a = User.objects.create_user("a")
        self.b = User.objects.create_user("b")
        self.reader = User.objects.create_user("lect")
        self.reader.groups.add(Group.objects.get_or_create(name=READERS_GROUP)[0])
        patches = [mock.patch("hakkadbapp.transcripts.signed_audio_url", lambda path: f"https://s/{path}"),
                   mock.patch("hakkadbapp.transcripts.delete_objects", lambda paths: self.deleted.extend(paths))]
        self.deleted = []
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def save(self, user, hexa):
        self.client.force_login(user)
        path = f"a-enregistrer/word/{hexa * 32}.wav"
        return self.client.post("/api/a-enregistrer/audio/enregistre", {
            "kind": "word", "filename": "bu3.wav", "hanzi": "斧", "pinyin": "bu3", "path": path, "seconds": 1.5},
            content_type="application/json").json()["recorded"]

    def test_one_version_per_person_side_by_side(self):
        self.save(self.a, "a")
        self.save(self.b, "b")
        rec = self.save(self.a, "c")             # a refait la sienne : remplacée, pas ajoutée
        self.assertEqual(RecordedAudio.objects.count(), 2)
        self.assertEqual(self.deleted, [f"a-enregistrer/word/{'a' * 32}.wav"])
        self.assertEqual(sorted((v["by"], v["mine"]) for v in rec["versions"]), [("a", True), ("b", False)])
        # La plus récente est retenue (celle que a vient de refaire).
        self.assertEqual([v["by"] for v in rec["versions"] if v["retained"]], ["a"])

    def test_others_can_listen(self):
        self.save(self.a, "a")
        self.client.force_login(self.reader)
        vid = RecordedAudio.objects.get().id
        urls = self.client.post("/api/a-enregistrer/audio/ecouter", {"items": ["word|bu3.wav", f"v|{vid}"]},
                                content_type="application/json").json()["urls"]
        self.assertEqual(urls, {"word|bu3.wav": f"https://s/a-enregistrer/word/{'a' * 32}.wav",
                                f"v|{vid}": f"https://s/a-enregistrer/word/{'a' * 32}.wav"})
        self.client.logout()
        self.assertEqual(self.client.post("/api/a-enregistrer/audio/ecouter", {"items": ["word|bu3.wav"]},
                                          content_type="application/json").status_code, 403)

    def test_delete_and_choose(self):
        self.save(self.a, "a")
        self.save(self.b, "b")
        va, vb = RecordedAudio.objects.get(user=self.a), RecordedAudio.objects.get(user=self.b)
        self.client.force_login(self.reader)       # ni la sienne, ni éditeur
        url = f"/api/a-enregistrer/audio/version/{va.id}"
        self.assertEqual(self.client.post(url, {"action": "delete"}, content_type="application/json").status_code, 403)
        self.assertEqual(self.client.post(url, {"action": "choose"}, content_type="application/json").status_code, 403)
        self.client.force_login(self.a)            # un membre (éditeur) retient celle de a, la plus ancienne
        rec = self.client.post(url, {"action": "choose"}, content_type="application/json").json()["recorded"]
        self.assertEqual([v["by"] for v in rec["versions"] if v["retained"]], ["a"])
        self.client.force_login(self.b)
        self.client.post(f"/api/a-enregistrer/audio/version/{vb.id}", {"action": "delete"}, content_type="application/json")
        self.assertEqual(list(RecordedAudio.objects.values_list("user__username", flat=True)), ["a"])


class AudioCheckTest(TestCase):
    """Un audio enregistré seul (hors prise) attend dans « 🎧 Prises » qu'un
    éditeur l'écoute et l'accepte avant d'être prêt (Validés, zip)."""

    def setUp(self):
        self.ed = User.objects.create_user("ed")
        self.item = RecordedItem.objects.create(kind="word", filename="von3.wav", hanzi="碗", pinyin="von3")
        self.audio = RecordedAudio.objects.create(item=self.item, user=self.ed, path="a-enregistrer/word/" + "1" * 32 + ".wav", seconds=0.9)

    def test_to_check_until_accepted(self):
        from .parcours import _rec_step

        item = RecordedItem.objects.prefetch_related("audios").get(id=self.item.id)
        self.assertTrue(item.to_check())
        self.assertEqual(_rec_step(item), "prise")
        self.client.force_login(self.ed)
        r = self.client.post("/api/a-enregistrer/audio/accepter", {"items": ["word|von3.wav", "word|absent.wav"]},
                             content_type="application/json")
        self.assertEqual(r.status_code, 200)
        rec = r.json()["recorded"]
        self.assertEqual(len(rec), 1)
        self.assertFalse(rec[0]["to_check"])
        self.assertTrue(rec[0]["versions"][0]["accepted"])
        item = RecordedItem.objects.prefetch_related("audios").get(id=self.item.id)
        self.assertEqual(_rec_step(item), "pret")

    def test_items_in_a_take_need_no_check(self):
        self.item.session = RecordingSession.objects.create(recorded_on="2026-12-01")
        self.item.save()
        self.assertFalse(RecordedItem.objects.get(id=self.item.id).to_check())

    def test_a_new_file_must_be_checked_again(self):
        from unittest import mock

        self.audio.accepted_at = timezone.now()
        self.audio.save()
        self.client.force_login(self.ed)
        with mock.patch("hakkadbapp.recordings._drop_audio"):
            r = self.client.post("/api/a-enregistrer/audio/enregistre", {
                "kind": "word", "filename": "von3.wav", "path": "a-enregistrer/word/" + "2" * 32 + ".wav", "seconds": 1.0},
                content_type="application/json")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["recorded"]["to_check"])

    def test_trimming_replaces_the_file_only(self):
        from unittest import mock

        self.audio.accepted_at = timezone.now()
        self.audio.save()
        old, new = self.audio.path, "a-enregistrer/word/" + "2" * 32 + ".wav"
        url = f"/api/a-enregistrer/audio/version/{self.audio.id}"
        self.client.force_login(self.ed)
        with mock.patch("hakkadbapp.recordings._drop_audio") as drop:
            for path in ("", "e-reo/x.mp3", new.replace("word", "expression")):
                r = self.client.post(url, {"action": "trim", "path": path}, content_type="application/json")
                self.assertEqual(r.status_code, 400)
            drop.assert_not_called()
            r = self.client.post(url, {"action": "trim", "path": new, "seconds": 0.5}, content_type="application/json")
            drop.assert_called_once_with(old)
        self.assertFalse(r.json()["recorded"]["to_check"])
        audio = RecordedAudio.objects.get()
        self.assertEqual((audio.path, audio.seconds, audio.user, audio.updated_at), (new, 0.5, self.ed, self.audio.updated_at))

    def test_trimming_someone_elses_version_needs_an_editor(self):
        reader = User.objects.create_user("autre")
        reader.groups.add(Group.objects.get_or_create(name="Lecteurs")[0])
        self.client.force_login(reader)
        r = self.client.post(f"/api/a-enregistrer/audio/version/{self.audio.id}",
                             {"action": "trim", "path": "a-enregistrer/word/" + "2" * 32 + ".wav"}, content_type="application/json")
        self.assertEqual(r.status_code, 403)

    def test_readers_cannot_accept(self):
        reader = User.objects.create_user("lect")
        reader.groups.add(Group.objects.get_or_create(name=READERS_GROUP)[0])
        self.client.force_login(reader)
        r = self.client.post("/api/a-enregistrer/audio/accepter", {"items": ["word|von3.wav"]}, content_type="application/json")
        self.assertEqual(r.status_code, 403)
        self.assertIsNone(RecordedAudio.objects.get(id=self.audio.id).accepted_at)

    def test_not_in_the_zip_before_acceptance(self):
        from .platform_package import stored_recordings

        self.assertEqual(stored_recordings(), {})
        self.audio.accepted_at = timezone.now()
        self.audio.save()
        self.assertIn("von3.wav", stored_recordings())
