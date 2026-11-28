/**
 * Écriture des valeurs de ventilation, la même dans tous les exports : rendement en % comme LuxEeB-Tool l'affiche,
 * débit en m³/h, puissance en W/(m³/h), et la position du débit dans la plage certifiée de l'appareil. Fonctions pures.
 */
import type { Lang, ProjectAnswers } from '../core/types';
import { ventilationUnitByName } from '../engine/newbuild';
import { flowRangeOf, VENTILATION_UNITS, type VentilationUnit } from '../engine/ventilation';
import { t } from '../i18n';
import { luxeebNumber } from './format';
import './messages';

// ───────────────────────────── Écritures ─────────────────────────────

/** Rendement de récupération (0..1) tel que LuxEeB-Tool l'affiche : « 90 % » (« 88,5 % » si besoin). */
export function recoveryText(value: number): string {
  if (!Number.isFinite(value)) return '';
  const pct = Math.round(value * 1000) / 10;
  return `${luxeebNumber(pct, Number.isInteger(pct) ? 0 : 1)} %`;
}

/** Décimales d'un débit : aucune pour un débit entier (« 105 »), une sinon (« 112,5 ») — jamais arrondi à tort. */
export function flowDigits(value: number): number {
  return Number.isInteger(Math.round(value * 10) / 10) ? 0 : 1;
}

/** Débit de ventilation : « 105 m³/h », « 112,5 m³/h ». */
export function flowText(value: number): string {
  return Number.isFinite(value) ? `${luxeebNumber(value, flowDigits(value))} m³/h` : '';
}

/** Puissance spécifique des ventilateurs : « 0,24 W/(m³/h) ». */
export function fanPowerText(value: number): string {
  return Number.isFinite(value) ? `${luxeebNumber(value, 2)} W/(m³/h)` : '';
}

/** Deux-points selon la typographie de la langue : « Ug : 0,50 » en français, « Ug: 0,50 » en allemand. */
export function colon(lang: Lang): string {
  return lang === 'de' ? ': ' : ' : ';
}

// ───────────────────────────── Plage certifiée de l'appareil ─────────────────────────────

export interface FlowOutOfRange {
  unit: VentilationUnit;
  flow: number;
  range: 'below' | 'above';
  /** « débit de 55 m³/h sous la plage certifiée de l'appareil (70 à 270 m³/h) ». */
  text: string;
}

/** Nom réduit à ses lettres et chiffres, sans accents ni casse : « ComfoAir Q-350 » → « comfoairq350 ». */
function compact(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Appareil de la gamme que nomme le projet : le nom exact (moteur), sinon le seul modèle de la gamme écrit dans le
 * texte, quels que soient la casse, les accents, les espaces, traits d'union et mots autour (« VMC double flux Zehnder
 * ComfoAir Q350 », « COMFOAIR Q 350 »). Un modèle suivi d'un autre chiffre (« Q3500 ») n'est pas reconnu ; plusieurs
 * modèles nommés : aucun (on ne choisit pas).
 */
export function unitNamedIn(name: string | null | undefined): VentilationUnit | null {
  const exact = ventilationUnitByName(name);
  if (exact || !name) return exact;
  const text = compact(name);
  const found = VENTILATION_UNITS.filter((u) => {
    const model = compact(u.model);
    let at = text.indexOf(model);
    while (at >= 0) {
      if (!/[0-9]/.test(text.charAt(at + model.length))) return true;
      at = text.indexOf(model, at + 1);
    }
    return false;
  });
  return found.length === 1 ? found[0]! : null;
}

/**
 * Débit du projet hors de la plage certifiée de l'appareil de la gamme qu'il nomme ; null si l'appareil n'est pas
 * de la gamme, si le débit manque, ou s'il est dans la plage.
 */
export function flowOutOfRange(a: Pick<ProjectAnswers, 'ventilationUnit' | 'ventilationFlow'>, lang: Lang): FlowOutOfRange | null {
  const unit = unitNamedIn(a.ventilationUnit);
  const flow = a.ventilationFlow;
  if (!unit || flow === null || flow === undefined) return null;
  const range = flowRangeOf(unit, flow);
  if (range !== 'below' && range !== 'above') return null;
  const text = t(lang, range === 'below' ? 'export.vent.below' : 'export.vent.above', { flow: luxeebNumber(flow, flowDigits(flow)), min: luxeebNumber(unit.minFlow, 0), max: luxeebNumber(unit.maxFlow, 0) });
  return { unit, flow, range, text };
}
