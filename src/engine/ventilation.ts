/**
 * Ventilation double flux : débit de dimensionnement d'un logement et appareil proposé par défaut.
 *
 * Aucune planche ne porte le rendement ni la puissance d'une centrale de ventilation. Plutôt que de les demander à
 * chaque projet, l'outil propose un appareil d'une gamme réelle, choisi d'après le débit du logement, avec les
 * valeurs de son certificat. Ce sont des HYPOTHÈSES : elles restent listées comme telles dans le dossier, et
 * l'expert les remplace par celles de l'appareil réellement posé.
 *
 * Source des valeurs : base des composants certifiés du Passive House Institute (rendement de récupération de
 * chaleur, puissance électrique spécifique, plage de débit certifiée), versions à échangeur de chaleur (HRV),
 * consultée le 28.11.2026 : https://database.passivehouse.com/en/components/list/ventilation_small
 * La puissance spécifique y est donnée en Wh/m³, ce qui est la même grandeur que les W/(m³/h) de LuxEeB-Tool.
 * D'autres méthodes d'essai (fiches du fabricant selon EN 13141-7) donnent des rendements plus élevés : on garde
 * ici les valeurs certifiées par un tiers, plus prudentes.
 */

import { NOT_FLOW_AFTER } from '../semantics/labels';

export interface VentilationUnit {
  id: string;
  maker: string;
  model: string;
  /** Plage de débit certifiée (m³/h). */
  minFlow: number;
  maxFlow: number;
  /** Rendement de récupération de chaleur (0..1). */
  heatRecovery: number;
  /** Puissance électrique spécifique, W/(m³/h). */
  specificPower: number;
  /** D'où viennent ces valeurs (affiché avec l'hypothèse). */
  source: string;
}

const PHI = 'certificat Passive House Institute (base des composants, consultée le 28.11.2026)';

/** Gamme proposée par défaut, de la plus petite à la plus grande. */
export const VENTILATION_UNITS: readonly VentilationUnit[] = [
  { id: 'zehnder-comfoair-q350', maker: 'Zehnder', model: 'ComfoAir Q350', minFlow: 70, maxFlow: 270, heatRecovery: 0.9, specificPower: 0.24, source: PHI },
  { id: 'zehnder-comfoair-q450', maker: 'Zehnder', model: 'ComfoAir Q450', minFlow: 70, maxFlow: 345, heatRecovery: 0.88, specificPower: 0.21, source: PHI },
  { id: 'zehnder-comfoair-q600', maker: 'Zehnder', model: 'ComfoAir Q600', minFlow: 70, maxFlow: 460, heatRecovery: 0.87, specificPower: 0.24, source: PHI },
];

/** Renouvellement d'air minimal retenu par LuxEeB-Tool pour le bâtiment de référence (« Mindestraumluftwechsel »), 1/h. */
export const MIN_AIR_CHANGE = 0.35;
/** Hauteur avec laquelle LuxEeB-Tool tire le volume d'air Vn de la surface de référence An (m). */
export const AIR_VOLUME_HEIGHT = 2.5;
/** Durée de fonctionnement d'une ventilation de logement (h/j). */
export const VENTILATION_HOURS_PER_DAY = 24;

/**
 * Débit de dimensionnement (m³/h) d'un logement de surface de référence `netArea` (m²) : le renouvellement d'air
 * minimal appliqué au volume d'air Vn = An × 2,5 m, arrondi au m³/h. 0 si la surface n'est pas connue.
 */
export function designAirFlow(netArea: number): number {
  if (!Number.isFinite(netArea) || netArea <= 0) return 0;
  return Math.round(MIN_AIR_CHANGE * netArea * AIR_VOLUME_HEIGHT);
}

/**
 * Plus petit appareil de la gamme dont la plage certifiée couvre le débit demandé ; null si le débit dépasse la
 * gamme (plusieurs appareils ou une centrale collective : à dimensionner par l'expert) ou s'il est inconnu.
 */
export function pickVentilationUnit(flow: number): VentilationUnit | null {
  if (!Number.isFinite(flow) || flow <= 0) return null;
  return VENTILATION_UNITS.find((u) => flow <= u.maxFlow) ?? null;
}

export function ventilationUnitById(id: string | null | undefined): VentilationUnit | null {
  return VENTILATION_UNITS.find((u) => u.id === id) ?? null;
}

/** Nom affiché d'un appareil (« Zehnder ComfoAir Q350 »). */
export function ventilationUnitName(unit: VentilationUnit): string {
  return `${unit.maker} ${unit.model}`;
}

/** Position d'un débit par rapport à la plage de débit certifiée d'un appareil. */
export type FlowRange = 'below' | 'within' | 'above';

/**
 * Où tombe le débit `flow` (m³/h) dans la plage certifiée de `unit` : en dessous, dedans ou au-dessus ; null si le
 * débit est inconnu. Un appareil proposé hors de sa plage reste une proposition, mais elle doit être signalée
 * partout où la valeur est montrée (carte, écran « lu », dossier, relevés) : ses valeurs certifiées ne valent que
 * dans la plage.
 */
export function flowRangeOf(unit: Pick<VentilationUnit, 'minFlow' | 'maxFlow'>, flow: number | null | undefined): FlowRange | null {
  if (flow === null || flow === undefined || !Number.isFinite(flow) || flow <= 0) return null;
  if (flow < unit.minFlow) return 'below';
  return flow > unit.maxFlow ? 'above' : 'within';
}

/** Texte réduit pour comparer des noms : minuscules, sans accents (« ComfoAir Q-350 » → « comfoair q-350 »). */
function foldName(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * Appareil de la gamme que nomme un texte (désignation saisie, nom enregistré, ligne de la planche), quelle qu'en
 * soit la forme : nom affiché (« Zehnder ComfoAir Q350 »), identifiant (« zehnder-comfoair-q350 »), modèle seul
 * (« comfoair q450 »), fabricant et code (« Zehnder Q 350 »), code seul quand il est tout le texte (« Q350 »), avec
 * des mots autour (« VMC double flux Zehnder ComfoAir Q350 »), sans tenir compte de la casse, des accents, des
 * espaces ni des traits d'union. Un code suivi d'un autre chiffre (« Q3500 ») ne compte pas ; un code sans le
 * fabricant ni le nom de gamme, au milieu d'autres mots (« Brink Q350 »), non plus ; deux appareils de la gamme
 * nommés : aucun (on ne choisit pas). `bareCode: false` : le code seul ne suffit pas (ligne d'une planche).
 * UNE seule règle pour le moteur, l'interface et les exports. null : aucun appareil de la gamme.
 */
export function ventilationUnitNamedIn(text: string | null | undefined, options: { bareCode?: boolean; codeWithWord?: boolean } = {}): VentilationUnit | null {
  const f = foldName(text ?? '').trim();
  const flat = f.replace(/[^a-z0-9]/g, '');
  if (!flat) return null;
  const bareCode = options.bareCode ?? true;
  // Variante d'un modèle (« ComfoAir Q350 ERV », enthalpique ; « Q350 TR ») : un autre certificat, que le catalogue
  // n'a pas. Ses valeurs ne sont jamais celles du modèle de base : aucun appareil de la gamme (« à saisir »).
  if (/[a-z][\s_-]?\d{3}[\s_-]*(?:erv|tr)(?![a-z0-9])|enthalp/.test(f)) return null;
  const found = VENTILATION_UNITS.filter((u) => {
    if (flat === u.id.replace(/[^a-z0-9]/g, '')) return true;
    const model = foldName(u.model).replace(/[^a-z0-9]/g, '');
    for (let at = flat.indexOf(model); at >= 0; at = flat.indexOf(model, at + 1)) if (!/[0-9]/.test(flat.charAt(at + model.length))) return true;
    // Code du modèle (« q350 ») : avec le fabricant ou le nom de la gamme, ou tout seul.
    const words = foldName(u.model).split(/\s+/);
    const code = /^([a-z]+)(\d+)$/.exec(words[words.length - 1] ?? '');
    if (!code) return false;
    // Un code suivi d'une unité de débit (« Q 450 m3/h ») est un débit, pas ce modèle.
    if (!new RegExp(`(?:^|[^a-z0-9])${code[1]}[\\s_-]?${code[2]}(?![0-9])${NOT_FLOW_AFTER}`).test(f)) return false;
    const range = words.slice(0, -1).join('');
    // `codeWithWord` : l'appelant a vu un mot de ventilation sur la ligne (« VMC Q350 ») et aucun autre fabricant.
    return flat.includes(foldName(u.maker).replace(/[^a-z0-9]/g, '')) || (range !== '' && flat.includes(range)) || (bareCode && flat === `${code[1]}${code[2]}`) || options.codeWithWord === true;
  });
  return found.length === 1 ? found[0]! : null;
}
