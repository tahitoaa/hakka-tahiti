"""Notifications : les ajouts et les changements de statut des autres.

Chaque création d'ajout et chaque changement de statut laisse une ligne
Activity (LexiconAddition.save -> record). La cloche 🔔 de l'en-tête
(notifications.js) lit GET api/notifications : les lignes des AUTRES
personnes, regroupées (une même personne, une même action, à quelques
minutes d'écart : « Charles a validé 5 ajouts »), et combien sont nouvelles
depuis la dernière ouverture (ActivitySeen). POST api/notifications/vues
marque tout comme lu.

Pas écrit : les suggestions de l'IA encore à trier (ai_pending, page
« Suggestions IA ») ; un ajout gardé « → Brouillons » l'est, comme ajout de
la personne qui l'a gardé. Les lignes de plus de RETENTION_DAYS jours sont
effacées au passage.
"""
import random
from datetime import timedelta

from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_POST

from .permissions import AI_USERNAME, is_editor

RETENTION_DAYS = 90
FIRST_DAYS = 7       # jamais ouverte : les nouveautés des 7 derniers jours
SHOWN = 300          # lignes lues au plus (regroupées ensuite)
GROUP_MINUTES = 15
# (un ajout, plusieurs : {n})
TEXTS = {"added": ("a ajouté", "a ajouté {n} entrées"),
         "draft": ("a remis en brouillon", "a remis {n} ajouts en brouillon"),
         "review": ("a proposé à la validation", "a proposé {n} ajouts à la validation"),
         "validated": ("a validé", "a validé {n} ajouts"),
         "rejected": ("a rejeté", "a rejeté {n} ajouts")}
# ?etape= de la page Ajouts (AdditionList.js, ValidationTable) pour chaque statut.
STEP_OF = {"draft": "brouillons", "review": "a-valider", "validated": "valides", "rejected": "rejetes"}


def record(addition, adding, old_status, was_ai_pending=False):
    """Après LexiconAddition.save : la ligne du fil, s'il y a lieu."""
    from .models import Activity

    if addition.ai_pending:
        return                                  # suggestion de l'IA pas encore triée
    if adding:
        kind, actor, old = Activity.KIND_ADDED, addition.created_by_id, ""
    elif was_ai_pending:
        kind, actor, old = Activity.KIND_ADDED, addition.updated_by_id, ""   # gardée « → Brouillons »
    elif old_status is not None and old_status != addition.status:
        kind, actor, old = Activity.KIND_STATUS, addition.updated_by_id, old_status
    else:
        return
    Activity.objects.create(kind=kind, actor_id=actor, addition=addition, hanzi=(addition.hanzi or "")[:200],
                            pinyin=(addition.pinyin or "")[:200], french=(addition.french or "")[:200],
                            old_status=old, new_status=addition.status)
    if random.random() < 0.02:
        Activity.objects.filter(created_at__lt=timezone.now() - timedelta(days=RETENTION_DAYS)).delete()


def _who(user):
    if user is None:
        return "Quelqu’un"
    if user.username == AI_USERNAME:
        return "🤖 IA"
    return user.get_short_name() or user.username


def _groups(rows):
    """Les lignes regroupées : même personne, même action, à moins de
    GROUP_MINUTES l'une de l'autre."""
    out = []
    for r in rows:
        key = (r.actor_id, r.kind, r.new_status)
        last = out[-1] if out else None
        if last and last["key"] == key and (last["_oldest"] - r.created_at) <= timedelta(minutes=GROUP_MINUTES):
            last["items"].append(r)
            last["_oldest"] = r.created_at
            continue
        out.append({"key": key, "items": [r], "_oldest": r.created_at})
    return out


def feed(user):
    from .models import Activity, ActivitySeen

    seen = ActivitySeen.objects.filter(user=user).values_list("seen_at", flat=True).first()
    since = timezone.now() - timedelta(days=RETENTION_DAYS)
    rows = list(Activity.objects.filter(created_at__gte=since).exclude(actor=user)
                .select_related("actor")[:SHOWN])
    baseline = seen or _first()
    unread = sum(1 for r in rows if r.created_at > baseline)
    groups = []
    for g in _groups(rows):
        items = g["items"]
        first = items[0]
        n = len(items)
        one, many = TEXTS["added" if first.kind == Activity.KIND_ADDED else first.new_status] \
            if (first.kind == Activity.KIND_ADDED or first.new_status in TEXTS) else ("a changé le statut de", "a changé le statut de {n} ajouts")
        what = many.format(n=n) if n > 1 else one
        groups.append({
            "who": _who(first.actor), "kind": first.kind, "status": first.new_status, "text": what,
            "count": n, "at": first.created_at.isoformat(),
            "new": first.created_at > baseline,
            "step": STEP_OF.get(first.new_status, ""),
            "items": [{"id": r.addition_id, "hanzi": r.hanzi, "pinyin": r.pinyin, "french": r.french,
                       "old_status": r.old_status} for r in items[:12]],
        })
    return {"unread": unread, "groups": groups[:60], "seen_at": seen.isoformat() if seen else None}


def unread_count(user):
    """Combien de lignes des autres depuis la dernière lecture."""
    from .models import Activity, ActivitySeen

    seen = ActivitySeen.objects.filter(user=user).values_list("seen_at", flat=True).first()
    return Activity.objects.exclude(actor=user).filter(created_at__gt=seen or _first()).count()


def _first():
    return timezone.now() - timedelta(days=FIRST_DAYS)


def api_feed(request):
    if not is_editor(request.user):
        return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
    if request.GET.get("count"):
        return JsonResponse({"unread": unread_count(request.user)})
    return JsonResponse(feed(request.user), json_dumps_params={"ensure_ascii": False})


@require_POST
def api_seen(request):
    if not is_editor(request.user):
        return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
    from .models import ActivitySeen

    ActivitySeen.objects.update_or_create(user=request.user, defaults={"seen_at": timezone.now()})
    return JsonResponse({"ok": True, "unread": 0})
