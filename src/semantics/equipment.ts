/**
 * Équipements ÉCRITS sur une planche (« PAC », « Boiler », « VMC », « Wärmepumpe », « Lüftungsgerät KWL »…) et
 * installations PROPOSÉES d'après eux. Une planche d'autorisation n'écrit presque rien des installations : tout ce
 * qui est proposé ici reste à confirmer (confiance < 0,85), et l'absence de mention n'est jamais une réponse.
 *
 * Signaux : le mot (FR / DE, mots entiers, sur une ligne courte), la vue (plan, façade) et la position par rapport
 * au bâtiment (une pompe à chaleur dessinée DEHORS est une unité extérieure, donc air/eau).
 *
 * Ce qui N'EST PAS un générateur : un compteur, un raccordement, une arrivée ou une conduite (« Compteur gaz »,
 * « Hausanschluss Gas », « Gasleitung ») ; un local nommé d'après lui (« Chaufferie », « Heizraum ») ; un poêle à
 * granulés, sauf s'il est dit chauffage principal. Ce qui n'est pas un appareil de ventilation : une pompe à chaleur
 * nommée (« Stiebel Eltron WPL 25 A », « Daikin Altherma »). Ce qui n'est pas un Ug : « UG 2,45 » (Untergeschoss).
 */
import type { EquipmentKind, Read, ReadEquipment, ReadSystemMention, ReadSystems, ReadView } from '../core/reading';
import type { HeatGenerator, HotWater, Lang, Ventilation } from '../core/types';
import { registerMessages, t, type Dictionary } from '../i18n';
import { isCompositionHeader, parseLayer } from './compositions';
import { fold as foldText, inBox, lineCenter, NOT_FLOW_AFTER, viewAt, type SheetLine, looksLikeRoomName } from './labels';

/**
 * Umlaut écrit en deux lettres (« Waermepumpe », « Heizkoerper », « Lueftungsgeraet », « Oelkessel ») : ramené à la
 * forme repliée, celle du vocabulaire. Seulement sur des radicaux allemands connus : « aération », « aérothermie »
 * gardent leur « ae ».
 */
const SPELLED_UMLAUT: readonly (readonly [RegExp, string])[] = [
  [/waerme/g, 'warme'],
  [/koerper/g, 'korper'],
  [/lueft/g, 'luft'],
  [/rueck/g, 'ruck'],
  [/geraet/g, 'gerat'],
  [/flaeche/g, 'flache'],
  [/heizoel/g, 'heizol'],
  [/\boel(?=[a-z-])/g, 'ol'],
  [/zaehler/g, 'zahler'],
  [/roehren/g, 'rohren'],
];
function fold(text: string): string {
  let f = foldText(text);
  if (/[aou]e/.test(f)) for (const [re, to] of SPELLED_UMLAUT) f = f.replace(re, to);
  return f;
}

const MESSAGES: Dictionary = {
  fr: {
    'read.equip.hpAir': 'Pompe à chaleur air/eau (unité extérieure dessinée) : à confirmer, avec le régime (35/28 pour un plancher chauffant ?).',
    'read.equip.hpType': 'Pompe à chaleur écrite sur le plan : air/eau ou sol/eau ?',
    'read.equip.gas': 'Mention « gaz » : chaudière gaz à condensation ?',
    'read.equip.oil': 'Mention « mazout » : chaudière fioul à condensation ?',
    'read.equip.pellets': 'Mention « pellets » : chaudière à pellets ?',
    'read.equip.wood': 'Chaudière au bois écrite : à confirmer.',
    'read.equip.district': 'Raccordement à un réseau de chaleur : à confirmer.',
    'read.equip.electric': 'Chauffage électrique direct écrit sur le plan : à confirmer.',
    'read.equip.two': 'Deux générateurs écrits sur le plan (« {a} », « {b} ») : lequel chauffe le logement ?',
    'read.equip.dhw': 'Eau chaude : ballon chauffé par le générateur de chauffage, sans appoint électrique ?',
    'read.equip.dhwAlone': 'Ballon d’eau chaude écrit, sans générateur : comment est-il chauffé ?',
    'read.equip.dhwElectric': 'Chauffe-eau électrique écrit sur le plan : à confirmer.',
    'read.equip.ventBalanced': 'Ventilation mécanique écrite : double flux avec récupération de chaleur ? Modèle, débit, rendement ?',
    'read.equip.ventExhaust': 'Ventilation mécanique simple flux (extraction) : à confirmer.',
    'read.equip.pv': 'Panneaux photovoltaïques écrits : puissance crête ?',
    'read.equip.noPv': 'Aucun panneau photovoltaïque écrit sur le plan : confirmer qu’il n’y en a pas.',
    'read.equip.solar': 'Capteurs solaires thermiques écrits : surface et usage (eau chaude, chauffage) ?',
    'read.equip.noSolar': 'Aucun capteur solaire thermique écrit sur le plan : confirmer qu’il n’y en a pas.',
  },
  de: {
    'read.equip.hpAir': 'Luft/Wasser-Wärmepumpe (Außengerät gezeichnet): bitte bestätigen, mit Temperaturen (35/28 bei Fußbodenheizung?).',
    'read.equip.hpType': 'Wärmepumpe im Plan: Luft/Wasser oder Sole/Wasser?',
    'read.equip.gas': 'Erwähnung „Gas“: Gas-Brennwertkessel?',
    'read.equip.oil': 'Erwähnung „Heizöl“: Öl-Brennwertkessel?',
    'read.equip.pellets': 'Erwähnung „Pellets“: Pelletkessel?',
    'read.equip.wood': 'Holzkessel im Plan: bitte bestätigen.',
    'read.equip.district': 'Anschluss an ein Wärmenetz: bitte bestätigen.',
    'read.equip.electric': 'Elektro-Direktheizung im Plan: bitte bestätigen.',
    'read.equip.two': 'Zwei Wärmeerzeuger im Plan („{a}“, „{b}“): Welcher beheizt die Wohnung?',
    'read.equip.dhw': 'Warmwasser: Speicher vom Heizungserzeuger beheizt, ohne Elektro-Zusatzheizung?',
    'read.equip.dhwAlone': 'Warmwasserspeicher im Plan, ohne Erzeuger: wie wird er beheizt?',
    'read.equip.dhwElectric': 'Elektro-Warmwasserbereiter im Plan: bitte bestätigen.',
    'read.equip.ventBalanced': 'Lüftungsanlage im Plan: mit Wärmerückgewinnung? Modell, Luftmenge, Wirkungsgrad?',
    'read.equip.ventExhaust': 'Abluftanlage (ohne Zuluft): bitte bestätigen.',
    'read.equip.pv': 'Photovoltaik im Plan: Spitzenleistung?',
    'read.equip.noPv': 'Keine Photovoltaik im Plan: bitte bestätigen, dass keine vorgesehen ist.',
    'read.equip.solar': 'Solarthermie im Plan: Fläche und Nutzung (Warmwasser, Heizung)?',
    'read.equip.noSolar': 'Keine Solarthermie im Plan: bitte bestätigen, dass keine vorgesehen ist.',
  },
};
registerMessages(MESSAGES);

// ───────────────────────────── Vocabulaire des générateurs ─────────────────────────────
//
// Un GÉNÉRATEUR demande un mot de générateur (« chaudière », « chauffage », « Heizung », « Kessel », « Therme »,
// « Brennwert »…) ou un mot composé qui en est un (« Gasheizung », « Pelletkessel »). Le fioul, les granulés et le
// réseau de chaleur ne servent qu'au chauffage : leur nom suffit (« Mazout », « Pellets », « Fernwärme »).
// Tout est testé sur le texte REPLIÉ (minuscules, sans accents : « Ölheizung » → « olheizung »).

/** Pompe à chaleur, quel qu'en soit le type (le chauffe-eau thermodynamique est écarté plus loin). */
const HEAT_PUMP = /\bpac\b|pompe a chaleur|warmepumpe|\bwp\b|\blwwp\b|\bswwp\b|\bwwwp\b|aerotherm|luft[/ -]?wasser|\bair[/ -]eau\b|\bsol[/ -]eau\b|geotherm/;
/** Source enterrée ou nappe, écrite explicitement (sondes, capteurs enterrés, eau/eau). */
const GROUND_SOURCE = /\bsol[/ -]eau\b|\beau[/ -]eau\b|wasser[/ -]wasser|grundwasser|geotherm|erdwarme(?!-?tauscher|-?ubertrager)|erdreich-?(?:warmepumpe|wp\b)|erdsonde|erdkollektor|tiefenbohrung|\bswwp\b|\bwwwp\b/;
/**
 * Fluide d'un captage (« eau glycolée », « Sole ») : il ne dit une pompe à chaleur sol/eau QUE si la ligne parle d'une
 * pompe à chaleur ou d'un captage (règle de prudence P7) ; un puits canadien hydraulique, un circuit solaire, un
 * échangeur de ventilation ne sont pas un générateur. Mot composé allemand : c'est le DERNIER élément qui dit la chose
 * (« Solewasserwärmepumpe » est une pompe à chaleur, règle P1 bis).
 */
const BRINE = /glycol|\bsole(?:\b|wasser|warme)/;
/** Une « sonde de température », une « sonde extérieure » mesurent ; elles ne captent rien (règle P7 bis). */
const GROUND_CONTEXT =
  /\bpac\b|pompe a chaleur|warmepumpe|\bwp\b|\bsondes?\b(?!\s*(?:de temperature|d'ambiance|d'humidite|exterieure?s?|ext\b|interieure?s?|co2))|erdsonde|captage|forage|geotherm|tiefenbohrung|erdkollektor/;
/** Circuit ou capteurs solaires sur la ligne : le fluide (« glycol », « Sole ») est celui du solaire (règle P7 bis). */
const SOLAR_CIRCUIT = /solaire|\bsolar|sonnenkollektor/;
/**
 * Pompe à chaleur sol/eau ou eau/eau, écrite explicitement. Le fluide compte dans un morceau de la ligne qui ne parle
 * pas de solaire (« Sonde extérieure PAC, glycol circuit solaire » : le glycol est celui du solaire ; « Sole/Wasser-
 * Wärmepumpe + Solarthermie » : la Sole est celle de la pompe à chaleur).
 */
function isGround(f: string): boolean {
  if (GROUND_SOURCE.test(f)) return true;
  // Le type ÉCRIT l'emporte sur le fluide : « PAC air/eau, eau glycolée » (antigel d'un monobloc) reste air/eau.
  if (AIR.test(f)) return false;
  if (!GROUND_CONTEXT.test(f)) return false;
  return f.split(CLAUSE_SPLIT).some((c) => c !== undefined && BRINE.test(c) && !SOLAR_CIRCUIT.test(c));
}
/** Pompe à chaleur air/eau écrite explicitement. */
const AIR = /\bair[/ -]eau\b|aerotherm|luft[/ -]?wasser|\blwwp\b|luft-?wp\b|\bwp[- ]luft\b|luftwarmepumpe/;
/** Chauffe-eau thermodynamique : un ballon, pas un générateur de chauffage. */
const HPWH = /chauffe[- ]eau thermodynamique|ballon thermodynamique|warmwasser-?warmepumpe|brauchwasser-?warmepumpe/;
/** Mots de générateur. */
const GENERATOR_WORD = /chaudiere|chauffage|heizung|kessel|therme\b|brennwert|condensation|bruleur|brenner|generateur|heizgerat/;
/** Locaux nommés d'après le générateur, ou réserve de combustible : pas un générateur. */
const GENERATOR_ROOM = /chaufferie|local (?:de la |du |de )?(?:chaudiere|chauffage)|heizraum|heizungsraum|kesselraum/;
/** Compteur, raccordement, arrivée, conduite : une alimentation, pas un générateur. */
const SUPPLY_WORD = /compteur|raccordement|branchement|arrivee|conduite|coffret|vanne|zahler|anschluss|leitung|absperr/;
const GAS_COMPOUND = /\bgas-?(?:heizung|heizkessel|kessel|therme|wandtherme|brennwert\w*|brenner|zentralheizung)|\berdgas-?heizung/;
const GAS_WORD = /\bgaz\b|\bgas\b|\berdgas\b/;
const OIL = /mazout|fioul|chaudiere (?:au )?fuel|heizol|heizoel|\boe?l[- ]?(?:heizung|kessel|heizkessel|brennwert\w*|feuerung)/;
const PELLET_STOVE = /poele a (?:granules|pellets)|pellet-?ofen|pelletkaminofen/;
const MAIN_HEATING = /chauffage principal|generateur principal|hauptheizung|haupterzeuger/;
const PELLETS = /pellet|granules|plaquettes (?:forestieres|de bois)|hackschnitzel/;
const WOOD = /chaudiere (?:a |au )?(?:bois|buches)|chauffage (?:au )?bois|holz-?(?:heizung|kessel|vergaser)|stuckholz|scheitholz/;
const DISTRICT = /reseau de chaleur|chauffage urbain|fernwarme|nahwarme|warmenetz/;
/**
 * Chauffage électrique direct (« Chauffage électrique », « Radiateurs électriques », « Convecteurs électriques »,
 * « Elektroheizung », « Infrarotheizung », « Nachtspeicherheizung ») ; jamais un sèche-serviettes de salle de bains ni
 * un chauffe-eau.
 */
const ELECTRIC_HEATING =
  /chauffage\s*:?\s*(?:direct |au sol )?electrique|(?:plancher (?:chauffant|rayonnant)|chauffage au sol|fussbodenheizung|flachenheizung)[\s(,:-]*(?:electrique|elektrisch\w*)|elektro-?fussbodenheizung|elektro-?heizk(?:o|oe)rpern?\b|elektrische[rnsm]? heizk(?:o|oe)rpern?\b|\be-heizk(?:o|oe)rpern?\b|elektrische fussbodenheizung|(?:radiateurs?|convecteurs?|panneaux? rayonnants?) (?:electriques?|elec\b)|chauffage par (?:convecteurs|panneaux rayonnants)|elektro-?(?:direkt)?heizung|elektrische (?:direkt)?heizung|infrarot-?heiz\w*|nachtspeicher\w*|direktheizung|stromdirektheizung/;
const BOILER = /chaudiere|heizkessel|kessel\b|brennwert|\btherme\b|kombitherme|wandtherme/;
/**
 * Équipement qui part (« Chaudière existante à démonter », « Dépose chaudière », « Kessel Abbruch », « Kessel
 * rückbauen ») : pas celui du projet, quel que soit le bâtiment.
 */
const REMOVED =
  /a (?:demonter|deposer|demolir|supprimer|enlever|retirer|remplacer|neutraliser)|\bneutralisee?s?\b|demontee?s?\b|deposee?s?\b|\bdepose\b|\bdemontage\b|\bdemolition\b|\bdemolie?s?\b|\bsupprimee?s?\b|\babbruch|abzubrechen|\babbau(?:en)?\b|ruckbau|ruckzubauen|zuruckgebaut|entfernen|(?:wird|werden|wurde|wurden) (?:entfernt|ersetzt|abgebaut|abgebrochen|entsorgt)|entfallt|demontier(?:t|en)\b|\babgebaut\b|zu ersetzen|\bersetzen\b|\bentsorg(?:en|t)\b|zu entsorgen|ausser betrieb|\bhors service\b|\benlevee?s?\b|\bretiree?s?\b|stillgelegt|stillzulegen|stilllegen|stilllegung|\bausbau\s+(?:(?:de[sr]|vo[nm]|alte[nrsm]?|bestehende[nrsm]?|vorhandene[nrsm]?)\s+)*(?=[a-z-]*(?:kessel|heizung|therme|heizk|brenner|speicher|boiler|oltank|pumpe|gerat|anlage|ofen)[a-z]*\b)|(?:kessel|heizung|therme|heizkorpern?|brenner|speicher|boiler|oltank|pumpe|gerat|anlage|ofen)s?[- ]ausbau(?:en)?\b|ausgebaut|auszubauen|^ausbau$|(?<=:\s?)ausbau$|\bersetzt\s*:|\bremplacee?s?\s*:|\bersetzt\s*$|\bremplacee?s?\s*$/;
/**
 * Équipement EXISTANT (« Chaudière existante », « Kessel Bestand », « bestehende Gasheizung ») : celui du bâtiment
 * existant. Il compte pour un bâtiment existant ; pour un projet NEUF, ce n'est pas son générateur (engine/newbuild).
 */
/**
 * Ce qui n'est PAS dans le projet sans en partir (règle P8) : nié après le nom (« non prévu », « nicht vorgesehen ») ou
 * seulement en option (« en option », « optional », « evtl. »). Rien n'est lu d'un tel équipement ; l'hypothèse reste.
 */
/** Nié après le nom (« non prévu », « nicht vorgesehen ») : la planche dit que la chose n'est PAS dans le projet. */
const NOT_PLANNED = /\bnon prevue?s?\b|\bpas prevue?s?\b|\bnon retenue?s?\b|\bpas retenue?s?\b|\bnicht (?:vorgesehen|geplant|vorhanden|gewahlt|ausgefuhrt)\b/;
/**
 * En option, en variante ou en plus-value (« en option », « Options : », « optional », « evtl. », « Variante 2: »,
 * « Alternative: », « Mehrpreis: », « Plus-value : », « Sonderwunsch ») : ni lu, ni nié.
 */
const OPTIONAL = new RegExp(
  // L'option RETENUE est le projet (« Option retenue : chaudière gaz », « Gewählte Variante ») ; « Alternative Energien »
  // sont les énergies renouvelables, pas une variante.
  String.raw`(?<!\b(?:gewahlte[nrsm]?|ausgefuhrte[nrsm]?) )(?:\ben options?\b|\boption(?:s|en|nel(?:le)?s?)?\b|\bvarianten?\b(?! (?!(?:chauffage|heizung|vitrages?|verglasung|fenster|fenetres?|ventilation|luftung|warmwasser|ecs)\b)[a-z]{3,})|\balternativ(?:e|en)?\b(?! energie))(?!(?: [a-z0-9]{1,2})? (?:retenue?s?|choisie?s?|gewahlt|ausgefuhrt)\b)` +
    String.raw`|\boptional(?:e[nrsm]?)?\b|\bevtl\b|\beventuell\b|\beventuel(?:le)?s?\b|\bggf\b|\bmehrpreis\b|\baufpreis\b|\bplus[- ]value\b|\bsonderwunsch\b`,
);
/** Adverbe d'option allemand, qui se dit AVANT ce qu'il qualifie (« optional mit Solar », « ggf. mit PV »). */
const OPTION_BEFORE = /\b(?:optional|ggf|evtl|eventuell)\b/;
const ABSENT = new RegExp(`${NOT_PLANNED.source}|${OPTIONAL.source}`);
/** Titre d'option en tête de ligne (« Option WP: … », « Variante Heizung: … », « Optional Lüftung: … »). */
const OPTIONAL_START = /^(?:en )?(?:option(?:s|en)?|optional\w*|evtl|eventuell\w*|ggf|varianten?|alternativ\w*|mehrpreis|aufpreis|plus[- ]value|sonderwunsch)\b/;
/** Rubrique (« Chauffage », « Heizung », « Fenster », « Vitrage », « Lüftung ») : un titre, pas un équipement. */
const CATEGORY = /\b(?:chauffage|heizung|vitrages?|verglasung|fenster|fenetres?|menuiseries?|ventilation|luftung|eau chaude(?: sanitaire)?|ecs|warmwasser|generateur|warmeerzeuger|emission|warmeabgabe)\b/g;
/** Réponse négative d'une liste (« Triple vitrage : non », « Wärmepumpe: nein », « VMC double flux : sans objet »). */
const ANSWER_NO = /^(?:non|nein|neant|sans objet|aucune?|keine?[nrs]?|entfallt|nicht vorhanden|nicht vorgesehen|non prevue?s?|non retenue?s?|pas retenue?s?)$/;
/**
 * Autre équipement qu'une option peut viser après « avec » / « mit » (« Gasbrennwertkessel optional mit Solar »,
 * « PAC air/eau en option avec géocooling »). Un accessoire de la chose elle-même (« … optional mit
 * Einzelraumregelung », « … en option avec by-pass ») n'en est pas un : l'option reste alors sur le nom qui précède.
 */
const OTHER_THING = /\bsolar\w*|\bsolaires?\b|\bpv\b|photovolta|kuhl\w*|rafraichissement|geocooling|klima\w*|climatisation|batterie\w*|wallbox|heizstab|heizpatrone|\bappoint\b|zusatz\w*|speicher|\bpuffer\b|\bballon\b|\bboiler\b|\bpoele\b|kamin\w*|\bofen\b/;
/** Négation qui précède le nom (« Pas de radiateurs », « Keine Fußbodenheizung », « Sans VMC », « Ohne WRG »). */
const NEGATED_START = /^(?:pas (?:de |d')|sans |ohne |kein(?:e[nrsm]?)? |aucune?s? |ni )/;
/** « sans », « ohne » : ce qui suit n'est pas dans le projet (« KWL ohne WRG », « PAC sans appoint »). */
const NEGATION_LINK = /^(?:sans|ohne)$/;
/** Remplacement dit en tête (« Statt Gaskessel: … », « Au lieu de la chaudière gaz : … ») : ce qui est nommé part. */
const REPLACE_START = /^(?:statt|anstelle|anstatt|au lieu|a la place|en remplacement|remplace|ersetzt)\b/;
const EXISTING = /\bexistante?s?\b|\bbestand\b|\bbestands(?:gebaude|bau|haus)\w*|\baltbau\w*|\bbestehende?[nrsm]?\b|\bvorhandene?[nrsm]?\b/;
/** Équipement existant qu'on GARDE (« Chaudière existante conservée », « Kessel bleibt ») : il fait partie du projet. */
const KEPT = /\bconservee?s?\b|\bmaintenue?s?\b|\bgardee?s?\b|\bbleibt\b|\bbleiben\b|\bbeibehalten\b|\bweiter genutzt\b/;
/**
 * Remplacement : « Menuiseries à remplacer par double vitrage », « Kessel ersetzen durch Wärmepumpe », « Remplacement
 * chaudière fioul par PAC sol/eau », « Ersatz Ölkessel durch Wärmepumpe » : ce qui suit « par » / « durch » est le
 * NOUVEL élément, celui du projet.
 */
const REPLACED_BY = /(?:a remplacer|remplacee?s?|a changer|zu ersetzen|ersetzen|ersetzt|\b(?:remplacement|ersatz|austausch)\b.*?)\s+(?:par|durch|gegen)\s+/;
/** « Kessel durch Wärmepumpe ersetzen » : le nouvel élément est entre « durch » et « ersetzen ». */
const REPLACED_BY_DE = /\bdurch\s+(.+?)\s+(?:zu\s+)?ersetz\w*/;
/**
 * Forme ACTIVE (règle P2 bis) : « Neuer Gaskessel ersetzt alten Ölkessel », « PAC air/eau remplace la chaudière
 * fioul », « Chaudière gaz neuve remplaçant chaudière fioul » : le SUJET est le nouvel élément ; le complément part.
 * Jamais au passif (« wird ersetzt », « remplacée par ») : c'est alors le nom qui précède qui part.
 */
const REPLACES = /(?<!\b(?:wird|werden|ist|sind|zu)\s)\b(?:ersetzt|remplace|remplacent|remplacant|en remplacement|au lieu|a la place|anstelle|anstatt|statt)\b(?!\s+(?:par|durch)\b)(?=\s+\S)/;
/** Mots outils (articles, prépositions, auxiliaires, « ancien ») : ni un nom d'équipement ni un autre nom. */
const FUNCTION_WORD =
  /^(?:a|au|aux|de|du|des|d|la|le|les|l|un|une|en|sur|dans|contre|sous|vers|pres|par|pour|zu|der|die|das|den|dem|des|ein|eine|einen|einem|einer|an|am|ans|auf|zum|zur|im|in|vom|von|uber|unter|bei|beim|fur|als|wird|werden|ist|sind|alte?[nrsm]?|ancien(?:ne)?s?|actuel(?:le)?s?|nouvea(?:u|ux)|nouvelle?s?|neue?[nrsm]?)$/;
/** Mots qui lient deux équipements dans un même morceau (« PAC air/eau avec chaudière à démonter ») : chacun garde ses qualificatifs. */
const LINK_WORD = /^(?:avec|plus|mit|nebst|ou|oder)$/;
/** Ce qui précise un équipement sans le nommer (combustible, type) : fait partie de son nom. */
const EQUIP_ATTRIBUTE = /^(?:chauffante?s?|rayonnante?s?|gaz|gas|erdgas|fioul|mazout|fuel|granules|pellets?|bois|holz|buches|condensation|basse|temperature|murale?|sol|air|eau|luft|wasser|sole|air\/eau|sol\/eau|luft\/wasser|sole\/wasser|electriques?|elektro|elektrische?[nrsm]?|thermodynamique|ecs|sanitaire|double|triple|simple|flux|[a-z0-9-]*vitrages?|[a-z0-9-]*verglasung(?:en)?|fenster|fenetres?|menuiseries?|chassis)$/;

type Found = { kind: EquipmentKind; generator?: HeatGenerator };

/** Générateur autre qu'une pompe à chaleur que nomme une ligne repliée ; null : aucun. */
function otherGenerator(f: string): Found | null {
  // « Chaufferie : chaudière à granulés », « Heizraum – Pelletkessel » : le local en titre, l'équipement après.
  const title = /:| [–-] /.exec(f);
  if (title && title.index > 0 && GENERATOR_ROOM.test(f.slice(0, title.index)) && !GENERATOR_ROOM.test(f.slice(title.index + title[0].length))) return otherGenerator(f.slice(title.index + title[0].length));
  if (GENERATOR_ROOM.test(f)) return null;
  if (PELLET_STOVE.test(f) && !MAIN_HEATING.test(f)) return null;
  if (DISTRICT.test(f)) return { kind: 'district-heating', generator: 'district-heating' };
  // Un chauffage électrique de salle de bains (« Elektroheizkörper Bad », sèche-serviettes) est un appoint, pas le générateur.
  if (ELECTRIC_HEATING.test(withoutBath(f))) return { kind: 'electric-heating', generator: 'electric-direct' };
  if (WOOD.test(f)) return { kind: 'boiler', generator: 'wood-logs' };
  if (PELLETS.test(f)) return { kind: 'pellets', generator: 'pellets' };
  // Une cuve, une citerne, un réservoir de fioul : la réserve de combustible, pas la chaudière.
  if (OIL.test(f) && !/\b(?:cuve|citerne|reservoir)s?\b|heizoltank|\boe?l-?tank/.test(f)) return { kind: 'oil', generator: 'oil-condensing' };
  if (/\b(?:cuve|citerne|reservoir)s? (?:a |au |de |d')?(?:fioul|mazout|fuel)/.test(f)) return null;
  if (GAS_COMPOUND.test(f) || (GAS_WORD.test(f) && GENERATOR_WORD.test(f) && !SUPPLY_WORD.test(f))) return { kind: 'gas', generator: 'gas-condensing' };
  if (SUPPLY_WORD.test(f) || /chauffe[- ]eau|chauffage (?:au|par le) sol|durchlauf/.test(f)) return null;
  return BOILER.test(f) ? { kind: 'boiler' } : null;
}

/** Pompe à chaleur nommée par une ligne repliée, avec son type quand il est écrit. */
function heatPumpOf(f: string): Found | null {
  if (!HEAT_PUMP.test(f)) return null;
  if (isGround(f)) return { kind: 'heat-pump', generator: 'heat-pump-ground' };
  if (AIR.test(f)) return { kind: 'heat-pump', generator: 'heat-pump-air' };
  return { kind: 'heat-pump' };
}

/**
 * Type de pompe à chaleur ÉCRIT sur une ligne (texte brut) : sol/eau (« PAC sol/eau », « Sole/Wasser », « sonde
 * géothermique »), air/eau (« PAC air/eau », « LWWP ») ; null quand le type n'est pas écrit (« PAC », « PAC sur
 * console », « sonde extérieure » : une sonde de température, pas une sonde géothermique).
 */
export function writtenHeatPumpType(text: string): HeatGenerator | null {
  const f = fold(text);
  if (isGround(f)) return 'heat-pump-ground';
  if (AIR.test(f)) return 'heat-pump-air';
  return null;
}

/** Installation solaire thermique écrite. */
const SOLAR_THERMAL = /solaire thermique|capteurs? solaires?|circuits? solaires?|panneaux? solaires? thermiques?|chauffe[- ]eau solaire|solarthermie|sonnenkollektor|solarkollektor|\b(?:flach|rohren|vakuum\w*)-?kollektor|\bkollektor(?:en|feld|flache)?\b(?![ -]?(?:fbh|fussboden|heizkreis|verteiler))/;

/** Autres équipements, vocabulaire replié, mots entiers ; le premier reconnu l'emporte. */
const EQUIP: { kind: EquipmentKind; re: RegExp }[] = [
  { kind: 'ventilation-unit', re: /\bvmc\b|double[- ]flux|simple[- ]flux|(?<!hinter)luftungsgerat|\bkwl\b|wohnraumluftung|komfortluftung|(?<!hinter)luftungsanlage|groupe de ventilation|centrale de ventilation|recuperateur de chaleur/ },
  // Avant le ballon : un chauffe-eau solaire est d'abord une installation solaire thermique.
  { kind: 'solar-thermal', re: SOLAR_THERMAL },
  { kind: 'hot-water-tank', re: /\bboiler\b|ballon|\becs\b|chauffe[- ]eau|warmwasserspeicher|\bww-?speicher|trinkwasserspeicher|pufferspeicher|\bpuffer\b/ },
  { kind: 'photovoltaic', re: /photovolta|\bpv\b|panneaux? pv|solarmodul|pv-anlage|solaranlage/ },
  { kind: 'stove', re: /\bpoele\b|cheminee|(?:kamin|holz|schweden|kachel|speicher|grund)ofen|\bofen\b|pellet-?ofen|insert/ },
  { kind: 'cistern', re: /citerne|cuve|\btank\b|regenwasser|zisterne|eau de pluie/ },
];

/**
 * Équipements d'une ligne repliée : une pompe à chaleur (et un autre générateur écrit sur la même ligne,
 * « PAC + chaudière gaz »), sinon un générateur, sinon le premier autre équipement reconnu.
 */
function equipmentOf(f: string): Found[] {
  // Ce qui part (« Ballon à déposer », « PAC existante à démonter ») est écarté avant (projectPart), équipement par
  // équipement : un qualificatif qui vise un autre nom (« conduit à démonter ») ne l'écarte pas.
  if (HPWH.test(f)) return [{ kind: 'hot-water-tank' }];
  const hp = heatPumpOf(f);
  const other = otherGenerator(f);
  // Des capteurs solaires écrits sur la ligne d'un générateur (« PAC, circuit solaire ») comptent aussi.
  const solar: Found[] = (hp || other) && SOLAR_THERMAL.test(f) ? [{ kind: 'solar-thermal' }] : [];
  if (hp) return other ? [hp, other, ...solar] : [hp, ...solar];
  if (other) return [other, ...solar];
  const rule = EQUIP.find((e) => e.re.test(e.kind === 'ventilation-unit' ? withoutWaterRecovery(f) : f));
  return rule ? [{ kind: rule.kind }] : [];
}

/**
 * Émission écrite : des radiateurs à eau (règle de prudence P1, P1 bis). En allemand, c'est le DERNIER élément du mot
 * composé qui dit la chose : « Plattenheizkörper », « Flach-, Kompakt-, Glieder-, Stahl-, Röhren-,
 * Konvektorheizkörper » sont des radiateurs ; « Heizkörpernische » (une niche), « Heizkörperventil » (une vanne),
 * « Heizkörperthermostat », « Heizkörper-Anschluss » n'en sont pas. « Heizkoerper » : l'umlaut écrit « oe ».
 */
const RADIATOR = /\bradiateurs?\b|heizk(?:o|oe)rpern?\b(?!-[a-z])|heizk(?:o|oe)rperheizung\b|[a-z]*radiator(?:en)?(?:heizung)?\b/;
/**
 * Ce qui accompagne un radiateur sans en être un (« Niche radiateur », « Cache-radiateur », « Robinet thermostatique
 * radiateur », « Tête thermostatique de radiateur »).
 */
const RADIATOR_PART =
  /\b(?:niches?|caches?|robinets?|vannes?|tetes?|supports?|consoles?|thermostats?)[- ](?:thermostatiques? )?(?:(?:de|du|des|pour) )?radiateurs?\b/;
/**
 * Radiateur de salle de bains : un accessoire, pas l'émission du logement (P1 bis), avec ou sans trait d'union
 * (« Badheizkörper », « Bad-Heizkörper », « Handtuchheizkörper », « Radiateur sèche serviette », « Radiateur de salle
 * de bains », « Designheizkörper Bad »).
 */
const WET_ROOM = String.raw`(?:bad|badezimmer|bader|gastebad|dusche|duschbad|gaste-?wc|wc|toilettes?|salles? de bains?|salles? d'eau|sdb|sde)`;
const IN_ROOM = String.raw`(?:(?:nur|uniquement|seulement)\s+)?(?:(?:im|in|furs?|de la|de|du|des|dans la|dans les|dans le|pour la|pour|en|aux?)\s+)?`;
/** Émetteur électrique d'appoint (« E-Heizkörper », « radiateur électrique », « sèche-serviettes ») écrit APRÈS la pièce. */
const BATH_EXTRA = String.raw`(?:infrarot-?[a-z]*heiz[a-z]*|infrarot-?[a-z]*paneele?n?|panneaux? rayonnants?(?: electriques?)?|elektrische[rnsm]? fussbodenheizung|elektro-?fussbodenheizung|plancher (?:chauffant|rayonnant) electrique|e-heizk(?:o|oe)rpern?|elektro-?heizk(?:o|oe)rpern?|elektrische[rnsm]? heizk(?:o|oe)rpern?|elektro-?heizung|(?:radiateurs?|convecteurs?) (?:electriques?|elec\b)|(?:radiateurs?\s+(?:electriques?\s+)?)?seche[- ]?serviettes?(?:\s+electriques?)?|(?:elektro-?|elektrische[rnsm]?\s+)?handtuch-?[a-z]*)`;
/**
 * L'accessoire de salle de bains, et lui SEUL (règle P1 bis) : un radiateur nommé d'après elle (« Badheizkörper »,
 * « Handtuchheizkörper », « sèche-serviettes »), ou un émetteur suivi de la pièce où il est (« Heizkörper im Bad »,
 * « Radiateur de salle de bains », « Plancher chauffant électrique SdB », « Elektroheizkörper Bad »). Le reste de la
 * ligne garde son sens : « Heizkörper (außer Bad) », « Radiateurs dans toutes les pièces sauf SdB », « Plancher
 * chauffant dans la salle de bains et radiateurs », « Elektro-Direktheizung (Bad + Wohnräume) » nomment l'équipement
 * du logement.
 */
const BATH_ACCESSORY = new RegExp(
  String.raw`\(\s*(?:electriques?|elektrisch\w*)\s+${IN_ROOM}${WET_ROOM}\s*\)|\(\s*${IN_ROOM}${WET_ROOM}\s+(?:electriques?|elektrisch\w*)\s*\)|` +
  // « FBH, im Bad zusätzlich E-Heizkörper », « Plancher chauffant ; SdB : radiateur électrique » : la pièce d'abord.
  String.raw`\b(?:(?:im|in|dans la|dans les|en)\s+)?${WET_ROOM}\s*(?::|\s)\s*(?:(?:zusatzlich|zus\.|en plus|zusatz)\s+)?${BATH_EXTRA}\b|` +
  String.raw`\b(?:bad|badezimmer)-?(?:design-?)?heizk(?:o|oe)rpern?\b|\b(?:elektro-?|elektrische[rnsm]?\s+)?handtuch-?[a-z]*|(?:radiateurs?\s+(?:electriques?\s+)?)?seche[- ]?serviettes?(?:\s+electriques?)?` +
    String.raw`|(?:[a-z-]*heizk(?:o|oe)rpern?|[a-z]*radiator(?:en)?|radiateurs?|convecteurs?|plancher (?:chauffant|rayonnant)|chauffage (?:au|par le) sol|chauffage electrique|[a-z-]*fussbodenheizung|flachenheizung|elektro-?(?:direkt)?heizung|infrarot-?heiz[a-z]*)(?:[\s,]+(?:electriques?|elektrisch\w*|design|decoratifs?))?` +
    String.raw`[\s(:-]*${IN_ROOM}${WET_ROOM}\b(?:\s*(?:\+|und|et|u\.|,|&|\/)\s*${IN_ROOM}${WET_ROOM}\b)*` +
    // « (SdB : sèche-serviettes) », « Bad mit Handtuchheizkörper », « Bad zusätzlich … » : la pièce ouvre un AUTRE sujet.
    String.raw`(?!\s*(?::|mit\b|avec\b|zusatzlich\b|zus\.|inkl\b|elektrisch\w*\s*\)|electriques?\s*\)))` +
    String.raw`(?!\s*(?:\+|und|et|u\.|,|&|\/)\s*(?!(?:[a-z-]*heizk|radiat|convecteur|plancher|chauffage|[a-z-]*fussboden|flachenheiz|pac\b|[a-z/-]*warmepumpe|wp\b))[a-z])\)?`,
  'g',
);
/** Ligne repliée sans ses accessoires de salle de bains. */
function withoutBath(f: string): string {
  return f.replace(BATH_ACCESSORY, ' ');
}
/** Radiateurs à eau écrits sur une ligne repliée (accessoires de salle de bains déjà ôtés). */
function radiatorsWritten(f: string): boolean {
  // Le radiateur électrique est un générateur : on l'ôte, et ce qui reste dit s'il y a AUSSI des radiateurs à eau.
  // « Radiateurs-convecteurs électriques » : un seul appareil, électrique.
  const rest = f
    .replace(/radiateurs?-(?=convecteurs?\b)/g, '')
    .replace(new RegExp(ELECTRIC_HEATING.source, 'g'), ' ')
    .replace(new RegExp(RADIATOR_PART.source, 'g'), ' ');
  return RADIATOR.test(rest);
}
/** Mots d'émission : un nom d'équipement pour les qualificatifs (« Radiateurs existants à déposer »). */
const EMISSION_WORD = /^(?:radiateurs?|[a-z-]*heizk(?:o|oe)rpern?|[a-z]*radiator(?:en)?|convecteurs?|plancher|fussbodenheizung)$/;

/** Mot (replié) qui nomme un équipement ou un générateur. */
function isEquipmentWord(w: string): boolean {
  return GENERATOR_WORD.test(w) || HEAT_PUMP.test(w) || EMISSION_WORD.test(w) || /^(?:wrg|warmeruckgewinnung|[a-z-]*abluft[a-z]*|[a-z-]*zuluft[a-z]*)$/.test(w) || equipmentOf(w).length > 0;
}

/** Mot (replié) qui fait partie du nom d'un équipement : le nom lui-même, ou ce qui le précise (combustible, type). */
function isEquipmentToken(w: string): boolean {
  const t = w.replace(/^[^a-z0-9]+|[^a-z0-9/]+$/g, '');
  return t !== '' && (EQUIP_ATTRIBUTE.test(t) || isEquipmentWord(t));
}

/** Ce que les qualificatifs d'un morceau disent de SON équipement (s'il en nomme un). */
interface Qualified {
  removed: boolean;
  existing: boolean;
  kept: boolean;
  /** Un appoint (« d'appoint », « Zusatz- », « Heizstab ») : pas le générateur du logement (règle P3). */
  backup: boolean;
}

/** Appoint (règle de prudence P3) : « appoint », « d'appoint », « Zusatzheizung », « Notheizung », « Heizstab ». */
/** Appoint qui est une CHOSE (une résistance), jamais un qualificatif du générateur écrit avant lui. */
const BACKUP_THING = /\be?-?heizstab\b|\bheizpatrone\b|\bresistance (?:du |d'un |electrique du )?ballon\b/;
const BACKUP = /\bd'appoint\b|\bappoint\b|\bzusatz-?\w*|\bnot-?heiz\w*|\be?-?heizstab\b|\bresistance (?:du |d'un |electrique du )?ballon\b/;

/**
 * Qualificatifs d'un morceau sans lien (« Chaudière gaz existante », « bestehender Gaskessel bleibt », « Chaudière
 * gaz conduit existant ») : chacun s'attache au NOM le plus proche (le précédent à égalité : en français l'adjectif
 * suit son nom ; en allemand il le précède, et le nom suivant est alors le plus proche). Il ne vaut pour l'équipement
 * que si ce nom en fait partie (« conduit », « mur », « Kamin », « Gasanschluss » : un autre nom). Sans aucun nom
 * (« Bestand ») : il vaut pour tout le morceau.
 */
function qualifiersOf(f: string): Qualified {
  const out: Qualified = { removed: false, existing: false, kept: false, backup: false };
  const tokens = [...f.matchAll(/\S+/g)].map((m) => ({ text: m[0], start: m.index!, end: m.index! + m[0].length }));
  const spans: { start: number; end: number; kind: keyof Qualified }[] = [];
  for (const [kind, re] of [['removed', REMOVED], ['removed', ABSENT], ['existing', EXISTING], ['kept', KEPT], ['backup', BACKUP]] as const) {
    for (const m of f.matchAll(new RegExp(re.source, 'g'))) spans.push({ start: m.index!, end: m.index! + m[0].length, kind });
  }
  if (spans.length === 0) return out;
  const inSpan = (t: { start: number; end: number }): boolean => spans.some((s) => t.start < s.end && s.start < t.end);
  const content = tokens.map((t, i) => ({ ...t, i })).filter((t) => !inSpan(t) && /[a-z]{3,}/.test(t.text) && !FUNCTION_WORD.test(t.text.replace(/[^a-z]/g, '')) && !LINK_WORD.test(t.text.replace(/[^a-z]/g, '')));
  for (const s of spans) {
    const at = tokens.findIndex((t) => t.end > s.start);
    const last = tokens.findIndex((t) => t.end >= s.end);
    // Adjectif allemand décliné (« vorhandener », « bestehenden ») : il précède toujours son nom.
    const attributive = /^(?:bestehend|vorhanden)e[nrsm]$/.test(f.slice(s.start, s.end));
    // Un nom d'équipement peut tenir en deux mots (« capteurs solaires », « chauffe-eau solaire »).
    const names = (c: { text: string; i: number }): boolean => {
      if (isEquipmentToken(c.text)) return true;
      const next = tokens[c.i + 1];
      return next !== undefined && !inSpan(next) && equipmentOf(`${c.text} ${next.text}`.replace(/[^a-z0-9/ -]+/g, ' ').trim()).length > 0;
    };
    const following = attributive ? content.find((c) => c.i > last) : undefined;
    if (following) {
      if (names(following)) out[s.kind] = true;
      continue;
    }
    let best: (typeof content)[number] | null = null;
    let dist = Infinity;
    for (const c of content) {
      const d = c.i < at ? at - c.i : c.i - last;
      // À égalité, le nom qui précède (adjectif après son nom).
      if (d < dist || (d === dist && best !== null && c.i < best.i)) {
        best = c;
        dist = d;
      }
    }
    if (!best || names(best)) out[s.kind] = true;
  }
  return out;
}

/** Morceaux d'une ligne (texte brut) : séparés par virgule, point-virgule, parenthèses, « + », « et », « und »… */
// Une virgule décimale (« Ug 1,1 ») ne sépare rien.
const CLAUSE_SPLIT = /(?<!\d),|,(?!\d)|[;()[\]+]|\s[/–-]\s|\s(?:et|und|puis|sowie)\s/i;
const WORDS_OF = (re: RegExp): RegExp => new RegExp(re.source, 'g');
/** L'ancien élément, sous-entendu (« ancienne », « l'ancien », « alter », « die alte ») : un autre que le précédent. */
const OLD_ONE = /(?:^|\s)(?:l'|die |der |das |den )?(?:ancien(?:ne)?s?|alte[nrsm]?)(?:\s|$)/;
/** Nom dit NOUVEAU (« Nouvelle chaudière », « chaudière neuve », « neuer Gaskessel »). */
const NEW_ONE = /\b(?:nouve(?:au|aux|l|lle|lles)|neu(?:f|ve|fs|ves)|neue?[nrsm]?)\b/;
/** Vrai si un morceau n'est qu'une qualification (« Bestand », « démontage », « conservée ») : il vaut pour le précédent. */
function qualifierOnly(f: string): boolean {
  const rest = f
    .replace(WORDS_OF(REMOVED), ' ')
    .replace(WORDS_OF(ABSENT), ' ')
    .replace(WORDS_OF(EXISTING), ' ')
    .replace(WORDS_OF(KEPT), ' ')
    .replace(WORDS_OF(BACKUP), ' ')
    .replace(/(?:^|\s)l'/g, ' ');
  return !rest.split(/[^a-z0-9/]+/).some((w) => w.length >= 2 && /[a-z]/.test(w) && !FUNCTION_WORD.test(w) && !LINK_WORD.test(w));
}

/** Ce qu'une ligne dit du PROJET : son texte sans les éléments qui partent, et si l'équipement restant est existant. */
interface ProjectPart {
  /** Texte replié de ce qui reste (la ligne repliée telle quelle quand rien ne part). */
  f: string;
  /** Texte brut de ce qui reste (la ligne telle quelle quand rien ne part). */
  raw: string;
  /** Vrai si un équipement restant est dit existant (et non conservé). */
  existing: boolean;
  /**
   * Textes repliés de ce que la ligne NIE pour tout le projet (« Pas de triple vitrage », « Triple vitrage non prévu »,
   * « Wärmepumpe: nein », « … ohne WRG »). Ce qui n'est nié que pour une pièce (« Garage sans VMC ») n'y est pas.
   */
  negated: string[];
}

/** Partie du bâtiment qui n'est pas une pièce (« façade nord », « étage », « OG », « Anbau », « porte de garage »). */
const PART_WORD = /^(?:facades?|toitures?|toit|etages?|niveaux?|rez|rdc|sous-sol|annexes?|extension|portes?|verandas?|fassaden?|dach|geschoss|anbau|turen?|og|eg|ug|kg|dg)$/;
/** Vrai si un mot replié nomme une pièce ou une partie du bâtiment. */
function isPartWord(w: string): boolean {
  return PART_WORD.test(w) || looksLikeRoomName(w);
}
/**
 * Vrai si un morceau ne nomme qu'un LIEU (« Garage non chauffé », « Keller », « Cellier », « Abri de jardin ») et aucun
 * équipement : la négation qui le suit ne vaut que pour ce lieu (« Garage sans VMC », « Garage non chauffé, sans VMC »,
 * « Keller (ohne Fußbodenheizung) », « Keller – keine Lüftungsanlage »). Après un équipement ou le bâtiment entier
 * (« PAC air/eau sans plancher chauffant », « Maison sans VMC »), elle vaut pour le projet.
 */
function namesPlaceOnly(f: string): boolean {
  const words = f.split(/[^a-z0-9/-]+/).filter((w) => w.length >= 2);
  // « Garage double » : « double » précise un équipement ailleurs, mais n'en nomme aucun ici.
  return (words.some(isPartWord) || looksLikeRoomName(f)) && !words.some(isEquipmentWord);
}

/**
 * Sépare une ligne en morceaux et écarte ceux qui partent (« PAC air/eau, chaudière existante à démonter » → « PAC
 * air/eau » ; « Menuiseries à remplacer par double vitrage » → « double vitrage »). Un morceau qui n'est qu'une
 * qualification (« (Bestand) », « - démontage ») vaut pour le morceau précédent. Seul ce qui part est écarté : une
 * mention de vitrage ou un générateur neuf écrit sur la même ligne reste lu.
 */
function projectPart(text: string): ProjectPart {
  type Seg = { raw: string; f: string; removed: boolean; existing: boolean; kept: boolean; backup: boolean };
  const segs: Seg[] = [];
  let replaced = false;
  let dropped = false;
  // Chaque morceau garde ce qui le sépare du précédent (« ( », « , », « + », « avec », « mit »…).
  const pieces: { text: string; sep: string }[] = [];
  const negatedParts: string[] = [];
  const split = text.split(new RegExp(`(${CLAUSE_SPLIT.source})`, 'i'));
  const clauses: { text: string; sep: string }[] = [];
  const NOTHING: ProjectPart = { f: '', raw: '', existing: false, negated: [] };
  for (let i = 0; i < split.length; i += 2) {
    const clause = (split[i] ?? '').trim();
    const sep = i === 0 ? '' : (split[i - 1] ?? '').trim();
    // « Option : chaudière gaz », « Option chauffage : radiateurs », « Variante 2: Pelletkessel », « Optionen: Kaminofen,
    // Fußbodenheizung OG », « Chauffage (option) : radiateurs » : un titre d'option en tête de ligne, avec ou sans nom de
    // rubrique ; TOUTE la ligne est en option, rien n'en est lu. De même un titre de démontage (« Rückbau: Öltank und
    // Ölkessel », « Démontage : chaudière fioul, cuve ») : toute la liste part.
    const title = fold(i === 0 ? clause.replace(/:(?:\s|$)[^]*$/, '') : split.slice(0, i).filter((_, k) => k % 2 === 0).join(' '));
    // Le titre s'ouvre par des deux-points, ou, pour un titre d'option seul en tête, par un tiret (« Option - chaudière
    // gaz », « Variante A – chaudière gaz »).
    const dash = i === 0 && /^[–-]$/.test((split[1] ?? '').trim()) && OPTIONAL_START.test(title) && qualifierOnly(title.replace(/\b[a-z0-9]\b/g, ' '));
    const opens = dash || (i === 0 ? /:(?:\s|$)/.test(clause) : clause.startsWith(':'));
    // Un remplacement ou un élément dit nouveau sur la ligne (« Ersetzt: Ölkessel durch Wärmepumpe », « Démontage :
    // chaudière fioul, nouvelle PAC ») : la ligne dit aussi ce qui vient ; elle est lue morceau par morceau.
    const alsoNew = (): boolean => / (?:par|durch|gegen) /.test(fold(text)) || NEW_ONE.test(fold(text));
    if (opens && (OPTIONAL.test(title) || (REMOVED.test(title) && !alsoNew())) && (qualifierOnly(title.replace(CATEGORY, ' ')) || (i === 0 && OPTIONAL_START.test(title)))) return NOTHING;
    // « Ohne Gas: Sole/Wasser-Wärmepumpe », « Chaudière gaz non prévue : PAC sol/eau », « Statt Gaskessel: Wärmepumpe » :
    // la négation, l'option ou le remplacement s'arrêtent aux deux-points ; ce qui suit est du projet. Un simple
    // qualificatif avant les deux-points (« Option : chaudière gaz », « Bestand: Gasheizung ») vaut pour ce qui suit.
    const colon = clause.search(/:(?:\s|$)/);
    const head = colon > 0 ? fold(clause.slice(0, colon)) : '';
    // « Triple vitrage : non », « Wärmepumpe: nein », « VMC double flux : sans objet » : la liste répond non ; la chose
    // est niée, et rien n'en reste.
    if (head && ANSWER_NO.test(fold(clause.slice(colon + 1)).replace(/[.\s]+$/, '').trim())) {
      negatedParts.push(head);
      dropped = true;
      continue;
    }
    const equals = clause.search(/\s=\s/);
    if (equals > 0 && ANSWER_NO.test(fold(clause.slice(equals + 2)).replace(/[.\s]+$/, '').trim())) {
      negatedParts.push(fold(clause.slice(0, equals)));
      dropped = true;
      continue;
    }
    if (head && NEGATED_START.test(`${fold(clause.slice(colon + 1)).trim()} `)) {
      // « Ventilation : pas de double flux », « Heizung: keine Wärmepumpe » : la rubrique en titre, la négation après.
      if (qualifierOnly(head.replace(CATEGORY, ' ')) && !ABSENT.test(head) && !REMOVED.test(head) && !EXISTING.test(head)) {
        clauses.push({ text: clause.slice(colon + 1).trim(), sep: ':' });
        dropped = true;
        continue;
      }
      // « Garage : pas de plancher chauffant », « Abstellraum: keine FBH » : nié pour ce local seulement ; rien n'est lu.
      if (namesPlaceOnly(head)) {
        dropped = true;
        continue;
      }
    }
    if (head && !qualifierOnly(head) && (NEGATED_START.test(`${head} `) || REPLACE_START.test(head) || ABSENT.test(head) || /\b(?:sans|ohne)\b/.test(head))) {
      if (!REPLACE_START.test(head)) negatedParts.push(head);
      dropped = true;
      clauses.push({ text: clause.slice(colon + 1).trim(), sep: ':' });
    } else clauses.push({ text: clause, sep });
  }
  for (const clause of clauses) {
    // Deux équipements liés (« PAC air/eau avec chaudière à démonter ») : un morceau chacun, chacun ses qualificatifs.
    // Après un simple qualificatif (« ggf. mit Kühlung », « en option avec géocooling »), le lien ne coupe pas : le
    // qualificatif vaut pour ce qui SUIT.
    const words = clause.text.split(/\s+/).filter(Boolean);
    let sep = clause.sep;
    let cur: string[] = [];
    for (const [at, w] of words.entries()) {
      // « Pas de ventilation avec récupération de chaleur », « Keine Fenster mit Dreifachverglasung » : après une
      // rubrique niée, le lien ne coupe pas ; la négation vaut pour l'ensemble.
      const sofar = fold(cur.join(' '));
      const title = NEGATED_START.test(`${sofar} `) && qualifierOnly(sofar.replace(NEGATED_START, '').replace(CATEGORY, ' '));
      if ((LINK_WORD.test(fold(w)) || NEGATION_LINK.test(fold(w))) && cur.length > 0 && !qualifierOnly(sofar) && !title) {
        // « Wärmepumpe Luft/Wasser ggf. mit PV », « Gasbrennwertkessel optional mit Solar » : l'option dite juste avant
        // le lien vaut pour ce qui SUIT quand c'est un AUTRE équipement ; elle passe alors dans le morceau suivant.
        // Devant un accessoire de la chose elle-même (« Fußbodenheizung optional mit Einzelraumregelung », « VMC
        // double flux en option avec by-pass »), elle reste sur le nom qui précède.
        let carry = 0;
        for (let k = 1; k < cur.length; k++) {
          const tail = fold(cur.slice(-k).join(' '));
          if (!qualifierOnly(tail)) break;
          // En français l'option suit son nom (« PAC air/eau en option avec géocooling » : la PAC est en option).
          if (OPTION_BEFORE.test(tail)) carry = k;
        }
        const next = fold(words.slice(at + 1).join(' '));
        const other = OTHER_THING.test(next) || equipmentOf(next).length > 0;
        const moved = carry > 0 && other ? cur.splice(-carry) : [];
        pieces.push({ text: cur.join(' '), sep });
        cur = moved;
        sep = fold(w);
      } else cur.push(w);
    }
    if (cur.length > 0) pieces.push({ text: cur.join(' '), sep });
  }
  for (const piece of pieces) {
    let raw = piece.text.trim();
    if (!raw) continue;
    let f = fold(raw);
    const by = REPLACED_BY.exec(f);
    const de = by ? null : REPLACED_BY_DE.exec(f);
    const found = by || de ? null : REPLACES.exec(f);
    // « Statt Ölkessel Luft/Wasser-WP » : en tête de ligne, sans deux-points, rien ne dit où finit ce qui part ; les
    // deux noms restent, et la question « deux générateurs » est posée (règle P8).
    const active = found && found.index === 0 && segs.length === 0 ? null : found;
    if (active) {
      // Le nouvel élément : le sujet, avant le verbe ; sans sujet dans ce morceau (« (neu, ersetzt Ölkessel) »), il
      // est dans le morceau précédent, et celui-ci ne nomme que ce qui part.
      const n = f.slice(0, active.index).split(/\s+/).filter(Boolean).length;
      f = f.slice(0, active.index).trim();
      raw = raw.split(/\s+/).slice(0, n).join(' ');
      replaced = true;
      if (!f) continue;
    }
    if (by) {
      // « Ölkessel, ersetzt durch Wärmepumpe », « Chaudière fioul (remplacée par PAC) » : le morceau commence par le
      // remplacement ; ce qui part est le nom du morceau PRÉCÉDENT.
      const before = segs[segs.length - 1];
      if (before && by.index === 0) before.removed = true;
      // Le nouvel élément : la fin du morceau (même nombre de mots sur le texte brut).
      f = f.slice(by.index + by[0].length).trim();
      raw = raw.split(/\s+/).slice(-f.split(/\s+/).length).join(' ');
      replaced = true;
    } else if (de) {
      const start = f.slice(0, de.index).split(/\s+/).filter(Boolean).length + 1;
      f = de[1]!.trim();
      raw = raw.split(/\s+/).slice(start, start + f.split(/\s+/).length).join(' ');
      replaced = true;
    }
    const q = qualifiersOf(f);
    const kept = q.kept;
    // Nié (« Pas de radiateurs », « KWL ohne WRG ») : ce morceau ne nomme rien du projet.
    const negated = NEGATION_LINK.test(piece.sep) || NEGATED_START.test(f);
    const prev = segs[segs.length - 1];
    // « Triple vitrage – non », « PAC air/eau (non) », « Dreifachverglasung - nein » : la réponse d'une liste, dite
    // après un tiret ou entre parenthèses, nie le nom qui précède.
    if (prev && ANSWER_NO.test(f.replace(/[.\s]+$/, ''))) {
      prev.removed = true;
      negatedParts.push(prev.f);
      continue;
    }
    // « Garage sans VMC », « Garage non chauffé, sans VMC », « Keller (ohne Fußbodenheizung) » : nié pour ce lieu
    // seulement, pas pour le projet.
    const placeBefore = segs.some((x) => namesPlaceOnly(x.f)) && !segs.some((x) => x.f.split(/[^a-z0-9/-]+/).some((w) => w.length >= 2 && isEquipmentWord(w)));
    if (negated && !placeBefore) negatedParts.push(f);
    // « Triple vitrage non prévu », « Fußbodenheizung nicht vorgesehen » : nié après le nom.
    else if (q.removed && NOT_PLANNED.test(f)) negatedParts.push(f);
    const seg: Seg = { raw, f, removed: q.removed || negated, existing: q.existing && !kept, kept, backup: q.backup };
    // « Nouvelle chaudière gaz, ancienne à déposer », « Neuer Gaskessel, alter wird entfernt » : après un nom dit
    // NOUVEAU, le morceau nomme l'ANCIEN élément, sous-entendu ; il part, sans rien ôter au nouveau. Sinon
    // (« Chaudière fioul (ancienne à démonter) », « Ölkessel (alter wird entfernt) ») il qualifie le nom qui précède.
    if (prev && qualifierOnly(f) && OLD_ONE.test(f) && NEW_ONE.test(prev.f)) {
      dropped = true;
      continue;
    }
    // Un appoint seul après « avec », « mit », « + » ou une virgule (« PAC sol/eau avec appoint », « Sole/Wasser-
    // Wärmepumpe, Heizstab », « … – Heizstab ») : c'est un AUTRE élément, l'appoint ; il n'ôte rien au générateur écrit
    // avant (règle P3 bis). Entre parenthèses (« chaudière gaz (appoint) »), en adjectif (« chaudière gaz, d'appoint »)
    // ou après un tiret quand il n'est qu'un qualificatif (« Chaudière gaz - appoint »), il qualifie le nom qui précède.
    // Une résistance (« Heizstab »), ou un appoint lui-même en option ou à déposer (« appoint en option »), ne dit
    // jamais rien du nom qui précède.
    const adjectival = /^[([]$/.test(piece.sep) || (/^[–-]$/.test(piece.sep) && /^(?:en |d')?appoint\b/.test(f)) || /^d'appoint\b/.test(f);
    if (prev && qualifierOnly(f) && q.backup && (BACKUP_THING.test(f) || !adjectival || q.removed)) continue;
    // Un appoint nié (« PAC sans appoint », « ohne Heizstab ») : rien ne part, rien n'est ajouté.
    if (prev && negated && qualifierOnly(f.replace(NEGATED_START, ''))) continue;
    if (prev && qualifierOnly(f)) {
      // « Gaskessel (Bestand) », « Chaudière fioul - démontage », « Chaudière existante (conservée) ».
      if (NOT_PLANNED.test(f)) negatedParts.push(prev.f);
      prev.removed ||= seg.removed;
      prev.backup ||= seg.backup;
      prev.kept ||= kept;
      prev.existing = (prev.existing || EXISTING.test(f)) && !prev.kept;
      continue;
    }
    segs.push(seg);
  }
  // Ce qui part, et un appoint, ne sont pas des équipements du projet.
  const left = segs.filter((s) => !s.removed && !s.backup);
  const existing = left.some((s) => s.existing && !s.kept && equipmentOf(s.f).length > 0);
  if (!replaced && !dropped && left.length === segs.length) return { f: fold(text), raw: text, existing, negated: negatedParts };
  return { f: left.map((s) => s.f).join(', '), raw: left.map((s) => s.raw).join(', '), existing, negated: negatedParts };
}

/**
 * Ligne qui parle d'un AUTRE bâtiment (« Chaudière de l'immeuble voisin », « chaudière gaz du voisin », « Ölkessel
 * Nachbarhaus », « des Nachbargebäudes », « hors projet ») : rien du projet. « Maison mitoyenne » n'en est pas un : c'est
 * souvent le projet lui-même (« Maison mitoyenne : chaudière gaz », « Construction d'une maison mitoyenne »). Le voisin comme
 * simple repère (« local voisin de la cuisine », « commune avec la maison voisine », « Abstand zum Nachbarn »,
 * « zum Nachbargrundstück », « côté voisin ») laisse la ligne au projet.
 */
const OTHER_BUILDING = new RegExp(
  // « Chaudière de l'immeuble voisin », « de la maison voisine » ; jamais après une distance (« à 4 m de la maison voisine »).
  String.raw`(?<!\bm )(?<!\d ?m )(?<!\b(?:distance|recul|limite|vue|loin|pres|face|vis-a-vis) )\b(?:de l'|du |de la |des |d'une? |chez (?:le |la |les )?)(?:immeuble|maison|batiment|logement|habitation|propriete|lot|bien)s? voisine?s?\b(?! d[eu]\b| des\b)` +
    // « Gastherme im Nachbarhaus », « des Nachbargebäudes » ; « Abstand Nachbarhaus », « zum Nachbarhaus », « Nachbarhauswand » sont des repères.
    String.raw`|\b(?:des|im|vom|beim) nachbar-?(?:haus|hauses|gebaude|gebaudes|wohnung|bebauung|objekt)\b` +
    // En titre (« Maison voisine : chaudière fioul », « Nachbarhaus: Ölkessel », « Doppelhaushälfte Nachbar: Gastherme ») : la ligne décrit l'autre bâtiment.
    String.raw`|(?:^|\b(?:immeuble|maison|batiment|logement|habitation|propriete|lot)s? )voisine?s?\s*:|(?<!\b(?:zum|zur|zu|gegen|richtung|an|am|ans|abstand|schallschutz|blick|grenze) )\bnachbar(?:n|s|haus|hauses|gebaude|gebaudes|wohnung)?\s*:` +
    String.raw`|\bhors projet\b|\bhors (?:du )?perimetre\b|nicht (?:teil|bestandteil) des projekt`,
);
/** « du voisin », « des Nachbarn » : l'équipement d'un autre seulement juste après un nom d'équipement (« chaudière gaz du voisin »). */
const OF_NEIGHBOUR = /(\S+)\s+(?:(?:du|des|chez le|chez la|chez les) voisine?s?|(?:des|beim|vom) nachbarn?|nachbar-?(?:haus|gebaude|wohnung))\b/g;
/**
 * Vrai si la ligne repliée parle d'un AUTRE bâtiment. « rejet éloigné du voisin », « à l'opposé du voisin », « mur du
 * voisin isolé », « vis-à-vis du voisin », « côté du voisin », « Grenze des Nachbarn » ne citent le voisin que comme
 * repère : la ligne reste au projet.
 */
function notProject(f: string): boolean {
  if (OTHER_BUILDING.test(f)) return true;
  for (const m of f.matchAll(OF_NEIGHBOUR)) if (isEquipmentToken(m[1]!)) return true;
  return false;
}
/** Vues où un mot n'est pas un équipement dessiné (cartouche, tableau, légende, notes). */
const NOT_DRAWING: readonly string[] = ['title-block', 'table', 'legend', 'photo'];

/** Équipements écrits sur les plans et façades. `outside` : texte d'un plan hors de l'emprise du bâtiment. */
export function equipmentMentions(lines: readonly SheetLine[], views: readonly ReadView[]): ReadEquipment[] {
  const out: ReadEquipment[] = [];
  for (const l of lines) {
    if (fold(l.text).length > 60) continue; // une phrase de mentions générales n'est pas un équipement
    if (notProject(fold(l.text))) continue;
    // Une couche de paroi (« Hinterlüftung », « Isolation ») ou un titre de composition n'est pas un équipement.
    if (parseLayer(l.text) || isCompositionHeader(l.text)) continue;
    // Ce qui part (« chaudière existante à démonter ») est écarté ; le reste de la ligne compte.
    const part = projectPart(l.text);
    const found = equipmentOf(part.f);
    if (found.length === 0) continue;
    const at = lineCenter(l);
    const view = viewAt(views, l.page, at);
    if (view && NOT_DRAWING.includes(view.kind)) continue;
    let outside: boolean | null = null;
    if (view?.buildingBox && (view.kind === 'floor-plan' || view.kind === 'roof-plan')) {
      const b = view.buildingBox;
      // Emprise rétrécie d'un demi-point : un texte posé sur le mur extérieur reste dedans.
      outside = !inBox(b, at, -0.5);
    }
    const existing = part.existing;
    for (const e of found) out.push({ kind: e.kind, raw: l.text, viewId: view?.id ?? null, outside, page: l.page, at, ...(e.generator ? { generator: e.generator } : {}), ...(existing ? { existing: true as const } : {}) });
  }
  return out;
}

/** Équipements qui sont des générateurs de chauffage (pompes à chaleur comprises). */
export const GENERATOR_KINDS: readonly EquipmentKind[] = ['heat-pump', 'gas', 'oil', 'pellets', 'district-heating', 'electric-heating', 'boiler'];

/** Générateur nommé par un équipement écrit (« Gasheizung » → chaudière gaz) ; null : pas un générateur, ou type non dit. */
export function generatorOfEquipment(e: Pick<ReadEquipment, 'kind' | 'generator'>): HeatGenerator | null {
  if (e.generator) return e.generator;
  const byKind: Partial<Record<EquipmentKind, HeatGenerator>> = { gas: 'gas-condensing', oil: 'oil-condensing', pellets: 'pellets', 'district-heating': 'district-heating', 'electric-heating': 'electric-direct' };
  return byKind[e.kind] ?? null;
}

/**
 * Chauffe-eau électrique écrit sur une ligne repliée (un chauffe-eau au gaz n'en est pas un). L'adjectif doit
 * qualifier le ballon : entre les deux, rien qu'un mot du ballon (« ECS », « sanitaire ») ou sa contenance (« 200 l ») ;
 * jamais un autre nom (« Ballon ECS, tableau électrique », « Ballon ECS / local élec. »), ni suivi d'un autre nom
 * (« Boiler, Elektr. Verteiler »).
 */
const WATER_BETWEEN = String.raw`(?:[\s(),:/-]+(?:ecs|sanitaire|\d+(?:[.,]\d+)?\s*(?:l|litres?|liter)?\b|l\b|litres?\b|liter\b))*[\s(),:/-]+`;
const OTHER_ELECTRIC_NOUN = String.raw`(?![\s.,:-]*(?:tableau|coffret|armoire|local|compteur|panneau|installation|reseau|verteil|unterverteil|hauptverteil|schrank|anschluss|install|zahler|raum|leitung|kasten))`;
const ELECTRIC_WATER = new RegExp(
  String.raw`(?:chauffe[- ]eau|ballon|boiler|cumulus|\becs\b|eau chaude)${WATER_BETWEEN}(?:electrique|elec\b)${OTHER_ELECTRIC_NOUN}` +
    String.raw`|chauffe[- ]eau instantane|\bcumulus\b|elektro-?(?:boiler|speicher|warmwasser\w*|durchlauf\w*)|\be-boiler\b|durchlauferhitzer|elektrische[rnsm]?\s+(?:warmwasser)?(?:speicher|boiler|bereiter)|untertischspeicher` +
    String.raw`|(?:boiler|warmwasserspeicher|speicher|warmwasserbereiter)${WATER_BETWEEN}(?:elektrisch\b|elektr\b)${OTHER_ELECTRIC_NOUN}`,
);

/** Vrai si la ligne (texte brut) désigne un chauffe-eau électrique. */
export function isElectricWaterHeater(text: string): boolean {
  const f = fold(text);
  return ELECTRIC_WATER.test(f) && !GAS_WORD.test(f);
}

function read<T>(value: T, confidence: number, sources: string[], doubt: string | null): Read<T> {
  return { value, confidence, evidence: sources.map((source) => ({ source })), doubt };
}

/**
 * Installations proposées d'après les équipements écrits. Toujours à confirmer : une pompe à chaleur dessinée dehors
 * ou en façade → air/eau (0,75) ; type écrit (« sol/eau », « Luft-Wasser ») → 0,9 ; un ballon avec un générateur →
 * eau chaude par le générateur (0,6), un ballon électrique → chauffe-eau électrique. Deux générateurs différents
 * écrits (« PAC » et « Chaudière gaz ») : la proposition reste à trancher (confiance 0,4 au plus, doute qui les
 * cite). Rien d'écrit sur la ventilation → null (la question revient au moteur).
 */
export function proposeSystems(eq: readonly ReadEquipment[], views: readonly ReadView[] = [], lang: Lang = 'fr'): ReadSystems {
  const kindOf = new Map(views.map((v) => [v.id, v.kind]));
  const of = (k: EquipmentKind): ReadEquipment[] => eq.filter((e) => e.kind === k);
  const hp = of('heat-pump');
  const others = eq.filter((e) => e.kind !== 'heat-pump' && GENERATOR_KINDS.includes(e.kind));
  let heatGenerator: Read<HeatGenerator> | null = null;
  if (hp.length > 0) {
    const explicit = hp.find((e) => e.generator === 'heat-pump-ground') ?? hp.find((e) => e.generator === 'heat-pump-air');
    if (explicit) {
      heatGenerator = read<HeatGenerator>(explicit.generator!, 0.9, ['equipment-text', 'heat-pump-type-written'], null);
    } else {
      const outdoor = hp.some((e) => e.outside === true || (e.viewId !== null && kindOf.get(e.viewId) === 'elevation'));
      const sources = ['equipment-text', ...(outdoor ? ['drawn-outside'] : [])];
      heatGenerator = outdoor
        ? read<HeatGenerator>('heat-pump-air', 0.75, sources, t(lang, 'read.equip.hpAir'))
        : read<HeatGenerator>('heat-pump-air', 0.5, sources, t(lang, 'read.equip.hpType'));
    }
  } else {
    // Ordre de préférence quand un seul générateur est nommé : réseau, granulés, bois, gaz, fioul.
    const rank: HeatGenerator[] = ['district-heating', 'pellets', 'wood-logs', 'gas-condensing', 'oil-condensing', 'electric-direct'];
    const doubtOf: Partial<Record<HeatGenerator, string>> = {
      'district-heating': 'read.equip.district',
      'electric-direct': 'read.equip.electric',
      pellets: 'read.equip.pellets',
      'wood-logs': 'read.equip.wood',
      'gas-condensing': 'read.equip.gas',
      'oil-condensing': 'read.equip.oil',
    };
    const confidenceOf: Partial<Record<HeatGenerator, number>> = { 'district-heating': 0.7, pellets: 0.6, 'wood-logs': 0.6, 'gas-condensing': 0.55, 'oil-condensing': 0.5, 'electric-direct': 0.5 };
    const named = rank.find((g) => others.some((e) => generatorOfEquipment(e) === g));
    if (named) heatGenerator = read<HeatGenerator>(named, confidenceOf[named]!, ['equipment-text'], t(lang, doubtOf[named]!));
  }
  // Deux générateurs DIFFÉRENTS écrits : un vrai doute, la proposition n'est qu'une piste.
  if (heatGenerator) {
    const first = eq.find((e) => GENERATOR_KINDS.includes(e.kind) && (e.kind === 'heat-pump' ? heatGenerator!.value.startsWith('heat-pump') : generatorOfEquipment(e) === heatGenerator!.value));
    const second = eq.find((e) => GENERATOR_KINDS.includes(e.kind) && e !== first && differentGenerator(e, heatGenerator!.value));
    if (first && second) {
      heatGenerator = { ...heatGenerator, confidence: Math.min(heatGenerator.confidence, 0.4), evidence: [...heatGenerator.evidence, { source: 'two-generators' }], doubt: t(lang, 'read.equip.two', { a: first.raw.trim(), b: second.raw.trim() }) };
    }
  }

  const tank = of('hot-water-tank');
  let hotWater: Read<HotWater> | null = null;
  if (tank.length > 0) {
    const electric = tank.every((e) => isElectricWaterHeater(e.raw));
    hotWater = electric
      ? read<HotWater>('separate-electric', 0.6, ['equipment-text', 'electric-tank'], t(lang, 'read.equip.dhwElectric'))
      : heatGenerator
        ? read<HotWater>('with-heating', 0.6, ['equipment-text', 'tank-and-generator'], t(lang, 'read.equip.dhw'))
        : read<HotWater>('with-heating', 0.4, ['equipment-text'], t(lang, 'read.equip.dhwAlone'));
  }

  const vent = of('ventilation-unit');
  let ventilation: Read<Ventilation> | null = null;
  if (vent.length > 0) {
    const f = vent.map((v) => projectPart(v.raw).f).join(' ');
    // Simple flux ÉCRITE seulement : une bouche d'extraction ou l'extraction d'une pièce existent aussi en double flux.
    if (vent.some((v) => exhaustWritten(v.raw))) ventilation = read<Ventilation>('exhaust', 0.6, ['equipment-text'], t(lang, 'read.equip.ventExhaust'));
    else {
      const explicit = BALANCED.test(f);
      ventilation = read<Ventilation>('balanced-hr', explicit ? 0.7 : 0.55, ['equipment-text', ...(explicit ? ['balanced-written'] : [])], t(lang, 'read.equip.ventBalanced'));
    }
  }

  const pv = of('photovoltaic');
  const photovoltaic = pv.length > 0 ? read(true, 0.7, ['equipment-text'], t(lang, 'read.equip.pv')) : read(false, 0.5, ['no-mention'], t(lang, 'read.equip.noPv'));
  const st = of('solar-thermal');
  const solarThermal = st.length > 0 ? read(true, 0.7, ['equipment-text'], t(lang, 'read.equip.solar')) : read(false, 0.5, ['no-mention'], t(lang, 'read.equip.noSolar'));
  return { heatGenerator, hotWater, ventilation, photovoltaic, solarThermal };
}

/**
 * Vrai si l'équipement `e` nomme un AUTRE générateur que `value` : une pompe à chaleur face à une chaudière, une
 * chaudière gaz face à des granulés. Une pompe à chaleur sans type ne contredit pas une pompe à chaleur typée.
 */
export function differentGenerator(e: Pick<ReadEquipment, 'kind' | 'generator'>, value: HeatGenerator): boolean {
  if (e.kind === 'heat-pump') {
    if (!value.startsWith('heat-pump')) return true;
    return e.generator !== undefined && e.generator !== value;
  }
  const g = generatorOfEquipment(e);
  return g === null ? true : g !== value;
}

// ───────────────────────────── Mentions : vitrage, ventilation, générateur, eau chaude ─────────────────────────────

/**
 * Ventilation double flux ÉCRITE (« VMC DF », « double-flux », « KWL mit WRG », « Komfortlüftung », « récupération de
 * chaleur »). Règle de prudence P6 : « VMC », « KWL », « Lüftung », « ventilation mécanique » seuls ne disent pas le
 * système (une VMC peut être simple flux) ; il reste une hypothèse.
 */
const BALANCED_WORD = /double[- ]flux|\bvmc[ -]?df\b|komfortluftung|warmeruckgewinnung|\bwrg\b|recuperat(?:eur|ion) d(?:e chaleur|'energie)/;
/** Récupération de chaleur sur les EAUX usées (douche, eaux grises) : rien à voir avec la ventilation. */
const WATER = String.raw`(?:eaux? (?:grises?|usees?|de douches?)|douches?\b|duschwasser|abwasser|grauwasser|dusche\b)`;
const HEAT_RECOVERY = String.raw`(?:recuperat(?:eur|ion)(?: d(?:e chaleur|'energie))?|\bwrg\b|warmeruckgewinnung)`;
/**
 * Récupération de chaleur sur les EAUX usées (« récupérateur de chaleur sur eaux grises », « Duschwasser-WRG », « WRG
 * Abwasser ») : seule cette phrase est écartée ; une double flux écrite ailleurs sur la ligne reste lue.
 */
const WATER_RECOVERY = new RegExp(
  String.raw`${HEAT_RECOVERY}(?:\s+(?:sur|des|de|aus|vom|von|fur|der|les|l'))*\s*${WATER}(?:\s+${WATER})*|(?:duschwasser|abwasser|grauwasser|dusch)[- ]?(?:wrg\b|warmeruckgewinnung)|${WATER}\s*:\s*${HEAT_RECOVERY}`,
  'g',
);
/** Douche, receveur, eaux usées : ce dont on récupère la chaleur sans ventiler. */
const SHOWER = /\bdouches?\b|\breceveurs?\b|\bdusch\w*|\beaux? (?:grises?|usees?)|abwasser|grauwasser/;
/** Mot de ventilation : sur la même ligne, la récupération de chaleur peut être la sienne. */
const AIR_WORD = /\bvmc\b|\bkwl\b|ventilation|double[- ]flux|simple[- ]flux|luftung|zuluft|abluft/;
/**
 * Ligne repliée sans ses récupérations de chaleur sur les eaux usées. Sur une ligne de douche sans aucun mot de
 * ventilation (« Douche à récupération de chaleur », « Receveur de douche avec récupérateur de chaleur », « Dusche mit
 * WRG », « Duschrinne mit Wärmerückgewinnung »), toute récupération est celle de l'eau.
 */
function withoutWaterRecovery(f: string): string {
  const rest = f.replace(WATER_RECOVERY, ' ');
  return SHOWER.test(f) && !AIR_WORD.test(f) ? rest.replace(new RegExp(`${HEAT_RECOVERY}|recuperat(?:eur|ion)s?`, 'g'), ' ') : rest;
}
const BALANCED = { test: (f: string): boolean => BALANCED_WORD.test(withoutWaterRecovery(f)) };
/** Récupération de chaleur NIÉE (« KWL ohne WRG », « VMC sans récupération de chaleur ») : une extraction. */
const NO_HEAT_RECOVERY = /(?:\bsans|\bohne|\bpas de|\bpas d'|\bkeine?[nr]?) ?(?:recuperat(?:eur|ion)(?: d(?:e chaleur|'energie))?|recup\b|echangeur(?! enthalpique)|wrg\b|warmeruckgewinnung|warmetauscher)/;
/** Soufflage ET extraction écrits (« double flux », « Zu- und Abluftanlage ») : sans récupération, ce n'est pas une extraction. */
const DOUBLE_FLUX = /double[- ]flux|\bvmc[ -]?df\b/;
/** Ventilation mécanique nommée (pour une négation : « Sans VMC », « Keine KWL »). */
const VENT_SYSTEM = /\bvmc\b|\bkwl\b|ventilation (?:mecanique|controlee)|luftungsanlage|wohnraumluftung|komfortluftung|(?:mechanische|kontrollierte) luftung/;

/** Soufflage ET extraction (« Zu- und Abluftanlage », « Zu-/Abluftanlage ») : pas une simple flux (règle P6 bis). */
const SUPPLY_AND_EXHAUST = /\bzu(?:luft)?\s*-?\s*(?:\/|und|u\.)\s*-?\s*abluft/;
/** Pièce ou terminal sur la ligne : un ventilateur de pièce (« Abluftventilator Bad »), pas le système du logement. */
const ROOM_FAN = /\b(?:bad|wc|du|dusche|kuche|sdb|toilettes?|cuisine)\b|salle (?:de bains?|d'eau)/;

/**
 * Ventilation simple flux écrite (« Simple-flux », « VMC SF », « VMC hygroréglable », « Abluftanlage »), jamais si
 * « double flux » est écrit, ni pour une « Zu- und Abluftanlage », ni pour le ventilateur d'une pièce (P6 bis).
 */
function isExhaust(f: string): boolean {
  if (SUPPLY_AND_EXHAUST.test(f)) return false;
  if (/simple[- ]flux|\bvmc[ -]?sf\b|vmc simple|ventilation (?:mecanique )?par extraction|extraction d'air|abluftanlage/.test(f)) return true;
  if (/abluftventilator/.test(f)) return !ROOM_FAN.test(f);
  return /vmc hygro/.test(f) && !BALANCED.test(f);
}

/** Simple flux écrite sur une ligne (texte brut) : dans ce qui est du projet, ou par une récupération de chaleur niée. */
function exhaustWritten(text: string): boolean {
  const f = fold(text);
  const part = projectPart(text).f;
  // « Zu- und Abluftanlage » se juge sur la ligne entière (« und » la coupe) ; « double flux » sur ce qui en reste.
  if (SUPPLY_AND_EXHAUST.test(f) || DOUBLE_FLUX.test(part)) return false;
  if (NO_HEAT_RECOVERY.test(f)) return true;
  return isExhaust(part);
}

/**
 * Fabricants (ou gammes) qui ne font que de la ventilation, au nom sans autre sens courant : leur nom suivi d'un
 * modèle chiffré (« Vallox MV 350 », « Pluggit Avent P310 ») désigne un appareil.
 */
const VENT_ONLY_MAKERS = /\b(vallox|pluggit|vitovent|aldes|maico|komfovent|systemair|swegon|lunos|blauberg|comfoair|comfod|comfospot|recovair|logavent)\b/;
/**
 * Fabricants de ventilation dont le nom est aussi un prénom, un nom de famille, de rue ou d'entreprise (« Paul »,
 * « Helios », « Brink ») : leur nom et un chiffre ne suffisent jamais ; il faut un mot de ventilation ou une de leurs
 * gammes (« Paul Novus 300 », « Brink Flair 325 »).
 */
const NAME_MAKERS = /\b(paul|helios|brink|renson|ostberg)\b/;
const NAME_MAKER_RANGES = /\b(novus|focus|climos|atmos|flair|renovent|endura)\b/;
/** Fabricants qui font aussi des pompes à chaleur ou des radiateurs : il faut un mot de ventilation ou un modèle connu. */
const MIXED_MAKERS = /\b(zehnder|stiebel|nilan|dantherm|viessmann|vaillant|buderus|wolf)\b/;
/**
 * Gammes de ventilation de ces fabricants, au nom trop court ou trop courant pour valoir seul : avec leur fabricant
 * seulement (« Wolf CWL-300 », « Dantherm HCV 400 », « Nilan Comfort 300 », « Stiebel Eltron LWZ 5 », appareil de
 * ventilation à pompe à chaleur intégrée).
 */
const MIXED_RANGES = /\bwolf\b.*\bcwl\b|\bdantherm\b.*\bhcv\b|\bnilan\b.*\bcomfort\b|\bstiebel\b.*\blwz\b|\bzehnder\b.*\bcomfo(?:air|d|spot)\b/;
const VENT_WORD = /\bvmc\b|ventilation|double[- ]flux|luftung|\bkwl\b|\bwrg\b|comfoair|comfod|comfospot|recovair|logavent|recuperateur/;
/** Modèles de pompes à chaleur courants : jamais un appareil de ventilation. */
const HEAT_PUMP_MODEL = /\bwp[lfec]\b|arotherm|altherma|vitocal|logatherm|aquarea|ecodan|flexotherm|warmepumpe|pompe a chaleur|\bpac\b|\bwp\b/;
/** Adresse (rue, route, place…) : un nom de rue suivi d'un numéro n'est jamais un appareil. */
const ADDRESS = /\b(?:rue|route|avenue|av|boulevard|bd|allee|impasse|chemin|place|cite|square|quai|op der|um)\b|(?:strasse|weg|gasse|platz)\b|\bstr\./;

/** Vrai si le fabricant trouvé par `maker` est suivi, à trois mots au plus, d'un modèle chiffré. */
function modelAfter(f: string, maker: RegExp): boolean {
  const m = maker.exec(f);
  if (!m) return false;
  return f.slice(m.index + m[0].length).trim().split(/\s+/).slice(0, 3).some((w) => /\d/.test(w));
}

/** Ligne repliée qui nomme un appareil de ventilation (fabricant et modèle chiffré). */
function namesVentilationUnit(f: string): boolean {
  if (!/\d/.test(f)) return false;
  const ventWord = VENT_WORD.test(f) || MIXED_RANGES.test(f);
  if (HEAT_PUMP_MODEL.test(f) && !ventWord) return false;
  if (ADDRESS.test(f) && !ventWord) return false;
  if (VENT_ONLY_MAKERS.test(f)) return modelAfter(f, VENT_ONLY_MAKERS);
  if (NAME_MAKERS.test(f)) return (ventWord || NAME_MAKER_RANGES.test(f)) && (modelAfter(f, NAME_MAKERS) || (ventWord && MODEL_CODE.test(f)));
  // « VMC Q350 », « Ventilation Q450 », « KWL Q600 » : un mot de ventilation et le code d'un modèle.
  if (VENT_WORD.test(f) && MODEL_CODE.test(f)) return true;
  // « Zehnder Q350 » : ComfoAir nommé par son seul code.
  return MIXED_MAKERS.test(f) && (ventWord || (/\bzehnder\b/.test(f) && MODEL_CODE.test(f)));
}

/** Code d'un modèle (« Q350 », « Q-450 », « Q 600 ») ; jamais un débit (« Q 450 m3/h »). */
const MODEL_CODE = new RegExp(String.raw`\bq ?-?\d{3}\b` + NOT_FLOW_AFTER);
/** Fabricant d'appareils de ventilation autre que celui de la gamme proposée : un code (« Q350 ») n'est alors pas le sien. */
const OTHER_VENT_MAKER = /\b(?:brink|paul|helios|renson|ostberg|vallox|pluggit|vitovent|aldes|maico|komfovent|systemair|swegon|lunos|blauberg|stiebel|nilan|dantherm|viessmann|vaillant|buderus|wolf|recovair|logavent|atlantic|unelvent|france air)\b/;

/**
 * Vrai si la ligne (texte brut) nomme un appareil par le seul CODE de son modèle, avec un mot de ventilation et sans
 * autre fabricant : « VMC Q350 », « Ventilation Q450 », « KWL Q600 », « Lüftungsgerät Q 450 ». LA règle, pour la
 * lecture (mention d'un appareil) comme pour le moteur (appareil de la gamme retenu). « Q 450 m3/h » est un débit.
 */
export function namesUnitByCode(text: string): boolean {
  const f = fold(text);
  return VENT_WORD.test(f) && MODEL_CODE.test(f) && !OTHER_VENT_MAKER.test(f);
}

/** Mot de débit sur une ligne (« Q 450 m3/h », « débit », « Luftmenge », « Volumenstrom »). */
const FLOW_WORD = /\bq ?v?\b|\bdebit\b|luftmenge|volumenstrom|luftleistung|luftvolumen|\b(?:zu|ab)luft\w*\s+(?:gesamt|insgesamt)\b/;
/** Débit dit de l'installation entière (« débit nominal », « Nennvolumenstrom », « Luftmenge gesamt »). */
const WHOLE_FLOW = /\b(?:nominal|dimensionnement|total|totale|global|globale|gesamt\w*|insgesamt)\b|nenn\w*|auslegung\w*|\bdebit\b|luftmenge|volumenstrom/;
/**
 * Débit d'un terminal ou d'une pièce, pas de l'installation (règle P4) : une bouche, l'extraction ou le soufflage
 * d'une pièce, Zuluft/Abluft, une vanne, ou un nom de pièce.
 */
const TERMINAL_FLOW =
  /\bbouches?\b|soufflage|insufflation|extraction|\breprise\b|\bzuluft|\babluft|ventil\b|tellerventil|auslass|durchlass|\bgrilles?\b|\bcuisine\b|\bsdb\b|salle (?:de bains?|d'eau)|\bwc\b|toilettes?|sejour|\bchambres?\b|buanderie|cellier|\bbureau\b|\bwohnen\b|wohnzimmer|\bkuche\b|\bbad\b|\bschlafen\b|schlafzimmer|kinderzimmer|\bburo\b|\bflur\b/;
/** Une hotte n'est jamais la ventilation du logement. */
const HOOD = /\bhottes?\b|dunstabzug\w*|abzugshaube|recyclage|umluft|\bcuisson\b/;
/** Un débit de fuite (étanchéité à l'air, n50) n'est pas un débit de ventilation. */
const LEAK_FLOW = /\bfuites?\b|infiltration|leckage|undicht\w*|\b[nqv] ?50\b|blower/;
/** Capacité d'un appareil, pas le débit retenu (« max », « jusqu'à », « bis »). */
const CAPACITY = /\bmax\b|\bmaxi(?:mum|mal)?\b|\bjusqu'a\b|\bbis\b|\bup to\b|≤/;

/**
 * Débit de l'INSTALLATION écrit sur une ligne (« VMC double flux, Q 450 m3/h », « Débit VMC 140 m³/h », « Luftmenge
 * gesamt 120 m³/h »), en m³/h. Règle de prudence P4 : null pour le débit d'une bouche ou d'une pièce, d'une hotte,
 * pour la capacité d'un appareil (« max », « jusqu'à », nombre écrit avec le modèle d'un appareil nommé :
 * « ComfoAir Q350 (350 m³/h) »), sans mot de ventilation ni de débit, ou hors de 20 à 3000 m³/h. « 1 200 m³/h » est
 * UN nombre. Dans le doute, rien n'est lu.
 */
export function writtenAirFlow(text: string): number | null {
  const f = fold(text);
  // Règle P4 bis : un débit décimal est lu EXACTEMENT (« 139,5 ») ; un nombre collé à une lettre est un code
  // (« Q350 m3/h ») ; une fourchette (« 120-150 m³/h »), un multiplicateur (« 2 x 150 m³/h ») ou plusieurs débits sur
  // la ligne : rien n'est lu.
  const all = [...f.matchAll(/(?<![\d.,a-z])(\d{1,3}(?:[ \u00a0\u202f.']\d{3})+|\d{2,4})(,\d+)?\s*(?:m\s*[3³]|m\^3|cbm)\s*\/\s*h\b/g)];
  const m = all[0];
  if (!m || all.length > 1) return null;
  if (/\d\s*(?:-|–|a|bis|~|x|×|\*)\s*$/.test(f.slice(0, m.index))) return null;
  if (!(VENT_WORD.test(f) || FLOW_WORD.test(f))) return null;
  if (HOOD.test(f) || CAPACITY.test(f) || LEAK_FLOW.test(f)) return null;
  const whole = WHOLE_FLOW.test(f);
  if (TERMINAL_FLOW.test(f) && !/\b(?:total|totale|global|globale|gesamt\w*|insgesamt)\b/.test(f)) return null;
  // Un appareil nommé sur la ligne : le nombre écrit avec lui est sa capacité, sauf s'il est dit débit.
  if (namesVentilationUnit(f) && !whole) return null;
  const value = Number(m[1]!.replace(/[ \u00a0\u202f.']/g, '') + (m[2] ? `.${m[2].slice(1)}` : ''));
  return Number.isFinite(value) && value >= 20 && value <= 3000 ? value : null;
}

const TRIPLE = /triple[- ]vitrage|vitrages?\s*:?\s*(?:isolants? )?triples?|\bverres? triples?\b|\btpl\.?[- ]?vitrage|dreifach|\b3-?fach\b|3-scheiben|dreischeiben/;
const FLOOR_HEATING = /plancher chauffant|chauffage (?:au|par le) sol|fussbodenheizung|flachenheizung|\bfbh\b/;
/** Vocabulaire replié, mots entiers ; une ligne peut porter plusieurs mentions (vitrage ET ventilation). */
const MENTIONS: { topic: ReadSystemMention['topic']; value: string; test: (f: string) => boolean }[] = [
  { topic: 'glazing', value: 'triple', test: (f) => TRIPLE.test(f) },
  { topic: 'glazing', value: 'double', test: (f) => /double[- ]vitrage|vitrages?\s*:?\s*(?:isolants? )?doubles?(?![- ]flux)|\bdbl\.?[- ]?vitrage|vitrage dbl\b|zweifach|\b2-?fach\b|2-scheiben|zweischeiben|doppelverglasung/.test(f) },
  { topic: 'glazing', value: 'single', test: (f) => /simple[- ]vitrage|vitrage simple|einfachverglasung|einscheibenverglasung|\b1-?fach-?verglasung/.test(f) },
  { topic: 'ventilation', value: 'exhaust', test: isExhaust },
  { topic: 'ventilation', value: 'windows', test: (f) => /ventilation\s*:?\s*naturelle|aeration naturelle|fensterluftung|freie luftung|naturliche luftung|manuelle luftung/.test(f) },
  { topic: 'ventilation', value: 'balanced-hr', test: (f) => BALANCED.test(f) && !isExhaust(f) },
  { topic: 'heating', value: 'heat-pump-ground', test: (f) => isGround(f) || /sondes? geotherm/.test(f) },
  // Émission écrite : un plancher chauffant à eau (un plancher chauffant électrique est un générateur ; celui d'une salle
  // de bains, un appoint).
  { topic: 'heating', value: 'floor-heating', test: (f) => FLOOR_HEATING.test(withoutBath(f)) && !ELECTRIC_HEATING.test(withoutBath(f)) },
  // Émission écrite : des radiateurs (à eau ; un radiateur électrique est un générateur, un sèche-serviettes rien).
  { topic: 'heating', value: 'radiators', test: (f) => radiatorsWritten(withoutBath(f)) },
  // Un poêle dit chauffage principal : à granulés, c'est le générateur (otherGenerator) ; sinon la question est posée.
  { topic: 'heating', value: 'stove', test: (f) => /\bpoele\b|kaminofen|schwedenofen|kachelofen|holzofen|pellet-?ofen/.test(f) && !(MAIN_HEATING.test(f) && PELLET_STOVE.test(f)) },
  { topic: 'hot-water', value: 'heat-pump-water-heater', test: (f) => HPWH.test(f) },
  { topic: 'hot-water', value: 'electric', test: (f) => ELECTRIC_WATER.test(f) && !GAS_WORD.test(f) },
];

/** Ce qu'une négation de ventilation peut viser : le système, ou sa récupération de chaleur. */
const VENT_DENIABLE = new RegExp(`${VENT_SYSTEM.source}|${BALANCED_WORD.source}`);
const VENT_FILLER = /\b(?:mecanique|controlee|centralisee|zentrale[nrsm]?|kontrollierte[nrsm]?|mechanische[nrsm]?|luftung|avec|mit)\b/;
const GLAZING_FILLER = /[a-z-]*verglasung(?:en)?\b|[a-z-]*vitrages?\b|\bfenster\b|\bfenetres?\b|\bisolant\b|\bscheiben\b/;
/** Nom générique dit avec la chose (« Pas de système double flux », « Kein Dreifachglas », « Pas de verre triple »). */
const DENIAL_NOUN = /\b(?:systemes?|system|anlagen?|installations?|verres?|type|art)\b|[a-z-]*glas\b/g;
/** Préposition de lieu ou de destination : ce qui la suit dit OÙ la chose est niée. */
const PLACE_PREPOSITION = /^(?:dans|au|aux|en|sur|sous|pour|a|chez|cote|vers|devant|derriere|depuis|contre|pres|im|in|am|an|auf|fur|furs|uber|unter|bei|beim|neben|vor|hinter|zum|zur|gegen)$/;
const PLACE_SKIP = /^(?:le|la|les|l|un|une|ce|cet|cette|ces|tout|toute|tous|toutes|der|die|das|den|dem|des|ein|eine|einem|einer|diesem|dieser|ganzen|gesamten|ganze)$/;
/** Le projet entier, ou une raison : « dans le logement », « im Projekt », « pour raisons de coût », « aus Kostengründen ». */
const WHOLE_OR_REASON = /^(?:logements?|maisons?|habitations?|batiments?|immeubles?|projets?|projekte?s?|constructions?|haus|hauses|gebaude|wohnhaus|wohnung(?:en)?|neubau|efh|einfamilienhaus|objekt|bauvorhaben|vorhaben|raisons?|budget[a-z]*|couts?|economies?|prix|kosten[a-z]*|grund|grunden|wunsch|bauherr[a-z]*|clients?|demande)$/;
const REASON_START = /^(?:aus|wegen|mangels|car|faute|vu|suite|selon|laut|gemass)$/;
/** Ce qui dit seulement que la chose n'est pas prévue (« Pas de PAC prévue », « Keine Wärmepumpe vorgesehen »). */
const PLANNED = /\b(?:prevue?s?|vorgesehen|geplant|projetee?s?)\b/;
/**
 * Vrai si le texte nié `n` nie la chose ELLE-MÊME, pour tout le projet (règle P11 bis) : il la nomme, et rien d'autre.
 * « Pas de triple vitrage », « Keine Luft/Wasser-Wärmepumpe », « Fußbodenheizung nicht vorgesehen » nient
 * l'hypothèse ; « Pas d'unité extérieure PAC en façade principale », « Pas d'appoint électrique sur la PAC », « Pas de
 * VMC dans le garage », « Keine FBH im Keller », « Pas de triple vitrage pour la porte de garage » nient un
 * accessoire, une fonction, ou la chose dans une seule pièce : l'hypothèse reste.
 */
function deniesOnly(n: string, things: RegExp, also?: RegExp): boolean {
  const s = n.replace(NEGATED_START, ' ');
  const m = things.exec(s);
  if (!m) return false;
  const strip = (t: string): string => {
    let r = t.replace(WORDS_OF(things), ' ').replace(WORDS_OF(ABSENT), ' ').replace(WORDS_OF(PLANNED), ' ').replace(CATEGORY, ' ').replace(DENIAL_NOUN, ' ');
    if (also) r = r.replace(WORDS_OF(also), ' ');
    return r;
  };
  // AVANT la chose : seulement une rubrique ou un lien (« Pas de ventilation à double flux », « Keine Fenster mit
  // Dreifachverglasung »). Un autre nom (« unité extérieure PAC », « Heizstab in der Wärmepumpe », « reversible
  // Wärmepumpe ») : c'est lui qui est nié.
  const head = strip(s.slice(0, m.index));
  if (head.split(/[^a-z0-9]+/).some((w) => w.length >= 2 && /[a-z]/.test(w) && !FUNCTION_WORD.test(w) && !LINK_WORD.test(w))) return false;
  // APRÈS la chose : un mot composé (« KWL-Leitungen ») nie autre chose ; un lieu précis (« dans le garage », « im
  // Keller », « pour la porte de garage », « à l'étage ») limite la négation à ce lieu. Le projet entier ou une raison
  // (« dans le logement », « im ganzen Haus », « pour raisons de coût », « aus Kostengründen ») la laissent entière.
  const tail = strip(s.slice(m.index + m[0].length));
  if (/^\s*-\s*[a-z]{3,}/.test(tail)) return false;
  const words = tail.split(/[^a-z0-9-]+/).filter(Boolean);
  // Une raison (« aus Kostengründen », « wegen Budget », « car trop cher ») : la négation reste entière.
  if (words[0] !== undefined && REASON_START.test(words[0])) return true;
  // Un adjectif ou un autre mot collé à la chose (« Pas de PAC réversible », « VMC simple flux », « Pas de triple vitrage
  // partout ») : seule cette variante est niée.
  if (words[0] !== undefined && words[0].length >= 3 && !PLACE_PREPOSITION.test(words[0]) && !FUNCTION_WORD.test(words[0]) && !WHOLE_OR_REASON.test(words[0])) return false;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i]!;
    if (PLACE_PREPOSITION.test(w)) {
      let j = i + 1;
      while (j < words.length && PLACE_SKIP.test(words[j]!)) j += 1;
      const next = words[j];
      if (next !== undefined && !WHOLE_OR_REASON.test(next)) return false;
      i = j;
    } else if (w.length >= 3 && isPartWord(w)) return false;
  }
  return true;
}

/** Vues où un texte ne dit rien du projet (cartouche, photo) ; une légende ou des notes, elles, le disent. */
const NOT_PROJECT_TEXT: readonly string[] = ['title-block', 'photo'];

/**
 * Valeur Ug / Uw écrite (« Ug = 0,6 W/m²K », « Uw: 0,8 », « Fenster Ug 1,1 ») ; null si la ligne n'en porte pas, si
 * la valeur est hors plage, ou si rien ne dit qu'il s'agit d'un vitrage : il faut un signe (« = », « : », « ≤ »),
 * l'unité W/(m²K) ou un mot de vitrage ou de fenêtre sur la ligne. « UG 2,45 » (Untergeschoss) n'est pas un Ug.
 */
export function writtenGlazingValue(text: string): { kind: 'ug' | 'uw'; value: number } | null {
  const f = fold(text);
  // Sur le texte BRUT : la casse du symbole compte (« Ug » est un vitrage, « UG » d'abord un sous-sol).
  const m = /\bU[ _-]?([gw])(?:[ -]?(?:wert|value|valeur))?\b\s*(=|:|≤|<=|<)?\s*(\d+(?:[.,]\d+)?)/i.exec(text);
  if (!m) return null;
  const value = Number(m[3]!.replace(',', '.'));
  if (!Number.isFinite(value) || value < 0.3 || value > 6) return null;
  const rest = fold(text.slice(m.index + m[0].length));
  const unit = /^\s*w\s*\/\s*\(?\s*m\s*(?:²|2)\s*\.?\s*k/.test(rest);
  if (!unit && /^\s*m\b/.test(rest)) return null; // « 2,45 m » : une hauteur
  // « UG » en capitales (Untergeschoss, « Fenster UG 1,20 », « LH UG: 2,45 ») : un Ug seulement avec son unité.
  // Avec « -Wert » (« UG-Wert: 0,6 »), seulement une valeur de vitrage plausible : « UG Wert 2,45 » ou « LH UG-Wert
  // 2,45 » restent une hauteur de sous-sol (un Ug au-delà de 1,6 sans unité n'est pas lu).
  if (m[1] === 'G' && !unit && !(/-\s*wert/i.test(m[0]) && value <= 1.6)) return null;
  const glazingWord = /vitrage|fenetre|menuiserie|chassis|verglasung|fenster|\bglas/.test(f);
  if (!(m[2] || unit || glazingWord || /wert|value|valeur/i.test(m[0]))) return null;
  // Niveau ou hauteur d'étage sur la ligne, sans unité de vitrage : un sous-sol, pas un Ug.
  if (!unit && /hohe|geschoss|niveau|etage|\bok\b|\buk\b|\bffb\b|\brh\b|\bnf\b/.test(f)) return null;
  return { kind: m[1]!.toLowerCase() === 'g' ? 'ug' : 'uw', value };
}

/**
 * Ce que la planche écrit du vitrage, du type de ventilation (ou de l'appareil nommé), du générateur (pompe à
 * chaleur sol/eau, poêle) et de l'eau chaude (chauffe-eau électrique ou thermodynamique). Lignes courtes seulement
 * (≤ 120 caractères), ni couche de paroi, ni cartouche, ni photo.
 */
export function systemMentions(lines: readonly SheetLine[], views: readonly ReadView[]): ReadSystemMention[] {
  const out: ReadSystemMention[] = [];
  for (const l of lines) {
    const f = fold(l.text);
    if (f.length > 120 || f.length < 2) continue;
    if (parseLayer(l.text) || isCompositionHeader(l.text)) continue;
    if (notProject(f)) continue;
    const at = lineCenter(l);
    const view = viewAt(views, l.page, at);
    if (view && NOT_PROJECT_TEXT.includes(view.kind)) continue;
    // Ce qui part (« Double vitrage à déposer », « Lüftungsgerät Abbruch ») ne dit rien du projet ; le reste de la
    // ligne, si (« Menuiseries à remplacer par double vitrage » : double vitrage).
    const part = projectPart(l.text);
    const p = part.f;
    const base = { raw: l.text.trim(), viewId: view?.id ?? null, page: l.page, at };
    // La planche NIE ce que la règle « construction neuve » suppose (« Pas de triple vitrage », « Keine Wärmepumpe »,
    // « Sans VMC », « Keine Fußbodenheizung ») : une contradiction, sans rien de lu à la place (règle P8).
    const denied = (things: RegExp, also?: RegExp): boolean => part.negated.some((n) => deniesOnly(n, things, also));
    if (NO_HEAT_RECOVERY.test(f) && (SUPPLY_AND_EXHAUST.test(f) || DOUBLE_FLUX.test(p))) out.push({ topic: 'ventilation', value: 'denied', ...base });
    else if (part.negated.some((n) => deniesOnly(withoutWaterRecovery(n), VENT_DENIABLE, VENT_FILLER))) out.push({ topic: 'ventilation', value: 'denied', ...base });
    if (denied(TRIPLE, GLAZING_FILLER)) out.push({ topic: 'glazing', value: 'denied', ...base });
    if (denied(FLOOR_HEATING)) out.push({ topic: 'heating', value: 'emission-denied', ...base });
    if (part.negated.some((n) => !GROUND_SOURCE.test(n) && !HPWH.test(n) && deniesOnly(n, HEAT_PUMP))) out.push({ topic: 'heating', value: 'generator-denied', ...base });
    if (p.length < 2) continue;
    // « KWL ohne WRG », « VMC sans récupération de chaleur » : la récupération est niée ; c'est une extraction.
    // Soufflage et extraction écrits sans récupération (« VMC double flux sans récupération de chaleur », « Zu- und
    // Abluftanlage ohne WRG ») : ni une extraction, ni la double flux AVEC récupération ; la négation fait la question.
    const noRecovery = NO_HEAT_RECOVERY.test(f);
    const bothWays = SUPPLY_AND_EXHAUST.test(f) || DOUBLE_FLUX.test(p);
    for (const m of MENTIONS) {
      const exhaust = m.topic === 'ventilation' && m.value === 'exhaust';
      if (noRecovery && m.topic === 'ventilation' && m.value === 'balanced-hr') continue;
      if (exhaust && bothWays) continue;
      if (m.test(p) || (exhaust && noRecovery)) out.push({ topic: m.topic, value: m.value, ...base });
    }
    const written = writtenGlazingValue(part.raw);
    if (written) out.push({ topic: 'glazing', value: written.kind, number: written.value, ...base });
    if (namesVentilationUnit(p)) out.push({ topic: 'ventilation', value: 'unit', ...base });
    const flow = writtenAirFlow(part.raw);
    if (flow !== null) out.push({ topic: 'ventilation', value: 'flow', number: flow, ...base });
  }
  return out;
}
