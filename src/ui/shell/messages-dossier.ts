/**
 * Textes du dossier en un seul parcours, de l'accueil (deux exemples) et de l'écran de lecture guidée (FR / DE).
 * Enregistrés dans src/i18n à l'import, comme ceux de messages.ts ; préfixe « ui. » (le dictionnaire « shell. » est
 * vérifié clé par clé contre le code par tests/ui/shell/messages.test.ts, celui-ci par tests/ui/shell/dossier.test.tsx).
 *
 * Mêmes règles d'écriture que messages.ts : court, concret, vouvoiement ; termes de LuxEeB-Tool en allemand ;
 * pas de « (s) » : un texte pour un, un autre pour plusieurs ; aucun mot français dans un texte allemand ;
 * jamais de classe énergétique, jamais de promesse de saisie automatique.
 */
import { registerMessages } from '../../i18n';
import type { Dictionary } from '../../i18n';

export const DOSSIER_MESSAGES: Dictionary = {
  fr: {
    // ── Chiffres clés ──
    'ui.dossier.figures.title': 'Chiffres clés',
    'ui.dossier.figures.windows': 'Fenêtres',
    // ── Confiance d'une ligne ──
    'ui.dossier.trust.partOne': '{trust}\u00a0·\u00a0dont 1 valeur supposée',
    'ui.dossier.trust.partMany': '{trust}\u00a0·\u00a0dont {count} valeurs supposées',
    'ui.dossier.trust.partOne.title': 'Mesuré ou lu sur la planche ; une valeur de la ligne est une valeur d’usage, à confirmer.',
    'ui.dossier.trust.partMany.title': 'Mesuré ou lu sur la planche ; {count} valeurs de la ligne sont des valeurs d’usage, à confirmer.',
    // ── À vérifier ──
    'ui.dossier.check.values': 'Valeurs à confirmer',
    'ui.dossier.check.more': 'et {count} autres valeurs de la même source',
    'ui.dossier.check.moreValues': 'et {count} autres valeurs',
    // ── Feuilles ──
    'ui.dossier.sheet.rowsOne': '1 ligne',
    'ui.dossier.sheet.rowsMany': '{count} lignes',
    'ui.dossier.sheet.nothing': 'rien à saisir',
    'ui.dossier.sheet.tableCount': '{table} : {rows}',
    'ui.dossier.line.trust': 'Confiance',
    'ui.dossier.line.entered': 'Saisie',
    'ui.dossier.line.enteredAria': '« {name} » saisi dans LuxEeB-Tool',
    'ui.dossier.line.rowAria': 'Ligne {n} de « {table} » saisie dans LuxEeB-Tool',
    'ui.dossier.line.empty': 'à saisir',
    'ui.dossier.line.copyAria': 'Copier {name}',
    'ui.dossier.paste.block': 'Bloc à coller dans la feuille',
    'ui.dossier.report.opened': 'Dossier enregistré dans vos téléchargements et ouvert dans un nouvel onglet pour l’impression.',
    // ── Accueil ──
    'ui.home.sample.dxf': 'ou un plan DXF, parcours guidé',
    'ui.home.sample.dxf.aria': 'Essayer avec un plan DXF d’exemple, parcours guidé',
    // ── Lecture guidée ──
    'ui.read.guided.why': 'Pourquoi je vous guide',
    'ui.read.guided.format': 'Ce format ne porte pas les annotations d’une planche : je vous guide sur le plan.',
  },
  de: {
    'ui.dossier.figures.title': 'Kennzahlen',
    'ui.dossier.figures.windows': 'Fenster',
    'ui.dossier.trust.partOne': '{trust}\u00a0·\u00a0davon 1 Wert angenommen',
    'ui.dossier.trust.partMany': '{trust}\u00a0·\u00a0davon {count} Werte angenommen',
    'ui.dossier.trust.partOne.title': 'Auf dem Planblatt gemessen oder gelesen; ein Wert der Zeile ist ein üblicher Wert, zu bestätigen.',
    'ui.dossier.trust.partMany.title': 'Auf dem Planblatt gemessen oder gelesen; {count} Werte der Zeile sind übliche Werte, zu bestätigen.',
    'ui.dossier.check.values': 'Zu bestätigende Werte',
    'ui.dossier.check.more': 'und {count} weitere Werte derselben Quelle',
    'ui.dossier.check.moreValues': 'und {count} weitere Werte',
    'ui.dossier.sheet.rowsOne': '1 Zeile',
    'ui.dossier.sheet.rowsMany': '{count} Zeilen',
    'ui.dossier.sheet.nothing': 'nichts einzugeben',
    'ui.dossier.sheet.tableCount': '{table}: {rows}',
    'ui.dossier.line.trust': 'Sicherheit',
    'ui.dossier.line.entered': 'Eingegeben',
    'ui.dossier.line.enteredAria': '„{name}“ in LuxEeB-Tool eingegeben',
    'ui.dossier.line.rowAria': 'Zeile {n} von „{table}“ in LuxEeB-Tool eingegeben',
    'ui.dossier.line.empty': 'einzugeben',
    'ui.dossier.line.copyAria': '{name} kopieren',
    'ui.dossier.paste.block': 'Block zum Einfügen in das Blatt',
    'ui.dossier.report.opened': 'Dossier in Ihren Downloads gespeichert und zum Drucken in einem neuen Tab geöffnet.',
    'ui.home.sample.dxf': 'oder ein DXF-Plan, geführter Ablauf',
    'ui.home.sample.dxf.aria': 'Mit einem DXF-Beispielplan ausprobieren, geführter Ablauf',
    'ui.read.guided.why': 'Warum ich Sie führe',
    'ui.read.guided.format': 'Dieses Format trägt nicht die Angaben eines Planblatts: Ich führe Sie durch den Plan.',
  },
};

registerMessages(DOSSIER_MESSAGES);
