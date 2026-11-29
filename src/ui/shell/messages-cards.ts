/**
 * Textes des cartes de doute et du dialogue « Modifier cette hypothèse » (FR / DE) : étiquette de chaque valeur
 * (lue, saisie par vous, supposée, à saisir), bornes de saisie, écart du débit de ventilation. Enregistrés dans
 * src/i18n à l'import (comme messages-dossier.ts) ; préfixe « cards. ».
 *
 * Mêmes règles d'écriture que messages.ts : court, concret, vouvoiement ; termes de LuxEeB-Tool en allemand ;
 * aucun mot français dans un texte allemand.
 */
import { registerMessages } from '../../i18n';
import type { Dictionary } from '../../i18n';

export const CARD_MESSAGES: Dictionary = {
  fr: {
    // ── Étiquette d'une valeur de la carte ──
    'cards.trust.read': 'lu',
    'cards.trust.user': 'vous',
    'cards.trust.assumption': 'hypothèse',
    'cards.trust.missing': 'à saisir',
    'cards.trust.read.title': 'Écrit sur la planche',
    'cards.trust.user.title': 'Saisi ou choisi par vous',
    'cards.trust.assumption.title': 'Supposé par l’outil : pas écrit sur la planche',
    'cards.trust.missing.title': 'Vide : à saisir dans LuxEeB-Tool. L’outil ne le remplit pas.',
    // ── Ventilation ──
    'cards.vent.empty': 'Laissé vide : à saisir dans LuxEeB-Tool.',
    'cards.vent.otherEmpty': 'Autre appareil : les valeurs de la gamme ne sont pas les siennes. Saisissez celles de sa fiche, ou laissez vide.',
    'cards.vent.flowFollows': 'Hypothèse : ce débit suit la surface An.',
    'cards.vent.flowGap.below': 'Votre débit : {flow} m³/h, {gap} m³/h sous le débit de dimensionnement ({design} m³/h).',
    'cards.vent.flowGap.above': 'Votre débit : {flow} m³/h, {gap} m³/h au-dessus du débit de dimensionnement ({design} m³/h).',
    'cards.vent.flowReset': 'Reprendre le débit de dimensionnement',
    'cards.vent.unitEmpty': 'Appareil vidé : à saisir dans LuxEeB-Tool.',
    'cards.vent.range.below': '{flow} m³/h, c’est moins que son minimum de {min} m³/h : ses valeurs certifiées ne valent pas ici.',
    'cards.vent.range.above': '{flow} m³/h, c’est plus que son maximum de {max} m³/h : appareil trop petit.',
    'cards.vent.invalid.recovery': 'Rendement en %, de 1 à moins de 100 : par exemple 88.',
    'cards.vent.invalid.n50': 'n50 attendu : plus de 0 et au plus 20 1/h.',
    // ── Menuiseries ──
    'cards.windows.contradicted': 'La planche ne dit pas triple vitrage : rien n’est supposé pour Ug et g. Saisissez les valeurs de la fiche des menuiseries, ou laissez vide.',
    'cards.windows.empty': 'Laissé vide : à saisir dans LuxEeB-Tool. Le Uw n’est pas calculé.',
    'cards.windows.invalid.ug': 'Ug attendu : plus de 0 et au plus 6 W/(m²K).',
    'cards.windows.invalid.uf': 'Uf attendu : plus de 0 et au plus 7 W/(m²K).',
    'cards.windows.invalid.g': 'g attendu : plus de 0 et au plus 1.',
    'cards.windows.invalid.frame': 'Largeur de cadre attendue : plus de 0 et au plus 0,5 m.',
    'cards.windows.invalid.door': 'U de porte attendu : plus de 0 et au plus 6 W/(m²K).',
    'cards.why.windows.contradicted': 'la planche dit autre chose qu’un triple vitrage : je ne propose donc aucune valeur de vitrage. La fiche du fabricant fait foi.',
    // ── Chauffage ──
    'cards.heat.none': 'Rien n’est proposé : choisissez le générateur qui chauffe le logement.',
  },
  de: {
    'cards.trust.read': 'gelesen',
    'cards.trust.user': 'Sie',
    'cards.trust.assumption': 'Annahme',
    'cards.trust.missing': 'einzugeben',
    'cards.trust.read.title': 'Auf dem Planblatt geschrieben',
    'cards.trust.user.title': 'Von Ihnen eingegeben oder gewählt',
    'cards.trust.assumption.title': 'Vom Werkzeug angenommen: nicht auf dem Planblatt',
    'cards.trust.missing.title': 'Leer: in LuxEeB-Tool einzugeben. Das Werkzeug füllt es nicht aus.',
    'cards.vent.empty': 'Leer gelassen: in LuxEeB-Tool einzugeben.',
    'cards.vent.otherEmpty': 'Anderes Gerät: Die Werte der Reihe sind nicht seine. Geben Sie die Werte seines Datenblatts ein oder lassen Sie das Feld leer.',
    'cards.vent.flowFollows': 'Annahme: Dieser Volumenstrom folgt der Fläche An.',
    'cards.vent.flowGap.below': 'Ihr Volumenstrom: {flow} m³/h, {gap} m³/h unter dem Auslegungsvolumenstrom ({design} m³/h).',
    'cards.vent.flowGap.above': 'Ihr Volumenstrom: {flow} m³/h, {gap} m³/h über dem Auslegungsvolumenstrom ({design} m³/h).',
    'cards.vent.flowReset': 'Auslegungsvolumenstrom übernehmen',
    'cards.vent.unitEmpty': 'Gerät geleert: in LuxEeB-Tool einzugeben.',
    'cards.vent.range.below': '{flow} m³/h liegt unter seinem Minimum von {min} m³/h: Seine zertifizierten Werte gelten hier nicht.',
    'cards.vent.range.above': '{flow} m³/h liegt über seinem Maximum von {max} m³/h: Gerät zu klein.',
    'cards.vent.invalid.recovery': 'Wirkungsgrad in %, von 1 bis unter 100: zum Beispiel 88.',
    'cards.vent.invalid.n50': 'Erwarteter n50-Wert: mehr als 0 und höchstens 20 1/h.',
    'cards.windows.contradicted': 'Das Planblatt nennt keine Dreifachverglasung: Für Ug und g wird nichts angenommen. Geben Sie die Werte des Fensterdatenblatts ein oder lassen Sie die Felder leer.',
    'cards.windows.empty': 'Leer gelassen: in LuxEeB-Tool einzugeben. Das Uw wird nicht berechnet.',
    'cards.windows.invalid.ug': 'Erwartetes Ug: mehr als 0 und höchstens 6 W/(m²K).',
    'cards.windows.invalid.uf': 'Erwartetes Uf: mehr als 0 und höchstens 7 W/(m²K).',
    'cards.windows.invalid.g': 'Erwarteter g-Wert: mehr als 0 und höchstens 1.',
    'cards.windows.invalid.frame': 'Erwartete Rahmenbreite: mehr als 0 und höchstens 0,5 m.',
    'cards.windows.invalid.door': 'Erwartetes U der Tür: mehr als 0 und höchstens 6 W/(m²K).',
    'cards.why.windows.contradicted': 'Das Planblatt nennt etwas anderes als eine Dreifachverglasung: Ich schlage deshalb keine Verglasungswerte vor. Das Datenblatt des Herstellers gilt.',
    'cards.heat.none': 'Nichts vorgeschlagen: Wählen Sie den Erzeuger, der die Wohnung heizt.',
  },
};

registerMessages(CARD_MESSAGES);
