# myapp/templatetags/pronunciation_tags.py

from django import template
from opencc import OpenCC

from hakkadbapp import romanization

register = template.Library()

# Same pair of converters models.py instantiates for Pronunciation/Word --
# duplicated here rather than imported so this templatetags module has no
# dependency on models.py (avoids the app-loading-order issues that can
# come from templatetags importing models at module scope).
_s2t = OpenCC('s2t')
_t2s = OpenCC('t2s')


@register.filter
def to_simp(hanzi):
    return _t2s.convert(hanzi) if hanzi else hanzi


@register.filter
def to_trad(hanzi):
    return _s2t.convert(hanzi) if hanzi else hanzi

@register.simple_tag
def hanzi_forms_json(pronunciations):
    """<script id="hanzi-forms">: every other form of the lexicon's
    characters -> its simplified one (髮 發 -> 发), for HanziForms.js: a
    character typed in another form than the lexicon's is still known."""
    from django.utils.html import json_script
    from hakkadbapp.models import hanzi_forms
    from hakkadbapp.models import to_simp as simp_of
    table = {}
    for p in pronunciations or []:
        hanzi = getattr(p, "hanzi", "")
        if not hanzi:
            continue
        simp = simp_of(hanzi)
        for form in hanzi_forms(hanzi):
            if form != simp:
                table.setdefault(form, simp)
    return json_script(table, "hanzi-forms")


@register.simple_tag
def combo_exists(initial_id, final_id, combo_set):
    return (initial_id, final_id) in combo_set

@register.simple_tag
def combo_hanzi_list(initial_id, final_id, combo_hanzi):
    return combo_hanzi.get((initial_id, final_id), [])

@register.simple_tag
def romanize_all(initial, final, tone=""):
    """Every transcription system for one stored syllable, one span each;
    only the one picked in the header menu is visible (see base.html).
    Mappings: hakkadbapp/romanization.json."""
    return romanization.romanize_all_html(initial, final, tone)


@register.simple_tag
def romanize(initial, final, tone="", system_id=None):
    """A single system, for places that need plain text (default system
    when `system_id` is omitted)."""
    return romanization.romanize(initial, final, tone, system_id)


_SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹"


@register.filter
def tones(pinyin):
    """« wuk5ka1 » -> « wuk⁵ka¹ » : les tons toujours en exposants."""
    import re
    return re.sub(r"(?i)([a-zü])([0-8])(?![0-9])", lambda m: m.group(1) + _SUP[int(m.group(2))], str(pinyin or ""))
