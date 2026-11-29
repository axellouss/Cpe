/**
 * Contenus propres à certaines cartes de doute : chaque phrase interrogative y a son contrôle.
 *  - matériaux : tableau compact des couches par paroi, matériau (liste de la bibliothèque) et λ modifiables, U qui suit ;
 *  - menuiseries : Ug, Uf, g, cadre et U des portes ;
 *  - ventilation : type, étanchéité à l'air, valeurs de l'appareil ; en construction neuve, l'appareil se choisit dans
 *    la gamme proposée par défaut (engine/ventilation), présélectionné d'après le débit du logement, ou « autre » ;
 *  - chauffage : générateur, émission, températures, eau chaude, ballon ;
 *  - surfaces sans étiquette : une case par niveau ;
 *  - convention des hauteurs de baies : cote du plan et hauteur vue en façade, baie par baie.
 * Le contenu rend sa réponse à la carte par `onPending` : la valeur pour le moteur, et ce qu'il faut changer en détail
 * dans le projet (appliqué dans le même pas d'annulation).
 */
import { useEffect, useMemo, useState } from 'react';
import type { MaterialKey } from '../../../../core/reading';
import type { Airtightness } from '../../../../core/cpe';
import type { HeatEmission, HotWater, Project, ProjectAnswers } from '../../../../core/types';
import { AIR_VOLUME_HEIGHT, applyDoubtAnswer, deniesFloorHeating, designAirFlow, DOUBT_CONFIRM, DOUBT_UNKNOWN, MATERIAL_LIBRARY, pickVentilationUnit, VENTILATION_UNITS, isClearedByUser, ventilationRangeWarning, ventilationUnitByName, ventilationUnitName } from '../../../../engine';
import type { Doubt, DoubtAnswerContext, HeatingCardAnswer, VentilationCardAnswer, VentilationUnit, WindowsCardAnswer } from '../../../../engine';
import { formatNumber } from '../../../../i18n';
import { choicesOf, ventilationUnitOf } from '../../auto';
import type { Trust } from '../../auto';
import { derive } from '../../compute';
import '../../messages-cards';
import { thicknessCm } from '../../numbers';
import { selectProject, selectProjectDocuments, selectReading, useShell } from '../../store';
import { useT } from '../common';
import { answerTrust, applyBayHeights, applyLayerEdits, clearOwnAnswers, guessedBays, layerKey, materialChoices, materialWalls, parseDecimal, validBayHeight, WINDOW_BOUNDS, windowValues, withUserAnswers } from './edits';
import type { GuessedBay, LayerEdits, WindowValues } from './edits';

export interface Pending {
  value: string;
  edit?: (project: Project) => Project;
  ok: boolean;
  /**
   * Carte de ventilation (réponse « double flux ») : ce que l'utilisateur a fait de chaque champ, transmis tel quel au
   * moteur (applyDoubtAnswer, contexte `ventilation`) : clé absente = non touché, null = vidé, valeur = saisie.
   */
  ventilation?: VentilationCardAnswer;
  /** Carte du chauffage : même contrat (contexte `heating` du moteur) pour émission, températures, eau chaude, ballon. */
  heating?: HeatingCardAnswer;
  /** Carte des menuiseries : même contrat (contexte `windows` du moteur) pour Ug, Uf, g, cadre et U des portes. */
  windows?: WindowsCardAnswer;
}

/** Ce que la carte transmet au moteur avec sa réponse (contextes champ par champ), pris d'une réponse en attente. */
export function cardContext(p: Pick<Pending, 'ventilation' | 'heating' | 'windows'>): CardContext | undefined {
  const out: CardContext = {};
  if (p.ventilation) out.ventilation = p.ventilation;
  if (p.heating) out.heating = p.heating;
  if (p.windows) out.windows = p.windows;
  return Object.keys(out).length > 0 ? out : undefined;
}

export type CardContext = Pick<DoubtAnswerContext, 'ventilation' | 'heating' | 'windows'>;

/** Étiquette d'une valeur de la carte : lu (sur la planche), vous, hypothèse (supposée par l'outil), à saisir. */
type CardTrust = Exclude<Trust, 'crossChecked'>;
const asCardTrust = (t: Trust): CardTrust => (t === 'crossChecked' ? 'read' : t);

function TrustTag({ trust, field, also = [] }: { trust: Trust; field: string; also?: readonly Trust[] }) {
  const tr = useT();
  const t = asCardTrust(trust);
  // Base mixte (une valeur lue sur un type de fenêtre, supposée sur un autre) : toutes les bases, « lu + hypothèse ».
  const others = [...new Set(also.map(asCardTrust))].filter((x) => x !== t);
  const bases = [t, ...others];
  return (
    <span
      className={`trust trust--${t} card-trust`}
      title={bases.map((b) => tr(`cards.trust.${b}.title`)).join(' · ')}
      data-testid="card-trust"
      data-field={field}
      data-trust={t}
      data-also={others.length > 0 ? others.join(' ') : undefined}
    >
      {bases.map((b) => tr(`cards.trust.${b}`)).join(' + ')}
    </span>
  );
}

/** Nombre saisi : null = vide, 'bad' = pas un nombre ou hors de ]0 ; max] (]0 ; max[ si `strict`). */
function bounded(text: string, max: number, strict = false): number | null | 'bad' {
  if (text.trim() === '') return null;
  const n = parseDecimal(text);
  return n !== null && n > 0 && (strict ? n < max : n <= max) ? n : 'bad';
}

export interface BodyProps {
  doubt: Doubt;
  onPending: (p: Pending) => void;
}

/** Cartes qui ont un contenu propre (les autres : choix ou saisie). */
export function hasOwnBody(d: Doubt): boolean {
  if (d.id === 'materials' || d.id === 'windows' || d.id === 'ventilation' || d.id === 'heating') return true;
  if (d.id === 'an-unlabelled' && (d.parts?.length ?? 0) > 1) return true;
  // Hauteurs de baies : la convention plan / façade, ou la saisie des hauteurs non écrites (jamais « Valider » à vide).
  if (d.id === 'opening-heights') return true;
  return false;
}

export function CardBody(props: BodyProps) {
  switch (props.doubt.id) {
    case 'materials':
      return <MaterialsBody {...props} />;
    case 'windows':
      return <WindowsBody {...props} />;
    case 'ventilation':
      return <VentilationBody {...props} />;
    case 'heating':
      return <HeatingBody {...props} />;
    case 'an-unlabelled':
      return <PartsBody {...props} />;
    case 'opening-heights':
      return props.doubt.options.some((o) => o.value === 'elevation') ? <HeightsBody {...props} /> : <BayHeightsBody {...props} />;
    default:
      return null;
  }
}

const fmt = (v: number | null, digits: number): string => (v === null ? '' : formatNumber(v, digits));

// ───────────────────────────── Matériaux ─────────────────────────────

function MaterialsBody({ onPending }: BodyProps) {
  const tr = useT();
  const lang = useShell((s) => s.lang);
  const project = useShell(selectProject);
  const derived = derive(project, lang).sheets;
  const [edits, setEdits] = useState<LayerEdits>({});
  /** Textes des λ en cours de frappe, par couche. */
  const [texts, setTexts] = useState<Record<string, string>>({});
  // Ordre FIGÉ à l'ouverture de la carte (douteuses et manquantes en tête) : la paroi en cours de saisie ne change
  // pas de place quand sa couche cesse d'être douteuse.
  const [order] = useState(() => materialWalls(project, derived, {}, lang).map((w) => w.id));
  const walls = useMemo(() => {
    const rank = (id: string): number => {
      const i = order.indexOf(id);
      return i < 0 ? order.length : i;
    };
    return materialWalls(project, derived, edits, lang)
      .map((w, i) => ({ w, i }))
      .sort((a, b) => rank(a.w.id) - rank(b.w.id) || a.i - b.i)
      .map((x) => x.w);
  }, [project, derived, edits, lang, order]);
  const choices = useMemo(() => materialChoices(lang), [lang]);
  const bad = Object.entries(texts).some(([, v]) => v.trim() !== '' && parseDecimal(v) === null);

  useEffect(() => {
    onPending({ value: DOUBT_CONFIRM, edit: (p) => applyLayerEdits(p, edits, lang), ok: !bad });
  }, [edits, bad, lang, onPending]);

  const setEdit = (key: string, patch: LayerEdits[string]): void => setEdits((e) => ({ ...e, [key]: { ...e[key], ...patch } }));

  if (walls.length === 0) return <p className="dcard__info">{tr('shell.doubt.materials.none')}</p>;
  return (
    <div className="mats" data-testid="materials-table">
      {walls.map((w) => (
        <section key={w.id} className={`mats__wall ${w.missing ? 'is-missing' : w.doubtful ? 'is-doubtful' : ''}`} data-testid="materials-wall" data-wall={w.id}>
          <h3 className="mats__name">
            <span>{w.name}</span>
            <span className="mats__u" data-testid="materials-u">
              {w.u !== null ? `U ${formatNumber(w.u, 3)}` : w.missing ? '' : tr('shell.doubt.materials.uMissing')}
            </span>
          </h3>
          {w.missing ? (
            <p className="mats__missing">{tr('shell.doubt.materials.missing')}</p>
          ) : (
            <table className="mats__table">
              <thead>
                <tr>
                  <th scope="col">{tr('shell.doubt.materials.col.layer')}</th>
                  <th scope="col" className="num">{tr('shell.doubt.materials.col.cm')}</th>
                  <th scope="col">{tr('shell.doubt.materials.col.material')}</th>
                  <th scope="col" className="num">λ</th>
                </tr>
              </thead>
              <tbody>
                {w.rows.map((r) => {
                  const key = layerKey(r.constructionId, r.index);
                  const text = texts[key] ?? fmt(r.lambda, 3);
                  const invalid = text.trim() !== '' && parseDecimal(text) === null;
                  return (
                    <tr key={key} className={r.doubt || r.lambda === null ? 'is-doubtful' : ''} data-testid="materials-row">
                      <td>
                        <span className="mats__label">{r.label}</span>
                        {r.doubt ? <span className="mats__doubt">{r.doubt}</span> : r.lambda === null ? <span className="mats__doubt">{tr('shell.doubt.materials.noLambda')}</span> : null}
                      </td>
                      <td className="num">{r.thicknessCm === null ? '?' : thicknessCm(r.thicknessCm)}</td>
                      <td>
                        <select
                          className="input input--small"
                          value={r.material ?? ''}
                          aria-label={tr('shell.doubt.materials.pick', { layer: r.label })}
                          onChange={(e) => {
                            const material = e.target.value as MaterialKey;
                            setTexts((t) => {
                              const { [key]: _drop, ...rest } = t;
                              return rest;
                            });
                            setEdits((ed) => ({ ...ed, [key]: { material } }));
                          }}
                          data-testid="materials-pick"
                        >
                          {r.material === null ? <option value="">{tr('shell.doubt.materials.unknown')}</option> : null}
                          {choices.map((c) => (
                            <option key={c.key} value={c.key}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="num">
                        <input
                          className="input input--small input--num"
                          inputMode="decimal"
                          value={text}
                          placeholder="?"
                          aria-label={tr('shell.doubt.materials.lambda', { layer: r.label })}
                          aria-invalid={invalid}
                          onChange={(e) => {
                            const v = e.target.value;
                            setTexts((t) => ({ ...t, [key]: v }));
                            const n = parseDecimal(v);
                            if (v.trim() === '') setEdit(key, { lambda: null });
                            else if (n !== null && n > 0 && n < 10) setEdit(key, { lambda: n });
                          }}
                          data-testid="materials-lambda"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      ))}
      <p className="dcard__info">{tr('shell.doubt.materials.note')}</p>
    </div>
  );
}

// ───────────────────────────── Menuiseries ─────────────────────────────

/**
 * Ug, Uf, g, cadre et U des portes. Chaque valeur montre son étiquette (lu, hypothèse, vous, à saisir) ; seule une
 * valeur CHANGÉE par l'utilisateur est envoyée (saisie : « vous » ; vidée : à saisir, le Uw n'est plus calculé avec
 * l'ancienne valeur). Planche qui contredit le triple vitrage : rien n'est prérempli pour Ug et g (le moteur ne les
 * suppose pas), un Ug écrit sur la planche est prérempli et étiqueté « lu ».
 */
function WindowsBody({ doubt, onPending }: BodyProps) {
  const tr = useT();
  const project = useShell(selectProject);
  // Valeurs figées à l'ouverture de la carte : ce qui est changé se compare à elles.
  const [start] = useState(() => windowValues(project));
  const [initial] = useState<Record<keyof WindowValues, string>>(() => ({ ug: fmt(start.values.ug, 2), uf: fmt(start.values.uf, 2), g: fmt(start.values.g, 2), frame: fmt(start.values.frame, 3) }));
  const [initialDoors] = useState<Record<string, string>>(() => Object.fromEntries(start.doors.map((d) => [d.id, fmt(d.u, 2)])));
  const [vals, setVals] = useState<Record<keyof WindowValues, string>>(initial);
  const [doors, setDoors] = useState<Record<string, string>>(initialDoors);
  const read = (v: string, max: number): number | null | 'bad' => bounded(v, max);
  const changed = (k: keyof WindowValues): boolean => vals[k].trim() !== initial[k].trim();
  const doorChanged = (id: string): boolean => (doors[id] ?? '').trim() !== (initialDoors[id] ?? '').trim();
  const badKeys = (['ug', 'uf', 'g', 'frame'] as const).filter((k) => changed(k) && read(vals[k], WINDOW_BOUNDS[k]) === 'bad');
  const badDoors = start.doors.filter((d) => doorChanged(d.id) && read(doors[d.id] ?? '', WINDOW_BOUNDS.door) === 'bad').map((d) => d.id);
  const bad = badKeys.length > 0 || badDoors.length > 0;
  // Ce qui part : seulement les champs changés (undefined = non touché).
  const sent = useMemo(() => {
    const values: Partial<WindowValues> = {};
    for (const k of ['ug', 'uf', 'g', 'frame'] as const) {
      if (vals[k].trim() === initial[k].trim()) continue;
      const p = bounded(vals[k], WINDOW_BOUNDS[k]);
      if (p !== 'bad') values[k] = p;
    }
    const doorU: Record<string, number | null> = {};
    for (const [id, v] of Object.entries(doors)) {
      if (v.trim() === (initialDoors[id] ?? '').trim()) continue;
      const p = bounded(v, WINDOW_BOUNDS.door);
      if (p !== 'bad') doorU[id] = p;
    }
    return JSON.stringify({ values, doorU });
  }, [vals, doors, initial, initialDoors]);

  useEffect(() => {
    const { values, doorU } = JSON.parse(sent) as { values: Partial<WindowValues>; doorU: Record<string, number | null> };
    onPending({ value: DOUBT_CONFIRM, ok: !bad, windows: { ...values, doors: doorU } });
  }, [sent, bad, onPending]);

  const trustOf = (k: keyof WindowValues): Trust => (changed(k) ? (vals[k].trim() === '' ? 'missing' : 'user') : vals[k].trim() === '' ? 'missing' : start.trusts[k]);
  const anyEmpty = (['ug', 'uf', 'g'] as const).some((k) => vals[k].trim() === '');
  const contradicted = doubt.contradiction !== undefined && doubt.contradiction !== null && doubt.contradiction !== '';

  const field = (k: keyof WindowValues, label: string, unit: string) => (
    <label className="kv" key={k}>
      <span className="kv__label">
        {label} <TrustTag trust={trustOf(k)} field={`windows-${k}`} also={changed(k) ? [] : start.also[k]} />
      </span>
      <span className="kv__input">
        <input className="input input--small input--num" inputMode="decimal" value={vals[k]} placeholder="?" aria-invalid={badKeys.includes(k)} onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} data-testid={`windows-${k}`} />
        <span className="kv__unit">{unit}</span>
      </span>
      {badKeys.includes(k) ? (
        <span className="kv__error" data-testid={`windows-${k}-invalid`}>
          {tr(`cards.windows.invalid.${k}`)}
        </span>
      ) : null}
    </label>
  );

  return (
    <div className="kvs" data-testid="windows-values">
      <p className="dcard__info">{tr('shell.doubt.windows.lead', { count: start.types })}</p>
      {contradicted ? (
        <p className="dcard__info" data-testid="windows-contradicted">
          {tr('cards.windows.contradicted')}
        </p>
      ) : null}
      <div className="kvs__grid">
        {field('ug', 'Ug', 'W/(m²K)')}
        {field('uf', 'Uf', 'W/(m²K)')}
        {field('g', 'g', '')}
        {/* Types sans géométrie (parcours guidé) : aucune largeur de cadre n'y est gardée ; le champ n'est pas offert. */}
        {start.frameable ? field('frame', tr('shell.doubt.windows.frame'), 'm') : null}
      </div>
      {start.doors.length > 0 ? (
        <div className="kvs__grid">
          {start.doors.map((d) => {
            const text = doors[d.id] ?? '';
            const trust: Trust = text.trim() === '' ? 'missing' : doorChanged(d.id) ? 'user' : d.trust;
            return (
              <label className="kv" key={d.id}>
                <span className="kv__label">
                  {tr('shell.doubt.windows.door', { name: d.name })} <TrustTag trust={trust} field={`door-${d.id}`} />
                </span>
                <span className="kv__input">
                  <input className="input input--small input--num" inputMode="decimal" value={text} placeholder="?" aria-invalid={badDoors.includes(d.id)} onChange={(e) => setDoors((v) => ({ ...v, [d.id]: e.target.value }))} data-testid="windows-door" />
                  <span className="kv__unit">W/(m²K)</span>
                </span>
                {badDoors.includes(d.id) ? (
                  <span className="kv__error" data-testid="windows-door-invalid">
                    {tr('cards.windows.invalid.door')}
                  </span>
                ) : null}
              </label>
            );
          })}
        </div>
      ) : null}
      {anyEmpty ? (
        <p className="dcard__info" data-testid="windows-empty">
          {tr('cards.windows.empty')}
        </p>
      ) : null}
      <p className="dcard__info">{tr('shell.doubt.windows.note')}</p>
    </div>
  );
}

// ───────────────────────────── Choix communs ─────────────────────────────

function Radios<T extends string>({ name, legend, options, value, onChange, proposed, trust }: { name: string; legend: string; options: { value: T; label: string }[]; value: T | null; onChange: (v: T) => void; proposed?: T | null; trust?: Trust }) {
  const tr = useT();
  return (
    <fieldset className="dcard__choices dcard__choices--compact">
      <legend className="dcard__legend">
        {legend}
        {trust ? (
          <>
            {' '}
            <TrustTag trust={trust} field={name} />
          </>
        ) : null}
      </legend>
      {options.map((o) => (
        <label key={o.value} className={`dchoice ${value === o.value ? 'is-selected' : ''}`} data-testid="doubt-choice" data-value={o.value} data-group={name}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span className="dchoice__label">{o.label}</span>
          {proposed === o.value ? <span className="pill pill--proposed">{tr('shell.doubt.proposed')}</span> : null}
        </label>
      ))}
    </fieldset>
  );
}

// ───────────────────────────── Ventilation ─────────────────────────────

type Tight = Airtightness | 'later';

/** Bornes des valeurs de l'appareil saisies sur la carte (au-delà : saisie refusée, jamais retenue). */
const FLOW_MAX = 5000;
const RECOVERY_MAX = 100;
/** Rendement saisi en % : en dessous, c'est une fraction tapée par erreur (« 0,88 » pour 88 %). */
const RECOVERY_MIN = 1;
const POWER_MAX = 3;
const N50_MAX = 20;

/** Source des valeurs d'un appareil, dans la langue de l'interface. */
function unitSource(unit: VentilationUnit, tr: (key: string, params?: Record<string, string | number>) => string): string {
  if (/^certificat Passive House Institute/i.test(unit.source)) {
    const date = /\d{2}\.\d{2}\.\d{4}/.exec(unit.source)?.[0] ?? '';
    return tr('shell.vent.source.phi', { date });
  }
  return unit.source;
}

/**
 * Un champ de la carte de ventilation : 'keep' = non touché (rien n'est envoyé : une hypothèse reste une hypothèse,
 * le débit suit An, rendement et puissance suivent l'appareil) ; 'reset' = une valeur à vous rendue à l'outil (vidée
 * avant la réponse, le moteur repose l'hypothèse) ; 'typed' = saisi (vide = vidé, « à saisir »).
 */
type NumField = { mode: 'keep' } | { mode: 'reset' } | { mode: 'typed'; text: string };
const KEEP: NumField = { mode: 'keep' };
type VentNum = 'ventilationFlow' | 'heatRecovery' | 'fanPower';

/**
 * Ventilation. En construction neuve, l'appareil se choisit dans la gamme proposée par défaut ou « Autre appareil ».
 * La carte n'envoie au moteur QUE ce que l'utilisateur a changé (contrat de applyDoubtAnswer, contexte
 * `ventilation`) ; ce qu'elle affiche est ce que le moteur retiendra (même calcul, fait à l'avance), chaque valeur
 * avec son étiquette : un champ vide reste vide, à saisir dans LuxEeB-Tool, jamais rempli par l'outil.
 */
function VentilationBody({ doubt, onPending }: BodyProps) {
  const tr = useT();
  const lang = useShell((s) => s.lang);
  const project = useShell(selectProject);
  const { reading } = useShell(selectReading);
  const documents = useShell(selectProjectDocuments);
  const sheets = useMemo(() => documents.flatMap((d) => d.doc.sheets), [documents]);
  const a = project.answers;
  const choices = choicesOf(doubt);
  const [kind, setKind] = useState<string | null>(a.ventilation ?? doubt.proposal?.value ?? null);
  // Gamme proposée par défaut (engine/ventilation) : construction neuve seulement ; un bâtiment existant garde sa carte.
  const withRange = doubt.assumed === true || a.occasion === 'new';
  const an = derive(project, lang).sheets?.totals.an ?? 0;
  const design = designAirFlow(an);
  const [unitPick, setUnitPick] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  // Un champ déjà vidé par l'utilisateur reste vide : le moteur en garde la marque durable (clearedByUser) et ne le
  // remplit plus ; la carte n'a rien à renvoyer pour cela.
  const [nums, setNums] = useState<Record<VentNum, NumField>>({ ventilationFlow: KEEP, heatRecovery: KEEP, fanPower: KEEP });
  const [tightPick, setTightPick] = useState<Tight | null>(null);
  const [n50Text, setN50Text] = useState<string | null>(null);
  const balanced = kind === 'balanced-hr';

  // Lecture des saisies.
  const flowMax = withRange ? FLOW_MAX : Number.POSITIVE_INFINITY;
  const readNum = (k: VentNum, text: string): number | null | 'bad' => {
    if (k === 'ventilationFlow') return bounded(text, flowMax);
    if (k === 'heatRecovery') {
      const v = bounded(text, RECOVERY_MAX, true);
      // Saisi en % : « 0,88 » est une fraction tapée par erreur (0,88 % n'existe pas) : refusé, « en %, par exemple 88 ».
      if (typeof v === 'number' && v < RECOVERY_MIN) return 'bad';
      return typeof v === 'number' ? Math.round(v * 10) / 1000 : v;
    }
    return bounded(text, POWER_MAX);
  };
  const typed = (k: VentNum): number | null | 'bad' | undefined => {
    const f = nums[k];
    return f.mode === 'typed' ? readNum(k, f.text) : undefined;
  };
  const storedUnit = ventilationUnitOf(a.ventilationUnit);
  const storedFree = !storedUnit && (a.ventilationUnit ?? '').trim() !== '';
  const nameText = name ?? (storedFree ? (a.ventilationUnit ?? '').trim() : '');
  const n50v = n50Text === null ? undefined : bounded(n50Text, N50_MAX);

  // Réponse au moteur : seulement ce qui a changé.
  const plan = useMemo(() => {
    const answer: VentilationCardAnswer = {};
    const resets: VentNum[] = [];
    const tightPatch: Partial<ProjectAnswers> = {};
    let bad = false;
    if (withRange && unitPick !== null) {
      const u = ventilationUnitByName(unitPick);
      answer.ventilationUnit = u ? ventilationUnitName(u) : nameText.trim();
    } else if (withRange && name !== null && storedFree) answer.ventilationUnit = nameText.trim();
    for (const k of ['ventilationFlow', 'heatRecovery', 'fanPower'] as const) {
      const f = nums[k];
      if (f.mode === 'reset') resets.push(k);
      if (f.mode !== 'typed') continue;
      const v = readNum(k, f.text);
      if (v === 'bad') bad = true;
      else answer[k] = v;
    }
    if (tightPick !== null) {
      const t = tightPick === 'later' ? null : tightPick;
      answer.airtightness = t;
      tightPatch.airtightness = t;
      if (tightPick !== 'measured' && a.n50 !== null) {
        answer.n50 = null;
        tightPatch.n50 = null;
      }
    }
    if (n50v !== undefined) {
      if (n50v === 'bad') bad = true;
      else if ((tightPick ?? a.airtightness) === 'measured') {
        answer.n50 = n50v;
        tightPatch.n50 = n50v;
      }
    }
    return { answer, resets, tightPatch, bad };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withRange, unitPick, name, nameText, storedFree, nums, tightPick, n50v, a.n50, a.airtightness, flowMax]);
  const planKey = JSON.stringify(plan);

  // Ce que le moteur retiendra : le même calcul que l'enregistrement, fait à l'avance (rien d'autre n'est affiché).
  const preview = useMemo(() => {
    if (!balanced) return null;
    const p = JSON.parse(planKey) as typeof plan;
    try {
      return applyDoubtAnswer(clearOwnAnswers(project, p.resets), doubt, 'balanced-hr', lang, { reading, sheets, ventilation: p.answer }).answers;
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balanced, planKey, project, doubt, lang, reading, sheets]);
  const pa = preview ?? a;

  // Appareil affiché : celui choisi, sinon celui que le moteur retient (rien si l'appareil est vidé, '').
  const shownUnit: string | null = unitPick ?? (ventilationUnitOf(pa.ventilationUnit)?.id ?? ((pa.ventilationUnit ?? '').trim() !== '' ? 'other' : null));
  const unit = ventilationUnitByName(shownUnit);
  const shownName = unitPick === 'other' ? nameText : unitPick === null && shownUnit === 'other' ? (pa.ventilationUnit ?? '').trim() : '';
  const nameMissing = balanced && withRange && shownUnit === 'other' && shownName.trim() === '';
  const tight: Tight = tightPick ?? pa.airtightness ?? 'later';
  const n50Shown = n50Text ?? (pa.n50 !== null && pa.n50 !== undefined ? formatNumber(pa.n50, 2) : '');
  const n50Missing = tight === 'measured' && (n50Text === null ? pa.n50 === null || pa.n50 === undefined : n50v === null);
  const bad = (balanced && plan.bad) || n50v === 'bad' || nameMissing || n50Missing;

  useEffect(() => {
    const p = JSON.parse(planKey) as typeof plan;
    if (kind === 'balanced-hr') onPending({ value: kind, edit: (pr) => clearOwnAnswers(pr, p.resets), ok: !bad, ventilation: p.answer });
    // Réponse champ par champ (contexte vide) : un système lu ou supposé, validé sans changement, garde sa base.
    else onPending({ value: kind ?? '', edit: (pr) => withUserAnswers(pr, p.tightPatch), ok: kind !== null && !bad, ventilation: {} });
  }, [kind, planKey, bad, onPending]);

  /** Valeur affichée d'un champ, et son étiquette. */
  const shown = (k: VentNum): { text: string; trust: Trust; state: number | null | 'bad' | undefined } => {
    const f = nums[k];
    if (f.mode === 'typed') return { text: f.text, trust: f.text.trim() === '' ? 'missing' : 'user', state: typed(k) };
    const v = pa[k];
    const text = v === null || v === undefined ? '' : k === 'heatRecovery' ? formatNumber(v * 100, 0) : formatNumber(v, k === 'fanPower' ? 2 : 0);
    return { text, trust: answerTrust(pa, k), state: undefined };
  };
  const setText = (k: VentNum, text: string): void => setNums((n) => ({ ...n, [k]: { mode: 'typed', text } }));
  /** Rend un champ à l'outil : une valeur à vous est vidée avant la réponse, le moteur repose l'hypothèse. */
  const giveBack = (k: VentNum): NumField => (answerTrust(a, k) === 'user' ? { mode: 'reset' } : KEEP);

  const pick = (id: string): void => {
    setUnitPick(id);
    if (id !== 'other') setName(null);
    // Un autre appareil : rendement et puissance ne sont plus ceux de l'appareil d'avant. Appareil de la gamme : ceux
    // de son certificat (hypothèse) ; autre appareil : vides, à saisir (jamais les valeurs de la gamme).
    setNums((n) => ({ ...n, heatRecovery: giveBack('heatRecovery'), fanPower: giveBack('fanPower') }));
  };
  const range = (u: VentilationUnit): string => tr('shell.vent.unit.range', { min: formatNumber(u.minFlow, 0), max: formatNumber(u.maxFlow, 0) });
  const flow = shown('ventilationFlow');
  const flowNow = typeof flow.state === 'number' ? flow.state : flow.state === undefined ? (pa.ventilationFlow ?? null) : null;
  const proposedUnit = pickVentilationUnit(flowNow ?? design);
  const beyond = flowNow !== null && flowNow > 0 && pickVentilationUnit(flowNow) === null && shownUnit !== 'other';
  const warning = preview && !plan.bad ? ventilationRangeWarning(preview, lang) : null;
  const gap = withRange && design > 0 && flowNow !== null && flow.trust === 'user' && Math.round(flowNow) !== design ? flowNow - design : 0;

  const field = (k: VentNum, key: 'flow' | 'recovery' | 'power', label: string, unitText: string) => {
    const s = shown(k);
    return (
      <label className="kv" key={key}>
        <span className="kv__label">
          {label} <TrustTag trust={s.trust} field={`vent-${key}`} />
        </span>
        <span className="kv__input">
          <input className="input input--small input--num" inputMode="decimal" value={s.text} placeholder="?" aria-invalid={s.state === 'bad'} onChange={(e) => setText(k, e.target.value)} data-testid={`vent-${key}`} />
          <span className="kv__unit">{unitText}</span>
        </span>
        {s.state === 'bad' ? (
          <span className="kv__error" data-testid={`vent-${key}-invalid`}>
            {tr(key === 'recovery' ? 'cards.vent.invalid.recovery' : `shell.vent.invalid.${key}`)}
          </span>
        ) : s.text.trim() === '' ? (
          <span className="vent__source" data-testid={`vent-${key}-empty`}>
            {tr('cards.vent.empty')}
          </span>
        ) : null}
      </label>
    );
  };

  return (
    <div className="dcard__sub">
      <Radios name="vent-kind" legend={tr('shell.doubt.vent.kind')} options={choices} value={kind} onChange={setKind} proposed={doubt.proposal?.value ?? null} />
      {balanced && withRange ? (
        <>
          <p className="dcard__info vent__design" data-testid="vent-design">
            {design > 0 ? (
              <>
                <strong>{tr('shell.vent.design', { flow: formatNumber(design, 0) })}</strong>
                <span className="vent__rule">{tr('shell.vent.design.rule', { volume: formatNumber(an * AIR_VOLUME_HEIGHT, 0), an: formatNumber(an, 1) })}</span>
              </>
            ) : (
              tr('shell.vent.design.none')
            )}
          </p>
          <fieldset className="dcard__choices dcard__choices--compact" data-testid="vent-units">
            <legend className="dcard__legend">
              {tr('shell.vent.unit.legend')} <TrustTag trust={unitPick !== null ? 'user' : answerTrust(pa, 'ventilationUnit')} field="vent-unit" />
            </legend>
            {VENTILATION_UNITS.map((u) => (
              <label key={u.id} className={`dchoice ${shownUnit === u.id ? 'is-selected' : ''}`} data-testid="vent-unit" data-value={u.id}>
                <input type="radio" name="vent-unit" value={u.id} checked={shownUnit === u.id} onChange={() => pick(u.id)} />
                <span className="dchoice__label">
                  {ventilationUnitName(u)}
                  <span className="dchoice__sub">{tr('shell.vent.unit.line', { range: range(u), recovery: formatNumber(u.heatRecovery * 100, 0), power: formatNumber(u.specificPower, 2) })}</span>
                </span>
                {proposedUnit?.id === u.id ? <span className="pill pill--proposed">{tr('shell.doubt.proposed')}</span> : null}
              </label>
            ))}
            <label className={`dchoice ${shownUnit === 'other' ? 'is-selected' : ''}`} data-testid="vent-unit" data-value="other">
              <input type="radio" name="vent-unit" value="other" checked={shownUnit === 'other'} onChange={() => pick('other')} />
              <span className="dchoice__label">
                {tr('shell.vent.unit.other')}
                <span className="dchoice__sub">{tr('shell.vent.unit.otherSub')}</span>
              </span>
            </label>
          </fieldset>
          {shownUnit === null && isClearedByUser(pa, 'ventilationUnit') ? (
            <p className="dcard__info" data-testid="vent-unit-empty">
              {tr('cards.vent.unitEmpty')}
            </p>
          ) : null}
          {shownUnit === 'other' ? (
            <label className="kv kv--wide">
              <span className="kv__label">{tr('shell.vent.unit.otherName')}</span>
              <span className="kv__input">
                <input
                  className="input input--small"
                  value={shownName}
                  aria-invalid={nameMissing}
                  onChange={(e) => {
                    setName(e.target.value);
                    setUnitPick('other');
                  }}
                  data-testid="vent-name"
                />
              </span>
              {nameMissing ? (
                <span className="kv__error" data-testid="vent-name-invalid">
                  {tr('shell.vent.invalid.name')}
                </span>
              ) : null}
            </label>
          ) : null}
        </>
      ) : null}
      {balanced ? (
        <div className="kvs__grid">
          {field('ventilationFlow', 'flow', tr('shell.doubt.vent.flow'), 'm³/h')}
          {field('heatRecovery', 'recovery', tr('shell.doubt.vent.recovery'), '%')}
          {field('fanPower', 'power', tr('shell.doubt.vent.power'), 'W/(m³/h)')}
        </div>
      ) : null}
      {balanced && withRange && gap !== 0 ? (
        <p className="dcard__info dcard__warn" data-testid="vent-flow-gap" data-gap={Math.round(gap)}>
          <span>{tr(gap < 0 ? 'cards.vent.flowGap.below' : 'cards.vent.flowGap.above', { flow: formatNumber(flowNow ?? 0, 0), gap: formatNumber(Math.abs(gap), 0), design: formatNumber(design, 0) })}</span>{' '}
          <button type="button" className="link-btn" onClick={() => setNums((n) => ({ ...n, ventilationFlow: giveBack('ventilationFlow') }))} data-testid="vent-flow-reset">
            {tr('cards.vent.flowReset')}
          </button>
        </p>
      ) : balanced && withRange && design > 0 && flow.trust === 'assumption' ? (
        <p className="vent__source" data-testid="vent-flow-follows">
          {tr('cards.vent.flowFollows')}
        </p>
      ) : null}
      {balanced && withRange && shownUnit === 'other' && (shown('heatRecovery').text.trim() === '' || shown('fanPower').text.trim() === '') ? (
        <p className="dcard__info" data-testid="vent-other-empty">
          {tr('cards.vent.otherEmpty')}
        </p>
      ) : null}
      {balanced && withRange && beyond ? (
        <p className="dcard__info dcard__warn" data-testid="vent-beyond">
          {tr('shell.vent.beyond')}
        </p>
      ) : null}
      {balanced && withRange && warning ? (
        <p className="dcard__info dcard__warn" data-testid="vent-out-of-range" data-range={warning.range}>
          {tr('shell.vent.outOfRange', { range: range(warning.unit) })} {tr(`cards.vent.range.${warning.range}`, { flow: formatNumber(warning.flow, 0), min: formatNumber(warning.unit.minFlow, 0), max: formatNumber(warning.unit.maxFlow, 0) })}
        </p>
      ) : null}
      {balanced && withRange && unit ? (
        <p className="vent__source" data-testid="vent-source">
          {tr('shell.vent.source', { source: unitSource(unit, tr) })}
        </p>
      ) : null}
      <Radios<Tight>
        name="vent-tight"
        legend={tr('shell.doubt.vent.tight')}
        options={[
          { value: 'class-a-with-ventilation', label: tr('shell.doubt.vent.tight.classA') },
          { value: 'measured', label: tr('shell.doubt.vent.tight.measured') },
          { value: 'later', label: tr('shell.doubt.later') },
        ]}
        value={tight}
        onChange={setTightPick}
        trust={tightPick !== null ? (tightPick === 'later' ? 'missing' : 'user') : answerTrust(pa, 'airtightness')}
      />
      {tight === 'measured' ? (
        <label className="kv">
          <span className="kv__label">n50</span>
          <span className="kv__input">
            <input className="input input--small input--num" inputMode="decimal" value={n50Shown} onChange={(e) => setN50Text(e.target.value)} aria-invalid={n50v === 'bad' || n50Missing} data-testid="vent-n50" />
            <span className="kv__unit">1/h</span>
          </span>
          {n50v === 'bad' ? (
            <span className="kv__error" data-testid="vent-n50-invalid">
              {tr('cards.vent.invalid.n50')}
            </span>
          ) : null}
        </label>
      ) : null}
    </div>
  );
}

// ───────────────────────────── Chauffage et eau chaude ─────────────────────────────

const EMISSIONS: readonly HeatEmission[] = ['floor-heating', 'radiators', 'mixed', 'air'];
const HOT_WATER: readonly HotWater[] = ['with-heating', 'separate-electric', 'separate-heat-pump', 'separate-other'];
const TEMPS = ['35/28', '55/45'] as const;

type Later = 'later';
type Tank = 'yes' | 'no';

/**
 * Chauffage et eau chaude. Chaque choix part de ce que le projet porte déjà (lu sur la planche, supposé, ou à vous),
 * avec son étiquette ; rien n'est présélectionné quand rien n'est lu ni supposé. Seul ce que l'utilisateur change
 * est envoyé comme sa réponse ; le reste garde son étiquette (une hypothèse reste une hypothèse, une lecture reste
 * lue). Avec une pompe à chaleur choisie, l'émission et les températures d'usage sont signalées « proposé », sans
 * être cochées.
 */
function HeatingBody({ doubt, onPending }: BodyProps) {
  const tr = useT();
  const lang = useShell((s) => s.lang);
  const project = useShell(selectProject);
  const { reading } = useShell(selectReading);
  const documents = useShell(selectProjectDocuments);
  const sheets = useMemo(() => documents.flatMap((d) => d.doc.sheets), [documents]);
  const a = project.answers;
  const choices = choicesOf(doubt);
  const [gen, setGen] = useState<string | null>(a.heatGenerator ?? doubt.proposal?.value ?? null);
  const pump = gen === 'heat-pump-air' || gen === 'heat-pump-ground';
  const [emission, setEmission] = useState<HeatEmission | Later | null>(null);
  const [temps, setTemps] = useState<string | null>(null);
  const [water, setWater] = useState<HotWater | Later | null>(null);
  const [inside, setInside] = useState<Tank | Later | null>(null);
  // Seulement ce qui a changé ; « à choisir dans LuxEeB-Tool » = vidé.
  const patchKey = JSON.stringify({ emission, temps, water, inside });
  const patch = useMemo((): HeatingCardAnswer => {
    const p: HeatingCardAnswer = {};
    if (emission !== null) p.heatEmission = emission === 'later' ? null : emission;
    if (temps !== null) p.emissionTemps = temps === 'later' ? null : temps;
    if (water !== null) p.hotWater = water === 'later' ? null : water;
    if (inside !== null) p.hotWaterStorageInside = inside === 'later' ? null : inside === 'yes';
    return p;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patchKey]);
  // Ce que le moteur retiendra : le même calcul que l'enregistrement, fait à l'avance. La carte montre donc les valeurs
  // d'usage qui seront écrites (plancher chauffant 35/28 d'une pompe à chaleur, ballon…) avec leur étiquette, et jamais
  // « à choisir » pour une valeur que le dossier remplira.
  const preview = useMemo(() => {
    if (gen === null) return null;
    try {
      return applyDoubtAnswer(project, doubt, gen, lang, { reading, sheets, heating: patch }).answers;
    } catch {
      return null;
    }
  }, [gen, patch, project, doubt, lang, reading, sheets]);
  const pa = preview ?? a;
  const stored = {
    emission: (pa.heatEmission ?? 'later') as HeatEmission | Later,
    temps: pa.emissionTemps ?? 'later',
    water: (pa.hotWater ?? 'later') as HotWater | Later,
    inside: (pa.hotWaterStorageInside === true ? 'yes' : pa.hotWaterStorageInside === false ? 'no' : 'later') as Tank | Later,
  };

  useEffect(() => {
    onPending({ value: gen ?? '', ok: gen !== null, heating: patch });
  }, [gen, patch, onPending]);

  const trustOf = (picked: string | null, key: keyof ProjectAnswers): Trust => (picked !== null ? (picked === 'later' ? 'missing' : 'user') : answerTrust(pa, key));
  const later = { value: 'later' as const, label: tr('shell.doubt.later') };
  const shownEmission = emission ?? stored.emission;
  const shownTemps = temps ?? stored.temps;
  // La planche écarte le plancher chauffant (« Pas de plancher chauffant ») : il n'est plus signalé « proposé ».
  const floorDenied = deniesFloorHeating(reading);
  return (
    <div className="dcard__sub">
      {doubt.proposal === null || doubt.proposal === undefined ? (
        <p className="dcard__info" data-testid="heat-none">
          {tr('cards.heat.none')}
        </p>
      ) : null}
      <Radios name="heat-gen" legend={tr('shell.doubt.heat.generator')} options={choices} value={gen} onChange={setGen} proposed={doubt.proposal?.value ?? null} />
      <Radios<HeatEmission | Later>
        name="heat-emission"
        legend={tr('shell.doubt.heat.emission')}
        options={[...EMISSIONS.map((e) => ({ value: e, label: tr(`shell.q.emission.${e}`) })), later]}
        value={shownEmission}
        onChange={setEmission}
        proposed={pump && shownEmission === 'later' && !floorDenied ? 'floor-heating' : null}
        trust={trustOf(emission, 'heatEmission')}
      />
      <Radios<string>
        name="heat-temps"
        legend={tr('shell.doubt.heat.temps')}
        options={[...TEMPS.map((x) => ({ value: x, label: x.replace('/', ' / ') + ' °C' })), later]}
        value={shownTemps}
        onChange={setTemps}
        proposed={pump && shownTemps === 'later' && !floorDenied ? '35/28' : null}
        trust={trustOf(temps, 'emissionTemps')}
      />
      <Radios<HotWater | Later> name="heat-water" legend={tr('shell.doubt.heat.water')} options={[...HOT_WATER.map((w) => ({ value: w, label: tr(`shell.q.hotWaterKind.${w}`) })), later]} value={water ?? stored.water} onChange={setWater} trust={trustOf(water, 'hotWater')} />
      <Radios<Tank | Later>
        name="heat-tank"
        legend={tr('shell.doubt.heat.tank')}
        options={[
          { value: 'yes', label: tr('shell.yes') },
          { value: 'no', label: tr('shell.no') },
          later,
        ]}
        value={inside ?? stored.inside}
        onChange={setInside}
        trust={trustOf(inside, 'hotWaterStorageInside')}
      />
    </div>
  );
}

// ───────────────────────────── Surfaces sans étiquette, niveau par niveau ─────────────────────────────

function PartsBody({ doubt, onPending }: BodyProps) {
  const tr = useT();
  const parts = doubt.parts ?? [];
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(parts.map((p) => [p.key, doubt.proposal?.value !== 'exclude'])));

  useEffect(() => {
    const all = parts.every((p) => on[p.key]);
    const none = parts.every((p) => !on[p.key]);
    const value = all ? 'include' : none ? 'exclude' : parts.map((p) => `${p.key}=${on[p.key] ? 'include' : 'exclude'}`).join(';');
    onPending({ value, ok: true });
  }, [on, parts, onPending]);

  return (
    <fieldset className="dcard__choices" data-testid="doubt-parts">
      <legend className="dcard__legend">{tr('shell.doubt.parts.legend')}</legend>
      {parts.map((p) => (
        <label key={p.key} className={`dchoice ${on[p.key] ? 'is-selected' : ''}`} data-testid="doubt-part" data-part={p.key}>
          <input type="checkbox" checked={!!on[p.key]} onChange={(e) => setOn((o) => ({ ...o, [p.key]: e.target.checked }))} />
          <span className="dchoice__label">
            {tr('shell.doubt.parts.line', { level: p.label, area: formatNumber(p.amount, 1) })}
            {p.effect ? <span className="dchoice__sub">{p.effect}</span> : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

// ───────────────────────────── Convention des hauteurs de baies ─────────────────────────────

function HeightsBody({ doubt, onPending }: BodyProps) {
  const tr = useT();
  const project = useShell(selectProject);
  const choices = choicesOf(doubt);
  const [choice, setChoice] = useState<string>(doubt.proposal?.value ?? choices[0]?.value ?? '');
  useEffect(() => onPending({ value: choice, ok: choice !== '' }), [choice, onPending]);
  const rows = useMemo(() => {
    const out: { key: string; storey: string; width: number; plan: number; elevation: number; count: number }[] = [];
    for (const st of project.model.storeys)
      for (const o of st.openings as (typeof st.openings[number] & { heightPlan?: number; heightElevation?: number })[]) {
        if (o.heightPlan === undefined || o.heightElevation === undefined) continue;
        out.push({ key: `${st.id}:${o.id}`, storey: st.name, width: o.width, plan: o.heightPlan, elevation: o.heightElevation, count: o.count });
      }
    return out;
  }, [project]);
  return (
    <div className="dcard__sub">
      {rows.length > 0 ? (
        <table className="mats__table" data-testid="heights-table">
          <thead>
            <tr>
              <th scope="col">{tr('shell.doubt.heights.col.bay')}</th>
              <th scope="col" className="num">{tr('shell.doubt.heights.col.plan')}</th>
              <th scope="col" className="num">{tr('shell.doubt.heights.col.elevation')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={Math.abs(r.plan - r.elevation) > 0.05 ? 'is-doubtful' : ''}>
                <td>
                  {r.storey} · {formatNumber(r.width, 2)} m{r.count > 1 ? ` × ${r.count}` : ''}
                </td>
                <td className="num">{formatNumber(r.plan, 2)} m</td>
                <td className="num">{formatNumber(r.elevation, 2)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <Radios name="heights-conv" legend={tr('shell.doubt.heights.legend')} options={choices} value={choice} onChange={setChoice} proposed={doubt.proposal?.value ?? null} />
    </div>
  );
}

// ───────────────────────────── Hauteurs de baies non écrites ─────────────────────────────

/**
 * « n baies sans hauteur écrite : quelle hauteur ? » : la liste des baies (étage, façade, largeur), la hauteur
 * d'usage proposée étiquetée hypothèse, une saisie pour toutes et une par baie (dépliable). « Valider » n'est
 * possible qu'avec une hauteur saisie ou la proposition EXPLICITEMENT gardée ; ce qui n'est pas saisi reste une
 * hypothèse (jamais confirmé au nom de l'expert).
 */
function BayHeightsBody({ onPending }: BodyProps) {
  const tr = useT();
  const project = useShell(selectProject);
  // Liste figée à l'ouverture de la carte : une baie saisie ne disparaît pas pendant la frappe.
  const [bays] = useState(() => guessedBays(project));
  const [all, setAll] = useState('');
  const [each, setEach] = useState<Record<string, string>>({});
  const [keep, setKeep] = useState(false);
  const [detail, setDetail] = useState(false);
  const read = (v: string): number | null | 'bad' => {
    if (v.trim() === '') return null;
    const n = parseDecimal(v);
    return validBayHeight(n) ? n : 'bad';
  };
  const allV = read(all);
  const eachV = Object.fromEntries(bays.map((b) => [b.key, read(each[b.key] ?? '')]));
  const bad = allV === 'bad' || Object.values(eachV).some((v) => v === 'bad');
  const typed: Record<string, number> = {};
  for (const [k, v] of Object.entries(eachV)) if (typeof v === 'number') typed[k] = v;
  const typedCount = Object.keys(typed).length;
  const heights = [...new Set(bays.map((b) => b.height))].sort((a, b) => a - b);
  const typedKey = JSON.stringify(typed);

  useEffect(() => {
    const perBay = JSON.parse(typedKey) as Record<string, number>;
    const edit = (p: Project): Project => applyBayHeights(p, perBay);
    const every = bays.length > 0 && bays.every((b) => perBay[b.key] !== undefined);
    if (bad) onPending({ value: '', ok: false });
    // Chaque baie saisie : tout vient de l'expert.
    else if (every) onPending({ value: DOUBT_CONFIRM, edit, ok: true });
    // Une hauteur pour toutes : le moteur la pose sur les baies encore sans saisie.
    else if (typeof allV === 'number') onPending({ value: String(allV), edit, ok: true });
    // Une partie saisie, ou la proposition gardée : le reste demeure une hypothèse.
    else if (Object.keys(perBay).length > 0 || keep) onPending({ value: DOUBT_UNKNOWN, edit, ok: true });
    else onPending({ value: '', ok: false });
  }, [allV, bad, keep, typedKey, bays, onPending]);

  const facade = (b: GuessedBay): string => (b.facade ? tr(`shell.doubt.bays.facade.${b.facade}`) : '–');
  const proposed = heights.length === 0 ? '' : heights.length === 1 ? `${formatNumber(heights[0]!, 2)} m` : `${formatNumber(heights[0]!, 2)} – ${formatNumber(heights[heights.length - 1]!, 2)} m`;
  return (
    <div className="dcard__sub" data-testid="bay-heights">
      {bays.length > 0 ? (
        <table className="mats__table" data-testid="bays-table">
          <thead>
            <tr>
              <th scope="col">{tr('shell.doubt.bays.col.storey')}</th>
              <th scope="col">{tr('shell.doubt.bays.col.facade')}</th>
              <th scope="col" className="num">{tr('shell.doubt.bays.col.width')}</th>
              <th scope="col" className="num">{tr('shell.doubt.bays.col.height')}</th>
            </tr>
          </thead>
          <tbody>
            {bays.map((b) => (
              <tr key={b.key} data-testid="bay-row" data-bay={b.key}>
                <td>{b.storey}</td>
                <td>{facade(b)}</td>
                <td className="num">
                  {formatNumber(b.width, 2)} m{b.count > 1 ? ` × ${b.count}` : ''}
                </td>
                <td className="num">
                  {detail ? (
                    <input
                      className="input input--small input--num"
                      inputMode="decimal"
                      value={each[b.key] ?? ''}
                      placeholder={formatNumber(b.height, 2)}
                      aria-label={tr('shell.doubt.bays.one', { storey: b.storey, facade: facade(b), width: formatNumber(b.width, 2) })}
                      aria-invalid={eachV[b.key] === 'bad'}
                      onChange={(e) => {
                        const v = e.target.value;
                        setEach((x) => ({ ...x, [b.key]: v }));
                      }}
                      data-testid="bay-input"
                    />
                  ) : (
                    <span className="trust trust--assumption" data-testid="bay-proposed">
                      {formatNumber(b.height, 2)} m · {tr('shell.trust.assumption')}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {proposed ? (
        <p className="dcard__info" data-testid="bays-proposal">
          {tr('shell.doubt.bays.proposal', { value: proposed })}
        </p>
      ) : null}
      <label className="kv">
        <span className="kv__label">{tr('shell.doubt.bays.all')}</span>
        <span className="kv__input">
          <input className="input input--small input--num" inputMode="decimal" value={all} placeholder="?" aria-invalid={allV === 'bad'} onChange={(e) => setAll(e.target.value)} data-testid="bays-all" />
          <span className="kv__unit">m</span>
        </span>
      </label>
      {bays.length > 1 ? (
        <button type="button" className="link-btn" onClick={() => setDetail((d) => !d)} aria-expanded={detail} data-testid="bays-detail">
          {tr(detail ? 'shell.doubt.bays.detail.close' : 'shell.doubt.bays.detail.open')}
        </button>
      ) : null}
      {detail && typedCount > 0 && typeof allV !== 'number' && typedCount < bays.length ? <p className="dcard__info">{tr('shell.doubt.bays.rest')}</p> : null}
      {proposed ? (
        <label className={`dchoice ${keep ? 'is-selected' : ''}`} data-testid="bays-keep">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          <span className="dchoice__label">{tr('shell.doubt.bays.keep', { value: proposed })}</span>
        </label>
      ) : null}
    </div>
  );
}

/** Nom lisible d'un matériau (pour les tests et les récapitulatifs). */
export const materialName = (key: MaterialKey, lang: 'fr' | 'de'): string => MATERIAL_LIBRARY[key].name[lang];
