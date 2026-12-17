"""« Grammaire » : l'export et l'import au format d'échange commun tumu-kin.

Le format (tumu-kin/FORMAT.md, https://github.com/tahitoaa/tumu-kin) est
partagé avec tumuparau (le tahitien) : étiquettes, règles en arbre, phrases
d'exemple et leurs analyses, dans un seul fichier JSON. Les étiquettes y sont
désignées par leur code (les numéros n'ont de sens que dans cette base), les
règles par « rule:<id> », les phrases par « <target_type>:<target_key> ».

    python manage.py export_grammaire grammaire-hakka.json
    python manage.py import_grammaire grammaire-hakka.json [--appliquer]

L'import se fait en deux temps :
- `validate` vérifie un fichier, de n'importe quelle langue, sans la base :
  références (étiquettes, règles parentes, phrases), arbres sans boucle,
  analyses valides (grammar_analysis.check), schémas lisibles ;
- `import_grammar` l'écrit dans la base, pour le hakka seulement (les phrases
  sont celles du corpus de hakka-tahiti). Il ajoute et met à jour, il ne
  supprime rien. Sans `apply`, tout est fait puis annulé : le compte rendu
  dit exactement ce qui changerait.
"""
from types import SimpleNamespace

from django.db import transaction

from . import grammar
from . import grammar_analysis as ga
from .models import GrammarExample, GrammarRule, GrammarTag, SentenceAnalysis

FORMAT = "tumu-kin/grammaire"
VERSION = 1


def _sentence_id(target_type, target_key):
    return f"{target_type}:{target_key}"


def export_grammar():
    """La grammaire entière au format d'échange (un dict, prêt pour json.dump)."""
    tags = list(GrammarTag.objects.all())
    code = {t.id: t.code for t in tags}
    rules = list(GrammarRule.objects.all())
    examples = list(GrammarExample.objects.all())
    analyses = list(SentenceAnalysis.objects.all())

    # Les phrases citées par un exemple ou analysées, avec leur texte du jour.
    wanted = {}
    for x in [*examples, *analyses]:
        wanted.setdefault(x.target_type, set()).add(x.target_key)
    found = {(s["target_type"], s["target_key"]): s for s in grammar.sentences(wanted)} if wanted else {}
    labels = {(x.target_type, x.target_key): x.label for x in [*analyses, *examples] if x.label}

    sentences = []
    for target_type, keys in sorted(wanted.items()):
        for key in sorted(keys):
            s = found.get((target_type, key))
            sentences.append({
                "id": _sentence_id(target_type, key),
                "text": s["hanzi"] if s else labels.get((target_type, key), ""),
                "reading": s["pinyin"] if s else "",
                "translation": s["french"] if s else "",
                "source": s["detail"] if s else "Phrase introuvable (supprimée ou modifiée)",
            })

    by_rule = {}
    for e in examples:
        by_rule.setdefault(e.rule_id, []).append(
            {"sentence": _sentence_id(e.target_type, e.target_key), "focus": e.focus, "note": e.note})

    def ordered(items, parent_of):
        """Les nœuds dans l'ordre de l'arbre : chaque parent avant ses enfants."""
        children = {}
        for item in items:
            children.setdefault(parent_of(item), []).append(item)
        out = []

        def walk(parent):
            for item in sorted(children.get(parent, []), key=lambda i: (i.position, i.id)):
                out.append(item)
                walk(item.id)
        walk(None)
        out += [i for i in items if i not in out]  # parent disparu : à la fin
        return out

    return {
        "format": FORMAT,
        "version": VERSION,
        "language": "hak",
        "tags": [{"kind": t.kind, "code": t.code, "name": t.name, "description": t.description, "tests": t.tests,
                  "equivalent": t.equivalent, "parent": code.get(t.parent_id), "status": t.status}
                 for t in sorted(tags, key=lambda t: (t.kind, t.position, t.id))],
        "rules": [{"id": f"rule:{r.id}", "parent": f"rule:{r.parent_id}" if r.parent_id else None, "title": r.title,
                   "pattern": r.pattern, "explanation": r.explanation, "learner_text": r.learner_text,
                   "post_text": r.post_text, "status": r.status, "examples": by_rule.get(r.id, [])}
                  for r in ordered(rules, lambda r: r.parent_id)],
        "sentences": sentences,
        "analyses": [{"sentence": _sentence_id(a.target_type, a.target_key), "text": a.text,
                      "tokens": [{**t, "c": code.get(t.get("c")), "f": code.get(t.get("f"))} for t in a.tokens or []],
                      "groups": [{**g, "c": code.get(g.get("c")), "f": code.get(g.get("f"))} for g in a.groups or []],
                      "note": a.note, "source": a.source}
                     for a in sorted(analyses, key=lambda a: (a.target_type, a.target_key))],
    }


# ---- Import -------------------------------------------------------------------------------------------

KINDS = {GrammarTag.KIND_CATEGORY, GrammarTag.KIND_PHRASE, GrammarTag.KIND_FUNCTION}
TAG_STATUSES = {GrammarTag.STATUS_OK, GrammarTag.STATUS_PROPOSED}
RULE_STATUSES = {GrammarRule.STATUS_DRAFT, GrammarRule.STATUS_DONE}
ANALYSIS_SOURCES = {SentenceAnalysis.SOURCE_MANUAL, SentenceAnalysis.SOURCE_AI, "parser"}
TARGETS = {t for t, _ in GrammarExample.TARGET_CHOICES}
# Les places d'une étiquette dans une analyse : (mot ou groupe, champ) -> type attendu.
SLOTS = {("tokens", "c"): GrammarTag.KIND_CATEGORY, ("tokens", "f"): GrammarTag.KIND_FUNCTION,
         ("groups", "c"): GrammarTag.KIND_PHRASE, ("groups", "f"): GrammarTag.KIND_FUNCTION}


class Report:
    """Le compte rendu : erreurs (l'import est refusé), avertissements, et
    pour chaque sorte d'objet, ce qui est créé, modifié ou déjà à jour."""

    def __init__(self):
        self.errors, self.warnings = [], []
        self.counts = {}

    def error(self, message):
        self.errors.append(message)

    def warn(self, message):
        self.warnings.append(message)

    def count(self, what, outcome):
        self.counts.setdefault(what, {"créées": 0, "modifiées": 0, "à jour": 0})[outcome] += 1

    @property
    def ok(self):
        return not self.errors

    def as_dict(self):
        return {"ok": self.ok, "errors": self.errors, "warnings": self.warnings, "counts": self.counts}


def _text(item, key):
    value = item.get(key)
    return value if isinstance(value, str) else ""


def _list(data, key, report):
    value = data.get(key, [])
    if not isinstance(value, list) or not all(isinstance(x, dict) for x in value):
        report.error(f"« {key} » doit être une liste d'objets.")
        return []
    return value


def _cycle(nodes, parent_of):
    """Le premier nœud pris dans une boucle de parents, sinon None."""
    for start in nodes:
        seen, node = set(), start
        while node is not None:
            if node in seen:
                return start
            seen.add(node)
            node = parent_of.get(node)
    return None


def _file_tags(tags):
    """Les étiquettes du fichier, comme des GrammarTag (id = place dans la liste),
    pour relire analyses et schémas avec grammar_analysis sans la base."""
    by_code = {(t["kind"], t["code"]): i + 1 for i, t in enumerate(tags)}
    items = [SimpleNamespace(id=i + 1, kind=t["kind"], code=t["code"], name=_text(t, "name"),
                             parent_id=by_code.get((t["kind"], t.get("parent"))))
             for i, t in enumerate(tags)]
    return ga.Tags(items), by_code


def _resolve(analysis, by_code, where, report):
    """tokens et groups, codes -> numéros (by_code : (kind, code) -> id) ; None si
    une étiquette est inconnue (grammar_analysis.check l'oublierait sans rien dire)."""
    out = {}
    for part in ("tokens", "groups"):
        items = analysis.get(part)
        if not isinstance(items, list):
            report.error(f"{where} : « {part} » doit être une liste.")
            return None
        resolved = []
        for item in items:
            if not isinstance(item, dict):
                report.error(f"{where} : un élément de « {part} » n'est pas un objet.")
                return None
            item = dict(item)
            for field in ("c", "f"):
                code = item.get(field)
                if code in (None, ""):
                    item[field] = None
                    continue
                kind = SLOTS[(part, field)]
                tag_id = by_code.get((kind, code))
                if tag_id is None:
                    report.error(f"{where} : étiquette inconnue « {code} » ({kind}).")
                    return None
                item[field] = tag_id
            resolved.append(item)
        out[part] = resolved
    return out["tokens"], out["groups"]


def validate(data):
    """Vérifie un fichier au format d'échange, de n'importe quelle langue, sans
    la base. -> Report."""
    report = Report()
    if not isinstance(data, dict):
        report.error("Le fichier doit contenir un objet JSON.")
        return report
    if data.get("format") != FORMAT:
        report.error(f"Ce n'est pas un fichier « {FORMAT} » (format : {data.get('format')!r}).")
        return report
    if data.get("version") != VERSION:
        report.error(f"Version {data.get('version')!r} : seule la version {VERSION} est lue.")
        return report

    # Les étiquettes : un code par type, un parent du même type, pas de boucle.
    tags = _list(data, "tags", report)
    seen = set()
    for t in tags:
        kind, code = t.get("kind"), t.get("code")
        if kind not in KINDS:
            report.error(f"Étiquette {code!r} : type {kind!r} inconnu.")
        elif not isinstance(code, str) or not code.strip() or len(code) > 20:
            report.error(f"Étiquette de type {kind} : code {code!r} vide ou trop long (20 signes au plus).")
        elif (kind, code) in seen:
            report.error(f"Étiquette « {code} » ({kind}) en double.")
        seen.add((kind, code))
        if t.get("status", GrammarTag.STATUS_OK) not in TAG_STATUSES:
            report.error(f"Étiquette « {code} » : statut {t.get('status')!r} inconnu.")
    if report.errors:
        return report
    for t in tags:
        parent = t.get("parent")
        if parent is not None and (t["kind"], parent) not in seen:
            report.error(f"Étiquette « {t['code']} » : parent « {parent} » introuvable parmi les {t['kind']}.")
    looped = _cycle([(t["kind"], t["code"]) for t in tags],
                    {(t["kind"], t["code"]): (t["kind"], t["parent"]) for t in tags if t.get("parent") is not None})
    if looped:
        report.error(f"Étiquette « {looped[1]} » : ses parents forment une boucle.")
    file_tags, by_code = _file_tags(tags)

    # Les phrases.
    sentences = _list(data, "sentences", report)
    sentence_ids = set()
    for s in sentences:
        sid = s.get("id")
        if not isinstance(sid, str) or not sid:
            report.error(f"Phrase sans identifiant : {_text(s, 'text')!r}.")
        elif sid in sentence_ids:
            report.error(f"Phrase « {sid} » en double.")
        sentence_ids.add(sid)

    # Les règles : identifiants, parents, exemples, schémas.
    rules = _list(data, "rules", report)
    rule_ids = set()
    for r in rules:
        rid = r.get("id")
        if not isinstance(rid, str) or not rid:
            report.error(f"Règle sans identifiant : {_text(r, 'title')!r}.")
        elif rid in rule_ids:
            report.error(f"Règle « {rid} » en double.")
        rule_ids.add(rid)
    for r in rules:
        where = f"Règle « {r.get('id')} »"
        if r.get("parent") is not None and r["parent"] not in rule_ids:
            report.error(f"{where} : règle parente « {r['parent']} » introuvable.")
        if not _text(r, "title").strip():
            report.error(f"{where} : sans titre.")
        elif len(r["title"]) > 200:
            report.error(f"{where} : titre trop long (200 signes au plus).")
        if len(_text(r, "pattern")) > 300:
            report.error(f"{where} : schéma trop long (300 signes au plus).")
        if r.get("status", GrammarRule.STATUS_DRAFT) not in RULE_STATUSES:
            report.error(f"{where} : statut {r.get('status')!r} inconnu.")
        cited = set()
        for x in r.get("examples") or []:
            sid = x.get("sentence") if isinstance(x, dict) else None
            if sid not in sentence_ids:
                report.error(f"{where} : l'exemple « {sid} » n'est pas dans « sentences ».")
            elif sid in cited:
                report.error(f"{where} : l'exemple « {sid} » est cité deux fois.")
            cited.add(sid)
        for element in ga.parse_pattern(_text(r, "pattern"), file_tags):
            if element["kind"] == "unknown":
                report.warn(f"{where} : « {element['text']} » du schéma n'est ni une étiquette ni un mot.")
    looped = _cycle([r["id"] for r in rules], {r["id"]: r.get("parent") for r in rules})
    if looped:
        report.error(f"Règle « {looped} » : ses parents forment une boucle.")

    # Les analyses : une par phrase, des étiquettes connues, une structure valide.
    analysed = set()
    for a in _list(data, "analyses", report):
        sid = a.get("sentence")
        where = f"Analyse de « {sid} »"
        if sid not in sentence_ids:
            report.error(f"{where} : la phrase n'est pas dans « sentences ».")
        elif sid in analysed:
            report.error(f"{where} : en double.")
        analysed.add(sid)
        if a.get("source", SentenceAnalysis.SOURCE_MANUAL) not in ANALYSIS_SOURCES:
            report.error(f"{where} : source {a.get('source')!r} inconnue.")
        resolved = _resolve(a, by_code, where, report)
        if resolved is not None:
            checked = ga.check(*resolved, file_tags)
            if isinstance(checked, str):
                report.error(f"{where} : {checked}")
    return report


def _split_sentence(sid):
    target_type, _, key = sid.partition(":")
    return (target_type, key) if target_type in TARGETS and key else None


def _save(obj, values, report, what, user=None):
    """Crée ou met à jour obj avec values ; compte le résultat. `user` : noté
    comme auteur de la modification (updated_by), si le modèle en a un."""
    changed = list(values) if obj.pk is None else [f for f in values if getattr(obj, f) != values[f]]
    outcome = "créées" if obj.pk is None else "modifiées" if changed else "à jour"
    if changed:
        for f in changed:
            setattr(obj, f, values[f])
        if user is not None and hasattr(obj, "updated_by"):
            obj.updated_by = user
        obj.save()
    report.count(what, outcome)
    return obj


def _positions(keys, current):
    """La position de chaque élément (keys : dans l'ordre du fichier ; current :
    clé -> objet en base). Si le fichier garde l'ordre de la base et n'ajoute
    qu'à la fin, les positions en place sont gardées (un nouvel import ne
    change rien) ; sinon, tout est renuméroté dans l'ordre du fichier."""
    old = [k for k in keys if k in current]
    in_base = sorted(old, key=lambda k: (current[k].position, current[k].id))
    tail = keys[len(old):]
    if old == in_base and old == keys[:len(old)]:
        top = max((current[k].position for k in old), default=-1)
        return {**{k: current[k].position for k in old}, **{k: top + 1 + i for i, k in enumerate(tail)}}
    return {k: i for i, k in enumerate(keys)}


def import_grammar(data, apply=False, user=None):
    """Écrit un fichier au format d'échange (hakka) dans la base -> Report.
    Ajoute et met à jour ; ne supprime rien. Sans `apply`, tout est annulé
    à la fin : le compte rendu dit ce qui changerait."""
    report = validate(data)
    if not report.ok:
        return report
    if data.get("language") != "hak":
        report.error(f"Langue {data.get('language')!r} : seule une grammaire du hakka (« hak ») s'importe ici. "
                     "Le fichier est valide.")
        return report

    sentences = {s["id"]: s for s in data.get("sentences", [])}
    keys = {}
    for sid in sentences:
        split = _split_sentence(sid)
        if split is None:
            report.error(f"Phrase « {sid} » : identifiant attendu « expression:… », « addition:… » ou « segment:… ».")
        keys[sid] = split
    for a in data.get("analyses", []):
        if a.get("source") == "parser":
            report.error(f"Analyse de « {a['sentence']} » : la source « parser » (tumuparau) ne s'importe pas ici.")
    if not report.ok:
        return report

    wanted = {}
    for target_type, key in keys.values():
        wanted.setdefault(target_type, set()).add(key)
    found = {(s["target_type"], s["target_key"]) for s in grammar.sentences(wanted)} if wanted else set()
    for sid, split in keys.items():
        if split not in found:
            report.warn(f"Phrase « {sid} » introuvable dans le corpus : son exemple et son analyse "
                        "sont gardés avec le texte du fichier.")

    with transaction.atomic():
        # 1. Les étiquettes, par (type, code), chaque parent avant ses enfants ;
        # leur place dans le fichier donne leur position parmi celles du même type.
        file_tags = data.get("tags", [])
        by_key = {(t["kind"], t["code"]): t for t in file_tags}
        existing = {(t.kind, t.code): t for t in GrammarTag.objects.all()}
        position = {}
        for kind in KINDS:
            position.update(_positions([k for k in by_key if k[0] == kind], existing))
        tag_of = {}

        def save_tag(key):
            if key in tag_of:
                return tag_of[key]
            t = by_key[key]
            parent = save_tag((t["kind"], t["parent"])) if t.get("parent") is not None else None
            values = {"kind": t["kind"], "code": t["code"], "name": _text(t, "name")[:100],
                      "description": _text(t, "description"), "tests": _text(t, "tests"),
                      "equivalent": _text(t, "equivalent")[:60], "status": t.get("status") or GrammarTag.STATUS_OK,
                      "parent_id": parent.id if parent else None, "position": position[key]}
            tag_of[key] = _save(existing.get(key) or GrammarTag(), values, report, "étiquettes")
            return tag_of[key]
        for key in by_key:
            save_tag(key)

        # 2. Les règles, parents d'abord : « rule:<id> » de cette base, sinon
        # même titre sous le même parent (un nouvel import ne double rien).
        rules = data.get("rules", [])
        by_file_id = {r["id"]: r for r in rules}
        order, done = [], set()

        def visit(r):
            if r["id"] in done:
                return
            done.add(r["id"])
            if r.get("parent"):
                visit(by_file_id[r["parent"]])
            order.append(r)
        for r in rules:
            visit(r)
        # a. Retrouver chaque règle en base (sans rien écrire) ; sous une
        # règle nouvelle, tout est nouveau.
        match, used = {}, set()
        for r in order:
            rule = None
            if r["id"].startswith("rule:") and r["id"][5:].isdigit():
                rule = GrammarRule.objects.filter(id=int(r["id"][5:])).exclude(id__in=used).first()
                if rule is None:
                    report.warn(f"Règle « {r['id']} » absente de cette base : retrouvée par son titre, ou créée.")
            if rule is None and (not r.get("parent") or match[r["parent"]] is not None):
                parent_id = match[r["parent"]].id if r.get("parent") else None
                rule = (GrammarRule.objects.filter(parent_id=parent_id, title=r["title"]).exclude(id__in=used)
                        .order_by("id").first())
            match[r["id"]] = rule
            if rule is not None:
                used.add(rule.id)
        # b. Les positions, par parent ; c. l'écriture, parents d'abord.
        place = {}
        for parent in {r.get("parent") for r in rules}:
            under = [r["id"] for r in rules if r.get("parent") == parent]
            place.update(_positions(under, {k: match[k] for k in under if match[k] is not None}))
        rule_of = {}
        for r in order:
            values = {"parent_id": rule_of[r["parent"]].id if r.get("parent") else None, "title": r["title"],
                      "pattern": _text(r, "pattern"), "explanation": _text(r, "explanation"),
                      "learner_text": _text(r, "learner_text"), "post_text": _text(r, "post_text"),
                      "status": r.get("status") or GrammarRule.STATUS_DRAFT, "position": place[r["id"]]}
            rule_of[r["id"]] = _save(match[r["id"]] or GrammarRule(), values, report, "règles", user)

        # 3. Les exemples, par (règle, phrase).
        for r in rules:
            rule = rule_of[r["id"]]
            current = {(e.target_type, e.target_key): e for e in rule.examples.all()}
            listed = set()
            targets = [keys[x["sentence"]] for x in r.get("examples") or []]
            places = _positions(targets, current)
            for x, target in zip(r.get("examples") or [], targets):
                listed.add(target)
                example = current.get(target) or GrammarExample(rule=rule, target_type=target[0], target_key=target[1])
                values = {"focus": _text(x, "focus")[:40], "note": _text(x, "note")[:300], "position": places[target]}
                if example.pk is None:  # le texte du jour du lien, montré si la phrase disparaît
                    values["label"] = _text(sentences[x["sentence"]], "text")[:400]
                _save(example, values, report, "exemples")
            left = len(set(current) - listed)
            if left:
                report.warn(f"Règle « {r['title']} » : {left} exemple(s) en base absent(s) du fichier, laissé(s).")

        # 4. Les analyses, par phrase, avec les étiquettes de la base.
        db_tags = ga.Tags()
        db_codes = {(t.kind, t.code): t.id for t in db_tags.list}
        current = {(a.target_type, a.target_key): a for a in SentenceAnalysis.objects.all()}
        for a in data.get("analyses", []):
            target = keys[a["sentence"]]
            where = f"Analyse de « {a['sentence']} »"
            tokens, groups = ga.check(*_resolve(a, db_codes, where, report), db_tags)
            analysis = current.get(target) or SentenceAnalysis(target_type=target[0], target_key=target[1])
            text = _text(a, "text") if "text" in a or analysis.pk else _text(sentences[a["sentence"]], "text")
            values = {"text": text[:400], "tokens": tokens, "groups": groups,
                      "note": _text(a, "note"), "source": a.get("source") or SentenceAnalysis.SOURCE_MANUAL}
            if analysis.pk is None:
                values["label"] = text[:400]
            _save(analysis, values, report, "analyses", user)

        if not apply:
            transaction.set_rollback(True)
    return report
