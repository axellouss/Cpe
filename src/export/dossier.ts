/**
 * Dossier CPE : tout ce qu'il faut saisir dans LuxEeB-Tool 6.25, une section par feuille de l'outil et dans son
 * ordre, colonnes aux libellés de l'outil. Chaque valeur porte sa provenance, sa confiance, son doute et sa source ;
 * le dossier finit par les pré-contrôles du « Plausibilitätscheck » et la liste des hypothèses à confirmer.
 *
 * Ce dossier PRÉPARE la saisie : le passeport officiel sort de LuxEeB-Tool, établi par un expert agréé. Les valeurs U
 * et Uw sont des pré-calculs ; les classes énergétiques ne sont pas calculées ici.
 *
 * Fonction pure.
 */
import {
  FX_OBSERVED,
  LUXEEB_CALCULATED_SLOTS,
  LUXEEB_COLUMNS,
  LUXEEB_LAYER_SLOTS,
  LUXEEB_OWN_VALUE_SLOTS,
  LUXEEB_ELEMENT_LABEL,
  LUXEEB_REGULATION,
  LUXEEB_TOOL_VERSION,
  PLAUSIBILITY_625,
  SHEETS_625,
  basisOfProvenance,
  bilingual,
  luxeebTypeOf,
  type Dossier,
  type DossierBasis,
  type DossierAssumption,
  type DossierColumn,
  type DossierField,
  type DossierSection,
  type DossierSheetKey,
  type DossierTable,
  type DossierValue,
  type LuxeebElementType,
  type PlausibilityCheck,
} from '../core/cpe';
import { CONFIDENCE_SINGLE_SOURCE, type SheetReading } from '../core/reading';
import type { Construction, EnvelopeRow, Lang, LuxeebSheets, PlanSheet, Project, Provenance, Sourced, WindowType } from '../core/types';
import { collectDoubts, deriveSheets, VENTILATION_HOURS_PER_DAY } from '../engine';
import { doubtDecision } from '../engine/doubtAnswer';
import { heightFromOf } from '../engine/provenance';
import { deniesFloorHeating, NEW_BUILD_IDS, newBuildReview, newBuildReviewText, type NewBuildId } from '../engine/newbuild';
import { computeU, isPrecalculatedUw, meanU } from '../engine/uvalue';
import { t } from '../i18n';
import { answerProvenance, enumText, inferredAbsence, integerText, isToolGuess, toolGuessText, yesNoText } from './answers';
import { cleanText, excelSafeText, luxeebNumber, luxeebOrientation, luxeebUValue } from './format';
import './messages';
import { luxeebEnvelopeRows } from './paste';
import { colon, currentUw, fanPowerText, flowDigits, flowOutOfRange, flowText, presentedProject, recoveryText, uwMissingInputs } from './presented';

// ───────────────────────────── Valeurs ─────────────────────────────

/** Confiance d'une valeur sourcée : mesurée si elle l'a été, sinon d'après sa provenance. */
function confidenceOf(from: Provenance | null, measured?: number): number | null {
  if (measured !== undefined) return measured;
  if (from === null) return null;
  if (from === 'user') return 1;
  if (from === 'default' || from === 'estimate') return 0;
  return null;
}

type Extra = { confidence?: number; doubt?: string | null; source?: string; basis?: DossierBasis };

function val(text: string, from: Provenance | null, extra: Extra & { number?: number } = {}): DossierValue {
  const out: DossierValue = { text, from: text === '' && from === null ? null : from, confidence: confidenceOf(text === '' ? null : from, extra.confidence) };
  if (extra.number !== undefined && Number.isFinite(extra.number)) out.number = extra.number;
  const basis = text === '' ? null : (extra.basis ?? basisOfProvenance(out.from));
  if (basis) out.basis = basis;
  if (extra.doubt) out.doubt = extra.doubt;
  if (extra.source) out.source = extra.source;
  return out;
}

const EMPTY: DossierValue = { text: '', from: null, confidence: null };

function num(value: number | null | undefined, from: Provenance | null, digits = 2, extra: Extra = {}): DossierValue {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY;
  return val(luxeebNumber(value, digits), from, { ...extra, number: value });
}

function sourced(s: Sourced<number> | null | undefined, digits = 2): DossierValue {
  if (!s) return EMPTY;
  return num(s.value, s.from, digits, { ...(s.confidence !== undefined ? { confidence: s.confidence } : {}), doubt: s.doubt ?? null, ...(s.source ? { source: s.source } : s.note ? { source: s.note } : {}) });
}

function text(value: string | null | undefined, from: Provenance | null = 'user'): DossierValue {
  const clean = cleanText(value ?? '');
  return clean ? val(excelSafeText(clean), from) : EMPTY;
}

/**
 * Facteur de température Fx : 1,00 contre l'air extérieur est FIXÉ par l'outil (jamais une hypothèse) ; les autres
 * (0,80 vers un local non chauffé) sont des observations d'un CPE de référence, à vérifier : hypothèses d'usage.
 */
function fxValue(fx: number | undefined, lang: Lang): DossierValue {
  if (fx === undefined) return EMPTY;
  if (fx === 1) return num(1, 'calc', 2, { confidence: 1, basis: 'tool', source: t(lang, 'export.dossier.fxTool') });
  return num(fx, 'default', 2, { source: t(lang, 'export.dossier.fxObserved') });
}

/** « Anzahl » d'une zone ou d'un volume : une par niveau, convention fixée par l'outil (ni lue, ni saisie). */
const ONE_PER_STOREY: DossierValue = num(1, 'calc', 0, { confidence: 1, basis: 'tool' });

/** Nombre d'hypothèses à vérifier d'un dossier : LE compte, le même pour l'écran, le CSV et le rapport. */
export function countAssumptions(dossier: Pick<Dossier, 'assumptions'>): number {
  return new Set(dossier.assumptions.map((a) => a.key)).size;
}

function col(key: string, label: { de: string; fr: string }): DossierColumn {
  return { key, de: label.de, fr: label.fr };
}

/** Colonne qui nomme la ligne (numéro, nom, type, repère) : pas une valeur à juger (core/cpe `identifier`). */
function idCol(key: string, label: { de: string; fr: string }): DossierColumn {
  return { ...col(key, label), identifier: true };
}

function field(key: string, label: { de: string; fr: string }, value: DossierValue): DossierField {
  return { key, de: label.de, fr: label.fr, value };
}

const L = (de: string, fr: string): { de: string; fr: string } => ({ de, fr });

// Clés écrites en toutes lettres (le test du dictionnaire les retrouve dans le code).
const ATTACHMENT_KEY = { 'one-side': 'export.dossier.attachment.oneSide', other: 'export.dossier.attachment.other' } as const;
const AIRTIGHTNESS_KEY = { 'class-a-with-ventilation': 'export.dossier.airtightness.classA', measured: 'export.dossier.airtightness.measured' } as const;
const BRIDGES_KEY = { '0.10': 'export.dossier.thermalBridges.flat010', '0.05': 'export.dossier.thermalBridges.flat005', '0.03': 'export.dossier.thermalBridges.din003', detailed: 'export.dossier.thermalBridges.detailed' } as const;
// Libellés des réponses proposées (clés écrites en toutes lettres pour le test du dictionnaire).
const PROPOSED_LABEL_KEY: Readonly<Record<string, string>> = {
  projectName: 'export.dossier.proposed.projectName',
  street: 'export.dossier.proposed.street',
  postcode: 'export.dossier.proposed.postcode',
  locality: 'export.dossier.proposed.locality',
  buildingType: 'export.dossier.proposed.buildingType',
  dwellings: 'export.dossier.proposed.dwellings',
  occasion: 'export.dossier.proposed.occasion',
  yearBuilt: 'export.dossier.proposed.yearBuilt',
  heatGenerator: 'export.dossier.proposed.heatGenerator',
  hotWater: 'export.dossier.proposed.hotWater',
  ventilation: 'export.dossier.proposed.ventilation',
  photovoltaic: 'export.dossier.proposed.photovoltaic',
  solarThermal: 'export.dossier.proposed.solarThermal',
  attachment: 'export.dossier.proposed.attachment',
  heatEmission: 'export.dossier.proposed.heatEmission',
  emissionTemps: 'export.dossier.proposed.emissionTemps',
  hotWaterStorageInside: 'export.dossier.proposed.hotWaterStorageInside',
  thermalBridges: 'export.dossier.proposed.thermalBridges',
  thermalMass: 'export.dossier.proposed.thermalMass',
  windowGeneration: 'export.dossier.proposed.windowGeneration',
  ventilationUnit: 'export.dossier.proposed.ventilationUnit',
  ventilationFlow: 'export.dossier.proposed.ventilationFlow',
  heatRecovery: 'export.dossier.proposed.heatRecovery',
  fanPower: 'export.dossier.proposed.fanPower',
  airtightness: 'export.dossier.proposed.airtightness',
};
/** Groupe de libellés (export.enum.<groupe>) de chaque réponse à choix. */
const ENUM_GROUP: Readonly<Record<string, string>> = {
  buildingType: 'buildingType',
  occasion: 'occasion',
  heatGenerator: 'generator',
  heatEmission: 'emission',
  hotWater: 'hotWater',
  ventilation: 'ventilation',
  windowGeneration: 'windowGeneration',
};
const MASS_KEY = { heavy: 'export.dossier.thermalMass.heavy', other: 'export.dossier.thermalMass.other' } as const;

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ───────────────────────────── Dossier ─────────────────────────────

export interface DossierOptions {
  /** Lecture de la planche, pour les questions encore ouvertes. */
  reading?: SheetReading;
  /** Relevé déjà calculé (sinon recalculé). */
  derived?: LuxeebSheets;
}

/** Le dossier CPE complet, feuille par feuille dans l'ordre de LuxEeB-Tool 6.25. */
export function buildDossier(input: Project, sheets: readonly PlanSheet[], lang: Lang, options: DossierOptions = {}): Dossier {
  // Ventilation encore supposée (construction neuve) : son débit et son appareil suivent la surface An du projet ;
  // un appareil supposé hors de sa plage certifiée a une source qui le dit (export/presented).
  const project = presentedProject(input, lang);
  const sep = colon(lang);
  const outOfRange = flowOutOfRange(project.answers, lang);
  const derived = options.derived ?? deriveSheets(project, lang);
  const model = project.model;
  const a = project.answers;
  // Chaque hypothèse n'est listée qu'UNE fois (par sa clé), même si plusieurs feuilles la montrent.
  const assumptions: DossierAssumption[] = [];
  const listed = new Set<string>();
  const push = (x: DossierAssumption): void => {
    if (listed.has(x.key)) return;
    listed.add(x.key);
    assumptions.push(x);
  };
  // Menuiseries d'une construction neuve : le triple vitrage est une hypothèse de construction neuve ; les valeurs
  // d'usage des fenêtres et des portes sont listées dans ce groupe, avec cette source.
  const windowsNewBuild = a.proposed?.windowGeneration?.assumption === 'new-build';
  const NEW_BUILD_KEY = /^(window:|own:door)/;
  const assume = (key: string, sheet: DossierSheetKey, what: string, s: { from: Provenance; source?: string; note?: string } | null | undefined): void => {
    if (s && (s.from === 'default' || s.from === 'estimate')) {
      const source = s.source ?? s.note ?? t(lang, 'export.dossier.assumption.noSource');
      if (windowsNewBuild && NEW_BUILD_KEY.test(key)) push({ key, sheet, text: what, source: t(lang, 'export.dossier.newBuild.windows', { source }), group: 'new-build' });
      else push({ key, sheet, text: what, source });
    }
  };

  // Réponse du questionnaire : « vous » si l'utilisateur l'a donnée ou confirmée ; « lu » (avec sa confiance) si la
  // lecture l'a seulement proposée ; hypothèse (confiance 0) pour « je ne sais pas ».
  const answerFrom = (...keys: string[]): { from: Provenance; confidence?: number; source?: string } => answerProvenance(a, ...keys);
  const answerText = (value: string | null | undefined, ...keys: string[]): DossierValue => {
    const clean = cleanText(value ?? '');
    if (!clean) return EMPTY;
    const how = answerFrom(...keys);
    return val(excelSafeText(clean), how.from, { ...(how.confidence !== undefined ? { confidence: how.confidence } : {}), ...(how.source ? { source: how.source } : {}) });
  };

  const answerNumber = (value: number | null | undefined, digits: number, ...keys: string[]): DossierValue => {
    if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY;
    const how = answerFrom(...keys);
    return num(value, how.from, digits, { ...(how.confidence !== undefined ? { confidence: how.confidence } : {}), ...(how.source ? { source: how.source } : {}) });
  };

  const sections = new Map<DossierSheetKey, DossierSection>();
  for (const info of SHEETS_625) {
    sections.set(info.key, { key: info.key, luxeebName: info.de, title: lang === 'de' ? info.de : info.fr, fields: [], tables: [], notes: [] });
  }
  const S = (k: DossierSheetKey): DossierSection => sections.get(k)!;

  // ── Informations générales ──
  S('general').fields.push(
    field('designation', L('Bezeichnung', 'Titre'), answerText(a.projectName, 'projectName')),
    field('street', L('Straße, Nr.', 'Adresse (rue)'), answerText(a.street, 'street')),
    field('postcodeLocality', L('PLZ, Ort', 'Code postal / ville'), answerText(`${a.postcode} ${a.locality}`.trim(), ...(a.postcode ? ['postcode'] : []), ...(a.locality ? ['locality'] : []))),
    field('buildingType', L('Gebäudetyp', 'Type de bâtiment'), answerText(enumText(lang, 'buildingType', a.buildingType), 'buildingType')),
    field('occasion', L('Nachweisart', 'Type de preuve'), answerText(enumText(lang, 'occasion', a.occasion), 'occasion')),
    field('yearBuilt', L('Baujahr Gebäude', 'Année de constr. bâtiment'), answerText(integerText(a.yearBuilt), 'yearBuilt')),
    field('dwellings', L('Wohneinheiten', 'Unités résidentielles'), answerText(integerText(a.dwellings), 'dwellings')),
    field('storeys', L('Anzahl Geschosse', 'Nombre d’étages'), model.storeys.length > 0 ? num(model.storeys.length, 'calc', 0) : EMPTY),
    field('attachment', L('Anbausituation', 'Situation d’accolement'), answerText(a.attachment ? t(lang, ATTACHMENT_KEY[a.attachment]) : null, 'attachment')),
  );

  // ── Éléments opaques (1..20) et valeurs propres (21..40) ──
  const used = new Map<string, { construction: Construction; type: LuxeebElementType; area: number }>();
  for (const c of derived.constructions) {
    const construction = model.constructions.find((x) => x.id === c.constructionId) ?? { id: c.constructionId, name: c.name, category: c.category, u: c.u };
    const type = construction.luxeebType ?? luxeebTypeOf(c.category, c.boundary);
    const key = `${c.constructionId}|${c.boundary}`;
    used.set(key, { construction: { ...construction, name: c.name }, type, area: c.area });
  }
  const opaque = [...used.values()].filter((e) => !LUXEEB_ELEMENT_LABEL[e.type].ownValue && !e.construction.ownValue);
  const own = [...used.values()].filter((e) => LUXEEB_ELEMENT_LABEL[e.type].ownValue || e.construction.ownValue);
  const C = LUXEEB_COLUMNS.opaque;
  const elements: DossierTable = {
    key: 'elements',
    columns: [idCol('nr', L('Nr.', 'N°')), idCol('name', L('Name', 'Nom')), idCol('type', L('Bauteiltyp', 'Type')), col('thickness', C.total), col('u', C.u), col('area', L('Fläche [m²]', 'Surface [m²]'))],
    rows: [],
  };
  const layers: DossierTable = {
    key: 'layers',
    columns: [idCol('nr', L('Nr.', 'N°')), idCol('layer', C.layer), col('name', L('Baustoff', 'Matériau')), col('lambda', C.lambda), col('thickness', C.thickness)],
    rows: [],
  };
  const ground: DossierTable = {
    key: 'ground',
    columns: [idCol('nr', L('Nr.', 'N°')), col('area', C.groundArea), col('perimeter', C.groundPerimeter), col('depth', C.groundDepth)],
    rows: [],
  };
  // Capacité de l'outil : 20 éléments calculés, 20 « Eigene Angaben », 10 couches par élément.
  if (opaque.length > LUXEEB_CALCULATED_SLOTS) S('opaque').notes.push(t(lang, 'export.dossier.note.slots', { count: opaque.length, max: LUXEEB_CALCULATED_SLOTS }));
  if (own.length > LUXEEB_OWN_VALUE_SLOTS) S('ownValues').notes.push(t(lang, 'export.dossier.note.slots', { count: own.length, max: LUXEEB_OWN_VALUE_SLOTS }));
  for (const e of opaque) {
    const n = (e.construction.layers ?? []).length;
    if (n > LUXEEB_LAYER_SLOTS) S('opaque').notes.push(t(lang, 'export.dossier.note.layerSlots', { name: e.construction.name, count: n, max: LUXEEB_LAYER_SLOTS }));
  }
  opaque.forEach((e, i) => {
    const nr = String(i + 1);
    const c = e.construction;
    const r = computeU({ ...c, luxeebType: e.type });
    const u = c.u ? sourced(c.u, 3) : r.u !== null ? num(r.u, 'calc', 3, { confidence: r.confidence }) : EMPTY;
    // Épaisseur totale : la somme des couches, calculée ; supposée dès qu'une épaisseur de couche l'est.
    const thicknessFrom: Provenance = (c.layers ?? []).some((l) => l.thicknessCm.from === 'default' || l.thicknessCm.from === 'estimate') ? 'default' : 'calc';
    if (u.text) u.text = luxeebUValue(u.number ?? 0);
    elements.rows.push({
      id: `${c.id}|${e.type}`,
      cells: [val(nr, 'calc'), text(c.name, 'calc'), val(LUXEEB_ELEMENT_LABEL[e.type].de, c.luxeebType ? 'plan' : 'calc'), r.thicknessCm > 0 ? num(r.thicknessCm, thicknessFrom, 1) : EMPTY, u, num(e.area, 'calc')],
    });
    if (!r.resistancesObserved && (c.layers ?? []).length > 0) S('opaque').notes.push(t(lang, 'export.dossier.note.rsiUnobserved', { name: c.name }));
    (c.layers ?? []).forEach((l, k) => {
      layers.rows.push({
        id: `${c.id}|${k}`,
        cells: [val(nr, 'calc'), val(String(k + 1), 'calc'), val(excelSafeText(l.name), 'plan', { doubt: l.doubt ?? null }), l.lambda ? { ...sourced(l.lambda, 3), text: luxeebNumber(l.lambda.value, 3) } : val('', null, { doubt: t(lang, 'export.dossier.lambdaMissing') }), l.thicknessUnknown ? val('', null, { doubt: t(lang, 'export.dossier.thicknessMissing') }) : sourced(l.thicknessCm, 1)],
      });
      assume(`lambda:${c.id}:${k}`, 'opaque', `${c.name} — ${l.name}${sep}λ ${l.lambda ? luxeebNumber(l.lambda.value, 3) : '?'}`, l.lambda);
    });
    if (c.ground) ground.rows.push({ id: c.id, cells: [val(nr, 'calc'), sourced(c.ground.area), sourced(c.ground.perimeter), sourced(c.ground.depth)] });
    else if (e.type === 'bodenplatte') {
      const g = derived.constructions.find((x) => x.constructionId === c.id && x.ground)?.ground;
      if (g) ground.rows.push({ id: c.id, cells: [val(nr, 'calc'), num(g.slabArea, 'calc'), num(g.perimeter, 'calc'), EMPTY] });
    }
    if (c.u && !c.layers) assume(`u:${c.id}`, 'opaque', `${c.name}${sep}U ${luxeebUValue(c.u.value)}`, c.u);
  });
  S('opaque').tables.push(elements, layers);
  if (ground.rows.length > 0) S('opaque').tables.push(ground);
  if (opaque.some((e) => (e.construction.layers ?? []).length > 0)) S('opaque').notes.push(t(lang, 'export.dossier.note.precalc'));

  S('ownValues').tables.push({
    key: 'own',
    columns: [idCol('nr', L('Nr.', 'N°')), idCol('name', L('Name', 'Nom')), idCol('type', L('Bauteiltyp', 'Type')), col('u', C.u), col('fx', LUXEEB_COLUMNS.envelope.fx)],
    rows: own.map((e, i) => {
      assume(`own:${e.construction.id}`, 'ownValues', `${e.construction.name}${sep}U ${e.construction.u ? luxeebUValue(e.construction.u.value) : '?'}`, e.construction.u);
      const fx = FX_OBSERVED[e.type];
      return {
        id: `${e.construction.id}|${e.type}`,
        cells: [val(String(21 + i), 'calc'), text(e.construction.name, 'calc'), val(LUXEEB_ELEMENT_LABEL[e.type].de, 'calc'), sourced(e.construction.u, 2), fxValue(fx, lang)],
      };
    }),
  });

  // ── Fenêtres ──
  const W = LUXEEB_COLUMNS.windows;
  const usedTypes = new Set(derived.envelope.map((r) => r.windowTypeId).filter((x): x is string => x !== null));
  const windowTypes = model.windowTypes.filter((w) => usedTypes.has(w.id));
  S('windows').tables.push({
    key: 'windows',
    columns: [idCol('name', W.name), col('mounting', W.mounting), col('width', W.width), col('height', W.height), col('frame', W.frame), col('type', W.type), col('panes', W.panes), col('ug', W.ug), col('uf', W.uf), col('psi', W.psi), col('g', W.g), col('uw', W.uw)],
    rows: windowTypes.map((w) => windowRow(w, derived, lang, assume)),
  });

  // ── Enveloppe ──
  const E = LUXEEB_COLUMNS.envelope;
  const rows = luxeebEnvelopeRows(derived.envelope);
  S('envelope').tables.push({
    key: 'envelope',
    columns: [col('element', E.element), col('count', E.count), col('length', E.length), col('widthOrArea', E.widthOrArea), col('orientation', E.orientation), col('u', E.u), col('fx', E.fx), col('deduct', E.deduct), col('area', E.area), idCol('label', L('Beschreibung', 'Repère'))],
    rows: rows.map((r) => envelopeRow(r, model, lang, doubtDecision(project, 'unheated-zone') === 'user')),
  });

  // ── Zones et volumes ──
  const Z = LUXEEB_COLUMNS.zones;
  S('zones').tables.push({
    key: 'zones',
    columns: [idCol('name', Z.name), col('count', Z.count), col('length', Z.length), col('widthOrArea', Z.widthOrArea), col('height', Z.height), col('ventilation', Z.ventilation)],
    rows: derived.zones.map((z) => {
      // Hauteur libre : sa propre provenance et sa source (lue, lue pour le niveau voisin, valeur d'usage).
      const clear = model.storeys.find((st) => st.id === z.storeyId)?.clearHeight;
      const clearCell = clear
        ? num(z.clearHeight, clear.from, 2, { ...(clear.confidence !== undefined ? { confidence: clear.confidence } : {}), ...(clear.note ? { source: clear.note } : {}) })
        : num(z.clearHeight, z.from);
      // Surface nette : SA base, pas celle de la hauteur ; une surface que vous avez comptée (escalier sans étiquette)
      // fait de la somme la vôtre, et la source dit quelle part vient de vous.
      const storey = model.storeys.find((st) => st.id === z.storeyId);
      const mine = !storey?.netAreaOverride ? (storey?.rooms ?? []).filter((r) => r.heated && r.area.from === 'user' && r.area.value > 0) : [];
      const areaCell = mine.length > 0
        ? num(z.area, 'user', 2, { source: t(lang, 'export.dossier.zoneUser', { area: luxeebNumber(mine.reduce((s, r) => s + r.area.value, 0), 2) }) })
        : num(z.area, z.areaFrom ?? z.from);
      return { id: z.id, cells: [text(z.label, 'plan'), ONE_PER_STOREY, EMPTY, areaCell, clearCell, answerText(a.ventilationUnit ?? null, 'ventilationUnit')] };
    }),
  });
  const V = LUXEEB_COLUMNS.volumes;
  S('volumes').tables.push({
    key: 'volumes',
    columns: [idCol('name', V.name), col('count', V.count), col('length', V.length), col('widthOrArea', V.widthOrArea), col('height', V.height)],
    rows: derived.volumes.map((v) => ({ id: v.id, cells: [text(v.label, 'plan'), ONE_PER_STOREY, EMPTY, num(v.area, v.from), num(v.height, v.from)] })),
  });

  // ── Ventilation, autres paramètres, installations ──
  const VT = LUXEEB_COLUMNS.ventilation;
  const n50OfOption = (): DossierValue => {
    const how = answerFrom('airtightness');
    if (how.from !== 'user') return num(0.6, how.from, 2, { ...(how.confidence !== undefined ? { confidence: how.confidence } : {}), source: t(lang, 'export.dossier.n50Tool') });
    return num(0.6, 'calc', 2, { confidence: 1, basis: 'tool', source: t(lang, 'export.dossier.n50Tool') });
  };
  S('ventilation').fields.push(
    field('kind', L('Lüftung', 'Ventilation'), answerText(enumText(lang, 'ventilation', a.ventilation), 'ventilation')),
    // Débit hors de la plage certifiée de l'appareil : dit à côté de l'appareil et du débit.
    field('unit', VT.unit, withDoubt(answerText(a.ventilationUnit ?? null, 'ventilationUnit'), outOfRange?.text)),
    field('flow', VT.flow, withDoubt(answerNumber(a.ventilationFlow, a.ventilationFlow === null || a.ventilationFlow === undefined ? 0 : flowDigits(a.ventilationFlow), 'ventilationFlow'), outOfRange?.text)),
    // Durée de fonctionnement d'une ventilation mécanique de logement : 24 h/j, une constante FIXÉE par l'outil (ni lue,
    // ni saisie, ni supposée), quelle que soit la provenance du choix de la ventilation.
    field('hours', VT.hours, a.ventilation === 'balanced-hr' || a.ventilation === 'exhaust' ? num(VENTILATION_HOURS_PER_DAY, 'calc', 0, { confidence: 1, basis: 'tool', source: t(lang, 'export.dossier.hoursTool') }) : EMPTY),
    // Rendement en pourcentage, comme LuxEeB-Tool l'affiche (« 90 % ») ; la valeur brute reste 0..1.
    field('recovery', VT.recovery, percentOf(answerNumber(a.heatRecovery, 2, 'heatRecovery'))),
    field('power', VT.power, answerNumber(a.fanPower, 2, 'fanPower')),
    field('airtightness', VT.airtightness, answerText(a.airtightness ? t(lang, AIRTIGHTNESS_KEY[a.airtightness]) : null, 'airtightness')),
    // Option « classe A » : n50 = 0,6 est fixé par l'outil (le choix de l'option, lui, est celui de l'utilisateur).
    field('n50', VT.n50, a.airtightness === 'class-a-with-ventilation' ? n50OfOption() : num(a.n50, 'user')),
  );
  const O = LUXEEB_COLUMNS.other;
  S('other').fields.push(
    field('thermalBridges', O.thermalBridges, answerText(a.thermalBridges ? t(lang, BRIDGES_KEY[a.thermalBridges]) : null, 'thermalBridges')),
    field('construction', O.construction, answerText(a.thermalMass ? t(lang, MASS_KEY[a.thermalMass]) : null, 'thermalMass')),
    field('regulation', O.regulation, val(LUXEEB_REGULATION, 'calc', { basis: 'tool', source: t(lang, 'export.dossier.regulationSource') })),
  );
  // Générateur choisi sans proposition d'émission ni de températures (autre qu'une pompe à chaleur) : rien à
  // inventer, mais jamais une case vide sans explication — à choisir dans l'outil, étiqueté « à saisir ». Quand c'est
  // la planche qui écarte le plancher chauffant, la note le dit.
  const floorDenied = deniesFloorHeating(options.reading);
  const toChoose = (v: DossierValue): DossierValue => (v.text === '' && a.heatGenerator ? val('', null, { doubt: t(lang, floorDenied ? 'export.dossier.toChooseDenied' : 'export.dossier.toChoose') }) : v);
  // Températures vides avec une émission connue (des radiateurs choisis) : c'est l'émission qui n'a pas de régime proposé.
  const tempsToChoose = (v: DossierValue): DossierValue =>
    v.text === '' && a.heatEmission ? val('', null, { doubt: t(lang, 'export.dossier.toChooseTemps', { emission: enumText(lang, 'emission', a.heatEmission) ?? '' }) }) : toChoose(v);
  S('heating').fields.push(
    field('generator', L('Wärmeerzeuger', 'Générateur'), answerText(enumText(lang, 'generator', a.heatGenerator), 'heatGenerator')),
    field('emission', L('Wärmeübergabe', 'Émission'), toChoose(answerText(enumText(lang, 'emission', a.heatEmission), 'heatEmission'))),
    field('temps', L('Auslegungstemperaturen', 'Températures'), tempsToChoose(answerText(a.emissionTemps ?? null, 'emissionTemps'))),
  );
  S('hotWater').fields.push(
    field('hotWater', L('Warmwassererzeugung', 'Production d’eau chaude'), answerText(enumText(lang, 'hotWater', a.hotWater), 'hotWater')),
    field('storageInside', L('Speicher im beheizten Bereich', 'Ballon dans le volume chauffé'), answerText(yesNoText(lang, a.hotWaterStorageInside), 'hotWaterStorageInside')),
  );
  S('auxiliary').notes.push(t(lang, 'export.dossier.note.auxiliary'));
  S('photovoltaic').fields.push(
    field('pv', L('Photovoltaik', 'Photovoltaïque'), answerText(yesNoText(lang, a.photovoltaic), 'photovoltaic')),
    field('solarThermal', L('Solarthermie', 'Solaire thermique'), answerText(yesNoText(lang, a.solarThermal), 'solarThermal')),
  );
  S('summer').notes.push(t(lang, 'export.dossier.note.summer'));

  // ── Hypothèses du modèle : hauteurs d'étage, hauteurs libres, hauteurs des portes et fenêtres, nord ──
  for (const st of model.storeys) assume(`height:${st.id}`, 'envelope', t(lang, 'export.dossier.assumption.height', { storey: st.name, value: luxeebNumber(st.grossHeight.value) }), st.grossHeight);
  for (const st of model.storeys) {
    assume(`clear:${st.id}`, 'zones', t(lang, 'export.dossier.assumption.clearHeight', { storey: st.name, value: luxeebNumber(st.clearHeight.value) }), {
      from: st.clearHeight.from,
      source: st.clearHeight.note ?? t(lang, 'export.dossier.assumption.usageHeight'),
    });
  }
  // Hauteur d'usage d'une baie (aucune hauteur lue ni saisie) : une hypothèse, toujours listée, même sans question.
  for (const st of model.storeys) {
    for (const o of st.openings) {
      const hf = heightFromOf(o);
      if (hf !== 'default' && hf !== 'estimate') continue;
      assume(`opening-height:${st.id}:${o.id}`, 'envelope', t(lang, o.kind === 'door' ? 'export.dossier.assumption.doorHeight' : 'export.dossier.assumption.windowHeight', { storey: st.name, count: o.count, width: luxeebNumber(o.width), value: luxeebNumber(o.height) }), {
        from: hf,
        source: t(lang, 'export.dossier.assumption.usageHeight'),
      });
    }
  }
  assume('north', 'envelope', t(lang, 'export.dossier.assumption.north', { value: luxeebNumber(model.northAngle.value, 0) }), model.northAngle);
  // Convention des hauteurs d'étage, choisie une fois pour tout le projet : dite, et le repli annoncé comme tel.
  if (model.heightConventionApplied) S('envelope').notes.push(t(lang, model.heightConventionApplied === 'external' ? 'export.dossier.note.heightsExternal' : 'export.dossier.note.heightsLevels'));

  // ── Contrôle de plausibilité ──
  const plausibility = plausibilityChecks(project, derived, lang);
  const P = S('plausibility');
  P.tables.push({
    key: 'plausibility',
    columns: [idCol('label', L('Kennwert', 'Grandeur')), col('value', L('Wert', 'Valeur')), col('range', L('übliche Werte', 'valeurs usuelles')), col('check', L('Check', 'Contrôle'))],
    rows: plausibility.map((c) => {
      const shown = plausibilityTexts(c);
      return {
        id: c.key,
        cells: [val(c.label, 'calc'), c.value === null ? EMPTY : val(shown.value, 'calc', { number: c.value }), val(shown.range, 'calc'), val(c.status === 'n/a' ? '' : c.status === 'P' ? 'P' : '!', 'calc')],
      };
    }),
  });
  if (plausibility.find((c) => c.key === 'aOverVe')?.status === 'n/a') P.notes.push(t(lang, 'export.dossier.note.aOverVeNotComputed'));
  if (plausibility.find((c) => c.key === 'meanU')?.status === 'n/a') P.notes.push(t(lang, 'export.dossier.note.meanUNotComputed'));

  // ── Réponses proposées et jamais confirmées : seules les VRAIES hypothèses (valeur d'usage, confiance nulle) et
  // les lectures fragiles (sous le seuil d'une source sûre), avec leur raison. Une lecture sûre n'en est pas une :
  // elle est montrée « lue » avec sa confiance dans sa feuille. ──
  const PROPOSED_SHEET: Partial<Record<string, DossierSheetKey>> = {
    heatGenerator: 'heating',
    heatEmission: 'heating',
    emissionTemps: 'heating',
    hotWater: 'hotWater',
    hotWaterStorageInside: 'hotWater',
    ventilation: 'ventilation',
    photovoltaic: 'photovoltaic',
    solarThermal: 'photovoltaic',
    thermalBridges: 'other',
    thermalMass: 'other',
    windowGeneration: 'windows',
    ventilationUnit: 'ventilation',
    ventilationFlow: 'ventilation',
    heatRecovery: 'ventilation',
    fanPower: 'ventilation',
    airtightness: 'ventilation',
  };
  for (const [key, how] of Object.entries(a.proposed ?? {})) {
    // Une hypothèse de construction neuve reste listée même confirmée par une mention de la planche — sauf si la
    // planche écrit la valeur elle-même (`read` : « Triple vitrage », « PAC air/eau ») : c'est alors une lecture.
    const newBuild = how.assumption === 'new-build' && how.read !== true;
    // Absence déduite (« pas de panneaux ») : une hypothèse, listée comme telle quelle que soit sa confiance.
    const absence = inferredAbsence(a, key);
    // Une valeur supposée par l'outil (déduite, pas écrite) est listée quelle que soit sa confiance.
    if (how.confidence >= CONFIDENCE_SINGLE_SOURCE && !newBuild && !absence && !isToolGuess(how)) continue;
    const value = (a as unknown as Record<string, unknown>)[key];
    if (value === null || value === undefined || value === '') continue;
    const labelKey = PROPOSED_LABEL_KEY[key];
    const label = t(lang, labelKey ?? 'export.dossier.proposed.answer');
    push({
      key: `proposed:${key}`,
      sheet: PROPOSED_SHEET[key] ?? 'general',
      text: `${label}${sep}${answerLabel(lang, key, value)}${key === 'ventilationUnit' && outOfRange ? ` (${outOfRange.text})` : ''}`,
      // « Proposé par la lecture » / « Lu, mais peu sûr » : seulement ce qui vient de la planche. Une réponse « je ne
      // sais pas » ou une valeur d'usage posée avec une réponse est une hypothèse de l'outil.
      source: newBuild
        ? how.source
        : absence
          ? t(lang, 'export.dossier.proposed.absence', { source: how.source })
          : isToolGuess(how)
            ? toolGuessText(lang, how.source)
            : how.confidence > 0
              ? t(lang, 'export.dossier.proposed.weak', { pct: String(Math.round(how.confidence * 100)), source: how.source })
              : t(lang, 'export.dossier.proposed.source', { source: how.source }),
      ...(newBuild ? { group: 'new-build' as const } : {}),
    });
  }
  // Les hypothèses de construction neuve forment un bloc, après les autres (ordre gardé dans chaque bloc).
  const grouped = [...assumptions.filter((x) => x.group !== 'new-build'), ...assumptions.filter((x) => x.group === 'new-build')];
  assumptions.splice(0, assumptions.length, ...grouped);

  // ── Questions déjà tranchées (réponse ou « je ne sais pas ») ──
  const answeredDoubts = Object.entries(a.resolvedDoubts ?? {}).map(([id, how]) => {
    const datum = t(lang, `doubt.${id}.datum`);
    // Hypothèse de construction neuve tranchée : ce qui est vrai (valeurs saisies, valeurs encore supposées), jamais
    // « confirmé par vous » quand des hypothèses restent.
    const nb = how !== 'unknown' && a.occasion === 'new' && (NEW_BUILD_IDS as readonly string[]).includes(id) ? capitalize(newBuildReviewText(newBuildReview(project, id as NewBuildId), lang)) : null;
    return { id, label: datum.startsWith('doubt.') ? id : datum, how, status: nb ?? t(lang, how === 'unknown' ? 'export.dossier.doubt.unknown' : 'export.dossier.doubt.user') };
  });

  // ── Questions encore ouvertes ──
  if (options.reading !== undefined || sheets.length > 0) {
    for (const d of collectDoubts(options.reading, project, sheets, lang)) {
      S(d.sheet).notes.push(t(lang, 'export.dossier.note.question', { question: d.question }));
    }
  }

  return {
    version: 2,
    lang,
    tool: { version: LUXEEB_TOOL_VERSION, regulation: LUXEEB_REGULATION },
    sections: SHEETS_625.map((s) => S(s.key)),
    plausibility,
    assumptions,
    ...(answeredDoubts.length > 0 ? { answeredDoubts } : {}),
  };
}

/** Libellé affiché d'une réponse du questionnaire : jamais la valeur brute d'une énumération (« one-side »). */
function answerLabel(lang: Lang, key: string, value: unknown): string {
  if (typeof value === 'boolean') return yesNoText(lang, value) ?? '';
  const v = String(value);
  if (key === 'attachment' && (v === 'one-side' || v === 'other')) return t(lang, ATTACHMENT_KEY[v]);
  if (key === 'thermalBridges' && v in BRIDGES_KEY) return t(lang, BRIDGES_KEY[v as keyof typeof BRIDGES_KEY]);
  if (key === 'thermalMass' && v in MASS_KEY) return t(lang, MASS_KEY[v as keyof typeof MASS_KEY]);
  if (key === 'airtightness' && v in AIRTIGHTNESS_KEY) return t(lang, AIRTIGHTNESS_KEY[v as keyof typeof AIRTIGHTNESS_KEY]);
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (key === 'ventilationFlow') return flowText(value);
    if (key === 'heatRecovery') return recoveryText(value);
    if (key === 'fanPower') return fanPowerText(value);
  }
  const group = ENUM_GROUP[key];
  return group ? (enumText(lang, group, v) ?? v) : v;
}

/** Noms des valeurs d'une fenêtre dans un texte pour l'utilisateur (jamais la clé brute « ug », « psi »). */
const WINDOW_VALUE_LABEL = { ug: 'Ug', uf: 'Uf', psi: 'Ψg', g: 'g' } as const;

/** Ajoute à une valeur le doute qui la concerne (débit hors de la plage de l'appareil…). */
function withDoubt(v: DossierValue, doubt: string | null | undefined): DossierValue {
  return doubt && v.text ? { ...v, doubt: v.doubt ? `${v.doubt} ; ${doubt}` : doubt } : v;
}

/** Rendement de récupération écrit en pourcentage (« 90 % »), la valeur brute (0..1) gardée dans `number`. */
function percentOf(v: DossierValue): DossierValue {
  return v.text && v.number !== undefined ? { ...v, text: recoveryText(v.number) } : v;
}

function windowRow(
  w: WindowType,
  derived: LuxeebSheets,
  lang: Lang,
  assume: (key: string, sheet: DossierSheetKey, what: string, s: { from: Provenance; source?: string; note?: string } | null | undefined) => void,
): { id: string; cells: DossierValue[] } {
  const g = w.geometry;
  const summary = derived.windows.find((x) => x.windowTypeId === w.id);
  const own = derived.envelope.filter((r) => r.windowTypeId === w.id);
  // Dimensions : la provenance des baies de ce type dans l'enveloppe (une hauteur supposée reste supposée).
  const sizeFrom = weakestOf(own.map((r) => r.from)) ?? 'plan';
  // Option « contre l'air extérieur » : déduite de la paroi qui porte les baies (calculée), sinon une hypothèse.
  const outside = own.length > 0 && own.every((r) => r.boundary === 'outside');
  // Uw pré-calculé refait sur les valeurs actuelles ; plus calculable (une valeur effacée) : à saisir, dit en clair.
  const uw = currentUw(w);
  const sep = colon(lang);
  for (const [k, s] of [['ug', w.ug], ['uf', w.uf], ['psi', w.psiG], ['g', w.g]] as const) {
    assume(`window:${w.id}:${k}`, 'windows', `${w.name}${sep}${WINDOW_VALUE_LABEL[k]} ${s ? (k === 'psi' ? luxeebNumber(s.value, 3) : luxeebNumber(s.value, 2)) : '?'}`, s);
  }
  // Type de fenêtre (einfach / mehrfach) et nombre de champs vitrés : écrits s'ils sont lus ou choisis, ou, supposés
  // d'après la largeur (hypothèse dite comme telle), tant que le vitrage du type est connu (Ug, ou Uw pré-calculé).
  // Vitrage contredit par la planche (valeurs d'usage retirées, rien d'écrit) : rien d'inventé, à saisir dans
  // LuxEeB-Tool — un « einfach 1 » à côté d'un « double vitrage » écrit tromperait.
  const typeKnown = !!g && (g.fensterTyp.from === 'plan' || g.fensterTyp.from === 'user' || !!w.ug || (!!uw && isPrecalculatedUw({ geometry: g, uw })));
  const typeDoubt = g && g.fensterTyp.from !== 'plan' && g.fensterTyp.from !== 'user' ? t(lang, 'export.dossier.fensterTypGuess') : null;
  if (g && typeKnown) assume(`window:${w.id}:type`, 'windows', `${w.name}${sep}${g.fensterTyp.value}`, { ...g.fensterTyp, ...(typeDoubt ? { source: typeDoubt } : {}) });
  return {
    id: w.id,
    cells: [
      text(w.name, 'calc'),
      val('Gegen außenluft', outside ? 'calc' : 'default', { source: t(lang, 'export.dossier.mountingObserved') }),
      num(g?.width ?? summary?.typicalWidth, sizeFrom),
      num(g?.height ?? summary?.typicalHeight, sizeFrom),
      g ? sourced(g.frameWidth, 3) : EMPTY,
      g && typeKnown ? val(g.fensterTyp.value, g.fensterTyp.from, { ...(g.fensterTyp.confidence !== undefined ? { confidence: g.fensterTyp.confidence } : {}), doubt: typeDoubt }) : g ? val('', null, { doubt: t(lang, 'export.dossier.fensterTypToEnter') }) : EMPTY,
      g && typeKnown ? num(g.panes, g.fensterTyp.from, 0, typeDoubt ? { doubt: typeDoubt } : {}) : EMPTY,
      sourced(w.ug),
      sourced(w.uf),
      sourced(w.psiG, 3),
      sourced(w.g),
      uw ? sourced(uw) : uwMissingInputs(w) ? val('', null, { doubt: t(lang, 'export.dossier.uwMissing') }) : EMPTY,
    ],
  };
}

/** La plus faible de plusieurs provenances ; null pour une liste vide. */
function weakestOf(list: readonly Provenance[]): Provenance | null {
  const rank: Record<Provenance, number> = { estimate: 0, default: 1, plan: 2, calc: 3, user: 4 };
  return list.length === 0 ? null : list.reduce((x, y) => (rank[y] < rank[x] ? y : x));
}

function envelopeRow(r: EnvelopeRow, model: Project['model'], lang: Lang, unheatedDecided: boolean): { id: string; cells: DossierValue[] } {
  const construction = r.constructionId ? model.constructions.find((c) => c.id === r.constructionId) : undefined;
  const type = construction ? (construction.luxeebType ?? luxeebTypeOf(construction.category, r.boundary)) : null;
  const windowType = r.windowTypeId ? model.windowTypes.find((w) => w.id === r.windowTypeId) : undefined;
  const u = construction?.u ?? (windowType ? currentUw(windowType) : null);
  const fx = type !== null ? FX_OBSERVED[type] : r.kind === 'window' ? 1 : undefined;
  const area = r.entry === 'area';
  // Paroi contre un local non chauffé : que ce local soit hors du volume chauffé est la décision de l'utilisateur
  // quand il a répondu à la question ; la nature de l'élément le dit.
  const elementFrom: Provenance = r.boundary === 'unheated' && unheatedDecided && r.from !== 'default' && r.from !== 'estimate' ? 'user' : r.from;
  return {
    id: r.id,
    cells: [
      text(r.elementName, elementFrom),
      num(r.count, r.from, 0),
      area ? EMPTY : num(r.length, r.from),
      num(area ? r.grossArea : r.width, r.from),
      // L'outil ne demande l'orientation que vers l'extérieur.
      r.boundary === 'outside' ? val(luxeebOrientation(r.orientation), r.from) : EMPTY,
      u ? { ...sourced(u, 3), text: luxeebUValue(u.value) } : EMPTY,
      fxValue(fx, lang),
      r.deduct ? val('x', r.from) : EMPTY,
      num(r.deduct ? r.grossArea : r.netArea, r.from),
      text(r.label, r.from),
    ],
  };
}

// ───────────────────────────── Plausibilitätscheck ─────────────────────────────

/** Contrôles écrits en pourcentage, comme LuxEeB-Tool les affiche (rendement de récupération). */
const PERCENT_CHECKS: ReadonlySet<string> = new Set(['heatRecovery']);

/** Valeur et plage d'un contrôle telles que le dossier et le rapport les écrivent (« 90 % », « 60–95 % »). */
export function plausibilityTexts(c: Pick<PlausibilityCheck, 'key' | 'value' | 'min' | 'max' | 'unit'>): { value: string; range: string } {
  if (PERCENT_CHECKS.has(c.key)) {
    const pct = (v: number): string => luxeebNumber(Math.round(v * 1000) / 10, Number.isInteger(Math.round(v * 1000) / 10) ? 0 : 1);
    return { value: c.value === null ? '' : recoveryText(c.value), range: `${pct(c.min)}–${pct(c.max)} %` };
  }
  const digits = c.max < 5 ? 2 : 0;
  return { value: c.value === null ? '' : luxeebNumber(c.value, digits), range: `${luxeebNumber(c.min, c.min < 5 ? 2 : 0)}–${luxeebNumber(c.max, digits)} ${c.unit}` };
}

/** Les plages imprimées par l'outil appliquées au relevé : 'P' dans la plage, 'out' hors plage, 'n/a' non calculable. */
export function plausibilityChecks(project: Project, derived: LuxeebSheets, lang: Lang): PlausibilityCheck[] {
  const tt = derived.totals;
  const an = tt.an;
  const rows = derived.envelope.filter((r) => !r.deduct);
  const sum = (list: readonly EnvelopeRow[]): number => list.reduce((s, r) => s + r.grossArea, 0);
  const roof = sum(rows.filter((r) => r.kind === 'roof' || r.kind === 'ceiling'));
  const floor = sum(rows.filter((r) => r.kind === 'floor'));
  const facade = sum(rows.filter((r) => r.kind === 'wall' && r.boundary === 'outside'));
  const storeys = Math.max(1, project.model.storeys.length);
  const model = project.model;
  // Surfaces de l'enveloppe avec U et facteur Fx, comme l'outil : Ai = Σ A·Fx et H_T / A = Σ U·A·Fx / A + ΔU_WB.
  // Un Fx que l'outil calcule lui-même (sol, B') n'est pas connu ici : les deux grandeurs restent alors « n/a ».
  const areaU = derived.envelope
    .filter((r) => r.deduct || r.netArea > 0)
    .map((r) => {
      const c = r.constructionId ? model.constructions.find((x) => x.id === r.constructionId) : undefined;
      const w = r.windowTypeId ? model.windowTypes.find((x) => x.id === r.windowTypeId) : undefined;
      const u = c?.u?.value ?? (w ? (currentUw(w)?.value ?? null) : null);
      const type = c ? (c.luxeebType ?? luxeebTypeOf(c.category, r.boundary)) : null;
      const fx = type !== null ? (FX_OBSERVED[type] ?? null) : r.kind === 'window' ? 1 : null;
      return { area: r.deduct ? r.grossArea : r.netArea, u, fx };
    });
  const fxKnown = areaU.length > 0 && areaU.every((x) => x.fx !== null);
  const ai = fxKnown ? areaU.reduce((s, x) => s + x.area * (x.fx ?? 0), 0) : null;
  const a = project.answers;
  const wb = a.thermalBridges === '0.10' || a.thermalBridges === '0.05' || a.thermalBridges === '0.03' ? Number(a.thermalBridges) : null;
  const uFx = fxKnown ? meanU(areaU.map((x) => ({ area: x.area, u: x.u === null ? null : x.u * (x.fx ?? 0) }))) : null;
  const values: Record<string, number | null> = {
    anPerStorey: an > 0 ? an / storeys : null,
    roofPerAn: an > 0 ? roof / an : null,
    floorPerAn: an > 0 ? floor / an : null,
    facadePerAn: an > 0 ? facade / an : null,
    windowPerAn: an > 0 ? tt.windowArea / an : null,
    envelopePerAn: an > 0 ? tt.envelopeArea / an : null,
    aOverVe: tt.ve > 0 && ai !== null && ai > 0 ? ai / tt.ve : null,
    windowShare: facade > 0 ? tt.windowArea / facade : null,
    meanU: uFx !== null && wb !== null ? uFx + wb : null,
    vnOverVe: tt.ve > 0 && tt.vn > 0 ? tt.vn / tt.ve : null,
    n50: a.airtightness === 'class-a-with-ventilation' ? 0.6 : a.n50,
    heatRecovery: a.ventilation === 'balanced-hr' ? (a.heatRecovery ?? null) : null,
  };
  return PLAUSIBILITY_625.map((p) => {
    const v = p.computable ? (values[p.key] ?? null) : null;
    const status: PlausibilityCheck['status'] = v === null ? 'n/a' : v >= p.min - 1e-9 && v <= p.max + 1e-9 ? 'P' : 'out';
    return { key: p.key, label: bilingual(p, lang), value: v, min: p.min, max: p.max, unit: p.unit, status };
  });
}

// ───────────────────────────── Mise à plat (CSV, rapport) ─────────────────────────────

