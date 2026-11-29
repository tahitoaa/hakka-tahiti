# Échanges avec e-reo : identifiants, doublons et maillage

Spécification de l'onglet **Plateforme** (propriétaire) : « Importer un export
de la plateforme » et « Préparer un zip pour e-reo ».
Tests : `hakkadbapp/test_platform_roundtrip.py` (et `test_platform_package.py`,
`test_platform_upload.py`).

## 1. Définitions

- **Identifiant plateforme (`pid`)** : la clé d'un élément dans
  `wordCorpus.json` / `expressionCorpus.json`. C'est **la seule identité**
  d'un mot ou d'une expression entre e-reo et le site. La clé Django (`id`)
  change à chaque import : elle ne sert jamais d'identité.
- **Instantané** : le dernier `Traces.platform_data` (`words`, `expressions`,
  `themes`), copie exacte de l'export importé.
- **Maillage** : le lien mot ↔ expression. Côté plateforme : `components`
  (`{"<pinyin> <hanzi>": pid du mot}`) sur l'expression et `in_expression`
  (`[pid d'expression]`) sur le mot. Côté site : `ExpressionWord` (ordonné),
  et le maillage édité à la main `ExpressionNote.excel_format`.
- **Ajout** : `LexiconAddition` ; reçoit un `pid` (uuid) dès sa création.
  « En attente d'envoi » = validé et `pid` absent de l'instantané.
- **Clé de contenu** d'un élément : `(nature, safe_stem(hanzi),
  safe_stem(pinyin).lower())` — caractères chinois, lettres et chiffres
  seulement (tons en chiffres, ponctuation et espaces retirés).

## 2. Import d'un export de la plateforme (`run_import`)

Entrée : les trois corpus du zip. Tout se fait dans **une transaction** ;
une erreur n'importe rien.

1. **Garde-fou** : si le nouveau corpus a moins de 80 % des mots ou des
   expressions de l'instantané, refus (409) sauf `force`.
2. **Mémoriser les rattachements** : pour chaque `ReviewComment` et
   `AITarget` sur un mot ou une expression, retenir le `pid` de sa cible.
3. **Reconstruire** `Word` / `Pronunciation` puis `Expression` /
   `ExpressionWord` à partir du corpus : un élément par clé du corpus, son
   `pid` recopié tel quel. Aucun élément n'est créé hors du corpus ; aucune
   clé n'est fusionnée avec une autre.
4. **Maillage** : chaque expression est découpée selon les syllabes de son
   `target` (une syllabe = un caractère ; un jeton sans ton = ponctuation,
   aussi long que son texte) ; chaque segment est relié au mot de même
   caractères **et même lecture** : si ces caractères sont un mot connu sous
   plusieurs lectures (homographes), la lecture du `target` est ajoutée en
   précision (`着:chok⁵`), comparée exactement au pinyin de chaque candidat ;
   une lecture inconnue est forcée (`浪(lang4)`, sans mot relié).
5. **Re-pointer** chaque remarque / réglage IA sur l'élément qui a le même
   `pid`. Sans `pid` correspondant : laissé orphelin (jamais déplacé vers un
   autre élément), compté dans `orphaned`.
6. **Relier les ajouts reçus** (`relink_additions`) : pour chaque ajout
   validé dont le `pid` n'est pas dans le corpus, chercher les éléments du
   corpus de **même nature et même clé de contenu**. Le relier (prendre ce
   `pid`) seulement si **exactement un** élément correspond **et** que ce
   `pid` n'est déjà porté par aucun ajout. Sinon ne rien faire.
7. **Conserver l'instantané** (nouvelle ligne `Traces`).

Hors d'atteinte du reset (ne bougent jamais à l'import) : `ExpressionNote`,
`WordNote`, `LexiconAddition` (sauf l'étape 6), tous indexés par `pid`.

### Invariants (I)

| # | Invariant | Test |
|---|-----------|------|
| I1 | L'ensemble des `pid` du site = l'ensemble des clés du corpus, sans doublon | `test_reimporting_the_same_export_changes_nothing` |
| I2 | Réimporter le même export ne change ni les `pid`, ni le maillage | idem |
| I3 | Une traduction corrigée sur e-reo met l'élément à jour **en place** (même `pid`, rien de créé) | `test_corrected_translations_update_in_place` |
| I4 | Le maillage `ExpressionWord` d'une expression = ses `components`, dans l'ordre du `target` | `test_mesh_follows_the_platform_components` |
| I5 | Deux homographes (mêmes caractères, autre lecture) : le maillage suit la lecture, exactement | `test_homograph_linked_by_its_reading`, `test_homograph_reading_matched_exactly` |
| I6 | Remarques et maillage édité suivent le `pid`, même si l'ordre des clés Django change | `test_remarks_and_edited_mesh_follow_the_platform_id` |
| I7 | Élément retiré de la plateforme : sa remarque reste orpheline, jamais déplacée | `test_remark_on_a_removed_item_is_not_moved_to_another` |
| I8 | Ajout reçu sous son propre `pid` : plus en attente, un seul élément | `test_addition_kept_under_its_own_id_is_no_longer_pending` |
| I9 | Ajout reçu sous un autre `pid` : il le prend, n'est plus proposé, son expression est maillée | `test_addition_received_under_a_new_id_takes_it_and_is_not_resent` |
| I10 | Correspondance ambiguë (≥ 2 éléments) : pas de liaison (aucune fausse fusion) | `test_ambiguous_match_is_not_linked` |
| I11 | Un `pid` déjà porté par un ajout n'est jamais pris par un autre | `test_an_id_already_held_by_another_addition_is_not_taken` |
| I12 | Seuls les ajouts validés, et de même nature, sont reliés | `test_only_validated_additions_and_same_kind` |

## 3. Zip pour e-reo (`platform_package.build`)

Entrée : cases « ajouts », « corrections », noms des `.wav`. Sortie : une
liste d'éléments **indexée par `pid`** — un `pid` n'y figure qu'une fois ;
un même `pid` touché par une correction, un audio et/ou un ajout fusionne
en une seule ligne.

**Corrections** (`ReviewComment` statut « À faire », champ `french` →
`primary` ou `english` → `secondary`, valeur proposée non vide) :

1. retrouver le `pid` de la cible ; absent de l'instantané → avertissement,
   rien dans le zip ;
2. partir d'une **copie profonde** du JSON de l'instantané ;
3. remplacer **uniquement** `translations.<champ>` ; plusieurs corrections du
   même élément s'appliquent sur la même copie, dans l'ordre de création ;
4. ne jamais toucher `target`, `components`, `in_expression`, `audio`,
   `themes`, `level`… : e-reo met à jour l'élément de même `pid` sans rien
   recréer ni casser son maillage. L'instantané lui-même n'est pas modifié.
5. un autre champ (pinyin, caractères…) ne passe pas par le zip :
   avertissement, à faire à la main (changer le `target` pourrait créer un
   doublon si e-reo reconnaissait les éléments à leur texte).

**Ajouts** (validés, `pid` absent de l'instantané) :

1. JSON fabriqué avec le `pid` de l'ajout (jamais un `pid` de la plateforme) ;
2. maillage d'une expression ajoutée : chaque mot de son `hanzi` est
   cherché d'abord parmi les mots de la plateforme, puis parmi les mots
   ajoutés validés ; `components` pointe vers leur `pid` ; un mot introuvable
   → avertissement ;
3. `in_expression` des **mots ajoutés** = toutes les expressions ajoutées qui
   les utilisent (triées, sans doublon).

**Audios** : deux dossiers locaux. Les nouveaux enregistrements sont rattachés
à l'élément dont le pinyin ou les caractères donnent le nom (mot : pinyin
d'abord ; expression : caractères d'abord) ; homophones → avertissement. Les
sous-dossiers sont datés par leur `.wav` le plus récent et parcourus du plus
récent au plus vieux : un nom présent plusieurs fois prend la version la plus
récente (signalé). Les
audios de la plateforme sont nommés d'après le champ `audio` de l'élément
(casse et extension ignorées) : ils partent dans le zip sous leur nom, et le
champ `audio` reste inchangé. Le dossier et ses sous-dossiers ne sont que
listés (les noms) ; seuls les audios des corrections sont ouverts, et un audio
présent dans plusieurs sous-dossiers prend le plus récent
(`showDirectoryPicker` ; repli : sélection de dossier classique).

**Toujours avec son audio** : une correction ou un ajout n'est exportable
(`exportable`) qu'avec un audio, soit un nouvel enregistrement (`file`), soit
son audio actuel trouvé (`platform_file`). Les autres restent listés, non
cochables. Une expression ajoutée dont un mot ajouté manque au zip est
signalée dans `warnings.txt`.

### Invariants (P)

| # | Invariant | Test |
|---|-----------|------|
| P1 | Correction : même `pid`, JSON identique à l'instantané sauf le champ corrigé | `test_correction_changes_only_the_corrected_field` |
| P2 | Plusieurs corrections d'un élément : une ligne, toutes appliquées | `test_several_corrections_of_one_item_make_one_item` |
| P3 | Seules les corrections « À faire » de `primary`/`secondary` passent | `test_only_todo_corrections_and_only_platform_fields` |
| P4 | Correction + audio + ajouts : chaque `pid` une seule fois | `test_correction_audio_and_addition_never_duplicate_an_id` |
| P5 | Un ajout déjà sur la plateforme (même `pid`) n'est plus proposé | `test_addition_already_on_the_platform_is_not_proposed` |
| P6 | Maillage des ajouts : `pid` de la plateforme ou de l'ajout, aucun `pid` réattribué | `test_addition_mesh_uses_platform_ids_and_new_word_ids` |
| P7 | Un ajout de même clé de contenu qu'un élément de la plateforme, ou qu'un autre ajout de l'envoi, est signalé et décoché par défaut | `test_addition_identical_to_a_platform_word_is_flagged`, `test_two_identical_additions_flagged` |
| P8 | Un mot de la plateforme utilisé par une expression ajoutée reçoit l'`in_expression` complété | `test_platform_word_used_by_a_new_expression_gets_its_in_expression` — **défaut connu, à confirmer** |

## 4. Défauts

Corrigés le 28/11/2026 :
1. **I5 — homographes à l'import** : précision de lecture `着:chok⁵` (étape 4).
2. **P7 — faux nouveaux** : avertissement dans le zip, ajout décoché par défaut
   (il reste proposé : un homonyme, même hakka et autre sens, est légitime).

Restant (test `expectedFailure`) :
3. **P8 — maillage à sens unique.** L'expression ajoutée pointe vers `w2`,
   mais `w2` n'est pas dans le zip avec son `in_expression` complété. Dépend
   de ce que fait e-reo à l'import (recalcule-t-il `in_expression` depuis
   `components` ?). Correction possible : ajouter au zip ces mots de la
   plateforme, copie de l'instantané avec seulement `in_expression` complété.

## 5. Limites restantes

- Homonymes vrais (mêmes caractères, **même** lecture, autre sens) : l'import
  ne peut pas les distinguer par le `target` ; le premier par ordre de
  traduction est relié, quel que soit le `components` de la plateforme.

- La liaison des ajouts (étape 6) repose sur la clé de contenu : un ajout dont
  e-reo a corrigé le pinyin ou les caractères à la réception n'est pas relié,
  et reste proposé à l'envoi (doublon possible). Il faut alors le relier à
  la main.
- Une correction de pinyin ou de caractères ne passe pas par le zip (P3) : à
  faire sur e-reo, puis réimporter.

## 6. Mises à jour : comparer deux corpus (`platform_diff`)

Comparaison **par identifiant** (jamais par texte), mots et expressions à part :

- **ajoutés** : identifiant absent de l'ancien corpus ; **retirés** : absent du nouveau ;
- **modifiés** : même identifiant, champs comparés un à un (français, anglais,
  hakka, thèmes, audio, niveau, nature ; `components` et `in_expression`
  en liens ajoutés / retirés) ;
- **recréés** (risque) : un retiré et un ajouté de même clé de contenu —
  l'identifiant a changé, remarques / maillage édité / notes de l'ancien ne
  suivront pas ;
- **doublons** (risque) : plusieurs éléments de même clé de contenu dont au
  moins un nouveau (les homographes, autre lecture, n'en sont pas) ;
- **liens cassés** (risque) : un `components` vers un mot absent du corpus,
  « nouveau » s'il n'était pas déjà cassé avant ;
- **effet sur le site** (aperçu d'import seulement) : remarques / réglages IA
  et maillages / notes qui resteront sans élément, ajouts validés déjà reçus,
  qui seront reliés, ou ambigus (non reliés).

Où : aperçu avant import (zip choisi ↔ dernier instantané, rien n'est
importé), « Reçu au dernier import » (deux derniers instantanés), « À envoyer
au prochain zip » (le contenu du zip : corrections, nouveautés, avertissements).
Tests : `hakkadbapp/test_platform_diff.py`.
