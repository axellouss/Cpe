/**
 * Réponses de l'expert « en clair » (FR / DE) : textes communs au guide, au CSV et au dossier imprimable.
 * Ce sont NOS mots, pas les libellés des listes de LuxEeB-Tool.
 */
import type { Lang, Project, ProjectAnswers, ProposedAnswer, Provenance } from '../core/types';
import { t } from '../i18n';
import { cleanText, luxeebNumber, termLabel } from './format';
import { LUXEEB_PROJECT } from './luxeeb-terms';
import './messages';
import { fanPowerText, flowOutOfRange, flowText, recoveryText } from './ventilation-text';

/** Libellé traduit d'une valeur d'énumération ; null si la valeur est absente ; la valeur brute si elle est inconnue. */
export function enumText(lang: Lang, group: string, value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const key = `export.enum.${group}.${value}`;
  const text = t(lang, key);
  return text === key ? String(value) : text;
}

export function yesNoText(lang: Lang, value: boolean | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return t(lang, value ? 'export.common.yes' : 'export.common.no');
}

/** Entier lisible (année, nombre de logements) ; null si absent. */
export function integerText(value: number | null | undefined): string | null {
  return value === null || value === undefined || !Number.isFinite(value) ? null : String(Math.round(value));
}

/** « 12 cm », « aucune isolation ajoutée » (0) ou null (non renseigné). */
export function insulationText(lang: Lang, cm: number | null | undefined): string | null {
  if (cm === null || cm === undefined || !Number.isFinite(cm)) return null;
  if (cm <= 0) return t(lang, 'export.value.noInsulation');
  return t(lang, 'export.value.cm', { value: luxeebNumber(cm, Number.isInteger(cm) ? 0 : 1) });
}

/** Générateur de chauffage en clair, avec l'année de l'installation si elle est connue. */
export function generatorText(lang: Lang, project: Project): string | null {
  const a = project.answers;
  const generator = enumText(lang, 'generator', a.heatGenerator);
  if (generator === null) return null;
  const year = integerText(a.heatGeneratorYear);
  return year === null ? generator : t(lang, 'export.value.generatorYear', { generator, year });
}

/** Provenance d'une réponse du questionnaire (même règle pour l'écran, le dossier, le CSV et le rapport). */
export interface AnswerProvenance {
  from: Provenance;
  confidence?: number;
  source?: string;
}

/**
 * Provenance d'une réponse : « vous » si l'utilisateur l'a donnée ou confirmée ; « lu » (avec sa confiance) si la
 * lecture l'a seulement proposée ; hypothèse (confiance 0) pour une valeur d'usage ou « je ne sais pas ». Plusieurs
 * clés : la plus faible.
 */
export function answerProvenance(answers: ProjectAnswers, ...keys: string[]): AnswerProvenance {
  const hows = keys.map((k) => answers.proposed?.[k]).filter((h): h is ProposedAnswer => h !== undefined);
  if (hows.length === 0) return { from: 'user' };
  const weakest = hows.reduce((x, y) => (y.confidence < x.confidence ? y : x));
  // Hypothèse de construction neuve : toujours une hypothèse, même confirmée par une mention de la planche (sa
  // confiance le dit) — jamais présentée comme lue.
  // Sauf si la planche ÉCRIT la valeur supposée (`read`) : elle est alors lue.
  const assumed = hows.some((h) => h.assumption === 'new-build' && h.read !== true);
  // Absence déduite (« pas de panneaux » faute d'en voir) : rien n'est écrit sur la planche, c'est une hypothèse.
  if (keys.some((k) => inferredAbsence(answers, k))) return { from: 'default', confidence: 0, source: weakest.source };
  // Supposé par l'outil (« je ne sais pas », valeur d'usage) : une hypothèse, jamais une lecture.
  const tool = hows.some((h) => isToolGuess(h));
  // Une proposition de la planche marquée `read` reste une lecture, même de confiance nulle (« je ne sais pas »).
  const read = weakest.confidence > 0 || weakest.read === true;
  return { from: assumed || tool || !read ? 'default' : 'plan', confidence: weakest.confidence, source: weakest.source };
}

/**
 * Vrai pour une proposition SUPPOSÉE par l'outil hors de la règle de construction neuve : réponse « je ne sais
 * pas », valeur d'usage posée avec une réponse (émission d'une pompe à chaleur…). Marquée `tool` ; dans un fichier
 * plus ancien, toute proposition de confiance nulle sans marque de construction neuve (une lecture a toujours une
 * confiance). Ce n'est jamais « proposé par la lecture ».
 */
export function isToolGuess(how: ProposedAnswer | undefined): boolean {
  if (!how || how.assumption === 'new-build') return false;
  if (how.read === true) return false;
  return how.tool === true || !(how.confidence > 0);
}

/** Source d'une hypothèse de l'outil : « Hypothèse de l'outil, non confirmée (…) », sans répéter le début. */
export function toolGuessText(lang: Lang, source: string): string {
  const own = t(lang, 'export.dossier.proposed.toolPrefix');
  return source.trim().startsWith(own) ? source : t(lang, 'export.dossier.proposed.tool', { source });
}

/**
 * Équipements dont la planche ne peut dire que la PRÉSENCE : un « non » seulement proposé (aucun panneau vu, aucune
 * mention) n'est écrit nulle part. Il reste une hypothèse tant que l'utilisateur ne l'a pas confirmé.
 */
const PRESENCE_ONLY: readonly string[] = ['photovoltaic', 'solarThermal'];

/** Vrai pour un « non » d'équipement que la lecture a seulement déduit de l'absence de mention. */
export function inferredAbsence(answers: ProjectAnswers, key: string): boolean {
  return PRESENCE_ONLY.includes(key) && answers.proposed?.[key] !== undefined && (answers as unknown as Record<string, unknown>)[key] === false;
}

/** Une donnée du projet, telle qu'elle figure dans le CSV et le dossier. */
export interface ProjectFact {
  key: string;
  label: string;
  /** Valeur lisible ; chaîne vide si elle n'est pas renseignée. */
  value: string;
  /**
   * 'user' quand l'expert a répondu, 'plan' pour une réponse lue et seulement proposée, 'default' pour une hypothèse
   * (valeur d'usage, « je ne sais pas »), null si rien n'est renseigné.
   */
  from: Provenance | null;
  /**
   * Vrai pour une valeur FIXÉE PAR L'OPTION de LuxEeB-Tool que l'utilisateur a choisie (n50 = 0,6 de l'option
   * « classe A ») : ni lue, ni saisie, ni supposée ; `from` vaut alors 'calc'. À écrire « fixé par l'outil ».
   */
  tool?: boolean;
}

/** Toutes les réponses de l'expert, dans l'ordre de la saisie LuxEeB-Tool (projet, enveloppe, installations). */
export function projectFacts(project: Project, lang: Lang): ProjectFact[] {
  const a = project.answers;
  const P = LUXEEB_PROJECT;
  const facts: ProjectFact[] = [];
  const add = (key: string, label: string, value: string | null, from: Provenance = 'user', ...answerKeys: string[]): void => {
    const text = value === null ? '' : cleanText(value);
    // Une réponse seulement proposée (lue ou supposée) garde sa provenance, comme à l'écran et dans le dossier.
    const how = answerKeys.length > 0 ? answerProvenance(a, ...answerKeys).from : from;
    facts.push({ key, label, value: text, from: text ? how : null });
  };

  add('name', termLabel(lang, P.designation, 'export.tr.designation'), a.projectName, 'user', 'projectName');
  add('street', termLabel(lang, P.street, 'export.tr.street'), a.street, 'user', 'street');
  add('postcode', termLabel(lang, P.postcodeLocality, 'export.tr.postcode'), a.postcode, 'user', 'postcode');
  add('locality', termLabel(lang, P.postcodeLocality, 'export.tr.locality'), a.locality, 'user', 'locality');
  add('buildingType', termLabel(lang, P.buildingType, 'export.tr.buildingType'), enumText(lang, 'buildingType', a.buildingType), 'user', 'buildingType');
  add('dwellings', termLabel(lang, P.dwellings, 'export.tr.dwellings'), integerText(a.dwellings), 'user', 'dwellings');
  add('occasion', termLabel(lang, P.occasion, 'export.tr.occasion'), enumText(lang, 'occasion', a.occasion), 'user', 'occasion');
  add('yearBuilt', termLabel(lang, P.yearBuilt, 'export.tr.yearBuilt'), integerText(a.yearBuilt), 'user', 'yearBuilt');
  add('insulationWalls', t(lang, 'export.label.insulationWalls'), insulationText(lang, a.insulationWallsCm));
  add('insulationRoof', t(lang, 'export.label.insulationRoof'), insulationText(lang, a.insulationRoofCm));
  add('insulationFloor', t(lang, 'export.label.insulationFloor'), insulationText(lang, a.insulationFloorCm));
  add('windowGeneration', t(lang, 'export.label.windowGeneration'), enumText(lang, 'windowGeneration', a.windowGeneration), 'user', 'windowGeneration');
  add('heating', t(lang, 'export.fact.heating'), generatorText(lang, project), 'user', 'heatGenerator');
  add('emission', t(lang, 'export.fact.emission'), enumText(lang, 'emission', a.heatEmission), 'user', 'heatEmission');
  add('hotWater', t(lang, 'export.fact.hotWater'), enumText(lang, 'hotWater', a.hotWater), 'user', 'hotWater');
  add('ventilation', t(lang, 'export.fact.ventilation'), enumText(lang, 'ventilation', a.ventilation), 'user', 'ventilation');
  if (a.ventilation === 'balanced-hr' || a.ventilation === 'exhaust') {
    // Installation mécanique : appareil, débit, rendement, puissance, avec les mêmes noms et écritures que le dossier ;
    // un débit hors de la plage certifiée de l'appareil est dit à côté de l'appareil.
    const out = flowOutOfRange(a, lang);
    const num = (v: number | null | undefined, text: (x: number) => string): string | null => (v === null || v === undefined || !Number.isFinite(v) ? null : text(v));
    const unit = cleanText(a.ventilationUnit ?? '');
    add('ventilationUnit', t(lang, 'export.dossier.proposed.ventilationUnit'), unit ? (out ? `${unit} (${out.text})` : unit) : null, 'user', 'ventilationUnit');
    add('ventilationFlow', t(lang, 'export.dossier.proposed.ventilationFlow'), num(a.ventilationFlow, flowText), 'user', 'ventilationFlow');
    if (a.ventilation === 'balanced-hr') add('heatRecovery', t(lang, 'export.dossier.proposed.heatRecovery'), num(a.heatRecovery, recoveryText), 'user', 'heatRecovery');
    add('fanPower', t(lang, 'export.dossier.proposed.fanPower'), num(a.fanPower, fanPowerText), 'user', 'fanPower');
  }
  if (a.airtightness === 'class-a-with-ventilation') {
    // Option de l'outil : n50 = 0,6 est FIXÉ par LuxEeB-Tool. Option choisie par l'utilisateur : base « outil » (jamais
    // « vous ») ; option seulement proposée (supposée ou lue) : n50 garde la provenance de la proposition, comme le dossier.
    const how = answerProvenance(a, 'airtightness').from;
    const text = cleanText(t(lang, 'export.value.n50ClassA'));
    facts.push(how === 'user' ? { key: 'n50', label: t(lang, 'export.fact.n50'), value: text, from: 'calc', tool: true } : { key: 'n50', label: t(lang, 'export.fact.n50'), value: text, from: how });
  } else if (a.n50 === null || !Number.isFinite(a.n50)) {
    // null = pas de test (contrat) : c'est une hypothèse par défaut tant que l'expert ne l'a pas confirmée.
    add('n50', t(lang, 'export.fact.n50'), t(lang, 'export.value.noTest'), 'default');
  } else {
    add('n50', t(lang, 'export.fact.n50'), `${luxeebNumber(a.n50)} 1/h`);
  }
  add('solarThermal', t(lang, 'export.fact.solarThermal'), yesNoText(lang, a.solarThermal), 'user', 'solarThermal');
  add('photovoltaic', t(lang, 'export.label.photovoltaic'), yesNoText(lang, a.photovoltaic), 'user', 'photovoltaic');
  return facts;
}
