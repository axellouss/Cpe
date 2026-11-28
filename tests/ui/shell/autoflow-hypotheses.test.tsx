// @vitest-environment jsdom
/**
 * Hypothèses de construction neuve, vues par l'expert : en construction neuve, le triple vitrage, la pompe à chaleur
 * air/eau avec ballon dans le volume chauffé et la ventilation double flux (appareil de la gamme par défaut) entrent
 * dans le projet SANS question ; l'écran « lu » et le dossier les montrent comme hypothèses, modifiables à tout moment.
 *
 * Le moteur est simulé à ses raccords (buildAutoProject, collectDoubts, collectAssumptionCards) pour jouer le contrat
 * de engine/assumptions : en neuf, collectDoubts ne pose pas 'windows' / 'heating' / 'ventilation', et
 * collectAssumptionCards rend ces trois cartes avec `assumed: true`. applyDoubtAnswer est le vrai.
 * Maison inventée : aucune donnée réelle.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SheetReading } from '../../../src/core/reading';
import type { PlanDocument, Project, ProjectAnswers } from '../../../src/core/types';
import type { Doubt, DoubtId } from '../../../src/engine';
import { App } from '../../../src/ui/shell';
import { assumptionCount } from '../../../src/ui/shell/compute';
import { selectAssumptionCards, selectOpenDoubts, selectProject, selectProjectDocuments, selectReading } from '../../../src/ui/shell/store';
import { doc, rect, sheet, testStore } from './helpers';
import type { TestStore } from './helpers';

const readers = vi.hoisted(() => {
  class UnsupportedFormatError extends Error {
    constructor(
      public readonly format: string,
      public readonly fileName: string,
    ) {
      super(`Format non lisible : ${fileName}`);
    }
  }
  return { UnsupportedFormatError, documents: new Map<string, unknown>() };
});

vi.mock('../../../src/readers', () => ({
  UnsupportedFormatError: readers.UnsupportedFormatError,
  readPlanFile: async (f: { name: string }) => {
    const found = readers.documents.get(f.name);
    if (!found) throw new Error('lecture impossible');
    return structuredClone(found);
  },
}));

/** Le moteur tel que le contrat de engine/assumptions le décrit, réglé par chaque test. */
const engine = vi.hoisted(() => ({
  occasion: 'new' as 'new' | 'existing',
  /** Réponses posées d'office (hypothèses de construction neuve) par le moteur simulé. */
  assumedAnswers: {} as Record<string, unknown>,
  doubts: [] as unknown[],
  assumed: [] as unknown[],
  assumedCalls: 0,
}));

vi.mock('../../../src/engine', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/engine')>();
  return {
    ...real,
    buildAutoProject: (d: PlanDocument, base: Project, lang: 'fr' | 'de') => {
      const build = real.buildAutoProject(d, base, lang);
      const proposed: Record<string, { confidence: number; source: string }> = { ...(build.project.answers.proposed ?? {}) };
      for (const k of Object.keys(engine.assumedAnswers)) proposed[k] = { confidence: 0, source: 'hypothèse de construction neuve' };
      const answers = { ...build.project.answers, occasion: engine.occasion, ...engine.assumedAnswers, proposed } as ProjectAnswers;
      return { ...build, project: { ...build.project, answers }, sufficient: true, notes: [] };
    },
    collectDoubts: (_r: unknown, project: Project) => {
      const resolved = project.answers.resolvedDoubts ?? {};
      return (engine.doubts as Doubt[]).filter((x) => !(x.id in resolved));
    },
    collectAssumptionCards: (_r: unknown, project: Project) => {
      engine.assumedCalls += 1;
      if (project.answers.occasion !== 'new') return [];
      // Une hypothèse confirmée par l'utilisateur n'est plus rendue (l'interface garde la carte de la session).
      const resolved = project.answers.resolvedDoubts ?? {};
      return (engine.assumed as Doubt[]).filter((x) => resolved[x.id] !== 'user');
    },
  };
});

vi.mock('../../../src/ui/plan', async () => {
  const React = await import('react');
  type Props = import('../../../src/ui/plan').PlanEditorProps;
  const PlanEditor = (props: Props) => React.createElement('div', { 'data-testid': 'stub-editor', 'data-tool': props.tool });
  return { PlanEditor };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// ───────────────────────────── Maison inventée ─────────────────────────────

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY });

function reading(): SheetReading {
  const view = (id: string, kind: SheetReading['views'][number]['kind'], b: ReturnType<typeof box>, extra: Partial<SheetReading['views'][number]> = {}) => ({
    id,
    page: 1,
    kind,
    title: null,
    titleBox: null,
    storeyRank: null,
    sides: null,
    box: b,
    buildingBox: null,
    sheetId: null,
    confidence: 0.9,
    sources: ['title'],
    doubts: [],
    ...extra,
  });
  return {
    views: [
      view('p1-floor-plan1', 'floor-plan', box(0, 0, 590, 480), { storeyRank: 0, sheetId: 'rez', title: 'PLAN REZ' }),
      view('p1-section1', 'section', box(0, 500, 590, 790)),
      view('p1-title-block1', 'title-block', box(900, 800, 1190, 990)),
    ],
    titleBlock: {
      project: 'Maison Exemple',
      phase: 'autorisation de bâtir',
      buildingType: { value: 'EFH', confidence: 0.9, evidence: [] },
      dwellings: null,
      occasion: { value: 'new', confidence: 0.9, evidence: [] },
      street: '1, rue Inventée',
      postcode: 'L-0000',
      locality: 'Exempleville',
      date: '01/01/2030',
      year: 2030,
      index: null,
      scaleDen: 100,
      format: 'A1',
      page: 1,
      box: box(900, 800, 1190, 990),
      confidence: 0.9,
    },
    siteAreas: null,
    levels: null,
    compositions: [],
    north: null,
    equipment: [],
    systems: null,
    openingPairs: [],
    glazing: [],
    elevations: [],
    roof: null,
    alignment: [],
    log: [],
  };
}

function planche(fileName = 'planche.pdf'): PlanDocument {
  return doc(fileName, [{ ...sheet('rez', 'Rez-de-chaussée', { outline: rect(1000, 800), imageUrl: 'blob:page-1', detected: { rooms: [{ name: 'Séjour', statedArea: 38, heatedGuess: 'yes' }] } }), page: 1 }], { kind: 'pdf', reading: reading() });
}

function doubt(id: DoubtId, extra: Partial<Doubt> = {}): Doubt {
  return {
    id,
    sheet: 'general',
    impact: 'high',
    grouped: true,
    datum: `Donnée ${id}`,
    question: `Question ${id} ?`,
    proposal: null,
    options: [],
    details: [],
    effect: null,
    effectShare: null,
    confidence: 0,
    signals: [],
    ...extra,
  };
}

const GENERATORS = [
  { value: 'heat-pump-air', label: 'Pompe à chaleur air/eau' },
  { value: 'heat-pump-ground', label: 'Pompe à chaleur sol/eau' },
  { value: 'gas-condensing', label: 'Chaudière gaz à condensation' },
];
const VENT_KINDS = [
  { value: 'windows', label: 'Par les fenêtres' },
  { value: 'exhaust', label: 'Extraction mécanique' },
  { value: 'balanced-hr', label: 'Double flux' },
];
const card = {
  windows: (extra: Partial<Doubt> = {}) => doubt('windows', { sheet: 'windows', datum: 'Menuiseries', question: 'Quelles menuiseries ?', proposal: { value: 'triple-new', label: 'Triple vitrage' }, ...extra }),
  heating: (extra: Partial<Doubt> = {}) => doubt('heating', { sheet: 'heating', datum: 'Chauffage et eau chaude', question: 'Quel chauffage ?', proposal: GENERATORS[0]!, options: GENERATORS, ...extra }),
  ventilation: (extra: Partial<Doubt> = {}) => doubt('ventilation', { sheet: 'ventilation', datum: 'Ventilation', question: 'Quelle ventilation ?', proposal: VENT_KINDS[2]!, options: VENT_KINDS, ...extra }),
};
const OCCASION = doubt('occasion', { grouped: false, proposal: { value: 'new', label: 'Bâtiment neuf' }, options: [{ value: 'new', label: 'Bâtiment neuf' }, { value: 'existing', label: 'Bâtiment existant' }] });
const SCALE = doubt('scale', { grouped: false, sheet: 'envelope', datum: 'Échelle' });

/** Réponses que le moteur pose d'office en construction neuve (valeurs inventées pour le débit). */
const NEW_BUILD: Partial<ProjectAnswers> = {
  windowGeneration: 'triple',
  heatGenerator: 'heat-pump-air',
  heatEmission: 'floor-heating',
  emissionTemps: '35/28',
  hotWater: 'with-heating',
  hotWaterStorageInside: true,
  ventilation: 'balanced-hr',
  ventilationUnit: 'Zehnder ComfoAir Q350',
  ventilationFlow: 104,
  heatRecovery: 0.9,
  fanPower: 0.24,
  airtightness: 'class-a-with-ventilation',
};

// ───────────────────────────── Montage ─────────────────────────────

interface Mounted extends TestStore {
  container: HTMLElement;
  root: Root;
}

let mounted: Mounted | null = null;

async function mount(test: TestStore = testStore()): Promise<Mounted> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<App store={test.store} />);
  });
  mounted = { ...test, container, root };
  return mounted;
}

const q = (testId: string, scope: ParentNode = document): HTMLElement => {
  const el = scope.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`élément introuvable : ${testId}`);
  return el;
};
const all = (testId: string, scope: ParentNode = document): HTMLElement[] => Array.from(scope.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`));
/** Texte d'un élément, espaces insécables ramenés à des espaces simples. */
const txt = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const has = (testId: string, scope: ParentNode = document): boolean => scope.querySelector(`[data-testid="${testId}"]`) !== null;
const field = (id: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="field"][data-field="${id}"]`);
  if (!el) throw new Error(`ligne introuvable : ${id}`);
  return el;
};

async function click(target: HTMLElement | string): Promise<void> {
  const el = typeof target === 'string' ? q(target) : target;
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

/** Saisie dans un champ contrôlé par React. */
async function type(input: HTMLElement, value: string): Promise<void> {
  const el = input as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function readPlanche(): Promise<Mounted> {
  const m = await mount();
  const d = planche();
  readers.documents.set(d.fileName, d);
  await act(async () => {
    await m.store.getState().ingestFiles([{ name: d.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
  });
  return m;
}

/** Construction neuve « à la règle » : trois hypothèses, deux vraies questions. */
function newBuild(): void {
  engine.occasion = 'new';
  engine.assumedAnswers = { ...NEW_BUILD };
  engine.doubts = [OCCASION, SCALE];
  engine.assumed = [card.windows({ assumed: true }), card.heating({ assumed: true }), card.ventilation({ assumed: true })];
}

const choice = (group: string, value: string): HTMLInputElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="doubt-choice"][data-group="${group}"][data-value="${value}"] input`);
  if (!el) throw new Error(`choix introuvable : ${group}=${value}`);
  return el as HTMLInputElement;
};
const unit = (value: string): HTMLInputElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="vent-unit"][data-value="${value}"] input`);
  if (!el) throw new Error(`appareil introuvable : ${value}`);
  return el as HTMLInputElement;
};
const saveButton = (): HTMLButtonElement => q('assumption-save') as HTMLButtonElement;

beforeEach(() => {
  readers.documents.clear();
  engine.doubts = [];
  engine.assumed = [];
  engine.assumedAnswers = {};
  engine.occasion = 'new';
  engine.assumedCalls = 0;
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = (() => undefined) as typeof window.scrollTo;
});

afterEach(async () => {
  if (mounted) {
    const { root, container, store } = mounted;
    await act(async () => {
      root.unmount();
    });
    container.remove();
    store.getState().dispose();
    mounted = null;
  }
  document.body.innerHTML = '';
});

// ───────────────────────────── Écran « lu » ─────────────────────────────

describe('écran « Voici ce que j’ai lu » en construction neuve', () => {
  it('lit les lignes menuiseries, chauffage, eau chaude et ventilation comme hypothèses de construction neuve, en clair', async () => {
    newBuild();
    await readPlanche();
    for (const id of ['glazing', 'heating', 'hotWater', 'ventilation']) {
      const row = field(id);
      const badge = q('trust', row);
      expect(badge.getAttribute('data-trust'), id).toBe('assumption');
      expect(badge.getAttribute('data-assumed'), id).toBe('new-build');
      expect(txt(badge), id).toBe('hypothèse · construction neuve');
      // Jamais « à vérifier », jamais « lu ».
      expect(badge.textContent).not.toContain('vérifier');
      expect(has('field-question', row), id).toBe(false);
    }
    expect(field('glazing').textContent).toContain('Triple vitrage');
    expect(field('heating').textContent).toContain('Pompe à chaleur air/eau');
    expect(field('hotWater').textContent).toContain('ballon dans le volume chauffé');
    expect(field('ventilation').textContent).toContain('Double flux — Zehnder ComfoAir Q350, 104 m³/h');
  });

  it('dit la règle une seule fois, en tête du premier groupe concerné', async () => {
    newBuild();
    await readPlanche();
    const rules = all('assume-rule');
    expect(rules).toHaveLength(1);
    expect(rules[0]!.closest('[data-testid="ov-group"]')?.getAttribute('data-group')).toBe('windows');
    expect(rules[0]!.textContent).toBe(
      'Construction neuve : je pars d’un triple vitrage, d’une pompe à chaleur air/eau avec ballon dans le volume chauffé et d’une ventilation double flux, sauf si la planche dit autre chose.',
    );
  });

  it('ne compte pas les hypothèses comme des questions : ni dans « Répondre aux questions (n) » ni dans le temps estimé', async () => {
    newBuild();
    const m = await readPlanche();
    expect(selectOpenDoubts(m.store.getState()).map((d) => d.id)).toEqual(['occasion', 'scale']);
    expect(q('answer-doubts').textContent).toContain('2');
    expect(txt(q('ov-start'))).toContain('questions : 2');
    expect(q('doubts-left').textContent).toContain('2');
    // Un seul « Modifier » par hypothèse, sur la première de ses lignes.
    expect(all('field-assumption').map((b) => b.getAttribute('data-assumption'))).toEqual(['windows', 'heating', 'ventilation']);
  });

  it('garde UN seul compte d’hypothèses : celui du dossier, dans la phrase de tête', async () => {
    newBuild();
    const m = await readPlanche();
    const s = m.store.getState();
    const count = assumptionCount(selectProject(s), selectProjectDocuments(s), selectReading(s).reading, 'fr');
    expect(count).not.toBeNull();
    const lead = q('ov-lead').textContent ?? '';
    // Un seul nombre d'hypothèses dans la phrase de tête : celui du dossier, sans compte à part pour les trois.
    const numbers = [...lead.matchAll(/Hypothèses à relire dans le dossier : (\d+)/g)].map((x) => Number(x[1]));
    expect(numbers).toEqual(count! > 0 ? [count] : []);
    expect(lead).not.toMatch(/construction neuve/);
  });
});

// ───────────────────────────── Modifier une hypothèse ─────────────────────────────

describe('modifier une hypothèse', () => {
  it('« Modifier » ouvre la carte en mode modification ; « Enregistrer » fait passer la donnée à « vous » ; annuler / rétablir en un pas', async () => {
    newBuild();
    const m = await readPlanche();
    const past = m.store.getState().history.past.length;
    await click(q('field-assumption', field('heating')));
    const dialog = q('assumption-dialog');
    expect(dialog.textContent).toContain('Modifier cette hypothèse');
    expect(q('assumption-card').getAttribute('data-doubt')).toBe('heating');
    expect(q('assumption-save').textContent).toBe('Enregistrer');
    expect(q('assumption-keep').textContent).toBe('Garder l’hypothèse');
    // Ce n'est pas une question : ni compteur ni « question n sur N ».
    expect(has('doubt-kicker', dialog)).toBe(false);
    expect(choice('heat-gen', 'heat-pump-air').checked).toBe(true);
    await act(async () => {
      choice('heat-gen', 'gas-condensing').click();
    });
    await click(saveButton());
    expect(has('assumption-dialog')).toBe(false);
    expect(m.store.getState().step).toBe('overview');
    expect(m.store.getState().history.past.length).toBe(past + 1);
    expect(selectProject(m.store.getState()).answers.heatGenerator).toBe('gas-condensing');
    expect(selectProject(m.store.getState()).answers.resolvedDoubts?.heating).toBe('user');
    expect(q('trust', field('heating')).getAttribute('data-trust')).toBe('user');
    expect(field('heating').textContent).toContain('Gaz à condensation');
    // Toujours modifiable, même confirmée (la carte reste celle de la session).
    expect(has('field-assumption', field('heating'))).toBe(true);
    // Les questions n'ont pas bougé.
    expect(selectOpenDoubts(m.store.getState()).map((d) => d.id)).toEqual(['occasion', 'scale']);

    await click('undo');
    expect(selectProject(m.store.getState()).answers.heatGenerator).toBe('heat-pump-air');
    expect(q('trust', field('heating')).getAttribute('data-assumed')).toBe('new-build');
    expect(m.store.getState().step).toBe('overview');
    await click('redo');
    expect(selectProject(m.store.getState()).answers.heatGenerator).toBe('gas-condensing');
    expect(q('trust', field('heating')).getAttribute('data-trust')).toBe('user');
  });

  it('« Garder l’hypothèse » referme sans rien changer', async () => {
    newBuild();
    const m = await readPlanche();
    const before = m.store.getState().history;
    await click(q('field-assumption', field('glazing')));
    expect(q('assumption-card').getAttribute('data-doubt')).toBe('windows');
    await click('assumption-keep');
    expect(has('assumption-dialog')).toBe(false);
    expect(m.store.getState().history).toBe(before);
    expect(q('trust', field('glazing')).getAttribute('data-assumed')).toBe('new-build');
  });

  it('menuiseries : enregistrer un Ug saisi le porte comme valeur de l’expert', async () => {
    newBuild();
    const m = await readPlanche();
    await click(q('field-assumption', field('glazing')));
    expect(has('windows-values')).toBe(true);
    await type(q('windows-ug'), '0,7');
    await click(saveButton());
    const types = selectProject(m.store.getState()).model.windowTypes;
    if (types.length > 0) expect(types.every((w) => w.ug?.value === 0.7 && w.ug.from === 'user')).toBe(true);
    expect(selectProject(m.store.getState()).answers.resolvedDoubts?.windows).toBe('user');
    expect(q('trust', field('glazing')).getAttribute('data-trust')).toBe('user');
  });
});

// ───────────────────────────── Carte de ventilation ─────────────────────────────

describe('carte de la ventilation', () => {
  async function openVentilation(answers: Partial<ProjectAnswers> = {}): Promise<Mounted> {
    newBuild();
    engine.assumedAnswers = { ...NEW_BUILD, ...answers };
    const m = await readPlanche();
    await click(q('field-assumption', field('ventilation')));
    return m;
  }

  it('montre la gamme, l’appareil enregistré présélectionné, chaque appareil avec sa plage, son rendement et sa puissance', async () => {
    await openVentilation();
    const units = all('vent-unit').map((u) => u.getAttribute('data-value'));
    expect(units).toEqual(['zehnder-comfoair-q350', 'zehnder-comfoair-q450', 'zehnder-comfoair-q600', 'other']);
    expect(unit('zehnder-comfoair-q350').checked).toBe(true);
    const q450 = document.querySelector('[data-testid="vent-unit"][data-value="zehnder-comfoair-q450"]')!;
    expect(q450.textContent).toContain('Zehnder ComfoAir Q450');
    expect(q450.textContent).toContain('70 à 345 m³/h · récupération 88 % · 0,21 W/(m³/h)');
    expect((q('vent-flow') as HTMLInputElement).value).toBe('104');
    expect((q('vent-recovery') as HTMLInputElement).value).toBe('90');
    expect((q('vent-power') as HTMLInputElement).value).toBe('0,24');
    // Débit de dimensionnement et sa règle en une ligne ; source des valeurs en petit.
    expect(q('vent-design').textContent).toMatch(/Débit de dimensionnement : \d+ m³\/h/);
    expect(q('vent-design').textContent).toContain('0,35 vol/h × volume d’air');
    expect(q('vent-source').textContent).toContain('certificat du Passive House Institute');
    expect(q('vent-source').textContent).toContain('à remplacer par celles de l’appareil posé');
  });

  it('présélectionne l’appareil d’après le débit quand aucun n’est enregistré', async () => {
    await openVentilation({ ventilationUnit: null, ventilationFlow: 300, heatRecovery: null, fanPower: null });
    expect(unit('zehnder-comfoair-q450').checked).toBe(true);
    expect(document.querySelector('[data-testid="vent-unit"][data-value="zehnder-comfoair-q450"] .pill--proposed')).not.toBeNull();
    expect((q('vent-recovery') as HTMLInputElement).value).toBe('88');
    expect((q('vent-power') as HTMLInputElement).value).toBe('0,21');
  });

  it('changer d’appareil reprend ses valeurs ; enregistrer les porte comme réponses de l’expert', async () => {
    const m = await openVentilation();
    await act(async () => {
      unit('zehnder-comfoair-q600').click();
    });
    expect((q('vent-recovery') as HTMLInputElement).value).toBe('87');
    expect((q('vent-power') as HTMLInputElement).value).toBe('0,24');
    await type(q('vent-flow'), '120');
    await click(saveButton());
    const a = selectProject(m.store.getState()).answers;
    expect(a.ventilationUnit).toBe('Zehnder ComfoAir Q600');
    expect(a.ventilationFlow).toBe(120);
    expect(a.heatRecovery).toBeCloseTo(0.87, 6);
    expect(a.fanPower).toBeCloseTo(0.24, 6);
    expect(a.proposed?.ventilationUnit).toBeUndefined();
    expect(a.resolvedDoubts?.ventilation).toBe('user');
    expect(field('ventilation').textContent).toContain('Double flux — Zehnder ComfoAir Q600, 120 m³/h');
    expect(q('trust', field('ventilation')).getAttribute('data-trust')).toBe('user');
  });

  it('« autre appareil » : nom, rendement et puissance en saisie libre, le nom est exigé', async () => {
    const m = await openVentilation();
    await act(async () => {
      unit('other').click();
    });
    expect(saveButton().disabled).toBe(true);
    expect(has('vent-name-invalid')).toBe(true);
    expect(has('vent-source')).toBe(false);
    await type(q('vent-name'), 'Centrale Exemple 200');
    await type(q('vent-recovery'), '85');
    await type(q('vent-power'), '0,3');
    expect(saveButton().disabled).toBe(false);
    await click(saveButton());
    const a = selectProject(m.store.getState()).answers;
    expect(a.ventilationUnit).toBe('Centrale Exemple 200');
    expect(a.heatRecovery).toBeCloseTo(0.85, 6);
    expect(a.fanPower).toBeCloseTo(0.3, 6);
    expect(field('ventilation').textContent).toContain('Double flux — Centrale Exemple 200, 104 m³/h');
  });

  it('refuse les valeurs invalides et prévient quand le débit sort de la plage ou de la gamme', async () => {
    await openVentilation();
    await type(q('vent-recovery'), '120');
    expect(q('vent-recovery').getAttribute('aria-invalid')).toBe('true');
    expect(q('vent-recovery-invalid').textContent).toContain('100 %');
    expect(saveButton().disabled).toBe(true);
    await type(q('vent-recovery'), '90');
    await type(q('vent-power'), 'abc');
    expect(saveButton().disabled).toBe(true);
    await type(q('vent-power'), '0,24');
    await type(q('vent-flow'), '0');
    expect(q('vent-flow-invalid')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    await type(q('vent-flow'), '300');
    expect(saveButton().disabled).toBe(false);
    expect(q('vent-out-of-range').textContent).toContain('70 à 270 m³/h');
    await type(q('vent-flow'), '600');
    expect(has('vent-beyond')).toBe(true);
  });
});

// ───────────────────────────── Contradiction ─────────────────────────────

describe('la planche contredit une hypothèse', () => {
  it('la question est posée, et sa carte commence par ce que dit la planche', async () => {
    engine.occasion = 'new';
    engine.assumedAnswers = { ...NEW_BUILD, heatGenerator: null };
    engine.doubts = [card.heating({ contradiction: '« chaudière gaz » dans le local technique' })];
    engine.assumed = [card.windows({ assumed: true }), card.ventilation({ assumed: true })];
    const m = await readPlanche();
    // Sur l'écran « lu » : une question, pas une hypothèse.
    expect(q('trust', field('heating')).getAttribute('data-assumed')).toBeNull();
    expect(has('field-question', field('heating'))).toBe(true);
    expect(q('answer-doubts').textContent).toContain('1');
    await click('answer-doubts');
    expect(m.store.getState().step).toBe('doubts');
    const cardEl = q('doubt-card');
    const first = cardEl.querySelector('.dcard__kicker')!.nextElementSibling as HTMLElement;
    expect(first.getAttribute('data-testid')).toBe('doubt-contradiction');
    expect(first.textContent).toBe('La planche indique « chaudière gaz » dans le local technique : je ne suppose donc pas une pompe à chaleur air/eau avec ballon dans le volume chauffé.');
  });

  it('une question posée et une carte d’hypothèse sur la même donnée : la question l’emporte', async () => {
    newBuild();
    engine.doubts = [OCCASION, card.ventilation({ contradiction: '« VMC simple flux »' })];
    const m = await readPlanche();
    expect(selectAssumptionCards(m.store.getState()).map((d) => d.id)).toEqual(['windows', 'heating']);
    expect(has('field-question', field('ventilation'))).toBe(true);
  });
});

// ───────────────────────────── Dossier ─────────────────────────────

describe('dossier', () => {
  it('le pli des valeurs d’usage montre un groupe « Hypothèses de construction neuve », un « Modifier » par hypothèse', async () => {
    newBuild();
    const m = await readPlanche();
    act(() => m.store.getState().goTo('dossier'));
    const group = q('newbuild-assumptions');
    expect(group.closest('[data-testid="dossier-assumptions"]')).not.toBeNull();
    expect(group.textContent).toContain('Hypothèses de construction neuve');
    expect(all('newbuild-assumption').map((x) => x.getAttribute('data-assumption'))).toEqual(['windows', 'heating', 'ventilation']);
    expect(all('newbuild-edit')).toHaveLength(3);
    const vent = all('newbuild-assumption')[2]!;
    expect(vent.textContent).toContain('Zehnder ComfoAir Q350');
    expect(txt(q('trust', vent))).toBe('hypothèse · construction neuve');

    await click(all('newbuild-edit')[2]!);
    expect(q('assumption-card').getAttribute('data-doubt')).toBe('ventilation');
    await act(async () => {
      unit('zehnder-comfoair-q450').click();
    });
    await click(saveButton());
    // Retour au dossier, d'où l'on venait.
    expect(m.store.getState().step).toBe('dossier');
    expect(has('assumption-dialog')).toBe(false);
    expect(all('newbuild-assumption')[2]!.textContent).toContain('Zehnder ComfoAir Q450');
    expect(q('trust', all('newbuild-assumption')[2]!).getAttribute('data-trust')).toBe('user');
    await click('undo');
    expect(m.store.getState().step).toBe('dossier');
    expect(all('newbuild-assumption')[2]!.textContent).toContain('Zehnder ComfoAir Q350');
  });
});

// ───────────────────────────── Rien ne change ailleurs ─────────────────────────────

describe('bâtiment existant, ou moteur sans hypothèse', () => {
  it('bâtiment existant : les trois questions restent des cartes, sans hypothèse ni règle', async () => {
    engine.occasion = 'existing';
    engine.assumedAnswers = {};
    engine.doubts = [card.windows({ proposal: null }), card.heating(), card.ventilation()];
    engine.assumed = [card.windows({ assumed: true }), card.heating({ assumed: true }), card.ventilation({ assumed: true })];
    const m = await readPlanche();
    expect(selectAssumptionCards(m.store.getState())).toEqual([]);
    expect(has('assume-rule')).toBe(false);
    expect(has('field-assumption')).toBe(false);
    expect(document.querySelector('[data-assumed="new-build"]')).toBeNull();
    expect(q('answer-doubts').textContent).toContain('3');
    act(() => m.store.getState().showDoubt('ventilation'));
    expect(q('doubt-card').getAttribute('data-doubt')).toBe('ventilation');
    // Pas de gamme proposée pour un bâtiment existant.
    expect(has('vent-units')).toBe(false);
    act(() => m.store.getState().goTo('dossier'));
    expect(has('newbuild-assumptions')).toBe(false);
  });

  it('construction neuve mais moteur qui ne rend aucune hypothèse : comme avant', async () => {
    engine.occasion = 'new';
    engine.assumedAnswers = {};
    engine.doubts = [card.windows(), card.heating(), card.ventilation()];
    engine.assumed = [];
    const m = await readPlanche();
    expect(engine.assumedCalls).toBeGreaterThan(0);
    expect(has('assume-rule')).toBe(false);
    expect(has('field-assumption')).toBe(false);
    expect(selectOpenDoubts(m.store.getState()).map((d) => d.id)).toEqual(['windows', 'heating', 'ventilation']);
    expect(has('field-question', field('ventilation'))).toBe(true);
  });

  it('le moteur des hypothèses en échec : aucune carte, l’écran tient', async () => {
    newBuild();
    engine.assumed = [null as unknown as Doubt];
    const m = await readPlanche();
    expect(m.store.getState().step).toBe('overview');
    expect(has('ov-lead')).toBe(true);
  });
});

// ───────────────────────────── Allemand ─────────────────────────────

describe('en allemand', () => {
  it('lignes, règle, carte et ventilation en allemand', async () => {
    newBuild();
    const m = await readPlanche();
    act(() => m.store.getState().setLang('de'));
    expect(txt(q('trust', field('heating')))).toBe('Annahme · Neubau');
    expect(field('glazing').textContent).toContain('Dreifachverglasung');
    expect(field('hotWater').textContent).toContain('Speicher im beheizten Volumen');
    expect(field('ventilation').textContent).toContain('Zu-/Abluftanlage — Zehnder ComfoAir Q350, 104 m³/h');
    expect(q('assume-rule').textContent).toContain('Neubau: Ich gehe von einer Dreifachverglasung');
    expect(q('field-assumption', field('heating')).textContent).toBe('Ändern');
    await click(q('field-assumption', field('ventilation')));
    expect(q('assumption-dialog').textContent).toContain('Diese Annahme ändern');
    expect(q('assumption-save').textContent).toBe('Speichern');
    expect(q('assumption-keep').textContent).toBe('Annahme behalten');
    const q350 = document.querySelector('[data-testid="vent-unit"][data-value="zehnder-comfoair-q350"]')!;
    expect(q350.textContent).toContain('70 bis 270 m³/h · Wärmerückgewinnung 90 % · 0,24 W/(m³/h)');
    expect(q('vent-design').textContent).toContain('Auslegungsvolumenstrom');
    expect(q('vent-source').textContent).toContain('Zertifikat des Passive House Institute');
    expect(q('vent-source').textContent).not.toMatch(/certificat|remplacer/);
    expect(q('assumption-dialog').textContent).not.toMatch(/\b(planche|hypothèse|vous)\b/i);
  });

  it('contradiction en allemand', async () => {
    engine.occasion = 'new';
    engine.assumedAnswers = { ...NEW_BUILD };
    engine.doubts = [card.windows({ contradiction: '„Zweifachverglasung“' })];
    engine.assumed = [];
    const m = await readPlanche();
    act(() => m.store.getState().setLang('de'));
    act(() => m.store.getState().showDoubt('windows'));
    expect(q('doubt-contradiction').textContent).toBe('Das Planblatt zeigt „Zweifachverglasung“: Deshalb gehe ich nicht von einer Dreifachverglasung aus.');
  });
});
