"""Les sons des leçons (« Apprendre ») : une copie légère (.mp3) des audios d'e-reo.

Page Plateforme → « 🔊 Sons des leçons » (propriétaire) : le navigateur lit
l'export d'e-reo, compresse chaque audio et l'envoie au stockage Supabase avec
une adresse signée ici (PlatformSounds.js). Rien en base : la liste des
fichiers du stockage dit quels éléments ont un son.

Un fichier : e-reo/<identifiant plateforme>.<crc32 de l'audio d'e-reo>.mp3.
L'audio change sur e-reo : le crc change, donc le nom ; la nouvelle version est
envoyée et l'ancienne supprimée.

Un son rogné (« ✂ Rogner les sons », SoundTrimmer.js) s'ajoute à côté de
l'original : e-reo/<identifiant>.<crc32>.<début>-<fin>.wav, ses bornes dans
l'original en millisecondes. C'est lui que l'on entend ; le supprimer rétablit
l'original. Même crc : un nouvel envoi de l'export le garde ; l'audio change sur
e-reo : il part avec l'ancienne version (PlatformSounds.plan).

Ces sons sont publics, à la différence des enregistrements faits sur le site
(« a-enregistrer/ », réservés aux membres) : api_sound ne signe que des noms de
cette forme, dans ce dossier."""
import json
import re

from django.core.cache import cache
from django.http import HttpResponseNotFound, HttpResponseRedirect, JsonResponse
from django.urls import reverse
from django.views.decorators.http import require_GET

from . import transcripts
from .permissions import owner_required

FOLDER = "e-reo"
NAME_RE = re.compile(r"([A-Za-z0-9_-]{1,64})\.[0-9a-f]{8}\.(?:mp3|[0-9]{1,7}-[0-9]{1,7}\.wav)")
BATCH = 20
CACHE_KEY = "sounds-by-id"
CACHE_SECONDS = 600


def _names():
    return [n for n in transcripts.list_objects(FOLDER) if NAME_RE.fullmatch(n)]


def urls_by_id():
    """{identifiant plateforme: adresse du son, rogné s'il l'est}. Vide si le stockage ne répond
    pas : les leçons marchent sans son."""
    found = cache.get(CACHE_KEY)
    if found is None:
        if not transcripts.storage_configured():
            return {}
        try:
            names = _names()
        except transcripts.StorageError:
            return {}
        names.sort(key=lambda n: n.endswith(".wav"))       # le son rogné après, donc à la place de l'original
        found = {NAME_RE.fullmatch(n).group(1): reverse("learn_sound", args=[n]) for n in names}
        cache.set(CACHE_KEY, found, CACHE_SECONDS)
    return found


@require_GET
def api_sound(request, name):
    """Public : redirige vers l'adresse signée du son, gardée par le
    navigateur un peu moins longtemps qu'elle n'est valable."""
    if not NAME_RE.fullmatch(name):
        return HttpResponseNotFound()
    try:
        response = HttpResponseRedirect(transcripts.signed_audio_url(f"{FOLDER}/{name}"))
    except transcripts.StorageError:
        return HttpResponseNotFound()
    response["Cache-Control"] = f"public, max-age={transcripts.AUDIO_URL_SECONDS - 3600}"
    return response


@owner_required
def api_sounds(request):
    """GET : {stored: [noms]}. POST {names} : une adresse d'envoi par nom
    (BATCH au plus). POST {remove} : supprime ces sons (versions remplacées)."""
    try:
        if request.method != "POST":
            return JsonResponse({"stored": _names()})
        try:
            data = json.loads(request.body or b"{}")
        except ValueError:
            data = None
        if not isinstance(data, dict):
            return JsonResponse({"error": "Envoi illisible."}, status=400)
        names = data.get("names") or data.get("remove")
        if (not isinstance(names, list) or not 0 < len(names) <= BATCH
                or not all(isinstance(n, str) and NAME_RE.fullmatch(n) for n in names)):
            return JsonResponse({"error": f"names ou remove : 1 à {BATCH} noms de sons."}, status=400)
        cache.delete(CACHE_KEY)
        if data.get("names"):
            return JsonResponse({"urls": {n: transcripts.signed_upload_url(f"{FOLDER}/{n}") for n in names}})
        transcripts.delete_objects([f"{FOLDER}/{n}" for n in names])
        return JsonResponse({"ok": True})
    except transcripts.StorageError as exc:
        return JsonResponse({"error": str(exc)}, status=502)


@owner_required
@require_GET
def api_elements(request):
    """GET : ce que l'on peut rogner, {elements: [{id, kind, hanzi, pinyin,
    french, theme, names}]} : les mots puis les expressions du lexique (le
    dernier import d'e-reo) qui ont un son, et leurs fichiers (names)."""
    from .models import Expression, Word
    from .views import split_target

    try:
        stored = _names()
    except transcripts.StorageError as exc:
        return JsonResponse({"error": str(exc)}, status=502)
    names = {}
    for name in stored:
        names.setdefault(NAME_RE.fullmatch(name).group(1), []).append(name)

    def element(entry, kind, hanzi, pinyin):
        return {"id": entry.platform_id, "kind": kind, "hanzi": hanzi, "pinyin": pinyin, "french": entry.french or "",
                "theme": entry.category or "", "names": names[entry.platform_id]}

    words = Word.objects.exclude(platform_id=None).order_by("pk").prefetch_related(
        "wordpronunciation_set__pronunciation__initial", "wordpronunciation_set__pronunciation__final",
        "wordpronunciation_set__pronunciation__tone")
    elements = [element(w, "word", w.char(), w.pinyin()) for w in words if w.platform_id in names]
    for e in Expression.objects.exclude(platform_id=None).order_by("pk"):
        if e.platform_id in names:
            pinyin, hanzi = split_target(e.rendering or "")
            elements.append(element(e, "expression", hanzi or "".join((e.text or "").split()), pinyin))
    return JsonResponse({"elements": elements})
