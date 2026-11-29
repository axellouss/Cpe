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
import { fold, inBox, lineCenter, NOT_FLOW_AFTER, viewAt, type SheetLine } from './labels';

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
const HEAT_PUMP = /\bpac\b|glycol\w*[/ -]eau|pompe a chaleur|warmepumpe|\bwp\b|\blwwp\b|\bswwp\b|\bwwwp\b|aerotherm|luft[/ -]?wasser|\bair[/ -]eau\b|sole[/ -]?(?:eau|wasser)|\bsol[/ -]eau\b|geotherm/;
/** Pompe à chaleur sol/eau ou eau/eau (sondes, capteurs enterrés, nappe), écrite explicitement. */
const GROUND = /\bsol[/ -]eau\b|glycol|\bsole[/ -]?(?:eau|wasser)|\beau[/ -]eau\b|wasser[/ -]wasser|grundwasser|geotherm|erdwarme|erdsonde|erdkollektor|tiefenbohrung|\bswwp\b|\bwwwp\b/;
/** Pompe à chaleur air/eau écrite explicitement. */
const AIR = /\bair[/ -]eau\b|aerotherm|luft[/ -]?wasser|\blwwp\b|luft-?wp\b|luftwarmepumpe/;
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
const OIL = /mazout|fioul|chaudiere (?:au )?fuel|heizol|heizoel|\boe?l[- ]?(?:heizung|kessel|heizkessel|brennwert\w*|tank|feuerung)/;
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
  /chauffage (?:direct )?electrique|(?:radiateurs?|convecteurs?|panneaux? rayonnants?) (?:electriques?|elec\b)|chauffage par (?:convecteurs|panneaux rayonnants)|elektro-?(?:direkt)?heizung|elektrische (?:direkt)?heizung|infrarot-?heiz\w*|nachtspeicher\w*|direktheizung|stromdirektheizung/;
const TOWEL_HEATER = /seche-?serviettes?|handtuch/;
const BOILER = /chaudiere|heizkessel|kessel\b|brennwert|\btherme\b|kombitherme|wandtherme/;
/**
 * Équipement qui part (« Chaudière existante à démonter », « Dépose chaudière », « Kessel Abbruch », « Kessel
 * rückbauen ») : pas celui du projet, quel que soit le bâtiment.
 */
const REMOVED =
  /a (?:demonter|deposer|demolir|supprimer|enlever|retirer|remplacer)|demontee?s?\b|deposee?s?\b|\bdepose\b|\bdemontage\b|\bdemolition\b|\babbruch|abzubrechen|\babbau(?:en)?\b|ruckbau|ruckzubauen|zuruckgebaut|entfernen|wird entfernt|entfallt|demontiert/;
/**
 * Équipement EXISTANT (« Chaudière existante », « Kessel Bestand », « bestehende Gasheizung ») : celui du bâtiment
 * existant. Il compte pour un bâtiment existant ; pour un projet NEUF, ce n'est pas son générateur (engine/newbuild).
 */
const EXISTING = /\bexistante?s?\b|\bbestand\b|\bbestehende?[nrsm]?\b|\bvorhandene?[nrsm]?\b/;
/** Équipement existant qu'on GARDE (« Chaudière existante conservée », « Kessel bleibt ») : il fait partie du projet. */
const KEPT = /\bconservee?s?\b|\bmaintenue?s?\b|\bgardee?s?\b|\bbleibt\b|\bbleiben\b|\bbeibehalten\b|\bweiter genutzt\b/;
/**
 * Remplacement : « Menuiseries à remplacer par double vitrage », « Kessel ersetzen durch Wärmepumpe » : ce qui suit
 * « par » / « durch » est le NOUVEL élément, celui du projet.
 */
const REPLACED_BY = /(?:a remplacer|remplacee?s?|a changer|zu ersetzen|ersetzen|ersetzt)\s+(?:par|durch)\s+/;
/** « Kessel durch Wärmepumpe ersetzen » : le nouvel élément est entre « durch » et « ersetzen ». */
const REPLACED_BY_DE = /\bdurch\s+(.+?)\s+(?:zu\s+)?ersetz\w*/;
/** Mots outils (articles, prépositions, auxiliaires, « ancien ») : ni un nom d'équipement ni un autre nom. */
const FUNCTION_WORD =
  /^(?:a|au|aux|de|du|des|d|la|le|les|l|un|une|en|sur|dans|contre|sous|vers|pres|par|pour|zu|der|die|das|den|dem|des|ein|eine|einen|einem|einer|an|am|ans|auf|zum|zur|im|in|vom|von|uber|unter|bei|beim|fur|wird|werden|ist|sind|alte?[nrsm]?|ancien(?:ne)?s?|actuel(?:le)?s?|nouvea(?:u|ux)|nouvelle?s?|neue?[nrsm]?)$/;
/** Mots qui lient deux équipements dans un même morceau (« PAC air/eau avec chaudière à démonter ») : chacun garde ses qualificatifs. */
const LINK_WORD = /^(?:avec|plus|mit|nebst|ou|oder)$/;
/** Ce qui précise un équipement sans le nommer (combustible, type) : fait partie de son nom. */
const EQUIP_ATTRIBUTE = /^(?:gaz|gas|erdgas|fioul|mazout|fuel|granules|pellets?|bois|holz|buches|condensation|basse|temperature|murale?|sol|air|eau|luft|wasser|sole|air\/eau|sol\/eau|luft\/wasser|sole\/wasser|electrique|elektro|elektrisch|thermodynamique|ecs|sanitaire|double|triple|simple|flux|vitrage|vitrages|verglasung|isolierverglasung|fenster|fenetres?|menuiseries?|chassis)$/;

type Found = { kind: EquipmentKind; generator?: HeatGenerator };

/** Générateur autre qu'une pompe à chaleur que nomme une ligne repliée ; null : aucun. */
function otherGenerator(f: string): Found | null {
  if (GENERATOR_ROOM.test(f)) return null;
  if (PELLET_STOVE.test(f) && !MAIN_HEATING.test(f)) return null;
  if (DISTRICT.test(f)) return { kind: 'district-heating', generator: 'district-heating' };
  if (ELECTRIC_HEATING.test(f) && !TOWEL_HEATER.test(f)) return { kind: 'electric-heating', generator: 'electric-direct' };
  if (WOOD.test(f)) return { kind: 'boiler', generator: 'wood-logs' };
  if (PELLETS.test(f)) return { kind: 'pellets', generator: 'pellets' };
  if (OIL.test(f)) return { kind: 'oil', generator: 'oil-condensing' };
  if (GAS_COMPOUND.test(f) || (GAS_WORD.test(f) && GENERATOR_WORD.test(f) && !SUPPLY_WORD.test(f))) return { kind: 'gas', generator: 'gas-condensing' };
  if (SUPPLY_WORD.test(f) || /chauffe[- ]eau|chauffage au sol|durchlauf/.test(f)) return null;
  return BOILER.test(f) ? { kind: 'boiler' } : null;
}

/** Pompe à chaleur nommée par une ligne repliée, avec son type quand il est écrit. */
function heatPumpOf(f: string): Found | null {
  if (!HEAT_PUMP.test(f)) return null;
  if (GROUND.test(f)) return { kind: 'heat-pump', generator: 'heat-pump-ground' };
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
  if (GROUND.test(f)) return 'heat-pump-ground';
  if (AIR.test(f)) return 'heat-pump-air';
  return null;
}

/** Autres équipements, vocabulaire replié, mots entiers ; le premier reconnu l'emporte. */
const EQUIP: { kind: EquipmentKind; re: RegExp }[] = [
  { kind: 'ventilation-unit', re: /\bvmc\b|double[- ]flux|simple[- ]flux|(?<!hinter)luftungsgerat|\bkwl\b|wohnraumluftung|komfortluftung|(?<!hinter)luftungsanlage|groupe de ventilation|centrale de ventilation|recuperateur de chaleur/ },
  // Avant le ballon : un chauffe-eau solaire est d'abord une installation solaire thermique.
  { kind: 'solar-thermal', re: /solaire thermique|capteurs? solaires?|panneaux? solaires? thermiques?|chauffe[- ]eau solaire|solarthermie|sonnenkollektor|\bkollektor/ },
  { kind: 'hot-water-tank', re: /\bboiler\b|ballon|\becs\b|chauffe[- ]eau|warmwasserspeicher|\bww-?speicher|trinkwasserspeicher|pufferspeicher|\bpuffer\b/ },
  { kind: 'photovoltaic', re: /photovolta|\bpv\b|panneaux? pv|solarmodul|pv-anlage|solaranlage/ },
  { kind: 'stove', re: /\bpoele\b|cheminee|kaminofen|\bofen\b|pellet-?ofen|insert/ },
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
  if (hp) return other ? [hp, other] : [hp];
  if (other) return [other];
  const rule = EQUIP.find((e) => e.re.test(f));
  return rule ? [{ kind: rule.kind }] : [];
}

/** Mot (replié) qui nomme un équipement ou un générateur. */
function isEquipmentWord(w: string): boolean {
  return GENERATOR_WORD.test(w) || HEAT_PUMP.test(w) || equipmentOf(w).length > 0;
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
}

/**
 * Qualificatifs d'un morceau sans lien (« Chaudière gaz existante », « bestehender Gaskessel bleibt », « Chaudière
 * gaz conduit existant ») : chacun s'attache au NOM le plus proche (le précédent à égalité : en français l'adjectif
 * suit son nom ; en allemand il le précède, et le nom suivant est alors le plus proche). Il ne vaut pour l'équipement
 * que si ce nom en fait partie (« conduit », « mur », « Kamin », « Gasanschluss » : un autre nom). Sans aucun nom
 * (« Bestand ») : il vaut pour tout le morceau.
 */
function qualifiersOf(f: string): Qualified {
  const out: Qualified = { removed: false, existing: false, kept: false };
  const tokens = [...f.matchAll(/\S+/g)].map((m) => ({ text: m[0], start: m.index!, end: m.index! + m[0].length }));
  const spans: { start: number; end: number; kind: keyof Qualified }[] = [];
  for (const [kind, re] of [['removed', REMOVED], ['existing', EXISTING], ['kept', KEPT]] as const) {
    for (const m of f.matchAll(new RegExp(re.source, 'g'))) spans.push({ start: m.index!, end: m.index! + m[0].length, kind });
  }
  if (spans.length === 0) return out;
  const inSpan = (t: { start: number; end: number }): boolean => spans.some((s) => t.start < s.end && s.start < t.end);
  const content = tokens.map((t, i) => ({ ...t, i })).filter((t) => !inSpan(t) && /[a-z]{3,}/.test(t.text) && !FUNCTION_WORD.test(t.text.replace(/[^a-z]/g, '')));
  for (const s of spans) {
    const at = tokens.findIndex((t) => t.end > s.start);
    const last = tokens.findIndex((t) => t.end >= s.end);
    // Adjectif allemand décliné (« vorhandener », « bestehenden ») : il précède toujours son nom.
    const attributive = /^(?:bestehend|vorhanden)e[nrsm]$/.test(f.slice(s.start, s.end));
    const following = attributive ? content.find((c) => c.i > last) : undefined;
    if (following) {
      if (isEquipmentToken(following.text)) out[s.kind] = true;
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
    if (!best || isEquipmentToken(best.text)) out[s.kind] = true;
  }
  return out;
}

/** Morceaux d'une ligne (texte brut) : séparés par virgule, point-virgule, parenthèses, « + », « et », « und »… */
// Une virgule décimale (« Ug 1,1 ») ne sépare rien.
const CLAUSE_SPLIT = /(?<!\d),|,(?!\d)|[;()[\]+]|\s[/–-]\s|\s(?:et|und|puis|sowie)\s/i;
const WORDS_OF = (re: RegExp): RegExp => new RegExp(re.source, 'g');
/** L'ancien élément, sous-entendu (« ancienne », « l'ancien », « alter », « die alte ») : un autre que le précédent. */
const OLD_ONE = /(?:^|\s)(?:l'|die |der |das |den )?(?:ancien(?:ne)?s?|alte[nrsm]?)(?:\s|$)/;
/** Vrai si un morceau n'est qu'une qualification (« Bestand », « démontage », « conservée ») : il vaut pour le précédent. */
function qualifierOnly(f: string): boolean {
  const rest = f
    .replace(WORDS_OF(REMOVED), ' ')
    .replace(WORDS_OF(EXISTING), ' ')
    .replace(WORDS_OF(KEPT), ' ')
    .replace(/\b(?:a|au|de|la|le|les|du|zu|wird|werden|ist|sind|alte?[nrsm]?|ancien(?:ne)?s?|actuel(?:le)?s?)\b/g, ' ');
  return !/[a-z]{3,}/.test(rest);
}

/** Ce qu'une ligne dit du PROJET : son texte sans les éléments qui partent, et si l'équipement restant est existant. */
interface ProjectPart {
  /** Texte replié de ce qui reste (la ligne repliée telle quelle quand rien ne part). */
  f: string;
  /** Texte brut de ce qui reste (la ligne telle quelle quand rien ne part). */
  raw: string;
  /** Vrai si un équipement restant est dit existant (et non conservé). */
  existing: boolean;
}

/**
 * Sépare une ligne en morceaux et écarte ceux qui partent (« PAC air/eau, chaudière existante à démonter » → « PAC
 * air/eau » ; « Menuiseries à remplacer par double vitrage » → « double vitrage »). Un morceau qui n'est qu'une
 * qualification (« (Bestand) », « - démontage ») vaut pour le morceau précédent. Seul ce qui part est écarté : une
 * mention de vitrage ou un générateur neuf écrit sur la même ligne reste lu.
 */
function projectPart(text: string): ProjectPart {
  type Seg = { raw: string; f: string; removed: boolean; existing: boolean; kept: boolean };
  const segs: Seg[] = [];
  let replaced = false;
  let dropped = false;
  const pieces: string[] = [];
  for (const piece of text.split(CLAUSE_SPLIT)) {
    // Deux équipements liés (« PAC air/eau avec chaudière à démonter ») : un morceau chacun, chacun ses qualificatifs.
    const words = (piece ?? '').trim().split(/\s+/);
    let cur: string[] = [];
    for (const w of words) {
      if (LINK_WORD.test(fold(w)) && cur.length > 0) {
        pieces.push(cur.join(' '));
        cur = [];
      } else cur.push(w);
    }
    if (cur.length > 0) pieces.push(cur.join(' '));
  }
  for (const piece of pieces) {
    let raw = (piece ?? '').trim();
    if (!raw) continue;
    let f = fold(raw);
    const by = REPLACED_BY.exec(f);
    const de = by ? null : REPLACED_BY_DE.exec(f);
    if (by) {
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
    const seg: Seg = { raw, f, removed: q.removed, existing: q.existing && !kept, kept };
    const prev = segs[segs.length - 1];
    // « Nouvelle chaudière gaz, ancienne à déposer », « Neuer Gaskessel, alter wird entfernt » : le morceau nomme
    // l'ANCIEN élément, sous-entendu ; il part, sans rien ôter au morceau précédent (le nouveau).
    if (prev && qualifierOnly(f) && OLD_ONE.test(f)) {
      dropped = true;
      continue;
    }
    if (prev && qualifierOnly(f)) {
      // « Gaskessel (Bestand) », « Chaudière fioul - démontage », « Chaudière existante (conservée) ».
      prev.removed ||= seg.removed;
      prev.kept ||= kept;
      prev.existing = (prev.existing || EXISTING.test(f)) && !prev.kept;
      continue;
    }
    segs.push(seg);
  }
  const left = segs.filter((s) => !s.removed);
  const existing = left.some((s) => s.existing && !s.kept && equipmentOf(s.f).length > 0);
  if (!replaced && !dropped && left.length === segs.length) return { f: fold(text), raw: text, existing };
  return { f: left.map((s) => s.f).join(', '), raw: left.map((s) => s.raw).join(', '), existing };
}

/** Vues où un mot n'est pas un équipement dessiné (cartouche, tableau, légende, notes). */
const NOT_DRAWING: readonly string[] = ['title-block', 'table', 'legend', 'photo'];

/** Équipements écrits sur les plans et façades. `outside` : texte d'un plan hors de l'emprise du bâtiment. */
export function equipmentMentions(lines: readonly SheetLine[], views: readonly ReadView[]): ReadEquipment[] {
  const out: ReadEquipment[] = [];
  for (const l of lines) {
    if (fold(l.text).length > 60) continue; // une phrase de mentions générales n'est pas un équipement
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
    const f = fold(vent.map((v) => v.raw).join(' '));
    if (vent.some((v) => isExhaust(fold(v.raw))) || /abluft|extraction/.test(f)) ventilation = read<Ventilation>('exhaust', 0.6, ['equipment-text'], t(lang, 'read.equip.ventExhaust'));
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

/** Ventilation double flux écrite (« VMC DF », « double-flux », « KWL mit WRG », « Komfortlüftung »). */
const BALANCED = /double[- ]flux|\bvmc[ -]?df\b|\bkwl\b|kontrollierte wohnraumluftung|komfortluftung|warmeruckgewinnung|\bwrg\b|recuperat(?:eur|ion) de chaleur/;

/** Ventilation simple flux écrite (« Simple-flux », « VMC SF », « VMC hygroréglable »), jamais si « double flux » est écrit. */
function isExhaust(f: string): boolean {
  if (/simple[- ]flux|\bvmc[ -]?sf\b|vmc simple|ventilation (?:mecanique )?par extraction|extraction d'air|abluftanlage|abluftventilator/.test(f)) return true;
  return /vmc hygro/.test(f) && !BALANCED.test(f);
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
  if (NAME_MAKERS.test(f)) return (ventWord || NAME_MAKER_RANGES.test(f)) && modelAfter(f, NAME_MAKERS);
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
const FLOW_WORD = /\bq ?v?\b|\bdebit\b|luftmenge|volumenstrom|luftleistung|luftvolumen/;

/**
 * Débit d'air écrit sur une ligne (« VMC double flux, Q 450 m3/h », « Débit 150 m³/h », « Luftmenge 120 m³/h »), en
 * m³/h ; null sans unité de débit, sans mot de ventilation ni de débit, ou hors de 20 à 3000 m³/h.
 */
export function writtenAirFlow(text: string): number | null {
  const f = fold(text);
  const m = /(\d{2,4}(?:[.,]\d+)?)\s*(?:m\s*[3³]|m\^3|cbm)\s*\/\s*h\b/.exec(f);
  if (!m) return null;
  if (!(VENT_WORD.test(f) || FLOW_WORD.test(f))) return null;
  const value = Number(m[1]!.replace(',', '.'));
  return Number.isFinite(value) && value >= 20 && value <= 3000 ? value : null;
}

/** Vocabulaire replié, mots entiers ; une ligne peut porter plusieurs mentions (vitrage ET ventilation). */
const MENTIONS: { topic: ReadSystemMention['topic']; value: string; test: (f: string) => boolean }[] = [
  { topic: 'glazing', value: 'triple', test: (f) => /triple[- ]vitrage|vitrage triple|\btpl\.?[- ]?vitrage|dreifach|\b3-?fach\b|3-scheiben|dreischeiben/.test(f) },
  { topic: 'glazing', value: 'double', test: (f) => /double[- ]vitrage|vitrage double|\bdbl\.?[- ]?vitrage|vitrage dbl\b|zweifach|\b2-?fach\b|2-scheiben|zweischeiben|doppelverglasung/.test(f) },
  { topic: 'ventilation', value: 'exhaust', test: isExhaust },
  { topic: 'ventilation', value: 'windows', test: (f) => /ventilation naturelle|aeration naturelle|fensterluftung|freie luftung|naturliche luftung|manuelle luftung/.test(f) },
  { topic: 'ventilation', value: 'balanced-hr', test: (f) => BALANCED.test(f) && !isExhaust(f) },
  { topic: 'heating', value: 'heat-pump-ground', test: (f) => GROUND.test(f) || /sondes? geotherm/.test(f) },
  // Émission écrite : des radiateurs (à eau ; un radiateur électrique est un générateur, un sèche-serviettes rien).
  { topic: 'heating', value: 'radiators', test: (f) => /\bradiateurs?\b|heizkorper|\bradiatoren\b/.test(f) && !ELECTRIC_HEATING.test(f) && !TOWEL_HEATER.test(f) && !/radiateurs? (?:electriques?|elec\b)/.test(f) },
  { topic: 'heating', value: 'stove', test: (f) => /\bpoele\b|kaminofen|schwedenofen|kachelofen|holzofen|pellet-?ofen/.test(f) && !MAIN_HEATING.test(f) },
  { topic: 'hot-water', value: 'heat-pump-water-heater', test: (f) => HPWH.test(f) },
  { topic: 'hot-water', value: 'electric', test: (f) => ELECTRIC_WATER.test(f) && !GAS_WORD.test(f) },
];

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
    const at = lineCenter(l);
    const view = viewAt(views, l.page, at);
    if (view && NOT_PROJECT_TEXT.includes(view.kind)) continue;
    // Ce qui part (« Double vitrage à déposer », « Lüftungsgerät Abbruch ») ne dit rien du projet ; le reste de la
    // ligne, si (« Menuiseries à remplacer par double vitrage » : double vitrage).
    const part = projectPart(l.text);
    const p = part.f;
    if (p.length < 2) continue;
    const base = { raw: l.text.trim(), viewId: view?.id ?? null, page: l.page, at };
    for (const m of MENTIONS) if (m.test(p)) out.push({ topic: m.topic, value: m.value, ...base });
    const written = writtenGlazingValue(part.raw);
    if (written) out.push({ topic: 'glazing', value: written.kind, number: written.value, ...base });
    if (namesVentilationUnit(p)) out.push({ topic: 'ventilation', value: 'unit', ...base });
    const flow = writtenAirFlow(part.raw);
    if (flow !== null) out.push({ topic: 'ventilation', value: 'flow', number: flow, ...base });
  }
  return out;
}
