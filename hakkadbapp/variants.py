"""Variantes / équivalents : des entrées qui disent la même chose autrement.

Les membres sont des identifiants plateforme : mots et expressions du lexique
(Word/Expression.platform_id, stables d'un import à l'autre) et ajouts
(LexiconAddition.platform_id). Un groupe se lit comme « toutes variantes
l'une de l'autre » (VariantMember.group). Lier deux entrées réunit leurs
groupes ; délier retire une entrée de son groupe.

La sorte de variante se déduit de ce qui diffère (kind) : mêmes caractères
et autre pinyin, une variante de prononciation ; autres caractères, une
variante de caractères ; les deux identiques, un équivalent.

Effets :
  - addition_duplicates.report ne signale plus deux variantes d'un même
    groupe comme doublons (Suivi, diaporama, zip pour e-reo) ;
  - un ajout relié à son identifiant e-reo (relink) garde ses variantes
    (rename).
"""
import json
import uuid

from django.db import transaction
from django.http import JsonResponse

from .models import Expression, LexiconAddition, VariantMember, Word
from .permissions import editor_required, is_editor

KIND_LABELS = {"pronunciation": "variante de prononciation", "characters": "variante de caractères",
               "equivalent": "équivalent"}
SEARCH_LIMIT = 20


def groups(platform_ids=None):
    """{platform_id: set(les autres membres de son groupe)} ; seulement
    `platform_ids` (et leurs groupes) quand il est donné."""
    rows = VariantMember.objects.all()
    if platform_ids is not None:
        ids = [p for p in platform_ids if p]
        wanted = set(VariantMember.objects.filter(platform_id__in=ids).values_list("group", flat=True))
        rows = rows.filter(group__in=wanted)
    by_group = {}
    for pid, group in rows.values_list("platform_id", "group"):
        by_group.setdefault(group, set()).add(pid)
    out = {}
    for members in by_group.values():
        for pid in members:
            out[pid] = members - {pid}
    return out


def same_group(a, b, index=None):
    """Vrai si les entrées `a` et `b` sont variantes l'une de l'autre."""
    index = groups([a]) if index is None else index
    return bool(a and b and b in index.get(a, ()))


@transaction.atomic
def link(a, b, user=None):
    """Rend `a` et `b` variantes l'une de l'autre (leurs groupes réunis)."""
    if not a or not b or a == b:
        raise ValueError("Deux entrées différentes sont nécessaires.")
    members = {m.platform_id: m for m in VariantMember.objects.select_for_update().filter(platform_id__in=[a, b])}
    ga, gb = (members[a].group if a in members else None), (members[b].group if b in members else None)
    group = ga or gb or str(uuid.uuid4())
    if ga and gb and ga != gb:
        VariantMember.objects.filter(group=gb).update(group=ga)
    for pid in (a, b):
        if pid not in members:
            VariantMember.objects.create(platform_id=pid, group=group,
                                         created_by=user if user and user.is_authenticated else None)
    return group


@transaction.atomic
def unlink(pid):
    """Retire `pid` de son groupe (un groupe d'un seul membre disparaît)."""
    member = VariantMember.objects.filter(platform_id=pid).first()
    if not member:
        return
    member.delete()
    rest = VariantMember.objects.filter(group=member.group)
    if rest.count() < 2:
        rest.delete()


@transaction.atomic
def rename(old, new):
    """Un ajout reprend l'identifiant que la plateforme lui a donné : ses
    variantes le suivent (groupes réunis si `new` en avait déjà)."""
    if not old or not new or old == new:
        return
    member = VariantMember.objects.filter(platform_id=old).first()
    if not member:
        return
    other = VariantMember.objects.filter(platform_id=new).first()
    if other:
        VariantMember.objects.filter(group=member.group).update(group=other.group)
        member.delete()
        rest = VariantMember.objects.filter(group=other.group)
        if rest.count() < 2:
            rest.delete()
    else:
        member.platform_id = new
        member.save(update_fields=["platform_id"])


def describe(platform_ids):
    """{platform_id: {platform_id, type, kind, hanzi, pinyin, french, english,
    status?}} : une entrée du lexique avant un ajout du même identifiant
    (l'ajout reçu par e-reo est son entrée du lexique)."""
    from .text_to_words import split_rendering

    ids = [p for p in set(platform_ids) if p]
    out = {}
    for a in LexiconAddition.objects.filter(platform_id__in=ids):
        out[a.platform_id] = {"platform_id": a.platform_id, "type": "addition", "kind": a.kind, "id": a.id,
                              "hanzi": a.hanzi, "pinyin": a.pinyin, "french": a.french, "english": a.english,
                              "status": a.status}
    for w in Word.objects.filter(platform_id__in=ids).prefetch_related(
            "wordpronunciation_set__pronunciation__initial", "wordpronunciation_set__pronunciation__final",
            "wordpronunciation_set__pronunciation__tone"):
        out[w.platform_id] = {"platform_id": w.platform_id, "type": "word", "kind": "word", "id": w.id,
                              "hanzi": w.char(), "pinyin": w.pinyin(), "french": w.french or "",
                              "english": w.english or ""}
    for e in Expression.objects.filter(platform_id__in=ids):
        pinyin, hanzi = split_rendering(e.rendering or "")
        out[e.platform_id] = {"platform_id": e.platform_id, "type": "expression", "kind": "expression", "id": e.id,
                              "hanzi": hanzi or (e.text or "").replace(" ", ""), "pinyin": pinyin,
                              "french": e.french or "", "english": e.english or ""}
    return out


def kind(a, b):
    """La sorte de variante de `b` par rapport à `a` (deux entrées décrites)."""
    from .addition_duplicates import hanzi_key, pinyin_key

    same_hanzi = hanzi_key(a.get("hanzi")) == hanzi_key(b.get("hanzi"))
    same_pinyin = pinyin_key(a.get("pinyin"))[0] == pinyin_key(b.get("pinyin"))[0]
    if same_hanzi and not same_pinyin:
        return "pronunciation"
    if not same_hanzi:
        return "characters"
    return "equivalent"


def variants_of(platform_ids):
    """{platform_id: [les autres membres décrits, chacun avec sa sorte]} pour
    les `platform_ids` qui ont des variantes."""
    index = groups(platform_ids)
    wanted = [p for p in platform_ids if p in index]
    if not wanted:
        return {}
    info = describe(set(wanted) | {o for p in wanted for o in index[p]})
    out = {}
    for pid in wanted:
        me = info.get(pid, {})
        rows = []
        for other in sorted(index[pid]):
            it = info.get(other)
            if not it:
                continue        # entrée disparue (ajout supprimé, absent du dernier import)
            k = kind(me, it) if me else "equivalent"
            rows.append({**it, "variant": k, "variant_label": KIND_LABELS[k]})
        out[pid] = rows
    return out


def search(query, limit=SEARCH_LIMIT):
    """Les entrées (lexique, puis ajouts en cours) dont les caractères, le
    pinyin ou un sens contiennent `query`."""
    from .addition_duplicates import hanzi_key, pinyin_key

    q = (query or "").strip().lower()
    if not q:
        return []
    qh, qp = hanzi_key(q), pinyin_key(q)[0]
    found = []

    def hit(it):
        return ((qh and qh in hanzi_key(it["hanzi"])) or (qp and qp in pinyin_key(it["pinyin"])[0])
                or q in (it["french"] or "").lower() or q in (it["english"] or "").lower())

    lexicon = _lexicon()
    received = {it["platform_id"] for it in lexicon}
    for it in lexicon:
        if hit(it):
            found.append(it)
            if len(found) >= limit:
                return found
    for a in LexiconAddition.objects.exclude(status=LexiconAddition.STATUS_REJECTED).order_by("-updated_at"):
        if a.platform_id in received:
            continue
        it = {"platform_id": a.platform_id, "type": "addition", "kind": a.kind, "id": a.id, "hanzi": a.hanzi,
              "pinyin": a.pinyin, "french": a.french, "english": a.english, "status": a.status}
        if hit(it):
            found.append(it)
            if len(found) >= limit:
                break
    return found


_LEXICON = {}


def _lexicon():
    """Les entrées du lexique décrites (mots d'abord, les plus courts d'abord).
    Le lexique ne change qu'à un import de la plateforme : gardées par
    instance jusqu'au suivant (pas de relecture complète à chaque frappe)."""
    from .models import Traces

    head = Traces.objects.order_by("-timestamp").values_list("id", flat=True).first()
    if _LEXICON.get("key") != head or "rows" not in _LEXICON:
        ids = list(Word.objects.exclude(platform_id=None).values_list("platform_id", flat=True)) + \
            list(Expression.objects.exclude(platform_id=None).values_list("platform_id", flat=True))
        rows = [it for it in describe(ids).values() if it["type"] != "addition"]
        rows.sort(key=lambda x: (x["type"] != "word", len(x["hanzi"] or ""), x["hanzi"] or ""))
        _LEXICON.update(key=head, rows=rows)
    return _LEXICON["rows"]


def _ids(request):
    return [p for p in (request.GET.get("ids") or "").split(",") if p][:500]


@editor_required
def api_variants(request):
    """GET ?ids=a,b : {variants: {platform_id: [membres]}}."""
    if not is_editor(request.user):
        return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
    return JsonResponse({"variants": variants_of(_ids(request))}, json_dumps_params={"ensure_ascii": False})


@editor_required
def api_search(request):
    """GET ?q=… : {items: [entrées]} à lier comme variantes."""
    if not is_editor(request.user):
        return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
    return JsonResponse({"items": search(request.GET.get("q", ""))}, json_dumps_params={"ensure_ascii": False})


def _body(request):
    try:
        return json.loads(request.body or b"{}")
    except ValueError:
        return {}


@editor_required
def api_link(request):
    """POST {a, b} : a et b variantes l'une de l'autre ; renvoie les variantes des deux."""
    if request.method != "POST":
        return JsonResponse({"error": "POST attendu."}, status=405)
    data = _body(request)
    a, b = str(data.get("a") or ""), str(data.get("b") or "")
    known = describe([a, b])
    if a not in known or b not in known:
        return JsonResponse({"error": "Entrée introuvable (ni dans le lexique, ni parmi les ajouts)."}, status=404)
    try:
        link(a, b, request.user)
    except ValueError as exc:
        return JsonResponse({"error": str(exc)}, status=400)
    return JsonResponse({"ok": True, "variants": variants_of([a, b])}, json_dumps_params={"ensure_ascii": False})


@editor_required
def api_unlink(request):
    """POST {platform_id} : l'entrée quitte son groupe de variantes."""
    if request.method != "POST":
        return JsonResponse({"error": "POST attendu."}, status=405)
    pid = str(_body(request).get("platform_id") or "")
    unlink(pid)
    return JsonResponse({"ok": True})
