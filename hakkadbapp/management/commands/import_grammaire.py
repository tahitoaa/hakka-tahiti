"""Importe une grammaire au format d'échange commun tumu-kin : voir
hakkadbapp/grammar_exchange.py. Sans --appliquer, rien n'est écrit : le
compte rendu dit ce qui changerait. Un fichier d'une autre langue (le
tahitien de tumuparau) est seulement vérifié.

    python manage.py import_grammaire grammaire-hakka.json             # essai
    python manage.py import_grammaire grammaire-hakka.json --appliquer # écrit
"""
import json

from django.core.management.base import BaseCommand, CommandError

from hakkadbapp.grammar_exchange import import_grammar


class Command(BaseCommand):
    help = "Importe une grammaire au format d'échange tumu-kin (JSON). Essai sans --appliquer."

    def add_arguments(self, parser):
        parser.add_argument("path", help="le fichier JSON à lire")
        parser.add_argument("--appliquer", action="store_true", help="écrire dans la base (sinon : essai)")

    def handle(self, *args, **options):
        try:
            with open(options["path"], encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError) as e:
            raise CommandError(f"Fichier illisible : {e}")
        report = import_grammar(data, apply=options["appliquer"])
        for message in report.warnings:
            self.stdout.write(self.style.WARNING(f"Attention : {message}"))
        for message in report.errors:
            self.stdout.write(self.style.ERROR(f"Erreur : {message}"))
        for what, counts in report.counts.items():
            self.stdout.write(f"{what} : " + ", ".join(f"{n} {outcome}" for outcome, n in counts.items()))
        if not report.ok:
            raise CommandError("Import refusé : rien n'a été écrit.")
        self.stdout.write(self.style.SUCCESS(
            "Import fait." if options["appliquer"] else "Essai seulement : rien n'a été écrit (--appliquer pour écrire)."))
