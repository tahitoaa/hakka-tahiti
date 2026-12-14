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
        html = self.client.get(reverse("saisie") + "?cadre=1").content.decode()
        self.assertIn('data-embed="1"', html)
        self.assertIn('id="saisie-form"', html)

    def test_old_addresses_lead_to_the_parcours(self):
        r = self.client.get(reverse("saisie") + "?modifier=12")
        self.assertRedirects(r, reverse("validation") + "?etape=saisir&modifier=12", fetch_redirect_response=False)
        self.assertRedirects(self.client.get(reverse("saisie")), reverse("validation") + "?etape=saisir",
                             fetch_redirect_response=False)
        # Un éditeur sur l'ancien écran Parcours : le Parcours complet, à la même étape.
        self.assertRedirects(self.client.get("/parcours/?etape=prise"), reverse("validation") + "?etape=prise",
                             fetch_redirect_response=False)

    def test_suivi_has_the_saisie_step(self):
        html = self.client.get(reverse("validation")).content.decode()
        self.assertIn("data-saisie-step", html)
        self.assertIn('id="saisie-frame"', html)
        self.assertIn('id="pf-flux"', html)
