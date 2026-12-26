import uuid
from functools import lru_cache

from django.conf import settings
from django.db import models
from itertools import product

from opencc import OpenCC

# Create converter: 's2t' = Simplified to Traditional, 't2s' = Traditional to Simplified
s2t = OpenCC('s2t')
t2s = OpenCC('t2s')


# The same few thousand characters are converted millions of times by the
# word lookups (text_to_words.find_words_by_hanzi_with_disambiguation): one
# OpenCC conversion each, kept.
@lru_cache(maxsize=None)
def to_trad(text):
    return s2t.convert(text)


@lru_cache(maxsize=None)
def to_simp(text):
    return t2s.convert(text)


@lru_cache(maxsize=None)
def _traditional_forms():
    """{simplified: every traditional form} from OpenCC's own table
    (发: 發 髮, 干: 幹 乾 干): s2t keeps only the first one."""
    import os
    import opencc
    out = {}
    path = os.path.join(os.path.dirname(opencc.__file__), "dictionary", "STCharacters.txt")
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                if "\t" in line:
                    simp, trads = line.rstrip("\n").split("\t", 1)
                    out.setdefault(simp, set()).update(trads.split())
    except OSError:
        pass
    return out


@lru_cache(maxsize=None)
def hanzi_forms(char):
    """Every form of a character, simplified and traditional: 髮 -> 发 發 髮.
    The lexicon stores one; a text may use any (a dictionary's 髮, a 發
    typed). Only a fallback: a form the lexicon has itself comes first."""
    simp = to_simp(char)
    return frozenset({char, simp, to_trad(char), *_traditional_forms().get(simp, ())})

class Initial(models.Model):
    initial = models.CharField(max_length=10, null=True)  # Adjust this as per your requirements

    def __str__(self):
        return self.initial

class Final(models.Model):
    final = models.CharField(max_length=10, null=True)  # Adjust this as per your requirements

    def __str__(self):
        return self.final

class Tone(models.Model):
    tone_number = models.PositiveIntegerField(choices=[(i, str(i)) for i in range(1, 7)])  # 6 tones
    def __str__(self):
        return str(self.tone_number)

class Pronunciation(models.Model):
    hanzi = models.CharField(max_length=1)
    initial = models.ForeignKey(Initial, related_name='pronunciations', on_delete=models.CASCADE)
    final = models.ForeignKey(Final, related_name='pronunciations', on_delete=models.CASCADE)
    tone = models.ForeignKey(
        Tone,
        related_name='pronunciations',
        on_delete=models.CASCADE,
        null=True,   # allow NULL in the database
        blank=True   # allow blank in forms/admin
    )

    def __str__(self):
        trad = s2t.convert(self.hanzi)     # Simplified to Traditional
        simp = t2s.convert(self.hanzi)     # Traditional to Simplified
        if (simp != trad):
            return f'{simp} ({trad})  {self.pinyin()}'
        else:
            return f'{simp}           {self.pinyin()}'
        
    def simp(self):
        return to_simp(self.hanzi)

    def trad(self):
        return to_trad(self.hanzi)
    
    def pinyin(self):
        superscript_map = {"1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "":""}
        return ''.join([str(self.initial or ''), str(self.final or ''), superscript_map[str(self.tone.tone_number) if self.tone else '']])

    def latex(self):
        # Compose pinyin from initial, final, and tone
        pinyin = f'\\hk{{{self.initial}}}{{{self.final}}}'
        
        # Return the full LaTeX command
        return f'\\newpinyin{{{self.hanzi}}}{{{pinyin}}}{{{self.tone}}}'

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['hanzi', 'initial', 'final', 'tone'],
                name='unique_pronunciation_combination'
            )
        ]

class Word(models.Model):
    pronunciations = models.ManyToManyField(Pronunciation, through='WordPronunciation')
    french = models.TextField()
    # Renamed from "tahitian" -- the field was mislabeled from the very
    # first migration; it has only ever held English translations (see
    # import_words_v2.py's WordImportRow).
    english = models.TextField()
    mandarin = models.TextField()
    category = models.CharField(max_length=20, default=None, null=True, blank=True)  # Category of the word (e.g., "HSK 1", "Beginner Vocabulary")
    status = models.CharField(max_length=20, default=None, null=True, blank=True)  # Status of the word (e.g., "common", "rare", etc.)
    # audio = models.TextField(defalut=None, null=True, blank=True)
    # The e_reo platform's own id for this word (wordCorpus.json's dict key),
    # carried through verbatim by platform_to_vercel on every import so it
    # stays the same across a reset+rebuild -- unlike this row's own pk,
    # which is destroyed and reassigned every time. Lets persistent
    # side-data (e.g. per-word comments) key off something stable instead
    # of a pk or a recomputed match. Null for rows never imported from the
    # platform (there is currently no other creation path).
    platform_id = models.CharField(max_length=64, unique=True, null=True, blank=True)

    def __str__(self):
        return f'{self.char()}'
    
    def char(self):
        return ''.join([wp.pronunciation.hanzi for wp in self.wordpronunciation_set.all()])
    
    def pinyin(self):
        return ''.join([wp.pronunciation.pinyin() for wp in self.wordpronunciation_set.all()])
    
    def simp(self):
        return ''.join([wp.pronunciation.simp() for wp in self.wordpronunciation_set.all()])
    
    def trad(self):
        return ''.join([wp.pronunciation.trad() for wp in self.wordpronunciation_set.all()])
    
class Expression(models.Model):
    """
    A multi-word expression (phrase, idiom, sentence fragment…)
    composed of an ordered list of Words.
    """
    text = models.TextField(help_text="space separated words simp", blank=True, null=True)
    rendering = models.TextField(help_text="pinyin+hanzi", blank=True, null=True, default="")
    french = models.TextField(help_text="French translation of the expression")
    notes = models.TextField(blank=True, null=True)
    category = models.CharField(max_length=50, blank=True, null=True)
    status = models.CharField(max_length=20, blank=True, null=True)
    english = models.TextField(help_text="English", blank=True, null=True, default="")
    # The e_reo platform's own id for this expression (expressionCorpus.json's
    # dict key) -- see Word.platform_id for why this is carried through
    # verbatim instead of relying on this row's pk, which a reset+rebuild
    # destroys and reassigns.
    platform_id = models.CharField(max_length=64, unique=True, null=True, blank=True)

    # M2M through ExpressionWord to preserve order
    words = models.ManyToManyField(
        Word,
        through="ExpressionWord",
        related_name="expressions"
    )

    def __str__(self):
        return self.text + ' ' +' ' + self.french

    @property
    def words_ordered(self):
        return [ew.word for ew in self.expressionword_set.all() if ew.word]

    @property
    def simp(self):
        return ''.join(w.simp() for w in self.words_ordered)

    @property
    def trad(self):
        return ''.join(w.trad() for w in self.words_ordered)
        
    def french_translation(self):
        return self.french

class ExpressionWord(models.Model):
    """
    Connects each Expression to a Word, preserving the correct word order.
    """
    expression = models.ForeignKey(Expression, on_delete=models.CASCADE)
    word = models.ForeignKey(
        Word,
        on_delete=models.CASCADE,
        null=True,        # allow NULL in DB
        blank=True        # allow empty value in admin/forms
    )

    # Order inside the expression
    position = models.PositiveIntegerField()

    class Meta:
        ordering = ["position"]
        unique_together = ("expression", "position")

    def __str__(self):
        return f"{self.position}: {self.word}"

class WordPronunciation(models.Model):
    word = models.ForeignKey(Word, on_delete=models.CASCADE)
    pronunciation = models.ForeignKey(Pronunciation, on_delete=models.CASCADE)
    position = models.PositiveIntegerField()

    class Meta:
        ordering = ['position']

class VocabList(models.Model):
    name = models.CharField(max_length=100)  # Name of the vocab list (e.g., "HSK 1", "Beginner Vocabulary")
    words = models.ManyToManyField(Word, related_name='vocab_lists')  # Many-to-many relationship with Word

    def __str__(self):
        return self.name
    
class Traces(models.Model):
    timestamp = models.DateTimeField(auto_now_add=True)
    details = models.TextField(null=True, blank=True)  # Additional details about the action
    char_count = models.IntegerField(default=0)  # Count of characters processed
    word_count = models.IntegerField(default=0)  # Count of words processed
    # Raw platform corpus (words/expressions/themes) as read from e_reo_json/
    # at import time, only populated by `platform_to_vercel` -- lets any
    # deployed view query the exact platform snapshot a given import ran
    # against, without needing filesystem access to e_reo_json/ (which only
    # exists on a developer's machine, not on Vercel).
    platform_data = models.JSONField(null=True, blank=True)

    def __str__(self):
        return f"{self.timestamp} - {self.details or 'No Details'}"


class WordNote(models.Model):
    """A word's persistent, human-edited comment -- kept in its own table
    (never touched by import_words_from_df's reset=True, which only wipes
    Word/WordPronunciation/Pronunciation/Initial/Final/Tone) so it survives
    every `platform_to_vercel --yes` reset+rebuild. Keyed by the e_reo
    platform's own id (Word.platform_id), not by the Word's own pk, since
    that pk is destroyed and reassigned on every reset."""
    id = models.AutoField(primary_key=True)  # as created in 0017 (the site default is now BigAutoField)
    platform_id = models.CharField(max_length=64, unique=True)
    commentaire = models.TextField(blank=True, default="")
    # Opt-in, off by default: export_corpus() only includes this word in
    # wordCorpus.json when this is True -- same reasoning and default as
    # ExpressionNote.use_in_export.
    use_in_export = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"note for word {self.platform_id}"


class ExpressionNote(models.Model):
    """An expression's persistent, human-edited data -- the "maillage"
    (excel_format: a space-per-word hanzi phrase, see expression_mesh.py)
    plus a free-text comment. Same reasoning as WordNote: its own table,
    outside reset=True's reach, keyed by Expression.platform_id rather
    than the Expression's own reset-and-reassigned pk."""
    id = models.AutoField(primary_key=True)  # as created in 0017 (the site default is now BigAutoField)
    platform_id = models.CharField(max_length=64, unique=True)
    excel_format = models.TextField(blank=True, default="")
    commentaire = models.TextField(blank=True, default="")
    # Opt-in, off by default: export_corpus() only uses this expression's
    # maillage (excel_format) for its recomputed "hakka" target,
    # `components`, and contribution to words' `in_expression` when this is
    # True. Left False, export_corpus() falls back to the expression's
    # original import data (Expression.rendering / its DB ExpressionWord
    # links) instead -- so a hand-edited maillage never affects the
    # exported corpus until someone deliberately vouches for it.
    use_in_export = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"note for expression {self.platform_id}"

class LexiconAddition(models.Model):
    """A new word or expression typed in by an editor on the "Saisie" page,
    not (yet) in the Google Sheet / platform corpus. Same reasoning as
    WordNote: its own table, outside import_words_from_df's reset=True
    reach, so it survives every reset+rebuild. Gets its own platform_id up
    front (a fresh uuid, the same kind of id json_model.Identified mints)
    so a validated entry keeps one stable id across every corpus export."""
    KIND_WORD = "word"
    KIND_EXPRESSION = "expression"
    KIND_CHOICES = [(KIND_WORD, "Mot"), (KIND_EXPRESSION, "Expression")]
    # The Saisie's list (any other label can be typed: « Autre… »).
    WORD_TYPES = ["emprunt anglais", "emprunt tahitien", "emprunt français", "onomatopée",
                  "caractères phonétiques", "caractères inconnus"]
    # An onomatopoeia has no translation: its French and English say what it is.
    ONOMATOPOEIA = "onomatopée"
    ONOMATOPOEIA_TRANSLATIONS = {"french": "onomatopée", "english": "onomatopoeia"}

    STATUS_DRAFT = "draft"
    STATUS_REVIEW = "review"
    STATUS_VALIDATED = "validated"
    STATUS_REJECTED = "rejected"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Brouillon"),
        (STATUS_REVIEW, "À valider"),
        (STATUS_VALIDATED, "Validé"),
        (STATUS_REJECTED, "Rejeté"),
    ]

    kind = models.CharField(max_length=12, choices=KIND_CHOICES, default=KIND_WORD)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    # Word: the hanzi as one block ("屋家"). Expression: its maillage, one
    # space-separated token per word, optional ":gloss" -- the same format
    # as ExpressionNote.excel_format ("若 爸爸 在 屋家 么").
    hanzi = models.TextField()
    # Wenfa with digit tones, as typed in the converter ("wuk5 ka1").
    pinyin = models.TextField(blank=True, default="")
    french = models.TextField(blank=True, default="")
    english = models.TextField(blank=True, default="")
    # Comma-separated theme names, like Word.category / Expression.category.
    themes = models.CharField(max_length=200, blank=True, default="")
    observations = models.TextField(blank=True, default="")
    # Where the word comes from: the imported document's source ("Chappell &
    # Lamarre"), a book, a person... Empty for a plain entry.
    source = models.CharField(max_length=200, blank=True, default="")
    # The Saisie text exactly as typed (生(sen1) 人...), given back as is when
    # the addition is reopened; empty for imports and AI suggestions.
    input_text = models.TextField(blank=True, default="")
    # What kind of word it is, when it is out of the ordinary: a borrowing
    # (« emprunt anglais »), characters unknown or chosen for their sound,
    # an onomatopoeia… or any other label (WORD_TYPES). Kept apart from the
    # hakka: shown after it in parentheses, « ok3 OK (emprunt anglais) »,
    # which text_to_words.split_rendering() leaves out.
    word_type = models.CharField(max_length=60, blank=True, default="")
    # Made by the AI, not sorted yet: shown on « Suggestions IA » only; kept
    # (« → Brouillons ») it joins the Brouillons step of Suivi.
    ai_pending = models.BooleanField(default=False)
    platform_id = models.CharField(max_length=64, unique=True, default=uuid.uuid4)

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    # Quand il est devenu « Validé » (vide sinon) : l'ordre stable de la page
    # « À enregistrer » -- un nouvel ajout validé vient à la fin, sans
    # déplacer les autres (alignement des fichiers dans Audacity).
    validated_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self):
        return f"{self.get_kind_display()} {self.hanzi} ({self.get_status_display()})"

    def save(self, *args, **kwargs):
        from django.utils import timezone

        before = self.validated_at
        if self.status == self.STATUS_VALIDATED:
            self.validated_at = self.validated_at or timezone.now()
        else:
            self.validated_at = None
        update_fields = kwargs.get("update_fields")
        if update_fields is not None and self.validated_at != before:
            kwargs["update_fields"] = {*update_fields, "validated_at"}
        # Jamais de ponctuation dans un mot ; dans une expression, chaque signe
        # à part (punctuation.py) -- quel que soit le chemin (saisie, IA, import, fusion).
        from .punctuation import split_expression, strip_word

        if self.kind == self.KIND_WORD:
            self.hanzi, self.pinyin = strip_word(self.hanzi), strip_word(self.pinyin, pinyin=True)
        else:
            self.hanzi, self.pinyin = split_expression(self.hanzi, self.pinyin)
        adding = self._state.adding
        old_status = getattr(self, "_loaded_status", None)
        was_ai_pending = getattr(self, "_loaded_ai_pending", False)
        super().save(*args, **kwargs)
        # Les notifications (notifications.py) : un ajout créé, un statut changé.
        from .notifications import record

        record(self, adding, old_status, was_ai_pending and not self.ai_pending)
        self._loaded_status, self._loaded_ai_pending = self.status, self.ai_pending

    @classmethod
    def from_db(cls, db, field_names, values):
        obj = super().from_db(db, field_names, values)
        if "status" in field_names:
            obj._loaded_status = obj.status
        if "ai_pending" in field_names:
            obj._loaded_ai_pending = obj.ai_pending
        return obj


class SharedTranscript(models.Model):
    """An ELAN transcription published from the "Transcrire" page so that
    the working group can read and listen to it on a phone (page
    /ecouter/<id>/, members logged in only). `data` is the transcript as
    shown -- participants and segments with their hanzi, pinyin, french --
    a snapshot, not the .eaf: the .eaf stays on the transcriber's disk and
    is published again after each work session. The audio is a compressed
    copy in Supabase Storage (transcripts.py), never served by Django.
    One row per .eaf: `eaf_urn` is the URN ELAN writes in every file's
    header, so publishing the same file again updates its row."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    eaf_urn = models.CharField(max_length=200, unique=True)
    title = models.CharField(max_length=200)
    eaf_file_name = models.CharField(max_length=255, blank=True, default="")
    # {"participants": [{"name", "tier"}], "segments": [{"start", "end",
    #  "speaker" (index), "hanzi", "pinyin", "translation", "transcript"}]}
    data = models.JSONField(default=dict)
    # Object path in the storage bucket ("" until the audio is uploaded),
    # and the recording it was made from ("audio.wav:613456789"), so the
    # same recording isn't compressed and sent again on each publication.
    audio_path = models.CharField(max_length=255, blank=True, default="")
    audio_mime = models.CharField(max_length=60, blank=True, default="")
    audio_source = models.CharField(max_length=300, blank=True, default="")

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self):
        return self.title


class ReviewComment(models.Model):
    """A remark on an item -- an addition (LexiconAddition) or a lexicon
    word / expression: a plain comment, or a correction proposing a new
    value for one field. Written by the AI assistant (assistant.py) or an
    editor. A correction never changes the item by itself: an editor
    applies it (additions only; the lexicon is edited on the platform) or
    dismisses it."""
    TARGET_ADDITION = "addition"
    TARGET_WORD = "word"
    TARGET_EXPRESSION = "expression"
    TARGET_CHOICES = [(TARGET_ADDITION, "Ajout"), (TARGET_WORD, "Mot du lexique"),
                      (TARGET_EXPRESSION, "Expression du lexique")]
    KIND_COMMENT = "comment"
    KIND_CORRECTION = "correction"
    KIND_CHOICES = [(KIND_COMMENT, "Commentaire"), (KIND_CORRECTION, "Correction")]
    STATUS_OPEN = "open"
    STATUS_APPLIED = "applied"
    STATUS_DISMISSED = "dismissed"
    # A lexicon remark approved, to be done on the e-reo platform (by hand or an AI agent).
    STATUS_TODO = "todo"
    STATUS_CHOICES = [(STATUS_OPEN, "À traiter"), (STATUS_TODO, "À faire (e-reo)"), (STATUS_APPLIED, "Appliquée"),
                      (STATUS_DISMISSED, "Écartée")]
    PENDING = (STATUS_OPEN, STATUS_TODO)

    target_type = models.CharField(max_length=12, choices=TARGET_CHOICES)
    target_id = models.IntegerField()
    # The item as it was when commented ("屋家 · la maison"): stays readable
    # even if a lexicon reimport changes or drops it.
    target_label = models.CharField(max_length=300, blank=True, default="")
    kind = models.CharField(max_length=12, choices=KIND_CHOICES, default=KIND_COMMENT)
    text = models.TextField()
    # Corrections: which field, its value then, the proposed value.
    field = models.CharField(max_length=20, blank=True, default="")
    current_value = models.TextField(blank=True, default="")
    proposed_value = models.TextField(blank=True, default="")
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_OPEN)

    author = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    resolved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["target_type", "target_id"])]

    def __str__(self):
        return f"{self.get_kind_display()} sur {self.target_label or self.target_id}"


class AITarget(models.Model):
    """What the AI assistant knows of one item: muted by an editor (the AI
    never comments on it again), and when it last reviewed it (the nightly
    run skips what it already read, unless the item changed since).
    "reading": a character's reading (Pronunciation id) the « Lectures
    surprenantes » check already read (surprising_readings.py)."""
    TARGET_READING = "reading"
    TARGET_CHOICES = ReviewComment.TARGET_CHOICES + [(TARGET_READING, "Lecture d'un caractère")]
    target_type = models.CharField(max_length=12, choices=TARGET_CHOICES)
    target_id = models.IntegerField()
    muted = models.BooleanField(default=False)
    muted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["target_type", "target_id"], name="unique_ai_target")]

    def __str__(self):
        return f"{self.target_type} {self.target_id}{' (muet)' if self.muted else ''}"


class ImportedDocument(models.Model):
    """A text document (spreadsheet, CSV, text, Word, PDF with text) an
    editor imported to find new words (importer.py). Only its extracted
    text is kept, never the file: the words found are proposed "À valider",
    and the text stays as a source the lookups search first."""
    KIND_TABLE = "table"
    KIND_TEXT = "text"
    KIND_CHOICES = [(KIND_TABLE, "Tableau"), (KIND_TEXT, "Texte")]

    filename = models.CharField(max_length=255)
    kind = models.CharField(max_length=10, choices=KIND_CHOICES)
    # Tables: one line per row, cells separated by tabs. Texts: the text.
    text = models.TextField()
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.filename


class SourceSite(models.Model):
    """A source the 🔎 lookup (sources.py) may consult, edited in /admin/.
    "designated" sites come first; a lookup address ("{q}" = the word)
    lets the page be read directly, with no search. The domain "*" opens
    the search to the whole web."""
    KIND_DESIGNATED = "designated"
    KIND_BROAD = "broad"
    KIND_CHOICES = [(KIND_DESIGNATED, "Désignée"), (KIND_BROAD, "Web large")]

    name = models.CharField(max_length=100)
    domain = models.CharField(max_length=100, help_text="ex. hakkadictionary.com ; « * » = tout le web")
    kind = models.CharField(max_length=12, choices=KIND_CHOICES, default=KIND_DESIGNATED)
    lookup_url = models.CharField(max_length=300, blank=True, default="",
                                  help_text="Adresse d'une entrée, avec {q} pour le mot (facultatif)")
    priority = models.PositiveIntegerField(default=10, help_text="Plus petit = consulté en premier")
    active = models.BooleanField(default=True)
    notes = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ["priority", "name"]

    def __str__(self):
        return f"{self.name} ({self.domain})"


class SourceLookup(models.Model):
    """One 🔎 lookup for a word or character, kept so it is shown the same
    every time (and paid once) until someone refreshes it. `result`:
    {"documents": [...], "web": [{text, citations: [{url, title, cited_text}]}],
     "ai": [text], "sites": [...]}."""
    query = models.CharField(max_length=100, db_index=True)
    reading = models.CharField(max_length=100, blank=True, default="")
    result = models.JSONField(default=dict)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.query} ({self.created_at:%d/%m/%Y})"


class HakkadictTranslation(models.Model):
    """hakkadictionary.com: one character's Chinese texts put into French by
    the AI, on demand and once (hakkadict.py), shown with the dictionary.
    `texts`: {chinese: french} -- its senses and definitions; `words`:
    {word: {"fr", "mandarin"}} -- the words it quotes, "mandarin" when read as
    the Mandarin word written the same (the Hakka sense unknown)."""
    char = models.CharField(max_length=8, unique=True)   # traditional, as the dictionary writes it
    texts = models.JSONField(default=dict)
    words = models.JSONField(default=dict)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.char} ({len(self.texts)} textes, {len(self.words)} mots)"


class SourceTranslation(models.Model):
    """A licensed source's entry put into French by the AI, on demand and once
    (meihui.py: one row of the 梅惠客家話詞表, `key` = its row number). Shown
    with the source and its credit; also what licence.py compares the
    lexicon's definitions with (too close = a copy to reword)."""
    source = models.CharField(max_length=20)
    key = models.CharField(max_length=40)
    french = models.TextField(blank=True, default="")
    note = models.TextField(blank=True, default="")   # the source's note, in French
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("source", "key")]

    def __str__(self):
        return f"{self.source} {self.key} : {self.french[:40]}"


class ReyPage(models.Model):
    """One page of Charles Rey's Dictionnaire chinois-français, dialecte
    hac-ka (1926), read by the AI once (rey.py): its entries, kept so the
    page is never paid for twice. `image`: the scan's number (kf_<image>.png)."""
    image = models.IntegerField(unique=True)
    page = models.IntegerField(default=0)
    entries = models.JSONField(default=list)
    read_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["image"]

    def __str__(self):
        return f"Rey p. {self.page} (kf_{self.image})"


class BookPage(models.Model):
    """One page of an old dictionary read by the AI once (books.py): Rey 1926
    (book "rey", `image` = the scan's number kf_<image>.png) or McIver
    (book "mciver", `image` = the page of the PDF on Wikimedia Commons). Its
    entries are kept so a page is never paid for twice; `header` = the
    syllable printed at the top of the page (McIver), which places the page
    in the syllable index. Replaces ReyPage (copied by migration 0051)."""
    BOOKS = [("rey", "Rey 1926"), ("mciver", "McIver")]
    book = models.CharField(max_length=16, choices=BOOKS)
    image = models.IntegerField()
    page = models.IntegerField(default=0)
    header = models.CharField(max_length=40, blank=True, default="")
    entries = models.JSONField(default=list)
    read_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["book", "image"]
        unique_together = [("book", "image")]

    def __str__(self):
        return f"{self.get_book_display()} p. {self.page} (image {self.image})"


class Visa(models.Model):
    """A member's opinion (visa) on an item still to decide: an addition
    (target_type "addition", target_key its id) or the reading of a
    character in the additions (target_type "reading", target_key
    "家|ka1"), or a sentence of « La phrase qui pousse » (target_type
    "phrase", target_key syntax_game.phrase_key: its present content, so a
    corrected sentence starts again without visas). Every editor may give one per item, and change or withdraw
    it; deciding stays with the validators (an addition's status, a
    reading's ReadingDecision)."""
    TARGET_ADDITION = "addition"
    TARGET_READING = "reading"
    TARGET_PHRASE = "phrase"
    TARGET_CHOICES = [(TARGET_ADDITION, "Ajout"), (TARGET_READING, "Lecture d'un caractère"),
                      (TARGET_PHRASE, "Phrase du jeu")]
    OPINION_OK = "ok"
    OPINION_KO = "ko"
    OPINION_CHOICES = [(OPINION_OK, "Favorable"), (OPINION_KO, "Défavorable")]

    target_type = models.CharField(max_length=12, choices=TARGET_CHOICES)
    target_key = models.CharField(max_length=64)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.CASCADE)
    opinion = models.CharField(max_length=4, choices=OPINION_CHOICES)
    comment = models.TextField(blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["updated_at"]
        constraints = [models.UniqueConstraint(fields=["target_type", "target_key", "user"], name="one_visa_per_user")]

    def __str__(self):
        return f"{self.user} {self.opinion} {self.target_type} {self.target_key}"


class ReadingDecision(models.Model):
    """A validator's decision on a reading the additions give a character
    (« Caractères » step of Suivi): accepted (right, even if the lexicon
    doesn't have it yet) or refused (to correct in the additions)."""
    STATUS_ACCEPTED = "accepted"
    STATUS_REFUSED = "refused"
    STATUS_CHOICES = [(STATUS_ACCEPTED, "Acceptée"), (STATUS_REFUSED, "Refusée")]

    char = models.CharField(max_length=4)
    reading = models.CharField(max_length=16)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES)
    decided_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    decided_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["char", "reading"], name="one_decision_per_reading")]

    def __str__(self):
        return f"{self.char} {self.reading} {self.status}"


class PhraseReview(models.Model):
    """Ce que la relecture (phrase_review.py) a changé à une phrase de « La
    phrase qui pousse » : son texte corrigé et la décision d'un validateur.
    Une phrase sans ligne ici est telle que dans syntax_seed.json, « À
    relire ». `seed_key` : syntax_game.phrase_key de la phrase d'origine ; si
    le parcours change la phrase, elle est donc à relire de nouveau."""
    STATUS_REVIEW = "review"
    STATUS_VALIDATED = "validated"
    STATUS_REJECTED = "rejected"
    STATUS_CHOICES = [(STATUS_REVIEW, "À relire"), (STATUS_VALIDATED, "Validée"), (STATUS_REJECTED, "Rejetée")]

    seed_key = models.CharField(max_length=64, unique=True)
    text = models.CharField(max_length=200, help_text="Un mot, une espace, un mot…")
    french = models.CharField(max_length=300)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_REVIEW)
    corrected_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    decided_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.text} ({self.get_status_display()})"


class GrammarRule(models.Model):
    """One node of the « Grammaire » tree (grammar.py): a chapter (« La
    négation »), a rule under it (« La négation au présent »), a finer rule
    under that... Its own table, outside the lexicon's reset=True reach.
    Private for now: the owner only (permissions.owner_required)."""
    STATUS_DRAFT = "draft"
    STATUS_DONE = "done"
    STATUS_CHOICES = [(STATUS_DRAFT, "Brouillon"), (STATUS_DONE, "Rédigée")]

    parent = models.ForeignKey("self", related_name="children", on_delete=models.CASCADE, null=True, blank=True)
    position = models.PositiveIntegerField(default=0)
    title = models.CharField(max_length=200)
    # The rule as a pattern: « Sujet + ng² + Verbe (+ Complément) ».
    pattern = models.CharField(max_length=300, blank=True, default="")
    explanation = models.TextField(blank=True, default="")
    # For learners (grammar_corpus.api_rule_ai): the rule told as simply as
    # possible, and a short article to publish (Facebook). Drafted by the AI
    # or by hand, always edited before use.
    learner_text = models.TextField(blank=True, default="")
    post_text = models.TextField(blank=True, default="")
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_DRAFT)

    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["parent_id", "position", "id"]

    def __str__(self):
        return self.title


class GrammarExample(models.Model):
    """A sentence that illustrates a rule: a lexicon expression, an addition
    or a segment of a published transcription. A link, not a copy:
    correcting the sentence corrects the example. Keyed by what survives a
    lexicon reset (Expression.platform_id), the addition's id, or the
    transcription and the segment's start (« <uuid>@<start ms> »: a segment
    keeps its start when the transcription is published again). `label`:
    the sentence as it was when linked, shown if it is gone."""
    TARGET_EXPRESSION = "expression"
    TARGET_ADDITION = "addition"
    TARGET_SEGMENT = "segment"
    TARGET_CHOICES = [(TARGET_EXPRESSION, "Expression du lexique"), (TARGET_ADDITION, "Ajout"),
                      (TARGET_SEGMENT, "Segment de transcription")]

    rule = models.ForeignKey(GrammarRule, related_name="examples", on_delete=models.CASCADE)
    target_type = models.CharField(max_length=12, choices=TARGET_CHOICES)
    target_key = models.CharField(max_length=80)
    label = models.CharField(max_length=400, blank=True, default="")
    # The word the rule is about in this sentence (ng²: 唔), highlighted.
    focus = models.CharField(max_length=40, blank=True, default="")
    note = models.CharField(max_length=300, blank=True, default="")
    position = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [models.UniqueConstraint(fields=["rule", "target_type", "target_key"], name="one_example_per_rule")]

    def __str__(self):
        return f"{self.rule} : {self.label or self.target_key}"


class GrammarTag(models.Model):
    """A label of the « Grammaire » analyses (grammar_analysis.py), defined
    as the work goes: a word category (N, V, Nég…), a phrase category (GN,
    GV, P…) or a syntactic function (sujet, objet…). `parent`: a finer one
    under a broader one (V › V de mouvement): a schema asking for V accepts
    it. `status` proposed: suggested by the AI, not yet accepted."""
    KIND_CATEGORY = "category"
    KIND_PHRASE = "phrase"
    KIND_FUNCTION = "function"
    KIND_CHOICES = [(KIND_CATEGORY, "Catégorie de mot"), (KIND_PHRASE, "Groupe"), (KIND_FUNCTION, "Fonction")]
    STATUS_OK = "ok"
    STATUS_PROPOSED = "proposed"
    STATUS_CHOICES = [(STATUS_OK, "Retenue"), (STATUS_PROPOSED, "Proposée par l'IA")]

    kind = models.CharField(max_length=10, choices=KIND_CHOICES)
    code = models.CharField(max_length=20)
    name = models.CharField(max_length=100, blank=True, default="")
    description = models.TextField(blank=True, default="")
    # How to recognise it, by what the word accepts around it (« se nie par 唔,
    # prend 倒 après lui ») -- the tests that frame the analysis.
    tests = models.TextField(blank=True, default="")
    # Its Universal Dependencies equivalent (NOUN, nsubj…), for comparison.
    equivalent = models.CharField(max_length=60, blank=True, default="")
    parent = models.ForeignKey("self", related_name="children", on_delete=models.SET_NULL, null=True, blank=True)
    position = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_OK)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["kind", "position", "id"]
        constraints = [models.UniqueConstraint(fields=["kind", "code"], name="one_tag_code_per_kind")]

    def __str__(self):
        return f"{self.code} ({self.get_kind_display()})"


class SentenceAnalysis(models.Model):
    """The analysis of one sentence (same targets as GrammarExample), shared
    by every rule that quotes it. Linear: `tokens`, the words in order,
    [{t: hanzi, p: pinyin, c: category tag id, f: function tag id, g: gloss}].
    Tree: `groups`, the constituents as spans of tokens,
    [{s: first token, e: after the last, c: phrase tag id, f: function tag id}]
    -- nested, never crossing (grammar_analysis.check). `text`: the sentence's
    hanzi when analysed, to tell when it has changed since."""
    SOURCE_MANUAL = "manual"
    SOURCE_AI = "ai"
    SOURCE_CHOICES = [(SOURCE_MANUAL, "Manuelle"), (SOURCE_AI, "Proposée par l'IA, revue")]

    target_type = models.CharField(max_length=12, choices=GrammarExample.TARGET_CHOICES)
    target_key = models.CharField(max_length=80)
    text = models.CharField(max_length=400, blank=True, default="")
    label = models.CharField(max_length=400, blank=True, default="")
    tokens = models.JSONField(default=list)
    groups = models.JSONField(default=list)
    note = models.TextField(blank=True, default="")
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default=SOURCE_MANUAL)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["target_type", "target_key"], name="one_analysis_per_sentence")]

    def __str__(self):
        return self.label or self.target_key


class RecordingSession(models.Model):
    """« À enregistrer » : une prise déclarée -- les éléments cochés
    « enregistré » d'une séance, dans l'ordre de la prise, qui forment un
    enregistrement daté à découper dans Audacity (étiquettes numérotées).
    À traiter, puis traitée une fois les fichiers découpés et nommés.
    Supprimée : ses éléments redeviennent « à déclarer »."""
    STATUS_TO_PROCESS = "to_process"
    STATUS_PROCESSED = "processed"
    STATUS_CHOICES = [(STATUS_TO_PROCESS, "À traiter"), (STATUS_PROCESSED, "Traitée")]

    recorded_on = models.DateField()
    label = models.CharField(max_length=200, blank=True, default="")
    notes = models.TextField(blank=True, default="")
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_TO_PROCESS)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    processed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    processed_at = models.DateTimeField(null=True, blank=True)
    # L'enregistrement de la séance (.wav joint depuis l'onglet « Prises »),
    # dans le stockage Supabase : à découper dans Audacity.
    audio_path = models.CharField(max_length=255, blank=True, default="")
    audio_name = models.CharField(max_length=255, blank=True, default="")
    audio_size = models.BigIntegerField(null=True, blank=True)
    audio_seconds = models.FloatField(null=True, blank=True)
    # ✂ Découper : les sons ratés de cet audio, ignorés ([[début, fin], …] en
    # secondes), pour qu'aucun mot ne les reprenne plus tard.
    cut_ignored = models.JSONField(default=list, blank=True)
    # ✂ Découper : les morceaux rendus muets ([[début, fin], …]) -- une toux,
    # un bruit dans un mot : les fichiers des mots les sautent, l'audio
    # entier, lui, ne change pas.
    cut_muted = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["-recorded_on", "-id"]

    def __str__(self):
        return f"Prise du {self.recorded_on:%d/%m/%Y}{f' ({self.label})' if self.label else ''}"


class RecordedItem(models.Model):
    """« À enregistrer » : un mot ou une expression coché « enregistré » par
    la personne qui enregistre, dans l'ordre de la prise (recorded_at), pour
    aligner les fichiers avec leurs noms (étiquettes Audacity). La clé est le
    nom de fichier attendu : deux homophones à enregistrer partagent le leur.
    Décoché : la ligne est supprimée. Une fois l'audio sur la plateforme,
    l'élément n'est plus à enregistrer et sort de la liste (la ligne reste)."""
    KIND_CHOICES = [("word", "Mot"), ("expression", "Expression")]

    kind = models.CharField(max_length=12, choices=KIND_CHOICES)
    filename = models.CharField(max_length=255)
    # Ce qui a été enregistré, tel qu'affiché au moment de cocher.
    hanzi = models.TextField(blank=True, default="")
    pinyin = models.TextField(blank=True, default="")
    french = models.TextField(blank=True, default="")
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    recorded_at = models.DateTimeField(auto_now_add=True)
    # La prise déclarée qui le contient (RecordingSession), ou vide : à déclarer.
    session = models.ForeignKey(RecordingSession, related_name="items", on_delete=models.SET_NULL, null=True, blank=True)
    # Sa place dans la prise (0, 1, …) : l'ordre de l'audio, réordonnable.
    position = models.PositiveIntegerField(default=0)
    # Sa découpe dans l'enregistrement de la prise (secondes), faite en ligne
    # (✂ Découper) : l'audio entier reste, on n'en garde que les bornes.
    cut_start = models.FloatField(null=True, blank=True)
    cut_end = models.FloatField(null=True, blank=True)
    # Le moment du « ✓ Lu » en mode série (secondes depuis le début), pour
    # aider la découpe à retrouver le mot dans l'audio.
    mark = models.FloatField(null=True, blank=True)
    # Ses versions audio (RecordedAudio) : une par personne au plus.

    class Meta:
        ordering = ["recorded_at", "id"]
        constraints = [models.UniqueConstraint(fields=["kind", "filename"], name="recorded_item_unique")]

    def __str__(self):
        return f"{self.filename} ({self.kind})"

    def to_check(self):
        """Enregistré seul (hors prise) et pas encore accepté : à écouter
        dans « 🎧 Prises » avant d'être prêt."""
        kept = self.retained()
        return bool(kept and not self.session_id and kept.accepted_at is None)

    def retained(self):
        """La version qui part dans le zip et qu'on écoute d'abord : celle
        retenue par un éditeur, sinon la plus récente (None : aucune)."""
        audios = list(self.audios.all())
        chosen = [a for a in audios if a.chosen]
        return (chosen or sorted(audios, key=lambda a: (a.updated_at, a.id)))[-1] if audios else None


class RecordedAudio(models.Model):
    """Une version audio d'un élément à enregistrer, enregistrée depuis la page :
    chaque membre peut déposer la sienne (une au plus par élément ; la refaire
    la remplace), en même temps que les autres. Le .wav est dans le stockage
    Supabase (transcripts.py, préfixe « a-enregistrer/ »), lisible par tout
    membre connecté via une adresse signée."""
    item = models.ForeignKey(RecordedItem, related_name="audios", on_delete=models.CASCADE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    path = models.CharField(max_length=255)
    seconds = models.FloatField(null=True, blank=True)
    # Retenue par un éditeur pour le zip e-reo (une au plus par élément).
    chosen = models.BooleanField(default=False)
    # Écoutée et acceptée par un éditeur (étape « 🎧 Prises ») : une version
    # enregistrée seule, hors prise, n'est « prête » qu'une fois acceptée.
    # La refaire (nouveau fichier) l'efface : à réécouter.
    accepted_at = models.DateTimeField(null=True, blank=True)
    accepted_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created_at", "id"]
        constraints = [models.UniqueConstraint(fields=["item", "user"], name="one_audio_per_user")]

    def __str__(self):
        return f"{self.item} par {self.user or '?'}"


class ExportedItem(models.Model):
    """An element put in a zip for e-reo (« Préparer un zip pour e-reo »):
    the next zip leaves it out (unchecked, under « Déjà exportés ») as long as
    what would leave is the same -- same JSON, same audio (``signature``).
    An addition edited since, a new correction or a new recording changes
    the signature: it is proposed again."""

    item_id = models.CharField(max_length=64, unique=True)
    kind = models.CharField(max_length=12)
    origin = models.CharField(max_length=12)
    signature = models.CharField(max_length=40)
    exported_at = models.DateTimeField(auto_now=True)
    exported_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL,
                                    null=True, blank=True)

    def __str__(self):
        return f"{self.item_id} ({self.exported_at:%Y-%m-%d})"


class VariantMember(models.Model):
    """Variantes / équivalents : des entrées (mots et expressions du lexique,
    ajouts) qui disent la même chose autrement -- autre prononciation ou
    autres caractères. Un groupe = toutes les lignes du même `group` ; chaque
    entrée y figure par son identifiant plateforme (stable d'un import à
    l'autre, comme pour WordNote), dans un seul groupe. Voir variants.py."""
    platform_id = models.CharField(max_length=64, unique=True)
    group = models.CharField(max_length=36, db_index=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL,
                                   null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.platform_id} ∈ {self.group}"


class Activity(models.Model):
    """Le fil des notifications (notifications.py) : un ajout créé, ou son
    statut changé, par qui. Écrit par LexiconAddition.save ; le texte est
    gardé tel qu'il était (l'ajout peut changer ou disparaître ensuite)."""
    KIND_ADDED = "added"
    KIND_STATUS = "status"
    KIND_CHOICES = [(KIND_ADDED, "Ajout"), (KIND_STATUS, "Statut")]

    kind = models.CharField(max_length=10, choices=KIND_CHOICES)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    addition = models.ForeignKey(LexiconAddition, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    hanzi = models.CharField(max_length=200, blank=True, default="")
    pinyin = models.CharField(max_length=200, blank=True, default="")
    french = models.CharField(max_length=200, blank=True, default="")
    old_status = models.CharField(max_length=12, blank=True, default="")
    new_status = models.CharField(max_length=12, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self):
        return f"{self.kind} {self.hanzi} {self.old_status}→{self.new_status}"


class ActivitySeen(models.Model):
    """Jusqu'où chacun a lu ses notifications (la cloche 🔔)."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.CASCADE)
    seen_at = models.DateTimeField()
