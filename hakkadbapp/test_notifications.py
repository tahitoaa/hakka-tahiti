"""Notifications (notifications.py) : les ajouts et changements de statut des autres."""
import json

from django.contrib.auth.models import Group, User
from django.test import TestCase

from .models import Activity, LexiconAddition
from .permissions import VALIDATORS_GROUP


class NotificationsTest(TestCase):
    def setUp(self):
        self.ana = User.objects.create_user("ana", first_name="Ana")
        self.charles = User.objects.create_user("charles", first_name="Charles")
        self.charles.groups.add(Group.objects.get_or_create(name=VALIDATORS_GROUP)[0])

    def add(self, user, **kw):
        fields = dict(kind="word", status="draft", hanzi="猫", pinyin="miau1", french="chat", english="cat",
                      created_by=user, updated_by=user)
        fields.update(kw)
        return LexiconAddition.objects.create(**fields)

    def feed(self, user, **params):
        self.client.force_login(user)
        return self.client.get("/api/notifications", params).json()

    def test_creation_and_status_change_are_recorded(self):
        a = self.add(self.ana)
        a = LexiconAddition.objects.get(id=a.id)
        a.status, a.updated_by = "review", self.ana
        a.save()
        a.french = "chat noir"           # pas un changement de statut
        a.save()
        kinds = list(Activity.objects.order_by("id").values_list("kind", "old_status", "new_status"))
        self.assertEqual(kinds, [("added", "", "draft"), ("status", "draft", "review")])

    def test_ai_suggestions_wait_until_kept(self):
        ai = User.objects.create_user("ia")
        a = self.add(ai, ai_pending=True)
        self.assertFalse(Activity.objects.exists())
        a = LexiconAddition.objects.get(id=a.id)
        a.ai_pending, a.updated_by = False, self.ana
        a.save()
        act = Activity.objects.get()
        self.assertEqual((act.kind, act.actor), ("added", self.ana))

    def test_one_sees_the_others_not_oneself(self):
        self.add(self.ana)
        mine = self.feed(self.ana)
        self.assertEqual((mine["unread"], mine["groups"]), (0, []))
        theirs = self.feed(self.charles)
        self.assertEqual(theirs["unread"], 1)
        self.assertEqual(theirs["groups"][0]["who"], "Ana")
        self.assertEqual(theirs["groups"][0]["items"][0]["hanzi"], "猫")

    def test_bulk_validation_is_one_grouped_line(self):
        ids = [self.add(self.ana, status="review", hanzi=h).id for h in ("猫", "狗", "牛")]
        self.client.force_login(self.charles)
        r = self.client.post("/api/ajouts/lot", json.dumps({"ids": ids, "status": "validated"}), content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        g = self.feed(self.ana)["groups"]
        self.assertEqual(len(g), 1)
        self.assertEqual((g[0]["who"], g[0]["count"], g[0]["status"], g[0]["step"]), ("Charles", 3, "validated", "valides"))
        self.assertIn("a validé 3 ajouts", g[0]["text"])

    def test_opening_marks_everything_read(self):
        self.add(self.ana)
        self.assertEqual(self.feed(self.charles, count=1)["unread"], 1)
        self.assertEqual(self.client.post("/api/notifications/vues").status_code, 200)
        self.assertEqual(self.feed(self.charles, count=1)["unread"], 0)
        self.add(self.ana, hanzi="狗")
        data = self.feed(self.charles)
        self.assertEqual(data["unread"], 1)
        self.assertEqual([g["new"] for g in data["groups"]], [True])   # les deux ajouts d'Ana, regroupés
        self.assertEqual(data["groups"][0]["count"], 2)

    def test_bell_in_the_header_for_editors_only(self):
        self.add(self.ana)
        self.client.force_login(self.charles)
        html = self.client.get("/").content.decode()
        self.assertIn('id="notif-bell"', html)
        self.assertIn('data-count="1"', html)
        self.client.logout()
        self.assertNotIn('id="notif-bell"', self.client.get("/").content.decode())
