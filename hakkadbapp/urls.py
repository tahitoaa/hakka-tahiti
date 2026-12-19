"""
URL configuration for hakkadbapp project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.1/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from django.urls import path
from . import views
from . import ask_ai
from . import pwa
from . import addition_duplicates, addition_merge, additions, ai, analyseur, assistant, books, case_fixes, char_review, grammar, grammar_analysis, grammar_corpus, grammar_import, hakkadict, importer, meihui, platform_corrections, platform_diff, platform_package, parcours, platform_upload, recordings, rey, search_sources, sources, surprising_readings, visas, wiktionary
# urls.py
from django.urls import path, re_path
from django.contrib.auth import views as auth_views

urlpatterns = [
    # Users are managed by hand there (2-3 editors); see permissions.py.
    path('admin/', admin.site.urls),
    # Application installable (Android / Chrome) : voir pwa.py.
    path('manifest.webmanifest', pwa.manifest, name='manifest'),
    path('sw.js', pwa.service_worker, name='service_worker'),
    path('hors-ligne/', pwa.offline, name='offline'),
    path('connexion/', auth_views.LoginView.as_view(extra_context={"title": "Connexion", "page": "login"}), name='login'),
    path('deconnexion/', auth_views.LogoutView.as_view(), name='logout'),
    path('', views.flashcards, name='flashcards'),
    # path('pronunciation/new/', views.newPronunciation, name='new_pronunciation'),
    # path('pronunciation/<int:pk>/edit/', views.edit_pronunciation, name='edit_pronunciation'),
    # path('pronunciation/<int:pk>/delete/', views.delete_pronunciation, name='delete_pronunciation'),
    # path('words/new/', views.new_word, name='new_word'),
    # path('words/<int:pk>/edit/', views.edit_word, name='edit_word'),
    # path('pronunciations/export', views.pronunciation_csv, name='pronunciation_csv'),
    # path('words/export', views.word_csv, name='word_csv'),
    # path('static', views.static, name='static'),
    # 
    path('reports', views.reports, name='reports'),
    path('doublons', views.duplicates_view, name='duplicates'),
    path("search/", views.search, name="search"),
    # One search across every source, no AI (search_sources.py): open to all.
    path("rechercher/", search_sources.page, name="rechercher"),
    # The tree of a Hakka sentence, from the analyses of « Grammaire » (analyseur.py): public.
    path("analyseur/", analyseur.page, name="analyseur"),
    path("api/analyseur/grammaire", analyseur.api_grammar, name="analyseur_grammaire"),
    path("api/analyseur/mots", analyseur.api_words, name="analyseur_mots"),
    path("api/rechercher", search_sources.api_search, name="api_rechercher"),
    # Grammar rules as a tree, illustrated by the site's sentences (grammar.py): owner only for now.
    path("grammaire/", grammar.page, name="grammar"),
    path("api/grammaire", grammar.api_tree, name="grammar_tree"),
    path("api/grammaire/regle", grammar.api_rule, name="grammar_rule"),
    path("api/grammaire/exemple", grammar.api_example, name="grammar_example"),
    path("api/grammaire/phrases", grammar.api_sentences, name="grammar_sentences"),
    path("api/grammaire/etiquettes", grammar_analysis.api_tags, name="grammar_tags"),
    path("api/grammaire/etiquette", grammar_analysis.api_tag, name="grammar_tag"),
    path("api/grammaire/analyse", grammar_analysis.api_analysis, name="grammar_analysis"),
    path("api/grammaire/analyse/enregistrer", grammar_analysis.api_save_analysis, name="grammar_analysis_save"),
    path("api/grammaire/analyse/ia", grammar_analysis.api_ai_analysis, name="grammar_analysis_ai"),
    path("api/grammaire/importer", grammar_import.api_import, name="grammar_import"),
    path("api/grammaire/corpus", grammar_corpus.api_corpus, name="grammar_corpus"),
    path("api/grammaire/corpus/saisir", grammar_corpus.api_enter, name="grammar_enter"),
    path("api/grammaire/induites", grammar_corpus.api_induced, name="grammar_induced"),
    path("api/grammaire/induites/creer", grammar_corpus.api_create_induced, name="grammar_induced_create"),
    path("api/grammaire/regle/ia", grammar_corpus.api_rule_ai, name="grammar_rule_ai"),
    # path("browse", views.browse, name="browse"),
    path("converter/", views.pinyin_converter, name="pinyin_converter"),
    path("transcripter/", views.transcripter, name="transcripter"),
    # Shared transcriptions: logged-in members only (views.transcriptions).
    path("ecouter/", views.transcriptions, name="transcriptions"),
    path("ecouter/<uuid:transcript_id>/", views.transcription_listen, name="transcription_listen"),
    path("api/transcriptions/publish", views.api_transcription_publish, name="api_transcription_publish"),
    path("api/transcriptions/lookup", views.api_transcription_lookup, name="api_transcription_lookup"),
    path("api/transcriptions/<uuid:transcript_id>/audio", views.api_transcription_audio, name="api_transcription_audio"),
    path("api/transcriptions/<uuid:transcript_id>/delete", views.api_transcription_delete, name="api_transcription_delete"),
    path("caracters", views.caracters, name="caracters"),
    path("flashcards/", views.flashcards, name="flashcards"),
    path("flashcards/<str:category>", views.flashcards, name="flashcards"),
    # path("hanzi/<str:hanzi_char>", views.hanzi, name="hanzi"),
    re_path(r'^hanzi/(?P<hanzi_char>[^/]+)/$', views.hanzi, name='hanzi'),
    path("phonemes/", views.phonemes, name="phonemes"),
    path('hanzi_by_pinyin/<str:syllable>', views.hanzi_by_pinyin, name='hanzi_by_pinyin'),
    path('hanzi_by_tone/<int:tone>', views.hanzi_by_tone, name='hanzi_by_tone'),
    path('comparaison-prononciations', views.pronunciation_comparison, name='pronunciation_comparison'),
    path('api/sources-table', views.api_sources_table, name='api_sources_table'),
    path('api/doubtful-readings', views.api_doubtful_readings, name='api_doubtful_readings'),
    path('api/index-prive/<str:name>', views.api_private_index, name='api_private_index'),
    path('dictionnaire-caracteres', views.character_dictionary, name='character_dictionary'),
    path('pronunciation/', views.pronunciation, name='pronunciation'),
    path('expressions/', views.expressions, name='expressions'),
    path("api/convert-text/", views.api_convert_text, name="api_convert_text"),
    path("api/words-data/", views.api_words_data, name="api_words_data"),
    path("expression-mesh/download", views.expression_mesh_download, name="expression_mesh_download"),
    path("expression-mesh/upload", views.expression_mesh_upload, name="expression_mesh_upload"),
    path("expression-mesh/<int:expr_id>", views.expression_mesh_entry, name="expression_mesh_entry"),
    path("expression-mesh/<int:expr_id>/reset", views.expression_mesh_reset, name="expression_mesh_reset"),
    path("export-corpus", views.export_corpus_generate, name="export_corpus_generate"),
    path("export-corpus/expressions.xlsx", views.export_expressions_spreadsheet, name="export_expressions_spreadsheet"),
    path("expression-mesh/sync", views.expression_mesh_sync, name="expression_mesh_sync"),
    path("word-notes/<int:word_id>", views.word_note_entry, name="word_note_entry"),
    path("saisie/", additions.saisie, name="saisie"),
    path("validation/", additions.validation, name="validation"),
    path("importer/", additions.document_import, name="document_import"),
    path("guide-saisie/", additions.input_guide, name="input_guide"),
    path("suggestions-ia/", additions.ai_suggestions, name="ai_suggestions"),
    path("brouillons/", additions.drafts, name="drafts"),
    path("api/hakkadict", hakkadict.api_lookup, name="hakkadict_lookup"),
    path("api/meihui", meihui.api_lookup, name="meihui_lookup"),
    path("api/meihui/traduction", meihui.api_translate, name="meihui_translate"),
    path("api/wiktionary", wiktionary.api_lookup, name="wiktionary_lookup"),
    path("api/rey", rey.api_search, name="rey_search"),
    path("api/rey/page/<int:image>", rey.api_page, name="rey_page"),
    path("api/rey/caractere", rey.api_char, name="rey_char"),
    path("api/livres/mciver", books.api_mciver, name="books_mciver"),
    path("api/livres/<str:book>/page/<int:image>", books.api_page, name="books_page"),
    path("api/hakkadict/brouillons", hakkadict.api_drafts, name="hakkadict_drafts"),
    path("api/hakkadict/traduction", hakkadict.api_translate, name="hakkadict_translate"),
    path("corrections-ereo/", platform_corrections.page, name="platform_corrections"),
    path("api/corrections-ereo", platform_corrections.api, name="api_platform_corrections"),
    path("parcours/", parcours.page, name="parcours"),
    path("api/parcours", parcours.api_items, name="parcours_api"),
    path("a-enregistrer/", recordings.page, name="recordings"),
    path("api/a-enregistrer/enregistre", recordings.api_recorded, name="recordings_recorded"),
    path("api/a-enregistrer/prises", recordings.api_sessions, name="recordings_sessions"),
    path("api/a-enregistrer/prises/<int:session_id>", recordings.api_session, name="recordings_session"),
    path("api/a-enregistrer/prises/<int:session_id>/envoi", recordings.api_session_upload, name="recordings_session_upload"),
    path("api/a-enregistrer/audio/envoi", recordings.api_audio_upload, name="recordings_audio_upload"),
    path("api/a-enregistrer/audio/enregistre", recordings.api_audio_saved, name="recordings_audio_saved"),
    path("api/a-enregistrer/audio/ecouter", recordings.api_audio_urls, name="recordings_audio_urls"),
    path("api/a-enregistrer/audio/version/<int:version_id>", recordings.api_audio_version, name="recordings_audio_version"),
    path("plateforme/", platform_upload.page, name="platform"),
    path("api/plateforme/paquet", platform_package.package, name="platform_package"),
    path("api/plateforme/paquet/exporte", platform_package.exported, name="platform_package_exported"),
    path("api/plateforme/importer", platform_upload.import_corpus, name="platform_upload"),
    path("plateforme/analyse", platform_upload.analysis, name="platform_analysis"),
    path("api/plateforme/diff", platform_diff.api_last_import, name="platform_diff"),
    path("api/plateforme/majuscules", case_fixes.api, name="platform_case_fixes"),
    path("api/ajouts/", additions.additions_api, name="additions_api"),
    path("api/ajouts/lot", additions.additions_bulk, name="additions_bulk"),
    path("api/ajouts/caracteres", char_review.api_characters, name="additions_characters"),
    path("api/ajouts/doublons", addition_duplicates.api_duplicates, name="additions_duplicates"),
    path("api/ajouts/doublons-lexique", addition_duplicates.api_lexicon_twins, name="additions_lexicon_twins"),
    path("api/lexique-expressions", addition_duplicates.api_lexicon_expressions, name="lexicon_expressions"),
    path("api/ajouts/occurrences", additions.additions_occurrences, name="additions_occurrences"),
    path("api/ajouts/sens-des-mots", additions.additions_word_senses, name="additions_word_senses"),
    path("api/ajouts/<int:addition_id>/fusionner", addition_merge.api_merge, name="addition_merge"),
    path("api/visas", visas.api_visas, name="visas"),
    path("api/visas/donner", visas.api_visa, name="visa_give"),
    path("api/lectures/decision", visas.api_reading_decision, name="reading_decision"),
    path("api/lexique-donnees", additions.lexicon_data, name="lexicon_data"),
    path("api/ajouts/source", additions.additions_rename_source, name="additions_rename_source"),
    path("api/ia/suggestion", ai.suggestion, name="ai_suggestion"),
    path("api/ia/demander", ask_ai.api_ask, name="ai_ask"),
    path("api/ia/relire", assistant.api_review, name="assistant_review"),
    path("api/ia/lectures-surprenantes", surprising_readings.api_check, name="surprising_readings"),
    path("api/ia/completer", assistant.api_complete, name="assistant_complete"),
    path("api/ia/mots", assistant.api_new_words, name="assistant_new_words"),
    path("api/ia/muet", assistant.api_mute, name="assistant_mute"),
    path("api/ia/nuit", assistant.api_nightly, name="assistant_nightly"),
    path("api/commentaires", assistant.api_comments, name="comments"),
    path("api/commentaires/<int:comment_id>", assistant.api_comment_action, name="comment_action"),
    path("api/import/analyse", importer.api_analyse, name="import_analyse"),
    path("api/import/langues", importer.api_languages, name="import_languages"),
    path("api/sources", sources.api_sources, name="sources"),
    path("api/import/<int:document_id>/extraire", importer.api_extract, name="import_extract"),
    path("api/import/<int:document_id>/colonnes", importer.api_columns, name="import_columns"),
    path("api/import/definir", importer.api_define, name="import_define"),
    path("api/import/texte", importer.api_paste, name="import_paste"),
    path("api/import/<int:document_id>/proposer", importer.api_propose, name="import_propose"),
    path("api/ajouts/<int:addition_id>", additions.addition_update, name="addition_update"),
    path("api/ajouts/<int:addition_id>/supprimer", additions.addition_delete, name="addition_delete"),
]
