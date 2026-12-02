"""Page « Plateforme » → « Majuscules signalées par l'IA » : appliquer d'un
coup les remarques de la relecture IA qui ne changent que la casse d'un
champ (« Maison » → « maison » : le style du lexique est en minuscules),
sur les ajouts pas encore sur la plateforme.

Une remarque est retenue quand :
- elle est en attente (open), sur un ajout (target_type « addition ») ;
- l'ajout n'est ni rejeté, ni déjà sur la plateforme (son identifiant
  absent du dernier instantané) ;
- elle porte sur french, english ou observations, avec une valeur proposée
  qui ne diffère de la valeur relevée **que par la casse**.

Chacune est appliquée comme le bouton « Appliquer » d'une remarque
(assistant.api_comment_action) : refusée si le champ a changé depuis,
enregistrée au nom de la personne, remarque marquée « appliquée ».

« first_only » : seule la première lettre change -- coché par défaut. Une
majuscule ailleurs (« aller à Papeete ») est plus souvent un nom propre :
non cochée par défaut, à vérifier.

GET  /api/plateforme/majuscules → {"items": [...]}
POST /api/plateforme/majuscules {"ids": [id de remarque, ...]} → {"applied": n, "skipped": [...]}"""
import json

from django.http import JsonResponse
from django.utils import timezone

from .models import LexiconAddition, ReviewComment
from .permissions import owner_required

FIELDS = {"french": "Français", "english": "Anglais", "observations": "Observations"}


def case_only(current, proposed):
    current, proposed = (current or "").strip(), (proposed or "").strip()
    return bool(proposed) and current != proposed and current.lower() == proposed.lower()


def first_only(current, proposed):
    current, proposed = (current or "").strip(), (proposed or "").strip()
    return current[1:] == proposed[1:] and current[:1] != proposed[:1]


def candidates():
    """[(remarque, ajout)] retenues (voir le module), plus anciennes d'abord."""
    from .expression_mesh import reference_corpora

    words, expressions = reference_corpora()
    remarks = [r for r in ReviewComment.objects.filter(target_type=ReviewComment.TARGET_ADDITION,
                                                       status=ReviewComment.STATUS_OPEN, field__in=FIELDS)
               .order_by("created_at") if case_only(r.current_value, r.proposed_value)]
    additions = LexiconAddition.objects.in_bulk([r.target_id for r in remarks])
    out = []
    for r in remarks:
        a = additions.get(r.target_id)
        if not a or a.status == LexiconAddition.STATUS_REJECTED or a.platform_id in words or a.platform_id in expressions:
            continue
        out.append((r, a))
    return out


def _item(r, a):
    return {"id": r.id, "addition_id": a.id, "label": f"{a.hanzi} {a.pinyin}".strip(),
            "status": a.get_status_display(), "field": r.field, "field_label": FIELDS[r.field],
            "current": r.current_value, "proposed": r.proposed_value,
            "first_only": first_only(r.current_value, r.proposed_value),
            "changed": (getattr(a, r.field) or "").strip() != (r.current_value or "").strip()}


def apply(ids, user):
    """Applique les remarques `ids` retenues ; (nombre appliqué, [refus])."""
    wanted = set(ids)
    applied, skipped = 0, []
    chosen = [(r, a) for r, a in candidates() if r.id in wanted]
    for r, a in chosen:
        if (getattr(a, r.field) or "").strip() != (r.current_value or "").strip():
            skipped.append({"id": r.id, "reason": "le champ a changé depuis la remarque"})
            continue
        setattr(a, r.field, r.proposed_value)
        a.updated_by = user
        a.save(update_fields=[r.field, "updated_by", "updated_at"])
        r.status, r.resolved_by, r.resolved_at = ReviewComment.STATUS_APPLIED, user, timezone.now()
        r.save(update_fields=["status", "resolved_by", "resolved_at"])
        applied += 1
    found = {r.id for r, _a in chosen}
    skipped += [{"id": i, "reason": "plus une correction de casse en attente"} for i in sorted(wanted - found)]
    return applied, skipped


@owner_required
def api(request):
    if request.method == "POST":
        try:
            ids = [int(i) for i in (json.loads(request.body or b"{}").get("ids") or [])]
        except (ValueError, TypeError, AttributeError):
            return JsonResponse({"error": "Demande invalide."}, status=400)
        applied, skipped = apply(ids, request.user)
        return JsonResponse({"ok": True, "applied": applied, "skipped": skipped})
    return JsonResponse({"items": [_item(r, a) for r, a in candidates()]}, json_dumps_params={"ensure_ascii": False})
