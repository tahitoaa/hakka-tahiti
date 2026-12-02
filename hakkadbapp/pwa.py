"""Installer le site comme une application (Android, via Chrome : menu ⋮ →
« Installer l'application » / « Ajouter à l'écran d'accueil »), sans store.

Chrome demande :
- un manifeste (display standalone, start_url, icônes 192 et 512, dont une
  « maskable » pour les icônes rondes d'Android) ;
- un service worker servi à la RACINE du site (/sw.js) : servi sous /static/,
  il ne contrôlerait que /static/.

Le service worker ne met rien en cache hormis une page « hors ligne » : les
pages et les fichiers JS viennent toujours du réseau, donc un déploiement est
visible tout de suite, comme dans le navigateur."""
from django.http import HttpResponse, JsonResponse
from django.templatetags.static import static
from django.views.decorators.cache import cache_control
from django.views.decorators.http import require_GET

VERSION = "1"


@require_GET
@cache_control(max_age=3600, public=True)
def manifest(request):
    icon = lambda name, size, purpose: {"src": static(f"hakkadbapp/icons/{name}"), "sizes": f"{size}x{size}",
                                        "type": "image/png", "purpose": purpose}
    data = {
        "id": "/",
        "name": "Hakka Tahiti",
        "short_name": "Hakka",
        "description": "Lexique, dictionnaires et outils pour le hakka de Tahiti.",
        "lang": "fr",
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "orientation": "any",
        "theme_color": "#9B1C1C",
        "background_color": "#FBF6EE",
        "icons": [
            icon("icon-192.png", 192, "any"),
            icon("icon-512.png", 512, "any"),
            icon("icon-maskable-192.png", 192, "maskable"),
            icon("icon-maskable-512.png", 512, "maskable"),
        ],
    }
    response = JsonResponse(data, json_dumps_params={"ensure_ascii": False})
    response["Content-Type"] = "application/manifest+json; charset=utf-8"
    return response


OFFLINE_PAGE = """<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Hors ligne</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FBF6EE;color:#3A3430;
font-family:system-ui,sans-serif;text-align:center;padding:1rem}b{display:grid;place-items:center;width:4rem;height:4rem;
margin:0 auto 1rem;border-radius:1rem;background:#9B1C1C;color:#FFBE3B;font-size:2.2rem}
button{margin-top:1rem;min-height:2.5rem;padding:0 1.2rem;border:0;border-radius:9999px;background:#9B1C1C;color:#fff;
font-weight:700;font-size:1rem}</style></head><body><div><b>客</b><h1>Pas de connexion</h1>
<p>Hakka Tahiti a besoin d'Internet. Réessayez quand le réseau revient.</p>
<button onclick="location.reload()">Réessayer</button></div></body></html>"""

SERVICE_WORKER = """// Service worker de Hakka Tahiti (hakkadbapp/pwa.py) : rend le site
// installable ; seule la page « hors ligne » est gardée en cache.
const CACHE = 'hakka-offline-v%(version)s';
const OFFLINE = '/hors-ligne/';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(new Request(OFFLINE, { cache: 'reload' }))));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Les pages : toujours le réseau ; sans réseau, la page « hors ligne ».
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE)));
});
"""


@require_GET
@cache_control(max_age=86400, public=True)
def offline(request):
    return HttpResponse(OFFLINE_PAGE)


@require_GET
@cache_control(no_cache=True)
def service_worker(request):
    response = HttpResponse(SERVICE_WORKER % {"version": VERSION}, content_type="text/javascript; charset=utf-8")
    response["Service-Worker-Allowed"] = "/"
    return response
