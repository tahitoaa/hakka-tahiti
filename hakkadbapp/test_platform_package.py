"""Page « Plateforme » → « Préparer un zip pour e-reo » (platform_package) :
audios d'un dossier, ajouts validés, corrections « À faire » ; et, après un
import de la plateforme, les ajouts reliés à leur nouvel identifiant.

Run: python manage.py test hakkadbapp.test_platform_package --settings=hakkadbapp.settings_test
"""
from django.contrib.auth.models import User
from django.test import TestCase

from .audio_names import wav_name
from .models import LexiconAddition, ReviewComment, Traces, Word
from .platform_package import build, relink_additions

PLATFORM = {
    "themes": {"t1": {"translations": {"primary": "Maison", "secondary": "", "target": ""}}},
    "words": {
        "w1": {"audio": "", "themes": ["t1"], "in_expression": [], "translations": {"primary": "maison", "secondary": "house", "target": "wuk⁵ka¹ 屋家"}},
        "w2": {"audio": "uuid-1", "themes": [], "translations": {"primary": "moi", "secondary": "me", "target": "ngai² 我"}},
        "w3": {"audio": "", "themes": [], "translations": {"primary": "aimer", "secondary": "", "target": "oi⁴ 爱"}},
    },
    "expressions": {
        "e1": {"audio": "", "themes": ["t1"], "components": {}, "translations": {"primary": "J'aime ma maison", "secondary": "", "target": "ngai² oi⁴ wuk⁵ka¹ 我爱屋家"}},
    },
}


class RecordingsPackageTest(TestCase):
    def setUp(self):
        Traces.objects.create(platform_data=PLATFORM)

    def test_platform_items_matched_by_file_name(self):
        r = build(["wuk5ka1.wav", "ngai2.wav", "我爱屋家.wav", "inconnu.wav"])
        found = {(i["file"], i["id"], i["has_audio"]) for i in r["items"]}
        # w2 a déjà un audio : il ne prend que le sien (par identifiant), jamais « ngai2.wav ».
        self.assertEqual(found, {("wuk5ka1.wav", "w1", False), ("我爱屋家.wav", "e1", False)})
        self.assertEqual(r["unmatched"], ["inconnu.wav", "ngai2.wav"])
        self.assertEqual(set(r["themes"]), {"t1"})
        # Le JSON de la plateforme, tel quel.
        self.assertEqual(next(i for i in r["items"] if i["id"] == "w1")["payload"], PLATFORM["words"]["w1"])

    def test_online_recordings_export_without_a_folder(self):
        """Les enregistrements en ligne comptent comme des fichiers déjà
        choisis : l'élément part avec (« stored »), sans dossier local ; un
        .wav local du même nom passe devant."""
        from .models import RecordedAudio, RecordedItem

        u = User.objects.create_user("enregistreur", first_name="Ana")
        item = RecordedItem.objects.create(kind="word", filename="wuk5ka1.wav", hanzi="屋家", pinyin="wuk5ka1")
        from django.utils import timezone

        RecordedAudio.objects.create(item=item, user=u, path="a-enregistrer/word/" + "0" * 32 + ".wav", seconds=1.2,
                                     accepted_at=timezone.now())     # écouté et accepté (« 🎧 Prises »)
        RecordedItem.objects.create(kind="word", filename="ngai2.wav")          # cochée, sans audio : rien
        r = build(stored=True)
        found = {i["id"]: i for i in r["items"]}
        self.assertEqual(set(found), {"w1"})
        self.assertEqual((found["w1"]["file"], found["w1"]["exportable"]), ("wuk5ka1.wav", True))
        self.assertEqual(found["w1"]["stored"], {"key": "word|wuk5ka1.wav", "seconds": 1.2, "by": "Ana"})
        self.assertEqual((r["stored"], r["stored_used"], r["unmatched"]), (1, 1, []))
        local = {i["id"]: i for i in build(["wuk5ka1.wav"], stored=True)["items"]}
        self.assertNotIn("stored", local["w1"])
        self.assertEqual(build(stored=False)["items"], [])

    def test_validated_additions_as_new_items(self):
        word = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1",
                                              french="à la maison", themes="Maison")
        expr = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="我 爱 屋下 ，",
                                              pinyin="ngai2 oi4 wuk5 ha1 ，", french="J'aime être chez moi")
        LexiconAddition.objects.create(kind="word", status="draft", hanzi="屋", pinyin="wuk5")
        word.refresh_from_db()
        expr.refresh_from_db()
        r = build([wav_name("wuk5 ha1"), wav_name("我 爱 屋下 ，"), "wuk5.wav"])
        by_id = {i["id"]: i for i in r["items"]}
        self.assertEqual(set(by_id), {word.platform_id, expr.platform_id})
        w = by_id[word.platform_id]["payload"]
        self.assertEqual(w["translations"]["target"], "wuk⁵ha¹ 屋下")
        self.assertEqual(w["themes"], ["t1"])
        self.assertEqual(w["in_expression"], [expr.platform_id])
        e = by_id[expr.platform_id]["payload"]
        self.assertEqual(e["components"], {"ngai² 我": "w2", "oi⁴ 爱": "w3", "wuk⁵ha¹ 屋下": word.platform_id})
        self.assertTrue(e["translations"]["target"].startswith("ngai² oi⁴ wuk⁵ha¹"))
        self.assertEqual(r["unmatched"], ["wuk5.wav"])

    def test_homophones_flagged(self):
        Traces.objects.all().delete()
        data = {**PLATFORM, "words": {**PLATFORM["words"],
                                      "w4": {"audio": "", "themes": [], "translations": {"primary": "hache", "target": "oi⁴ 斧"}}}}
        Traces.objects.create(platform_data=data)
        r = build(["oi4.wav"])
        self.assertEqual(len(r["items"]), 2)
        self.assertTrue(any("homophones" in w for w in r["warnings"]))

    def test_word_takes_its_homophones_audio(self):
        """Un mot sans audio ni enregistrement, lu comme un mot de la
        plateforme qui a un audio (ngai2 / w2) : il reprend cet audio,
        signalé ; un autre ton (ngai1) ne compte pas."""
        same = LexiconAddition.objects.create(kind="word", status="validated", hanzi="涯", pinyin="ngai2", french="moi (var.)")
        other = LexiconAddition.objects.create(kind="word", status="validated", hanzi="挨", pinyin="ngai1", french="subir")
        for a in (same, other):
            a.refresh_from_db()
        r = build(additions=True, platform_names=["uuid-1"])
        by_id = {i["id"]: i for i in r["items"]}
        self.assertEqual(by_id[same.platform_id]["homophone"]["id"], "w2")
        self.assertEqual((by_id[same.platform_id]["platform_file"], by_id[same.platform_id]["exportable"]), ("uuid-1", True))
        self.assertNotIn("homophone", by_id[other.platform_id])
        self.assertFalse(by_id[other.platform_id]["exportable"])
        self.assertTrue(any("涯" in w and "homophone" in w for w in r["warnings"]))
        # Un enregistrement à son nom l'emporte sur l'homophone.
        r2 = build(["涯.wav"], additions=True, platform_names=["uuid-1"])
        mine = {i["id"]: i for i in r2["items"]}[same.platform_id]
        self.assertEqual((mine["file"], mine.get("homophone")), ("涯.wav", None))

    def test_homophone_lists_on_recordings_page(self):
        from .recordings import to_record
        LexiconAddition.objects.create(kind="word", status="validated", hanzi="涯", pinyin="ngai2", french="moi (var.)")
        words, _expressions, covered, _date = to_record()
        self.assertEqual([(r["hanzi"], r["homophone"]) for r in covered], [("涯", "ngai² 我 — moi")])
        self.assertNotIn("涯", [r["hanzi"] for r in words])
        # Le Parcours (l'ancienne page « À enregistrer » y mène) : prêt, avec l'audio de l'homophone.
        self.client.force_login(User.objects.create_user("lecteur"))
        self.assertRedirects(self.client.get("/a-enregistrer/"), "/parcours/?etape=a_enregistrer", fetch_redirect_response=False)
        item = next(i for i in self.client.get("/api/parcours").json()["items"] if i["hanzi"] == "涯")
        self.assertEqual((item["step"], item["homophone"]), ("pret", "ngai² 我 — moi"))

    def test_recordings_order_is_stable(self):
        """« À enregistrer » : le lexique d'abord, puis les ajouts dans
        l'ordre de leur validation ; un nouvel ajout validé (même d'un thème
        ou d'un pinyin « avant ») vient à la fin ; un ajout repassé en
        brouillon puis revalidé aussi."""
        from .recordings import to_record

        def make(hanzi, pinyin, themes):
            return LexiconAddition.objects.create(kind="word", status="validated", hanzi=hanzi, pinyin=pinyin,
                                                  french="x", english="x", themes=themes)

        first = make("甲", "kap7", "Zoo")
        second = make("乙", "jit7", "Animaux")
        self.assertIsNotNone(first.validated_at)
        third = make("丙", "biang3", "Aaa")
        names = lambda: [r["hanzi"] for r in to_record()[0]]
        # w1 (wuk5ka1, lexique sans audio) et w3 (oi4) d'abord.
        self.assertEqual(names()[2:], ["甲", "乙", "丙"])
        second.status = "draft"
        second.save(update_fields=["status"])
        second.refresh_from_db()
        self.assertIsNone(second.validated_at)
        second.status = "validated"
        second.save(update_fields=["status"])
        self.assertEqual(names()[2:], ["甲", "丙", "乙"])

    def test_recorded_ticks(self):
        """✓ Enregistré : tout membre connecté coche ou décoche (clé : type +
        nom de fichier) ; la page passe la liste, dans l'ordre de la prise."""
        from .models import RecordedItem

        url = "/api/a-enregistrer/enregistre"
        body = lambda **kw: {"kind": "word", "filename": "wuk5ka1.wav", "hanzi": "屋家", "done": True, **kw}
        self.assertEqual(self.client.post(url, body(), content_type="application/json").status_code, 403)
        self.client.force_login(User.objects.create_user("lecteur"))
        self.assertEqual(self.client.post(url, body(), content_type="application/json").json()["recorded"]["filename"], "wuk5ka1.wav")
        self.client.post(url, body(), content_type="application/json")       # deux fois : une seule ligne
        self.client.post(url, body(kind="expression", filename="我爱屋家.wav"), content_type="application/json")
        self.assertEqual(list(RecordedItem.objects.values_list("filename", flat=True)), ["wuk5ka1.wav", "我爱屋家.wav"])
        self.assertIn("wuk5ka1.wav", [r["filename"] for r in self.client.get("/api/parcours").json()["recorded"]])
        self.client.post(url, body(done=False), content_type="application/json")
        self.assertEqual(list(RecordedItem.objects.values_list("filename", flat=True)), ["我爱屋家.wav"])
        self.assertEqual(self.client.post(url, body(kind="autre"), content_type="application/json").status_code, 400)

    def test_declared_takes(self):
        """🎙 Déclarer l'enregistrement : les éléments cochés et pas encore
        déclarés deviennent une prise datée (dans l'ordre), à traiter puis
        traitée ; un élément déclaré ne se décoche plus ; supprimer la
        déclaration les rend de nouveau à déclarer."""
        from .models import RecordedAudio, RecordedItem, RecordingSession

        tick = lambda f: self.client.post("/api/a-enregistrer/enregistre", {"kind": "word", "filename": f, "done": True},
                                          content_type="application/json")
        post = lambda url, data: self.client.post(url, data, content_type="application/json")
        self.assertEqual(post("/api/a-enregistrer/prises", {"recorded_on": "2026-12-10"}).status_code, 403)
        self.client.force_login(User.objects.create_user("lecteur"))
        self.assertEqual(post("/api/a-enregistrer/prises", {"recorded_on": "2026-12-10"}).status_code, 400)   # rien de coché
        for f in ("a.wav", "b.wav", "c.wav"):
            tick(f)
        self.assertEqual(post("/api/a-enregistrer/prises", {"recorded_on": "10/12", "items": ["word|a.wav"]}).status_code, 400)
        s = post("/api/a-enregistrer/prises", {"recorded_on": "2026-12-10", "label": "matin",
                                               "items": ["word|a.wav", "word|b.wav"]}).json()["session"]
        self.assertEqual(([i["filename"] for i in s["items"]], s["status"], s["label"]), (["a.wav", "b.wav"], "to_process", "matin"))
        self.assertEqual(RecordedItem.objects.get(filename="c.wav").session, None)
        undo = self.client.post("/api/a-enregistrer/enregistre", {"kind": "word", "filename": "a.wav", "done": False},
                                content_type="application/json")
        self.assertEqual(undo.status_code, 409)
        self.assertEqual([x["label"] for x in self.client.get("/api/parcours").json()["sessions"]], ["matin"])
        url = f"/api/a-enregistrer/prises/{s['id']}"
        names = lambda r: [i["filename"] for i in r.json()["session"]["items"]]
        self.assertEqual(names(post(url, {"order": ["word|b.wav", "word|a.wav"]})), ["b.wav", "a.wav"])
        # Insérer : un élément coché sans prise, un autre pas encore coché, ou déplacer un élément de la prise.
        self.assertEqual(names(post(url, {"add": {"kind": "word", "filename": "c.wav"}, "at": 1})), ["b.wav", "c.wav", "a.wav"])
        self.assertEqual(names(post(url, {"add": {"kind": "word", "filename": "d.wav", "hanzi": "水"}, "at": 0})),
                         ["d.wav", "b.wav", "c.wav", "a.wav"])
        self.assertEqual(names(post(url, {"add": {"kind": "word", "filename": "d.wav"}, "at": 99})), ["b.wav", "c.wav", "a.wav", "d.wav"])
        other = post("/api/a-enregistrer/prises", {"recorded_on": "2026-12-11", "items": []})
        self.assertEqual(other.status_code, 400)
        self.assertEqual(post(url, {"remove": "word|c.wav"}).status_code, 200)
        s2 = post("/api/a-enregistrer/prises", {"recorded_on": "2026-12-11"}).json()["session"]
        self.assertEqual(post(url, {"add": {"kind": "word", "filename": "c.wav"}}).status_code, 409)   # dans une autre prise
        post(f"/api/a-enregistrer/prises/{s2['id']}", {"action": "delete"})
        RecordedItem.objects.filter(filename__in=["c.wav", "d.wav"]).delete()
        post(url, {"order": ["word|a.wav", "word|b.wav"]})
        # L'état est automatique : traitée quand chaque élément a son fichier audio.
        self.assertEqual(post(url, {"status": "processed"}).status_code, 400)
        a, b = (RecordedItem.objects.get(filename=f) for f in ("a.wav", "b.wav"))
        RecordedAudio.objects.create(item=a, path="audio/a.wav")
        self.assertEqual(post(url, {"label": "matin"}).json()["session"]["status"], "to_process")
        RecordedAudio.objects.create(item=b, path="audio/b.wav")
        done = post(url, {"label": "matin"}).json()["session"]
        self.assertEqual(done["status"], "processed")
        self.assertTrue(done["processed_at"])
        self.assertEqual(RecordingSession.objects.get(id=s["id"]).status, "processed")
        self.assertEqual([i["filename"] for i in post(url, {"remove": "word|a.wav"}).json()["session"]["items"]], ["b.wav"])
        self.assertEqual(post(url, {"action": "delete"}).json()["session"], None)
        self.assertFalse(RecordingSession.objects.exists())
        self.assertEqual(RecordedItem.objects.filter(session__isnull=False).count(), 0)

    def test_audio_from_the_page(self):
        """🎙 Micro (bêta) : une adresse d'envoi, puis le .wav déclaré coche
        l'élément ; un nouvel enregistrement remplace l'ancien (supprimé du
        stockage), décocher le supprime aussi ; les adresses d'écoute."""
        from unittest import mock
        from . import transcripts
        from .models import RecordedItem

        post = lambda url, data: self.client.post(url, data, content_type="application/json")
        item = {"kind": "word", "filename": "wuk5ka1.wav", "hanzi": "屋家", "pinyin": "wuk5ka1", "french": "maison"}
        self.assertEqual(post("/api/a-enregistrer/audio/envoi", item).status_code, 403)
        self.client.force_login(User.objects.create_user("lecteur"))
        with mock.patch.object(transcripts, "signed_upload_url", side_effect=lambda p: f"https://x/{p}"), \
             mock.patch.object(transcripts, "signed_audio_url", side_effect=lambda p: f"https://x/lire/{p}"), \
             mock.patch.object(transcripts, "delete_objects") as deleted:
            up = post("/api/a-enregistrer/audio/envoi", item).json()["upload"]
            self.assertRegex(up["path"], r"^a-enregistrer/word/[0-9a-f]{32}\.wav$")
            self.assertEqual(post("/api/a-enregistrer/audio/enregistre", {**item, "path": "../x.wav"}).status_code, 400)
            self.assertEqual(post("/api/a-enregistrer/audio/enregistre", {**item, "kind": "expression", "path": up["path"]}).status_code, 400)
            r = post("/api/a-enregistrer/audio/enregistre", {**item, "path": up["path"], "seconds": 1.4}).json()["recorded"]
            self.assertEqual((r["audio"], r["seconds"], r["hanzi"]), (True, 1.4, "屋家"))
            second = post("/api/a-enregistrer/audio/envoi", item).json()["upload"]["path"]
            post("/api/a-enregistrer/audio/enregistre", {**item, "path": second, "seconds": 1.2})
            deleted.assert_called_once_with([up["path"]])
            urls = post("/api/a-enregistrer/audio/ecouter", {"items": ["word|wuk5ka1.wav", "word|autre.wav"]}).json()["urls"]
            self.assertEqual(urls, {"word|wuk5ka1.wav": f"https://x/lire/{second}"})
            post("/api/a-enregistrer/enregistre", {**item, "done": False})
            deleted.assert_called_with([second])
        self.assertFalse(RecordedItem.objects.exists())

    def test_session_recording_attached(self):
        """📎 L'enregistrement de la séance joint à une prise : une adresse
        d'envoi, puis {audio}; le remplacer ou le retirer le supprime du
        stockage, comme supprimer la déclaration."""
        from unittest import mock
        from . import transcripts
        from .models import RecordingSession

        post = lambda url, data: self.client.post(url, data, content_type="application/json")
        self.client.force_login(User.objects.create_user("lecteur"))
        x = RecordingSession.objects.create(recorded_on="2026-12-10")
        url = f"/api/a-enregistrer/prises/{x.id}"
        with mock.patch.object(transcripts, "signed_upload_url", side_effect=lambda p: f"https://x/{p}"), \
             mock.patch.object(transcripts, "signed_audio_url", side_effect=lambda p: f"https://x/lire/{p}"), \
             mock.patch.object(transcripts, "delete_objects") as deleted:
            self.assertEqual(post("/api/a-enregistrer/prises/999/envoi", {}).status_code, 404)
            path = post(f"{url}/envoi", {}).json()["upload"]["path"]
            self.assertRegex(path, rf"^a-enregistrer/prises/{x.id}/[0-9a-f]{{32}}\.wav$")
            self.assertEqual(post(url, {"audio": {"path": "a-enregistrer/prises/999/" + "0" * 32 + ".wav"}}).status_code, 400)
            s = post(url, {"audio": {"path": path, "name": "séance.wav", "size": 1000, "seconds": 61.5}}).json()["session"]
            self.assertEqual(s["audio"], {"name": "séance.wav", "size": 1000, "seconds": 61.5})
            self.assertEqual(post("/api/a-enregistrer/audio/ecouter", {"items": [f"prise|{x.id}"]}).json()["urls"],
                             {f"prise|{x.id}": f"https://x/lire/{path}"})
            other = post(f"{url}/envoi", {}).json()["upload"]["path"]
            post(url, {"audio": {"path": other, "name": "b.wav"}})
            deleted.assert_called_once_with([path])
            self.assertIsNone(post(url, {"audio": None}).json()["session"]["audio"])
            deleted.assert_called_with([other])
            post(url, {"audio": {"path": path, "name": "c.wav"}})
            post(url, {"action": "delete"})
            deleted.assert_called_with([path])

    def test_session_cuts_and_marks(self):
        """✂ Découper : les « ✓ Lu » du mode série gardés à la déclaration,
        puis la découpe enregistrée par élément (secondes dans l'audio de la
        séance) ; retirer l'élément ou changer l'audio l'efface."""
        from unittest import mock
        from . import transcripts

        post = lambda url, data: self.client.post(url, data, content_type="application/json")
        self.client.force_login(User.objects.create_user("lecteur"))
        for f in ("a.wav", "b.wav"):
            post("/api/a-enregistrer/enregistre", {"kind": "word", "filename": f, "done": True})
        s = post("/api/a-enregistrer/prises", {"recorded_on": "2026-12-10", "items": ["word|a.wav", "word|b.wav"],
                                               "marks": {"word|a.wav": 2.5, "word|b.wav": "x"}}).json()["session"]
        self.assertEqual([(i["mark"], i["cut"]) for i in s["items"]], [(2.5, None), (None, None)])
        url = f"/api/a-enregistrer/prises/{s['id']}"
        self.assertEqual(post(url, {"cuts": {"word|zz.wav": [0, 1]}}).status_code, 400)
        self.assertEqual(post(url, {"cuts": {"word|a.wav": [2, 1]}}).status_code, 400)
        self.assertEqual(post(url, {"cuts": {"word|a.wav": "1-2"}}).status_code, 400)
        r = post(url, {"cuts": {"word|a.wav": [1.25, 2.4], "word|b.wav": [3, 4.5]}}).json()["session"]
        self.assertEqual([i["cut"] for i in r["items"]], [[1.25, 2.4], [3.0, 4.5]])
        r = post(url, {"cuts": {"word|b.wav": None}}).json()["session"]
        self.assertEqual([i["cut"] for i in r["items"]], [[1.25, 2.4], None])
        # Les sons ratés, ignorés : gardés avec la prise.
        self.assertEqual(r["ignored"], [])
        self.assertEqual(post(url, {"ignored": [[3, 2]]}).status_code, 400)
        self.assertEqual(post(url, {"ignored": "x"}).status_code, 400)
        self.assertEqual(post(url, {"ignored": [[5, 6.25], [0.5, 0.9]]}).json()["session"]["ignored"], [[0.5, 0.9], [5.0, 6.25]])
        with mock.patch.object(transcripts, "delete_objects"):
            post(url, {"audio": {"path": f"a-enregistrer/prises/{s['id']}/" + "0" * 32 + ".wav"}})
            self.assertEqual([i["cut"] for i in post(url, {}).json()["session"]["items"]], [[1.25, 2.4], None])   # premier audio
            post(url, {"audio": {"path": f"a-enregistrer/prises/{s['id']}/" + "1" * 32 + ".wav"}})
        self.assertEqual([i["cut"] for i in post(url, {}).json()["session"]["items"]], [None, None])
        self.assertEqual(post(url, {}).json()["session"]["ignored"], [])     # nouvel audio : plus rien d'ignoré
        post(url, {"cuts": {"word|a.wav": [1, 2]}})
        post(url, {"remove": "word|a.wav"})
        from .models import RecordedItem
        a = RecordedItem.objects.get(filename="a.wav")
        self.assertEqual((a.cut_start, a.mark), (None, None))

    def test_additions_without_audio(self):
        a = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1", french="chez soi")
        a.refresh_from_db()
        self.assertEqual(build()["items"], [])
        r = build(additions=True)
        self.assertEqual([(i["id"], i["file"], i["origin"]) for i in r["items"]], [(a.platform_id, "", "addition")])

    def test_sense_hints_stay_out_of_names_and_export(self):
        """Le maillage « 屋家:maison 行 » : à enregistrer sous « 屋家行.wav »
        (Parcours, À enregistrer, zip) et envoyé à e-reo sans « :maison »."""
        from .parcours import addition_key
        from .recordings import to_record

        a = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="屋家:maison 行:marcher",
                                           pinyin="wuk5ka1 hang2", french="la maison marche")
        a.refresh_from_db()
        self.assertEqual(addition_key(a), "expression|屋家行.wav")
        _w, expressions, _c, _d = to_record()
        row = next(r for r in expressions if r["french"] == "la maison marche")
        self.assertEqual((row["filename"], row["hanzi"]), ("屋家行.wav", "屋家 行"))
        item = next(i for i in build(["屋家行.wav"], additions=True)["items"] if i["id"] == a.platform_id)
        self.assertEqual(item["file"], "屋家行.wav")
        self.assertNotIn(":", item["payload"]["translations"]["target"])
        self.assertIn("屋家行", item["payload"]["translations"]["target"])

    def test_additions_split_by_duplicate_risk(self):
        """Ajouts : sans ambiguïté, doublons identifiés (même contenu qu'un
        élément de la plateforme), doublons probables (une petite correction
        d'une entrée du lexique : autre ton des mêmes caractères)."""
        from .models import Expression

        Expression.objects.create(text="食 饭", rendering="sit8 fan6 食饭", french="manger", platform_id="e-old")
        mk = lambda **kw: LexiconAddition.objects.create(status="validated", **kw)
        clear = mk(kind="word", hanzi="斧", pinyin="bu3", french="hache")
        same = mk(kind="word", hanzi="我", pinyin="ngai2", french="je")          # w2 sur la plateforme
        tone = mk(kind="expression", hanzi="食 饭", pinyin="sit8 fan5", french="manger")
        for a in (clear, same, tone):
            a.refresh_from_db()
        by_id = {i["id"]: i for i in build(additions=True)["items"]}
        self.assertEqual(by_id[clear.platform_id]["dup_group"], "clear")
        self.assertEqual(by_id[same.platform_id]["dup_group"], "identified")
        self.assertEqual(by_id[tone.platform_id]["dup_group"], "probable")
        self.assertEqual(by_id[tone.platform_id]["dup"]["matches"][0]["relation"], "reading")

    def test_audio_named_by_platform_id(self):
        """Un .wav nommé par l'identifiant plateforme de l'élément : pris
        avant le pinyin / les caractères ; dans le dossier de la plateforme,
        à défaut du nom de son audio."""
        word = LexiconAddition.objects.create(kind="word", status="validated", hanzi="斧", pinyin="bu3", french="hache")
        word.refresh_from_db()
        r = build([f"{word.platform_id.upper()}.wav", "bu3.wav", "W3.wav", "oi4.wav"], additions=True)
        by_id = {i["id"]: i for i in r["items"]}
        self.assertEqual(by_id[word.platform_id]["file"], f"{word.platform_id.upper()}.wav")
        self.assertEqual(by_id["w3"]["file"], "W3.wav")
        self.assertEqual(sorted(r["unmatched"]), ["bu3.wav", "oi4.wav"])
        w2 = Word.objects.create(french="moi", english="me", mandarin="", platform_id="w2")
        ReviewComment.objects.create(target_type="word", target_id=w2.id, kind="correction", field="english",
                                     current_value="", proposed_value="x", status="todo")
        r2 = build(corrections=True, platform_names=["w2.wav"])
        self.assertEqual({i["id"]: i for i in r2["items"]}["w2"]["platform_file"], "w2.wav")

    def test_exported_items_are_left_out_until_they_change(self):
        """Un élément parti dans un zip est noté (ExportedItem) : le prochain
        zip le marque « déjà exporté, à l'identique » tant que son JSON ne
        change pas ; modifié, il est à renvoyer. Le Suivi le montre 📦."""
        import json

        from .additions import _additions_json
        from .models import ExportedItem

        owner = User.objects.create_superuser("own", password="pw")
        a = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1", french="chez soi")
        a.refresh_from_db()
        item = build(["wuk5ha1.wav"], additions=True)["items"][0]
        self.assertIsNone(item["exported"])
        self.assertEqual(_additions_json([a])[0]["exported_at"], None)
        self.client.force_login(owner)
        r = self.client.post("/api/plateforme/paquet/exporte", json.dumps({"items": [
            {"id": item["id"], "kind": "word", "origin": "addition", "signature": item["signature"]}]}),
            content_type="application/json")
        self.assertEqual(r.json(), {"exported": 1})
        again = build(["wuk5ha1.wav"], additions=True)["items"][0]
        self.assertTrue(again["exported"]["same"])
        self.assertTrue(_additions_json([a])[0]["exported_at"])
        # Le français change : à renvoyer.
        a.french = "chez nous"
        a.save()
        changed = build(["wuk5ha1.wav"], additions=True)["items"][0]
        self.assertFalse(changed["exported"]["same"])
        self.assertIsNone(_additions_json([a])[0]["exported_at"])
        self.assertEqual(ExportedItem.objects.count(), 1)
        # Un export n'est pas un import : le prochain import de la plateforme
        # ne le contient pas -- e-reo ne l'a pas reçu, il est à renvoyer.
        a.french = "chez soi"
        a.save()
        self.assertTrue(build(["wuk5ha1.wav"], additions=True)["items"][0]["exported"]["same"])
        Traces.objects.create(platform_data=PLATFORM)
        lost = build(["wuk5ha1.wav"], additions=True)["items"][0]["exported"]
        self.assertEqual((lost["same"], lost["lost"]), (False, True))
        self.assertIsNone(_additions_json([a])[0]["exported_at"])
        # Réservé au propriétaire.
        self.client.logout()
        self.assertNotEqual(self.client.post("/api/plateforme/paquet/exporte", "{}", content_type="application/json").status_code, 200)

    def test_only_items_with_their_audio_are_exportable(self):
        """Une correction ou un ajout n'est exportable qu'avec son audio :
        l'audio actuel de la plateforme (dossier nommé par le champ
        « audio ») ou un nouvel enregistrement (pinyin.wav ou hanzi.wav)."""
        w2 = Word.objects.create(french="moi", english="me", mandarin="", platform_id="w2")
        w3 = Word.objects.create(french="aimer", english="", mandarin="", platform_id="w3")
        for w in (w2, w3):
            ReviewComment.objects.create(target_type="word", target_id=w.id, kind="correction", field="english",
                                         current_value="", proposed_value="x", status="todo")
        word = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1", french="chez soi")
        expr = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="我 爱 屋下",
                                              pinyin="ngai2 oi4 wuk5ha1", french="J'aime chez moi")
        other = LexiconAddition.objects.create(kind="word", status="validated", hanzi="斧", pinyin="bu3", french="hache")
        for a in (word, expr, other):
            a.refresh_from_db()
        r = build(["屋下.wav", "ngai2oi4wuk5ha1.wav", "ngai2.wav"], additions=True, corrections=True,
                  platform_names=["UUID-1.WAV", "autre.mp3"])
        by_id = {i["id"]: i for i in r["items"]}
        # w2 : son audio actuel trouvé (casse et extension ignorées), son champ inchangé ;
        # « ngai2.wav » (son pinyin) n'est pas pris.
        self.assertEqual((by_id["w2"]["platform_file"], by_id["w2"]["exportable"]), ("UUID-1.WAV", True))
        self.assertEqual(by_id["w2"]["file"], "")
        # Sans le dossier de la plateforme, la correction de w2 n'est pas exportable (pas de repli sur le pinyin).
        self.assertFalse({i["id"]: i for i in build(["ngai2.wav"], corrections=True)["items"]}["w2"]["exportable"])
        self.assertEqual(by_id["w2"]["payload"]["audio"], "uuid-1")
        # w3 : pas d'audio sur la plateforme, aucun enregistrement : non exportable.
        self.assertFalse(by_id["w3"]["exportable"])
        # Ajouts : un mot d'après ses caractères, une expression d'après son pinyin.
        self.assertEqual((by_id[word.platform_id]["file"], by_id[word.platform_id]["exportable"]), ("屋下.wav", True))
        self.assertEqual(by_id[expr.platform_id]["file"], "ngai2oi4wuk5ha1.wav")
        self.assertFalse(by_id[other.platform_id]["exportable"])
        self.assertEqual(r["platform_files_used"], 1)
        # Comme dans les exports d'e-reo : l'audio nommé par son seul identifiant, sans extension.
        r2 = build(corrections=True, platform_names=["uuid-1"])
        self.assertEqual({i["id"]: i for i in r2["items"]}["w2"]["platform_file"], "uuid-1")
        self.assertTrue(any("hache" in w and "non exportable" in w for w in r["warnings"]))

    def test_todo_corrections_applied_to_the_platform_payload(self):
        w = Word.objects.create(french="maison", english="house", mandarin="", platform_id="w1")
        common = dict(target_type="word", target_id=w.id, kind="correction", field="english")
        ReviewComment.objects.create(**common, current_value="house", proposed_value="home", status="todo")
        ReviewComment.objects.create(**common, current_value="house", proposed_value="hut", status="open")
        r = build(corrections=True)
        [item] = r["items"]
        self.assertEqual((item["id"], item["origin"]), ("w1", "platform"))
        self.assertEqual(item["payload"]["translations"]["secondary"], "home")
        self.assertEqual(item["payload"]["themes"], ["t1"])
        self.assertEqual(len(item["changes"]), 1)
        # Le dernier instantané n'est pas modifié.
        self.assertEqual(Traces.objects.latest("timestamp").platform_data["words"]["w1"]["translations"]["secondary"], "house")
        # Avec l'audio : la même ligne.
        r = build(["wuk5ka1.wav"], corrections=True)
        self.assertEqual([(i["id"], i["file"]) for i in r["items"]], [("w1", "wuk5ka1.wav")])

    def test_additions_relinked_after_a_platform_import(self):
        a = LexiconAddition.objects.create(kind="word", status="validated", hanzi="屋下", pinyin="wuk5 ha1")
        e = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="我 爱 屋下 ，", pinyin="ngai2 oi4 wuk5 ha1 ，")
        words = {**PLATFORM["words"], "new-w": {"translations": {"target": "wuk⁵ha¹ 屋下"}}}
        expressions = {"new-e": {"translations": {"target": "ngai² oi⁴ wuk⁵ha¹, 我爱屋下，"}}}
        self.assertEqual(relink_additions(words, expressions), 2)
        a.refresh_from_db(); e.refresh_from_db()
        self.assertEqual((a.platform_id, e.platform_id), ("new-w", "new-e"))
        self.assertEqual(relink_additions(words, expressions), 0)

    def test_page_owner_only(self):
        self.client.force_login(User.objects.create_user("membre", password="x"))
        self.assertEqual(self.client.get("/plateforme/").status_code, 403)
        self.client.force_login(User.objects.create_superuser("tahit", password="x"))
        self.assertContains(self.client.get("/plateforme/"), "Préparer un zip")
