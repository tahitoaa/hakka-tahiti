"""Page « Synthèse vocale » (synthese.py)."""
from django.test import TestCase, override_settings
from django.urls import reverse


class SynthesePageTests(TestCase):
    @override_settings(HAKKA_TTS_SPACE="")
    def test_without_space_explains_the_demo_is_not_online(self):
        r = self.client.get(reverse("synthese"))
        self.assertEqual(r.status_code, 200)
        self.assertContains(r, "pas encore en ligne")
        self.assertNotContains(r, "@gradio/client")

    @override_settings(HAKKA_TTS_SPACE="utilisateur/hakka-tts")
    def test_with_space_loads_the_client_and_links_the_space(self):
        r = self.client.get(reverse("synthese"), {"texte": "ngai² hok⁶"})
        self.assertEqual(r.status_code, 200)
        self.assertContains(r, "@gradio/client@2.9.0")
        self.assertContains(r, "https://huggingface.co/spaces/utilisateur/hakka-tts")
        self.assertContains(r, 'value="ngai² hok⁶"')
        self.assertContains(r, 'id="sy-space"')

    @override_settings(HAKKA_TTS_SPACE="utilisateur/hakka-tts")
    def test_text_is_escaped(self):
        r = self.client.get(reverse("synthese"), {"texte": '"><script>alert(1)</script>'})
        self.assertNotContains(r, "<script>alert(1)</script>")

    def test_menu_links_the_page(self):
        r = self.client.get(reverse("analyseur"))
        self.assertContains(r, reverse("synthese"))
