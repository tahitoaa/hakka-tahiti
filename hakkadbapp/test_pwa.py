from django.test import TestCase


class PwaTests(TestCase):
    """Le site s'installe comme une application (pwa.py)."""

    def test_manifest(self):
        r = self.client.get("/manifest.webmanifest")
        self.assertEqual(r.status_code, 200)
        self.assertIn("application/manifest+json", r["Content-Type"])
        data = r.json()
        self.assertEqual(data["display"], "standalone")
        self.assertEqual(data["start_url"], "/")
        self.assertEqual({i["sizes"] for i in data["icons"] if i["purpose"] == "maskable"}, {"192x192", "512x512"})

    def test_service_worker_at_root(self):
        r = self.client.get("/sw.js")
        self.assertEqual(r.status_code, 200)
        self.assertIn("javascript", r["Content-Type"])
        self.assertEqual(r["Service-Worker-Allowed"], "/")
        self.assertIn("/hors-ligne/", r.content.decode())

    def test_offline_page(self):
        r = self.client.get("/hors-ligne/")
        self.assertEqual(r.status_code, 200)
        self.assertContains(r, "Pas de connexion")
