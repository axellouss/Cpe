/**
 * Parcours AUTOMATIQUE (logique pure, sans React) : ce que l'écran « Voici ce que j'ai lu » montre, d'où vient chaque
 * donnée et à quel point elle est sûre, où la montrer sur la planche, et comment les questions de doute du moteur
 * (engine/doubts) deviennent des cartes : réponse proposée, « pourquoi je demande », temps estimé, extrait, outil du
 * plan pour « corriger sur le plan ».
 *
 * Confiance lisible, quatre états plus « vous » et « outil » (mêmes paliers que core/reading.ts) :
 *   crossChecked  lu et recoupé : confiance ≥ 0,85 (deux signaux indépendants concordent) ;
 *   read          lu : une source, ou un calcul fait sur des valeurs lues ;
 *   tool          outil : valeur FIXÉE par LuxEeB-Tool (n50 de l'option choisie, Fx vers l'extérieur, règlement) ;
 *   assumption    hypothèse : rien sur la planche, valeur d'usage de l'outil (provenance « default » / « estimate ») ;
 *   missing       manquant : rien de lu ni de proposé ;
 *   user          vous : saisi ou confirmé par l'expert (provenance « user », ou réponse à une question).
 * Une donnée liée à une question de doute encore ouverte est en plus marquée « à vérifier ».
 */
import { SHEETS_625 } from '../../core/cpe';
import type { DossierSheetKey, LuxeebElementType } from '../../core/cpe';
import type { ElementType, Read, ReadView, SheetReading, ViewKind } from '../../core/reading';
import type { BBox, Lang, LuxeebSheets, PlanSheet, Project, ProjectAnswers, Provenance, Sourced, Vec2 } from '../../core/types';
import { sectorOfAzimuth } from '../../core/geometry';
import { DOUBT_CONFIRM, doubtDecision, evaluate, ventilationRangeWarning, ventilationUnitByName, ventilationUnitName } from '../../engine';
import { answerProvenance } from '../../export';
import { inferredAbsence } from '../../export/answers';
import { fanPowerText, flowText, recoveryText } from '../../export/presented';
import type { Doubt, DoubtId, VentilationUnit } from '../../engine';
import { formatNumber, t } from '../../i18n';
import { thicknessCm } from './numbers';
import type { Marks, PlanStepKey, ReadingStage, ReadingStageKey } from './types';
import { READING_STAGES } from './types';

// ───────────────────────────── Confiance lisible ─────────────────────────────

export type Trust = 'crossChecked' | 'read' | 'tool' | 'assumption' | 'missing' | 'user';
export const TRUSTS: readonly Trust[] = ['crossChecked', 'read', 'tool', 'assumption', 'missing', 'user'];

/** Palier « lu et recoupé » du contrat de lecture. */
const CROSS_CHECKED = 0.85;

/** Confiance d'une valeur sourcée du projet. Une valeur sans confiance mesurée et lue sur le plan reste « lu ». */
export function trustOfSourced(s: Pick<Sourced<unknown>, 'from' | 'confidence'> | null | undefined): Trust {
  if (!s) return 'missing';
  return trustOfProvenance(s.from, s.confidence);
}

export function trustOfProvenance(from: Provenance | null, confidence?: number | null): Trust {
  if (from === null) return 'missing';
  if (from === 'user') return 'user';
  if (from === 'default' || from === 'estimate') return 'assumption';
  return confidence !== undefined && confidence !== null && confidence >= CROSS_CHECKED ? 'crossChecked' : 'read';
}

/** Confiance d'une lecture : 0 = hypothèse de l'outil, ≥ 0,85 recoupé, sinon lu. */
export function trustOfRead(r: Pick<Read<unknown>, 'confidence'> | null | undefined): Trust {
  if (!r) return 'missing';
  if (r.confidence <= 0) return 'assumption';
  return r.confidence >= CROSS_CHECKED ? 'crossChecked' : 'read';
}

/** La plus faible de plusieurs confiances (une seule hypothèse suffit à faire une hypothèse). */
export function weakestTrust(list: readonly Trust[]): Trust {
  if (list.length === 0) return 'missing';
  const rank: Record<Trust, number> = { missing: 0, assumption: 1, read: 2, tool: 3, crossChecked: 4, user: 5 };
  return list.reduce((a, b) => (rank[b] < rank[a] ? b : a));
}

// ───────────────────────────── Endroits sur la planche ─────────────────────────────

/** Où une donnée a été lue : page (à partir de 1), boîte en unités de feuille (points PDF), vue qui la contient. */
export interface Anchor {
  page: number;
  box: BBox;
  viewId: string | null;
  /** Autres endroits allumés avec celui-ci (la baie vue en façade, en plus de son plan d'étage). */
  also?: Anchor[];
  /** Seule la VUE s'allume (cadre), sans repère sur la boîte : endroit précis inconnu dans cette vue. */
  viewOnly?: boolean;
}

const PAD = 12;

export function sameAnchor(a: Anchor | null | undefined, b: Anchor | null | undefined): boolean {
  if (!a || !b) return false;
  return a.page === b.page && a.viewId === b.viewId && a.box.minX === b.box.minX && a.box.minY === b.box.minY && a.box.maxX === b.box.maxX && a.box.maxY === b.box.maxY;
}

function boxOfPoints(points: readonly Vec2[], pad = 0): BBox | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) return null;
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

const validBox = (b: BBox | null | undefined): b is BBox =>
  !!b && [b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite) && b.maxX > b.minX && b.maxY > b.minY;

const contains = (outer: BBox, inner: BBox): boolean => inner.minX >= outer.minX - 1 && inner.minY >= outer.minY - 1 && inner.maxX <= outer.maxX + 1 && inner.maxY <= outer.maxY + 1;

/** Vue de la planche qui contient une boîte (la plus petite), ou null. */
export function viewAt(views: readonly ReadView[], page: number, box: BBox): ReadView | null {
  const inside = views.filter((v) => v.page === page && validBox(v.box) && contains(v.box, box));
  inside.sort((a, b) => area(a.box) - area(b.box));
  return inside[0] ?? null;
}

const area = (b: BBox): number => (b.maxX - b.minX) * (b.maxY - b.minY);

function anchor(reading: SheetReading | undefined, page: number | null | undefined, box: BBox | null | undefined, viewId?: string | null): Anchor | null {
  if (!validBox(box)) return null;
  const p = page ?? 1;
  return { page: p, box, viewId: viewId ?? (reading ? (viewAt(reading.views, p, box)?.id ?? null) : null) };
}

function viewAnchor(reading: SheetReading | undefined, kinds: readonly ViewKind[], pick?: (v: ReadView) => boolean): Anchor | null {
  const view = (reading?.views ?? []).find((v) => kinds.includes(v.kind) && (!pick || pick(v)));
  if (!view) return null;
  return anchor(reading, view.page, view.buildingBox ?? view.box, view.id);
}

function pointAnchor(reading: SheetReading | undefined, page: number, at: Vec2, viewId: string | null, half = 24): Anchor | null {
  return anchor(reading, page, { minX: at.x - half, minY: at.y - half, maxX: at.x + half, maxY: at.y + half }, viewId);
}

/** Feuille (vue en plan) d'un identifiant, avec sa page. */
function sheetAnchor(reading: SheetReading | undefined, sheets: readonly PlanSheet[], sheetId: string | null, box?: BBox | null): Anchor | null {
  if (!sheetId) return null;
  const sheet = sheets.find((s) => s.id === sheetId);
  if (!sheet) return null;
  const view = (reading?.views ?? []).find((v) => v.sheetId === sheetId);
  if (box) return anchor(reading, sheet.page ?? view?.page ?? 1, box, view?.id ?? null);
  if (view) return anchor(reading, view.page, view.buildingBox ?? view.box, view.id);
  return anchor(reading, sheet.page ?? 1, sheet.bbox, null);
}

const COMPOSITION_OF: Partial<Record<LuxeebElementType, ElementType[]>> = {
  aussenwand: ['external-wall'],
  'wand-unbeheizt': ['wall-to-unheated'],
  kellerwand: ['wall-to-ground'],
  dach: ['roof'],
  geschossdecke: ['ceiling-to-unheated'],
  bodenplatte: ['floor-on-ground'],
  'boden-aussen': ['floor-to-outside'],
  kellerdecke: ['floor-to-unheated'],
};

function compositionAnchor(reading: SheetReading | undefined, elements: readonly ElementType[]): Anchor | null {
  for (const c of reading?.compositions ?? []) {
    if (!elements.includes(c.element)) continue;
    for (const o of c.occurrences) {
      const a = anchor(reading, o.page, o.box, o.viewId);
      if (a) return a;
    }
  }
  return null;
}

/**
 * Endroit de la planche qui appuie une question : celui que le moteur donne (`Doubt.where`), sinon une déduction de
 * l'interface (repli) ; null si aucun endroit précis n'est connu.
 */
export function anchorOfDoubt(d: Pick<Doubt, 'id' | 'where'>, reading: SheetReading | undefined, sheets: readonly PlanSheet[]): Anchor | null {
  if (d.where) {
    const a = anchor(reading, d.where.page, d.where.box);
    if (a) return a;
  }
  return doubtAnchor(d.id, reading, sheets);
}

/** Repli : endroit déduit par l'interface quand le moteur n'en donne pas. */
export function doubtAnchor(id: DoubtId, reading: SheetReading | undefined, sheets: readonly PlanSheet[]): Anchor | null {
  const r = reading;
  const plans = sheets.filter((s) => !s.role || s.role === 'floor-plan');
  const tb = r?.titleBlock ? anchor(r, r.titleBlock.page, r.titleBlock.box) : null;
  switch (id) {
    case 'occasion':
    case 'building-type':
    case 'year':
    case 'identity':
    case 'scale':
      return tb;
    case 'north':
      return r?.north ? anchor(r, r.north.page, r.north.box) : null;
    case 'materials':
      return compositionAnchor(r, ['external-wall', 'wall-to-unheated', 'roof', 'floor-on-ground', 'floor-to-unheated', 'floor-to-outside', 'ceiling-to-unheated', 'wall-to-ground']);
    case 'bottom':
      return compositionAnchor(r, ['floor-on-ground', 'floor-to-unheated']) ?? viewAnchor(r, ['section']);
    case 'top':
    case 'renewables':
      return viewAnchor(r, ['roof-plan']) ?? viewAnchor(r, ['section']);
    case 'heights':
      return viewAnchor(r, ['section']);
    case 'openings':
    case 'opening-heights':
    case 'windows':
      return viewAnchor(r, ['elevation']);
    case 'heating': {
      const e = (r?.equipment ?? []).find((x) => x.kind === 'heat-pump') ?? (r?.equipment ?? []).find((x) => x.kind === 'hot-water-tank' || x.kind === 'boiler');
      return e ? pointAnchor(r, e.page, e.at, e.viewId) : null;
    }
    case 'ventilation': {
      const e = (r?.equipment ?? []).find((x) => x.kind === 'ventilation-unit');
      return e ? pointAnchor(r, e.page, e.at, e.viewId) : null;
    }
    case 'an-unlabelled': {
      for (const s of plans) {
        const u = (s.detected.unlabelledAreas ?? []).find((x) => x.area >= 1 && x.polygon && x.polygon.length >= 3);
        if (u?.polygon) return sheetAnchor(r, sheets, s.id, boxOfPoints(u.polygon, PAD));
      }
      return plans[0] ? sheetAnchor(r, sheets, plans[0].id) : null;
    }
    case 'unheated-zone': {
      for (const s of plans) {
        const z = (s.detected.unheatedZones ?? []).find((x) => x.polygon.length >= 3);
        if (z) return sheetAnchor(r, sheets, s.id, boxOfPoints(z.polygon, PAD));
      }
      return null;
    }
    case 'room-heated': {
      for (const s of plans) {
        const room = s.detected.rooms.find((x) => x.heatedGuess === 'ask' && !x.exterior && (x.polygon || x.at));
        if (room) return sheetAnchor(r, sheets, s.id, room.polygon ? boxOfPoints(room.polygon, PAD) : boxOfPoints([room.at!], 40));
      }
      return null;
    }
    case 'attached':
      return viewAnchor(r, ['floor-plan']);
    case 'thermal-bridges':
      return null;
  }
}

/** Boîte d'une preuve lue (cartouche : la ligne elle-même), quand elle en porte une. */
function evidenceAnchor(reading: SheetReading | undefined, read: Pick<Read<unknown>, 'evidence'> | null | undefined): Anchor | null {
  for (const e of read?.evidence ?? []) {
    if (e.box) {
      const a = anchor(reading, e.page ?? reading?.titleBlock?.page ?? 1, e.box);
      if (a) return a;
    }
  }
  return null;
}

/** Orientation d'un type de fenêtre nommé par façade (« window-W-101-120 »). */
const orientationOfType = (id: string): string | null => /^window-(N|NE|E|SE|S|SW|W|NW)-/.exec(id)?.[1] ?? null;

/**
 * Endroit d'un type de fenêtre : la première de ses baies sur le plan de son étage (position sur l'arête du contour),
 * et, quand la façade de son orientation est rattachée à une vue lue, la baie de mêmes dimensions sur cette façade.
 */
export function windowAnchor(project: Project, windowTypeId: string, reading: SheetReading | undefined, sheets: readonly PlanSheet[]): Anchor | null {
  const facade = (): Anchor | null => {
    const orient = orientationOfType(windowTypeId);
    const fv = orient ? (project.model.facadeViews ?? []).find((f) => f.orientation === orient && f.viewId) : undefined;
    const view = fv ? (reading?.views ?? []).find((v) => v.id === fv.viewId) : undefined;
    if (!view) return null;
    const type = project.model.windowTypes.find((w) => w.id === windowTypeId);
    const el = (reading?.elevations ?? []).find((e) => e.viewId === view.id);
    const w = type?.geometry?.width;
    const h = type?.geometry?.height;
    // La baie de même largeur sur la façade ; la hauteur vue en façade peut différer de la cote du plan (convention
    // de quelques centimètres) : la plus proche dans une marge de 25 cm.
    const bays = el && w && h ? el.bays.filter((b) => b.kind !== 'door' && Math.abs(b.widthM - w) < 0.08 && Math.abs(b.heightM - h) < 0.25) : [];
    const bay = bays.sort((a, b) => Math.abs(a.widthM - w!) + Math.abs(a.heightM - h!) - (Math.abs(b.widthM - w!) + Math.abs(b.heightM - h!)))[0] ?? null;
    if (bay) return anchor(reading, view.page, bay.box, view.id);
    // Baie non retrouvée : la façade s'allume comme vue, en second, sans repère sur toute sa surface.
    const whole = anchor(reading, view.page, view.buildingBox ?? view.box, view.id);
    return whole ? { ...whole, viewOnly: true } : null;
  };
  for (const st of project.model.storeys) {
    const n = st.outline.length;
    const mpu = st.metresPerUnit.value;
    for (const o of st.openings) {
      if (o.kind !== 'window' || o.windowTypeId !== windowTypeId) continue;
      const a = st.outline[o.edgeIndex];
      const b = st.outline[(o.edgeIndex + 1) % n];
      if (!a || !b || !(mpu > 0)) continue;
      const t = Math.min(1, Math.max(0, o.position));
      const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const half = Math.max(8, o.width / mpu / 2);
      const plan = sheetAnchor(reading, sheets, st.sheetId, { minX: at.x - half, minY: at.y - half, maxX: at.x + half, maxY: at.y + half });
      const f = facade();
      if (plan) return f ? { ...plan, also: [f] } : plan;
      return f;
    }
  }
  return facade();
}

/** Un endroit à montrer dans une carte, avec son nom quand la question en vise plusieurs. */
export interface DoubtPlace {
  anchor: Anchor;
  label: string | null;
}

/**
 * Endroits d'une question, un extrait par endroit : chaque surface sans étiquette sur son étage ; la baie de chaque
 * hauteur en question ; sinon l'endroit unique de la question.
 */
export function anchorsOfDoubt(d: Pick<Doubt, 'id' | 'where'>, reading: SheetReading | undefined, sheets: readonly PlanSheet[], project?: Project): DoubtPlace[] {
  if (d.id === 'an-unlabelled') {
    const out: DoubtPlace[] = [];
    for (const s of sheets.filter((x) => !x.role || x.role === 'floor-plan')) {
      const storey = project?.model.storeys.find((st) => st.sheetId === s.id);
      if (project && !storey) continue;
      for (const u of s.detected.unlabelledAreas ?? []) {
        if (!(u.area >= 1) || !u.polygon || u.polygon.length < 3) continue;
        const a = sheetAnchor(reading, sheets, s.id, boxOfPoints(u.polygon, PAD));
        if (a) out.push({ anchor: a, label: `${storey?.name ?? s.name} · ${formatNumber(u.area, 1)} m²` });
      }
    }
    if (out.length > 0) return out;
  }
  if (d.id === 'materials' && project) {
    // Un extrait par paroi en question (couche douteuse ou sans λ), sur son bloc de composition.
    const out: DoubtPlace[] = [];
    const seenBox = new Set<string>();
    for (const c of project.model.constructions) {
      if (c.category === 'door' || !(c.layers ?? []).some((l) => l.doubt || l.lambda === null)) continue;
      const a = c.luxeebType ? compositionAnchor(reading, COMPOSITION_OF[c.luxeebType] ?? []) : null;
      const key = a ? `${a.page}:${a.box.minX}:${a.box.minY}` : '';
      if (a && !seenBox.has(key)) {
        seenBox.add(key);
        out.push({ anchor: a, label: c.name });
      }
    }
    if (out.length > 0) return out;
  }
  const one = anchorOfDoubt(d, reading, sheets);
  return one ? [{ anchor: one, label: null }] : [];
}

// ───────────────────────────── Questions de doute → cartes ─────────────────────────────

/** Empreinte d'une question (mémoire de la dernière réponse montrée sur la carte, jamais une décision). */
export function doubtStamp(d: Pick<Doubt, 'id' | 'proposal' | 'options'>): string {
  return `${d.id}|${d.proposal?.value ?? ''}|${d.options.map((o) => o.value).join(',')}`;
}

/**
 * Vrai si la question est tranchée. UNE seule vérité : `answers.resolvedDoubts` du projet, écrite par le moteur
 * (applyDoubtAnswer) et défaite par « annuler », gardée par l'enregistrement et par la relecture de la planche.
 * Ce que l'interface mémorise à part (marks.doubts : la dernière valeur choisie) ne décide rien.
 */
export function isAnswered(d: Pick<Doubt, 'id'>, project: Pick<Project, 'answers'>): boolean {
  return Object.prototype.hasOwnProperty.call(project.answers.resolvedDoubts ?? {}, d.id);
}

/**
 * QUI a tranché une question, d'après le moteur (doubtDecision) : 'user' (réponse donnée ou proposition acceptée),
 * 'unknown' (« je ne sais pas » : hypothèse), null (pas tranchée). Une question tranchée d'une forme inconnue
 * (projet d'une autre version) compte comme « je ne sais pas » : jamais une confirmation par défaut.
 */
export function decisionOf(project: Pick<Project, 'answers'>, id: DoubtId): 'user' | 'unknown' | null {
  const how = doubtDecision(project, id);
  if (how !== null) return how;
  return isAnswered({ id }, project) ? 'unknown' : null;
}

/** Questions encore ouvertes, dans l'ordre du moteur. */
export function openDoubts(all: readonly Doubt[], project: Pick<Project, 'answers'>): Doubt[] {
  return all.filter((d) => !isAnswered(d, project));
}

/** Choix proposés : ceux du moteur, et la proposition en tête si elle n'en fait pas partie (année lue, valeur d'usage). */
export function choicesOf(d: Doubt): { value: string; label: string }[] {
  const options = [...d.options];
  if (d.proposal && !options.some((o) => o.value === d.proposal!.value)) options.unshift(d.proposal);
  return options;
}

/** Saisie attendue quand il n'y a rien à choisir. */
export function inputKindOf(d: Doubt): 'number' | 'text' | null {
  if (choicesOf(d).length > 0) return null;
  if (d.id === 'year' || d.id === 'heights') return 'number';
  if (d.id === 'identity') return 'text';
  return null;
}

/** Où corriger une question sur le plan : l'outil et l'étage donnés par le moteur (`Doubt.fix`), sinon le repli. */
export function fixOf(d: Pick<Doubt, 'id' | 'fix'>): { planStep: PlanStepKey; storeyId: string | null } | null {
  if (d.fix) return { planStep: d.fix.step, storeyId: d.fix.storeyId };
  const step = fixStepOf(d.id);
  return step ? { planStep: step, storeyId: null } : null;
}

/** Repli : étape de l'éditeur de plan où la donnée se corrige ; null si elle ne se corrige pas sur le plan. */
export function fixStepOf(id: DoubtId): PlanStepKey | null {
  switch (id) {
    case 'scale':
      return 'scale';
    case 'heights':
      return 'height';
    case 'openings':
    case 'opening-heights':
      return 'opening';
    case 'north':
      return 'north';
    case 'unheated-zone':
    case 'attached':
      return 'boundary';
    case 'an-unlabelled':
    case 'room-heated':
      return 'rooms';
    default:
      return null;
  }
}

/** Question qui ne porte que sur des valeurs d'usage (rien sur aucun plan) : elle se confirme d'un geste. */
export const isUsual = (d: Pick<Doubt, 'grouped'>): boolean => d.grouped;

/**
 * Questions que « accepter les propositions » peut régler d'un geste : les hypothèses d'usage (questions
 * regroupées) qui portent une PROPOSITION. Jamais une question sans proposition (matériaux à saisir, menuiseries
 * existantes, générateur non lu), donc jamais une donnée manquante « confirmée ».
 */
export function bulkAcceptable(list: readonly Doubt[]): Doubt[] {
  return list.filter((d) => d.grouped && d.proposal !== null && d.proposal.value !== '');
}

/** « Pourquoi je demande », d'après les signaux du moteur. */
/**
 * Phrase d'une question posée parce que la planche contredit une hypothèse de construction neuve : « {ce que dit la
 * planche} Je ne suppose donc pas {ce qu'elle contredit} ». Chauffage : seulement ce que la planche contredit
 * réellement (l'eau chaude seule laisse la pompe à chaleur supposée). '' sans contradiction.
 */
export function contradictionText(d: Pick<Doubt, 'id' | 'contradiction' | 'contradicted'>, lang: Lang): string {
  if (!d.contradiction) return '';
  // Ce que la planche contredit seulement en partie (l'eau chaude, le débit) : la phrase ne nie que cela ; le reste de
  // l'hypothèse (le générateur, la double flux) tient.
  const whole = d.id === 'heating' ? 'generator' : d.id === 'ventilation' ? 'system' : null;
  // Chauffage dont le GÉNÉRATEUR est contredit : la phrase nie le générateur (et ce qui est contredit avec lui), pas
  // le ballon dans le volume chauffé, que l'outil peut encore proposer.
  const parts =
    whole && d.contradicted && d.contradicted.length > 0 && (d.id === 'heating' || !d.contradicted.includes(whole))
      ? [...d.contradicted].sort((x, y) => Number(y === whole) - Number(x === whole))
      : null;
  const what = parts
    ? parts.map((p) => t(lang, `shell.assume.what.${d.id}.${p}`)).join(t(lang, 'shell.assume.what.nor'))
    : d.id === 'windows' || d.id === 'heating' || d.id === 'ventilation'
      ? t(lang, `shell.assume.what.${d.id}`)
      : t(lang, 'shell.assume.what.other');
  return t(lang, 'shell.assume.contradiction', { reason: d.contradiction, what });
}

export function whyOf(d: Doubt): string {
  // Menuiseries dont la planche contredit le triple vitrage : rien n'est supposé pour le vitrage, le texte ne parle
  // donc pas des valeurs d'un triple vitrage (partout où le « pourquoi » est montré).
  if (d.id === 'windows' && d.contradiction) return 'cards.why.windows.contradicted';
  // Chauffage contredit : le « pourquoi » dit ce que la planche écrit (un autre générateur, deux générateurs, ou
  // seulement l'eau chaude, le ballon, l'émission), jamais le texte générique d'un mot seul.
  if (d.id === 'heating' && d.contradiction && d.generatorDenied) return 'shell.doubt.why.heatingDenied';
  if (d.id === 'heating' && d.contradiction) return (d.contradicted ?? ['generator']).includes('generator') ? 'shell.doubt.why.heatingGenerator' : 'shell.doubt.why.heatingPart';
  // Un « pourquoi » propre à chaque question hors plan : ce que la planche ne dit pas, et ce que la réponse change.
  if (d.grouped || d.id === 'renewables') {
    const own: Partial<Record<DoubtId, string>> = {
      materials: 'shell.doubt.why.materials',
      windows: 'shell.doubt.why.windows',
      ventilation: 'shell.doubt.why.ventilation',
      heating: 'shell.doubt.why.heating',
      'thermal-bridges': 'shell.doubt.why.bridges',
      renewables: 'shell.doubt.why.renewables',
    };
    const key = own[d.id];
    if (key) return key;
    if (d.grouped) return 'shell.doubt.why.notOnPlan';
  }
  if (d.id === 'opening-heights' && d.options.some((o) => o.value === 'elevation')) return 'shell.doubt.why.heightConvention';
  // Surfaces sans étiquette : la géométrie les voit, les étiquettes non ; ce n'est pas une contradiction de la planche.
  if (d.id === 'an-unlabelled') return 'shell.doubt.why.unlabelled';
  const real = d.signals.filter((s) => s.strength !== 'hypothesis');
  if (real.length === 0) return d.signals.length > 0 ? 'shell.doubt.why.assumption' : 'shell.doubt.why.nothing';
  const e = evaluate(d.signals);
  if (e.contradictions.length > 0) return 'shell.doubt.why.conflict';
  return new Set(e.support.filter((s) => s.strength !== 'hypothesis').map((s) => s.group)).size >= 2 ? 'shell.doubt.why.weak' : 'shell.doubt.why.single';
}

/**
 * Temps estimé d'une carte (s) : choix 15, saisie 20, correction sur le plan 45, question regroupée 10 + 6 par ligne.
 * Estimation de conception, pas une mesure.
 */
export function secondsOf(d: Doubt): number {
  if (d.grouped) return 10 + 6 * Math.max(1, d.details.length);
  if (choicesOf(d).length > 0) return 15;
  if (inputKindOf(d)) return 20;
  return fixOf(d) ? 45 : 15;
}

export function budget(list: readonly Doubt[]): { count: number; seconds: number; minutes: number } {
  const seconds = list.reduce((n, d) => n + secondsOf(d), 0);
  return { count: list.length, seconds, minutes: Math.max(1, Math.ceil(seconds / 60)) };
}

/** Feuille de LuxEeB-Tool d'une question, avec son titre dans l'outil. */
export function sheetOf(key: DossierSheetKey, lang: Lang): { title: string; luxeeb: string } {
  const info = SHEETS_625.find((s) => s.key === key);
  return { title: info ? (lang === 'de' ? info.de : info.fr) : key, luxeeb: info?.de ?? key };
}

/**
 * Valeur à envoyer pour « confirmer » une question : la proposition quand elle fait partie des choix, sinon
 * DOUBT_CONFIRM, la valeur que le moteur attend pour « accepter la proposition telle qu'elle est » (questions
 * regroupées, valeurs d'usage).
 */
export const CONFIRM_VALUE = DOUBT_CONFIRM;
export function confirmValueOf(d: Pick<Doubt, 'proposal' | 'options'>): string {
  if (d.proposal && d.options.some((o) => o.value === d.proposal!.value)) return d.proposal.value;
  return DOUBT_CONFIRM;
}

/**
 * Paquet de cartes de la session : les questions déjà vues (dans l'ordre où elles sont venues), mises à jour par
 * les questions encore ouvertes, puis les nouvelles. Une question répondue que le moteur ne pose plus reste dans le
 * paquet (pour « précédent »), avec son dernier texte connu.
 */
export function mergeDeck(seen: readonly Doubt[], current: readonly Doubt[]): Doubt[] {
  const fresh = new Map(current.map((d) => [d.id, d]));
  const out = seen.map((d) => fresh.get(d.id) ?? d);
  for (const d of current) if (!seen.some((s) => s.id === d.id)) out.push(d);
  return out;
}

/**
 * Question « neuf ou existant » pour CORRIGER le type de preuve (ligne « Type de preuve » de l'écran « lu », parcours
 * guidé) : celle que le moteur pose quand elle est ouverte, sinon la même, à deux choix. La réponse passe par
 * applyDoubtAnswer, qui applique (neuf) ou retire (existant) les hypothèses de construction neuve.
 */
export function occasionDoubt(lang: Lang, open?: readonly Doubt[]): Doubt {
  const asked = open?.find((d) => d.id === 'occasion');
  if (asked) return asked;
  return {
    id: 'occasion',
    sheet: 'general',
    impact: 'high',
    grouped: false,
    datum: t(lang, 'shell.ov.f.occasion'),
    question: t(lang, 'shell.q.context.occasion'),
    proposal: null,
    options: (['new', 'existing'] as const).map((value) => ({ value, label: t(lang, `shell.q.occasion.${value}`) })),
    details: [],
    effect: null,
    effectShare: null,
    confidence: 0,
    signals: [],
  };
}

// ───────────────────────────── Progression de la lecture ─────────────────────────────

export function pendingStages(): ReadingStage[] {
  return READING_STAGES.map((key, i) => ({ key, status: i === 0 ? 'running' : 'pending' }));
}

export function setStage(stages: readonly ReadingStage[], key: ReadingStageKey, status: ReadingStage['status'], detail?: ReadingStage['detail']): ReadingStage[] {
  return stages.map((s) => (s.key === key ? (detail ? { key, status, detail } : { ...s, status }) : s));
}

/** Ce que chaque étape a trouvé, d'après le document lu (les mêmes chiffres que l'écran « lu »). */
export function stageDetails(doc: { sheets: readonly PlanSheet[]; reading?: SheetReading; kind: string }): Record<Exclude<ReadingStageKey, 'doubts'>, ReadingStage['detail'] | null> {
  const r = doc.reading;
  const pages = new Set(doc.sheets.map((s) => s.page ?? 1)).size || 1;
  const views = r?.views ?? [];
  const count = (k: ViewKind): number => views.filter((v) => v.kind === k).length;
  const plans = doc.sheets.filter((s) => !s.role || s.role === 'floor-plan');
  const rooms = plans.reduce((n, s) => n + s.detected.rooms.filter((x) => !x.exterior).length, 0);
  const unheated = plans.reduce((n, s) => n + (s.detected.unheatedZones ?? []).length, 0);
  const fp = plans.map((s) => s.detected.footprintSize).find((f) => f && f.width > 0 && f.depth > 0);
  return {
    open: { key: 'shell.reading.detail.open', params: { pages } },
    views: views.length > 0
      ? { key: 'shell.reading.detail.views', params: { plans: count('floor-plan') + count('roof-plan'), sections: count('section'), elevations: count('elevation'), other: views.length - count('floor-plan') - count('roof-plan') - count('section') - count('elevation') } }
      : null,
    rooms: rooms > 0 ? { key: 'shell.reading.detail.rooms', params: { rooms, plans: plans.length } } : null,
    envelope: fp
      ? { key: unheated > 0 ? 'shell.reading.detail.envelopeUnheated' : 'shell.reading.detail.envelope', params: { width: formatNumber(fp.width, 2), depth: formatNumber(fp.depth, 2), unheated } }
      : null,
    layers: (r?.compositions ?? []).length > 0 ? { key: 'shell.reading.detail.layers', params: { count: r!.compositions.length } } : null,
    check: r?.levels ? { key: 'shell.reading.detail.check', params: { checked: r.levels.checks.checked } } : null,
  };
}

// ───────────────────────────── Écran « Voici ce que j'ai lu » ─────────────────────────────

/** Groupes, dans l'ordre des feuilles de LuxEeB-Tool. */
export type OverviewGroup = 'project' | 'areas' | 'envelope' | 'layers' | 'windows' | 'systems';
export const OVERVIEW_GROUPS: readonly OverviewGroup[] = ['project', 'areas', 'envelope', 'layers', 'windows', 'systems'];

export interface OverviewField {
  id: string;
  group: OverviewGroup;
  /** Libellé déjà traduit. */
  label: string;
  /** Terme de LuxEeB-Tool, montré en petit (allemand de l'outil). */
  term?: string;
  /** Valeur affichée ; '' = manquante. */
  value: string;
  trust: Trust;
  /** Une question de doute encore ouverte porte sur cette donnée. */
  doubt: DoubtId | null;
  anchor: Anchor | null;
  /** « À vérifier » signalé par les lecteurs à l'endroit de la donnée (vue sans titre, recoupement raté…). */
  note?: string;
  /** Où la corriger sur le plan (« Corriger sur le plan » depuis la ligne). */
  fix?: { planStep: PlanStepKey; storeyId: string | null };
  /**
   * Hypothèse de construction neuve appliquée sans question (carte de engine/assumptions) : la ligne se lit
   * « hypothèse · construction neuve » tant que l'expert ne l'a pas enregistrée, et « Modifier » ouvre la carte.
   */
  assumed?: DoubtId;
  /** Autres bases d'une ligne qui en mêle plusieurs (« vous + hypothèse ») ; absent si une seule. */
  also?: Trust[];
  /**
   * Mise en garde sur la valeur, quelle qu'en soit l'origine (débit de ventilation hors de la plage certifiée de
   * l'appareil : engine `ventilationRangeWarning`), montrée sous la valeur.
   */
  warning?: string;
}

export interface OverviewInput {
  project: Project;
  derived: LuxeebSheets | null;
  reading: SheetReading | undefined;
  sheets: readonly PlanSheet[];
  /** Questions encore ouvertes. */
  open: readonly Doubt[];
  /** Gardé pour compatibilité : la décision « tranchée » vient du projet (answers.resolvedDoubts). */
  marks?: Pick<Marks, 'doubts'>;
  lang: Lang;
  /** Hypothèses de construction neuve appliquées sans question (store.selectAssumptionCards) ; absent = aucune. */
  assumed?: readonly Doubt[];
}

/**
 * Réponses que montre chaque ligne d'une hypothèse de construction neuve. La ligne est « vous » quand TOUTES sont
 * les vôtres ; une seule encore supposée (eau chaude restée hypothèse après un autre générateur, appareil supposé
 * derrière une ventilation répondue) la laisse « hypothèse ». Jamais « lu ».
 */
const ASSUMED_ROW_ANSWERS: Readonly<Record<string, readonly (keyof ProjectAnswers)[]>> = {
  glazing: ['windowGeneration'],
  // L'émission et son régime sont sur la ligne Chauffage : une émission saisie seule y compte « vous ».
  heating: ['heatGenerator', 'heatEmission', 'emissionTemps'],
  hotWater: ['hotWater', 'hotWaterStorageInside'],
  ventilation: ['ventilation', 'ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower'],
};

/** Ordre des bases d'une ligne mixte : la première fait l'étiquette, les autres sont dites à côté (« vous + hypothèse »). */
const BASE_ORDER: readonly Trust[] = ['user', 'crossChecked', 'read', 'tool', 'assumption'];

/**
 * Bases d'une ligne (« vous », « lu », « hypothèse »…) : la première, et les autres s'il y en a plusieurs. Une ligne
 * qui mêle des bases les dit toutes, comme les lignes de fenêtres du dossier ; « lu et recoupé » mêlé à autre chose
 * se dit « lu ». Rien : « hypothèse ».
 */
export function lineBases(list: readonly Trust[]): { trust: Trust; also?: Trust[] } {
  const present = BASE_ORDER.filter((b) => list.includes(b));
  if (present.length === 0) return { trust: 'assumption' };
  if (present.length === 1) return { trust: present[0]! };
  const folded = [...new Set(present.map((b) => (b === 'crossChecked' ? 'read' : b)))] as Trust[];
  return folded.length === 1 ? { trust: folded[0]! } : { trust: folded[0]!, also: folded.slice(1) };
}

function assumedRowTrust(row: string, sourced: readonly Trust[], a: ProjectAnswers): { trust: Trust; also?: Trust[] } {
  // Portes : leur U vient des types d'éléments du projet (valeur d'usage, lue ou saisie), pas d'une réponse.
  if (row === 'doors') return lineBases(sourced);
  const keys = (ASSUMED_ROW_ANSWERS[row] ?? []).filter((k) => {
    const v = a[k];
    return v !== null && v !== undefined && v !== '';
  });
  const bases: Trust[] = keys.map((k) => {
    const how = answerProvenance(a, k as string);
    return how.from === 'user' ? 'user' : how.from === 'default' || how.from === 'estimate' ? 'assumption' : 'read';
  });
  // Vitrage : la génération répondue, et les Ug, Uf, g des types de fenêtres (valeurs d'usage tant qu'ils ne sont
  // pas saisis, lues quand la planche les écrit).
  if (row === 'glazing') bases.push(...sourced);
  return lineBases(bases.filter((b) => b !== 'missing'));
}

/**
 * Bases de la ligne « Vitrage et cadre » (la règle unique de l'écran « lu », des notes du parcours guidé et du dialogue) :
 * Ug, Uf, g (Uw sans Ug) et largeur de cadre de chaque type de fenêtre vitré, et « vous » pour une valeur que
 * l'utilisateur a vidée lui-même (décision à lui, notée `window.<champ>` dans `answers.clearedByUser`).
 */
export function glazingRowBases(project: Pick<Project, 'model' | 'answers'>): Trust[] {
  const glazed = project.model.windowTypes.filter((w) => w.ug || w.uw || w.g || w.uf);
  const values = glazed.flatMap((w) => [w.ug, w.uf, w.ug ? null : w.uw, w.g, w.geometry?.frameWidth ?? null]).filter((x): x is Sourced<number> => !!x);
  const cleared = (project.answers.clearedByUser ?? []).filter((k) => k.startsWith('window.'));
  return [...values.map(trustOfSourced), ...cleared.map((): Trust => 'user')];
}

/** Vrai si la ligne porte encore une valeur supposée (seule, ou à côté d'une base sûre : « vous + hypothèse »). */
export function hasAssumedBase(f: Pick<OverviewField, 'trust' | 'also'>): boolean {
  return f.trust === 'assumption' || (f.also ?? []).includes('assumption');
}

/** Lignes de l'écran « lu » que porte chaque hypothèse de construction neuve. */
export const ASSUMED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  windows: ['glazing', 'doors'],
  heating: ['heating', 'hotWater'],
  ventilation: ['ventilation'],
};

/**
 * Appareil de ventilation d'une désignation enregistrée (convention du moteur, engine/newbuild
 * `ventilationUnitByName` : nom affiché « Zehnder ComfoAir Q350 », identifiant accepté à la lecture) ; null pour un
 * autre appareil.
 */
export function ventilationUnitOf(designation: string | null | undefined): VentilationUnit | null {
  return ventilationUnitByName(designation);
}

/**
 * « Double flux — Zehnder ComfoAir Q350 · 96 m³/h · 90 % · 0,24 W/(m³/h) » : type, appareil, débit, rendement et
 * puissance quand ils sont connus, écrits comme dans les exports (export/presented).
 */
export function ventilationText(answers: Pick<Project['answers'], 'ventilation' | 'ventilationUnit' | 'ventilationFlow' | 'heatRecovery' | 'fanPower'>, lang: Lang): string {
  if (!answers.ventilation) return '';
  const kind = t(lang, `shell.q.ventilationKind.${answers.ventilation}`);
  if (answers.ventilation !== 'balanced-hr') return kind;
  const unit = ventilationUnitOf(answers.ventilationUnit);
  const name = unit ? ventilationUnitName(unit) : (answers.ventilationUnit ?? '').trim();
  const flow = answers.ventilationFlow != null && answers.ventilationFlow > 0 ? flowText(answers.ventilationFlow) : '';
  const recovery = answers.heatRecovery != null && answers.heatRecovery > 0 ? recoveryText(answers.heatRecovery) : '';
  const power = answers.fanPower != null && answers.fanPower > 0 ? fanPowerText(answers.fanPower) : '';
  const tail = [name, flow, recovery, power].filter(Boolean).join(' · ');
  return tail ? `${kind} — ${tail}` : kind;
}

const m2 = (v: number): string => `${formatNumber(v, 2)} m²`;

/** Les données lues, groupées comme les feuilles de LuxEeB-Tool. */
export function overviewFields(input: OverviewInput): OverviewField[] {
  const { project, derived, reading: r, sheets, open, lang } = input;
  const tr = (key: string, params?: Record<string, string | number>): string => t(lang, key, params);
  const a = project.answers;
  const model = project.model;
  const out: OverviewField[] = [];
  const openIds = new Set(open.map((d) => d.id));
  const proposalOf = (id: DoubtId): Doubt | undefined => open.find((d) => d.id === id && d.proposal);
  const tb = r?.titleBlock ?? null;
  const tbAnchor = tb ? anchor(r, tb.page, tb.box) : null;

  const push = (f: Omit<OverviewField, 'doubt' | 'trust'> & { trust: Trust; doubt?: DoubtId | null }): void => {
    const doubt = f.doubt ?? null;
    let trust = f.trust;
    // Qui a tranché la question (décision du moteur) : une vraie réponse fait « vous » ; « je ne sais pas » garde la
    // proposition comme hypothèse, JAMAIS une confirmation.
    const decided = doubt !== null && !openIds.has(doubt) ? decisionOf(project, doubt) : null;
    if (decided !== null && trust !== 'missing') trust = decided === 'user' ? 'user' : 'assumption';
    out.push({ ...f, trust, doubt: doubt !== null && openIds.has(doubt) ? doubt : null });
  };

  /**
   * Confiance d'une réponse, d'après QUI l'a posée (answers.proposed, la même règle que les exports) : rien de
   * proposé, c'est l'utilisateur (« vous ») ; une hypothèse de l'outil ou une absence seulement déduite (« pas de
   * panneaux » faute d'en voir) est une « hypothèse », jamais « lu » ; une proposition de la lecture est « lu »,
   * recoupée selon la lecture qui l'appuie.
   */
  const answerTrust = (keys: readonly string[], read: Pick<Read<unknown>, 'confidence'> | null | undefined): Trust => {
    const how = answerProvenance(a, ...keys);
    if (how.from === 'user') return 'user';
    if (how.from === 'default' || how.from === 'estimate') return 'assumption';
    // Sans lecture qui l'appuie (projet repris sans la planche) : « lu », jamais « recoupé ».
    return read ? trustOfRead(read) : 'read';
  };

  /** Réponse du projet, recoupée avec la lecture du cartouche ; sans réponse, la proposition du moteur (hypothèse). */
  const answer = (id: string, group: OverviewGroup, labelKey: string, term: string, value: string | null, read: Pick<Read<unknown>, 'confidence'> | null | undefined, doubt: DoubtId | null, where: Anchor | null, keys: readonly string[] = [id]): void => {
    if (value) {
      push({ id, group, label: tr(labelKey), term, value, trust: answerTrust(keys, read), doubt, anchor: where });
      return;
    }
    const proposed = doubt ? proposalOf(doubt) : undefined;
    push({ id, group, label: tr(labelKey), term, value: proposed?.proposal?.label ?? '', trust: proposed ? 'assumption' : 'missing', doubt, anchor: where });
  };

  // ── Projet (Allgemeine Projektdaten) ──
  const designation = a.projectName.trim() || tb?.project || '';
  push({ id: 'designation', group: 'project', label: tr('shell.ov.f.designation'), term: 'Bezeichnung', value: designation, trust: designation ? (tb?.project ? trustOfRead({ confidence: tb.confidence }) : 'read') : 'missing', doubt: 'identity', anchor: tbAnchor });
  const address = [a.street.trim(), `${a.postcode} ${a.locality}`.trim()].filter(Boolean).join(', ');
  push({ id: 'address', group: 'project', label: tr('shell.ov.f.address'), term: 'Straße, PLZ, Ort', value: address, trust: address ? (tb?.street ? trustOfRead({ confidence: tb.confidence }) : 'read') : 'missing', doubt: 'identity', anchor: tbAnchor });
  answer('buildingType', 'project', 'shell.ov.f.buildingType', 'Gebäudetyp', a.buildingType ? tr(`shell.q.buildingType.${a.buildingType}`) : null, tb?.buildingType, 'building-type', evidenceAnchor(r, tb?.buildingType) ?? tbAnchor);
  answer('occasion', 'project', 'shell.ov.f.occasion', 'Nachweisart', a.occasion ? tr(`shell.q.occasion.${a.occasion}`) : null, tb?.occasion, 'occasion', evidenceAnchor(r, tb?.occasion) ?? tbAnchor);
  answer('year', 'project', 'shell.ov.f.year', 'Baujahr', a.yearBuilt !== null ? String(a.yearBuilt) : null, tb?.year ? { confidence: tb.confidence } : null, 'year', tbAnchor, ['yearBuilt']);
  if (a.dwellings !== null || tb?.dwellings) answer('dwellings', 'project', 'shell.ov.f.dwellings', 'Wohneinheiten', a.dwellings !== null ? String(a.dwellings) : null, tb?.dwellings, null, evidenceAnchor(r, tb?.dwellings) ?? tbAnchor);
  const floorViews = (r?.views ?? []).filter((v) => v.kind === 'floor-plan');
  if (model.storeys.length > 0) {
    const levels = r?.levels?.floors.length ?? 0;
    const agree = floorViews.length === model.storeys.length && levels >= model.storeys.length;
    push({ id: 'storeys', group: 'project', label: tr('shell.ov.f.storeys'), term: 'Anzahl Geschosse', value: String(model.storeys.length), trust: agree ? 'crossChecked' : 'read', anchor: viewAnchor(r, ['floor-plan']) });
  }
  answer('attachment', 'project', 'shell.ov.f.attachment', 'Anbausituation', a.attachment ? tr(`shell.ov.attachment.${a.attachment}`) : null, null, 'attached', viewAnchor(r, ['floor-plan']));

  // ── Surfaces chauffées An par niveau (Energiebezugsflächen / Zonen) ──
  for (const st of model.storeys) {
    const zone = derived?.zones.find((z) => z.storeyId === st.id);
    const heated = st.rooms.filter((x) => x.heated);
    const trust = st.netAreaOverride
      ? trustOfSourced(st.netAreaOverride)
      : heated.length === 0
        ? 'missing'
        : weakestTrust(heated.map((x) => trustOfSourced(x.area)));
    const value = zone ? tr('shell.ov.v.zone', { area: m2(zone.area), rooms: heated.length }) : '';
    const view = (r?.views ?? []).find((v) => v.sheetId !== null && v.sheetId === st.sheetId);
    const note = view?.doubts.find((x) => x.trim().length > 0);
    push({ id: `zone:${st.id}`, group: 'areas', label: st.name, term: 'Zone', value, trust: value ? trust : 'missing', doubt: openIds.has('an-unlabelled') ? 'an-unlabelled' : 'room-heated', anchor: sheetAnchor(r, sheets, st.sheetId), ...(note ? { note } : {}), fix: { planStep: 'rooms', storeyId: st.id } });
  }
  if (derived && derived.totals.an > 0) {
    push({ id: 'an', group: 'areas', label: tr('shell.ov.f.an'), term: 'Energiebezugsfläche An', value: m2(derived.totals.an), trust: weakestTrust(out.filter((f) => f.group === 'areas').map((f) => f.trust)), doubt: 'an-unlabelled', anchor: null });
  }

  // ── Enveloppe (Flächeneingabe der Gebäudehülle, Ve) ──
  const first = model.storeys[0];
  if (first) {
    const sheet = sheets.find((s) => s.id === first.sheetId);
    const fp = sheet?.detected.footprintSize;
    const mpu = first.metresPerUnit.value;
    const ob = boxOfPoints(first.outline);
    const size = fp && fp.width > 0 ? `${formatNumber(fp.width, 2)} × ${formatNumber(fp.depth, 2)} m` : ob && mpu > 0 ? `${formatNumber((ob.maxX - ob.minX) * mpu, 2)} × ${formatNumber((ob.maxY - ob.minY) * mpu, 2)} m` : '';
    const conf = fp?.confidence ?? sheet?.detected.outlineConfidence;
    push({ id: 'footprint', group: 'envelope', label: tr('shell.ov.f.footprint'), term: 'Gebäudehülle', value: size, trust: size ? (first.outline.length >= 3 ? trustOfProvenance('plan', conf) : 'missing') : 'missing', doubt: 'scale', anchor: sheetAnchor(r, sheets, first.sheetId), fix: { planStep: 'outline', storeyId: first.id } });
    push({
      id: 'heights',
      group: 'envelope',
      label: tr('shell.ov.f.heights'),
      term: 'Geschosshöhe',
      value: model.storeys.map((s) => `${formatNumber(s.grossHeight.value, 2)} m`).join(' · '),
      trust: weakestTrust(model.storeys.map((s) => trustOfSourced(s.grossHeight))),
      doubt: 'heights',
      anchor: viewAnchor(r, ['section']),
      fix: { planStep: 'height', storeyId: first.id },
    });
  }
  const topReads = [r?.roof?.flat ?? null, r?.levels?.top ?? null].filter((x) => x !== null && x.confidence >= 0.65);
  push({
    id: 'top',
    group: 'envelope',
    label: tr('shell.ov.f.top'),
    term: 'Dach',
    value: tr(`shell.top.${model.top.kind}`),
    trust: model.top.from === 'user' ? 'user' : model.top.from === 'default' || model.top.from === 'estimate' ? 'assumption' : topReads.length >= 2 ? 'crossChecked' : 'read',
    doubt: 'top',
    anchor: viewAnchor(r, ['roof-plan']) ?? viewAnchor(r, ['section']),
  });
  const ground = (r?.compositions ?? []).some((c) => c.element === 'floor-on-ground');
  const section = (r?.views ?? []).some((v) => v.kind === 'section');
  push({
    id: 'bottom',
    group: 'envelope',
    label: tr('shell.ov.f.bottom'),
    term: 'Bodenplatte',
    value: tr(`shell.bottom.${model.bottom.kind}`),
    trust: model.bottom.from === 'user' ? 'user' : model.bottom.from === 'default' || model.bottom.from === 'estimate' ? 'assumption' : ground && section ? 'crossChecked' : 'read',
    doubt: 'bottom',
    anchor: compositionAnchor(r, ['floor-on-ground', 'floor-to-unheated']) ?? viewAnchor(r, ['section']),
  });
  const plans = sheets.filter((s) => !s.role || s.role === 'floor-plan');
  const unheatedNames = [...new Set(plans.flatMap((s) => (s.detected.unheatedZones ?? []).flatMap((z) => z.names)))].filter(Boolean);
  if (unheatedNames.length > 0) {
    const insulated = plans.some((s) => (s.detected.heatedEdges ?? []).some((e) => e.boundary === 'unheated' && (e.sources ?? []).includes('insulation')));
    push({ id: 'unheated', group: 'envelope', label: tr('shell.ov.f.unheated'), term: 'unbeheizt', value: unheatedNames.join(', '), trust: insulated ? 'crossChecked' : 'read', doubt: 'unheated-zone', anchor: doubtAnchor('unheated-zone', r, sheets) });
  }
  if (model.storeys.length > 0 || r?.north) {
    const az = ((model.northAngle.value % 360) + 360) % 360;
    // Dit en clair : vers où regarde le haut de la planche (secteur de LuxEeB-Tool), l'angle entre parenthèses.
    const dir = tr(`shell.overview.dir.${sectorOfAzimuth(az)}`);
    push({ id: 'north', group: 'envelope', label: tr('shell.ov.f.north'), term: 'Orientierung', value: tr('shell.overview.north', { dir, angle: formatNumber(az, 0) }), trust: trustOfSourced(model.northAngle), doubt: 'north', anchor: r?.north ? anchor(r, r.north.page, r.north.box) : null, fix: { planStep: 'north', storeyId: null } });
  }
  if (derived && derived.totals.envelopeArea > 0) {
    const rows = derived.envelope.filter((x) => !x.deduct);
    push({ id: 'envelopeArea', group: 'envelope', label: tr('shell.ov.f.envelopeArea'), term: 'A', value: m2(derived.totals.envelopeArea), trust: weakestTrust(rows.map((x) => trustOfProvenance(x.from === 'calc' ? 'plan' : x.from))), anchor: null });
  }
  if (derived && derived.totals.ve > 0) {
    push({ id: 've', group: 'envelope', label: tr('shell.ov.f.ve'), term: 'Ve', value: `${formatNumber(derived.totals.ve, 1)} m³`, trust: trustOfProvenance(derived.totals.veFrom === 'calc' ? 'plan' : derived.totals.veFrom), anchor: viewAnchor(r, ['section']) });
  }

  // ── Parois et couches (Berechnung der U-Werte von Bauteilen) ──
  const usedConstructions = derived ? derived.constructions : [];
  const seen = new Set<string>();
  for (const c of usedConstructions) {
    if (c.category === 'door' || seen.has(c.constructionId)) continue;
    seen.add(c.constructionId);
    const full = model.constructions.find((x) => x.id === c.constructionId);
    const layers = full?.layers ?? [];
    const thickness = layers.reduce((s, l) => s + (l.thicknessCm?.value ?? 0), 0);
    const u = c.u ? formatNumber(c.u.value, 3) : null;
    const value = layers.length > 0
      ? tr('shell.ov.v.layers', { count: layers.length, cm: thicknessCm(thickness), u: u ?? '–' })
      : u
        ? tr('shell.ov.v.u', { u })
        : '';
    const thickTrust = layers.length > 0 ? weakestTrust(layers.map((l) => trustOfSourced(l.thicknessCm))) : trustOfSourced(c.u);
    const type = full?.luxeebType;
    push({ id: `wall:${c.constructionId}`, group: 'layers', label: c.name, term: 'Bauteil', value, trust: value ? thickTrust : 'missing', anchor: compositionAnchor(r, type ? (COMPOSITION_OF[type] ?? []) : []) });
  }
  const lambdas = model.constructions.flatMap((c) => (c.layers ?? []).map((l) => l.lambda)).filter((x): x is Sourced<number> => !!x);
  if (lambdas.length > 0 || openIds.has('materials')) {
    push({ id: 'lambda', group: 'layers', label: tr('shell.ov.f.lambda'), term: 'λ [W/(mK)]', value: lambdas.length > 0 ? tr('shell.ov.v.lambda', { count: lambdas.length }) : '', trust: lambdas.length > 0 ? weakestTrust(lambdas.map(trustOfSourced)) : 'missing', doubt: 'materials', anchor: null });
  }

  // ── Fenêtres et portes (transparente Bauteile, Eigene Angaben) ──
  for (const w of derived?.windows ?? []) {
    const type = model.windowTypes.find((x) => x.id === w.windowTypeId);
    const fromOpenings = model.storeys.flatMap((s) => s.openings.filter((o) => o.windowTypeId === w.windowTypeId || (o.windowTypeId === null && o.kind === 'window')));
    const trust = type?.geometry ? trustOfProvenance('plan', type.geometry.fensterTyp.confidence) : fromOpenings.length > 0 ? weakestTrust(fromOpenings.map((o) => trustOfProvenance(o.from))) : 'read';
    const opening = fromOpenings.find((o) => o.windowTypeId === w.windowTypeId);
    const storey = opening ? model.storeys.find((st) => st.openings.includes(opening)) : undefined;
    push({ id: `window:${w.windowTypeId}`, group: 'windows', label: w.name, term: 'Fenster', value: tr('shell.ov.v.window', { count: w.count, width: formatNumber(w.typicalWidth, 2), height: formatNumber(w.typicalHeight, 2), area: m2(w.area) }), trust, doubt: 'opening-heights', anchor: windowAnchor(project, w.windowTypeId, r, sheets) ?? viewAnchor(r, ['elevation']), fix: { planStep: 'opening', storeyId: storey?.id ?? null } });
  }
  const assumedIds = new Set((input.assumed ?? []).filter((d) => !openIds.has(d.id)).map((d) => d.id));
  // Bases de chaque ligne mixte (toutes ses valeurs, sur tous les types de fenêtres, toutes les portes).
  const rowSources = new Map<string, Trust[]>();
  const glazing = model.windowTypes.find((w) => w.ug || w.uw || w.g);
  if (glazing || openIds.has('windows') || assumedIds.has('windows')) {
    const parts = glazing ? [glazing.ug ? `Ug ${formatNumber(glazing.ug.value, 2)}` : null, glazing.uf ? `Uf ${formatNumber(glazing.uf.value, 2)}` : null, glazing.uw && !glazing.ug ? `Uw ${formatNumber(glazing.uw.value, 2)}` : null, glazing.g ? `g ${formatNumber(glazing.g.value, 2)}` : null].filter(Boolean) : [];
    const values = glazingRowBases(project);
    rowSources.set('glazing', values);
    const trust = values.length > 0 ? weakestTrust(values) : 'missing';
    push({ id: 'glazing', group: 'windows', label: tr('shell.ov.f.glazing'), term: 'Ug · Uf · g', value: parts.join(' · '), trust: parts.length > 0 ? trust : 'missing', doubt: 'windows', anchor: null });
  }
  const doors = model.constructions.filter((c) => c.category === 'door' && usedConstructions.some((u) => u.constructionId === c.id));
  if (doors.length > 0) {
    rowSources.set('doors', doors.filter((d) => d.u).map((d) => trustOfSourced(d.u)));
    push({ id: 'doors', group: 'windows', label: tr('shell.ov.f.doors'), term: 'Eigene Angaben', value: doors.map((d) => (d.u ? `${d.name} U ${formatNumber(d.u.value, 2)}` : d.name)).join(' · '), trust: weakestTrust(doors.map((d) => trustOfSourced(d.u))), doubt: 'windows', anchor: null });
  }

  // ── Installations (Lüftung, Heizung, Warmwasser, sonstige Parameter) ──
  const sys = r?.systems ?? null;
  const heatAnchor = doubtAnchor('heating', r, sheets);
  answer('heating', 'systems', 'shell.ov.f.heating', 'Wärmeerzeuger', a.heatGenerator ? tr(`shell.q.generator.${a.heatGenerator}`) : null, sys?.heatGenerator, 'heating', heatAnchor, ['heatGenerator']);
  // L'eau chaude se montre sur le ballon (local technique), pas sur l'unité extérieure de la pompe à chaleur.
  const tank = (r?.equipment ?? []).find((x) => x.kind === 'hot-water-tank') ?? (r?.equipment ?? []).find((x) => x.kind === 'boiler');
  const waterAnchor = tank ? pointAnchor(r, tank.page, tank.at, tank.viewId) : heatAnchor;
  answer('hotWater', 'systems', 'shell.ov.f.hotWater', 'Warmwasser', a.hotWater ? tr(`shell.q.hotWaterKind.${a.hotWater}`) : null, sys?.hotWater, 'heating', waterAnchor);
  answer('ventilation', 'systems', 'shell.ov.f.ventilation', 'Lüftung', a.ventilation ? ventilationText(a, lang) : null, sys?.ventilation, 'ventilation', doubtAnchor('ventilation', r, sheets));
  // La ligne montre aussi l'appareil, le débit, le rendement : son étiquette dit TOUTES leurs bases (« lu + hypothèse »
  // quand le système est écrit et l'appareil supposé), question ouverte comprise.
  const ventRow = out.find((f) => f.id === 'ventilation');
  if (ventRow && a.ventilation && ventRow.trust !== 'missing') {
    const bases = assumedRowTrust('ventilation', [], a);
    if (bases.also && bases.also.includes('assumption') && ventRow.trust !== 'assumption') ventRow.also = bases.also.filter((b) => b !== ventRow.trust && !(b === 'read' && ventRow.trust === 'crossChecked'));
  }
  answer('bridges', 'systems', 'shell.ov.f.bridges', 'Wärmebrücken', a.thermalBridges ? tr(`shell.ov.bridges.${a.thermalBridges.replace('.', '')}`) : null, null, 'thermal-bridges', null, ['thermalBridges']);
  const renew = a.photovoltaic === null && a.solarThermal === null ? null : a.photovoltaic || a.solarThermal ? [a.photovoltaic ? tr('shell.ov.v.pv') : null, a.solarThermal ? tr('shell.ov.v.solar') : null].filter(Boolean).join(' · ') : tr('shell.ov.v.none');
  // Absence supposée faute d'en voir (« aucun panneau écrit ») : rien à montrer sur la planche, pas de « Voir sur la planche ».
  const absenceOnly = ['photovoltaic', 'solarThermal'].every((k) => inferredAbsence(a, k) || (a as unknown as Record<string, unknown>)[k] === null);
  answer('renewables', 'systems', 'shell.ov.f.renewables', 'Photovoltaik', renew, sys?.photovoltaic, 'renewables', absenceOnly ? null : doubtAnchor('renewables', r, sheets), ['photovoltaic', 'solarThermal']);

  // ── Hypothèses de construction neuve : valeur en clair, « hypothèse · construction neuve » tant que l'expert ne
  // les a pas enregistrées (alors « vous »), jamais « lu » ni « à vérifier ». ──
  if (assumedIds.size > 0) {
    for (const f of out) {
      const id = Object.keys(ASSUMED_FIELDS).find((k) => assumedIds.has(k as DoubtId) && ASSUMED_FIELDS[k]!.includes(f.id)) as DoubtId | undefined;
      if (!id) continue;
      // Portes sans U (aucune valeur posée) : rien n'est supposé sur cette ligne, elle reste « manquant ».
      if (f.id === 'doors' && f.trust === 'missing') continue;
      f.assumed = id;
      f.doubt = null;
      delete f.note;
      const bases = assumedRowTrust(f.id, rowSources.get(f.id) ?? [f.trust], a);
      f.trust = bases.trust;
      if (bases.also) f.also = bases.also;
      if (f.id === 'glazing') {
        const gen = a.windowGeneration ?? 'triple';
        f.value = [tr(`shell.q.windowGeneration.${gen}`), f.value].filter(Boolean).join(' · ');
      } else if (f.id === 'heating' && f.value && a.heatEmission && answerProvenance(a, 'heatEmission').from !== 'default') {
        // Émission saisie par vous, ou écrite sur la planche : elle se montre à côté du générateur (l'émission supposée,
        // elle, est dite dans la carte).
        const temps = a.emissionTemps && answerProvenance(a, 'emissionTemps').from !== 'default' ? ` ${a.emissionTemps}` : '';
        f.value = `${f.value} · ${tr(`shell.q.emission.${a.heatEmission}`)}${temps}`;
      } else if (f.id === 'hotWater' && f.value && a.hotWaterStorageInside === true) {
        f.value = `${f.value} · ${tr('shell.assume.tankInside')}`;
      } else if (f.id === 'ventilation') {
        f.value = ventilationText(a, lang) || f.value;
      }
    }
  }

  // Débit hors de la plage certifiée de l'appareil : dit sur la ligne, comme dans le dossier et les relevés.
  const vent = out.find((f) => f.id === 'ventilation');
  const range = ventilationRangeWarning(a, lang);
  if (vent && range) vent.warning = range.text;

  return out;
}

/** Comptes de la phrase de tête : « J'ai lu 30 données : 24 sûres, 6 hypothèses ». */
export function overviewCounts(fields: readonly OverviewField[]): Record<Trust, number> & { total: number; sure: number } {
  const c: Record<Trust, number> = { crossChecked: 0, read: 0, tool: 0, assumption: 0, missing: 0, user: 0 };
  for (const f of fields) c[f.trust]++;
  return { ...c, total: fields.length, sure: c.crossChecked + c.read + c.tool };
}

// ───────────────────────────── Miniature de la planche ─────────────────────────────

export interface PageThumb {
  page: number;
  /** Cadre de la page (uf). */
  frame: BBox;
  image: { url: string; x: number; y: number; width: number; height: number } | null;
  views: ReadView[];
}

/** Pages de la planche, avec leur image de fond (portée par les feuilles) et les vues reconnues. */
export function pageThumbs(reading: SheetReading | undefined, sheets: readonly PlanSheet[]): PageThumb[] {
  const pages = new Set<number>();
  for (const v of reading?.views ?? []) pages.add(v.page);
  for (const s of sheets) if (s.image) pages.add(s.page ?? 1);
  const out: PageThumb[] = [];
  for (const page of [...pages].sort((x, y) => x - y)) {
    const sheet = sheets.find((s) => (s.page ?? 1) === page && s.image);
    const views = (reading?.views ?? []).filter((v) => v.page === page && validBox(v.box));
    const image = sheet?.image ?? null;
    const frame = image
      ? { minX: image.x, minY: image.y, maxX: image.x + image.width, maxY: image.y + image.height }
      : boxOfPoints(views.flatMap((v) => [{ x: v.box.minX, y: v.box.minY }, { x: v.box.maxX, y: v.box.maxY }]), 20);
    if (!frame || !validBox(frame)) continue;
    out.push({ page, frame, image: image ? { ...image } : null, views });
  }
  return out;
}

/** Libellé court d'une vue : son genre dans la langue de l'interface (le titre écrit sur la planche est montré à part). */
export function viewLabel(v: Pick<ReadView, 'kind' | 'storeyRank'>, lang: Lang): string {
  if (v.kind === 'floor-plan' && v.storeyRank !== null) {
    if (v.storeyRank === 0) return t(lang, 'shell.ov.view.ground');
    if (v.storeyRank < 0) return t(lang, 'shell.ov.view.basement');
    return t(lang, 'shell.ov.view.upper', { rank: v.storeyRank });
  }
  return t(lang, `shell.ov.view.${v.kind}`);
}

/**
 * Nom d'une vue tel qu'on le lit sur la planche, en casse de phrase (« Façade avant », « Coupe AA », « Plan 1er étage ») ;
 * sans titre lu, son genre (viewLabel). Les sigles courts (AA, BB, 1/100) restent tels quels.
 */
export function viewName(v: Pick<ReadView, 'kind' | 'storeyRank' | 'title'>, lang: Lang): string {
  const title = (v.title ?? '').replace(/\s+/g, ' ').trim();
  if (!title || title.length > 40) return viewLabel(v, lang);
  const german = /\b(ANSICHT|SCHNITT|GRUNDRISS|GESCHOSS|ERDGESCHOSS|OBERGESCHOSS|DACHAUFSICHT|KELLER|LAGEPLAN)/i.test(title);
  const words = title.split(' ').map((w, i) => {
    if (/^[A-ZÄÖÜ]{1,2}$/.test(w) && i > 0) return w;
    const low = w.toLocaleLowerCase(lang === 'de' ? 'de' : 'fr');
    // Titre écrit en allemand : les noms gardent leur majuscule (« Ansicht Süd »). La langue est celle du TITRE, pas
    // celle de l'interface (une planche française lue en allemand garde « Plan rez-de-chaussée »).
    return i === 0 || german ? low.charAt(0).toLocaleUpperCase() + low.slice(1) : low;
  });
  return words.join(' ');
}

/**
 * Boîte élargie autour d'un endroit, pour l'extrait d'une carte : marge de 12 uf, puis élargie au rapport largeur /
 * hauteur voulu (celui du cadre de l'extrait, pour ne montrer ni bande vide ni endroit rogné), et ramenée dans la
 * page quand elle en déborde.
 */
export function snippetBox(a: Anchor, frame: BBox | null, aspect = 0): BBox {
  let box = { minX: a.box.minX - PAD, minY: a.box.minY - PAD, maxX: a.box.maxX + PAD, maxY: a.box.maxY + PAD };
  if (aspect > 0) {
    const w = box.maxX - box.minX;
    const h = box.maxY - box.minY;
    const cx = (box.minX + box.maxX) / 2;
    const cy = (box.minY + box.maxY) / 2;
    const W = Math.max(w, h * aspect);
    const H = W / aspect;
    box = { minX: cx - W / 2, minY: cy - H / 2, maxX: cx + W / 2, maxY: cy + H / 2 };
  }
  if (!frame) return box;
  // Glisser dans la page (sans déformer) quand c'est possible, sinon rogner.
  const shift = (lo: number, hi: number, fLo: number, fHi: number): [number, number] => {
    if (hi - lo >= fHi - fLo) return [Math.max(lo, fLo), Math.min(hi, fHi)];
    if (lo < fLo) return [fLo, fLo + (hi - lo)];
    if (hi > fHi) return [fHi - (hi - lo), fHi];
    return [lo, hi];
  };
  const [minX, maxX] = shift(box.minX, box.maxX, frame.minX, frame.maxX);
  const [minY, maxY] = shift(box.minY, box.maxY, frame.minY, frame.maxY);
  return { minX, minY, maxX, maxY };
}
