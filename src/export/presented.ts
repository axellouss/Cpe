/**
 * Ce que tous les exports montrent de la même façon (dossier, CSV, rapport imprimable, guide de saisie) :
 *  - le projet « présenté » : ventilation encore supposée recalée sur An, et sources honnêtes (un appareil proposé
 *    hors de sa plage certifiée n'est jamais dit « qui couvre » le débit) ;
 *  - l'écriture des valeurs de ventilation (rendement en %, comme LuxEeB-Tool l'affiche ; débit en m³/h) ;
 *  - la position du débit dans la plage certifiée de l'appareil ;
 *  - l'origine d'une réponse en clair (« Votre réponse », « Hypothèse de construction neuve… », « Proposé par la
 *    lecture… ») : jamais « votre réponse » pour ce que l'utilisateur n'a pas répondu.
 *
 * Fonctions pures. Les valeurs de l'appareil viennent du catalogue du moteur (engine/ventilation), jamais d'ici.
 */
import type { Lang, Project, ProjectAnswers, Sourced, WindowType } from '../core/types';
import { followNewBuildAssumptions } from '../engine';
import { precalculatedUw } from '../engine/uvalue';
import { ventilationUnitName } from '../engine/ventilation';
import { t } from '../i18n';
import { answerProvenance, inferredAbsence, type AnswerProvenance } from './answers';
import './messages';
import { flowOutOfRange, type FlowOutOfRange } from './ventilation-text';

export { colon, fanPowerText, flowDigits, flowOutOfRange, flowText, recoveryText, type FlowOutOfRange } from './ventilation-text';

// ───────────────────────────── Projet présenté ─────────────────────────────

/** Source d'un appareil supposé hors de sa plage : la même que le moteur, sans « qui couvre ». */
function outOfRangeSource(out: FlowOutOfRange, lang: Lang, values: string): string {
  return t(lang, 'export.vent.unitSourceOut', { unit: ventilationUnitName(out.unit), range: out.text, values });
}

/** La partie « valeurs : … » d'une source d'appareil du moteur (rien si elle n'y est pas). */
function valuesPart(source: string): string {
  const m = /(?:valeurs|Werte)\s?:\s*(.+)$/.exec(source);
  return m ? m[1]!.trim() : '';
}

/** Phrase « plus petit appareil … qui couvre » du moteur (appareil SUPPOSÉ), en français ou en allemand. */
function engineUnitSource(lang: Lang): RegExp {
  const template = t(lang, 'newbuild.source.unit');
  const parts = template.split(/\{\w+\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.*?')}$`, 's');
}

/** Vrai si la source est celle d'un appareil supposé par le moteur (pas celle d'un appareil écrit sur la planche). */
function isAssumedUnitSource(source: string): boolean {
  return (['fr', 'de'] as const).some((l) => engineUnitSource(l).test(source));
}

/**
 * Le projet tel que les exports le montrent : la ventilation encore supposée suit An (followNewBuildAssumptions), et
 * un appareil supposé hors de sa plage certifiée porte une source qui le dit (au lieu de « qui couvre »). Rend le
 * même objet quand rien ne change.
 */
export function presentedProject(input: Project, lang: Lang): Project {
  const project = followNewBuildAssumptions(input, lang);
  const a = project.answers;
  const out = flowOutOfRange(a, lang);
  if (!out) return project;
  const proposed = { ...(a.proposed ?? {}) };
  let changed = false;
  for (const key of ['ventilationUnit', 'heatRecovery', 'fanPower'] as const) {
    const how = proposed[key];
    // Seule la phrase « … qui couvre » du moteur est remplacée : la source d'un appareil écrit sur la planche reste.
    if (!how || how.assumption !== 'new-build' || !isAssumedUnitSource(how.source)) continue;
    proposed[key] = { ...how, source: outOfRangeSource(out, lang, valuesPart(how.source)) };
    changed = true;
  }
  return changed ? { ...project, answers: { ...a, proposed } } : project;
}

// ───────────────────────────── Origine d'une réponse ─────────────────────────────

/**
 * L'origine d'une réponse en clair, la même phrase que la source du dossier : « Votre réponse », la source d'une
 * hypothèse (« Hypothèse de construction neuve… »), « Rien d'écrit sur la planche : hypothèse (…) » pour une absence
 * déduite, « Proposé par la lecture, non confirmé (…) » pour une lecture.
 */
export function answerOrigin(lang: Lang, answers: ProjectAnswers, ...keys: string[]): { how: AnswerProvenance; text: string } {
  const how = answerProvenance(answers, ...keys);
  const newBuild = keys.some((k) => answers.proposed?.[k]?.assumption === 'new-build');
  let text: string;
  if (how.from === 'user') text = t(lang, 'export.origin.user');
  else if (keys.some((k) => inferredAbsence(answers, k))) text = t(lang, 'export.dossier.proposed.absence', { source: how.source ?? '' });
  else if (newBuild) text = how.source ?? t(lang, 'export.origin.newBuild');
  else text = t(lang, 'export.dossier.proposed.source', { source: how.source ?? '' });
  return { how, text };
}

// ───────────────────────────── Uw des fenêtres ─────────────────────────────

/**
 * Uw d'un type de fenêtre tel que les exports le montrent. Un Uw PRÉ-CALCULÉ (le type porte sa géométrie, ses Ug,
 * Uf et Ψ) est refait sur les valeurs actuelles : un Uf effacé ne laisse jamais l'ancien Uw affiché ; s'il ne peut
 * plus être calculé, il manque (« à saisir »). Un Uw saisi tel quel par l'utilisateur est gardé.
 */
export function currentUw(w: WindowType): Sourced<number> | null {
  const pre = precalculatedUw(w);
  const stored = w.uw;
  const fresh = pre ? { value: pre.value, from: pre.from, confidence: pre.confidence ?? 0, ...(pre.note ? { note: pre.note } : {}) } : null;
  if (!stored) return fresh;
  const isPrecalc = !!w.geometry && (stored.from !== 'user' || /^Pré-calcul/.test(stored.note ?? ''));
  if (!isPrecalc) return stored;
  return fresh;
}

/** Vrai si le Uw d'un type de fenêtre n'est plus calculable (une valeur d'entrée a été effacée). */
export function uwMissingInputs(w: WindowType): boolean {
  return !!w.uw && currentUw(w) === null;
}
