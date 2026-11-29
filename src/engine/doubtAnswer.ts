/**
 * Réponse de l'utilisateur à une question de doute (engine/doubts) : la valeur touchée prend la provenance 'user',
 * la question est notée tranchée (`answers.resolvedDoubts`) et n'est plus posée.
 *
 * Trois sortes de réponses :
 *  - un des choix proposés (`doubt.options[].value`), ou DOUBT_CONFIRM pour accepter la proposition ;
 *  - une saisie libre pour les questions qui en attendent une (nombre écrit avec une virgule ou un point : échelle
 *    1:N, hauteur d'étage, hauteur de baie, surface, nord, année ; texte pour l'adresse) ;
 *  - DOUBT_UNKNOWN (« je ne sais pas ») : la proposition est gardée, étiquetée HYPOTHÈSE (provenance 'default',
 *    confiance 0, source citée), et la question ne revient plus.
 * Une réponse incomprise laisse le projet tel quel (la question reste posée). Fonction pure.
 */
import { centroid, pointInPolygon, sectorOfAzimuth } from '../core/geometry';
import type {
  BottomKind,
  BuildingModel,
  Construction,
  HeatGenerator,
  Lang,
  Opening,
  PlanSheet,
  Project,
  ProjectAnswers,
  Provenance,
  Room,
  Sourced,
  Storey,
  TopKind,
  WindowType,
} from '../core/types';
import { CONFIDENCE_SINGLE_SOURCE, type SheetReading } from '../core/reading';
import { t } from '../i18n';
import { DEFAULT_WINDOW_TYPE_ID, DOOR_ANNEX_ID } from './defaults';
import { withExpertWindowTypes } from './derive';
import type { Doubt, DoubtId } from './doubts';
import './messages';
import { heightFromOf, weakest, type OpeningHeights } from './provenance';
import { doorHypothesis } from './materials';
import { isPrecalculatedUw, precalculatedU, refreshedUw } from './uvalue';
import { rescaleStorey, restoreFootprint } from './storey';
import {
  applyNewBuildAssumptions,
  deniesFloorHeating,
  followNewBuildAssumptions,
  isClearedByUser,
  isNewBuildAssumed,
  markClearedByUser,
  unmarkClearedByUser,
  NEW_BUILD_FIELDS,
  NEW_BUILD_IDS,
  NEW_BUILD_MARK,
  removeNewBuildAssumptions,
  settleVentilationAnswer,
  ventilationUnitByName,
  type NewBuildId,
  type VentilationField,
} from './newbuild';

/** Réponse spéciale « je ne sais pas » : la proposition est gardée, étiquetée hypothèse, et la question n'est plus posée. */
export const DOUBT_UNKNOWN = 'unknown';
/** Accepter la proposition de la question telle qu'elle est (questions sans choix, ou regroupées). */
export const DOUBT_CONFIRM = 'confirm';

const PDF_POINT_M = 0.0254 / 72;

type Mode = 'user' | 'unknown';

interface Step {
  project: Project;
  lang: Lang;
  mode: Mode;
  context: DoubtAnswerContext;
}

/**
 * Ce qui a servi à poser les questions, quand l'appelant l'a encore (l'interface le garde dans son magasin) : une
 * réponse « neuf » à la question « neuf ou existant » applique alors les hypothèses de construction neuve AVEC
 * l'analyse de la planche (ce qu'elle contredit ou confirme), comme à la lecture. Sans lui, seule une proposition
 * déjà faite par la lecture vaut contradiction.
 */
export interface DoubtAnswerContext {
  reading?: SheetReading | undefined;
  sheets?: readonly PlanSheet[];
  /**
   * Carte de ventilation : ce que l'utilisateur a fait de CHAQUE champ, avec la réponse « balanced-hr ». Champ
   * ABSENT = non touché (une hypothèse reste une hypothèse : le débit suit An, rendement et puissance suivent
   * l'appareil) ; null = vidé (reste vide, « à saisir », à l'utilisateur) ; valeur = saisie (« vous », ne bouge plus).
   * Sans cet objet (réponses d'avant), une carte d'hypothèse confirmée confirme les valeurs supposées.
   */
  ventilation?: VentilationCardAnswer;
  /**
   * Carte du chauffage : même contrat, champ par champ, pour ce qui accompagne le générateur (émission, températures,
   * eau chaude, ballon). Le générateur est la réponse elle-même. Sans cet objet : comportement d'avant.
   */
  heating?: HeatingCardAnswer;
  /**
   * Carte des menuiseries : même contrat pour Ug, Uf, g, largeur de cadre (tous les types de fenêtres) et U de chaque
   * porte (`doors`, par identifiant). Champ absent = non touché (une hypothèse reste une hypothèse, une lecture reste
   * lue) ; null = vidé ; nombre = saisi (« vous »). Le Uw suit la règle unique `refreshedUw`. Sans cet objet : valider
   * confirme toutes les valeurs (comportement d'avant).
   */
  windows?: WindowsCardAnswer;
  /**
   * Vrai quand l'utilisateur a lui-même DONNÉ la réponse principale (générateur, système de ventilation), par exemple
   * sur une note de visite du parcours guidé : elle devient « vous » même égale à l'hypothèse. Sans lui, dans une
   * réponse champ par champ, une réponse principale inchangée garde sa base (hypothèse ou lu).
   */
  mainChosen?: boolean;
}

/** Réponse détaillée de la carte du chauffage (voir `DoubtAnswerContext.heating`). */
export type HeatingCardAnswer = Partial<Pick<ProjectAnswers, 'heatEmission' | 'emissionTemps' | 'hotWater' | 'hotWaterStorageInside'>>;

/** Réponse détaillée de la carte des menuiseries (voir `DoubtAnswerContext.windows`). `frame` en m. */
export interface WindowsCardAnswer {
  ug?: number | null;
  uf?: number | null;
  g?: number | null;
  frame?: number | null;
  doors?: Readonly<Record<string, number | null>>;
}

const HEAT_FIELDS = ['heatEmission', 'emissionTemps', 'hotWater', 'hotWaterStorageInside'] as const;

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Valeurs des menuiseries données sur la carte, posées sur le modèle (règle unique, appelée par le moteur et par
 * l'interface) : seulement les champs présents (null = vidé, nombre = saisi, provenance « user ») ; ce qui n'est pas
 * touché garde sa provenance ; le Uw suit `refreshedUw` (un Uw lu ou saisi est gardé). Fonction pure.
 */
export function applyWindowCardValues(model: BuildingModel, answer: WindowsCardAnswer): BuildingModel {
  const mine = (v: number | null): Sourced<number> | null => (v === null ? null : { value: v, from: 'user' });
  const keys = (['ug', 'uf', 'g'] as const).filter((k) => own(answer, k) && answer[k] !== undefined);
  const frame = own(answer, 'frame') && answer.frame !== undefined && answer.frame !== null ? answer.frame : null;
  const touched = keys.length > 0 || frame !== null;
  const windowTypes = !touched
    ? model.windowTypes
    : model.windowTypes.map((w): WindowType => {
        const next: WindowType = { ...w };
        for (const k of keys) next[k] = mine(answer[k] ?? null);
        if (frame !== null && w.geometry) next.geometry = { ...w.geometry, frameWidth: { value: frame, from: 'user' } };
        next.uw = refreshedUw(w, next);
        return next;
      });
  const doors = answer.doors ?? {};
  const constructions = Object.keys(doors).length === 0
    ? model.constructions
    : model.constructions.map((c) => {
        if (c.category !== 'door' || !own(doors, c.id)) return c;
        const u = doors[c.id];
        return { ...c, u: u === null || u === undefined ? null : { value: u, from: 'user' as const } };
      });
  return windowTypes === model.windowTypes && constructions === model.constructions ? model : { ...model, windowTypes, constructions };
}

/**
 * Réponse détaillée de la carte de ventilation (voir `DoubtAnswerContext.ventilation`). `ventilationUnit` : nom
 * affiché d'un appareil de la gamme (« Zehnder ComfoAir Q450 ») ou nom libre d'un autre appareil. `heatRecovery` en
 * fraction (0,88), `fanPower` en W/(m³/h), `ventilationFlow` en m³/h.
 */
export type VentilationCardAnswer = Partial<Pick<ProjectAnswers, 'ventilationUnit' | 'ventilationFlow' | 'heatRecovery' | 'fanPower' | 'airtightness' | 'n50'>>;

const VENT_FIELDS: readonly VentilationField[] = ['ventilationUnit', 'ventilationFlow', 'heatRecovery', 'fanPower', 'airtightness'];

/**
 * Applique la réponse à une question de doute : `value` est la valeur d'un des choix de `doubt.options`, une saisie
 * libre (nombre écrit avec une virgule ou un point) ou DOUBT_UNKNOWN. La question ne doit plus revenir ensuite
 * (collectDoubts la considère comme tranchée), sauf si la lecture change.
 */
export function applyDoubtAnswer(project: Project, doubt: Doubt, value: string, lang: Lang, context: DoubtAnswerContext = {}): Project {
  const raw = (value ?? '').trim();
  if (raw === '') return project;
  const unknown = raw === DOUBT_UNKNOWN;
  // « Je ne sais pas » sur la carte d'une hypothèse de construction neuve : elle RESTE une hypothèse, modifiable
  // (sa carte reste disponible, la question n'est pas notée tranchée) ; rien n'est confirmé, rien ne devient une
  // proposition de la lecture. Seule sa confiance tombe à 0 : l'utilisateur ne la tient pas pour acquise.
  if (unknown && fromAssumptionCard(doubt)) return keptAsHypothesis(project, doubt.id);
  // « Je ne sais pas » : on applique la proposition, étiquetée hypothèse.
  const v = unknown ? (doubt.proposal?.value ?? DOUBT_CONFIRM) : raw === DOUBT_CONFIRM && doubt.proposal ? doubt.proposal.value : raw;
  const step: Step = { project: clone(project), lang, mode: unknown ? 'unknown' : 'user', context };
  const handler = HANDLERS[doubt.id];
  const ok = handler(step, v, doubt);
  if (!ok && !unknown) return project;
  // Un gestionnaire peut ramener une réponse à « je ne sais pas » (valider sans donner la valeur demandée).
  const how = step.mode;
  const answers = withSettledAssumption(step.project.answers, doubt, how);
  const next = { ...step.project, answers: { ...answers, resolvedDoubts: { ...(answers.resolvedDoubts ?? {}), [doubt.id]: how } } };
  // Ventilation encore supposée : son débit et son appareil suivent An (réponse sur l'escalier, sur un local…).
  return followNewBuildAssumptions(next, lang);
}

/**
 * Qui a tranché une question : 'user' (réponse donnée ou proposition acceptée), 'unknown' (« je ne sais pas » :
 * la proposition est gardée comme hypothèse), null (pas encore tranchée). Sert aux exports pour donner aux valeurs
 * que la réponse décide la même provenance qu'à l'écran.
 */
export function doubtDecision(project: Pick<Project, 'answers'>, id: DoubtId): 'user' | 'unknown' | null {
  const how = project.answers.resolvedDoubts?.[id];
  return how === 'user' || how === 'unknown' ? how : null;
}

/** Vrai si la réponse vient de la carte d'une hypothèse de construction neuve (supposée, ou déjà confirmée). */
const fromAssumptionCard = (doubt: Doubt): boolean => doubt.assumed === true || doubt.confirmed === true;

/**
 * Note dans `settledAssumptions` une hypothèse de construction neuve tranchée par l'utilisateur DEPUIS SA CARTE
 * (elle garde alors sa carte, marquée confirmée) ; toute autre réponse à la même donnée l'en retire : réponse à la
 * question posée parce que la planche contredisait l'hypothèse (une valeur lue, pas supposée), ou « je ne sais
 * pas » (la valeur reste une hypothèse, rien n'est confirmé).
 */
function withSettledAssumption(answers: ProjectAnswers, doubt: Doubt, how: Mode): ProjectAnswers {
  if (!(NEW_BUILD_IDS as readonly string[]).includes(doubt.id)) return answers;
  const others = (answers.settledAssumptions ?? []).filter((id) => id !== doubt.id);
  const list = fromAssumptionCard(doubt) && how === 'user' ? [...others, doubt.id] : others;
  // La liste reste écrite, même vide : son absence désigne un fichier enregistré avant elle (engine/doubts).
  return { ...answers, settledAssumptions: list };
}

/** Hypothèses de la carte `id` gardées telles quelles, confiance 0 (« je ne sais pas » sur une carte d'hypothèse). */
function keptAsHypothesis(project: Project, id: DoubtId): Project {
  const fields = (NEW_BUILD_IDS as readonly string[]).includes(id) ? NEW_BUILD_FIELDS[id as NewBuildId] : [];
  const proposed = { ...(project.answers.proposed ?? {}) };
  let changed = false;
  for (const k of fields) {
    const p = proposed[k];
    if (p?.assumption === NEW_BUILD_MARK && p.confidence !== 0) {
      proposed[k] = { ...p, confidence: 0 };
      changed = true;
    }
  }
  return changed ? { ...project, answers: { ...project.answers, proposed } } : project;
}

/** Retire la proposition d'une réponse (elle n'est plus ni lue ni supposée). Modifie `a`. */
function dropProposal(a: ProjectAnswers, key: string): void {
  if (!a.proposed || !own(a.proposed, key)) return;
  const proposed = { ...a.proposed };
  delete proposed[key];
  if (Object.keys(proposed).length > 0) a.proposed = proposed;
  else delete a.proposed;
}

function clone(p: Project): Project {
  return structuredClone(p);
}

// ───────────────────────────── Outils ─────────────────────────────

/** Nombre écrit avec une virgule ou un point ; null sinon. */
function parseNumber(text: string): number | null {
  const s = text.replace(/\s+/g, '').replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseNumbers(text: string): number[] | null {
  const parts = text.split(/\s*[;/|]\s*|\s+(?=\d)/).filter((x) => x.trim() !== '');
  const out = parts.map(parseNumber);
  return out.length > 0 && out.every((x): x is number => x !== null) ? out : null;
}

const isConfirm = (v: string): boolean => v === DOUBT_CONFIRM;

function hypothesisSource(lang: Lang): string {
  return t(lang, 'doubt.unknown.source');
}

/** Pose une réponse : confirmée (retirée des propositions) ou hypothèse (proposition de confiance 0). */
function setAnswer<K extends keyof ProjectAnswers>(s: Step, key: K, value: ProjectAnswers[K]): void {
  const a = s.project.answers;
  a[key] = value;
  const proposed = { ...(a.proposed ?? {}) };
  if (s.mode === 'user') delete proposed[key];
  else proposed[key] = { confidence: 0, source: hypothesisSource(s.lang), tool: true };
  if (s.mode === 'user') unmarkClearedByUser(a, key);
  if (Object.keys(proposed).length > 0) a.proposed = proposed;
  else delete a.proposed;
}

/**
 * Choix principal d'une carte (générateur, système de ventilation) dans une réponse CHAMP PAR CHAMP (carte, dialogue
 * « Modifier ») : inchangé et seulement proposé (supposé par l'outil ou lu sur la planche), il garde sa base — seul ce
 * que l'utilisateur change devient « vous ». Changé, ou choisi là où rien n'était proposé : « vous ».
 */
function setMainChoice<K extends keyof ProjectAnswers>(s: Step, key: K, value: ProjectAnswers[K], fieldByField: boolean): void {
  const a = s.project.answers;
  if (fieldByField && !s.context.mainChosen && s.mode === 'user' && a[key] === value && a.proposed?.[key]) return;
  setAnswer(s, key, value);
}

/**
 * Valeur SUGGÉRÉE par la carte (et non donnée par l'utilisateur) : posée comme proposition, avec sa confiance et sa
 * source, jamais en provenance utilisateur ; une réponse déjà donnée par l'utilisateur n'est pas écrasée.
 */
function suggestAnswer<K extends keyof ProjectAnswers>(s: Step, key: K, value: ProjectAnswers[K], confidence: number, source: string, tool: boolean | 'read' = false): void {
  const a = s.project.answers;
  const current = a[key];
  // Déjà renseignée (par l'utilisateur, ou proposée par la lecture avec sa propre confiance) : gardée telle quelle.
  if (current !== null && current !== undefined && current !== '') return;
  // Vidée par l'utilisateur : rien n'y revient.
  if (isClearedByUser(a, key)) return;
  a[key] = value;
  // `tool` : valeur d'usage supposée par l'outil (pas une lecture) ; elle le reste, étiquetée « hypothèse de l'outil ».
  // 'read' : tirée de la planche (compositions) ; elle reste « proposée par la lecture », même de confiance nulle.
  a.proposed = {
    ...(a.proposed ?? {}),
    [key]: { confidence: s.mode === 'user' ? confidence : 0, source, ...(tool === true ? { tool: true as const } : tool === 'read' ? { read: true as const } : {}) },
  };
}

/** Provenance d'une valeur touchée : 'user', ou hypothèse étiquetée pour « je ne sais pas ». */
function touched<T>(s: Step, value: T, keep?: Sourced<T>): Sourced<T> {
  if (s.mode === 'user') {
    const out: Sourced<T> = { value, from: 'user' };
    if (keep?.note) out.note = keep.note;
    return out;
  }
  return { value, from: 'default', confidence: 0, source: hypothesisSource(s.lang) };
}

// ───────────────────────────── Une fonction par question ─────────────────────────────

type Handler = (s: Step, v: string, doubt: Doubt) => boolean;

const OPTION = <T extends string>(allowed: readonly T[], v: string): T | null => (allowed as readonly string[]).includes(v) ? (v as T) : null;

const HANDLERS: Record<DoubtId, Handler> = {
  occasion: (s, v) => {
    const o = OPTION(['new', 'existing'] as const, v);
    if (!o) return false;
    setAnswer(s, 'occasion', o);
    // Neuf : les hypothèses de construction neuve s'appliquent, avec l'analyse de la planche quand l'appelant la
    // passe (ce qu'elle contredit est proposé à la place, et la question correspondante reste posée ; sans elle, une
    // proposition de la lecture qui les contredit est gardée). Existant : elles sont retirées.
    s.project =
      o === 'new' ? applyNewBuildAssumptions(s.project, s.context.reading, s.context.sheets ?? [], s.lang) : removeNewBuildAssumptions(s.project, s.context.reading, s.lang);
    return true;
  },

  attached: (s, v) => {
    const o = OPTION(['one-side', 'other'] as const, v);
    if (!o) return false;
    setAnswer(s, 'attachment', o);
    return true;
  },

  scale: (s, v) => {
    const m = s.project.model;
    if (isConfirm(v)) {
      const mark = (st: Storey): Storey => ({ ...st, metresPerUnit: touched(s, st.metresPerUnit.value, st.metresPerUnit) });
      m.storeys = m.storeys.map(mark);
      if (m.unheatedStoreys) m.unheatedStoreys = m.unheatedStoreys.map(mark);
      return true;
    }
    // Saisie libre : « 1:100 » ou « 100 ». Seulement pour une feuille en points PDF à une échelle ronde.
    const den = parseNumber(v.replace(/^1\s*[:/]\s*/, ''));
    if (den === null || !(den >= 1 && den <= 5000)) return false;
    const rescale = (st: Storey): Storey | null => {
      const den0 = st.metresPerUnit.value / PDF_POINT_M;
      if (!(den0 > 0) || Math.abs(den0 - Math.round(den0)) > 0.02 * den0) return null;
      return rescaleStorey(st, { ...touched(s, PDF_POINT_M * den), note: `1:${formatDen(den)}` });
    };
    const next = m.storeys.map(rescale);
    if (next.some((x) => x === null)) return false;
    m.storeys = next as Storey[];
    if (m.unheatedStoreys) m.unheatedStoreys = m.unheatedStoreys.map((st) => rescale(st) ?? st);
    return true;
  },

  top: (s, v) => {
    const kinds: Record<string, TopKind> = { flat: 'flat-roof', pitched: 'pitched-roof', attic: 'attic-ceiling' };
    const kind = kinds[v];
    if (!kind) return false;
    s.project.model.top = { ...s.project.model.top, kind, from: s.mode === 'user' ? 'user' : 'default' };
    return true;
  },

  bottom: (s, v) => {
    const m = s.project.model;
    const kinds: Record<string, BottomKind> = { ground: 'slab-on-ground', 'basement-unheated': 'above-unheated', 'basement-heated': 'slab-on-ground' };
    const kind = kinds[v];
    if (!kind) return false;
    m.bottom = { ...m.bottom, kind, from: s.mode === 'user' ? 'user' : 'default' };
    // Sous-sol chauffé : les niveaux lus sous le rez reviennent dans le volume chauffé, murs contre terre.
    if (v === 'basement-heated' && (m.unheatedStoreys ?? []).length > 0) {
      const back = m.unheatedStoreys!.map((st) => ({
        ...st,
        edges: st.edges.map((e) => ({ ...e, boundary: e.boundary === 'heated' ? e.boundary : ('ground' as const) })),
        rooms: st.rooms.map((r) => (r.unlabelled ? r : { ...r, heated: true, needsReview: false })),
      }));
      m.storeys = [...back, ...m.storeys];
      delete m.unheatedStoreys;
    }
    return true;
  },

  'unheated-zone': (s, v) => {
    if (v === 'unheated') return true;
    if (v !== 'heated') return false;
    // Le local est dans le volume chauffé : l'emprise entière redevient le contour, le local compte dans An.
    const m = s.project.model;
    const annexNames: string[] = [];
    const restoredIds = new Set<string>();
    let annexDoors = 0;
    m.storeys = m.storeys.map((st) => {
      if (!st.footprint || !st.edges.some((e) => e.boundary === 'unheated')) return st;
      const sheet: PlanSheet = {
        id: st.sheetId ?? st.id,
        name: st.name,
        bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
        metresPerUnit: st.metresPerUnit,
        detected: {
          outline: st.footprint.outline,
          rooms: [],
          openings: st.footprint.openings.map((o) => ({ kind: o.kind, a: o.a, b: o.b, width: o.width, height: o.height, exterior: true })),
          notes: [],
        },
      };
      const restored = restoreFootprint(st, sheet);
      if (!restored) return st;
      const old = st.outline;
      const rooms = restored.rooms.map((r): Room => {
        if (r.heated || r.unlabelled || !r.polygon || r.polygon.length < 3) return r;
        const c = centroid(r.polygon);
        return pointInPolygon(c, st.footprint!.outline) && !pointInPolygon(c, old) ? { ...r, heated: true, needsReview: false, area: touched(s, r.area.value, r.area) } : r;
      });
      for (const r of rooms) if (r.heated && !st.rooms.find((x) => x.id === r.id)?.heated && r.name.trim()) annexNames.push(r.name.trim());
      // Les portes de l'annexe (porte de garage) sont des portes extérieures à part, pas la porte d'entrée.
      const before = new Set(st.openings.map((o) => o.id));
      const openings = restored.openings.map((o): Opening => {
        if (o.kind !== 'door' || before.has(o.id)) return o;
        annexDoors++;
        return { ...o, constructionId: DOOR_ANNEX_ID };
      });
      const { footprint: _f, ...rest } = restored;
      restoredIds.add(st.id);
      return { ...rest, rooms, openings };
    });
    // Le local est chauffé : le plancher de l'étage du dessus ne donne plus sur un local non chauffé.
    m.storeys = m.storeys.map((st, i) => {
      const below = m.storeys[i - 1];
      if (!below || !restoredIds.has(below.id) || !st.floorOverUnheated) return st;
      const { floorOverUnheated: _o, ...rest } = st;
      return rest;
    });
    if (annexDoors > 0 && !m.constructions.some((c) => c.id === DOOR_ANNEX_ID)) {
      const names = [...new Set(annexNames)];
      const name = names.length > 0 ? t(s.lang, 'engine.row.expert.doorAnnex', { name: names.join(', ') }) : t(s.lang, 'engine.row.expert.doorAnnexPlain');
      m.constructions = [...m.constructions, doorHypothesis(DOOR_ANNEX_ID, name, false, s.lang)];
    }
    return true;
  },

  'an-unlabelled': (s, v) => {
    const m = s.project.model;
    const unlabelled = m.storeys.flatMap((st) => st.rooms.filter((r) => r.unlabelled));
    const total = unlabelled.reduce((a, r) => a + (r.area.value > 0 ? r.area.value : 0), 0);
    const count = (st: Storey, heated: boolean): Storey => ({
      ...st,
      rooms: st.rooms.map((r) => (r.unlabelled ? { ...r, heated, needsReview: false, area: touched(s, r.area.value, r.area) } : r)),
    });
    if (v === 'include' || v === 'exclude') {
      m.storeys = m.storeys.map((st) => count(st, v === 'include'));
      return true;
    }
    // Niveau par niveau : « only:<niveau> » (ce niveau seulement) ou « <niveau>=include;<niveau>=exclude ».
    const levels = new Set(m.storeys.filter((st) => st.rooms.some((r) => r.unlabelled)).map((st) => st.id));
    let choice: Map<string, boolean> | null = null;
    if (v.startsWith('only:')) {
      const id = v.slice(5);
      if (levels.has(id)) choice = new Map([...levels].map((x) => [x, x === id]));
    } else if (v.includes('=')) {
      const map = new Map<string, boolean>();
      for (const part of v.split(/\s*;\s*/).filter(Boolean)) {
        const [id, how] = part.split('=').map((x) => x.trim());
        if (!id || !levels.has(id) || (how !== 'include' && how !== 'exclude')) return false;
        map.set(id, how === 'include');
      }
      if (map.size > 0) choice = map;
    }
    if (choice) {
      const c = choice;
      m.storeys = m.storeys.map((st) => (c.has(st.id) ? count(st, c.get(st.id)!) : st));
      return true;
    }
    // Saisie libre : surface (m²) à compter en plus des pièces étiquetées, répartie comme les surfaces mesurées.
    const area = parseNumber(v);
    if (area === null || !(area >= 0) || area > 10000) return false;
    if (total > 0) {
      m.storeys = m.storeys.map((st) => ({
        ...st,
        rooms: st.rooms.map((r) => (r.unlabelled ? { ...r, heated: area > 0, needsReview: false, area: touched(s, Math.round(((area * r.area.value) / total) * 100) / 100) } : r)),
      }));
      return true;
    }
    const first = m.storeys[0];
    if (!first) return false;
    const room: Room = { id: `${first.id}-unlabelled`, name: t(s.lang, 'auto.room.unlabelled'), area: touched(s, area), heated: area > 0, needsReview: false, unlabelled: true };
    m.storeys = [{ ...first, rooms: [...first.rooms, room] }, ...m.storeys.slice(1)];
    return true;
  },

  materials: (s, v) => {
    if (!isConfirm(v)) return false;
    if (s.mode === 'unknown') return true; // déjà des hypothèses étiquetées
    s.project.model.constructions = s.project.model.constructions.map((c): Construction => {
      if (c.category === 'door' || !(c.layers && c.layers.length > 0)) return c;
      const layers = c.layers.map((l) => {
        if (!l.lambda) return l; // aucune λ proposée : reste à choisir dans l'outil
        const { doubt: _d, ...rest } = l;
        return { ...rest, lambda: { value: l.lambda.value, from: 'user' as const }, thicknessCm: l.thicknessUnknown ? l.thicknessCm : { value: l.thicknessCm.value, from: 'user' as const } };
      });
      const next: Construction = { ...c, layers };
      next.u = precalculatedU(next);
      return next;
    });
    return true;
  },

  windows: (s, v, doubt) => {
    if (!(isConfirm(v) || v === 'triple-new')) return false;
    if (s.mode === 'unknown') return true;
    // Réponse champ par champ (carte, dialogue « Modifier », parcours guidé) : seul ce que l'utilisateur a touché
    // devient « vous » ; une hypothèse non touchée reste une hypothèse, une lecture reste lue.
    const fields = s.context.windows;
    if (fields) {
      // Le triple vitrage supposé n'est pas touché par une saisie de valeurs : il reste une hypothèse.
      s.project.model = applyWindowCardValues(s.project.model, fields);
      // Une valeur VIDÉE par l'utilisateur est sa décision (« vous ») : notée, pour que chaque ligne le dise.
      if (s.mode === 'user') {
        const a = s.project.answers;
        for (const k of ['ug', 'uf', 'g', 'frame'] as const) {
          if (!own(fields, k) || fields[k] === undefined) continue;
          if (fields[k] === null) markClearedByUser(a, `window.${k}`);
          else unmarkClearedByUser(a, `window.${k}`);
        }
      }
      return true;
    }
    // Construction neuve dont la planche contredit le triple vitrage (question, pas carte) : valider sans saisir ne
    // confirme rien. Les valeurs saisies sur la carte sont déjà « vous » ; le reste (cadre, portes) reste une
    // hypothèse à vérifier, une valeur lue reste lue.
    if (s.project.answers.occasion === 'new' && !fromAssumptionCard(doubt) && !isNewBuildAssumed(s.project.answers, 'windowGeneration')) return true;
    // Hypothèse de construction neuve (triple vitrage) confirmée : la génération des fenêtres l'est aussi.
    if (isNewBuildAssumed(s.project.answers, 'windowGeneration') && s.project.answers.windowGeneration) setAnswer(s, 'windowGeneration', s.project.answers.windowGeneration);
    const m = s.project.model;
    // Valider confirme les valeurs : une valeur supposée devient « vous » ; une valeur LUE sur la planche reste lue
    // (« Triple vitrage Uw 0,80 »), confirmée (confiance 1), jamais présentée comme saisie.
    const mine = <T>(x: Sourced<T> | null | undefined): Sourced<T> | null | undefined =>
      x ? (x.from === 'plan' ? { value: x.value, from: 'plan', confidence: 1, ...(x.source ? { source: x.source } : {}) } : { value: x.value, from: 'user' }) : x;
    m.windowTypes = m.windowTypes.map((w): WindowType => {
      const next: WindowType = { ...w, g: mine(w.g) ?? null };
      if (w.ug !== undefined) next.ug = mine(w.ug) ?? null;
      if (w.uf !== undefined) next.uf = mine(w.uf) ?? null;
      if (w.psiG !== undefined) next.psiG = mine(w.psiG) ?? null;
      if (w.geometry) next.geometry = { ...w.geometry, frameWidth: { value: w.geometry.frameWidth.value, from: 'user' }, fensterTyp: { value: w.geometry.fensterTyp.value, from: 'user' } };
      // Un Uw lu sur la planche (« Triple vitrage Uw 0,80 ») ou saisi tel quel est confirmé avec SA valeur : jamais
      // remplacé par un pré-calcul (règle unique `refreshedUw`) ; un Uw pré-calculé qui ne peut plus l'être manque.
      next.uw = w.uw && !isPrecalculatedUw(w) ? (mine(w.uw) ?? null) : refreshedUw(w, next);
      return next;
    });
    m.constructions = m.constructions.map((c) => (c.category === 'door' && c.u ? { ...c, u: { value: c.u.value, from: 'user' } } : c));
    return true;
  },

  ventilation: (s, v, doubt) => {
    const o = OPTION(['windows', 'exhaust', 'balanced-hr'] as const, v);
    if (!o) return false;
    setMainChoice(s, 'ventilation', o, s.context.ventilation !== undefined);
    const a = s.project.answers;
    const assumed = (k: keyof ProjectAnswers): boolean => isNewBuildAssumed(a, k);
    // Hypothèses de construction neuve de la ventilation : sans objet pour une autre ventilation (appareil,
    // rendement, puissance ; débit et étanchéité « avec ventilation » pour une aération par les fenêtres) : retirées.
    const drop = (k: VentilationField): void => {
      if (!assumed(k)) return;
      a[k] = null;
      const proposed = { ...(a.proposed ?? {}) };
      delete proposed[k];
      if (Object.keys(proposed).length > 0) a.proposed = proposed;
      else delete a.proposed;
    };
    if (o === 'balanced-hr') {
      // Réponse champ par champ (carte de ventilation) : saisi → « vous » ; vidé → vide, « à saisir », avec la marque
      // durable « vidé par l'utilisateur » (l'appareil comme les nombres) ; absent → non touché.
      const fields = s.context.ventilation;
      const touched = new Set<VentilationField>();
      if (fields) {
        const own = (k: string): boolean => Object.prototype.hasOwnProperty.call(fields, k);
        // Un AUTRE appareil de la gamme choisi à la place d'un appareil de la gamme : les marques « vidé » du rendement
        // et de la puissance valaient pour l'ancien ; elles sont levées et les valeurs du certificat du nouveau
        // s'appliquent (hypothèses), sauf si l'utilisateur les donne ou les vide lui-même avec ce choix. Sans appareil
        // de la gamme avant (vidé, ou appareil libre), rien ne dit pour lequel la valeur a été vidée : elle reste vide
        // (retirer puis remettre le même appareil ne la remplit pas). Un débit vidé reste vidé.
        const chosen = own('ventilationUnit') ? ventilationUnitByName(fields.ventilationUnit) : null;
        const before = ventilationUnitByName(s.project.answers.ventilationUnit);
        if (chosen && before && chosen.id !== before.id) {
          for (const k of ['heatRecovery', 'fanPower'] as const) if (!own(k)) unmarkClearedByUser(s.project.answers, k);
        }
        for (const k of VENT_FIELDS) {
          if (!own(k)) continue;
          touched.add(k);
          const value = fields[k];
          if (value === null || value === undefined || value === '') {
            const answers = s.project.answers;
            (answers as unknown as Record<string, unknown>)[k] = null;
            // Marque durable : l'outil ne remplira plus ce champ (ni hypothèse, ni valeur d'appareil).
            markClearedByUser(answers, k);
            if (answers.proposed) {
              const proposed = { ...answers.proposed };
              delete proposed[k];
              if (Object.keys(proposed).length > 0) answers.proposed = proposed;
              else delete answers.proposed;
            }
          } else setAnswer(s, k, value as never);
        }
        if (own('n50')) setAnswer(s, 'n50', fields.n50 ?? null);
      }
      // Ce qui n'est pas touché : valeurs par défaut d'un bâtiment neuf (débit, étanchéité, appareil), et rendement et
      // puissance de l'appareil retenu s'il est de la gamme — jamais ceux d'un autre appareil.
      s.project = settleVentilationAnswer(s.project, touched, s.lang);
      // Réponse d'avant (sans détail des champs) depuis la carte d'hypothèse : les valeurs supposées sont confirmées.
      if (!fields && fromAssumptionCard(doubt) && s.mode === 'user') {
        const now = s.project.answers;
        for (const k of VENT_FIELDS) {
          const value = now[k];
          if (isNewBuildAssumed(now, k) && value !== null && value !== undefined) setAnswer(s, k, value);
        }
      }
    } else {
      for (const k of ['ventilationUnit', 'heatRecovery', 'fanPower'] as const) drop(k);
      if (o === 'windows') {
        drop('ventilationFlow');
        drop('airtightness');
      }
    }
    return true;
  },

  heating: (s, v, doubt) => {
    const generators: readonly HeatGenerator[] = ['gas-condensing', 'gas-low-temp', 'oil-condensing', 'oil-low-temp', 'old-boiler', 'heat-pump-air', 'heat-pump-ground', 'pellets', 'wood-logs', 'district-heating', 'electric-direct', 'other'];
    const g = OPTION(generators, v);
    if (!g) return false;
    // Générateur encore supposé : la carte d'hypothèse, ou la question posée parce que la planche ne contredit que
    // l'eau chaude (le générateur et l'émission y étaient proposés comme hypothèses).
    const fromHypothesis = fromAssumptionCard(doubt) || isNewBuildAssumed(s.project.answers, 'heatGenerator');
    setMainChoice(s, 'heatGenerator', g, s.context.heating !== undefined);
    const pumpChosen = g === 'heat-pump-air' || g === 'heat-pump-ground';
    // La planche NIE le plancher chauffant sans dire l'émission (« Pas de plancher chauffant ») : il n'est pas proposé
    // de nouveau comme valeur d'usage ; l'émission reste à choisir.
    const before = s.project.answers.heatEmission;
    // Jugé aussi sur la lecture : la question rouverte depuis le dossier ne porte plus sa contradiction.
    const emissionDenied = ((doubt.contradicted ?? []).includes('emission') || deniesFloorHeating(s.context.reading)) && (before === null || before === undefined);
    // Réponse champ par champ (carte, dialogue « Modifier », parcours guidé) : le générateur est la réponse ; pour le
    // reste, saisi → « vous », vidé → vide (« à saisir », plus rempli par l'outil), absent → non touché (une hypothèse
    // reste une hypothèse, une lecture reste lue). L'émission et les températures supposées pour une pompe à chaleur
    // ne valent pas pour un autre générateur : retirées si elles ne sont que supposées.
    const fields = s.context.heating;
    if (fields && s.mode === 'user') {
      const a = s.project.answers;
      for (const k of HEAT_FIELDS) {
        if (own(fields, k) && fields[k] !== undefined) {
          const value = fields[k];
          if (value === null) {
            (a as unknown as Record<string, unknown>)[k] = null;
            markClearedByUser(a, k);
            dropProposal(a, k);
          } else setAnswer(s, k, value as never);
          continue;
        }
        const supposed = isNewBuildAssumed(a, k) || a.proposed?.[k]?.tool === true;
        // Le régime supposé (35/28) est celui d'un plancher chauffant : avec une autre émission (radiateurs choisis
        // par vous), il ne vaut plus — vide, « à saisir », comme quand les radiateurs sont lus sur la planche.
        const otherEmission = k === 'emissionTemps' && a.heatEmission !== null && a.heatEmission !== undefined && a.heatEmission !== 'floor-heating';
        if (((!pumpChosen && (k === 'heatEmission' || k === 'emissionTemps')) || otherEmission) && supposed) {
          a[k] = null;
          dropProposal(a, k);
        }
      }
      const usual = t(s.lang, 'doubt.suggested.source');
      if (pumpChosen) {
        if (!emissionDenied) suggestAnswer(s, 'heatEmission', 'floor-heating', 0, usual, true);
        // Retour au plancher chauffant sans régime saisi : le régime d'usage revient (hypothèse).
        if (a.heatEmission === 'floor-heating') suggestAnswer(s, 'emissionTemps', '35/28', 0, usual, true);
      }
      suggestAnswer(s, 'hotWater', 'with-heating', 0, usual, true);
      suggestAnswer(s, 'hotWaterStorageInside', true, 0, usual, true);
      return true;
    }
    // Hypothèses de construction neuve de la carte (eau chaude par la pompe à chaleur, ballon dans le volume chauffé,
    // émission et températures d'usage) : confirmées avec la pompe à chaleur ; pour un autre générateur, l'eau chaude
    // reste une hypothèse et l'émission et les températures d'une pompe à chaleur sont retirées (à choisir).
    const a = s.project.answers;
    const pump = g === 'heat-pump-air' || g === 'heat-pump-ground';
    for (const k of ['hotWater', 'hotWaterStorageInside', 'heatEmission', 'emissionTemps'] as const) {
      if (!isNewBuildAssumed(a, k)) continue;
      const value = a[k];
      if (pump && fromAssumptionCard(doubt) && s.mode === 'user' && value !== null && value !== undefined) setAnswer(s, k, value);
      else if (pump && fromHypothesis) {
        // Question posée parce que la planche ne contredisait que l'eau chaude : le générateur est tranché ; ce qui
        // l'accompagnait (émission, températures, ballon) n'a été ni lu ni saisi : il reste une HYPOTHÈSE de
        // construction neuve, étiquetée comme telle (jamais « proposé par la lecture »).
        continue;
      }
      else if (!pump && (k === 'heatEmission' || k === 'emissionTemps')) {
        a[k] = null;
        const proposed = { ...(a.proposed ?? {}) };
        delete proposed[k];
        if (Object.keys(proposed).length > 0) a.proposed = proposed;
        else delete a.proposed;
      }
    }
    // La carte SUGGÈRE aussi l'émission et l'eau chaude (plancher chauffant basse température pour une pompe à
    // chaleur, eau chaude par le même générateur, ballon dans le volume chauffé) : l'utilisateur ne les a pas
    // données, elles restent des hypothèses (confiance 0) à confirmer dans le dossier.
    const usual = t(s.lang, 'doubt.suggested.source');
    if ((g === 'heat-pump-air' || g === 'heat-pump-ground') && !emissionDenied) {
      suggestAnswer(s, 'heatEmission', 'floor-heating', 0, usual, true);
      suggestAnswer(s, 'emissionTemps', '35/28', 0, usual, true);
    }
    suggestAnswer(s, 'hotWater', 'with-heating', 0, usual, true);
    suggestAnswer(s, 'hotWaterStorageInside', true, 0, usual, true);
    return true;
  },

  'thermal-bridges': (s, v) => {
    const o = OPTION(['0.10', '0.05', '0.03', 'detailed'] as const, v);
    if (!o) return false;
    setAnswer(s, 'thermalBridges', o);
    // Construction lourde : béton ou maçonnerie lus dans les compositions.
    const heavy = s.project.model.constructions.some((c) => (c.layers ?? []).some((l) => ['beton', 'beton-arme', 'bloc-beton', 'brique', 'silico-calcaire'].includes(l.material ?? '')));
    // Lue dans les compositions, pas donnée par l'utilisateur : une proposition, avec la confiance d'une source.
    if (heavy) suggestAnswer(s, 'thermalMass', 'heavy', CONFIDENCE_SINGLE_SOURCE, t(s.lang, 'doubt.suggested.compositions'), 'read');
    return true;
  },

  openings: (_s, v) => isConfirm(v),

  'building-type': (s, v) => {
    const o = OPTION(['EFH', 'MFH'] as const, v);
    if (!o) return false;
    setAnswer(s, 'buildingType', o);
    const a = s.project.answers;
    if (o === 'EFH') setAnswer(s, 'dwellings', 1);
    else if (a.dwellings !== null && a.dwellings > 1) setAnswer(s, 'dwellings', a.dwellings);
    else if (a.dwellings === 1) a.dwellings = null; // un immeuble collectif n'a pas un seul logement : à saisir
    return true;
  },

  heights: (s, v) => {
    const m = s.project.model;
    if (isConfirm(v)) {
      m.storeys = m.storeys.map((st) => ({ ...st, grossHeight: touched(s, st.grossHeight.value, st.grossHeight) }));
      return true;
    }
    const values = parseNumbers(v);
    if (!values || !values.every((h) => h > 1 && h < 20) || !(values.length === 1 || values.length === m.storeys.length)) return false;
    m.storeys = m.storeys.map((st, i) => ({ ...st, grossHeight: touched(s, values.length === 1 ? values[0]! : values[i]!) }));
    return true;
  },

  'room-heated': (s, v) => {
    if (v !== 'heated' && v !== 'unheated') return false;
    const heated = v === 'heated';
    const m = s.project.model;
    // « Je ne sais pas » : la pièce est comptée comme proposé, mais reste signalée à trancher (hypothèse).
    const review = s.mode === 'unknown';
    m.storeys = m.storeys.map((st) => ({
      ...st,
      rooms: st.rooms.map((r) => (r.needsReview && !r.unlabelled && r.area.value > 0 ? { ...r, heated, needsReview: review } : r)),
    }));
    return true;
  },

  'opening-heights': (s, v, doubt) => {
    const m = s.project.model;
    // Hauteur donnée par l'utilisateur (ou hypothèse étiquetée) : la largeur garde sa provenance ; la baie entière
    // prend la plus faible des deux (une largeur supposée reste « estimate », jamais confirmée par ricochet).
    const setHeight = (o: OpeningHeights, height: number): OpeningHeights => {
      const widthFrom: Provenance = o.from === 'default' ? 'plan' : o.from;
      const heightMark: Provenance = s.mode === 'user' ? 'user' : 'default';
      return { ...o, height, heightFrom: heightMark, from: s.mode === 'user' ? weakest(widthFrom, 'user') : o.from };
    };
    // Convention de hauteur pour tout le projet : cote du plan, cote du plan + 5 cm, ou hauteur vue en façade.
    if (doubt.options.some((o) => o.value === 'elevation')) {
      if (v !== 'plan' && v !== 'plan+5' && v !== 'elevation') return false;
      const pick = (o: OpeningHeights): number | null => {
        if (o.heightPlan === undefined || o.heightElevation === undefined) return null;
        if (v === 'plan') return o.heightPlan;
        if (v === 'plan+5') return Math.round((o.heightPlan + 0.05) * 1000) / 1000;
        return o.heightElevation;
      };
      m.storeys = m.storeys.map((st) => ({
        ...st,
        openings: st.openings.map((o) => {
          const h = pick(o as OpeningHeights);
          return h === null ? o : setHeight(o as OpeningHeights, h);
        }),
      }));
      // Les types de fenêtres (« AV 101*125 X2 »), leur géométrie et leur Uw suivent les nouvelles hauteurs.
      s.project.model = retypeExpertWindows(m, s.lang);
      return true;
    }
    // Seules les FENÊTRES ANNONCÉES par la question (hauteur d'usage) sont visées : une hauteur lue n'est jamais
    // remplacée, une porte garde sa hauteur de porte.
    const listed = new Set((doubt.openings ?? []).map((o) => `${o.storeyId}:${o.openingId}`));
    const target = (st: Storey, o: Opening): boolean =>
      o.kind === 'window' && heightFromOf(o) === 'default' && (listed.size === 0 || listed.has(`${st.id}:${o.id}`));
    // Valider sans donner de hauteur : rien n'a été vu ni saisi. La hauteur d'usage reste une HYPOTHÈSE étiquetée,
    // jamais une valeur « confirmée par vous » ni « lue » (comme « je ne sais pas »).
    if (isConfirm(v)) {
      s.mode = 'unknown';
      return true;
    }
    const h = parseNumber(v);
    if (h === null || !(h > 0.2 && h < 6)) return false;
    if (!m.storeys.some((st) => st.openings.some((o) => target(st, o)))) return false;
    m.storeys = m.storeys.map((st) => ({ ...st, openings: st.openings.map((o) => (target(st, o) ? setHeight(o as OpeningHeights, h) : o)) }));
    s.project.model = retypeExpertWindows(m, s.lang);
    return true;
  },

  renewables: (s, v) => {
    if (v !== 'none' && v !== 'pv' && v !== 'solar-thermal') return false;
    setAnswer(s, 'photovoltaic', v === 'pv');
    setAnswer(s, 'solarThermal', v === 'solar-thermal');
    return true;
  },

  north: (s, v) => {
    const m = s.project.model;
    if (isConfirm(v)) {
      if (s.mode === 'unknown') {
        m.northAngle = touched(s, m.northAngle.value);
        return true;
      }
      m.northAngle = touched(s, m.northAngle.value, m.northAngle);
      return true;
    }
    const a = parseNumber(v.replace(/°$/, ''));
    if (a === null || Math.abs(a) > 3600) return false;
    s.project.model = reorient({ ...m, northAngle: touched(s, ((a % 360) + 360) % 360) }, s.lang);
    return true;
  },

  year: (s, v) => {
    const y = parseNumber(v);
    if (y === null || !Number.isInteger(y) || y < 1800 || y > 2200) return false;
    setAnswer(s, 'yearBuilt', y);
    return true;
  },

  identity: (s, v) => {
    const a = s.project.answers;
    if (isConfirm(v)) {
      if (!(a.street.trim() && a.locality.trim())) return false;
      for (const key of ['projectName', 'street', 'postcode', 'locality'] as const) if (a[key].trim()) setAnswer(s, key, a[key]);
      return true;
    }
    // « 12, rue des Essais, L-0000 Exempleville » : la partie avec le code postal donne la localité.
    const parts = v.split(/\s*[,;\n]\s*/).filter(Boolean);
    const at = parts.findIndex((p) => /^(L-?\s?)?\d{4}\b/i.test(p));
    if (at < 0) {
      setAnswer(s, 'street', v);
      return true;
    }
    const m = /^((?:L-?\s?)?\d{4})\s+(.+)$/i.exec(parts[at]!);
    if (m) {
      setAnswer(s, 'postcode', m[1]!.replace(/\s/g, '').toUpperCase());
      setAnswer(s, 'locality', m[2]!.trim());
    } else setAnswer(s, 'postcode', parts[at]!.toUpperCase());
    const street = parts.slice(0, at).join(', ');
    if (street) setAnswer(s, 'street', street);
    return true;
  },
};

function formatDen(den: number): string {
  return Number.isInteger(den) ? String(den) : String(den).replace('.', ',');
}

/**
 * Nord corrigé : l'orientation des façades dessinées suit (côté du plan + nouveau nord), et les types de fenêtres
 * nommés par façade sont refaits (voir `retypeExpertWindows`).
 */
function reorient(model: BuildingModel, lang: Lang): BuildingModel {
  const north = model.northAngle.value;
  const facadeViews = model.facadeViews?.map((f) =>
    f.planSideDeg !== undefined ? { ...f, orientation: sectorOfAzimuth((((north + f.planSideDeg) % 360) + 360) % 360) } : f,
  );
  return retypeExpertWindows({ ...model, ...(facadeViews ? { facadeViews } : {}) }, lang);
}

const AUTO_WINDOW_TYPE = /^window-(N|NE|E|SE|S|SW|W|NW)-\d+-\d+$/;

/**
 * Types de fenêtres « à la manière de l'expert » refaits d'après les baies du modèle (façade, largeur, hauteur) :
 * après un changement de nord ou de hauteur, le nom (« AV 101*125 X2 »), la géométrie de la feuille des fenêtres et
 * le Uw pré-calculé suivent. Les valeurs de l'ancien type d'une baie (Ug, Uf, Ψg, g, cadre ; lues, saisies, vidées ou
 * supposées) sont reportées champ par champ sur son nouveau type, avec les nouvelles dimensions et le Uw recalculé.
 * Les types choisis à la main ne bougent pas.
 */
export function retypeExpertWindows(model: BuildingModel, lang: Lang): BuildingModel {
  const isAuto = (id: string | null): id is string => id !== null && AUTO_WINDOW_TYPE.test(id) && id !== DEFAULT_WINDOW_TYPE_ID;
  const before = new Map(model.windowTypes.map((w) => [w.id, w]));
  const previous = new Map<string, string>(); // `${étage}:${baie}` → ancien type
  for (const st of model.storeys) for (const o of st.openings) if (isAuto(o.windowTypeId)) previous.set(`${st.id}:${o.id}`, o.windowTypeId);
  const reset: BuildingModel = {
    ...model,
    windowTypes: model.windowTypes.filter((w) => !isAuto(w.id)),
    storeys: model.storeys.map((st) => ({
      ...st,
      openings: st.openings.map((o) => (isAuto(o.windowTypeId) ? { ...o, windowTypeId: null } : o)),
    })),
  };
  const next = withExpertWindowTypes(reset, lang);
  // Chaque nouveau type garde, CHAMP PAR CHAMP, les valeurs de l'ancien type de ses baies : Ug, Uf, g, Ψg, cadre, Uw,
  // qu'elles soient lues, saisies, vidées par l'utilisateur ou supposées (vitrage contredit : valeurs d'usage du
  // triple vitrage retirées). Refaire les types d'après les hauteurs ne change que leur géométrie : une valeur touchée
  // sur la carte (un Uf vidé, un g saisi, un cadre saisi) n'est jamais remplacée par une valeur d'usage neuve.
  const carried = new Map<string, WindowType>(); // nouveau type → ancien type d'une de ses baies
  for (const st of next.storeys) {
    for (const o of st.openings) {
      if (!isAuto(o.windowTypeId) || carried.has(o.windowTypeId)) continue;
      const old = before.get(previous.get(`${st.id}:${o.id}`) ?? '');
      if (old) carried.set(o.windowTypeId, old);
    }
  }
  return {
    ...next,
    windowTypes: next.windowTypes.map((w): WindowType => {
      const old = isAuto(w.id) ? carried.get(w.id) : undefined;
      if (!old) return w;
      const out: WindowType = { ...old, id: w.id, name: w.name };
      if (w.geometry) out.geometry = { ...w.geometry, ...(old.geometry ? { frameWidth: old.geometry.frameWidth, fensterTyp: old.geometry.fensterTyp, panes: old.geometry.panes } : {}) };
      // Un Uw lu ou saisi tel quel est gardé ; un Uw pré-calculé est refait sur la nouvelle géométrie, ou vidé.
      out.uw = refreshedUw(old, out);
      return out;
    }),
  };
}
