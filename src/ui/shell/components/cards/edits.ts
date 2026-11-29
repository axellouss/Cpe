/**
 * Réponses DÉTAILLÉES des cartes de doute (logique pure, sans React) : ce que la carte montre et ce qu'elle change
 * dans le projet avant de rendre la réponse au moteur (applyDoubtAnswer), le tout en UN pas d'annulation.
 *
 *  - matériaux : les couches de chaque paroi (libellé lu, épaisseur, matériau reconnu, λ proposée), le matériau
 *    changé (bibliothèque d'usage ou du bureau, via lambdaFor) ou la λ saisie, puis le U pré-calculé (precalculatedU) ;
 *  - menuiseries : Ug, Uf, g, largeur de cadre pour tous les types de fenêtres, U de chaque porte, puis le Uw
 *    pré-calculé (precalculatedUw) ;
 *  - installations : les réponses données sur la carte (émission, eau chaude, étanchéité…) sont posées comme
 *    réponses de l'utilisateur (retirées des propositions).
 * Une valeur changée ici prend la provenance « user » : c'est l'expert qui l'a donnée. Rien n'est inventé : sans λ
 * dans la bibliothèque, la couche reste « à choisir dans LuxEeB-Tool ».
 */
import type { MaterialKey } from '../../../../core/reading';
import { edgeOrientation } from '../../../../core/geometry';
import type { Construction, Lang, LuxeebSheets, Orientation, Project, ProjectAnswers, Provenance, Sourced } from '../../../../core/types';
import { applyWindowCardValues, lambdaFor, MATERIAL_LIBRARY, precalculatedU, weakest, windowTypesInUse } from '../../../../engine';
import { heightFromOf } from '../../../../engine/provenance';
import type { OpeningHeights } from '../../../../engine/provenance';
import { answerProvenance } from '../../../../export';
import { trustOfSourced } from '../../auto';
import type { Trust } from '../../auto';

// ───────────────────────────── Matériaux ─────────────────────────────

export interface LayerRow {
  constructionId: string;
  index: number;
  /** Libellé lu sur la planche (sinon le nom de la couche). */
  label: string;
  thicknessCm: number | null;
  material: MaterialKey | null;
  lambda: number | null;
  trust: Trust;
  /** Raison du doute de la couche (moteur), ou null. */
  doubt: string | null;
}

export interface WallRows {
  id: string;
  name: string;
  rows: LayerRow[];
  /** U pré-calculé (W/m²K), ou null s'il manque une λ ou une épaisseur. */
  u: number | null;
  /** Paroi de l'enveloppe sans aucune composition ni U : à saisir dans LuxEeB-Tool. */
  missing: boolean;
  /** Au moins une couche douteuse ou sans λ. */
  doubtful: boolean;
}

/** Édition d'une couche sur la carte ; `lambda` null = vider la valeur (à choisir dans l'outil). */
export interface LayerEdit {
  material?: MaterialKey;
  lambda?: number | null;
}

export type LayerEdits = Record<string, LayerEdit>;

export const layerKey = (constructionId: string, index: number): string => `${constructionId}#${index}`;

/** Matériaux proposés dans la liste (ordre de la bibliothèque), avec leur nom dans la langue de l'interface. */
export function materialChoices(lang: Lang): { key: MaterialKey; label: string; lambda: number | null }[] {
  return (Object.keys(MATERIAL_LIBRARY) as MaterialKey[]).map((key) => ({ key, label: MATERIAL_LIBRARY[key].name[lang], lambda: MATERIAL_LIBRARY[key].lambda }));
}

/** Parois montrées sur la carte : celles du dossier (hors portes), les douteuses et les manquantes en tête. */
export function materialWalls(project: Project, derived: LuxeebSheets | null, edits: LayerEdits = {}, lang: Lang = 'fr'): WallRows[] {
  const used = derived ? new Set(derived.constructions.map((c) => c.constructionId)) : null;
  const out: WallRows[] = [];
  for (const raw of project.model.constructions) {
    if (raw.category === 'door') continue;
    if (used && !used.has(raw.id)) continue;
    const c = applyEditsTo(raw, edits, lang);
    const layers = c.layers ?? [];
    const rows: LayerRow[] = layers.map((l, index) => ({
      constructionId: c.id,
      index,
      label: l.planText ?? l.name,
      thicknessCm: l.thicknessUnknown ? null : l.thicknessCm.value,
      material: l.material,
      lambda: l.lambda?.value ?? null,
      trust: l.lambda ? trustOfSourced(l.lambda) : 'missing',
      doubt: edits[layerKey(c.id, index)] ? null : (l.doubt ?? null),
    }));
    const missing = layers.length === 0 && !c.u;
    const doubtful = rows.some((r) => r.doubt !== null || r.lambda === null);
    out.push({ id: c.id, name: c.name, rows, u: layers.length > 0 ? (precalculatedU(c)?.value ?? null) : (c.u?.value ?? null), missing, doubtful });
  }
  const rank = (w: WallRows): number => (w.missing ? 0 : w.doubtful ? 1 : 2);
  return out.map((w, i) => ({ w, i })).sort((a, b) => rank(a.w) - rank(b.w) || a.i - b.i).map((x) => x.w);
}

function applyEditsTo(c: Construction, edits: LayerEdits, lang: Lang): Construction {
  if (!c.layers || c.layers.length === 0) return c;
  let changed = false;
  const layers = c.layers.map((l, index) => {
    const e = edits[layerKey(c.id, index)];
    if (!e) return l;
    changed = true;
    let next = { ...l };
    if (e.material !== undefined && e.material !== l.material) {
      next = { ...next, material: e.material, name: MATERIAL_LIBRARY[e.material].name[lang] };
      // Nouveau matériau : sa λ d'usage (ou du bureau), sauf si l'expert en donne une.
      if (e.lambda === undefined) {
        const proposed = lambdaFor(e.material, lang);
        next.lambda = proposed ? { value: proposed.value, from: 'user' } : null;
      }
    }
    if (e.lambda !== undefined) next.lambda = e.lambda === null ? null : { value: e.lambda, from: 'user' };
    // La couche est tranchée par l'expert : plus de doute sur elle.
    delete next.doubt;
    return next;
  });
  if (!changed) return c;
  const next: Construction = { ...c, layers };
  next.u = precalculatedU(next);
  return next;
}

/** Projet avec les couches changées sur la carte (U pré-calculé refait). */
export function applyLayerEdits(project: Project, edits: LayerEdits, lang: Lang): Project {
  if (Object.keys(edits).length === 0) return project;
  const constructions = project.model.constructions.map((c) => applyEditsTo(c, edits, lang));
  return { ...project, model: { ...project.model, constructions } };
}

// ───────────────────────────── Menuiseries ─────────────────────────────

export interface WindowValues {
  ug: number | null;
  uf: number | null;
  g: number | null;
  /** Largeur de cadre (m). */
  frame: number | null;
}

export interface DoorValue {
  id: string;
  name: string;
  u: number | null;
  /** Étiquette du U de la porte : lu, supposé, vous, à saisir. */
  trust: Trust;
}

/** Étiquette d'une valeur sourcée, ramenée aux quatre étiquettes des cartes (« lu et recoupé » compte comme « lu »). */
const cardTrust = (s: Sourced<number> | null | undefined): Trust => {
  const t = trustOfSourced(s);
  return t === 'crossChecked' ? 'read' : t;
};

/**
 * Valeurs proposées des menuiseries, sur les types que les baies UTILISENT (ceux du tableau des fenêtres) : pour
 * chaque champ, celle du premier type qui la porte (tous les types partagent les valeurs d'usage). Les étiquettes,
 * elles, valent pour tous ces types : une valeur lue sur un type et supposée sur un autre a une base mixte (`also` :
 * les autres bases, « lu + hypothèse »). Un type que rien n'utilise (type par défaut) ne compte pas.
 */
export function windowValues(project: Project): {
  values: WindowValues;
  trust: Trust;
  trusts: Record<keyof WindowValues, Trust>;
  also: Record<keyof WindowValues, Trust[]>;
  doors: DoorValue[];
  types: number;
  /** Vrai si un type utilisé a sa géométrie (largeur de cadre) : sinon le cadre n'a nulle part où aller. */
  frameable: boolean;
} {
  const inUse = windowTypesInUse(project.model);
  const types = inUse.filter((w) => w.ug || w.uf || w.g || w.geometry);
  const w = types[0] ?? inUse[0];
  const all = types.length > 0 ? types : w ? [w] : [];
  const first = <T>(get: (x: (typeof all)[number]) => T | null | undefined): T | null => all.map(get).find((v) => v !== null && v !== undefined) ?? null;
  const values: WindowValues = { ug: first((x) => x.ug?.value), uf: first((x) => x.uf?.value), g: first((x) => x.g?.value), frame: first((x) => x.geometry?.frameWidth.value) };
  const sourced = all.flatMap((x) => [x.ug, x.uf, x.g]).filter((x): x is Sourced<number> => !!x);
  const trust: Trust = sourced.length === 0 ? 'missing' : sourced.every((x) => trustOfSourced(x) === 'user') ? 'user' : sourced.some((x) => trustOfSourced(x) === 'assumption') ? 'assumption' : 'read';
  const pick = (x: (typeof all)[number], k: keyof WindowValues): Sourced<number> | null | undefined => (k === 'frame' ? x.geometry?.frameWidth : x[k]);
  const trusts = {} as Record<keyof WindowValues, Trust>;
  const also = {} as Record<keyof WindowValues, Trust[]>;
  for (const k of ['ug', 'uf', 'g', 'frame'] as const) {
    const bases = all.length === 0 ? (['missing'] as Trust[]) : [...new Set(all.map((x) => cardTrust(pick(x, k))))];
    const known = bases.filter((b) => b !== 'missing');
    const order: readonly Trust[] = ['user', 'read', 'tool', 'assumption', 'missing'];
    const sorted = (known.length > 0 ? [...known, ...(bases.includes('missing') ? (['missing'] as Trust[]) : [])] : bases).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    trusts[k] = sorted[0] ?? 'missing';
    also[k] = sorted.slice(1);
  }
  const doors = project.model.constructions.filter((c) => c.category === 'door').map((c) => ({ id: c.id, name: c.name, u: c.u?.value ?? null, trust: cardTrust(c.u) }));
  return { values, trust, trusts, also, doors, types: Math.max(1, types.length), frameable: all.some((x) => !!x.geometry) };
}

/** Bornes de saisie des menuiseries (au-delà : saisie refusée, jamais retenue). Ug d'un simple vitrage ≈ 5,8. */
export const WINDOW_BOUNDS: Readonly<Record<keyof WindowValues | 'door', number>> = { ug: 6, uf: 7, g: 1, frame: 0.5, door: 6 };

/**
 * Projet avec les valeurs de menuiseries données sur la carte : seulement les champs passés (undefined = non touché,
 * null = vidé, nombre = saisi, provenance « user »). Même règle que le moteur (engine `applyWindowCardValues`) : le
 * Uw pré-calculé est refait, ou retiré s'il ne peut plus l'être ; un Uw lu sur la planche ou saisi reste.
 */
export function applyWindowValues(project: Project, values: Partial<WindowValues>, doors: Readonly<Record<string, number | null>>): Project {
  const model = applyWindowCardValues(project.model, { ...values, doors });
  return model === project.model ? project : { ...project, model };
}

// ───────────────────────────── Réponses d'installation ─────────────────────────────

/** Pose des réponses données sur la carte : réponses de l'utilisateur, retirées des propositions. */
export function withUserAnswers(project: Project, patch: Partial<ProjectAnswers>): Project {
  const keys = Object.keys(patch);
  if (keys.length === 0) return project;
  const answers: ProjectAnswers = { ...project.answers, ...patch };
  if (answers.proposed) {
    const proposed = { ...answers.proposed };
    for (const k of keys) delete proposed[k];
    if (Object.keys(proposed).length > 0) answers.proposed = proposed;
    else delete answers.proposed;
  }
  return { ...project, answers };
}

/**
 * Étiquette honnête d'une réponse du projet : 'read' (écrite ou dessinée sur la planche : proposition de la lecture),
 * 'assumption' (supposée par l'outil : hypothèse de construction neuve, valeur d'usage), 'user' (saisie ou choisie par
 * l'utilisateur), 'missing' (vide ; une désignation vidée '' compte comme vide).
 */
export function answerTrust(answers: ProjectAnswers, key: keyof ProjectAnswers): Trust {
  const value = answers[key];
  if (value === null || value === undefined || value === '') return 'missing';
  if (!answers.proposed?.[key]) return 'user';
  // La même règle que les exports et l'écran « lu » (export `answerProvenance`) : une proposition marquée `tool`
  // est une hypothèse de l'outil ; marquée `read`, une lecture, même de confiance nulle.
  const how = answerProvenance(answers, key);
  return how.from === 'default' || how.from === 'estimate' ? 'assumption' : how.from === 'user' ? 'user' : 'read';
}

/**
 * Remet des réponses de l'utilisateur à zéro (vides, sans proposition) pour que le moteur les repose comme
 * hypothèses (débit de dimensionnement, valeurs du certificat de l'appareil choisi). Une proposition (lue ou
 * supposée) n'est pas touchée : elle reste ce qu'elle est.
 */
export function clearOwnAnswers(project: Project, keys: readonly (keyof ProjectAnswers)[]): Project {
  const own = keys.filter((k) => answerTrust(project.answers, k) === 'user');
  if (own.length === 0) return project;
  const answers = { ...project.answers } as unknown as Record<string, unknown>;
  for (const k of own) answers[k] = null;
  return { ...project, answers: answers as unknown as ProjectAnswers };
}

// ───────────────────────────── Hauteurs de baies non écrites ─────────────────────────────

/** Une fenêtre dont la hauteur est une valeur d'usage (rien d'écrit sur la planche). */
export interface GuessedBay {
  /** « étage:baie », clé stable de la saisie. */
  key: string;
  storeyId: string;
  openingId: string;
  storey: string;
  /** Façade (secteur de LuxEeB-Tool) de l'arête qui porte la baie ; null si l'arête est inconnue. */
  facade: Orientation | null;
  width: number;
  count: number;
  /** Hauteur d'usage actuellement retenue (hypothèse). */
  height: number;
}

/** Fenêtres de hauteur d'usage, celles que vise la question « quelle hauteur ? » (même règle que le moteur). */
export function guessedBays(project: Project): GuessedBay[] {
  const out: GuessedBay[] = [];
  for (const st of project.model.storeys) {
    for (const o of st.openings) {
      if (o.kind !== 'window' || heightFromOf(o) !== 'default') continue;
      const known = st.outline.length >= 3 && o.edgeIndex >= 0 && o.edgeIndex < st.outline.length;
      const facade = known ? edgeOrientation(st.outline, o.edgeIndex, project.model.northAngle.value) : null;
      out.push({ key: `${st.id}:${o.id}`, storeyId: st.id, openingId: o.id, storey: st.name, facade, width: o.width, count: o.count, height: o.height });
    }
  }
  return out;
}

/**
 * Projet avec les hauteurs saisies baie par baie : la hauteur devient celle de l'utilisateur ; la largeur garde sa
 * provenance et la baie prend la plus faible des deux (même règle que le moteur pour une hauteur donnée). Une baie
 * sans saisie garde sa hauteur d'usage, toujours étiquetée hypothèse.
 */
export function applyBayHeights(project: Project, heights: Readonly<Record<string, number>>): Project {
  if (Object.keys(heights).length === 0) return project;
  const storeys = project.model.storeys.map((st) => ({
    ...st,
    openings: st.openings.map((o) => {
      const h = heights[`${st.id}:${o.id}`];
      if (h === undefined || o.kind !== 'window') return o;
      const widthFrom: Provenance = o.from === 'default' ? 'plan' : o.from;
      const next: OpeningHeights = { ...(o as OpeningHeights), height: h, heightFrom: 'user', from: weakest(widthFrom, 'user') };
      return next;
    }),
  }));
  return { ...project, model: { ...project.model, storeys } };
}

/** Hauteur de baie acceptable (m) : la même borne que le moteur. */
export const validBayHeight = (h: number | null): h is number => h !== null && h > 0.2 && h < 6;

/** Nombre écrit avec une virgule ou un point ; null sinon (vide compris). */
export function parseDecimal(text: string): number | null {
  const s = text.replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
