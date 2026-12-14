"""Les expressions du lexique pour le bandeau « ⚠ Doublon » de la Saisie
(api/lexique-expressions, DuplicateAlert.js) : caractères et pinyin séparés,
réservées aux éditeurs.

Run: python manage.py test hakkadbapp.test_lexicon_expressions --settings=hakkadbapp.settings_test
"""
from django.contrib.auth.models import Group, User
from django.test import TestCase
from django.urls import reverse

from .models import Expression
from .permissions import READERS_GROUP


class LexiconExpressionsTest(TestCase):
    def setUp(self):
        Expression.objects.create(text="我 爱 屋家", rendering="ngai2 oi4 wuk5ka1 我爱屋家", french="j'aime la maison",
                                  english="I love home")

    def test_editor_gets_hanzi_and_pinyin(self):
        self.client.force_login(User.objects.create_superuser("owner", password="x"))
        data = self.client.get(reverse("lexicon_expressions")).json()
        [e] = data["expressions"]
        self.assertEqual(e["french"], "j'aime la maison")
        self.assertIn("屋家", e["hanzi"])
        self.assertIn("wuk5", e["pinyin"])
        self.assertNotIn("屋", e["pinyin"])

    def test_reader_refused(self):
        reader = User.objects.create_user("lecteur", password="x")
        reader.groups.add(Group.objects.create(name=READERS_GROUP))
        self.client.force_login(reader)
        self.assertEqual(self.client.get(reverse("lexicon_expressions")).status_code, 403)
