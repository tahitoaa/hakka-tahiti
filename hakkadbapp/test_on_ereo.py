"""Egress : l'instantané de la plateforme lu une fois par import ; et le
ménage des audios déjà sur e-reo (recordings.on_ereo, /api/a-enregistrer/sur-ereo).

Run: python manage.py test hakkadbapp.test_on_ereo --settings=hakkadbapp.settings_test
"""
import json
from unittest import mock

from django.contrib.auth.models import User
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext

from .models import RecordedAudio, RecordedItem, RecordingSession, Traces
from .views import get_latest_platform_snapshot


def platform(words):
    return {"words": words, "expressions": {
        "e1": {"audio": "x", "translations": {"primary": "ma maison", "target": "ngai¹ vuk⁵ka¹ 我屋家"}}}, "themes": {}}


class SnapshotCacheTest(TestCase):
    def test_json_read_once_per_import(self):
        Traces.objects.create(platform_data=platform({}))
        get_latest_platform_snapshot()
        with CaptureQueriesContext(connection) as q:
            snap = get_latest_platform_snapshot()
        self.assertEqual(len(q), 1)
        self.assertNotIn("platform_data", q[0]["sql"].split("FROM")[0])
        self.assertIn("e1", snap.platform_data["expressions"])
        Traces.objects.create(platform_data={"words": {"w9": {}}, "expressions": {}})
        self.assertIn("w9", get_latest_platform_snapshot().platform_data["words"])


class OnEreoTest(TestCase):
    def setUp(self):
        self.owner = User.objects.create_superuser("o", password="o")
        Traces.objects.create(platform_data=platform({
            "w1": {"audio": "a", "translations": {"primary": "eau", "target": "sui³ 水"}},
            "w2": {"translations": {"primary": "feu", "target": "fo³ 火"}},
        }))
        self.session = RecordingSession.objects.create(recorded_on="2026-12-01", audio_path="a-enregistrer/prises/1.wav")
        self.water = RecordedItem.objects.create(kind="word", filename="sui3.wav", hanzi="水", session=self.session)
        self.house = RecordedItem.objects.create(kind="expression", filename="我屋家.wav", hanzi="我屋家", session=self.session)
        self.fire = RecordedItem.objects.create(kind="word", filename="fo3.wav", hanzi="火")
        for i, it in enumerate((self.water, self.house, self.fire)):
            RecordedAudio.objects.create(item=it, path=f"a-enregistrer/{i}.wav", seconds=1)
        self.client.force_login(self.owner)

    def test_list(self):
        res = self.client.get("/api/a-enregistrer/sur-ereo", HTTP_ACCEPT="application/json").json()
        self.assertEqual(sorted(i["filename"] for i in res["items"]), ["sui3.wav", "我屋家.wav"])
        self.assertEqual([s["id"] for s in res["sessions"]], [self.session.id])

    def test_session_kept_while_an_item_is_missing(self):
        self.fire.session = self.session
        self.fire.save()
        res = self.client.get("/api/a-enregistrer/sur-ereo", HTTP_ACCEPT="application/json").json()
        self.assertEqual(res["sessions"], [])

    def test_delete_needs_confirmation_and_removes_files(self):
        res = self.client.post("/api/a-enregistrer/sur-ereo", "{}", content_type="application/json")
        self.assertEqual(res.status_code, 400)
        with mock.patch("hakkadbapp.transcripts.delete_objects") as delete:
            res = self.client.post("/api/a-enregistrer/sur-ereo", json.dumps({"confirm": True}),
                                   content_type="application/json").json()
        self.assertEqual((res["deleted_audios"], res["deleted_sessions"]), (2, 1))
        deleted = delete.call_args[0][0]
        self.assertEqual(sorted(deleted), ["a-enregistrer/0.wav", "a-enregistrer/1.wav", "a-enregistrer/prises/1.wav"])
        self.assertEqual(list(RecordedAudio.objects.values_list("item_id", flat=True)), [self.fire.id])
        self.assertEqual(RecordedItem.objects.count(), 3)
        self.session.refresh_from_db()
        self.assertEqual(self.session.audio_path, "")

    def test_owner_only(self):
        self.client.force_login(User.objects.create_user("e", password="e"))
        self.assertEqual(self.client.get("/api/a-enregistrer/sur-ereo", HTTP_ACCEPT="application/json").status_code, 403)
