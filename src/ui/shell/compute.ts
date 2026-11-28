/**
 * Appels protégés au moteur et à l'export. Les autres modules peuvent lever une erreur (cas non prévu, module
 * incomplet) : l'interface doit alors le dire gentiment et rester utilisable, jamais s'effondrer.
 * Les résultats sont mémorisés pour le dernier (projet, langue) : plusieurs composants les demandent à chaque rendu.
 */
import type { Dossier } from '../../core/cpe';
import type { SheetReading } from '../../core/reading';
import type { Lang, LuxeebSheets, Project, Storey } from '../../core/types';
import { collectDoubts, deriveSheets, storeyMetrics } from '../../engine';
import type { Doubt, StoreyMetrics } from '../../engine';
import { buildDossier, buildGuide, countAssumptions } from '../../export';
import type { GuideSection } from '../../export';
import { t } from '../../i18n';
import type { LoadedDocument } from './types';

export interface Derived {
  sheets: LuxeebSheets | null;
  /** Message technique de l'erreur, s'il y en a une (affiché en petit, pour le support). */
  error: string | null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

let lastDerived: { project: Project; lang: Lang; result: Derived } | null = null;

/** Tableaux LuxEeB-Tool, totaux et contrôles ; `sheets` null si le moteur a échoué. */
export function derive(project: Project, lang: Lang): Derived {
  if (lastDerived && lastDerived.project === project && lastDerived.lang === lang) return lastDerived.result;
  let result: Derived;
  try {
    result = { sheets: deriveSheets(project, lang), error: null };
  } catch (error) {
    result = { sheets: null, error: messageOf(error) };
  }
  lastDerived = { project, lang, result };
  return result;
}

export interface Guide {
  sections: GuideSection[] | null;
  error: string | null;
}

let lastGuide: { sheets: LuxeebSheets; project: Project; lang: Lang; result: Guide } | null = null;

/** Guide de saisie, dans l'ordre de LuxEeB-Tool ; `sections` null si l'export a échoué. */
export function guide(sheets: LuxeebSheets, project: Project, lang: Lang): Guide {
  if (lastGuide && lastGuide.sheets === sheets && lastGuide.project === project && lastGuide.lang === lang) return lastGuide.result;
  let result: Guide;
  try {
    result = { sections: buildGuide(sheets, project, lang), error: null };
  } catch (error) {
    result = { sections: null, error: messageOf(error) };
  }
  lastGuide = { sheets, project, lang, result };
  return result;
}

let lastDossier: { project: Project; documents: readonly LoadedDocument[]; reading: SheetReading | undefined; lang: Lang; result: Dossier | null } | null = null;

/** Dossier de LuxEeB-Tool (export/dossier) mémorisé pour le dernier état ; null si l'export a échoué. */
export function dossierOf(project: Project, documents: readonly LoadedDocument[], reading: SheetReading | undefined, lang: Lang): Dossier | null {
  const last = lastDossier;
  if (last && last.project === project && last.documents === documents && last.reading === reading && last.lang === lang) return last.result;
  let result: Dossier | null;
  try {
    result = buildDossier(project, documents.flatMap((d) => d.doc.sheets), lang, reading ? { reading } : {});
  } catch {
    result = null;
  }
  lastDossier = { project, documents, reading, lang, result };
  return result;
}

let lastAsked: { dossier: Dossier; open: readonly Doubt[]; result: Dossier } | null = null;

/**
 * Le dossier, avec pour questions « à trancher » celles que l'INTERFACE pose (`open`, selectOpenDoubts) : le dossier
 * appelle le moteur avec la lecture qu'on lui donne, et un projet repris sans la planche complète (lecture gardée,
 * sans les textes des feuilles) ne doit pas y faire revenir une question que la lecture complète ne posait pas, ni
 * une question déjà tranchée. La règle « seules les questions posées avec la planche » vit dans selectAllDoubts.
 */
export function dossierWithOpen(dossier: Dossier, project: Project, documents: readonly LoadedDocument[], reading: SheetReading | undefined, lang: Lang, open: readonly Doubt[]): Dossier {
  if (lastAsked && lastAsked.dossier === dossier && lastAsked.open === open) return lastAsked.result;
  let result = dossier;
  try {
    const shown = new Set(open.map((d) => d.id));
    const extra = collectDoubts(reading, project, documents.flatMap((d) => d.doc.sheets), lang).filter((d) => !shown.has(d.id));
    if (extra.length > 0) {
      const drop = new Set(extra.map((d) => t(lang, 'export.dossier.note.question', { question: d.question })));
      result = { ...dossier, sections: dossier.sections.map((s) => (s.notes.some((n) => drop.has(n)) ? { ...s, notes: s.notes.filter((n) => !drop.has(n)) } : s)) };
    }
  } catch {
    result = dossier;
  }
  lastAsked = { dossier, open, result };
  return result;
}

/**
 * Nombre d'hypothèses à relire : LE compte du dossier (countAssumptions de l'export), le même pour la barre du haut,
 * l'écran « lu », le dossier, le CSV et le rapport. null si le dossier n'a pas pu être construit.
 */
export function assumptionCount(project: Project, documents: readonly LoadedDocument[], reading: SheetReading | undefined, lang: Lang): number | null {
  const dossier = dossierOf(project, documents, reading, lang);
  return dossier ? countAssumptions(dossier) : null;
}

/** Mesures d'un étage ; null si le moteur a échoué. */
export function safeStoreyMetrics(storey: Storey): StoreyMetrics | null {
  try {
    return storeyMetrics(storey);
  } catch {
    return null;
  }
}

/** Vide les mémoires (tests). */
export function resetComputeCache(): void {
  lastDerived = null;
  lastGuide = null;
  lastDossier = null;
  lastAsked = null;
}
