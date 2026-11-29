"""Page « Plateforme » : aller-retour avec e-reo sans doublon ni maillage cassé.

Invariants vérifiés (voir doc/spec_plateforme_identifiants.md) :
- l'identifiant plateforme est la seule identité d'un mot ou d'une
  expression : réimporter, corriger une traduction ou insérer d'autres
  éléments ne crée ni ne perd aucun élément, et ne déplace ni remarque ni
  maillage édité ;
- le maillage mot ↔ expression (ExpressionWord) reste celui de la
  plateforme (components) d'un import à l'autre ;
- le zip pour e-reo : une correction garde l'identifiant et tout le JSON
  de l'élément sauf le champ corrigé ; un élément n'y figure qu'une fois ;
  un ajout déjà reçu par e-reo (même identifiant, ou relié au sien) n'est
  plus proposé.

Le cas marqué @expectedFailure est un défaut connu, laissé visible (il
passera en « unexpected success » une fois corrigé).

Run: python manage.py test hakkadbapp.test_platform_roundtrip --settings=hakkadbapp.settings_test
"""
import copy
import unittest

from django.test import TestCase

from .management.commands.platform_to_vercel import run_import
from .models import Expression, ExpressionNote, ExpressionWord, LexiconAddition, ReviewComment, Traces, Word
from .platform_package import build, relink_additions

THEMES = {"t1": {"translations": {"primary": "Maison", "secondary": "Home", "target": ""}}}


def w(target, primary, secondary="", in_expression=(), audio="", themes=()):
    return {"audio": audio, "gloss_code": [], "image": "", "in_expression": list(in_expression), "level": 1,
            "part_of_speech": "n", "themes": list(themes), "variants": {},
            "translations": {"primary": primary, "secondary": secondary, "target": target}}


def e(target, primary, components, secondary="", audio="", themes=()):
    return {"audio": audio, "components": dict(components), "level": 2, "themes": list(themes),
            "translations": {"primary": primary, "secondary": secondary, "target": target}}


# Deux homographes 着 : la lecture (zok⁶ / chok⁵) seule les distingue.
# « porter » (le plus court) serait choisi par défaut sur les seuls caractères.
WORDS = {
    "w1": w("wuk⁵ka¹ 屋家", "maison", "house", ["e1"], themes=["t1"]),
    "w2": w("ngai² 我", "moi", "me", ["e1", "e2"], audio="aud-2"),
    "w3": w("oi⁴ 爱", "aimer", "love", ["e1"]),
    "w4": w("zok⁶ 着", "porter", "wear"),
    "w5": w("chok⁵ 着", "atteindre le but", "reach", ["e2"]),
}
EXPRESSIONS = {
    "e1": e("ngai² oi⁴ wuk⁵ka¹ 我爱屋家", "J'aime ma maison",
            {"ngai² 我": "w2", "oi⁴ 爱": "w3", "wuk⁵ka¹ 屋家": "w1"}, themes=["t1"]),
    "e2": e("ngai² chok⁵ 我着", "J'y suis arrivé", {"ngai² 我": "w2", "chok⁵ 着": "w5"}),
}


def corpus():
    return copy.deepcopy(WORDS), copy.deepcopy(EXPRESSIONS), copy.deepcopy(THEMES)


def mesh():
    """{identifiant d'expression: [identifiants de ses mots, dans l'ordre]}."""
    out = {}
    for ew in ExpressionWord.objects.select_related("expression", "word").order_by("expression_id", "position"):
        out.setdefault(ew.expression.platform_id, []).append(ew.word.platform_id if ew.word else None)
    return out


def ids(model):
    return sorted(model.objects.values_list("platform_id", flat=True))


def set_snapshot(words, expressions, themes=THEMES):
    Traces.objects.all().delete()
    Traces.objects.create(platform_data={"words": words, "expressions": expressions, "themes": themes})


class ImportIdentityTest(TestCase):
    """Import d'un export de la plateforme (run_import)."""

    def test_mesh_follows_the_platform_components(self):
        run_import(*corpus(), "export.zip")
        self.assertEqual(mesh()["e1"], ["w2", "w3", "w1"])

    def test_homograph_linked_by_its_reading(self):
        # Deux homographes connus : sur ses seuls caractères, le segment irait
        # au premier par ordre de traduction (« porter », w4) ; la lecture du
        # target (chok⁵) est ajoutée en précision, « 着:chok⁵ ».
        run_import(*corpus(), "export.zip")
        self.assertEqual(mesh()["e2"], ["w2", "w5"])
        self.assertEqual(Expression.objects.get(platform_id="e2").text, "我 着:chok⁵")
        self.assertEqual(mesh()["e1"], ["w2", "w3", "w1"])  # sans homographe : texte inchangé
        self.assertEqual(Expression.objects.get(platform_id="e1").text, "我 爱 屋家")

    def test_homograph_reading_matched_exactly(self):
        # « a¹ » est contenu dans « ka¹ » : la précision doit viser la lecture exacte.
        words, expressions, themes = corpus()
        words["wa"] = w("a¹ 阿", "préfixe")
        words["wk"] = w("ka¹ 阿", "autre lecture (plus long à trier)")
        expressions["ea"] = e("ka¹ ngai² 阿我", "test", {"ka¹ 阿": "wk", "ngai² 我": "w2"})
        expressions["eb"] = e("a¹ ngai² 阿我", "test bis", {"a¹ 阿": "wa", "ngai² 我": "w2"})
        run_import(words, expressions, themes, "export.zip")
        self.assertEqual((mesh()["ea"], mesh()["eb"]), (["wk", "w2"], ["wa", "w2"]))

    def test_reimporting_the_same_export_changes_nothing(self):
        run_import(*corpus(), "export.zip")
        before = (ids(Word), ids(Expression), mesh())
        result = run_import(*corpus(), "export.zip")
        self.assertEqual((ids(Word), ids(Expression), mesh()), before)
        self.assertEqual((result["words"], result["expressions"]), (5, 2))
        self.assertEqual(Word.objects.count(), 5)

    def test_corrected_translations_update_in_place(self):
        run_import(*corpus(), "export.zip")
        before = mesh()
        words, expressions, themes = corpus()
        words["w1"]["translations"]["primary"] = "maison familiale"
        expressions["e1"]["translations"]["secondary"] = "I love my home"
        run_import(words, expressions, themes, "export2.zip")
        self.assertEqual(ids(Word), ["w1", "w2", "w3", "w4", "w5"])
        self.assertEqual(Word.objects.get(platform_id="w1").french, "maison familiale")
        self.assertEqual(Expression.objects.get(platform_id="e1").english, "I love my home")
        self.assertEqual(mesh(), before)

    def test_remarks_and_edited_mesh_follow_the_platform_id(self):
        run_import(*corpus(), "export.zip")
        w1, e1 = Word.objects.get(platform_id="w1"), Expression.objects.get(platform_id="e1")
        rw = ReviewComment.objects.create(target_type="word", target_id=w1.id, kind="correction", field="english",
                                          current_value="house", proposed_value="home", status="todo", text="x")
        re_ = ReviewComment.objects.create(target_type="expression", target_id=e1.id, text="à vérifier")
        ExpressionNote.objects.create(platform_id="e1", excel_format="我 爱 屋家:maison", commentaire="vu")
        # Un nouveau mot qui se range avant tous les autres : les clés Django changent.
        words, expressions, themes = corpus()
        words["w0"] = w("yit⁵ 一", "un", "one")
        result = run_import(words, expressions, themes, "export2.zip")
        rw.refresh_from_db(); re_.refresh_from_db()
        self.assertEqual(Word.objects.get(id=rw.target_id).platform_id, "w1")
        self.assertEqual(Expression.objects.get(id=re_.target_id).platform_id, "e1")
        self.assertEqual((result["moved"], result["orphaned"]), (2, 0))
        note = ExpressionNote.objects.get(platform_id="e1")
        self.assertEqual((note.excel_format, note.commentaire), ("我 爱 屋家:maison", "vu"))
        self.assertEqual(ExpressionNote.objects.count(), 1)

    def test_remark_on_a_removed_item_is_not_moved_to_another(self):
        run_import(*corpus(), "export.zip")
        w4 = Word.objects.get(platform_id="w4")
        r = ReviewComment.objects.create(target_type="word", target_id=w4.id, text="à vérifier")
        words, expressions, themes = corpus()
        del words["w4"]
        result = run_import(words, expressions, themes, "export2.zip")
        r.refresh_from_db()
        self.assertEqual(result["orphaned"], 1)
        self.assertFalse(Word.objects.filter(id=r.target_id).exists())


class RelinkAdditionsTest(TestCase):
    """Après un import : les ajouts validés reçus par e-reo."""

    def addition(self, **kw):
        a = LexiconAddition.objects.create(**{"kind": "word", "status": "validated", **kw})
        a.refresh_from_db()
        return a

    def test_addition_kept_under_its_own_id_is_no_longer_pending(self):
        a = self.addition(hanzi="屋下", pinyin="wuk5 ha1", french="chez soi")
        words, expressions, themes = corpus()
        words[a.platform_id] = w("wuk⁵ha¹ 屋下", "chez soi")
        run_import(words, expressions, themes, "export.zip")
        a.refresh_from_db()
        self.assertEqual(Word.objects.filter(platform_id=a.platform_id).count(), 1)
        self.assertEqual(build(additions=True)["items"], [])

    def test_addition_received_under_a_new_id_takes_it_and_is_not_resent(self):
        a = self.addition(hanzi="屋下", pinyin="wuk5 ha1", french="chez soi")
        x = self.addition(kind="expression", hanzi="我 爱 屋下 ，", pinyin="ngai2 oi4 wuk5 ha1 ，", french="j'aime être chez moi")
        words, expressions, themes = corpus()
        words["ereo-w"] = w("wuk⁵ha¹ 屋下", "chez soi")
        # Format réel de la plateforme : la ponctuation est un jeton à part côté pinyin.
        expressions["ereo-e"] = e("ngai² oi⁴ wuk⁵ha¹ , 我爱屋下，", "j'aime être chez moi",
                                  {"ngai² 我": "w2", "oi⁴ 爱": "w3", "wuk⁵ha¹ 屋下": "ereo-w"})
        result = run_import(words, expressions, themes, "export.zip")
        a.refresh_from_db(); x.refresh_from_db()
        self.assertEqual(result["linked"], 2)
        self.assertEqual((a.platform_id, x.platform_id), ("ereo-w", "ereo-e"))
        self.assertEqual(build(additions=True)["items"], [])
        self.assertEqual(mesh()["ereo-e"], ["w2", "w3", "ereo-w"])  # « ， » : ponctuation, sans mot

    def test_ambiguous_match_is_not_linked(self):
        a = self.addition(hanzi="屋下", pinyin="wuk5 ha1")
        old = a.platform_id
        words = {"p1": w("wuk⁵ha¹ 屋下", "chez soi"), "p2": w("wuk⁵ha¹ 屋下", "en bas")}
        self.assertEqual(relink_additions(words, {}), 0)
        a.refresh_from_db()
        self.assertEqual(a.platform_id, old)

    def test_an_id_already_held_by_another_addition_is_not_taken(self):
        self.addition(hanzi="屋", pinyin="wuk5", platform_id="p1", status="draft")
        a = self.addition(hanzi="屋下", pinyin="wuk5 ha1")
        old = a.platform_id
        self.assertEqual(relink_additions({"p1": w("wuk⁵ha¹ 屋下", "chez soi")}, {}), 0)
        a.refresh_from_db()
        self.assertEqual(a.platform_id, old)

    def test_only_validated_additions_and_same_kind(self):
        d = self.addition(hanzi="屋下", pinyin="wuk5 ha1", status="draft")
        x = self.addition(kind="expression", hanzi="屋下", pinyin="wuk5 ha1")
        old = (d.platform_id, x.platform_id)
        self.assertEqual(relink_additions({"p1": w("wuk⁵ha¹ 屋下", "chez soi")}, {}), 0)
        d.refresh_from_db(); x.refresh_from_db()
        self.assertEqual((d.platform_id, x.platform_id), old)


class PackageTest(TestCase):
    """« Préparer un zip pour e-reo » (platform_package.build)."""

    def setUp(self):
        set_snapshot(*corpus()[:2])

    def remark(self, kind, platform_id, field, proposed, status="todo"):
        model = Word if kind == "word" else Expression
        obj = model.objects.get_or_create(platform_id=platform_id, defaults={"french": "x"})[0]
        return ReviewComment.objects.create(target_type=kind, target_id=obj.id, kind="correction", field=field,
                                            proposed_value=proposed, status=status, text="x")

    def test_correction_changes_only_the_corrected_field(self):
        self.remark("word", "w2", "english", "I")
        self.remark("expression", "e1", "french", "J'aime notre maison")
        by_id = {i["id"]: i for i in build(corrections=True)["items"]}
        self.assertEqual(set(by_id), {"w2", "e1"})
        expected_w2 = copy.deepcopy(WORDS["w2"]); expected_w2["translations"]["secondary"] = "I"
        expected_e1 = copy.deepcopy(EXPRESSIONS["e1"]); expected_e1["translations"]["primary"] = "J'aime notre maison"
        # Même identifiant, même target, mêmes components / in_expression / audio / thèmes.
        self.assertEqual(by_id["w2"]["payload"], expected_w2)
        self.assertEqual(by_id["e1"]["payload"], expected_e1)
        self.assertTrue(all(i["origin"] == "platform" for i in by_id.values()))

    def test_several_corrections_of_one_item_make_one_item(self):
        self.remark("word", "w1", "english", "home")
        self.remark("word", "w1", "french", "foyer")
        [item] = build(corrections=True)["items"]
        self.assertEqual(item["payload"]["translations"],
                         {"primary": "foyer", "secondary": "home", "target": "wuk⁵ka¹ 屋家"})
        self.assertEqual(len(item["changes"]), 2)

    def test_only_todo_corrections_and_only_platform_fields(self):
        self.remark("word", "w1", "english", "home", status="open")
        self.remark("word", "w1", "english", "home", status="applied")
        self.remark("word", "w3", "pinyin", "oi3")
        r = build(corrections=True)
        self.assertEqual(r["items"], [])
        self.assertTrue(any("ne se corrige pas par le zip" in m for m in r["warnings"]))

    def test_correction_audio_and_addition_never_duplicate_an_id(self):
        self.remark("word", "w1", "english", "home")
        a = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1", french="chez soi")
        a.refresh_from_db()
        r = build(["wuk5ka1.wav", "wuk5ha1.wav"], additions=True, corrections=True)
        found = [(i["id"], i["file"]) for i in r["items"]]
        self.assertEqual(sorted(found), sorted([("w1", "wuk5ka1.wav"), (a.platform_id, "wuk5ha1.wav")]))
        self.assertEqual(r["items"][0]["payload"]["translations"]["secondary"], "home")

    def test_addition_already_on_the_platform_is_not_proposed(self):
        a = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1")
        a.refresh_from_db()
        words, expressions, _ = corpus()
        words[a.platform_id] = w("wuk⁵ha¹ 屋下", "chez soi")
        set_snapshot(words, expressions)
        self.assertEqual(build(["wuk5ha1.wav"], additions=True)["items"][0]["origin"], "platform")
        self.assertEqual([i["id"] for i in build(additions=True)["items"]], [])

    def test_addition_mesh_uses_platform_ids_and_new_word_ids(self):
        word = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1")
        x1 = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="我 爱 屋下", pinyin="ngai2 oi4 wuk5 ha1")
        x2 = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="屋下 我", pinyin="wuk5 ha1 ngai2")
        for a in (word, x1, x2):
            a.refresh_from_db()
        by_id = {i["id"]: i["payload"] for i in build(additions=True)["items"]}
        self.assertEqual(by_id[x1.platform_id]["components"],
                         {"ngai² 我": "w2", "oi⁴ 爱": "w3", "wuk⁵ha¹ 屋下": word.platform_id})
        self.assertEqual(by_id[word.platform_id]["in_expression"], sorted([x1.platform_id, x2.platform_id]))
        # Aucun identifiant de la plateforme n'est réattribué à un ajout.
        self.assertFalse(set(by_id) & (set(WORDS) | set(EXPRESSIONS)))

    def test_addition_identical_to_a_platform_word_is_flagged(self):
        # Mêmes caractères et même pinyin qu'un mot déjà sur la plateforme
        # (autre identifiant) : signalé, et marqué pour être décoché dans le
        # formulaire (homonyme légitime possible : reste proposé).
        a = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋家", pinyin="wuk5 ka1", french="foyer")
        ok = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1")
        a.refresh_from_db(); ok.refresh_from_db()
        r = build(additions=True)
        self.assertTrue(any("déjà sur la plateforme (w1" in m for m in r["warnings"]), r["warnings"])
        by_id = {i["id"]: i for i in r["items"]}
        self.assertIn("w1", by_id[a.platform_id]["duplicate"])
        self.assertEqual(by_id[ok.platform_id]["duplicate"], "")

    def test_two_identical_additions_flagged(self):
        a = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1", french="chez soi")
        b = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk⁵ha¹", french="à la maison")
        r = build(additions=True)
        flagged = [i for i in r["items"] if i["duplicate"]]
        self.assertEqual(len(flagged), 1)
        self.assertTrue(any("doublon avec un autre ajout" in m for m in r["warnings"]))
        # Une autre lecture n'est pas un doublon.
        LexiconAddition.objects.filter(id=b.id).update(pinyin="wuk5 ha2")
        self.assertEqual([i for i in build(additions=True)["items"] if i["duplicate"]], [])

    @unittest.expectedFailure
    def test_platform_word_used_by_a_new_expression_gets_its_in_expression(self):
        # Défaut connu (à confirmer côté e-reo) : une expression ajoutée qui
        # utilise w2 pointe vers w2, mais w2 n'est pas dans le zip avec
        # son in_expression complété -- le maillage n'est qu'à sens unique.
        x = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="我 爱", pinyin="ngai2 oi4")
        x.refresh_from_db()
        by_id = {i["id"]: i["payload"] for i in build(additions=True)["items"]}
        self.assertIn(x.platform_id, by_id["w2"]["in_expression"])
        self.assertEqual(set(by_id["w2"]["in_expression"]), {"e1", "e2", x.platform_id})
