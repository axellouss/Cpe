/**
 * Hypothèses de construction neuve : ce que la planche en dit, et leur application au projet.
 *
 * Règle de l'utilisateur : pour un bâtiment NEUF, on part toujours d'un triple vitrage, d'une pompe à chaleur
 * air/eau qui fait aussi l'eau chaude avec un ballon dans le volume chauffé, et d'une ventilation double flux dont
 * l'appareil est choisi d'après le débit du logement (engine/ventilation) — SAUF si la planche dit autre chose.
 *
 *  - `analyzeNewBuild` : pour chaque hypothèse, ce que la planche écrit qui la CONTREDIT (la question est alors
 *    posée, avec ce que dit la planche comme proposition) ou qui la CONFIRME (la confiance monte, la source le dit).
 *  - `applyNewBuildAssumptions` : pose les hypothèses non contredites comme réponses PROPOSÉES (jamais confirmées),
 *    marquées `assumption: 'new-build'`, et ce que dit la planche pour celles qu'elle contredit.
 *  - `followNewBuildAssumptions` : tant que la ventilation est une hypothèse, son débit et son appareil suivent An.
 *
 * Rien n'est inventé : les valeurs de l'appareil viennent de engine/ventilation (certificat), celles des
 * menuiseries de engine/materials (valeurs d'usage d'un CPE réel). Fonctions pures.
 */
import { pointInPolygon } from '../core/geometry';
import type { ReadEquipment, ReadSystemMention, ReadView, SheetReading } from '../core/reading';
import type { BBox, BuildingModel, HeatGenerator, Lang, PlanSheet, Project, ProjectAnswers, ProposedAnswer, Sourced, Vec2, WindowType } from '../core/types';
import { formatNumber, registerMessages, t, type Dictionary } from '../i18n';
import { GENERATOR_KINDS, generatorOfEquipment, isElectricWaterHeater, namesUnitByCode, writtenHeatPumpType } from '../semantics/equipment';
import { fold } from '../semantics/labels';
import { deriveSheets } from './derive';
import { WINDOW_USAGE, WINDOW_USAGE_SOURCE } from './materials';
import { precalculatedUw, refreshedUw } from './uvalue';
import {
  AIR_VOLUME_HEIGHT,
  MIN_AIR_CHANGE,
  VENTILATION_HOURS_PER_DAY,
  designAirFlow,
  flowRangeOf,
  pickVentilationUnit,
  ventilationUnitName,
  ventilationUnitNamedIn,
  VENTILATION_UNITS,
  type VentilationUnit,
} from './ventilation';

const MESSAGES: Dictionary = {
  fr: {
    'newbuild.source': 'Hypothèse de construction neuve',
    'newbuild.source.partial': 'Hypothèse de construction neuve : la planche écrit {what}, sans dire {unsaid}',
    'newbuild.unsaid.glazing': 'le vitrage',
    'newbuild.unsaid.type': 'le type de pompe à chaleur',
    'newbuild.unsaid.generator': 'le générateur',
    'newbuild.unsaid.system': 'le système de ventilation',
    'newbuild.source.plan': 'Lu sur la planche : {what}',
    'newbuild.source.flow': 'Hypothèse de construction neuve : renouvellement d’air de {n} par heure × An {an} m² × {h} m',
    'newbuild.source.unit': 'Hypothèse de construction neuve : {unit}, plus petit appareil de la gamme proposée qui couvre {flow} m³/h ; valeurs : {source}',
    'newbuild.source.unitNamed': 'Appareil écrit sur la planche : {unit} ; valeurs : {source}',
    'newbuild.at': ' ({view})',
    'newbuild.contra.generator': 'La planche écrit « {raw} »{at} : {generator}, pas une pompe à chaleur air/eau.',
    'newbuild.contra.boiler': 'La planche écrit « {raw} »{at} : une chaudière, pas une pompe à chaleur.',
    'newbuild.contra.stove': 'La planche écrit « {raw} »{at}, et aucune pompe à chaleur : est-ce le chauffage principal ?',
    'newbuild.contra.electric': 'La planche écrit « {raw} »{at} : l’eau chaude vient d’un chauffe-eau électrique.',
    'newbuild.contra.hpwh': 'La planche écrit « {raw} »{at} : l’eau chaude vient d’un chauffe-eau thermodynamique.',
    'newbuild.contra.solar': 'La planche écrit « {raw} »{at} : des capteurs solaires thermiques.',
    'newbuild.contra.radiators': 'La planche écrit « {raw} »{at} : des radiateurs, pas un plancher chauffant.',
    'newbuild.contra.tankUnheated': 'Le ballon « {raw} » est dessiné dans un local non chauffé ({room}).',
    'newbuild.contra.tankOutside': 'Le ballon « {raw} » est dessiné hors du volume chauffé{at}.',
    'newbuild.contra.double': 'La planche écrit « {raw} »{at} : double vitrage, pas triple vitrage.',
    'newbuild.contra.single': 'La planche écrit « {raw} »{at} : simple vitrage, pas triple vitrage.',
    'newbuild.contra.denied.glazing': 'La planche écrit « {raw} »{at} : pas de triple vitrage.',
    'newbuild.contra.denied.generator': 'La planche écrit « {raw} »{at} : pas de pompe à chaleur.',
    'newbuild.contra.denied.emission': 'La planche écrit « {raw} »{at} : pas de plancher chauffant.',
    'newbuild.contra.denied.ventilation': 'La planche écrit « {raw} »{at} : pas la ventilation double flux avec récupération de chaleur.',
    'newbuild.contra.ug': 'La planche écrit « {raw} »{at} : Ug {value} W/(m²K).',
    'newbuild.contra.uw': 'La planche écrit « {raw} »{at} : Uw {value} W/(m²K).',
    'newbuild.contra.exhaust': 'La planche écrit « {raw} »{at} : ventilation simple flux (extraction), sans récupération de chaleur.',
    'newbuild.contra.windows': 'La planche écrit « {raw} »{at} : ventilation naturelle, par les fenêtres.',
    'newbuild.contra.unit': 'La planche nomme un autre appareil de ventilation : « {raw} »{at}.',
    'newbuild.contra.unitRange': 'La planche nomme « {raw} »{at}, dont la plage certifiée ne couvre pas {flow} m³/h.',
    'newbuild.contra.two': 'La planche écrit {list}{at} : deux générateurs de chaleur. Lequel chauffe le logement ?',
    'newbuild.contra.flow': 'La planche écrit « {raw} »{at} : un débit de {value} m³/h, pas les {flow} m³/h du dimensionnement.',
    'newbuild.list.and': ' et ',
    'newbuild.source.unitRange': 'Hypothèse de construction neuve : {unit}, plus petit appareil de la gamme proposée ; attention : {range} ; valeurs : {source}',
    'newbuild.source.unitNamedRange': 'Appareil écrit sur la planche : {unit} ; attention : {range} ; valeurs : {source}',
    'newbuild.source.unitChosen': 'Appareil choisi par vous : {unit} ; valeurs de son certificat : {source}',
    'newbuild.source.unitChosenRange': 'Appareil choisi par vous : {unit} ; attention : {range} ; valeurs de son certificat : {source}',
    'newbuild.range.below': '{flow} m³/h, sous la plage certifiée de {unit} ({min} à {max} m³/h)',
    'newbuild.range.above': '{flow} m³/h, au-dessus de la plage certifiée de {unit} ({min} à {max} m³/h)',
    'newbuild.range.warning': 'Débit hors de la plage de l’appareil : {range}. Ses valeurs ne valent que dans cette plage.',
    'newbuild.source.ugPlan': 'Lu sur la planche : « {raw} »',
    'newbuild.source.frameUsage': 'Valeur d’usage d’un cadre de fenêtre neuf, relevée dans un CPE LuxEeB-Tool — hypothèse à vérifier (le vitrage, lui, n’est pas un triple vitrage)',
    'newbuild.source.doorUsage': 'Valeur d’usage d’une porte neuve, relevée dans un CPE LuxEeB-Tool — hypothèse à vérifier',
    'doubt.heating.questionWater': 'Eau chaude : la planche dit autre chose. Chauffage : pompe à chaleur air/eau supposée. À confirmer ?',
    'doubt.heating.questionEmission': 'Émission : la planche écrit des radiateurs. Chauffage : pompe à chaleur air/eau supposée. À confirmer ?',
    'doubt.heating.questionEmissionDenied': 'Émission : la planche écarte le plancher chauffant, sans dire l’émission. Chauffage : pompe à chaleur air/eau supposée. À confirmer ?',
    'newbuild.confirm.mention': '« {raw} »{at}',
    'newbuild.confirm.tank': 'ballon « {raw} » dessiné dans le volume chauffé{room}',
    'newbuild.room': ' ({room})',
    'newbuild.unitSource.phi': 'certificat Passive House Institute (base des composants, consultée le 28.11.2026)',
    'doubt.newbuild.confirmed': 'Confirmé par la planche : {what}',
    'doubt.newbuild.partial': 'La planche écrit {what}, sans dire {unsaid} : hypothèse de construction neuve.',
    'doubt.newbuild.notWritten': 'Rien d’écrit sur la planche à ce sujet : hypothèse de construction neuve.',
    'doubt.newbuild.byUser': 'Tranché par vous ; vous pouvez encore le modifier.',
    'doubt.windows.questionConfirmed': 'Menuiseries — {review}. À modifier ?',
    'doubt.heating.questionConfirmed': 'Chauffage et eau chaude — {review}. À modifier ?',
    'doubt.ventilation.questionConfirmed': 'Ventilation — {review}. À modifier ?',
    'newbuild.review.all': 'toutes les valeurs confirmées par vous',
    'newbuild.review.kept': 'hypothèses gardées telles quelles',
    'newbuild.review.some': 'revu par vous : {n} valeur saisie, les autres restent des hypothèses',
    'newbuild.review.some.plural': 'revu par vous : {n} valeurs saisies, les autres restent des hypothèses',
    'doubt.windows.questionAssumed': 'Construction neuve : triple vitrage supposé ({count} types de fenêtres, valeurs d’usage). À modifier ?',
    'doubt.windows.questionAssumed.one': 'Construction neuve : triple vitrage supposé ({count} type de fenêtre, valeurs d’usage). À modifier ?',
    'doubt.windows.questionContradiction': 'Menuiseries ({count} types) : la planche ne dit pas triple vitrage. Quelles valeurs prendre ?',
    'doubt.windows.questionContradiction.one': 'Menuiseries ({count} type) : la planche ne dit pas triple vitrage. Quelles valeurs prendre ?',
    'doubt.windows.detail.fromPlan': 'Valeurs à prendre sur la planche ou chez le fabricant des menuiseries',
    'doubt.heating.questionAssumed': 'Construction neuve : pompe à chaleur air/eau supposée, qui fait aussi l’eau chaude. À modifier ?',
    'doubt.heating.detail.assumedWater': 'Eau chaude par la pompe à chaleur, ballon dans le volume chauffé',
    'doubt.heating.detail.assumedEmission': 'Émission : plancher chauffant 35/28 (proposition d’usage)',
    'doubt.ventilation.questionAssumed': 'Construction neuve : ventilation double flux supposée, {unit} pour {flow} m³/h. À modifier ?',
    'doubt.ventilation.detail.assumedUnit': '{unit} : {flow} m³/h pour An {an} m², {hours} h/j, rendement {recovery} %, {power} W/(m³/h)',
    'doubt.ventilation.detail.unitSource': 'Valeurs de l’appareil : {source}',
    'doubt.ventilation.detail.assumedAirtightness': 'Étanchéité : option « classe A+ ou A avec ventilation » (n50 = 0,6), sans mesure',
    'doubt.ventilation.detail.range': 'Débit du logement : {flow} m³/h, au-delà de la gamme proposée par défaut (jusqu’à {max} m³/h) : appareil à choisir',
  },
  de: {
    'newbuild.source': 'Annahme für einen Neubau',
    'newbuild.source.partial': 'Annahme für einen Neubau: Der Plan nennt {what}, ohne {unsaid} anzugeben',
    'newbuild.unsaid.glazing': 'die Verglasung',
    'newbuild.unsaid.type': 'die Art der Wärmepumpe',
    'newbuild.unsaid.generator': 'den Wärmeerzeuger',
    'newbuild.unsaid.system': 'das Lüftungssystem',
    'newbuild.source.plan': 'Im Plan gelesen: {what}',
    'newbuild.source.flow': 'Annahme für einen Neubau: Luftwechsel {n} pro Stunde × An {an} m² × {h} m',
    'newbuild.source.unit': 'Annahme für einen Neubau: {unit}, kleinstes Gerät der vorgeschlagenen Reihe für {flow} m³/h; Werte: {source}',
    'newbuild.source.unitNamed': 'Im Plan genanntes Gerät: {unit}; Werte: {source}',
    'newbuild.at': ' ({view})',
    'newbuild.contra.generator': 'Der Plan nennt „{raw}“{at}: {generator}, keine Luft-Wasser-Wärmepumpe.',
    'newbuild.contra.boiler': 'Der Plan nennt „{raw}“{at}: einen Heizkessel, keine Wärmepumpe.',
    'newbuild.contra.stove': 'Der Plan nennt „{raw}“{at} und keine Wärmepumpe: Ist das die Hauptheizung?',
    'newbuild.contra.electric': 'Der Plan nennt „{raw}“{at}: Warmwasser über einen Elektro-Warmwasserbereiter.',
    'newbuild.contra.hpwh': 'Der Plan nennt „{raw}“{at}: Warmwasser über eine Warmwasser-Wärmepumpe.',
    'newbuild.contra.solar': 'Der Plan nennt „{raw}“{at}: Solarthermie.',
    'newbuild.contra.radiators': 'Der Plan nennt „{raw}“{at}: Heizkörper, keine Fußbodenheizung.',
    'newbuild.contra.tankUnheated': 'Der Speicher „{raw}“ ist in einem unbeheizten Raum gezeichnet ({room}).',
    'newbuild.contra.tankOutside': 'Der Speicher „{raw}“ ist außerhalb des beheizten Volumens gezeichnet{at}.',
    'newbuild.contra.double': 'Der Plan nennt „{raw}“{at}: Zweifachverglasung, keine Dreifachverglasung.',
    'newbuild.contra.single': 'Der Plan nennt „{raw}“{at}: Einfachverglasung, keine Dreifachverglasung.',
    'newbuild.contra.denied.glazing': 'Der Plan nennt „{raw}“{at}: keine Dreifachverglasung.',
    'newbuild.contra.denied.generator': 'Der Plan nennt „{raw}“{at}: keine Wärmepumpe.',
    'newbuild.contra.denied.emission': 'Der Plan nennt „{raw}“{at}: keine Fußbodenheizung.',
    'newbuild.contra.denied.ventilation': 'Der Plan nennt „{raw}“{at}: keine Lüftung mit Zu- und Abluft und Wärmerückgewinnung.',
    'newbuild.contra.ug': 'Der Plan nennt „{raw}“{at}: Ug {value} W/(m²K).',
    'newbuild.contra.uw': 'Der Plan nennt „{raw}“{at}: Uw {value} W/(m²K).',
    'newbuild.contra.exhaust': 'Der Plan nennt „{raw}“{at}: Abluftanlage ohne Wärmerückgewinnung.',
    'newbuild.contra.windows': 'Der Plan nennt „{raw}“{at}: Fensterlüftung, keine Lüftungsanlage.',
    'newbuild.contra.unit': 'Der Plan nennt ein anderes Lüftungsgerät: „{raw}“{at}.',
    'newbuild.contra.unitRange': 'Der Plan nennt „{raw}“{at}; sein zertifizierter Bereich deckt {flow} m³/h nicht ab.',
    'newbuild.contra.two': 'Der Plan nennt {list}{at}: zwei Wärmeerzeuger. Welcher beheizt die Wohnung?',
    'newbuild.contra.flow': 'Der Plan nennt „{raw}“{at}: {value} m³/h, nicht die {flow} m³/h der Auslegung.',
    'newbuild.list.and': ' und ',
    'newbuild.source.unitRange': 'Annahme für einen Neubau: {unit}, kleinstes Gerät der vorgeschlagenen Reihe; Achtung: {range}; Werte: {source}',
    'newbuild.source.unitNamedRange': 'Im Plan genanntes Gerät: {unit}; Achtung: {range}; Werte: {source}',
    'newbuild.source.unitChosen': 'Von Ihnen gewähltes Gerät: {unit}; Werte aus seinem Zertifikat: {source}',
    'newbuild.source.unitChosenRange': 'Von Ihnen gewähltes Gerät: {unit}; Achtung: {range}; Werte aus seinem Zertifikat: {source}',
    'newbuild.range.below': '{flow} m³/h, unter dem zertifizierten Bereich von {unit} ({min} bis {max} m³/h)',
    'newbuild.range.above': '{flow} m³/h, über dem zertifizierten Bereich von {unit} ({min} bis {max} m³/h)',
    'newbuild.range.warning': 'Volumenstrom außerhalb des Gerätebereichs: {range}. Seine Werte gelten nur in diesem Bereich.',
    'newbuild.source.ugPlan': 'Im Plan gelesen: „{raw}“',
    'newbuild.source.frameUsage': 'Erfahrungswert eines neuen Fensterrahmens aus einem LuxEeB-Tool-Pass — Annahme, bitte prüfen (die Verglasung ist keine Dreifachverglasung)',
    'newbuild.source.doorUsage': 'Erfahrungswert einer neuen Tür aus einem LuxEeB-Tool-Pass — Annahme, bitte prüfen',
    'doubt.heating.questionWater': 'Warmwasser: Der Plan sagt etwas anderes. Heizung: Luft-Wasser-Wärmepumpe angenommen. Bestätigen?',
    'doubt.heating.questionEmission': 'Übergabe: Der Plan nennt Heizkörper. Heizung: Luft-Wasser-Wärmepumpe angenommen. Bestätigen?',
    'doubt.heating.questionEmissionDenied': 'Übergabe: Der Plan schließt die Fußbodenheizung aus, ohne die Übergabe zu nennen. Heizung: Luft-Wasser-Wärmepumpe angenommen. Bestätigen?',
    'newbuild.confirm.mention': '„{raw}“{at}',
    'newbuild.confirm.tank': 'Speicher „{raw}“ im beheizten Volumen gezeichnet{room}',
    'newbuild.room': ' ({room})',
    'newbuild.unitSource.phi': 'Zertifikat des Passive House Institute (Komponentendatenbank, abgerufen am 28.11.2026)',
    'doubt.newbuild.confirmed': 'Vom Plan bestätigt: {what}',
    'doubt.newbuild.partial': 'Der Plan nennt {what}, ohne {unsaid} anzugeben: Annahme für einen Neubau.',
    'doubt.newbuild.notWritten': 'Der Plan sagt dazu nichts: Annahme für einen Neubau.',
    'doubt.newbuild.byUser': 'Von Ihnen festgelegt; weiterhin änderbar.',
    'doubt.windows.questionConfirmed': 'Fenster — {review}. Ändern?',
    'doubt.heating.questionConfirmed': 'Heizung und Warmwasser — {review}. Ändern?',
    'doubt.ventilation.questionConfirmed': 'Lüftung — {review}. Ändern?',
    'newbuild.review.all': 'alle Werte von Ihnen bestätigt',
    'newbuild.review.kept': 'Annahmen unverändert übernommen',
    'newbuild.review.some': 'von Ihnen geprüft: {n} Wert eingegeben, die übrigen bleiben Annahmen',
    'newbuild.review.some.plural': 'von Ihnen geprüft: {n} Werte eingegeben, die übrigen bleiben Annahmen',
    'doubt.windows.questionAssumed': 'Neubau: Dreifachverglasung angenommen ({count} Fenstertypen, Erfahrungswerte). Ändern?',
    'doubt.windows.questionAssumed.one': 'Neubau: Dreifachverglasung angenommen ({count} Fenstertyp, Erfahrungswerte). Ändern?',
    'doubt.windows.questionContradiction': 'Fenster ({count} Typen): Der Plan nennt keine Dreifachverglasung. Welche Werte?',
    'doubt.windows.questionContradiction.one': 'Fenster ({count} Typ): Der Plan nennt keine Dreifachverglasung. Welche Werte?',
    'doubt.windows.detail.fromPlan': 'Werte aus dem Plan oder vom Fensterhersteller übernehmen',
    'doubt.heating.questionAssumed': 'Neubau: Luft-Wasser-Wärmepumpe angenommen, die auch das Warmwasser bereitet. Ändern?',
    'doubt.heating.detail.assumedWater': 'Warmwasser über die Wärmepumpe, Speicher im beheizten Volumen',
    'doubt.heating.detail.assumedEmission': 'Übergabe: Fußbodenheizung 35/28 (üblicher Vorschlag)',
    'doubt.ventilation.questionAssumed': 'Neubau: Lüftungsanlage mit Wärmerückgewinnung angenommen, {unit} für {flow} m³/h. Ändern?',
    'doubt.ventilation.detail.assumedUnit': '{unit}: {flow} m³/h für An {an} m², {hours} h/d, WRG {recovery} %, {power} W/(m³/h)',
    'doubt.ventilation.detail.unitSource': 'Gerätewerte: {source}',
    'doubt.ventilation.detail.assumedAirtightness': 'Luftdichtheit: Option „Klasse A+ oder A mit Lüftung“ (n50 = 0,6), ohne Messung',
    'doubt.ventilation.detail.range': 'Volumenstrom der Wohnung: {flow} m³/h, über der vorgeschlagenen Gerätereihe (bis {max} m³/h): Gerät wählen',
  },
};
registerMessages(MESSAGES);

export type NewBuildId = 'windows' | 'heating' | 'ventilation';
export const NEW_BUILD_IDS: readonly NewBuildId[] = ['windows', 'heating', 'ventilation'];

/** Marque des réponses posées par la règle de construction neuve. */
export const NEW_BUILD_MARK = 'new-build' as const;

export interface NewBuildWhere {
  page: number;
  box: BBox;
  sheetId?: string | null;
}

export interface NewBuildFinding {
  /** Ce que la planche écrit qui contredit l'hypothèse (phrases courtes) ; null : rien ne la contredit. */
  contradiction: string | null;
  /**
   * Ce qui la confirme (texte court cité dans la source) et sa confiance ; null : rien. `written` : la planche écrit la
   * valeur supposée elle-même (elle est lue). Sinon `unsaid` dit ce que la mention ne dit PAS, et qui reste supposé
   * (règle P10 : « VMC » ne dit pas le système, « PAC » pas le type) ; la source ne dit jamais plus que la planche.
   */
  confirmation: { what: string; confidence: number; written?: true; unsaid?: NewBuildUnsaid } | null;
  /** Ce que dit la planche, proposé à la place de l'hypothèse quand elle la contredit. */
  plan: Partial<ProjectAnswers>;
  /** Endroit de la mention qui contredit (sinon qui confirme). */
  where: NewBuildWhere | null;
  /** Appareil de ventilation nommé sur la planche et présent dans la gamme proposée. */
  unit?: VentilationUnit;
  /**
   * Chauffage : 'hot-water' quand la contradiction ne porte QUE sur l'eau chaude ou le ballon (chauffe-eau électrique,
   * ballon hors du volume chauffé) ; le générateur et l'émission gardent alors leur hypothèse. Absent : tout.
   */
  scope?: 'hot-water';
  /** Chauffage : l'émission écrite (radiateurs) contredit le plancher chauffant 35/28 supposé. */
  emission?: true;
  /**
   * Ce que la planche contredit réellement. Chauffage : le générateur, l'émission (plancher chauffant 35/28), l'eau
   * chaude par la pompe à chaleur, le ballon dans le volume chauffé. Ventilation : le système (simple flux, naturelle),
   * l'appareil, le débit. La carte ne nie que cela.
   */
  contradicted?: ContradictedPart[];
  /** Chauffage : deux générateurs DIFFÉRENTS écrits (« PAC » et « Chaudière gaz ») ; aucun n'est retenu tant qu'il n'est pas tranché. */
  twoGenerators?: true;
  /** Chauffage : la pompe à chaleur air/eau est ÉCRITE (« PAC air/eau, radiateurs ») alors qu'une autre partie est contredite. */
  generatorWritten?: { what: string; confidence: number };
  /** Chauffage : la planche NIE le plancher chauffant supposé (« Keine Fußbodenheizung ») sans dire l'émission : rien n'est retenu. */
  emissionDenied?: true;
  /** Ventilation : la planche NIE la double flux avec récupération supposée sans dire le système : rien n'est retenu. */
  systemDenied?: true;
  /** Chauffage : la planche NIE la pompe à chaleur supposée (« Keine Wärmepumpe ») sans dire le générateur : rien n'est retenu. */
  generatorDenied?: true;
  /** Ventilation : débit écrit sur la planche (m³/h) et la ligne qui le porte ; c'est le débit, lu. */
  writtenFlow?: { value: number; raw: string };
  /**
   * Ventilation : la double flux est ÉCRITE (« double flux », « WRG », appareil double flux de la gamme nommé) ; sans
   * elle, le système reste une hypothèse même quand la question est posée (débit hors plage, autre appareil).
   */
  systemWritten?: { what: string };
  /** Chauffage : le plancher chauffant est ÉCRIT (« Plancher chauffant », « Fußbodenheizung ») : l'émission supposée est lue. */
  emissionWritten?: { what: string };
  /** Menuiseries : valeurs chiffrées écrites sur la planche (Ug, Uw en W/(m²K)) et la ligne qui les porte. */
  written?: { ug?: { value: number; raw: string }; uw?: { value: number; raw: string } };
}

export type NewBuildFindings = Record<NewBuildId, NewBuildFinding>;

/** Ce qu'une mention qui confirme une hypothèse ne dit pas : le vitrage, le type de pompe à chaleur, le générateur, le système. */
export type NewBuildUnsaid = 'glazing' | 'type' | 'generator' | 'system';

/** Phrase honnête d'une confirmation partielle (« la planche écrit « VMC », sans dire le système de ventilation »). */
export function partialConfirmationText(key: 'newbuild.source.partial' | 'doubt.newbuild.partial', c: { what: string; unsaid?: NewBuildUnsaid }, lang: Lang): string {
  return t(lang, key, { what: c.what, unsaid: t(lang, `newbuild.unsaid.${c.unsaid ?? 'generator'}`) });
}

/** Parties de l'hypothèse de chauffage qu'une mention écrite peut contredire. */
export type HeatingPart = 'generator' | 'emission' | 'hot-water' | 'tank';
/** Parties de l'hypothèse de ventilation qu'une mention écrite peut contredire. */
export type VentilationPart = 'system' | 'unit' | 'flow';
export type ContradictedPart = HeatingPart | VentilationPart;

/** Champs de chaque hypothèse ; le premier dit si l'hypothèse est appliquée. */
export const NEW_BUILD_FIELDS: Readonly<Record<NewBuildId, readonly (keyof ProjectAnswers)[]>> = {
  windows: ['windowGeneration'],
  heating: ['heatGenerator', 'heatEmission', 'emissionTemps', 'hotWater', 'hotWaterStorageInside'],
  ventilation: ['ventilation', 'ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower', 'airtightness'],
};

/**
 * Seuils de RECONNAISSANCE (W/(m²K)) d'une valeur écrite compatible avec un triple vitrage — pas des valeurs
 * réglementaires, et jamais posés dans le CPE : seule la valeur écrite l'est. Ordres de grandeur courants : un
 * triple vitrage a un Ug d'environ 0,5 à 0,8 ; le meilleur double vitrage (argon, couche basse émissivité) ne descend
 * guère sous 1,0 ; une fenêtre à triple vitrage a un Uw d'environ 0,7 à 1,0 (jusque vers 1,3 avec un cadre
 * métallique), une fenêtre à double vitrage rarement moins de 1,1. Seuls : Ug ≤ 0,8 et Uw ≤ 0,9, que n'atteint pas
 * un double vitrage ; avec « triple vitrage » écrit, Ug ≤ 1,0 et Uw ≤ 1,3. Au-delà, ou dans la zone où un bon double
 * vitrage est possible, la question est posée (on ne tranche pas un doute).
 */
const GLAZING_COMPATIBLE = {
  ug: { alone: 0.8, withTriple: 1.0 },
  uw: { alone: 0.9, withTriple: 1.3 },
} as const;

const HPWH = /chauffe[- ]eau thermodynamique|ballon thermodynamique|warmwasser-?warmepumpe|brauchwasser-?warmepumpe/;
const ELECTRIC_TANK = /electrique|elektro|durchlauf/;

const empty = (): NewBuildFinding => ({ contradiction: null, confirmation: null, plan: {}, where: null });

function boxAt(p: Vec2, page: number): NewBuildWhere {
  return { page, box: { minX: p.x - 24, minY: p.y - 24, maxX: p.x + 24, maxY: p.y + 24 } };
}

/** « (PLAN REZ-DE-CHAUSSÉE) » : la vue où la mention est écrite, quand elle a un titre. */
function atText(views: readonly ReadView[], viewId: string | null, lang: Lang): string {
  const v = viewId ? views.find((x) => x.id === viewId) : undefined;
  const title = v?.title?.trim();
  return title ? t(lang, 'newbuild.at', { view: title }) : '';
}

/**
 * Appareil de la gamme écrit sur une ligne : nom de gamme et modèle (« ComfoAir Q 450 »), ou fabricant et code du
 * modèle (« Zehnder Q350 »).
 */
export function unitInText(text: string): VentilationUnit | null {
  // La même règle que pour un nom saisi, sauf le code seul : sur une planche, « Q350 » seul n'est pas un appareil ;
  // avec un mot de ventilation (« VMC Q350 », « KWL Q450 », « Lüftungsgerät Q-450 »), si, sauf si un autre
  // fabricant est nommé (« VMC Brink Q350 »).
  const named = ventilationUnitNamedIn(text, { bareCode: false });
  if (named) return named;
  // Même règle que la lecture (semantics/equipment `namesUnitByCode`) : un mot de ventilation, un code, aucun autre fabricant.
  return namesUnitByCode(text) ? ventilationUnitNamedIn(text, { bareCode: false, codeWithWord: true }) : null;
}

/** Source des valeurs d'un appareil, dans la langue demandée (la gamme la note en français). */
export function unitSourceText(unit: VentilationUnit, lang: Lang): string {
  if (lang === 'de' && unit.source.startsWith('certificat Passive House Institute')) return t(lang, 'newbuild.unitSource.phi');
  return unit.source;
}

/**
 * Appareil de la gamme d'une désignation enregistrée dans `answers.ventilationUnit`.
 *
 * CONVENTION (moteur, interface, dossier, fichier de projet) : `answers.ventilationUnit` porte le NOM AFFICHÉ de
 * l'appareil (« Zehnder ComfoAir Q350 »), ou le nom libre d'un autre appareil tel que l'expert l'a écrit. C'est ce
 * que le dossier montre et ce que l'expert reporte dans LuxEeB-Tool. Pour rouvrir un projet écrit autrement, la
 * lecture accepte aussi toute autre forme d'un nom de la gamme (identifiant, modèle sans le fabricant, « Zehnder Q 350 »,
 * « Q350 » seul, casse, accents, traits d'union : engine/ventilation `ventilationUnitNamedIn`, la règle unique que
 * suivent aussi les exports). null : autre appareil (hors de la gamme) ou rien.
 */
export function ventilationUnitByName(name: string | null | undefined): VentilationUnit | null {
  return ventilationUnitNamedIn(name);
}

/**
 * Ce que la planche dit de chaque hypothèse. `flow` : débit de dimensionnement du logement (m³/h), pour juger un
 * appareil nommé. Sans lecture : rien (ni contradiction ni confirmation).
 */
/**
 * Vrai si la planche écarte le plancher chauffant sans écrire d'autre émission (« Pas de plancher chauffant », « Keine
 * Fußbodenheizung ») : il n'est alors ni supposé ni proposé, même avec une pompe à chaleur (règle P11 bis).
 */
export function deniesFloorHeating(reading: SheetReading | undefined): boolean {
  const m = reading?.systemMentions ?? [];
  return m.some((x) => x.topic === 'heating' && x.value === 'emission-denied') && !m.some((x) => x.topic === 'heating' && (x.value === 'radiators' || x.value === 'floor-heating'));
}

export function analyzeNewBuild(reading: SheetReading | undefined, sheets: readonly PlanSheet[], lang: Lang, flow = 0): NewBuildFindings {
  const out: NewBuildFindings = { windows: empty(), heating: empty(), ventilation: empty() };
  if (!reading) return out;
  const views = reading.views ?? [];
  // Un équipement EXISTANT (« Chaudière existante », « Kessel Bestand ») n'est pas celui d'un projet neuf.
  const eq = (reading.equipment ?? []).filter((e) => e.existing !== true);
  const writtenGenerators = (reading.equipment ?? []).some((e) => GENERATOR_KINDS.includes(e.kind));
  const mentions: readonly ReadSystemMention[] = reading.systemMentions ?? [];
  const at = (m: { viewId: string | null }): string => atText(views, m.viewId, lang);
  const where = (m: { at: Vec2; page: number }): NewBuildWhere => boxAt(m.at, m.page);
  const of = (topic: ReadSystemMention['topic'], value: string): ReadSystemMention[] => mentions.filter((m) => m.topic === topic && m.value === value);

  // ── Menuiseries ──
  {
    const f = out.windows;
    const reasons: string[] = [];
    let first: ReadSystemMention | null = null;
    for (const m of of('glazing', 'double')) {
      reasons.push(t(lang, 'newbuild.contra.double', { raw: m.raw, at: at(m) }));
      first ??= m;
      f.plan.windowGeneration = 'double-lowe';
    }
    for (const m of of('glazing', 'single')) {
      reasons.push(t(lang, 'newbuild.contra.single', { raw: m.raw, at: at(m) }));
      first ??= m;
      f.plan.windowGeneration ??= 'single';
    }
    // « Pas de triple vitrage », « Keine Dreifachverglasung » : l'hypothèse est niée, rien n'est lu à sa place.
    for (const m of of('glazing', 'denied')) {
      reasons.push(t(lang, 'newbuild.contra.denied.glazing', { raw: m.raw, at: at(m) }));
      first ??= m;
    }
    const triples = of('glazing', 'triple');
    for (const m of mentions.filter((x) => x.topic === 'glazing' && (x.value === 'ug' || x.value === 'uw') && x.number !== undefined)) {
      // Une valeur écrite est la valeur, lue. Elle ne contredit le triple vitrage que si elle en sort manifestement
      // (seuils de reconnaissance : GLAZING_COMPATIBLE) ; « Triple vitrage Uw 0,80 » le confirme.
      const kind = m.value as 'ug' | 'uw';
      f.written ??= {};
      f.written[kind] ??= { value: m.number!, raw: m.raw };
      const withTriple = triples.some((x) => x.raw === m.raw) || (triples.length > 0 && of('glazing', 'double').length === 0);
      if (m.number! <= GLAZING_COMPATIBLE[kind][withTriple ? 'withTriple' : 'alone']) continue;
      reasons.push(t(lang, m.value === 'ug' ? 'newbuild.contra.ug' : 'newbuild.contra.uw', { raw: m.raw, at: at(m), value: formatNumber(m.number!, 2) }));
      first ??= m;
    }
    if (reasons.length > 0) {
      f.contradiction = [...new Set(reasons)].join(' ');
      f.where = where(first!);
    } else {
      const ok = [...triples, ...mentions.filter((x) => x.topic === 'glazing' && (x.value === 'ug' || x.value === 'uw') && x.number !== undefined)];
      const m = ok[0];
      if (m) {
        // « Triple vitrage » écrit : la génération des fenêtres est LUE (un Ug ou un Uw seul la rend seulement probable).
        f.confirmation = { what: t(lang, 'newbuild.confirm.mention', { raw: m.raw, at: at(m) }), confidence: 0.7, ...(triples.length > 0 ? { written: true as const } : { unsaid: 'glazing' as const }) };
        f.where = where(m);
      }
    }
  }

  // ── Chauffage et eau chaude ──
  {
    const f = out.heating;
    const reasons: string[] = [];
    let first: { at: Vec2; page: number } | null = null;
    const pumps = eq.filter((e) => e.kind === 'heat-pump' && !HPWH.test(fold(e.raw)));
    const gen = reading.systems?.heatGenerator ?? null;
    const generatorName = (g: HeatGenerator): string => {
      const named = t(lang, `doubt.generator.${g}`);
      return named.startsWith('doubt.') ? g : named;
    };
    // Ce que la planche écrit des générateurs : pompes à chaleur (air/eau, sol/eau, sans type) et autres générateurs.
    type Claim = { generator: HeatGenerator | null; raw: string; m: { at: Vec2; page: number; viewId: string | null } };
    const pumpType = (e: ReadEquipment): HeatGenerator | null => e.generator ?? writtenHeatPumpType(e.raw); // le type ÉCRIT, par le vocabulaire (« console » n'est pas « sole »)
    const compatible = pumps.filter((e) => pumpType(e) !== 'heat-pump-ground'); // air/eau ou sans type : l'hypothèse tient
    const airPump = pumps.find((e) => pumpType(e) === 'heat-pump-air');
    const claims: Claim[] = [];
    const ground = pumps.find((e) => pumpType(e) === 'heat-pump-ground') ?? of('heating', 'heat-pump-ground')[0];
    if (ground) claims.push({ generator: 'heat-pump-ground', raw: ground.raw, m: ground });
    for (const e of eq) {
      if (e.kind === 'heat-pump' || !GENERATOR_KINDS.includes(e.kind)) continue;
      const g = generatorOfEquipment(e);
      if (!claims.some((c) => c.generator === g && (g !== null || c.raw === e.raw))) claims.push({ generator: g, raw: e.raw, m: e });
    }
    // « Chaudière » sans combustible à côté de « Chaudière gaz » : la même chaudière.
    if (claims.some((c) => c.generator !== null && c.generator !== 'heat-pump-ground')) for (let i = claims.length - 1; i >= 0; i--) if (claims[i]!.generator === null) claims.splice(i, 1);
    // Lecture sans équipements (texte non classé) : la proposition de la lecture vaut mention.
    if (claims.length === 0 && !writtenGenerators && gen && gen.value !== 'heat-pump-air' && !gen.value.startsWith('heat-pump')) claims.push({ generator: gen.value, raw: '', m: { at: { x: 0, y: 0 }, page: 0, viewId: null } });
    // Deux générateurs DIFFÉRENTS écrits (une pompe à chaleur air/eau et une chaudière, ou deux chaudières) : un vrai
    // doute, rien n'est proposé ; une pompe à chaleur sans type avec des sondes, c'est une pompe sol/eau.
    const two = claims.length >= 2 || (claims.length === 1 && (airPump !== undefined || (compatible.length > 0 && claims[0]!.generator !== 'heat-pump-ground')));
    if (two) {
      const quoted = [...new Set([...compatible.map((e) => e.raw.trim()), ...claims.map((c) => c.raw.trim())].filter(Boolean))].slice(0, 3);
      const q = (s: string): string => (lang === 'de' ? `„${s}“` : `« ${s} »`);
      const list = quoted.map(q).join(t(lang, 'newbuild.list.and'));
      const where0 = compatible[0] ?? claims[0]!.m;
      reasons.push(t(lang, 'newbuild.contra.two', { list, at: at(where0) }));
      f.twoGenerators = true;
      first = where0;
    } else if (claims.length === 1) {
      const c = claims[0]!;
      reasons.push(
        c.generator === null
          ? t(lang, 'newbuild.contra.boiler', { raw: c.raw, at: at(c.m) })
          : t(lang, 'newbuild.contra.generator', { raw: c.raw, at: c.raw ? at(c.m) : '', generator: generatorName(c.generator) }),
      );
      if (c.generator) f.plan.heatGenerator = c.generator;
      if (c.raw) first = c.m;
    } else if (pumps.length === 0) {
      const stove = of('heating', 'stove')[0];
      if (stove) {
        reasons.push(t(lang, 'newbuild.contra.stove', { raw: stove.raw, at: at(stove) }));
        first = stove;
      }
    }
    // « Pas de PAC », « Keine Wärmepumpe » : la pompe à chaleur supposée est niée, aucun générateur n'est retenu.
    const noPump = of('heating', 'generator-denied')[0];
    if (noPump && reasons.length === 0) {
      reasons.push(t(lang, 'newbuild.contra.denied.generator', { raw: noPump.raw, at: at(noPump) }));
      f.generatorDenied = true;
      first = noPump;
    }
    // Jusqu'ici : le générateur. Ce qui suit ne porte que sur l'émission, l'eau chaude et le ballon.
    const generatorContradicted = reasons.length > 0;
    const parts = new Set<HeatingPart>(generatorContradicted ? ['generator'] : []);
    // Émission écrite (« Radiateurs », « Heizkörper 55/45 ») : le plancher chauffant 35/28 supposé est contredit ; le
    // régime écrit à côté est lu.
    const radiators = of('heating', 'radiators')[0];
    const floor = of('heating', 'floor-heating')[0];
    if (floor && !radiators) f.emissionWritten = { what: t(lang, 'newbuild.confirm.mention', { raw: floor.raw, at: at(floor) }) };
    if (radiators) {
      reasons.push(t(lang, 'newbuild.contra.radiators', { raw: radiators.raw, at: at(radiators) }));
      f.plan.heatEmission = 'radiators';
      const temps = /\b(\d{2})\s*\/\s*(\d{2})\b/.exec(radiators.raw);
      if (temps && ['35/28', '55/45'].includes(`${temps[1]}/${temps[2]}`)) f.plan.emissionTemps = `${temps[1]}/${temps[2]}`;
      f.emission = true;
      parts.add('emission');
      first ??= radiators;
    }
    // « Pas de plancher chauffant », « Keine Fußbodenheizung » : l'émission supposée est niée, aucune n'est retenue.
    const noFloor = of('heating', 'emission-denied')[0];
    if (noFloor && !radiators && !floor) {
      reasons.push(t(lang, 'newbuild.contra.denied.emission', { raw: noFloor.raw, at: at(noFloor) }));
      f.emission = true;
      f.emissionDenied = true;
      parts.add('emission');
      first ??= noFloor;
    }
    // Eau chaude : chauffe-eau séparé ou capteurs solaires écrits.
    const electric = of('hot-water', 'electric')[0];
    const hpwh = of('hot-water', 'heat-pump-water-heater')[0];
    if (electric) {
      reasons.push(t(lang, 'newbuild.contra.electric', { raw: electric.raw, at: at(electric) }));
      f.plan.hotWater = 'separate-electric';
      parts.add('hot-water');
      first ??= electric;
    } else if (hpwh) {
      reasons.push(t(lang, 'newbuild.contra.hpwh', { raw: hpwh.raw, at: at(hpwh) }));
      f.plan.hotWater = 'separate-heat-pump';
      parts.add('hot-water');
      first ??= hpwh;
    }
    const solar = eq.find((x) => x.kind === 'solar-thermal');
    if (solar) {
      reasons.push(t(lang, 'newbuild.contra.solar', { raw: solar.raw, at: at(solar) }));
      parts.add('hot-water');
      first ??= solar;
    }
    // Ballon : sa place face au contour chauffé et aux locaux non chauffés de la feuille où il est dessiné.
    const tanks = eq.filter((x) => x.kind === 'hot-water-tank' && !ELECTRIC_TANK.test(fold(x.raw)) && !isElectricWaterHeater(x.raw) && !HPWH.test(fold(x.raw)));
    const placed = tanks.map((e) => ({ e, place: tankPlace(e, views, sheets) }));
    const inside = placed.find((p) => p.place.kind === 'inside');
    const outside = placed.find((p) => p.place.kind !== 'inside' && p.place.kind !== 'unknown');
    if (!inside && outside) {
      const { e, place } = outside;
      reasons.push(
        place.kind === 'unheated-room'
          ? t(lang, 'newbuild.contra.tankUnheated', { raw: e.raw, room: place.room })
          : t(lang, 'newbuild.contra.tankOutside', { raw: e.raw, at: at(e) }),
      );
      f.plan.hotWaterStorageInside = false;
      parts.add('tank');
      first ??= e;
    }
    if (reasons.length > 0) {
      f.contradiction = reasons.join(' ');
      f.contradicted = [...parts];
      if (!generatorContradicted) f.scope = 'hot-water';
      if (first) f.where = where(first);
      // Seule l'émission, l'eau chaude ou le ballon sont contredits : une pompe à chaleur air/eau ÉCRITE reste lue.
      const typed = generatorContradicted ? undefined : pumps.find((e) => pumpType(e) === 'heat-pump-air');
      if (typed && gen?.value === 'heat-pump-air') f.generatorWritten = { what: t(lang, 'newbuild.confirm.mention', { raw: typed.raw, at: at(typed) }), confidence: gen.confidence };
    } else {
      const parts: string[] = [];
      let confidence = 0;
      const pump = pumps[0];
      // Pompe à chaleur air/eau ÉCRITE (« PAC air/eau », « Luft-Wasser-WP ») : le générateur est lu ; « PAC » seul, ou
      // dessinée dehors, ne dit pas « air/eau » : il reste une hypothèse, confirmée en partie.
      let written = false;
      if (pump && gen?.value === 'heat-pump-air') {
        const typed = pumps.find((e) => pumpType(e) === 'heat-pump-air');
        const cited = typed ?? pump;
        parts.push(t(lang, 'newbuild.confirm.mention', { raw: cited.raw, at: at(cited) }));
        confidence = gen.confidence;
        written = typed !== undefined;
        f.where = where(cited);
      }
      if (inside) {
        parts.push(t(lang, 'newbuild.confirm.tank', { raw: inside.e.raw, room: inside.place.room ? t(lang, 'newbuild.room', { room: inside.place.room }) : '' }));
        if (!f.where) f.where = where(inside.e);
      }
      if (parts.length > 0) f.confirmation = { what: parts.join(' ; '), confidence, ...(written ? { written: true as const } : { unsaid: pump && gen?.value === 'heat-pump-air' ? ('type' as const) : ('generator' as const) }) };
    }
  }

  // ── Ventilation ──
  {
    const f = out.ventilation;
    const reasons: string[] = [];
    const parts = new Set<VentilationPart>();
    let first: ReadSystemMention | null = null;
    for (const value of ['exhaust', 'windows'] as const) {
      const m = of('ventilation', value)[0];
      if (!m || f.plan.ventilation) continue;
      reasons.push(t(lang, value === 'exhaust' ? 'newbuild.contra.exhaust' : 'newbuild.contra.windows', { raw: m.raw, at: at(m) }));
      f.plan.ventilation = value;
      parts.add('system');
      first ??= m;
    }
    const sys = reading.systems?.ventilation ?? null;
    if (!f.plan.ventilation && sys && sys.value !== 'balanced-hr') {
      const e = eq.find((x) => x.kind === 'ventilation-unit');
      reasons.push(t(lang, 'newbuild.contra.exhaust', { raw: e?.raw ?? '', at: e ? at(e) : '' }));
      f.plan.ventilation = sys.value;
      parts.add('system');
    }
    // « Sans VMC », « Keine KWL », « VMC double flux sans récupération de chaleur », « Zu- und Abluftanlage ohne WRG » :
    // la double flux avec récupération supposée est niée, sans que la planche dise le système ; rien n'est retenu.
    const denied = of('ventilation', 'denied')[0];
    if (denied && !f.plan.ventilation) {
      reasons.push(t(lang, 'newbuild.contra.denied.ventilation', { raw: denied.raw, at: at(denied) }));
      parts.add('system');
      f.systemDenied = true;
      first ??= denied;
    }
    // Un code seul (« Ventilation Q 120 ») qui n'est celui d'aucun appareil de la gamme ne dit ni un appareil ni un
    // débit sûrs : rien n'est lu (règle P8, mention secondaire).
    const named = of('ventilation', 'unit').find((m) => unitInText(m.raw) !== null || !namesUnitByCode(m.raw) || knownCode(m.raw));
    if (!f.plan.ventilation && named && !f.systemDenied) {
      const unit = unitInText(named.raw);
      // Un appareil DE LA GAMME nommé sur la planche est retenu, lu, avec les valeurs de son certificat (hypothèses),
      // même plus grand que le dimensionnement ; la question n'est posée que si le débit sort de sa plage.
      if (unit) f.unit = unit;
      // Un appareil double flux DE LA GAMME nommé : le système de ventilation est lu (règle P6).
      if (unit) f.systemWritten = { what: t(lang, 'newbuild.confirm.mention', { raw: named.raw, at: at(named) }) };
      if (unit && (flow <= 0 || flowRangeOf(unit, flow) === 'within')) {
        f.confirmation = { what: f.systemWritten!.what, confidence: 0.7, written: true };
        f.where = where(named);
      } else {
        reasons.push(t(lang, unit ? 'newbuild.contra.unitRange' : 'newbuild.contra.unit', { raw: named.raw, at: at(named), flow: formatNumber(flow, 0) }));
        f.plan.ventilationUnit = unit ? ventilationUnitName(unit) : named.raw;
        parts.add('unit');
        first ??= named;
      }
    }
    // « Double flux » écrit (règle P6) : le système est lu ; « VMC » ou « KWL » seuls ne le disent pas.
    const balanced = of('ventilation', 'balanced-hr')[0];
    if (balanced && !f.plan.ventilation && !f.systemDenied) f.systemWritten ??= { what: t(lang, 'newbuild.confirm.mention', { raw: balanced.raw, at: at(balanced) }) };
    // Débit de l'installation écrit (règle P5) : lu tel quel. Plausible (du débit de dimensionnement arrondi à deux fois
    // ce débit) : sans question, l'appareil de la gamme est choisi d'après lui. Hors de cette plage : la question est
    // posée, avec le débit écrit. Une simple flux écrite avec son débit (« VMC simple flux 120 m³/h ») : la question
    // est posée pour le système, le débit écrit est lu.
    const written = of('ventilation', 'flow')[0];
    if (written && written.number !== undefined && f.plan.ventilation !== 'windows') {
      f.writtenFlow = { value: written.number, raw: written.raw };
      if (!f.plan.ventilation && flow > 0 && !plausibleWrittenFlow(written.number, flow)) {
        reasons.push(t(lang, 'newbuild.contra.flow', { raw: written.raw, at: at(written), value: formatNumber(written.number, 0), flow: formatNumber(flow, 0) }));
        parts.add('flow');
        first ??= written;
      }
    }
    if (reasons.length > 0) {
      f.contradiction = reasons.join(' ');
      f.contradicted = [...parts];
      if (first) f.where = where(first);
    } else if (!f.confirmation) {
      const e = eq.find((x) => x.kind === 'ventilation-unit');
      if (balanced) {
        f.confirmation = { what: f.systemWritten!.what, confidence: 0.7, written: true };
        f.where = where(balanced);
      } else if (e && sys?.value === 'balanced-hr') {
        f.confirmation = { what: t(lang, 'newbuild.confirm.mention', { raw: e.raw, at: at(e) }), confidence: sys.confidence, unsaid: 'system' };
        f.where = boxAt(e.at, e.page);
      }
    }
  }
  return out;
}

/** Vrai si le code de modèle écrit (« Q450 ») est celui d'un appareil de la gamme. */
function knownCode(raw: string): boolean {
  const code = /\bq ?-?(\d{3,4})\b/.exec(fold(raw))?.[1];
  return code !== undefined && VENTILATION_UNITS.some((u) => new RegExp(String.raw`\bq${code}\b`, 'i').test(u.model));
}

/**
 * Débit d'installation écrit plausible pour le logement (règle P5) : au moins le débit de dimensionnement arrondi, au
 * plus deux fois ce débit.
 */
export function plausibleWrittenFlow(written: number, design: number): boolean {
  return written >= Math.round(design) && written <= 2 * design;
}

type TankPlace = { kind: 'inside' | 'unheated-room' | 'outside' | 'unknown'; room: string };

/** Place d'un ballon dessiné : dans le contour chauffé, dans un local non chauffé, hors du volume chauffé. */
function tankPlace(e: ReadEquipment, views: readonly ReadView[], sheets: readonly PlanSheet[]): TankPlace {
  const view = e.viewId ? views.find((v) => v.id === e.viewId) : undefined;
  if (!view || view.kind !== 'floor-plan') return { kind: 'unknown', room: '' };
  const sheet = view.sheetId ? sheets.find((s) => s.id === view.sheetId) : undefined;
  const d = sheet?.detected;
  const room = d?.rooms.find((r) => r.polygon && r.polygon.length >= 3 && pointInPolygon(e.at, r.polygon));
  const name = room?.name?.trim() ?? '';
  if (room && room.heatedGuess === 'no' && !room.exterior) return { kind: 'unheated-room', room: name };
  const zone = (d?.unheatedZones ?? []).find((z) => z.polygon.length >= 3 && pointInPolygon(e.at, z.polygon));
  if (zone) return { kind: 'unheated-room', room: zone.names.filter(Boolean).join(', ') || name };
  if (e.outside === true) return { kind: 'outside', room: '' };
  const outline = d?.heatedOutline;
  if (outline && outline.length >= 3) return pointInPolygon(e.at, outline) ? { kind: 'inside', room: name } : { kind: 'outside', room: '' };
  return { kind: 'unknown', room: name };
}

// ───────────────────────────── Application au projet ─────────────────────────────

/** Vrai si la réponse a été donnée (ou confirmée) par l'utilisateur. */
function confirmedValue(a: ProjectAnswers, key: keyof ProjectAnswers): boolean {
  const v = a[key];
  if (v === null || v === undefined || v === '') return false;
  return !(a.proposed && Object.prototype.hasOwnProperty.call(a.proposed, key));
}

/** Ce qu'une hypothèse tranchée porte : valeurs saisies ou choisies par l'utilisateur, valeurs encore supposées. */
export interface NewBuildReview {
  entered: number;
  assumed: number;
}

/**
 * Hypothèse de construction neuve tranchée : combien de ses valeurs l'utilisateur a saisies ou choisies (« vous »), et
 * combien restent supposées (hypothèse, proposition de l'outil). Une valeur lue n'est ni l'une ni l'autre. Menuiseries :
 * chaque valeur des types de fenêtres (Ug, Uf, Ψg, g, cadre) compte une fois, saisie si un type au moins la porte saisie.
 */
export function newBuildReview(project: Project, id: NewBuildId): NewBuildReview {
  const a = project.answers;
  let entered = 0;
  let assumed = 0;
  for (const k of NEW_BUILD_FIELDS[id]) {
    const v = a[k];
    if (v === null || v === undefined || v === '') continue;
    const how = a.proposed?.[k];
    if (!how) entered++;
    else if (how.read !== true && !(how.confidence > 0 && how.assumption !== NEW_BUILD_MARK && how.tool !== true)) assumed++;
  }
  if (id === 'windows') {
    const types = project.model.windowTypes;
    for (const pick of [(w: WindowType) => w.ug, (w: WindowType) => w.uf, (w: WindowType) => w.psiG, (w: WindowType) => w.g, (w: WindowType) => w.geometry?.frameWidth ?? null]) {
      const values = types.map(pick).filter((x): x is Sourced<number> => !!x);
      if (values.some((x) => x.from === 'user')) entered++;
      else if (values.some((x) => x.from === 'default' || x.from === 'estimate')) assumed++;
    }
    // Une valeur VIDÉE par l'utilisateur est sa décision ; le U d'une porte saisi aussi (la ligne Portes est des menuiseries).
    entered += (a.clearedByUser ?? []).filter((k) => k.startsWith('window.')).length;
    const doors = project.model.constructions.filter((c) => c.category === 'door' && c.u).map((c) => c.u!);
    if (doors.some((u) => u.from === 'user')) entered++;
  }
  return { entered, assumed };
}

/** « confirmé par vous », « hypothèses gardées telles quelles », « revu par vous : 1 valeur saisie, les autres… ». */
export function newBuildReviewText(review: NewBuildReview, lang: Lang): string {
  if (review.assumed === 0) return t(lang, 'newbuild.review.all');
  if (review.entered === 0) return t(lang, 'newbuild.review.kept');
  return t(lang, review.entered === 1 ? 'newbuild.review.some' : 'newbuild.review.some.plural', { n: String(review.entered) });
}

/** Vrai si la réponse est une hypothèse de construction neuve (pas encore confirmée). */
export function isNewBuildAssumed(a: Pick<ProjectAnswers, 'proposed'>, key: string): boolean {
  return a.proposed?.[key]?.assumption === NEW_BUILD_MARK;
}

/** Hypothèse appliquée (et pas encore confirmée) pour cette question. */
export function newBuildApplied(a: ProjectAnswers, id: NewBuildId): boolean {
  if (!isNewBuildAssumed(a, NEW_BUILD_FIELDS[id][0]!)) return false;
  // Ventilation : l'hypothèse n'est complète qu'avec un appareil de la gamme.
  if (id === 'ventilation') return a.ventilation === 'balanced-hr' && !!a.ventilationUnit;
  return true;
}

/**
 * Vrai si l'utilisateur a lui-même VIDÉ cette réponse et qu'elle est encore vide : l'outil ne la remplit plus
 * (`answers.clearedByUser`). Un appareil vidé porte aussi la désignation '' (convention d'avant la marque).
 */
export function isClearedByUser(a: Pick<ProjectAnswers, 'clearedByUser'>, key: string): boolean {
  const v = (a as unknown as Record<string, unknown>)[key];
  if (v !== null && v !== undefined && v !== '') return false;
  return (a.clearedByUser ?? []).includes(key) || (key === 'ventilationUnit' && v === '');
}

/** Note que l'utilisateur a vidé ces réponses (marque durable, gardée dans le fichier de projet). Modifie `a`. */
export function markClearedByUser(a: ProjectAnswers, ...keys: string[]): void {
  const list = new Set(a.clearedByUser ?? []);
  for (const k of keys) list.add(k);
  if (list.size > 0) a.clearedByUser = [...list];
}

/** Retire la marque « vidé par l'utilisateur » (il a donné une valeur). Modifie `a`. */
export function unmarkClearedByUser(a: ProjectAnswers, ...keys: string[]): void {
  if (!a.clearedByUser) return;
  const list = a.clearedByUser.filter((k) => !keys.includes(k));
  if (list.length > 0) a.clearedByUser = list;
  else delete a.clearedByUser;
}

/** Réponses posées par une hypothèse ou lues sur la planche, que le dossier et les cartes réutilisent. */
interface Put {
  <K extends keyof ProjectAnswers>(key: K, value: ProjectAnswers[K] | null | undefined, how: ProposedAnswer): void;
}

function writer(answers: ProjectAnswers): Put {
  return (key, value, how) => {
    // Une valeur saisie, ou vidée par l'utilisateur, n'est jamais remplacée ni remplie de nouveau.
    if (value === null || value === undefined || confirmedValue(answers, key) || isClearedByUser(answers, key)) return;
    answers[key] = value as never;
    answers.proposed = { ...(answers.proposed ?? {}), [key]: how };
  };
}

/** Surface de référence An du projet (m²), 0 si elle n'est pas connue. */
function netArea(project: Project, lang: Lang): number {
  try {
    const an = deriveSheets(project, lang).totals.an;
    return Number.isFinite(an) && an > 0 ? an : 0;
  } catch {
    return 0;
  }
}

/**
 * Applique les hypothèses de construction neuve : à appeler quand le projet est NEUF (occasion lue avec assez de
 * confiance, ou tranchée par l'utilisateur). Une hypothèse que la planche contredit n'est pas posée : ce que dit la
 * planche est proposé à sa place, et la question reste posée (engine/doubts). Une réponse déjà confirmée par
 * l'utilisateur, ou une question déjà tranchée, n'est jamais touchée. Sans lecture (`reading` absent), une réponse
 * déjà proposée par la lecture et différente de l'hypothèse vaut contradiction.
 */
export function applyNewBuildAssumptions(project: Project, reading: SheetReading | undefined, sheets: readonly PlanSheet[], lang: Lang): Project {
  if (project.answers.occasion !== 'new') return project;
  const an = netArea(project, lang);
  const flow = designAirFlow(an);
  const findings = analyzeNewBuild(reading, sheets, lang, flow);
  const answers: ProjectAnswers = { ...project.answers, ...(project.answers.proposed ? { proposed: { ...project.answers.proposed } } : {}) };
  let model = project.model;
  const put = writer(answers);
  // Question tranchée par l'utilisateur : son hypothèse n'est reposée que si la réponse principale n'est pas un AUTRE
  // choix de sa part (générateur gaz, double vitrage, simple flux). Une réponse qui n'a changé que des valeurs (débit,
  // émission, Ug), ou dont la réponse principale a été retirée (retour d'un bâtiment existant), garde ses saisies et
  // retrouve les hypothèses des champs non touchés : la règle d'écriture ne remplace jamais une valeur saisie ni vidée.
  const settled = answers.resolvedDoubts ?? {};
  const mainOf: Record<NewBuildId, [keyof ProjectAnswers, unknown]> = { windows: ['windowGeneration', 'triple'], heating: ['heatGenerator', 'heat-pump-air'], ventilation: ['ventilation', 'balanced-hr'] };
  const resolved: Partial<Record<NewBuildId, boolean>> = {};
  for (const id of NEW_BUILD_IDS) {
    const [key, value] = mainOf[id];
    resolved[id] = Object.prototype.hasOwnProperty.call(settled, id) && confirmedValue(answers, key) && answers[key] !== value;
  }
  const hypothesis = (f: NewBuildFinding, confidence = 0): ProposedAnswer =>
    f.confirmation && confidence > 0
      ? {
          confidence,
          // Écrite telle quelle : la source le dit (« Lu sur la planche : … »), jamais « hypothèse ».
          source: f.confirmation.written ? t(lang, 'newbuild.source.plan', { what: f.confirmation.what }) : partialConfirmationText('newbuild.source.partial', f.confirmation, lang),
          assumption: NEW_BUILD_MARK,
          // La planche ÉCRIT la valeur supposée (« Triple vitrage », « PAC air/eau », « double flux ») : elle est lue.
          ...(f.confirmation.written ? { read: true as const } : {}),
        }
      : { confidence: 0, source: t(lang, 'newbuild.source'), assumption: NEW_BUILD_MARK };
  const fromPlan = (f: NewBuildFinding): ProposedAnswer => ({ confidence: 0.6, source: t(lang, 'newbuild.source.plan', { what: f.contradiction ?? '' }) });
  // Proposition déjà faite par la lecture, différente de l'hypothèse : elle la contredit.
  const readOther = (key: keyof ProjectAnswers, value: unknown): boolean => {
    const v = answers[key];
    return v !== null && v !== undefined && v !== '' && v !== value && !!answers.proposed?.[key] && !isNewBuildAssumed(answers, key);
  };

  // ── Menuiseries ──
  if (!resolved.windows) {
    const f = findings.windows;
    if (f.contradiction || readOther('windowGeneration', 'triple')) {
      if (f.contradiction) put('windowGeneration', f.plan.windowGeneration ?? null, fromPlan(f));
      // Pas un triple vitrage : ses valeurs d'usage (Ug, g, Ψg) quittent les fenêtres ; un Ug ou un Uw écrit est la
      // valeur, lue sur la planche. Le cadre (Uf, largeur) et les portes restent des hypothèses à vérifier.
      model = glazingFromPlan(model, f.written, lang);
    } else {
      put('windowGeneration', 'triple', hypothesis(f, f.confirmation?.confidence ?? 0));
      // Types de fenêtres sans valeurs (parcours guidé, type par défaut) : les valeurs d'usage du triple vitrage,
      // hypothèses chiffrées comme celles de la lecture automatique.
      model = tripleUsageOnTypes(model, lang);
      // Ug ou Uw écrits compatibles avec le triple vitrage : la valeur écrite est la valeur, lue ; le reste (Uf, g,
      // Ψg, cadre) reste une hypothèse.
      model = writtenGlazingOnTriple(model, f.written, lang);
    }
  }

  // ── Chauffage et eau chaude ──
  if (!resolved.heating) {
    const f = findings.heating;
    const base = hypothesis(f);
    // Un générateur que la lecture propose d'après un équipement EXISTANT seulement (« Kessel Bestand ») ne contredit
    // pas l'hypothèse d'un projet neuf : c'est celui du bâtiment existant.
    const fromExistingOnly = (reading?.equipment ?? []).some((e) => GENERATOR_KINDS.includes(e.kind)) && (reading?.equipment ?? []).every((e) => !GENERATOR_KINDS.includes(e.kind) || e.existing === true);
    const otherGenerator = readOther('heatGenerator', 'heat-pump-air') && !fromExistingOnly;
    const otherWater = readOther('hotWater', 'with-heating');
    // La planche ne contredit que l'eau chaude ou le ballon : le générateur et l'émission gardent leur hypothèse.
    const partial = !!f.contradiction && f.scope === 'hot-water' && !otherGenerator;
    if (f.contradiction && !partial) {
      const plan = fromPlan(f);
      put('heatGenerator', f.plan.heatGenerator ?? null, plan);
      put('hotWater', f.plan.hotWater ?? null, plan);
      put('hotWaterStorageInside', f.plan.hotWaterStorageInside ?? null, plan);
      // Deux générateurs écrits : la piste de la lecture (« PAC » lue comme air/eau, peu sûre) n'est pas une valeur ;
      // le générateur reste à saisir tant que la question n'est pas tranchée.
      // Émission ÉCRITE à côté d'un autre générateur (« Gastherme mit Heizkörpern », « Chaudière gaz + radiateurs ») :
      // elle est lue ; le régime ne l'est que s'il est écrit.
      if (f.plan.heatEmission) {
        put('heatEmission', f.plan.heatEmission, plan);
        if (f.plan.emissionTemps) put('emissionTemps', f.plan.emissionTemps, plan);
      } else if (f.emissionWritten) put('heatEmission', 'floor-heating', { confidence: 0.6, source: t(lang, 'newbuild.source.plan', { what: f.emissionWritten.what }) });
      // Pompe à chaleur niée (« Keine Wärmepumpe ») : de même, la piste de la lecture n'est pas une valeur.
      if ((f.twoGenerators || f.generatorDenied) && !confirmedValue(answers, 'heatGenerator')) {
        answers.heatGenerator = null;
        if (answers.proposed) delete answers.proposed['heatGenerator'];
      }
    } else if (f.contradiction || !(otherGenerator || otherWater)) {
      put(
        'heatGenerator',
        'heat-pump-air',
        f.generatorWritten
          ? { confidence: f.generatorWritten.confidence, source: t(lang, 'newbuild.source.plan', { what: f.generatorWritten.what }), assumption: NEW_BUILD_MARK, read: true }
          : hypothesis(f, f.confirmation?.confidence ?? 0),
      );
      const plan = fromPlan(f);
      // Émission et températures : les propositions d'usage d'une pompe à chaleur, hypothèses elles aussi ; écrites
      // sur la planche (radiateurs, régime) : lues, et un régime non écrit reste à saisir.
      if (f.plan.heatEmission) {
        put('heatEmission', f.plan.heatEmission, plan);
        put('emissionTemps', f.plan.emissionTemps ?? null, plan);
      } else if (f.emissionDenied) {
        // Plancher chauffant nié : ni émission ni régime ne sont supposés (une valeur saisie reste).
        for (const k of ['heatEmission', 'emissionTemps'] as const) {
          if (confirmedValue(answers, k) || isNewBuildAssumed(answers, k) === false) continue;
          answers[k] = null;
          if (answers.proposed) delete answers.proposed[k];
        }
      } else {
        // « Plancher chauffant » écrit : l'émission est lue ; le régime 35/28, non écrit, reste une hypothèse.
        put('heatEmission', 'floor-heating', f.emissionWritten ? { confidence: 0.6, source: t(lang, 'newbuild.source.plan', { what: f.emissionWritten.what }), assumption: NEW_BUILD_MARK, read: true } : base);
        // Le régime d'usage 35/28 est celui d'un plancher chauffant : une autre émission (choisie par vous) ne le prend pas.
        if (answers.heatEmission === 'floor-heating') put('emissionTemps', '35/28', base);
      }
      if (f.plan.hotWater) put('hotWater', f.plan.hotWater, plan);
      else if (!otherWater) put('hotWater', 'with-heating', base);
      if (f.plan.hotWaterStorageInside !== undefined) put('hotWaterStorageInside', f.plan.hotWaterStorageInside, plan);
      else put('hotWaterStorageInside', true, base);
    }
  }

  // ── Ventilation ──
  if (!resolved.ventilation) {
    const f = findings.ventilation;
    if (f.contradiction || readOther('ventilation', 'balanced-hr')) {
      if (f.contradiction) {
        const plan = fromPlan(f);
        // Simple flux ou ventilation naturelle écrites : lues. Sinon (débit hors plage, autre appareil nommé) la double
        // flux reste supposée, sauf si la planche l'écrit (règle P6). Double flux avec récupération NIÉE : rien n'est
        // retenu, ni système, ni appareil, ni débit.
        const balancedHr = !f.plan.ventilation && !f.systemDenied;
        if (f.systemDenied && !confirmedValue(answers, 'ventilation')) {
          // La piste de la lecture (« VMC » lue comme double flux) n'est pas une valeur quand la planche la nie.
          answers.ventilation = null;
          if (answers.proposed) delete answers.proposed['ventilation'];
        }
        if (!balancedHr) put('ventilation', f.plan.ventilation ?? null, plan);
        else
          put(
            'ventilation',
            'balanced-hr',
            f.systemWritten
              ? { confidence: 0.6, source: t(lang, 'newbuild.source.plan', { what: f.systemWritten.what }), assumption: NEW_BUILD_MARK, read: true }
              : { confidence: 0, source: t(lang, 'newbuild.source'), assumption: NEW_BUILD_MARK },
          );
        // Débit écrit : lu ; sinon celui du dimensionnement, hypothèse.
        const used = f.writtenFlow?.value ?? flow;
        if (f.writtenFlow) put('ventilationFlow', f.writtenFlow.value, writtenFlowSource(f.writtenFlow, lang));
        else if (balancedHr && flow > 0) put('ventilationFlow', flow, { confidence: 0, source: flowSource(an, lang), assumption: NEW_BUILD_MARK });
        // L'étanchéité d'un bâtiment neuf reste l'hypothèse d'usage.
        if (balancedHr) put('airtightness', 'class-a-with-ventilation', hypothesis(f));
        // Appareil de la gamme nommé hors de sa plage : retenu, lu, avec les valeurs de son certificat (hypothèses).
        if (f.unit) putUnit(put, f.unit, used, lang, 'named', plan.confidence);
        else if (f.plan.ventilationUnit) put('ventilationUnit', f.plan.ventilationUnit, plan);
        else if (balancedHr && used > 0) {
          // Seul le débit contredit : l'appareil reste une hypothèse, choisi d'après le débit écrit.
          const unit = pickVentilationUnit(used);
          if (unit) putUnit(put, unit, used, lang, 'auto');
        }
      }
    } else {
      // An encore inconnue (parcours guidé, « Bâtiment neuf » répondu avant les pièces) : la double flux est supposée
      // tout de suite ; son débit et son appareil viennent dès que An est connue (followNewBuildAssumptions).
      put('ventilation', 'balanced-hr', hypothesis(f, f.confirmation?.confidence ?? 0));
      put('airtightness', 'class-a-with-ventilation', hypothesis(f));
      // Débit écrit sur la planche, égal au dimensionnement (ou An inconnue) : lu, il ne suit plus An.
      const used = f.writtenFlow?.value ?? flow;
      if (f.writtenFlow) put('ventilationFlow', f.writtenFlow.value, writtenFlowSource(f.writtenFlow, lang));
      else if (flow > 0) put('ventilationFlow', flow, { confidence: 0, source: flowSource(an, lang), assumption: NEW_BUILD_MARK });
      if (used > 0) {
        const unit = f.unit ?? pickVentilationUnit(used);
        if (unit) putUnit(put, unit, used, lang, f.unit ? 'named' : 'auto', f.confirmation?.confidence ?? 0.7);
      }
    }
  }
  if (answers.proposed && Object.keys(answers.proposed).length === 0) delete answers.proposed;
  return { ...project, model, answers };
}

/** Débit lu sur la planche : proposition de la lecture (jamais une hypothèse). */
function writtenFlowSource(w: { raw: string }, lang: Lang): ProposedAnswer {
  return { confidence: 0.7, source: t(lang, 'newbuild.source.ugPlan', { raw: w.raw }) };
}

function flowSource(an: number, lang: Lang): string {
  return t(lang, 'newbuild.source.flow', { n: formatNumber(MIN_AIR_CHANGE, 2), an: formatNumber(an, 1), h: formatNumber(AIR_VOLUME_HEIGHT, 1) });
}

// ───────────────────────────── Triple vitrage supposé ─────────────────────────────

/** Valeur d'usage du triple vitrage posée par la règle « construction neuve ». */
function ruleUsage(value: number, lang: Lang): Sourced<number> {
  return { value, from: 'default', confidence: 0, source: WINDOW_USAGE_SOURCE[lang], assumption: NEW_BUILD_MARK };
}

/**
 * Vrai pour une valeur d'usage du triple vitrage neuf, ni lue ni saisie : posée par la règle « construction neuve »
 * (marque), ou par la lecture automatique avec la même source (types de fenêtres « à la manière de l'expert »).
 */
const isRuleValue = (x: Sourced<number> | null | undefined): boolean =>
  !!x && x.from === 'default' && (x.assumption === NEW_BUILD_MARK || x.source === WINDOW_USAGE_SOURCE.fr || x.source === WINDOW_USAGE_SOURCE.de);

/**
 * Construction neuve, triple vitrage supposé : un type de fenêtre qui ne porte AUCUNE valeur de vitrage (ni Ug, ni
 * Uf, ni g : type par défaut du parcours guidé, type créé à la main) reçoit les valeurs d'usage du triple vitrage
 * (Ug, Uf, Ψg, g, et le cadre s'il a sa géométrie), hypothèses marquées « construction neuve » ; son Uw suit la
 * règle unique. Un type qui porte déjà une valeur (lue, saisie, d'usage) n'est pas touché. Rend le même modèle quand
 * rien ne change.
 */
export function tripleUsageOnTypes(model: BuildingModel, lang: Lang): BuildingModel {
  let changed = false;
  const windowTypes = model.windowTypes.map((w): WindowType => {
    if (w.ug || w.uf || w.g || w.uw?.from === 'plan' || w.uw?.from === 'user') return w;
    changed = true;
    const next: WindowType = { ...w, ug: ruleUsage(WINDOW_USAGE.ug, lang), uf: ruleUsage(WINDOW_USAGE.uf, lang), psiG: ruleUsage(WINDOW_USAGE.psiG, lang), g: ruleUsage(WINDOW_USAGE.g, lang) };
    if (w.geometry && w.geometry.frameWidth.from !== 'plan' && w.geometry.frameWidth.from !== 'user') next.geometry = { ...w.geometry, frameWidth: ruleUsage(WINDOW_USAGE.frameWidth, lang) };
    next.uw = refreshedUw(w, next);
    return next;
  });
  return changed ? { ...model, windowTypes } : model;
}

/**
 * Le bâtiment s'avère existant : les valeurs d'usage du triple vitrage que la règle avait posées quittent les types
 * de fenêtres (champs à saisir, Uw qui en était tiré compris) ; une valeur lue ou saisie reste.
 */
export function removeTripleUsage(model: BuildingModel): BuildingModel {
  let changed = false;
  const windowTypes = model.windowTypes.map((w): WindowType => {
    const keys = (['ug', 'uf', 'psiG', 'g'] as const).filter((k) => isRuleValue(w[k]));
    const frame = !!w.geometry && isRuleValue(w.geometry.frameWidth);
    if (keys.length === 0 && !frame) return w;
    changed = true;
    const next: WindowType = { ...w };
    for (const k of keys) next[k] = null;
    // La largeur de cadre ne peut pas être vide (géométrie de la feuille) : elle reste une valeur d'usage à vérifier,
    // sans la marque de construction neuve.
    if (frame && w.geometry) {
      const { assumption: _a, ...fw } = w.geometry.frameWidth;
      next.geometry = { ...w.geometry, frameWidth: fw };
    }
    next.uw = refreshedUw(w, next);
    return next;
  });
  return changed ? { ...model, windowTypes } : model;
}

// ───────────────────────────── Vitrage contredit ─────────────────────────────

/** Valeur d'usage posée par l'outil (triple vitrage neuf), ni lue ni saisie. */
const isUsageValue = (x: Sourced<number> | null | undefined): boolean => !!x && x.from === 'default';

/**
 * Fenêtres d'un bâtiment dont la planche contredit le triple vitrage : les valeurs d'usage du VITRAGE (Ug, g, Ψg)
 * sont retirées (champs à saisir) et le Uw qu'elles donnaient n'est plus calculé ; un Ug ou un Uw écrit sur la
 * planche devient la valeur, lue. Le cadre (Uf, largeur) reste une hypothèse « à vérifier ». Une valeur lue ou saisie
 * n'est jamais touchée. Rend le même modèle quand rien ne change.
 */
export function glazingFromPlan(model: BuildingModel, written: NewBuildFinding['written'], lang: Lang): BuildingModel {
  const read = (w: { value: number; raw: string }): Sourced<number> => ({ value: w.value, from: 'plan', confidence: 0.6, source: t(lang, 'newbuild.source.ugPlan', { raw: w.raw }) });
  let changed = false;
  const frameSource = t(lang, 'newbuild.source.frameUsage');
  const windowTypes = model.windowTypes.map((w): WindowType => {
    const next: WindowType = { ...w };
    if (isUsageValue(w.ug)) next.ug = written?.ug ? read(written.ug) : null;
    if (isUsageValue(w.g)) next.g = null;
    if (isUsageValue(w.psiG)) next.psiG = null;
    // Le cadre reste une valeur d'usage à vérifier, mais plus « d'un triple vitrage ».
    if (isUsageValue(w.uf) && w.uf!.source !== frameSource) next.uf = { ...w.uf!, source: frameSource };
    if (w.geometry && isUsageValue(w.geometry.frameWidth) && w.geometry.frameWidth.source !== frameSource) {
      next.geometry = { ...w.geometry, frameWidth: { ...w.geometry.frameWidth, source: frameSource } };
    }
    if (w.uw?.from !== 'user' && w.uw?.from !== 'plan') {
      if (written?.uw) next.uw = read(written.uw);
      else {
        const uw = precalculatedUw(next);
        if (uw) {
          const { detail: _detail, ...value } = uw;
          next.uw = value;
        } else next.uw = null;
      }
    }
    if (next.ug !== w.ug || next.g !== w.g || next.psiG !== w.psiG || next.uw !== w.uw || next.uf !== w.uf || next.geometry !== w.geometry) changed = true;
    return next;
  });
  const doorSource = t(lang, 'newbuild.source.doorUsage');
  const constructions = model.constructions.map((c) =>
    c.category === 'door' && c.u && isUsageValue(c.u) && c.u.source !== doorSource ? ((changed = true), { ...c, u: { ...c.u, source: doorSource } }) : c,
  );
  return changed ? { ...model, windowTypes, constructions } : model;
}

/**
 * Triple vitrage retenu, Ug ou Uw écrits sur la planche (compatibles) : chaque type de fenêtre prend la valeur
 * écrite à la place de la valeur d'usage, lue (provenance 'plan') ; le Uw pré-calculé est refait avec le Ug écrit,
 * sauf si un Uw est écrit. Les autres valeurs d'usage (Uf, g, Ψg, cadre) restent des hypothèses. Une valeur lue ou
 * saisie n'est jamais touchée. Rend le même modèle quand rien ne change.
 */
export function writtenGlazingOnTriple(model: BuildingModel, written: NewBuildFinding['written'], lang: Lang): BuildingModel {
  if (!written?.ug && !written?.uw) return model;
  const read = (w: { value: number; raw: string }): Sourced<number> => ({ value: w.value, from: 'plan', confidence: 0.6, source: t(lang, 'newbuild.source.ugPlan', { raw: w.raw }) });
  let changed = false;
  const windowTypes = model.windowTypes.map((w): WindowType => {
    const next: WindowType = { ...w };
    if (written.ug && isUsageValue(w.ug)) next.ug = read(written.ug);
    if (written.uw && w.uw?.from !== 'user' && w.uw?.from !== 'plan') next.uw = read(written.uw);
    else if (next.ug !== w.ug && w.uw?.from !== 'user' && w.uw?.from !== 'plan') {
      const uw = precalculatedUw(next);
      if (uw) {
        const { detail: _detail, ...value } = uw;
        next.uw = value;
      } else next.uw = null;
    }
    if (next.ug !== w.ug || next.uw !== w.uw) changed = true;
    return next;
  });
  return changed ? { ...model, windowTypes } : model;
}

// ───────────────────────────── Appareil de ventilation ─────────────────────────────

/** D'où vient l'appareil : choisi par l'outil (« auto »), écrit sur la planche (« named »), choisi par l'utilisateur. */
export type VentilationUnitOrigin = 'auto' | 'named' | 'chosen';

function rangeText(unit: VentilationUnit, flow: number, range: 'below' | 'above', lang: Lang): string {
  return t(lang, range === 'below' ? 'newbuild.range.below' : 'newbuild.range.above', {
    flow: formatNumber(flow, 0),
    unit: ventilationUnitName(unit),
    min: formatNumber(unit.minFlow, 0),
    max: formatNumber(unit.maxFlow, 0),
  });
}

/**
 * Source des valeurs d'un appareil de la gamme (rendement, puissance), selon son origine. Hors de la plage certifiée
 * de l'appareil, elle le dit (« attention : 55 m³/h, sous la plage certifiée… ») et ne dit jamais « qui couvre ».
 */
export function unitValuesSource(unit: VentilationUnit, flow: number, lang: Lang, origin: VentilationUnitOrigin): string {
  const range = flowRangeOf(unit, flow);
  const off = range === 'below' || range === 'above';
  const params = { unit: ventilationUnitName(unit), flow: formatNumber(flow, 0), source: unitSourceText(unit, lang), range: off ? rangeText(unit, flow, range, lang) : '' };
  const key = origin === 'auto' ? 'newbuild.source.unit' : origin === 'named' ? 'newbuild.source.unitNamed' : 'newbuild.source.unitChosen';
  return t(lang, off ? (origin === 'auto' ? 'newbuild.source.unitRange' : `${key}Range`) : key, params);
}

/** Pose l'appareil (sauf s'il est choisi par l'utilisateur) et ses valeurs certifiées, hypothèses. */
function putUnit(put: Put, unit: VentilationUnit, flow: number, lang: Lang, origin: VentilationUnitOrigin, confidence = 0.7): void {
  const name = ventilationUnitName(unit);
  const source = unitValuesSource(unit, flow, lang, origin);
  // Appareil nommé sur la planche : lu (pas une hypothèse), il ne suit pas An ; ses valeurs restent celles du certificat.
  if (origin !== 'chosen') put('ventilationUnit', name, origin === 'named' ? { confidence, source } : { confidence: 0, source, assumption: NEW_BUILD_MARK });
  put('heatRecovery', unit.heatRecovery, { confidence: 0, source, assumption: NEW_BUILD_MARK });
  put('fanPower', unit.specificPower, { confidence: 0, source, assumption: NEW_BUILD_MARK });
}

/**
 * Avertissement à montrer partout où l'appareil de ventilation est montré (carte, écran « lu », dossier, relevés) :
 * le débit retenu sort de la plage certifiée de l'appareil de la gamme ('below' : logement trop petit pour lui ;
 * 'above' : appareil trop petit). null : pas de double flux, appareil hors de la gamme, débit inconnu ou dans la plage.
 */
export function ventilationRangeWarning(
  answers: Pick<ProjectAnswers, 'ventilation' | 'ventilationUnit' | 'ventilationFlow'>,
  lang: Lang,
): { unit: VentilationUnit; flow: number; range: 'below' | 'above'; text: string } | null {
  if (answers.ventilation !== 'balanced-hr') return null;
  const unit = ventilationUnitByName(answers.ventilationUnit);
  const flow = answers.ventilationFlow;
  if (!unit || flow === null || flow === undefined) return null;
  const range = flowRangeOf(unit, flow);
  if (range !== 'below' && range !== 'above') return null;
  return { unit, flow, range, text: t(lang, 'newbuild.range.warning', { range: rangeText(unit, flow, range, lang) }) };
}

/** Champs de l'appareil de ventilation qu'une réponse de carte peut toucher. */
export type VentilationField = 'ventilationUnit' | 'ventilationFlow' | 'heatRecovery' | 'fanPower' | 'airtightness';

/**
 * Après une réponse « double flux » : ce que l'utilisateur n'a PAS touché (`touched`) est rendu cohérent.
 *  - Bâtiment neuf : un débit, une étanchéité ou un appareil manquants reçoivent leur valeur par défaut (débit de
 *    dimensionnement, option « classe A avec ventilation », plus petit appareil de la gamme), hypothèses.
 *  - Rendement et puissance non touchés : ceux du certificat de l'appareil retenu s'il est de la gamme (hypothèses,
 *    source de CET appareil) ; pour un autre appareil, vides (« à saisir »). Une valeur saisie n'est jamais touchée.
 * Un appareil vidé par l'utilisateur porte la désignation '' (rien n'y revient). Fonction pure.
 */
export function settleVentilationAnswer(project: Project, touched: ReadonlySet<VentilationField>, lang: Lang): Project {
  const a: ProjectAnswers = { ...project.answers, proposed: { ...(project.answers.proposed ?? {}) } };
  if (a.ventilation !== 'balanced-hr') return project;
  const put = writer(a);
  const isNew = a.occasion === 'new';
  if (isNew) {
    const an = netArea(project, lang);
    const design = designAirFlow(an);
    if (!touched.has('ventilationFlow') && (a.ventilationFlow === null || a.ventilationFlow === undefined) && design > 0) {
      put('ventilationFlow', design, { confidence: 0, source: flowSource(an, lang), assumption: NEW_BUILD_MARK });
    }
    if (!touched.has('airtightness') && (a.airtightness === null || a.airtightness === undefined)) {
      put('airtightness', 'class-a-with-ventilation', { confidence: 0, source: t(lang, 'newbuild.source'), assumption: NEW_BUILD_MARK });
    }
    if (!touched.has('ventilationUnit') && (a.ventilationUnit === null || a.ventilationUnit === undefined)) {
      const unit = pickVentilationUnit(a.ventilationFlow ?? design);
      if (unit) put('ventilationUnit', ventilationUnitName(unit), { confidence: 0, source: unitValuesSource(unit, a.ventilationFlow ?? design, lang, 'auto'), assumption: NEW_BUILD_MARK });
    }
  }
  const unit = ventilationUnitByName(a.ventilationUnit);
  const origin: VentilationUnitOrigin = isNewBuildAssumed(a, 'ventilationUnit') ? 'auto' : a.proposed![('ventilationUnit')] ? 'named' : 'chosen';
  const flow = a.ventilationFlow ?? 0;
  for (const [k, value] of [
    ['heatRecovery', unit?.heatRecovery],
    ['fanPower', unit?.specificPower],
  ] as const) {
    if (touched.has(k)) continue;
    const mine = a[k] !== null && a[k] !== undefined && !a.proposed![k];
    // Saisi, ou vidé par l'utilisateur (même lors d'une réponse précédente) : rien n'y revient.
    if (mine || isClearedByUser(a, k)) continue;
    if (unit && value !== undefined && isNew) {
      a[k] = value;
      a.proposed![k] = { confidence: 0, source: unitValuesSource(unit, flow, lang, origin), assumption: NEW_BUILD_MARK };
    } else if (a.proposed![k]) {
      a[k] = null;
      delete a.proposed![k];
    }
  }
  if (Object.keys(a.proposed!).length === 0) delete a.proposed;
  return { ...project, answers: a };
}

/**
 * Tant que la ventilation est une hypothèse de construction neuve, son débit suit An (réponse sur l'escalier,
 * correction d'un contour) et, si l'appareil est celui de la gamme choisi par l'outil, l'appareil suit le débit.
 * Débit hors de la gamme : l'appareil est retiré (la question de ventilation est alors posée). Un appareil choisi
 * par l'utilisateur ou écrit sur la planche reste, avec les valeurs de son certificat ; la source de ces valeurs dit
 * si le nouveau débit sort de sa plage. Une valeur saisie ou vidée par l'utilisateur ne bouge pas. Rend le même
 * objet quand rien ne change.
 */
export function followNewBuildAssumptions(project: Project, lang: Lang): Project {
  const a = project.answers;
  // Double flux supposée sans débit (An inconnue quand la règle s'est appliquée), que l'utilisateur n'a pas tranchée :
  // le débit et l'appareil viennent dès que An est connue.
  const waiting =
    a.ventilation === 'balanced-hr' &&
    isNewBuildAssumed(a, 'ventilation') &&
    (a.ventilationFlow === null || a.ventilationFlow === undefined) &&
    !isClearedByUser(a, 'ventilationFlow') &&
    !a.resolvedDoubts?.ventilation;
  if (a.occasion !== 'new' || !(isNewBuildAssumed(a, 'ventilationFlow') || waiting)) return project;
  const an = netArea(project, lang);
  const flow = designAirFlow(an);
  if (!(flow > 0)) return project;
  // Un appareil vidé par l'utilisateur ne revient pas : il ne suit plus le débit.
  const unitFollows = ((a.ventilationUnit === null || a.ventilationUnit === undefined) && !isClearedByUser(a, 'ventilationUnit')) || isNewBuildAssumed(a, 'ventilationUnit');
  const current = ventilationUnitByName(a.ventilationUnit);
  const next = unitFollows ? pickVentilationUnit(flow) : current;
  if (flow === a.ventilationFlow && (next?.id ?? null) === (current?.id ?? null)) return project;
  const answers: ProjectAnswers = { ...a, proposed: { ...(a.proposed ?? {}) } };
  answers.ventilationFlow = flow;
  answers.proposed!.ventilationFlow = { confidence: 0, source: flowSource(an, lang), assumption: NEW_BUILD_MARK };
  if (unitFollows) {
    // Rendement ou puissance vidés par l'utilisateur (vides, sans proposition, appareil présent) : rien n'y revient.
    const cleared = new Set<string>();
    for (const key of ['ventilationUnit', 'heatRecovery', 'fanPower'] as const) {
      // Gardé : une valeur saisie, ou un rendement vidé par l'utilisateur pour l'appareil présent.
      if (isClearedByUser(a, key)) {
        cleared.add(key);
        continue;
      }
      if (!isNewBuildAssumed(a, key) && ((a[key] !== null && a[key] !== undefined) || (key !== 'ventilationUnit' && a.ventilationUnit))) {
        if (a[key] === null || a[key] === undefined) cleared.add(key);
        continue;
      }
      answers[key] = null;
      delete answers.proposed![key];
    }
    const write = writer(answers);
    const put: Put = (key, value, how) => (cleared.has(key) ? undefined : write(key, value, how));
    if (next && a.ventilation === 'balanced-hr') putUnit(put, next, flow, lang, 'auto');
  } else if (current) {
    // Appareil fixé : ses valeurs restent celles de son certificat ; leur source suit le nouveau débit (plage).
    const origin: VentilationUnitOrigin = a.proposed?.['ventilationUnit'] ? 'named' : 'chosen';
    for (const key of ['heatRecovery', 'fanPower'] as const) {
      if (isNewBuildAssumed(a, key)) answers.proposed![key] = { confidence: 0, source: unitValuesSource(current, flow, lang, origin), assumption: NEW_BUILD_MARK };
    }
  }
  return { ...project, answers };
}

// ───────────────────────────── Retour à un bâtiment existant ─────────────────────────────

/**
 * Propositions de la LECTURE pour les installations (équipements écrits : générateur, eau chaude, ventilation,
 * renouvelables), avec leur confiance : celles que buildAutoProject pose, et que les hypothèses recouvrent.
 */
export function readingSystemProposals(reading: SheetReading | undefined, lang: Lang): { key: keyof ProjectAnswers; value: unknown; confidence: number; source: string; deduced: boolean }[] {
  const sys = reading?.systems ?? null;
  if (!sys) return [];
  const source = t(lang, 'auto.source.systems');
  const out: { key: keyof ProjectAnswers; value: unknown; confidence: number; source: string; deduced: boolean }[] = [];
  const add = (key: keyof ProjectAnswers, r: { value: unknown; confidence: number; evidence?: readonly { source: string }[] } | null): void => {
    if (!r || r.value === null || r.value === undefined) return;
    const ev = (r.evidence ?? []).map((e) => e.source);
    // DÉDUIT, pas écrit : le type air/eau d'une « PAC » sans type, l'eau chaude « par le générateur » d'un ballon,
    // une double flux d'après « VMC » seul, l'absence de panneaux faute d'en voir. Une hypothèse, jamais « lu ».
    const deduced =
      (key === 'heatGenerator' && r.value === 'heat-pump-air' && !ev.includes('heat-pump-type-written')) ||
      (key === 'hotWater' && r.value === 'with-heating') ||
      (key === 'ventilation' && r.value === 'balanced-hr' && !ev.includes('balanced-written')) ||
      ev.includes('no-mention');
    // Absence déduite : la source ne prétend pas s'appuyer sur des équipements écrits.
    out.push({ key, value: r.value, confidence: Math.max(0, Math.min(1, r.confidence)), source: ev.includes('no-mention') ? t(lang, 'auto.source.noMention') : source, deduced });
  };
  add('heatGenerator', sys.heatGenerator);
  add('hotWater', sys.hotWater);
  add('ventilation', sys.ventilation);
  add('photovoltaic', sys.photovoltaic);
  add('solarThermal', sys.solarThermal);
  return out;
}

/**
 * Retire les hypothèses de construction neuve encore non confirmées (le bâtiment s'avère existant). Avec la lecture,
 * les propositions qu'elle faisait et que les hypothèses avaient recouvertes reviennent (PAC lue, ballon lu…), et le
 * vitrage contredit garde ses valeurs lues. Sans lecture, les valeurs retirées restent vides.
 */
export function removeNewBuildAssumptions(project: Project, reading?: SheetReading, lang: Lang = 'fr'): Project {
  const a = project.answers;
  const keys = Object.keys(a.proposed ?? {}).filter((k) => isNewBuildAssumed(a, k));
  const model = removeTripleUsage(project.model);
  if (keys.length === 0) return model === project.model ? project : { ...project, model };
  const answers = { ...a, proposed: { ...a.proposed } } as ProjectAnswers;
  for (const k of keys) {
    (answers as unknown as Record<string, unknown>)[k] = null;
    delete answers.proposed![k];
  }
  for (const p of readingSystemProposals(reading, lang)) {
    if (!keys.includes(p.key)) continue;
    (answers as unknown as Record<string, unknown>)[p.key] = p.value;
    answers.proposed![p.key] = { confidence: p.confidence, source: p.source, ...(p.deduced ? { tool: true as const } : {}) };
  }
  if (Object.keys(answers.proposed!).length === 0) delete answers.proposed;
  return { ...project, model, answers };
}

/** Heures de fonctionnement retenues pour une ventilation mécanique de logement. */
export const NEW_BUILD_VENTILATION_HOURS = VENTILATION_HOURS_PER_DAY;
