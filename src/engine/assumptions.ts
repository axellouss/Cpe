/**
 * Hypothèses de construction neuve — règle demandée par l'utilisateur : pour un bâtiment neuf, on part toujours du
 * principe d'un triple vitrage, d'une pompe à chaleur air/eau avec ballon d'eau chaude dans le volume chauffé, et
 * d'une ventilation double flux dimensionnée d'après le logement (engine/ventilation.ts), SAUF si la planche dit
 * autre chose. Ces valeurs entrent dans le projet sans question ; elles restent des hypothèses visibles dans le
 * dossier, et l'expert peut les modifier à tout moment.
 *
 * Contrat avec l'interface : `collectAssumptionCards` rend, pour chaque hypothèse appliquée sans question, la même
 * carte (Doubt, avec `assumed: true`) que celle qui aurait été posée : l'interface peut l'ouvrir pour la modifier,
 * et la réponse passe par applyDoubtAnswer comme pour une question.
 *
 * Ce que la planche dit de chaque hypothèse (contradiction, confirmation) et l'application au projet :
 * engine/newbuild.ts.
 */
import type { SheetReading } from '../core/reading';
import type { Lang, PlanSheet, Project } from '../core/types';
import { collectNewBuildCards, type Doubt, type NewBuildCardOptions } from './doubts';

/** Questions qui deviennent des hypothèses en construction neuve, tant que la planche ne les contredit pas. */
export const NEW_BUILD_ASSUMED = ['windows', 'heating', 'ventilation'] as const;
export type NewBuildAssumedId = (typeof NEW_BUILD_ASSUMED)[number];

/**
 * Cartes des hypothèses de construction neuve appliquées sans question (vide pour un bâtiment existant, tant que la
 * question « neuf ou existant » est ouverte, ou quand tout a déjà été confirmé par l'utilisateur).
 * Avec `{ confirmed: true }`, les hypothèses déjà tranchées par l'utilisateur (confirmées ou modifiées) gardent leur
 * carte, marquée `confirmed` : elles restent modifiables (aussi après un rechargement, la réponse étant dans le
 * projet), sans compter parmi les hypothèses.
 */
export function collectAssumptionCards(reading: SheetReading | undefined, project: Project, sheets: readonly PlanSheet[], lang: Lang, options: NewBuildCardOptions = {}): Doubt[] {
  return collectNewBuildCards(reading, project, sheets, lang, options);
}
