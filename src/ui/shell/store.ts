/**
 * État de l'application : UN magasin zustand (projet, documents chargés, écran courant, langue, historique
 * annuler / rétablir avec fusion, état d'interface).
 *
 * Règles :
 *  - le projet et les repères d'avancement ne changent QUE par `apply` : chaque changement passe par l'historique ;
 *  - le projet (jamais les plans) est enregistré tout seul dans le navigateur, avec repli silencieux ;
 *  - les adresses d'objets des fonds de plan sont libérées dès qu'un document est retiré ou remplacé.
 */
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand/vanilla';
import { createContext, useContext } from 'react';
import type { SheetReading } from '../../core/reading';
import type { BottomKind, Lang, Occasion, PlanSheet, Project, ProjectAnswers, Storey, TopClosure } from '../../core/types';
import {
  applyDoubtAnswer,
  applyNewBuildAssumptions,
  buildAutoProject,
  carryOverFromPrevious,
  collectAssumptionCards,
  collectDoubts,
  createEmptyProject,
  followNewBuildAssumptions,
  isNewBuildAssumed,
  NEW_BUILD_FIELDS,
  newBuildSettled,
} from '../../engine';
import type { DoubtAnswerContext, VentilationCardAnswer } from '../../engine';
import type { AutoBuild, Doubt, DoubtId, NewBuildId } from '../../engine';
import { projectFileErrorMessage } from '../../export';
import { t } from '../../i18n';
import { readPlanFile, UnsupportedFormatError } from '../../readers';
import type { FileLike } from '../../readers';
import type { PlanTool } from '../plan';
import { bulkAcceptable, confirmValueOf, doubtStamp, isAnswered, mergeDeck, occasionDoubt, openDoubts, pendingStages, setStage, stageDetails } from './auto';
import type { Anchor } from './auto';
import { browserStorage, clearBulkUndo, clearWorkspace, loadBulkUndo, saveBulkUndo, dropLegacyEntered, initialLang, lightPlanche, loadPosition, loadWorkspace, parseWorkspace, restoredDocument, saveLang, savePosition, saveWorkspace } from './autosave';
import type { StorageLike, StoredWorkspace } from './autosave';
import { dropStoreyMarks, firstOpenStep, markPlanStep, nextOpenStep, sameScaleStoreyIds, stepOfTool, storeySteps } from './checklist';
import {
  applyProposal,
  defaultStoreyName,
  distinctFileName,
  documentSignature,
  findSheet,
  includedSheets,
  carryProposalEdits,
  proposeStoreys,
  relocalizeProposal,
  toLoadedDocument,
} from './documents';
import type { Proposal } from './documents';
import { canRedo, canUndo, commit, createHistory, redo as redoHistory, sealHistory, undo as undoHistory } from './history';
import type { History } from './history';
import type { JumpTarget } from './jump';
import './messages';
import {
  addStorey as addStoreyOp,
  assignSheet as assignSheetOp,
  confirmNorth,
  confirmScale,
  confirmStoreyHeight,
  duplicateStorey as duplicateStoreyOp,
  findStorey,
  moveStorey as moveStoreyOp,
  removeStorey as removeStoreyOp,
  renameStorey as renameStoreyOp,
  relocalizeDefaults,
  replaceStorey,
  setAnswers,
  setBottom as setBottomOp,
  setNorth,
  setTop as setTopOp,
} from './modelOps';
import {
  clearedAnswers,
  firstOpenQuestion,
  hasAnyAnswer,
  isQuestionComplete,
  markQuestion,
  nextQuestion,
  previousQuestion,
  QUESTION_ORDER,
  relevantQuestions,
  REQUIRED_QUESTIONS,
} from './questions';

/** Confiance d'un « neuf » lu dans le cartouche à partir de laquelle le parcours guidé applique la règle (lu, une source). */
const READ_OCCASION_SURE = 0.65;

/** Première question du parcours : la seule indispensable. */
const FIRST_QUESTION: QuestionId = QUESTION_ORDER[0]!;
import { emptyMarks } from './types';

/** Écrans du parcours automatique où « revenir au projet » ramène depuis l'accueil. */
const AUTO_RESUME: readonly Step[] = ['overview', 'doubts', 'dossier'];
import type { ClosedFile, ExpertTab, FixReturn, LoadedDocument, Marks, PlanStepKey, QuestionId, ReadingItem, ReadingStage, ReadingStageKey, Step, Toast, Workspace } from './types';

// ───────────────────────────── Dépendances injectables ─────────────────────────────

export interface ShellDeps {
  storage: StorageLike | null;
  now: () => number;
  revokeUrl: (url: string) => void;
  /** Délai de l'enregistrement automatique (ms) ; 0 = immédiat (tests). */
  autosaveDelay: number;
  /** Va chercher un plan d'exemple (la planche par défaut ici, le DXF sinon) ; lève une erreur s'il est absent. */
  fetchSample: (kind?: SampleKind) => Promise<FileLike>;
  languages: readonly string[];
  /**
   * Temps minimal (ms) pendant lequel chaque étape de lecture reste « en cours » à l'écran, pour qu'on puisse la lire
   * (1,5 s ajoutée au plus en tout) ; 0 = aucune attente (tests).
   */
  stagePause: number;
}

/**
 * Exemples fournis avec l'application (public/samples, données inventées) : une planche d'autorisation synthétique,
 * lue de bout en bout par le parcours automatique, et un plan DXF, qui passe par le parcours guidé.
 */
export type SampleKind = 'planche' | 'dxf';
/** Nom du plan d'exemple DXF : un projet né de lui peut le recharger d'un geste. */
export const SAMPLE_NAME = 'maison-exemple.dxf';
/** Nom de la planche d'exemple. */
export const SAMPLE_PLANCHE_NAME = 'planche-exemple.pdf';
const SAMPLE_FILES: Record<SampleKind, string> = { dxf: SAMPLE_NAME, planche: SAMPLE_PLANCHE_NAME };

async function fetchSampleFromServer(kind: SampleKind = 'dxf'): Promise<FileLike> {
  const name = SAMPLE_FILES[kind];
  const response = await fetch(`./samples/${name}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.arrayBuffer();
  // Un serveur qui renvoie la page d'accueil pour toute adresse inconnue ne doit pas passer pour un plan.
  const head = new TextDecoder().decode(new Uint8Array(data, 0, Math.min(64, data.byteLength))).trimStart().toLowerCase();
  if (data.byteLength < 200 || head.startsWith('<!doctype') || head.startsWith('<html')) throw new Error('sample-missing');
  if (kind === 'planche' && !head.startsWith('%pdf')) throw new Error('sample-missing');
  // La taille entre dans l'empreinte du document : avec elle, l'exemple et le même fichier déposé à la main
  // sont reconnus comme un seul et même plan.
  return { name, size: data.byteLength, arrayBuffer: async () => data };
}

function defaultDeps(): ShellDeps {
  return {
    storage: browserStorage(),
    now: () => Date.now(),
    revokeUrl: (url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Adresse déjà libérée ou environnement sans URL : sans conséquence.
      }
    },
    autosaveDelay: 400,
    fetchSample: fetchSampleFromServer,
    languages: typeof navigator !== 'undefined' ? (navigator.languages ?? [navigator.language]) : [],
    stagePause: 220,
  };
}

// ───────────────────────────── État ─────────────────────────────

export interface ApplyOptions {
  /** Clé de fusion : les changements de même clé qui se suivent de près ne font qu'un pas d'historique. */
  key?: string;
  /** Nom de l'action (clé de traduction « shell.undo.* ») dit à l'utilisateur quand il annule. */
  label?: string;
  window?: number;
  /**
   * Changement invisible (question marquée « vue ») : l'état courant est remplacé sans ouvrir de pas d'historique,
   * pour qu'« annuler » ne paraisse jamais sans effet.
   */
  silent?: boolean;
}

export interface SavedProjectInfo {
  name: string;
  storeys: number;
}

export interface ShellState {
  lang: Lang;
  step: Step;
  history: History<Workspace>;
  documents: LoadedDocument[];
  /** Proposition en cours sur l'écran « Voici ce que j'ai lu ». */
  proposal: Proposal | null;
  reading: ReadingItem[];
  busy: boolean;
  closedFiles: ClosedFile[];
  /**
   * Planche déposée alors qu'un projet automatique est ouvert : elle le REMPLACERAIT, on demande d'abord (noms des
   * fichiers en attente) ; null sinon.
   */
  replaceAsk: string[] | null;
  /** Écran du parcours automatique d'où l'on est allé à l'accueil (« revenir au projet » y ramène) ; null sinon. */
  homeFrom: Step | null;

  storeyId: string | null;
  planStep: PlanStepKey;
  planFocus: 'heights' | 'netArea' | null;
  /** Dernière étape validée (déclenche la petite coche animée). */
  celebrate: { key: string; id: number } | null;

  question: QuestionId;
  questionPart: 'top' | 'bottom' | null;

  expertOpen: boolean;
  expertTab: ExpertTab;
  /** Lignes du résultat cochées « saisies dans LuxEeB-Tool ». */

  toast: Toast | null;
  /** Projet retrouvé dans le navigateur au démarrage, pas encore repris. */
  saved: SavedProjectInfo | null;
  /** État de l'enregistrement automatique. */
  saveState: 'idle' | 'saved' | 'failed' | 'off';

  // ── Parcours automatique ──
  /** Étapes de la lecture en cours d'une planche (vide hors lecture d'un PDF). */
  stages: ReadingStage[];
  /** Document dont la lecture a construit le projet ; null après un rechargement sans la planche. */
  autoDocId: string | null;
  /** Pourquoi la lecture d'une planche ne suffisait pas : le parcours guidé l'explique en tête. */
  /** Pourquoi la planche part dans le parcours guidé, dans chaque langue (la raison du moteur, `AutoBuild.notes`). */
  guidedReason: Partial<Record<Lang, string>> | null;
  /** Questions de doute vues pendant la session, dans l'ordre (pour « précédent ») ; jamais enregistrées. */
  doubtSeen: Doubt[];
  /** Question affichée. */
  doubtId: DoubtId | null;
  /** « Corriger sur le plan » en cours : l'écran où revenir. */
  fixReturn: FixReturn | null;
  /** Endroit allumé sur la miniature de la planche (« voir sur la planche »). */
  locate: Anchor | null;
  /** Ligne de l'écran « lu » qui a allumé l'endroit (null : autre origine). */
  locateBy: string | null;
  /** Questions acceptées d'un geste (« accepter les propositions ») : le récapitulatif les liste avant le dossier. */
  doubtRecap: DoubtId[] | null;
  /**
   * Hypothèse de construction neuve ouverte pour la modifier (carte de engine/assumptions, dans une boîte de
   * dialogue par-dessus l'écran courant : on revient là d'où l'on vient) ; null sinon.
   */
  assumptionId: DoubtId | null;

  setLang(lang: Lang): void;
  goTo(step: Step): void;
  apply(updater: (workspace: Workspace) => Workspace, options?: ApplyOptions): void;
  updateProject(updater: (project: Project) => Project, options?: ApplyOptions): void;
  undo(): void;
  redo(): void;
  showToast(text: string, tone?: Toast['tone']): void;
  dismissToast(): void;

  ingestFiles(files: readonly FileLike[]): Promise<void>;
  /**
   * Plans déposés par l'utilisateur : lus tout de suite, sauf une nouvelle planche qui remplacerait le projet
   * automatique ouvert (confirmation demandée d'abord, voir replaceAsk).
   */
  dropPlans(files: readonly FileLike[]): Promise<void>;
  confirmReplace(): Promise<void>;
  cancelReplace(): void;
  /** Accueil → le projet ouvert : l'écran du parcours automatique d'où l'on venait, sinon le plan. */
  backToProject(): void;
  /** Charge un exemple fourni : le DXF (parcours guidé) sans précision, la planche d'autorisation avec « planche ». */
  loadSample(kind?: SampleKind): Promise<void>;
  startBlank(): void;
  openProjectText(json: string): boolean;
  resumeSaved(): void;
  discardSaved(): void;
  newProject(): void;
  removeDocument(id: string): void;
  /** Relit un document dont le fichier d'origine est encore sous la main (remarques dans la langue actuelle). */
  rereadDocument(id: string): Promise<void>;
  dismissClosedFiles(): void;

  setProposal(proposal: Proposal): void;
  setProposalMode(mode: Proposal['mode']): void;
  acceptProposal(): void;

  selectStorey(storeyId: string): void;
  selectPlanStep(key: PlanStepKey): void;
  confirmPlanStep(key: PlanStepKey): void;
  toolDone(tool: PlanTool): void;
  storeyChanged(next: Storey): void;
  northChanged(angle: number): void;
  addStorey(sheetId: string | null): void;
  duplicateStorey(storeyId: string): void;
  removeStorey(storeyId: string): void;
  moveStorey(storeyId: string, delta: -1 | 1): void;
  renameStorey(storeyId: string, name: string): void;
  assignSheet(storeyId: string, sheetId: string | null): void;
  clearPlanFocus(): void;

  openQuestion(id: QuestionId, part?: 'top' | 'bottom' | null): void;
  answer(patch: Partial<ProjectAnswers>, key?: string): void;
  /**
   * Corrige « neuf ou existant » (écran « lu », parcours guidé) : neuf applique les hypothèses de construction neuve
   * avec l'analyse de la planche, existant les retire (les questions vitrage, chauffage, ventilation reviennent).
   * Un pas d'annulation.
   */
  changeOccasion(value: Occasion): void;
  answerYear(year: number | null, fromPeriod: boolean): void;
  /** `confirmed = false` : détails d'un toit incliné encore à confirmer (voir `modelOps.setTop`). */
  setTop(patch: Partial<Omit<TopClosure, 'from'>>, key?: string, confirmed?: boolean): void;
  setBottom(kind: BottomKind): void;
  continueQuestion(): void;
  /** Marque la question courante comme vue et va droit au résultat (les notes de visite restent facultatives). */
  finishQuestions(): void;
  skipQuestion(): void;
  backQuestion(): void;

  toggleEntered(key: string): void;
  jumpTo(target: JumpTarget): void;
  setExpert(open: boolean, tab?: ExpertTab): void;

  /**
   * Répond à une question de doute (un pas d'annulation), puis passe à la suivante ou au dossier. `edit` : ce que la
   * carte a changé en détail (une couche, un Ug…), appliqué au projet dans le MÊME pas, avant la réponse.
   * `card.ventilation` : réponse champ par champ de la carte de ventilation, transmise au moteur telle quelle
   * (contexte de applyDoubtAnswer : clé absente = non touché, null = vidé, valeur = saisie).
   */
  answerDoubt(doubt: Doubt, value: string, edit?: (project: Project) => Project, card?: { ventilation?: VentilationCardAnswer }): void;
  /**
   * Accepte d'un seul pas d'annulation les propositions des questions données — seulement celles qui en ont une
   * (voir auto.bulkAcceptable) — puis montre le récapitulatif avant le dossier.
   */
  confirmAllDoubts(doubts: readonly Doubt[]): void;
  /**
   * Annule la dernière acceptation groupée : par l'historique quand c'est le dernier pas, sinon (page rechargée)
   * par l'état d'avant gardé avec le projet, tant que le projet n'a pas changé depuis.
   */
  undoBulk(): void;
  showDoubt(id: DoubtId | null): void;
  /**
   * Rouvre une question déjà répondue (pour changer la réponse) : sa carte, telle que le moteur la poserait sans la
   * réponse, s'affiche avec la réponse donnée ; rien ne change tant qu'on ne répond pas.
   */
  reopenDoubt(id: DoubtId): void;
  /** Ouvre la carte d'une hypothèse de construction neuve pour la modifier (null : la referme sans rien changer). */
  openAssumption(id: DoubtId | null): void;
  /**
   * Enregistre une hypothèse modifiée (UN pas d'annulation) : même chemin qu'une réponse (applyDoubtAnswer, avec le
   * détail de la carte appliqué avant), sans passer à une question ; la boîte se referme sur l'écran d'origine.
   */
  saveAssumption(doubt: Doubt, value: string, edit?: (project: Project) => Project, card?: { ventilation?: VentilationCardAnswer }): void;
  /** Question précédente du paquet de la session. */
  previousDoubt(): void;
  /** Ouvre l'éditeur de plan sur l'outil voulu ; « Terminé, revenir » ramène à l'écran d'origine. */
  openFix(target: { planStep: PlanStepKey; storeyId?: string | null; what: string }): void;
  closeFix(): void;
  /** Allume un endroit de la planche ; `by` : la ligne qui l'a demandé (un second toucher sur ELLE l'éteint). */
  setLocate(anchor: Anchor | null, by?: string): void;

  /** Écrit tout de suite l'enregistrement en attente (fermeture de la page, tests). */
  flushAutosave(): void;
  /** Arrête les minuteries (tests, démontage). */
  dispose(): void;
}

export type ShellStore = StoreApi<ShellState>;

// ───────────────────────────── Sélecteurs ─────────────────────────────

export const selectWorkspace = (s: ShellState): Workspace => s.history.present;
export const selectProject = (s: ShellState): Project => s.history.present.project;
export const selectMarks = (s: ShellState): Marks => s.history.present.marks;
export const selectCanUndo = (s: ShellState): boolean => canUndo(s.history);
export const selectCanRedo = (s: ShellState): boolean => canRedo(s.history);

/** Vrai si le projet suit le parcours automatique (cartes de doute). */
export const selectAutoFlow = (s: ShellState): boolean => s.history.present.marks.flow === 'auto';

let lastReading: { documents: readonly LoadedDocument[]; autoDocId: string | null; result: { reading: SheetReading | undefined; docId: string | null } } | null = null;

/** Lecture de planche du projet : celle du document lu automatiquement, sinon la première disponible (mémorisée). */
export function selectReading(s: ShellState): { reading: SheetReading | undefined; docId: string | null } {
  if (lastReading && lastReading.documents === s.documents && lastReading.autoDocId === s.autoDocId) return lastReading.result;
  const doc = s.documents.find((d) => d.id === s.autoDocId && d.doc.reading) ?? s.documents.find((d) => d.doc.reading);
  const result = { reading: doc?.doc.reading, docId: doc?.id ?? null };
  lastReading = { documents: s.documents, autoDocId: s.autoDocId, result };
  return result;
}

let lastDoubts: { project: Project; documents: readonly LoadedDocument[]; lang: Lang; autoDocId: string | null; result: Doubt[] } | null = null;

/** Toutes les questions de doute du moteur (répondues comprises), mémorisées pour le dernier état. */
let lastProjectDocs: { documents: readonly LoadedDocument[]; docId: string | null; auto: boolean; result: LoadedDocument[] } | null = null;

/**
 * Documents du PROJET : dans le parcours automatique, un projet = une planche (celle de la lecture suivie) ; une
 * planche d'un projet remplacé, encore chargée pour « annuler », n'y mêle pas ses feuilles (questions, dossier,
 * miniature). Parcours guidé : tous les documents. Mémorisé (sélecteur de composant).
 */
export function selectProjectDocuments(s: ShellState): LoadedDocument[] {
  const auto = selectAutoFlow(s);
  const docId = selectReading(s).docId;
  if (lastProjectDocs && lastProjectDocs.documents === s.documents && lastProjectDocs.docId === docId && lastProjectDocs.auto === auto) return lastProjectDocs.result;
  const own = auto && docId !== null ? s.documents.filter((d) => d.id === docId) : [];
  const result = own.length > 0 ? own : [...s.documents];
  lastProjectDocs = { documents: s.documents, docId, auto, result };
  return result;
}

export function selectAllDoubts(s: ShellState): Doubt[] {
  const project = selectProject(s);
  if (lastDoubts && lastDoubts.project === project && lastDoubts.documents === s.documents && lastDoubts.lang === s.lang && lastDoubts.autoDocId === s.autoDocId) return lastDoubts.result;
  let result: Doubt[];
  try {
    // La lecture complète et TOUTES les feuilles de tous les documents (textes compris) : mêmes signaux qu'à la lecture.
    const sheets: PlanSheet[] = selectProjectDocuments(s).flatMap((d) => d.doc.sheets);
    const reading = selectReading(s).reading;
    result = collectDoubts(reading, project, sheets, s.lang);
    // Projet automatique repris sans sa planche (ou avec sa lecture gardée, sans les textes des feuilles) : seules
    // les questions posées avec la planche restent posées.
    const asked = s.history.present.marks.asked;
    const restored = s.documents.find((d) => d.id === selectReading(s).docId)?.restored === true;
    if ((!reading || restored) && s.history.present.marks.flow === 'auto' && asked) result = result.filter((d) => asked.includes(d.id));
  } catch {
    // Moteur en échec : aucune question plutôt qu'un écran cassé (le dossier le dira).
    result = [];
  }
  lastDoubts = { project, documents: s.documents, lang: s.lang, autoDocId: s.autoDocId, result };
  return result;
}

/** Questions encore ouvertes (celles qui ont une réponse valable sont retirées). */
let lastOpen: { all: Doubt[]; project: Project; result: Doubt[] } | null = null;

export function selectOpenDoubts(s: ShellState): Doubt[] {
  const all = selectAllDoubts(s);
  const project = selectProject(s);
  if (lastOpen && lastOpen.all === all && lastOpen.project === project) return lastOpen.result;
  // Le moteur ne pose déjà plus les questions tranchées ; le filtre garde la même vérité si un repli en renvoie.
  const result = openDoubts(all, project);
  lastOpen = { all, project, result };
  return result;
}

let lastDeck: { seen: Doubt[]; open: Doubt[]; result: Doubt[] } | null = null;

/** Paquet de cartes de la session : questions vues puis questions ouvertes (mémorisé : sélecteur de composant). */
export function selectDeck(s: ShellState): Doubt[] {
  const open = selectOpenDoubts(s);
  if (lastDeck && lastDeck.seen === s.doubtSeen && lastDeck.open === open) return lastDeck.result;
  const result = mergeDeck(s.doubtSeen, open);
  lastDeck = { seen: s.doubtSeen, open, result };
  return result;
}

let lastAssumed: { project: Project; documents: readonly LoadedDocument[]; lang: Lang; autoDocId: string | null; all: Doubt[]; result: Doubt[] } | null = null;

/**
 * Hypothèses de construction neuve appliquées SANS question (engine/assumptions `collectAssumptionCards`) : une carte
 * par hypothèse, pour la modifier. Jamais une question posée (la même donnée posée comme question l'emporte : la
 * planche contredit l'hypothèse) ; dans le parcours guidé, seulement pour un bâtiment neuf. Une hypothèse déjà tranchée par l'utilisateur
 * (confirmée ou modifiée) garde sa carte, marquée `confirmed` par le moteur : elle reste modifiable, aussi après un
 * rechargement (la réponse est dans le projet), tant que le bâtiment reste neuf.
 */
const NO_ASSUMPTIONS: Doubt[] = [];

/** Hypothèses dont la réponse à la donnée principale, hors de leur carte, passe quand même par la carte (store.answer). */
const CARD_ANSWERED: readonly NewBuildId[] = ['heating', 'ventilation'];

export function selectAssumptionCards(s: ShellState): Doubt[] {
  const project = selectProject(s);
  // Parcours guidé : les mêmes cartes, seulement pour un bâtiment neuf (réponse « Bâtiment neuf » ou lue).
  if (!selectAutoFlow(s) && project.answers.occasion !== 'new') return NO_ASSUMPTIONS;
  const all = selectAllDoubts(s);
  if (lastAssumed && lastAssumed.project === project && lastAssumed.documents === s.documents && lastAssumed.lang === s.lang && lastAssumed.autoDocId === s.autoDocId && lastAssumed.all === all) return lastAssumed.result;
  const asked = new Set(all.map((d) => d.id));
  let result: Doubt[] = [];
  try {
    const sheets: PlanSheet[] = selectProjectDocuments(s).flatMap((d) => d.doc.sheets);
    result = collectAssumptionCards(selectReading(s).reading, project, sheets, s.lang, { confirmed: true }).filter((d) => d.assumed !== false && !asked.has(d.id));
  } catch {
    // Moteur en échec : aucune hypothèse à modifier plutôt qu'un écran cassé (les questions restent posées).
    result = [];
  }
  if (result.length === 0) result = NO_ASSUMPTIONS;
  lastAssumed = { project, documents: s.documents, lang: s.lang, autoDocId: s.autoDocId, all, result };
  return result;
}

/** Étage affiché sur l'écran « Plan » : celui choisi s'il existe encore, sinon le premier. */
export function currentStorey(state: ShellState): Storey | null {
  const project = selectProject(state);
  return findStorey(project, state.storeyId) ?? project.model.storeys[0] ?? null;
}

/** Vrai si l'écran est accessible depuis la barre d'étapes. */
export function canGoTo(state: ShellState, step: Step): boolean {
  switch (step) {
    case 'home':
      return true;
    case 'read':
      return state.documents.length > 0;
    case 'plan':
      return selectProject(state).model.storeys.length > 0;
    case 'questions':
    case 'result':
    case 'dossier':
      return true;
    case 'overview':
    case 'doubts':
      return selectAutoFlow(state);
  }
}

function isEmptyWorkspace(workspace: Workspace): boolean {
  const { model, answers } = workspace.project;
  if (model.storeys.length > 0 || model.manualRows.length > 0) return false;
  return Object.values(answers).every((v) => v === null || v === '');
}

function savedInfo(workspace: Workspace): SavedProjectInfo {
  return { name: workspace.project.answers.projectName.trim(), storeys: workspace.project.model.storeys.length };
}

/** Pas d'historique qui remplacent le bâtiment : les annuler ou les rétablir ramène un autre projet, avec ses coches. */
const PROJECT_SWAP_LABELS: ReadonlySet<string> = new Set(['shell.undo.openProject', 'shell.undo.newProject', 'shell.undo.acceptProposal', 'shell.undo.autoRead']);

/**
 * Annuler ou rétablir ne touche pas aux lignes cochées « saisies dans LuxEeB-Tool » : ce que l'expert a déjà
 * reporté dans l'outil reste reporté. (Une ligne dont une valeur change perd de toute façon sa coche : sa clé
 * porte l'empreinte des valeurs à saisir.) Exception : le pas qui ramène un autre projet reprend ses coches à lui.
 */
function keepEntered(history: History<Workspace>, before: Workspace, label: string | null | undefined): History<Workspace> {
  const present = history.present;
  if (present.marks.entered === before.marks.entered || (label && PROJECT_SWAP_LABELS.has(label))) return history;
  return { ...history, present: { ...present, marks: { ...present.marks, entered: before.marks.entered } } };
}

// ───────────────────────────── Fabrique ─────────────────────────────

export function createShellStore(overrides: Partial<ShellDeps> = {}): ShellStore {
  const deps: ShellDeps = { ...defaultDeps(), ...overrides };
  const lang = initialLang(deps.storage, deps.languages);
  dropLegacyEntered(deps.storage);
  const found = loadWorkspace(deps.storage);
  const saved = found && !isEmptyWorkspace(found) ? savedInfo(found) : null;

  /**
   * Fichiers d'origine des documents lus pendant cette session (références du navigateur, pas leur contenu) :
   * ils permettent de relire un plan d'un geste, par exemple dans l'autre langue. Jamais enregistrés.
   */
  const sources = new Map<string, FileLike>();
  let toastSerial = 0;
  let celebrateSerial = 0;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingSave: Workspace | null = null;
  /** Fichiers en attente de la confirmation « remplacer le projet » (voir replaceAsk). */
  let pendingReplace: readonly FileLike[] | null = null;
  /** Dernier état écrit avec succès : évite de réécrire le même, et dit s'il existe déjà un enregistrement de cette session. */
  let lastSaved: Workspace | null = null;

  const store = createStore<ShellState>()((set, get) => {
    const toast = (text: string, tone: Toast['tone'] = 'info'): void => {
      set({ toast: { id: ++toastSerial, text, tone } });
    };
    const tr = (key: string, params?: Record<string, string | number>): string => t(get().lang, key, params);

    const writeSave = (): void => {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      const workspace = pendingSave;
      pendingSave = null;
      if (!workspace || workspace === lastSaved) return;
      if (!deps.storage) {
        set({ saveState: 'off' });
        return;
      }
      const result = saveWorkspace(deps.storage, workspace, get().lang);
      if (result.ok) {
        lastSaved = workspace;
        if (get().saveState !== 'saved') set({ saveState: 'saved' });
      } else {
        if (get().saveState !== 'failed') {
          set({ saveState: 'failed' });
          toast(result.error instanceof Error && result.error.name === 'ProjectFileError' ? projectFileErrorMessage(result.error, get().lang) : tr('shell.save.failed.title'), 'warn');
        }
      }
    };

    const scheduleSave = (workspace: Workspace): void => {
      // Un projet vide n'écrase pas un projet enregistré que l'utilisateur n'a pas encore repris ou écarté.
      if (isEmptyWorkspace(workspace) && (get().saved !== null || lastSaved === null)) return;
      pendingSave = workspace;
      if (deps.autosaveDelay <= 0) {
        writeSave();
        return;
      }
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = setTimeout(writeSave, deps.autosaveDelay);
    };

    const apply = (updater: (workspace: Workspace) => Workspace, options: ApplyOptions = {}): void => {
      const state = get();
      const current = state.history.present;
      let next = updater(current);
      if (next === current || (next.project === current.project && next.marks === current.marks)) return;
      // Ventilation encore supposée (construction neuve) : son débit et son appareil suivent An après TOUTE
      // modification du projet, y compris une correction faite dans l'éditeur de plan (contour, pièces), dans le même
      // pas d'annulation. Rend le même projet quand rien ne change (bâtiment existant, ventilation confirmée…).
      if (next.project !== current.project) {
        try {
          const followed = followNewBuildAssumptions(next.project, state.lang);
          if (followed !== next.project) next = { ...next, project: followed };
        } catch {
          // Calcul de An impossible sur ce projet : la ventilation reste telle quelle (le dossier la suit de toute façon).
        }
      }
      if (options.silent) {
        set({ history: { ...state.history, present: next } });
        scheduleSave(next);
        return;
      }
      const commitOptions: Parameters<typeof commit>[2] = { now: deps.now() };
      if (options.key !== undefined) commitOptions.key = options.key;
      if (options.label !== undefined) commitOptions.label = options.label;
      if (options.window !== undefined) commitOptions.window = options.window;
      const history = commit(state.history, next, commitOptions);
      // Commencer un autre travail remplace le projet retrouvé au démarrage.
      set(state.saved !== null && !isEmptyWorkspace(next) ? { history, saved: null } : { history });
      scheduleSave(next);
    };

    const updateProject = (updater: (project: Project) => Project, options?: ApplyOptions): void => {
      apply((ws) => {
        const project = updater(ws.project);
        return project === ws.project ? ws : { ...ws, project };
      }, options);
    };

    /**
     * Ce qui a servi à poser les questions (lecture de la planche suivie et feuilles du projet) : passé au moteur avec
     * chaque réponse, pour qu'un « neuf » tranché par l'utilisateur applique les hypothèses de construction neuve avec
     * l'analyse de la planche (contradictions comprises), comme à la lecture.
     */
    const answerContext = (): DoubtAnswerContext => {
      const state = get();
      return { reading: selectReading(state).reading, sheets: selectProjectDocuments(state).flatMap((d) => d.doc.sheets) };
    };

    /**
     * « Neuf ou existant » tranché par l'utilisateur, par le moteur (applyDoubtAnswer sur la question « occasion ») :
     * neuf applique les hypothèses de construction neuve avec l'analyse de la planche (contradictions comprises),
     * existant les retire et rend ce que la lecture proposait. Le moteur en échec : la seule réponse est notée.
     */
    const withOccasion = (project: Project, value: Occasion): Project => {
      const state = get();
      try {
        return applyDoubtAnswer(project, occasionDoubt(state.lang, selectOpenDoubts(state)), value, state.lang, answerContext());
      } catch {
        return setAnswers(project, { occasion: value });
      }
    };

    /**
     * Parcours guidé d'une planche dont le cartouche dit « neuf » ou « existant » (phase « autorisation de bâtir »…) :
     * le type de preuve est repris de la lecture, comme une proposition, et, quand il est lu avec assez de confiance
     * pour ne pas poser la question (engine `newBuildSettled`), les hypothèses de construction neuve s'appliquent
     * avec l'analyse de la planche. Une réponse déjà donnée n'est jamais remplacée.
     */
    const withReadOccasion = (project: Project): Project => {
      const state = get();
      if (project.answers.occasion !== null) return project;
      const reading = selectReading(state).reading;
      const read = reading?.titleBlock?.occasion;
      if (!reading || !read) return project;
      try {
        const sheets = state.documents.flatMap((d) => d.doc.sheets);
        const proposed = { ...(project.answers.proposed ?? {}), occasion: { confidence: Math.max(0, Math.min(1, read.confidence)), source: t(state.lang, 'auto.source.titleBlock') } };
        const next: Project = { ...project, answers: { ...project.answers, occasion: read.value, proposed } };
        // Lu « neuf » assez sûrement (cartouche d'une autorisation de bâtir) : la règle s'applique tout de suite ; la
        // réponse lue reste montrée sur l'écran de la question indispensable, à confirmer ou corriger.
        const sure = read.value === 'new' && (read.confidence >= READ_OCCASION_SURE || newBuildSettled(reading, next, sheets, state.lang));
        return sure ? followNewBuildAssumptions(applyNewBuildAssumptions(next, reading, sheets, state.lang), state.lang) : next;
      } catch {
        return project;
      }
    };

    /**
     * Réponse donnée sur une note de visite (questions du parcours guidé, mode expert) à la donnée PRINCIPALE d'une
     * hypothèse de construction neuve encore supposée (générateur, système de ventilation) : elle tranche la carte de
     * l'hypothèse par le moteur (applyDoubtAnswer), comme son dialogue, pour que ce qui reste supposé (eau chaude,
     * ballon, appareil, débit, rendement, puissance, étanchéité) garde sa carte, son affichage et son « Modifier ».
     * Seules les données répondues deviennent « vous » : ce que le moteur confirmerait avec la carte sans que
     * l'utilisateur l'ait touché reste une hypothèse. Le reste du patch passe par setAnswers.
     */
    const withAssumptionAnswer = (project: Project, patch: Partial<ProjectAnswers>): Project => {
      const state = get();
      let cards: Doubt[];
      try {
        cards = selectAssumptionCards(state);
      } catch {
        cards = [];
      }
      let next = project;
      const handled = new Set<string>();
      for (const id of CARD_ANSWERED) {
        const fields = NEW_BUILD_FIELDS[id];
        const key = fields[0]!;
        const value = patch[key];
        if (value === null || value === undefined || !isNewBuildAssumed(next.answers, key)) continue;
        const card = cards.find((c) => c.id === id && c.assumed === true);
        if (!card) continue;
        const before = next.answers;
        let after: Project;
        try {
          // Ventilation : aucun champ de l'appareil touché (la note ne donne que le système).
          after = applyDoubtAnswer(next, card, String(value), state.lang, id === 'ventilation' ? { ...answerContext(), ventilation: {} } : answerContext());
        } catch {
          continue;
        }
        if (after === next || !isAnswered(card, after)) continue;
        const proposed = { ...(after.answers.proposed ?? {}) };
        for (const k of fields) {
          if (k === key || Object.prototype.hasOwnProperty.call(patch, k)) continue;
          const was = before.proposed?.[k];
          if (was && isNewBuildAssumed(before, k) && proposed[k] === undefined && after.answers[k] === before[k]) proposed[k] = was;
        }
        next = { ...after, answers: { ...after.answers, ...(Object.keys(proposed).length > 0 ? { proposed } : {}) } };
        handled.add(key);
      }
      if (handled.size === 0) return setAnswers(project, patch);
      const rest: Partial<ProjectAnswers> = { ...patch };
      for (const k of handled) delete (rest as Record<string, unknown>)[k];
      return Object.keys(rest).length > 0 ? setAnswers(next, rest) : next;
    };

    const stepsOf = (storey: Storey): ReturnType<typeof storeySteps> => {
      const state = get();
      return storeySteps(selectProject(state), storey, selectMarks(state), state.documents);
    };

    /** Après une validation : petite coche, puis on passe à la prochaine étape ouverte de l'étage. */
    const advanceAfter = (storeyId: string, key: PlanStepKey): void => {
      const storey = findStorey(selectProject(get()), storeyId);
      if (!storey) return;
      const steps = stepsOf(storey);
      const next = nextOpenStep(steps, key);
      set({ celebrate: { key: `${storeyId}:${key}`, id: ++celebrateSerial }, planStep: next ?? key });
    };

    const revokeAll = (documents: readonly LoadedDocument[]): void => {
      for (const d of documents) for (const url of d.urls) deps.revokeUrl(url);
    };

    const enterPlan = (storeyId: string | null): void => {
      const state = get();
      const project = selectProject(state);
      const storey = findStorey(project, storeyId) ?? project.model.storeys[0] ?? null;
      set({
        step: 'plan',
        storeyId: storey?.id ?? null,
        planStep: storey ? firstOpenStep(stepsOf(storey)) : 'outline',
        planFocus: null,
      });
    };

    /**
     * Noms par défaut (niveaux reconnus, types de parois) d'un projet enregistré dans une AUTRE langue, mis dans la
     * langue actuelle. `from` = langue enregistrée avec le projet ; inconnue (ancien fichier) ou identique : on ne
     * touche à rien — sinon un étage que l'expert a lui-même nommé « Obergeschoss » serait rebaptisé à chaque reprise.
     */
    const inCurrentLang = (workspace: Workspace, from: Lang | null): Workspace => {
      const lang = get().lang;
      if (from === null || from === lang) return workspace;
      const project = relocalizeDefaults(workspace.project, from, lang);
      return project === workspace.project ? workspace : { ...workspace, project };
    };

    /**
     * Projet automatique rouvert (rechargement, fichier de projet) : sa planche gardée redevient un document lu, sans
     * image ni traits. Les données lues, les questions et les endroits reviennent ; la miniature attend la planche.
     */
    const restorePlanche = (marks: Workspace['marks']): void => {
      const p = marks.flow === 'auto' ? marks.planche : undefined;
      if (!p) return;
      const docs = get().documents;
      const here = docs.find((d) => d.id === p.docId);
      if (here && !here.restored) {
        set({ autoDocId: here.id });
        return;
      }
      set({ documents: [...docs.filter((d) => d.id !== p.docId), restoredDocument(p)], autoDocId: p.docId });
    };

    const replaceWorkspace = (workspace: Workspace, label: string): void => {
      apply(() => workspace, { label });
      set((s) => ({ history: sealHistory(s.history) }));
    };

    const stage = (key: ReadingStageKey, status: ReadingStage['status'], detail?: ReadingStage['detail']): void => {
      if (get().stages.length > 0) set((st) => ({ stages: setStage(st.stages, key, status, detail) }));
    };

    const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

    /**
     * Après la lecture : une planche PDF seule et assez bien lue part dans le parcours automatique (cartes de doute).
     * Sinon le parcours guidé reprend la main, avec la raison donnée par le moteur. Renvoie vrai si le parcours
     * automatique a été pris (ou si la planche a simplement retrouvé le projet en cours).
     */
    const tryAutoFlow = async (readIds: readonly string[], closed: ClosedFile[]): Promise<boolean> => {
      const state = get();
      const justRead = state.documents.filter((d) => readIds.includes(d.id));
      const loaded = justRead.length === 1 && justRead[0]!.doc.kind === 'pdf' ? justRead[0]! : null;
      if (!loaded) return false;
      const project = selectProject(state);
      const lang = state.lang;

      // Projet automatique repris sans sa planche, qu'on redépose : la planche retrouve ses étages, rien n'est relu.
      if (selectAutoFlow(state) && project.model.storeys.some((s) => s.sheetId !== null && loaded.doc.sheets.some((sh) => sh.id === s.sheetId))) {
        set({ busy: false, closedFiles: closed, stages: [], autoDocId: loaded.id, step: state.step === 'home' ? 'overview' : state.step });
        toast(tr('shell.auto.rebound'), 'ok');
        return true;
      }

      // Pas de fausse attente : chaque étape lue reste un instant à l'écran, 1,5 s ajoutée au plus en tout.
      const details = stageDetails(loaded.doc);
      const keys: Exclude<ReadingStageKey, 'doubts'>[] = ['open', 'views', 'rooms', 'envelope', 'layers', 'check'];
      const wait = deps.stagePause > 0 ? Math.min(deps.stagePause, Math.floor(1500 / keys.length)) : 0;
      for (const key of keys) {
        const detail = details[key];
        if (detail) stage(key, 'done', detail);
        else stage(key, 'skipped');
        if (wait > 0) await pause(wait);
      }
      stage('doubts', 'running');

      // Le projet de base garde ce que l'expert a déjà saisi, sauf s'il s'agit d'un autre bâtiment (étages déjà là).
      const base = project.model.storeys.length === 0 && project.model.manualRows.length === 0 ? project : createEmptyProject(lang);
      let build: AutoBuild | null = null;
      try {
        build = buildAutoProject(loaded.doc, base, lang);
      } catch {
        build = null;
      }
      if (!build || !build.sufficient || build.project.model.storeys.length === 0) {
        // La raison est gardée dans les deux langues : elle suit l'utilisateur s'il change de langue ensuite.
        const reason: Partial<Record<Lang, string>> = {};
        const first = (b: AutoBuild | null): string | undefined => b?.notes.find((n) => n.trim().length > 0);
        const here = first(build);
        if (here) reason[lang] = here;
        const other: Lang = lang === 'fr' ? 'de' : 'fr';
        if (here) {
          try {
            const there = first(buildAutoProject(loaded.doc, base, other));
            if (there) reason[other] = there;
          } catch {
            // Sans traduction, le bandeau donne la raison générique dans l'autre langue.
          }
        }
        set({ guidedReason: reason });
        return false;
      }
      const built = build.project;
      let asked: string[] = [];
      try {
        asked = collectDoubts(loaded.doc.reading, built, state.documents.flatMap((d) => d.doc.sheets), lang).map((d) => d.id);
      } catch {
        asked = [];
      }
      // La lecture utile au parcours est gardée avec le projet (rechargement, fichier de projet).
      const planche = lightPlanche(loaded);
      replaceWorkspace({ project: built, marks: { ...emptyMarks(), flow: 'auto', asked, ...(planche ? { planche } : {}) } }, 'shell.undo.autoRead');
      set({ autoDocId: loaded.id, doubtSeen: [], doubtId: null, fixReturn: null, locate: null, proposal: null, assumptionId: null });
      const count = selectOpenDoubts(get()).length;
      stage('doubts', 'done', { key: 'shell.reading.detail.doubts', params: { count } });
      if (wait > 0) await pause(wait);
      set({ busy: false, closedFiles: closed, step: 'overview', stages: [] });
      return true;
    };

    /**
     * Après « annuler » ou « rétablir » dans le parcours automatique : une réponse = un pas. Annuler une réponse
     * réaffiche SA carte ; rétablir passe à la carte suivante encore ouverte. Annuler la lecture de la planche
     * elle-même ramène à l'accueil (le projet d'avant), au lieu de poser des questions sur un projet qui n'existe plus.
     */
    const afterHistoryMove = (before: Workspace, label: string | null, dir: 'undo' | 'redo'): void => {
      const state = get();
      const now = state.history.present;
      if (label === 'shell.undo.autoRead') {
        // L'autre projet revient avec SA planche : la lecture suivie (questions, endroits) est la sienne.
        restorePlanche(now.marks);
        if (dir === 'undo') set({ step: now.marks.flow === 'auto' ? 'overview' : 'home', doubtSeen: [], doubtId: null, doubtRecap: null, locate: null });
        else set({ step: 'overview', doubtSeen: [], doubtId: null, doubtRecap: null });
        return;
      }
      if (now.marks.flow !== 'auto') return;
      const was = before.project.answers.resolvedDoubts ?? {};
      const is = now.project.answers.resolvedDoubts ?? {};
      // Réponse MODIFIÉE (tranchée avant comme après, autre réponse) : annuler ou rétablir réaffiche sa carte.
      const markOf = (w: Workspace, id: string): string => {
        const m = w.marks.doubts?.[id];
        return m ? `${m.value}|${m.stamp}|${m.via}|${(w.project.answers.resolvedDoubts ?? {})[id] ?? ''}` : '';
      };
      const changed = Object.keys(is).filter((id) => Object.prototype.hasOwnProperty.call(was, id) && markOf(before, id) !== markOf(now, id));
      const undone = [...Object.keys(was).filter((id) => !Object.prototype.hasOwnProperty.call(is, id)), ...(dir === 'undo' ? changed : [])];
      const redone = [...Object.keys(is).filter((id) => !Object.prototype.hasOwnProperty.call(was, id)), ...(dir === 'redo' ? changed : [])];
      if (undone.length === 0 && redone.length === 0) return;
      if (state.step !== 'doubts' && state.step !== 'dossier' && state.step !== 'overview') return;
      const deck = selectDeck(state);
      const open = selectOpenDoubts(state);
      if (undone.length > 0) {
        // La carte annulée revient à l'écran, à sa place dans le paquet.
        const first = deck.find((d) => undone.includes(d.id)) ?? open.find((d) => undone.includes(d.id));
        if (first && state.step !== 'overview') set({ step: 'doubts', doubtId: first.id, doubtSeen: deck, doubtRecap: null });
        else set({ doubtSeen: deck });
        return;
      }
      if (state.step !== 'doubts') {
        set({ doubtSeen: deck });
        return;
      }
      const last = deck.filter((d) => redone.includes(d.id)).pop();
      const at = last ? deck.findIndex((d) => d.id === last.id) : -1;
      const openIds = new Set(open.map((d) => d.id));
      const next = deck.slice(at + 1).find((d) => openIds.has(d.id)) ?? deck.find((d) => openIds.has(d.id));
      set({ doubtSeen: deck, doubtId: next?.id ?? null, doubtRecap: null });
    };

    /** Question suivante après une réponse : la prochaine ouverte du paquet, sinon le dossier. */
    const advanceDoubt = (fromId: DoubtId): void => {
      const state = get();
      const deck = selectDeck(state);
      const open = new Set(selectOpenDoubts(state).map((d) => d.id));
      const at = deck.findIndex((d) => d.id === fromId);
      const next = deck.slice(at + 1).find((d) => open.has(d.id)) ?? deck.find((d) => open.has(d.id));
      set({ doubtSeen: deck, ...(next ? { doubtId: next.id } : { step: 'dossier' }) });
    };

    return {
      lang,
      step: 'home',
      history: createHistory<Workspace>({ project: createEmptyProject(lang), marks: emptyMarks() }),
      documents: [],
      proposal: null,
      reading: [],
      busy: false,
      closedFiles: [],
      replaceAsk: null,
      homeFrom: null,
      storeyId: null,
      planStep: 'scale',
      planFocus: null,
      celebrate: null,
      question: FIRST_QUESTION,
      questionPart: null,
      expertOpen: false,
      expertTab: 'constructions',
      toast: null,
      saved,
      saveState: deps.storage ? 'idle' : 'off',
      stages: [],
      autoDocId: null,
      guidedReason: null,
      doubtSeen: [],
      doubtId: null,
      fixReturn: null,
      locate: null,
      locateBy: null,
      doubtRecap: null,
      assumptionId: null,

      setLang(next) {
        const previous = get().lang;
        if (next === previous) return;
        saveLang(deps.storage, next);
        // Les noms par défaut (types de parois, niveaux reconnus) suivent la langue, sans effet s'il n'y en a pas.
        // Ce n'est pas un pas à annuler : tout l'historique est traduit, pour qu'« annuler » défasse la dernière
        // vraie action sans ramener des noms dans l'ancienne langue.
        const relocalise = (ws: Workspace): Workspace => {
          const project = relocalizeDefaults(ws.project, previous, next);
          return project === ws.project ? ws : { ...ws, project };
        };
        const state = get();
        const history: History<Workspace> = {
          ...state.history,
          past: state.history.past.map((entry) => ({ ...entry, state: relocalise(entry.state) })),
          present: relocalise(state.history.present),
          future: state.history.future.map((entry) => ({ ...entry, state: relocalise(entry.state) })),
        };
        // Les étages proposés à l'écran de lecture suivent aussi.
        set({ lang: next, history, proposal: state.proposal ? relocalizeProposal(state.proposal, previous, next) : null });
        if (history.present !== state.history.present) scheduleSave(history.present);
      },

      goTo(step) {
        const state = get();
        if (!canGoTo(state, step)) return;
        // Quitter l'éditeur autrement que par « Terminé, revenir » abandonne le retour prévu.
        if (state.fixReturn !== null) set({ fixReturn: null });
        // L'accueil retient l'écran du parcours automatique d'où l'on vient (« revenir au projet »).
        if (step === 'home') set({ homeFrom: selectAutoFlow(state) && AUTO_RESUME.includes(state.step) ? state.step : null });
        if (step === 'doubts') {
          const open = selectOpenDoubts(state);
          const current = open.some((d) => d.id === state.doubtId) ? state.doubtId : (open[0]?.id ?? state.doubtId);
          set({ step, doubtId: current, doubtSeen: selectDeck(state), doubtRecap: null });
          return;
        }
        if (step === 'plan') {
          enterPlan(state.storeyId);
          return;
        }
        if (step === 'read' && !state.proposal) {
          set({ step, proposal: proposeStoreys(state.documents, selectProject(state), state.lang) });
          return;
        }
        if (step === 'questions') {
          const project = selectProject(state);
          // D'abord la question indispensable tant qu'elle n'est pas répondue ; ensuite la première note pas encore vue.
          const required = REQUIRED_QUESTIONS.find((q) => !isQuestionComplete(q, project));
          const open = firstOpenQuestion(project, selectMarks(state));
          const question = required ?? open ?? (relevantQuestions(project).includes(state.question) ? state.question : FIRST_QUESTION);
          set({ step, question, questionPart: null });
          return;
        }
        set({ step });
      },

      apply,
      updateProject,

      undo() {
        const before = get().history.present;
        const result = undoHistory(get().history);
        if (!result.changed) {
          toast(tr('shell.undo.nothing'));
          return;
        }
        const history = keepEntered(result.history, get().history.present, result.label);
        set({ history });
        scheduleSave(history.present);
        afterHistoryMove(before, result.label, 'undo');
        toast(result.label ? tr('shell.undo.done', { what: tr(result.label) }) : tr('shell.undo.doneBare'));
      },

      redo() {
        const before = get().history.present;
        const result = redoHistory(get().history);
        if (!result.changed) {
          toast(tr('shell.redo.nothing'));
          return;
        }
        const history = keepEntered(result.history, get().history.present, result.label);
        set({ history });
        scheduleSave(history.present);
        afterHistoryMove(before, result.label, 'redo');
        toast(result.label ? tr('shell.redo.done', { what: tr(result.label) }) : tr('shell.redo.doneBare'));
      },

      showToast: toast,
      dismissToast() {
        if (get().toast !== null) set({ toast: null });
      },

      async dropPlans(files) {
        if (files.length === 0 || get().busy) return;
        const state = get();
        const project = selectProject(state);
        // Une planche PDF seule, autre que celle du projet automatique ouvert : elle le remplacerait.
        const known = new Set([...state.documents.map((d) => d.doc.fileName), ...(state.history.present.marks.planche ? [state.history.present.marks.planche.fileName] : [])]);
        const single = files.length === 1 && /\.pdf$/i.test(files[0]!.name);
        if (selectAutoFlow(state) && project.model.storeys.length > 0 && single && !known.has(files[0]!.name)) {
          pendingReplace = files;
          set({ replaceAsk: files.map((f) => f.name) });
          return;
        }
        await get().ingestFiles(files);
      },

      async confirmReplace() {
        const files = pendingReplace;
        pendingReplace = null;
        set({ replaceAsk: null });
        if (files) await get().ingestFiles(files);
      },

      cancelReplace() {
        pendingReplace = null;
        set({ replaceAsk: null });
      },

      backToProject() {
        const state = get();
        const from = state.homeFrom;
        if (selectAutoFlow(state) && from && canGoTo(state, from)) {
          get().goTo(from);
          return;
        }
        if (selectAutoFlow(state)) {
          get().goTo('overview');
          return;
        }
        get().goTo('plan');
      },

      async ingestFiles(files) {
        if (files.length === 0 || get().busy) return;
        // Une planche PDF seule : la lecture se suit étape par étape (le parcours automatique peut suivre).
        const planche = files.length === 1 && /\.pdf$/i.test(files[0]!.name);
        set({ busy: true, reading: files.map((f) => ({ name: f.name, status: 'reading' })), stages: planche ? pendingStages() : [], guidedReason: null });
        const closed: ClosedFile[] = [];
        const readIds: string[] = [];
        let read = 0;
        for (let i = 0; i < files.length; i++) {
          const file = files[i]!;
          const mark = (status: ReadingItem['status'], message?: string): void => {
            set((s) => ({
              reading: s.reading.map((r, k) => (k === i ? (message === undefined ? { name: r.name, status } : { name: r.name, status, message }) : r)),
            }));
          };
          try {
            const doc = await readPlanFile(file, {
              lang: get().lang,
              onProgress: (p) => {
                // Le lecteur dit où il en est ; une étape ne passe à « fait » qu'avec ce qu'elle a trouvé (le détail vient
                // du document lu, une étape après l'autre) : pas six coches d'un coup.
                if (p.status === 'running') stage(p.stage, 'running');
              },
            });
            const signature = documentSignature(doc, (file as { size?: number }).size);
            let loaded = toLoadedDocument(doc, signature, get().lang);
            const sameName = get().documents.find((d) => d.id === loaded.id);
            if (sameName && sameName.signature !== undefined && sameName.signature !== signature) {
              // Un AUTRE fichier du même nom (plan.pdf d'un second dossier) : il ne doit pas prendre la place du
              // premier ni glisser son dessin sous des étages déjà tracés. On le garde à côté, sous un nom distinct.
              const renamed = distinctFileName(doc.fileName, get().documents.map((d) => d.id));
              loaded = toLoadedDocument({ ...doc, fileName: renamed }, signature, get().lang);
              toast(tr('shell.read.sameName', { name: doc.fileName, renamed }), 'warn');
            }
            // Le fichier reste relisible tant qu'il porte son propre nom (pas celui, distinct, d'un homonyme).
            if (loaded.id === file.name) {
              sources.set(loaded.id, file);
              loaded = { ...loaded, rereadable: true };
            }
            const previous = get().documents.find((d) => d.id === loaded.id);
            // Le même fichier redéposé remplace l'ancien : ses adresses d'objets sont libérées (sauf celles reprises).
            if (previous) for (const url of previous.urls) if (!loaded.urls.includes(url)) deps.revokeUrl(url);
            set((s) => ({ documents: [...s.documents.filter((d) => d.id !== loaded.id), loaded] }));
            readIds.push(loaded.id);
            read++;
            mark('done');
          } catch (error) {
            if (error instanceof UnsupportedFormatError) {
              closed.push({ format: error.format, fileName: error.fileName });
              mark('unsupported');
            } else {
              mark('error', error instanceof Error ? error.message : String(error));
            }
          }
        }
        const state = get();
        const project = selectProject(state);
        const patch: Partial<ShellState> = { busy: false, closedFiles: closed };
        if (read > 0 && (await tryAutoFlow(readIds, closed))) return;
        if (read > 0) {
          const reason = get().guidedReason;
          if (reason !== null) patch.guidedReason = reason;
          const proposal = proposeStoreys(state.documents, project, state.lang);
          patch.proposal = proposal;
          // Fichiers de ce dépôt dont une feuille sert déjà de fond à un étage du projet.
          const justRead = state.documents.filter((d) => readIds.includes(d.id));
          const known = justRead.filter((d) => project.model.storeys.some((s) => s.sheetId !== null && d.doc.sheets.some((sh) => sh.id === s.sheetId)));
          const rebound = project.model.storeys.filter((s) => findSheet(known, s.sheetId) !== null).length;
          if (proposal.mode === 'append' && rebound > 0 && known.length === justRead.length && state.step !== 'read') {
            // Projet rouvert dont on redépose les plans : les fonds retrouvent leurs étages, inutile de reconfirmer.
            // (Un fichier réellement nouveau, lui, passe par l'écran de lecture.)
            set(patch);
            enterPlan(state.storeyId);
            toast(tr('shell.read.rebound', { count: rebound }), 'ok');
            return;
          }
          patch.step = 'read';
        }
        patch.stages = [];
        set(patch);
      },

      async loadSample(kind = 'dxf') {
        if (get().busy) return;
        let file: FileLike;
        try {
          file = await deps.fetchSample(kind);
        } catch {
          toast(tr('shell.home.sample.missing'), 'warn');
          return;
        }
        await get().ingestFiles([file]);
      },

      startBlank() {
        const state = get();
        const project = selectProject(state);
        if (project.model.storeys.length === 0) {
          let createdId: string | null = null;
          updateProject(
            (p) => {
              const result = addStoreyOp(p, null, defaultStoreyName(0, state.lang));
              createdId = result.storey.id;
              return result.project;
            },
            { label: 'shell.undo.addStorey' },
          );
          enterPlan(createdId);
        } else {
          enterPlan(state.storeyId);
        }
      },

      openProjectText(json) {
        let opened: Workspace;
        let stored: StoredWorkspace;
        try {
          stored = parseWorkspace(json);
        } catch (error) {
          toast(projectFileErrorMessage(error, get().lang), 'warn');
          return false;
        }
        // Un projet enregistré dans l'autre langue prend les noms par défaut de la langue actuelle.
        opened = inCurrentLang({ project: stored.project, marks: stored.marks }, stored.lang);
        const project = opened.project;
        // Les coches « saisi dans LuxEeB-Tool » viennent du fichier ouvert, avec ses autres repères.
        replaceWorkspace(opened, 'shell.undo.openProject');
        set({ saved: null, proposal: null });
        const state = get();
        set({ autoDocId: null, doubtSeen: [], doubtId: null, fixReturn: null, locate: null, doubtRecap: null });
        restorePlanche(opened.marks);
        // Parcours automatique : on reprend sur l'écran d'où le fichier a été enregistré (sinon l'écran « lu »).
        if (opened.marks.flow === 'auto') {
          const step = stored.step ?? 'overview';
          if (step === 'doubts') get().goTo('doubts');
          else set({ step });
        }
        else if (project.model.storeys.length > 0) enterPlan(null);
        else set({ step: 'questions', question: FIRST_QUESTION, questionPart: null });
        toast(tr(state.documents.length === 0 && project.model.storeys.some((s) => s.sheetId !== null) ? 'shell.home.opened.noPlans' : 'shell.home.opened'), 'ok');
        return true;
      },

      resumeSaved() {
        const workspace = loadWorkspace(deps.storage);
        if (!workspace) {
          set({ saved: null });
          toast(tr('shell.home.saved.unreadable'), 'warn');
          return;
        }
        lastSaved = workspace;
        // Lue AVANT de changer d'écran : l'abonnement qui retient la position réécrirait la clé.
        const position = loadPosition(deps.storage);
        // Projet enregistré dans l'autre langue : ses noms par défaut suivent la langue actuelle.
        const asSaved: Workspace = { project: workspace.project, marks: workspace.marks };
        const current = inCurrentLang(asSaved, workspace.lang);
        set({ history: createHistory(current), saved: null, proposal: null, saveState: 'saved' });
        // Langue changée (ou jamais enregistrée) : on réécrit le projet avec la langue actuelle.
        if (current !== asSaved || workspace.lang !== get().lang) scheduleSave(current);
        const storeys = workspace.project.model.storeys;
        set({ autoDocId: null, doubtSeen: [], doubtId: null, fixReturn: null, locate: null, doubtRecap: null });
        restorePlanche(current.marks);
        if (workspace.marks.flow === 'auto') {
          // Parcours automatique : on reprend sur son écran (la planche, elle, n'est pas enregistrée).
          const auto: readonly Step[] = ['overview', 'doubts', 'dossier'];
          const step = position && auto.includes(position.step) ? position.step : 'overview';
          if (step === 'doubts') get().goTo('doubts');
          else set({ step });
          // Récapitulatif d'une acceptation groupée encore annulable : il revient tel quel.
          const bulk = step === 'doubts' ? loadBulkUndo(deps.storage, current.project) : null;
          if (bulk) set({ doubtRecap: bulk.ids as DoubtId[] });
          return;
        }
        if (storeys.length === 0) {
          set({ step: 'questions', question: position?.step === 'questions' ? position.question : FIRST_QUESTION, questionPart: null });
          return;
        }
        // On reprend là où l'on s'était arrêté : résultat, question en cours, ou plan de l'étage affiché.
        const storeyId = storeys.some((s) => s.id === position?.storeyId) ? position!.storeyId : null;
        enterPlan(storeyId);
        // … et sur l'étape du plan qui était ouverte, si l'étage est bien celui que l'on retrouve.
        if (storeyId !== null && position?.planStep) set({ planStep: position.planStep });
        if (position?.step === 'result') set({ step: 'result' });
        else if (position?.step === 'questions') set({ step: 'questions', question: position.question, questionPart: null });
      },

      discardSaved() {
        clearWorkspace(deps.storage);
        lastSaved = null;
        set({ saved: null });
      },

      newProject() {
        const state = get();
        revokeAll(state.documents);
        sources.clear();
        replaceWorkspace({ project: createEmptyProject(state.lang), marks: emptyMarks() }, 'shell.undo.newProject');
        clearWorkspace(deps.storage);
        lastSaved = null;
        pendingSave = null;
        set({
          step: 'home',
          documents: [],
          proposal: null,
          reading: [],
          closedFiles: [],
          storeyId: null,
          planStep: 'scale',
          planFocus: null,
          question: FIRST_QUESTION,
          questionPart: null,
          saved: null,
          stages: [],
          autoDocId: null,
          guidedReason: null,
          doubtSeen: [],
          doubtId: null,
          fixReturn: null,
          locate: null,
        });
      },

      removeDocument(id) {
        const state = get();
        const doc = state.documents.find((d) => d.id === id);
        if (!doc) return;
        for (const url of doc.urls) deps.revokeUrl(url);
        sources.delete(id);
        const documents = state.documents.filter((d) => d.id !== id);
        if (state.autoDocId === id) set({ autoDocId: null, locate: null });
        const project = selectProject(state);
        set({
          documents,
          proposal: documents.length > 0 ? proposeStoreys(documents, project, state.lang, state.proposal?.mode) : null,
          step: documents.length === 0 && state.step === 'read' ? 'home' : state.step,
        });
      },

      async rereadDocument(id) {
        const file = sources.get(id);
        if (!file || get().busy) return;
        const before = get().proposal;
        // Même fichier, même empreinte : la lecture remplace le document, dans la langue actuelle.
        await get().ingestFiles([file]);
        const after = get().proposal;
        // Ce que l'expert avait réglé sur cet écran est gardé : feuilles cochées, noms saisis, ordre des étages.
        if (before && after) set({ proposal: carryProposalEdits(before, after) });
        if (get().documents.some((d) => d.id === id && d.readLang === get().lang)) toast(tr('shell.read.reread.done', { file: id }), 'ok');
      },

      dismissClosedFiles() {
        set({ closedFiles: [] });
      },

      setProposal(proposal) {
        set({ proposal });
      },

      setProposalMode(mode) {
        const state = get();
        set({ proposal: proposeStoreys(state.documents, selectProject(state), state.lang, mode) });
      },

      acceptProposal() {
        const state = get();
        const proposal = state.proposal;
        if (!proposal) return;
        const before = selectProject(state);
        const existing = new Set(before.model.storeys.map((s) => s.id));
        const included = includedSheets(proposal).length;
        if (included === 0 && (proposal.mode === 'replace' || before.model.storeys.length === 0)) {
          toast(tr('shell.read.noStorey'), 'warn');
          return;
        }
        if (included > 0) {
          apply(
            (ws) => ({
              project: withReadOccasion(applyProposal(proposal, state.documents, ws.project, state.lang)),
              // Autre bâtiment : ni les étapes validées ni les lignes cochées « saisies » du précédent ne valent encore.
              marks: proposal.mode === 'replace' ? { ...ws.marks, plan: {}, entered: {} } : ws.marks,
            }),
            { label: 'shell.undo.acceptProposal' },
          );
        }
        const after = selectProject(get());
        const firstNew = after.model.storeys.find((s) => !existing.has(s.id));
        set({ proposal: null });
        enterPlan(firstNew?.id ?? get().storeyId);
      },

      selectStorey(storeyId) {
        const storey = findStorey(selectProject(get()), storeyId);
        if (!storey) return;
        set({ storeyId, planStep: firstOpenStep(stepsOf(storey)), planFocus: null });
      },

      selectPlanStep(key) {
        set({ planStep: key, planFocus: null });
      },

      confirmPlanStep(key) {
        const storey = currentStorey(get());
        if (!storey) return;
        const storeyId = storey.id;
        apply(
          (ws) => {
            // Un dessin n'a qu'une unité : l'échelle confirmée ici l'est aussi pour les étages du même fichier qui la partagent.
            if (key === 'scale') return { ...ws, project: [storeyId, ...sameScaleStoreyIds(ws.project, storeyId)].reduce(confirmScale, ws.project) };
            if (key === 'height') return { ...ws, project: confirmStoreyHeight(ws.project, storeyId, 'gross') };
            if (key === 'north') return { ...ws, project: confirmNorth(ws.project) };
            return { ...ws, marks: markPlanStep(ws.marks, storeyId, key) };
          },
          { label: `shell.undo.confirm.${key}` },
        );
        advanceAfter(storeyId, key);
      },

      toolDone(tool) {
        const key = stepOfTool(tool);
        if (key) get().confirmPlanStep(key);
      },

      storeyChanged(next) {
        const tool = get().planStep;
        // Contour retracé ou sommet supprimé : les réglages de façade et les ouvertures de l'ancien contour sont
        // reportés sur le nouveau quand le mur est resté en place ; ce qui est réellement perdu est dit.
        const previous = findStorey(selectProject(get()), next.id);
        const carried = previous ? carryOverFromPrevious(previous, next) : { storey: next, lostOpenings: 0, lostBoundaries: 0 };
        const lost = carried.lostOpenings > 0 || carried.lostBoundaries > 0;
        // Un glissement envoie des dizaines de versions par seconde : elles fusionnent en un seul pas.
        apply(
          (ws) => {
            const project = replaceStorey(ws.project, carried.storey);
            if (!lost) return project === ws.project ? ws : { ...ws, project };
            // Des façades ou des ouvertures ont disparu : ces deux étapes ne sont plus « faites ».
            const steps = { ...ws.marks.plan[next.id] };
            delete steps.boundary;
            delete steps.opening;
            return { project, marks: { ...ws.marks, plan: { ...ws.marks.plan, [next.id]: steps } } };
          },
          { key: `storey:${next.id}:${tool}`, label: `shell.undo.plan.${tool}`, window: 250 },
        );
        if (lost) toast(tr('shell.plan.outline.lost', { openings: carried.lostOpenings, boundaries: carried.lostBoundaries }), 'warn');
      },

      northChanged(angle) {
        updateProject((p) => setNorth(p, angle), { key: 'north', label: 'shell.undo.plan.north', window: 400 });
      },

      addStorey(sheetId) {
        const state = get();
        const project = selectProject(state);
        const sheet = findSheet(state.documents, sheetId);
        const name = defaultStoreyName(project.model.storeys.length, state.lang, project.model.storeys.map((s) => s.name));
        let createdId: string | null = null;
        updateProject(
          (p) => {
            const result = addStoreyOp(p, sheet, name);
            createdId = result.storey.id;
            return result.project;
          },
          { label: 'shell.undo.addStorey' },
        );
        if (createdId) enterPlan(createdId);
      },

      duplicateStorey(storeyId) {
        const state = get();
        const project = selectProject(state);
        const name = defaultStoreyName(project.model.storeys.length, state.lang, project.model.storeys.map((s) => s.name));
        let createdId: string | null = null;
        updateProject(
          (p) => {
            const result = duplicateStoreyOp(p, storeyId, name);
            createdId = result.storey?.id ?? null;
            return result.project;
          },
          { label: 'shell.undo.duplicateStorey' },
        );
        if (createdId) enterPlan(createdId);
      },

      removeStorey(storeyId) {
        const state = get();
        const project = selectProject(state);
        const index = project.model.storeys.findIndex((s) => s.id === storeyId);
        if (index < 0) return;
        const name = project.model.storeys[index]!.name;
        apply((ws) => ({ project: removeStoreyOp(ws.project, storeyId), marks: dropStoreyMarks(ws.marks, storeyId) }), { label: 'shell.undo.removeStorey' });
        const remaining = selectProject(get()).model.storeys;
        const neighbour = remaining[Math.min(index, remaining.length - 1)] ?? null;
        if (neighbour) {
          enterPlan(neighbour.id);
        } else {
          // Plus aucun étage : retour à la lecture des plans s'il y en a, sinon à l'accueil.
          const s = get();
          if (s.documents.length > 0) set({ storeyId: null, step: 'read', proposal: proposeStoreys(s.documents, selectProject(s), s.lang) });
          else set({ storeyId: null, step: 'home' });
        }
        toast(tr('shell.plan.storey.removed', { name }));
      },

      moveStorey(storeyId, delta) {
        updateProject((p) => moveStoreyOp(p, storeyId, delta), { label: 'shell.undo.moveStorey' });
      },

      renameStorey(storeyId, name) {
        updateProject((p) => renameStoreyOp(p, storeyId, name), { key: `rename:${storeyId}`, label: 'shell.undo.renameStorey', window: 1500 });
      },

      assignSheet(storeyId, sheetId) {
        const sheet = findSheet(get().documents, sheetId);
        updateProject((p) => assignSheetOp(p, storeyId, sheet), { label: 'shell.undo.assignSheet' });
        const storey = findStorey(selectProject(get()), storeyId);
        if (storey && get().storeyId === storeyId) set({ planStep: firstOpenStep(stepsOf(storey)) });
      },

      clearPlanFocus() {
        if (get().planFocus !== null) set({ planFocus: null });
      },

      openQuestion(id, part = null) {
        const project = selectProject(get());
        if (!relevantQuestions(project).includes(id)) return;
        set({ step: 'questions', question: id, questionPart: part });
      },

      answer(patch, key) {
        const options: ApplyOptions = { label: 'shell.undo.answer' };
        if (key !== undefined) {
          options.key = `answer:${key}`;
          options.window = 1500;
        }
        // « Neuf ou existant » répondu ici (questions du parcours guidé, mode expert) : la même règle que sur l'écran
        // « lu » — neuf applique les hypothèses de construction neuve, existant les retire.
        const occasion = patch.occasion;
        const was = selectProject(get()).answers;
        // Une réponse différente, ou la même que celle seulement lue sur la planche (elle devient la vôtre).
        if (occasion !== undefined && occasion !== null && (occasion !== was.occasion || was.proposed?.['occasion'] !== undefined)) {
          const rest: Partial<ProjectAnswers> = { ...patch };
          delete rest.occasion;
          updateProject((p) => withOccasion(setAnswers(p, rest), occasion), options);
          return;
        }
        updateProject((p) => withAssumptionAnswer(p, patch), options);
      },

      changeOccasion(value) {
        if (selectProject(get()).answers.occasion === value && isAnswered({ id: 'occasion' }, selectProject(get()))) return;
        updateProject((p) => withOccasion(p, value), { label: 'shell.undo.occasion' });
        toast(tr(value === 'new' ? 'shell.occasion.changed.new' : 'shell.occasion.changed.existing'), 'ok');
      },

      answerYear(year, fromPeriod) {
        apply(
          (ws) => {
            const project = setAnswers(ws.project, { yearBuilt: year });
            const marks = ws.marks.yearFromPeriod === fromPeriod ? ws.marks : { ...ws.marks, yearFromPeriod: fromPeriod };
            return project === ws.project && marks === ws.marks ? ws : { project, marks };
          },
          fromPeriod ? { label: 'shell.undo.answer' } : { label: 'shell.undo.answer', key: 'answer:yearBuilt', window: 1500 },
        );
      },

      setTop(patch, key, confirmed = true) {
        const options: ApplyOptions = { label: 'shell.undo.top' };
        if (key !== undefined) {
          options.key = `top:${key}`;
          options.window = 1500;
        }
        updateProject((p) => setTopOp(p, patch, confirmed), options);
      },

      setBottom(kind) {
        updateProject((p) => setBottomOp(p, kind), { label: 'shell.undo.bottom' });
      },

      continueQuestion() {
        const state = get();
        const id = state.question;
        const project = selectProject(state);
        const value = isQuestionComplete(id, project) || hasAnyAnswer(id, project) ? 'answered' : 'skipped';
        apply((ws) => ({ ...ws, marks: markQuestion(ws.marks, id, value) }), { silent: true });
        const next = nextQuestion(id, selectProject(get()));
        if (next) set({ question: next, questionPart: null });
        else set({ step: 'result' });
      },

      finishQuestions() {
        const state = get();
        const id = state.question;
        const project = selectProject(state);
        if (isQuestionComplete(id, project) || hasAnyAnswer(id, project)) {
          apply((ws) => ({ ...ws, marks: markQuestion(ws.marks, id, 'answered') }), { silent: true });
        }
        set({ step: 'result' });
      },

      skipQuestion() {
        const id = get().question;
        const cleared = setAnswers(selectProject(get()), clearedAnswers(id));
        apply(
          (ws) => ({
            project: setAnswers(ws.project, clearedAnswers(id)),
            marks: markQuestion(id === 'year' && ws.marks.yearFromPeriod ? { ...ws.marks, yearFromPeriod: false } : ws.marks, id, 'skipped'),
          }),
          // Rien n'était renseigné : seul le repère « vue » change, sans pas d'historique.
          cleared === selectProject(get()) ? { silent: true } : { label: 'shell.undo.skip' },
        );
        const next = nextQuestion(id, selectProject(get()));
        if (next) set({ question: next, questionPart: null });
        else set({ step: 'result' });
      },

      backQuestion() {
        const state = get();
        const previous = previousQuestion(state.question, selectProject(state));
        if (previous) set({ question: previous, questionPart: null });
        else if (canGoTo(state, 'plan')) enterPlan(state.storeyId);
        else set({ step: 'home' });
      },

      toggleEntered(key) {
        // Une coche fait partie des repères du projet (enregistrement automatique, fichier de projet), sans créer
        // d'étape à annuler : « annuler » ne décoche rien (voir keepEntered).
        apply(
          (ws) => {
            const entered = { ...ws.marks.entered };
            if (entered[key]) delete entered[key];
            else entered[key] = true;
            return { ...ws, marks: { ...ws.marks, entered } };
          },
          { silent: true },
        );
      },

      jumpTo(target) {
        const state = get();
        if (target.step === 'expert') {
          set({ expertOpen: true, expertTab: target.tab });
          return;
        }
        if (target.step === 'questions') {
          get().openQuestion(target.question, target.part);
          return;
        }
        const project = selectProject(state);
        if (project.model.storeys.length === 0) {
          // Rien à corriger sans étage : on revient à la lecture des plans s'il y en a, sinon on ouvre une grille vierge.
          if (state.documents.length > 0) get().goTo('read');
          else get().startBlank();
          return;
        }
        const storey = findStorey(project, target.storeyId) ?? project.model.storeys[0]!;
        set({ step: 'plan', storeyId: storey.id, planStep: target.planStep, planFocus: target.focus });
      },

      setExpert(open, tab) {
        set(tab ? { expertOpen: open, expertTab: tab } : { expertOpen: open });
      },

      answerDoubt(doubt, value, edit, card) {
        const lang = get().lang;
        // La lecture et les feuilles (pour l'analyse de la planche), plus le détail de la carte de ventilation.
        const context: DoubtAnswerContext = card?.ventilation ? { ...answerContext(), ventilation: card.ventilation } : answerContext();
        // Le paquet garde la question répondue (pour « précédent »), même si le moteur ne la pose plus.
        set((st) => ({ doubtSeen: selectDeck(st), doubtRecap: null }));
        let failed = false;
        apply(
          (ws) => {
            let project = ws.project;
            try {
              project = applyDoubtAnswer(edit ? edit(ws.project) : ws.project, doubt, value, lang, context);
            } catch {
              failed = true;
            }
            // Réponse refusée par le moteur (saisie incomprise) : la question reste ouverte, rien n'est noté.
            if (failed || !isAnswered(doubt, project)) {
              failed = true;
              return ws;
            }
            const doubts = { ...(ws.marks.doubts ?? {}), [doubt.id]: { value, stamp: doubtStamp(doubt), via: 'card' as const } };
            return { project, marks: { ...ws.marks, doubts } };
          },
          { label: 'shell.undo.doubt' },
        );
        if (failed) {
          toast(tr('shell.doubt.applyFailed'), 'warn');
          return;
        }
        advanceDoubt(doubt.id);
      },

      confirmAllDoubts(given) {
        // Jamais une question sans proposition, jamais une donnée manquante : seules les propositions d'usage.
        const list = bulkAcceptable(given);
        if (list.length === 0) return;
        const lang = get().lang;
        const context = answerContext();
        set((st) => ({ doubtSeen: selectDeck(st) }));
        const before = get().history.present;
        let failed = false;
        apply(
          (ws) => {
            let project = ws.project;
            const doubts = { ...(ws.marks.doubts ?? {}) };
            for (const d of list) {
              const value = confirmValueOf(d);
              try {
                project = applyDoubtAnswer(project, d, value, lang, context);
              } catch {
                failed = true;
              }
              if (isAnswered(d, project)) doubts[d.id] = { value, stamp: doubtStamp(d), via: 'confirmAll' };
              else failed = true;
            }
            return { project, marks: { ...ws.marks, doubts } };
          },
          { label: 'shell.undo.confirmAll' },
        );
        if (failed) toast(tr('shell.doubt.applyFailed'), 'warn');
        const accepted = list.filter((d) => isAnswered(d, selectProject(get()))).map((d) => d.id);
        // De quoi annuler cette acceptation même après un rechargement de la page (l'historique, lui, repart à zéro).
        if (accepted.length > 0) saveBulkUndo(deps.storage, accepted, before, get().history.present, lang);
        const state = get();
        const open = selectOpenDoubts(state);
        // Récapitulatif avant le dossier : ce qui vient d'être accepté, et ce qui reste éventuellement à répondre.
        set({ doubtSeen: selectDeck(state), doubtRecap: accepted, step: 'doubts', doubtId: open[0]?.id ?? null });
      },

      undoBulk() {
        const state = get();
        const last = state.history.past[state.history.past.length - 1];
        if (last && last.label === 'shell.undo.confirmAll') {
          get().undo();
          clearBulkUndo(deps.storage);
          return;
        }
        const kept = loadBulkUndo(deps.storage, selectProject(state));
        if (!kept) {
          toast(tr('shell.doubt.recap.undoGone'), 'warn');
          set({ doubtRecap: null });
          return;
        }
        const now = state.history.present;
        // La planche gardée ne change pas avec l'acceptation : celle du projet en cours reste.
        const restored: Workspace = { project: kept.before.project, marks: { ...kept.before.marks, ...(now.marks.planche ? { planche: now.marks.planche } : {}) } };
        apply(() => restored, { label: 'shell.undo.confirmAll' });
        clearBulkUndo(deps.storage);
        const after = get();
        const open = selectOpenDoubts(after);
        const first = open.find((d) => kept.ids.includes(d.id)) ?? open[0];
        set({ doubtRecap: null, doubtSeen: selectDeck(after), step: 'doubts', doubtId: first?.id ?? null });
        toast(tr('shell.undo.done', { what: tr('shell.undo.confirmAll') }));
      },

      showDoubt(id) {
        set((st) => ({ doubtId: id, doubtSeen: selectDeck(st), step: 'doubts', doubtRecap: null }));
      },

      reopenDoubt(id) {
        const state = get();
        const deck = selectDeck(state);
        let doubt = deck.find((d) => d.id === id) ?? null;
        if (!doubt) {
          try {
            const project = selectProject(state);
            const resolved = { ...(project.answers.resolvedDoubts ?? {}) };
            delete resolved[id];
            const asked: Project = { ...project, answers: { ...project.answers, resolvedDoubts: resolved } };
            doubt = collectDoubts(selectReading(state).reading, asked, selectProjectDocuments(state).flatMap((d) => d.doc.sheets), state.lang).find((d) => d.id === id) ?? null;
          } catch {
            doubt = null;
          }
        }
        if (!doubt) return;
        set({ doubtSeen: mergeDeck(deck, [doubt]), doubtId: id, step: 'doubts', doubtRecap: null });
      },

      openAssumption(id) {
        if (id === null) {
          set({ assumptionId: null });
          return;
        }
        if (!selectAssumptionCards(get()).some((d) => d.id === id)) return;
        set({ assumptionId: id });
      },

      saveAssumption(doubt, value, edit, card) {
        const lang = get().lang;
        const context: DoubtAnswerContext = card?.ventilation ? { ...answerContext(), ventilation: card.ventilation } : answerContext();
        let failed = false;
        apply(
          (ws) => {
            let project = ws.project;
            try {
              project = applyDoubtAnswer(edit ? edit(ws.project) : ws.project, doubt, value, lang, context);
            } catch {
              failed = true;
            }
            if (failed || !isAnswered(doubt, project)) {
              failed = true;
              return ws;
            }
            const doubts = { ...(ws.marks.doubts ?? {}), [doubt.id]: { value, stamp: doubtStamp(doubt), via: 'card' as const } };
            return { project, marks: { ...ws.marks, doubts } };
          },
          { label: 'shell.undo.assumption' },
        );
        if (failed) {
          toast(tr('shell.doubt.applyFailed'), 'warn');
          return;
        }
        set({ assumptionId: null });
        toast(tr('shell.assume.saved', { what: doubt.datum }), 'ok');
      },

      previousDoubt() {
        const state = get();
        const deck = selectDeck(state);
        const at = deck.findIndex((d) => d.id === state.doubtId);
        if (at > 0) set({ doubtId: deck[at - 1]!.id, doubtSeen: deck });
        else set({ step: 'overview', doubtSeen: deck });
      },

      openFix(target) {
        const state = get();
        const project = selectProject(state);
        if (project.model.storeys.length === 0) return;
        const from = state.step;
        get().jumpTo({ step: 'plan', storeyId: target.storeyId ?? project.model.storeys[0]!.id, planStep: target.planStep, focus: null });
        set({ fixReturn: { step: from === 'plan' ? 'overview' : from, what: target.what } });
      },

      closeFix() {
        const back = get().fixReturn;
        // Au retour, les questions sont TOUJOURS recalculées (lecture complète, toutes les feuilles), même si le projet
        // a changé par une autre voie que l'éditeur, ou pas du tout.
        lastDoubts = null;
        lastOpen = null;
        lastDeck = null;
        lastAssumed = null;
        const step = back?.step ?? 'overview';
        set({ fixReturn: null, step });
        const state = get();
        const open = selectOpenDoubts(state);
        const deck = selectDeck(state);
        // La question corrigée n'est plus posée : la carte suivante encore ouverte prend sa place.
        const current = open.some((d) => d.id === state.doubtId) ? state.doubtId : (open[0]?.id ?? state.doubtId);
        set({ doubtSeen: deck, doubtId: current, ...(step === 'doubts' && open.length === 0 ? { step: 'dossier' as const } : {}) });
      },

      setLocate(anchor, by) {
        set({ locate: anchor, locateBy: anchor && by !== undefined ? by : null });
      },

      flushAutosave() {
        writeSave();
      },

      dispose() {
        if (saveTimer !== null) clearTimeout(saveTimer);
        saveTimer = null;
        pendingSave = null;
      },
    };
  });

  // La position dans le parcours accompagne le projet enregistré (jamais celle de l'accueil avant une reprise).
  store.subscribe((state, previous) => {
    if (state.step === previous.step && state.storeyId === previous.storeyId && state.question === previous.question && state.planStep === previous.planStep) return;
    if (state.saved !== null || isEmptyWorkspace(state.history.present)) return;
    savePosition(deps.storage, { step: state.step, storeyId: state.storeyId, question: state.question, planStep: state.planStep });
  });

  // Parcours automatique interrompu (rechargement de la page) : on reprend tout de suite à l'écran où l'on était,
  // avec la lecture gardée ; rien à redemander.
  if (found && saved !== null && found.marks.flow === 'auto') store.getState().resumeSaved();

  return store;
}

// ───────────────────────────── Accès depuis React ─────────────────────────────

let singleton: ShellStore | null = null;

/** Magasin unique de l'application (créé au premier appel). */
export function getShellStore(): ShellStore {
  singleton ??= createShellStore();
  return singleton;
}

/** Permet de fournir un autre magasin à un sous-arbre (tests). */
export const ShellStoreContext = createContext<ShellStore | null>(null);

export function useShellStore(): ShellStore {
  return useContext(ShellStoreContext) ?? getShellStore();
}

/** Lit une partie de l'état. Le sélecteur doit renvoyer une valeur stable (primitive ou référence de l'état). */
export function useShell<T>(selector: (state: ShellState) => T): T {
  return useStore(useShellStore(), selector);
}
