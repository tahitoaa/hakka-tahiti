"""Corrections e-reo (platform_corrections.corrections) : la sorte de chaque
remarque et les champs à copier un par un, sans l'identifiant e-reo.

Run: python manage.py test hakkadbapp.test_ereo_copy --settings=hakkadbapp.settings_test
"""
from django.test import TestCase

from .models import ReviewComment, Traces, Word
from .platform_corrections import corrections


class EreoCopyTest(TestCase):
    def test_types_and_fields(self):
        Traces.objects.create(platform_data={"themes": {"t1": {"translations": {"primary": "Maison"}}}, "expressions": {},
                                             "words": {"w1": {"themes": ["t1"], "translations": {
                                                 "primary": "Maison", "secondary": "", "target": "wuk⁵ka¹ 屋家"}}}})
        w = Word.objects.create(french="Maison", english="", mandarin="", platform_id="w1")
        mk = lambda **kw: ReviewComment.objects.create(target_type="word", target_id=w.id, status="todo", **kw)
        style = mk(kind="correction", field="french", current_value="Maison", proposed_value="maison", text="minuscule")
        empty = mk(kind="comment", field="english", current_value="", proposed_value="house", text="anglais manquant")
        merged = mk(kind="comment", text="Fusion de l'ajout « 屋家 » — à vérifier / reporter : thèmes : Maison.")
        by_id = {i["id"]: i for i in corrections()[0]}
        self.assertEqual([by_id[r.id]["type"] for r in (style, empty, merged)], ["style", "vide", "doublon"])
        self.assertEqual(by_id[style.id]["copy"], {"french": "maison", "hakka": "wuk⁵ka¹ 屋家", "english": "", "themes": "Maison"})
        self.assertEqual(by_id[style.id]["changed"], "french")
        self.assertEqual((by_id[empty.id]["copy"]["english"], by_id[empty.id]["changed"]), ("house", "english"))
        self.assertNotIn("w1", by_id[style.id]["instruction"])
