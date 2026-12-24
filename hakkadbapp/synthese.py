"""« Synthèse vocale » : pinyin hakka -> audio, page publique.

Le modèle (MeloTTS affiné, dépôt hakka-tts) tourne sur un Space Hugging Face ;
le navigateur l'appelle directement avec @gradio/client (API /synthesize).
Le site n'héberge ni le modèle ni PyTorch.

Réglage : variable d'environnement HAKKA_TTS_SPACE (ex. "utilisateur/hakka-tts").
Vide : la page explique que la démo n'est pas encore en ligne.
"""
import os

from django.conf import settings
from django.shortcuts import render
from django.views.decorators.http import require_GET

EXAMPLES = ["sap⁵mi³ ngan³", "ngai² hok⁶", "a¹kiu¹"]


def space_id() -> str:
    return (getattr(settings, "HAKKA_TTS_SPACE", "") or os.environ.get("HAKKA_TTS_SPACE", "")).strip()


@require_GET
def page(request):
    space = space_id()
    return render(request, "hakkadbapp/synthese.html", {
        "page": "synthese",
        "title": "Synthèse vocale",
        "space": space,
        "space_url": f"https://huggingface.co/spaces/{space}" if space else "",
        "examples": EXAMPLES,
        "text": (request.GET.get("texte") or "")[:300],
    })
