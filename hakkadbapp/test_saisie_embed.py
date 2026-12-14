"""La Saisie dans le Parcours (Suivi) : ?cadre=1 rend la même page, marquée
« intégrée » (sans en-tête ni onglets, base.html), et le Suivi a la pastille
« ✎ Saisir » et son cadre.

Run: python manage.py test hakkadbapp.test_saisie_embed --settings=hakkadbapp.settings_test
"""
from django.contrib.auth.models import User
from django.test import TestCase
from django.urls import reverse


class SaisieEmbedTest(TestCase):
    def setUp(self):
        self.client.force_login(User.objects.create_user("membre", password="x"))

    def test_embedded_saisie(self):
        r = self.client.get(reverse("saisie") + "?cadre=1")
        # Sans cela, le navigateur refuse la page dans le cadre (XFrameOptionsMiddleware : DENY).
        self.assertEqual(r.headers.get("X-Frame-Options"), "SAMEORIGIN")
        html = r.content.decode()
        self.assertIn('data-embed="1"', html)
        self.assertIn('id="saisie-form"', html)

    def test_full_saisie_stays(self):
        # La Saisie complète (brouillons, suggestions IA, import), hors du Parcours.
        html = self.client.get(reverse("saisie")).content.decode()
        self.assertNotIn('data-embed="1"', html)
        self.assertIn('id="saisie-drafts"', html)

    def test_prises_are_in_the_parcours(self):
        # L'ancien écran « Prises » (/parcours/) mène les éditeurs à leur Parcours, à la même étape.
        r = self.client.get("/parcours/?etape=prises")
        self.assertRedirects(r, reverse("validation") + "?etape=prises", fetch_redirect_response=False)
        r = self.client.get("/parcours/?etape=pret")
        self.assertRedirects(r, reverse("validation") + "?etape=a-enregistrer", fetch_redirect_response=False)
        html = self.client.get(reverse("validation")).content.decode()
        self.assertIn('data-rec-step="prises"', html)
        self.assertIn('data-rec-step="a_enregistrer"', html)
        self.assertNotIn('data-rec-step="pret"', html)          # deux étapes seulement
        self.assertIn('id="rb-sessions"', html)
        self.assertIn('id="rec-show"', html)                    # le studio (micro)
        self.assertIn(">Atelier</h2>", html)
        self.assertNotIn(">Prises</a>", html)   # plus d'entrée « Prises » dans le menu

    def test_suivi_has_the_saisie_step(self):
        html = self.client.get(reverse("validation")).content.decode()
        self.assertIn("data-saisie-step", html)
        self.assertIn('id="saisie-frame"', html)
        self.assertNotIn('id="pf-flux"', html)   # un seul parcours, toutes origines
