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
import type { BBox, HeatGenerator, Lang, PlanSheet, Project, ProjectAnswers, ProposedAnswer, Vec2 } from '../core/types';
import { formatNumber, registerMessages, t, type Dictionary } from '../i18n';
import { fold } from '../semantics/labels';
import { deriveSheets } from './derive';
import { WINDOW_USAGE } from './materials';
import {
  AIR_VOLUME_HEIGHT,
  MIN_AIR_CHANGE,
  VENTILATION_HOURS_PER_DAY,
  VENTILATION_UNITS,
  designAirFlow,
  pickVentilationUnit,
  ventilationUnitName,
  type VentilationUnit,
} from './ventilation';

const MESSAGES: Dictionary = {
  fr: {
    'newbuild.source': 'Hypothèse de construction neuve',
    'newbuild.source.confirmed': 'Hypothèse de construction neuve, confirmée par la planche : {what}',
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
    'newbuild.contra.tankUnheated': 'Le ballon « {raw} » est dessiné dans un local non chauffé ({room}).',
    'newbuild.contra.tankOutside': 'Le ballon « {raw} » est dessiné hors du volume chauffé{at}.',
    'newbuild.contra.double': 'La planche écrit « {raw} »{at} : double vitrage, pas triple vitrage.',
    'newbuild.contra.ug': 'La planche écrit « {raw} »{at} : Ug {value} W/(m²K).',
    'newbuild.contra.uw': 'La planche écrit « {raw} »{at} : Uw {value} W/(m²K).',
    'newbuild.contra.exhaust': 'La planche écrit « {raw} »{at} : ventilation simple flux (extraction), sans récupération de chaleur.',
    'newbuild.contra.windows': 'La planche écrit « {raw} »{at} : ventilation naturelle, par les fenêtres.',
    'newbuild.contra.unit': 'La planche nomme un autre appareil de ventilation : « {raw} »{at}.',
    'newbuild.contra.unitRange': 'La planche nomme « {raw} »{at}, dont la plage certifiée ne couvre pas {flow} m³/h.',
    'newbuild.confirm.mention': '« {raw} »{at}',
    'newbuild.confirm.tank': 'ballon « {raw} » dessiné dans le volume chauffé{room}',
    'newbuild.room': ' ({room})',
    'newbuild.unitSource.phi': 'certificat Passive House Institute (base des composants, consultée le 28.11.2026)',
    'doubt.newbuild.confirmed': 'Confirmé par la planche : {what}',
    'doubt.newbuild.notWritten': 'Rien d’écrit sur la planche à ce sujet : hypothèse de construction neuve.',
    'doubt.newbuild.byUser': 'Tranché par vous ; vous pouvez encore le modifier.',
    'doubt.windows.questionConfirmed': 'Menuiseries : valeurs confirmées par vous. À modifier ?',
    'doubt.heating.questionConfirmed': 'Chauffage et eau chaude : confirmés par vous. À modifier ?',
    'doubt.ventilation.questionConfirmed': 'Ventilation : confirmée par vous. À modifier ?',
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
    'newbuild.source.confirmed': 'Annahme für einen Neubau, vom Plan bestätigt: {what}',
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
    'newbuild.contra.tankUnheated': 'Der Speicher „{raw}“ ist in einem unbeheizten Raum gezeichnet ({room}).',
    'newbuild.contra.tankOutside': 'Der Speicher „{raw}“ ist außerhalb des beheizten Volumens gezeichnet{at}.',
    'newbuild.contra.double': 'Der Plan nennt „{raw}“{at}: Zweifachverglasung, keine Dreifachverglasung.',
    'newbuild.contra.ug': 'Der Plan nennt „{raw}“{at}: Ug {value} W/(m²K).',
    'newbuild.contra.uw': 'Der Plan nennt „{raw}“{at}: Uw {value} W/(m²K).',
    'newbuild.contra.exhaust': 'Der Plan nennt „{raw}“{at}: Abluftanlage ohne Wärmerückgewinnung.',
    'newbuild.contra.windows': 'Der Plan nennt „{raw}“{at}: Fensterlüftung, keine Lüftungsanlage.',
    'newbuild.contra.unit': 'Der Plan nennt ein anderes Lüftungsgerät: „{raw}“{at}.',
    'newbuild.contra.unitRange': 'Der Plan nennt „{raw}“{at}; sein zertifizierter Bereich deckt {flow} m³/h nicht ab.',
    'newbuild.confirm.mention': '„{raw}“{at}',
    'newbuild.confirm.tank': 'Speicher „{raw}“ im beheizten Volumen gezeichnet{room}',
    'newbuild.room': ' ({room})',
    'newbuild.unitSource.phi': 'Zertifikat des Passive House Institute (Komponentendatenbank, abgerufen am 28.11.2026)',
    'doubt.newbuild.confirmed': 'Vom Plan bestätigt: {what}',
    'doubt.newbuild.notWritten': 'Der Plan sagt dazu nichts: Annahme für einen Neubau.',
    'doubt.newbuild.byUser': 'Von Ihnen festgelegt; weiterhin änderbar.',
    'doubt.windows.questionConfirmed': 'Fenster: von Ihnen bestätigte Werte. Ändern?',
    'doubt.heating.questionConfirmed': 'Heizung und Warmwasser: von Ihnen bestätigt. Ändern?',
    'doubt.ventilation.questionConfirmed': 'Lüftung: von Ihnen bestätigt. Ändern?',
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
  /** Ce qui la confirme (texte court cité dans la source) et sa confiance ; null : rien. */
  confirmation: { what: string; confidence: number } | null;
  /** Ce que dit la planche, proposé à la place de l'hypothèse quand elle la contredit. */
  plan: Partial<ProjectAnswers>;
  /** Endroit de la mention qui contredit (sinon qui confirme). */
  where: NewBuildWhere | null;
  /** Appareil de ventilation nommé sur la planche et présent dans la gamme proposée. */
  unit?: VentilationUnit;
}

export type NewBuildFindings = Record<NewBuildId, NewBuildFinding>;

/** Champs de chaque hypothèse ; le premier dit si l'hypothèse est appliquée. */
export const NEW_BUILD_FIELDS: Readonly<Record<NewBuildId, readonly (keyof ProjectAnswers)[]>> = {
  windows: ['windowGeneration'],
  heating: ['heatGenerator', 'heatEmission', 'emissionTemps', 'hotWater', 'hotWaterStorageInside'],
  ventilation: ['ventilation', 'ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower', 'airtightness'],
};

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

/** Appareil de la gamme écrit sur une ligne (fabricant ou nom de gamme, et modèle). */
export function unitInText(text: string): VentilationUnit | null {
  const f = fold(text).replace(/[\s_-]+/g, '');
  return VENTILATION_UNITS.find((u) => f.includes(fold(u.model).replace(/[\s_-]+/g, ''))) ?? null;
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
 * lecture accepte aussi l'identifiant de la gamme (« zehnder-comfoair-q350 ») et ignore la casse et les espaces en
 * trop. null : autre appareil (hors de la gamme) ou rien.
 */
export function ventilationUnitByName(name: string | null | undefined): VentilationUnit | null {
  const d = (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!d) return null;
  return VENTILATION_UNITS.find((u) => u.id === d || ventilationUnitName(u).toLowerCase() === d) ?? null;
}

/**
 * Ce que la planche dit de chaque hypothèse. `flow` : débit de dimensionnement du logement (m³/h), pour juger un
 * appareil nommé. Sans lecture : rien (ni contradiction ni confirmation).
 */
export function analyzeNewBuild(reading: SheetReading | undefined, sheets: readonly PlanSheet[], lang: Lang, flow = 0): NewBuildFindings {
  const out: NewBuildFindings = { windows: empty(), heating: empty(), ventilation: empty() };
  if (!reading) return out;
  const views = reading.views ?? [];
  const eq = reading.equipment ?? [];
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
    for (const m of mentions.filter((x) => x.topic === 'glazing' && (x.value === 'ug' || x.value === 'uw') && x.number !== undefined)) {
      // Ug écrit égal à la valeur d'usage : il la confirme ; tout autre Ug, ou un Uw écrit, est à reprendre.
      if (m.value === 'ug' && Math.abs(m.number! - WINDOW_USAGE.ug) < 1e-6) continue;
      reasons.push(t(lang, m.value === 'ug' ? 'newbuild.contra.ug' : 'newbuild.contra.uw', { raw: m.raw, at: at(m), value: formatNumber(m.number!, 2) }));
      first ??= m;
    }
    if (reasons.length > 0) {
      f.contradiction = [...new Set(reasons)].join(' ');
      f.where = where(first!);
    } else {
      const ok = [...of('glazing', 'triple'), ...mentions.filter((x) => x.topic === 'glazing' && x.value === 'ug')];
      const m = ok[0];
      if (m) {
        f.confirmation = { what: t(lang, 'newbuild.confirm.mention', { raw: m.raw, at: at(m) }), confidence: 0.7 };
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
    const ground = of('heating', 'heat-pump-ground')[0];
    const KIND_OF: Partial<Record<HeatGenerator, ReadEquipment['kind']>> = {
      'gas-condensing': 'gas',
      'oil-condensing': 'oil',
      pellets: 'pellets',
      'district-heating': 'district-heating',
      'heat-pump-ground': 'heat-pump',
    };
    if (ground) {
      reasons.push(t(lang, 'newbuild.contra.generator', { raw: ground.raw, at: at(ground), generator: t(lang, 'doubt.generator.heat-pump-ground') }));
      f.plan.heatGenerator = 'heat-pump-ground';
      first = ground;
    } else if (gen && gen.value !== 'heat-pump-air') {
      const kind = KIND_OF[gen.value];
      const e = eq.find((x) => x.kind === kind) ?? null;
      const named = t(lang, `doubt.generator.${gen.value}`);
      reasons.push(t(lang, 'newbuild.contra.generator', { raw: e?.raw ?? '', at: e ? at(e) : '', generator: named.startsWith('doubt.') ? gen.value : named }));
      f.plan.heatGenerator = gen.value;
      first = e;
    } else if (pumps.length === 0) {
      const boiler = eq.find((x) => x.kind === 'boiler');
      const stove = of('heating', 'stove')[0];
      if (boiler) {
        reasons.push(t(lang, 'newbuild.contra.boiler', { raw: boiler.raw, at: at(boiler) }));
        first = boiler;
      } else if (stove) {
        reasons.push(t(lang, 'newbuild.contra.stove', { raw: stove.raw, at: at(stove) }));
        first = stove;
      }
    }
    // Eau chaude : chauffe-eau séparé ou capteurs solaires écrits.
    const electric = of('hot-water', 'electric')[0];
    const hpwh = of('hot-water', 'heat-pump-water-heater')[0];
    if (electric) {
      reasons.push(t(lang, 'newbuild.contra.electric', { raw: electric.raw, at: at(electric) }));
      f.plan.hotWater = 'separate-electric';
      first ??= electric;
    } else if (hpwh) {
      reasons.push(t(lang, 'newbuild.contra.hpwh', { raw: hpwh.raw, at: at(hpwh) }));
      f.plan.hotWater = 'separate-heat-pump';
      first ??= hpwh;
    }
    const solar = eq.find((x) => x.kind === 'solar-thermal');
    if (solar) {
      reasons.push(t(lang, 'newbuild.contra.solar', { raw: solar.raw, at: at(solar) }));
      first ??= solar;
    }
    // Ballon : sa place face au contour chauffé et aux locaux non chauffés de la feuille où il est dessiné.
    const tanks = eq.filter((x) => x.kind === 'hot-water-tank' && !ELECTRIC_TANK.test(fold(x.raw)));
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
      first ??= e;
    }
    if (reasons.length > 0) {
      f.contradiction = reasons.join(' ');
      if (first) f.where = where(first);
    } else {
      const parts: string[] = [];
      let confidence = 0;
      const pump = pumps[0];
      if (pump && gen?.value === 'heat-pump-air') {
        parts.push(t(lang, 'newbuild.confirm.mention', { raw: pump.raw, at: at(pump) }));
        confidence = gen.confidence;
        f.where = where(pump);
      }
      if (inside) {
        parts.push(t(lang, 'newbuild.confirm.tank', { raw: inside.e.raw, room: inside.place.room ? t(lang, 'newbuild.room', { room: inside.place.room }) : '' }));
        if (!f.where) f.where = where(inside.e);
      }
      if (parts.length > 0) f.confirmation = { what: parts.join(' ; '), confidence };
    }
  }

  // ── Ventilation ──
  {
    const f = out.ventilation;
    const reasons: string[] = [];
    let first: ReadSystemMention | null = null;
    for (const value of ['exhaust', 'windows'] as const) {
      const m = of('ventilation', value)[0];
      if (!m || f.plan.ventilation) continue;
      reasons.push(t(lang, value === 'exhaust' ? 'newbuild.contra.exhaust' : 'newbuild.contra.windows', { raw: m.raw, at: at(m) }));
      f.plan.ventilation = value;
      first ??= m;
    }
    const sys = reading.systems?.ventilation ?? null;
    if (!f.plan.ventilation && sys && sys.value !== 'balanced-hr') {
      const e = eq.find((x) => x.kind === 'ventilation-unit');
      reasons.push(t(lang, 'newbuild.contra.exhaust', { raw: e?.raw ?? '', at: e ? at(e) : '' }));
      f.plan.ventilation = sys.value;
    }
    const named = of('ventilation', 'unit')[0];
    if (!f.plan.ventilation && named) {
      const unit = unitInText(named.raw);
      if (unit && (flow <= 0 || (flow >= unit.minFlow && flow <= unit.maxFlow))) {
        f.unit = unit;
        f.confirmation = { what: t(lang, 'newbuild.confirm.mention', { raw: named.raw, at: at(named) }), confidence: 0.7 };
        f.where = where(named);
      } else {
        reasons.push(t(lang, unit ? 'newbuild.contra.unitRange' : 'newbuild.contra.unit', { raw: named.raw, at: at(named), flow: formatNumber(flow, 0) }));
        f.plan.ventilation = 'balanced-hr';
        f.plan.ventilationUnit = named.raw;
        first ??= named;
      }
    }
    if (reasons.length > 0) {
      f.contradiction = reasons.join(' ');
      if (first) f.where = where(first);
    } else if (!f.confirmation) {
      const m = of('ventilation', 'balanced-hr')[0];
      const e = eq.find((x) => x.kind === 'ventilation-unit');
      if (m) {
        f.confirmation = { what: t(lang, 'newbuild.confirm.mention', { raw: m.raw, at: at(m) }), confidence: 0.7 };
        f.where = where(m);
      } else if (e && sys?.value === 'balanced-hr') {
        f.confirmation = { what: t(lang, 'newbuild.confirm.mention', { raw: e.raw, at: at(e) }), confidence: sys.confidence };
        f.where = boxAt(e.at, e.page);
      }
    }
  }
  return out;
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

/** Réponses posées par une hypothèse ou lues sur la planche, que le dossier et les cartes réutilisent. */
interface Put {
  <K extends keyof ProjectAnswers>(key: K, value: ProjectAnswers[K] | null | undefined, how: ProposedAnswer): void;
}

function writer(answers: ProjectAnswers): Put {
  return (key, value, how) => {
    if (value === null || value === undefined || confirmedValue(answers, key)) return;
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
  const put = writer(answers);
  const resolved = answers.resolvedDoubts ?? {};
  const hypothesis = (f: NewBuildFinding, confidence = 0): ProposedAnswer =>
    f.confirmation && confidence > 0
      ? { confidence, source: t(lang, 'newbuild.source.confirmed', { what: f.confirmation.what }), assumption: NEW_BUILD_MARK }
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
    } else put('windowGeneration', 'triple', hypothesis(f, f.confirmation?.confidence ?? 0));
  }

  // ── Chauffage et eau chaude ──
  if (!resolved.heating) {
    const f = findings.heating;
    const otherRead = readOther('heatGenerator', 'heat-pump-air') || readOther('hotWater', 'with-heating');
    if (f.contradiction || otherRead) {
      if (f.contradiction) {
        const plan = fromPlan(f);
        put('heatGenerator', f.plan.heatGenerator ?? null, plan);
        put('hotWater', f.plan.hotWater ?? null, plan);
        put('hotWaterStorageInside', f.plan.hotWaterStorageInside ?? null, plan);
      }
    } else {
      const base = hypothesis(f);
      put('heatGenerator', 'heat-pump-air', hypothesis(f, f.confirmation?.confidence ?? 0));
      put('hotWater', 'with-heating', base);
      put('hotWaterStorageInside', true, base);
      // Émission et températures : les propositions d'usage d'une pompe à chaleur, hypothèses elles aussi.
      put('heatEmission', 'floor-heating', base);
      put('emissionTemps', '35/28', base);
    }
  }

  // ── Ventilation ──
  if (!resolved.ventilation) {
    const f = findings.ventilation;
    if (f.contradiction || readOther('ventilation', 'balanced-hr')) {
      if (f.contradiction) {
        const plan = fromPlan(f);
        put('ventilation', f.plan.ventilation ?? null, plan);
        put('ventilationUnit', f.plan.ventilationUnit ?? null, plan);
        if (f.plan.ventilation === 'balanced-hr' && flow > 0) put('ventilationFlow', flow, { confidence: 0, source: flowSource(an, lang), assumption: NEW_BUILD_MARK });
      }
    } else if (flow > 0) {
      put('ventilation', 'balanced-hr', hypothesis(f, f.confirmation?.confidence ?? 0));
      put('ventilationFlow', flow, { confidence: 0, source: flowSource(an, lang), assumption: NEW_BUILD_MARK });
      put('airtightness', 'class-a-with-ventilation', hypothesis(f));
      const unit = f.unit ?? pickVentilationUnit(flow);
      if (unit) putUnit(put, unit, flow, lang, f.unit ? f : null);
    }
  }
  if (answers.proposed && Object.keys(answers.proposed).length === 0) delete answers.proposed;
  return { ...project, answers };
}

function flowSource(an: number, lang: Lang): string {
  return t(lang, 'newbuild.source.flow', { n: formatNumber(MIN_AIR_CHANGE, 2), an: formatNumber(an, 1), h: formatNumber(AIR_VOLUME_HEIGHT, 1) });
}

/** Pose l'appareil et ses valeurs certifiées ; `named` : appareil écrit sur la planche (sa source le dit). */
function putUnit(put: Put, unit: VentilationUnit, flow: number, lang: Lang, named: NewBuildFinding | null): void {
  const name = ventilationUnitName(unit);
  const source = named
    ? t(lang, 'newbuild.source.unitNamed', { unit: name, source: unitSourceText(unit, lang) })
    : t(lang, 'newbuild.source.unit', { unit: name, flow: formatNumber(flow, 0), source: unitSourceText(unit, lang) });
  // Appareil nommé sur la planche : lu (pas une hypothèse), il ne suit pas An ; ses valeurs restent celles du certificat.
  const how: ProposedAnswer = named ? { confidence: named.confirmation?.confidence ?? 0.7, source } : { confidence: 0, source, assumption: NEW_BUILD_MARK };
  put('ventilationUnit', name, how);
  put('heatRecovery', unit.heatRecovery, { confidence: 0, source, assumption: NEW_BUILD_MARK });
  put('fanPower', unit.specificPower, { confidence: 0, source, assumption: NEW_BUILD_MARK });
}

/**
 * Tant que la ventilation est une hypothèse de construction neuve, son débit suit An (réponse sur l'escalier,
 * correction d'un contour) et, si l'appareil est celui de la gamme choisi par l'outil, l'appareil suit le débit.
 * Débit hors de la gamme : l'appareil est retiré (la question de ventilation est alors posée). Rend le même objet
 * quand rien ne change.
 */
export function followNewBuildAssumptions(project: Project, lang: Lang): Project {
  const a = project.answers;
  if (a.occasion !== 'new' || !isNewBuildAssumed(a, 'ventilationFlow')) return project;
  const an = netArea(project, lang);
  const flow = designAirFlow(an);
  if (!(flow > 0)) return project;
  const unitFollows = !a.ventilationUnit || isNewBuildAssumed(a, 'ventilationUnit');
  const current = ventilationUnitByName(a.ventilationUnit);
  const next = unitFollows ? pickVentilationUnit(flow) : current;
  if (flow === a.ventilationFlow && (next?.id ?? null) === (current?.id ?? null)) return project;
  const answers: ProjectAnswers = { ...a, proposed: { ...(a.proposed ?? {}) } };
  answers.ventilationFlow = flow;
  answers.proposed!.ventilationFlow = { confidence: 0, source: flowSource(an, lang), assumption: NEW_BUILD_MARK };
  if (unitFollows) {
    for (const key of ['ventilationUnit', 'heatRecovery', 'fanPower'] as const) {
      if (!isNewBuildAssumed(a, key) && a[key] !== null && a[key] !== undefined) continue;
      answers[key] = null;
      delete answers.proposed![key];
    }
    if (next && a.ventilation === 'balanced-hr') putUnit(writer(answers), next, flow, lang, null);
  }
  return { ...project, answers };
}

/** Retire les hypothèses de construction neuve encore non confirmées (le bâtiment s'avère existant). */
export function removeNewBuildAssumptions(project: Project): Project {
  const a = project.answers;
  const keys = Object.keys(a.proposed ?? {}).filter((k) => isNewBuildAssumed(a, k));
  if (keys.length === 0) return project;
  const answers = { ...a, proposed: { ...a.proposed } } as ProjectAnswers;
  for (const k of keys) {
    (answers as unknown as Record<string, unknown>)[k] = null;
    delete answers.proposed![k];
  }
  if (Object.keys(answers.proposed!).length === 0) delete answers.proposed;
  return { ...project, answers };
}

/** Heures de fonctionnement retenues pour une ventilation mécanique de logement. */
export const NEW_BUILD_VENTILATION_HOURS = VENTILATION_HOURS_PER_DAY;
