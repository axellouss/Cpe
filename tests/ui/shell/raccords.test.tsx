// @vitest-environment jsdom
/**
 * Raccords entre le moteur et l'interface (cartes, dialogue « Modifier », écran « lu », dossier) : chaque carte
 * n'envoie que ce que l'utilisateur a touché, et seul cela devient « vous ». VRAI moteur ; seuls les lecteurs
 * (vérité des planches synthétiques) et l'éditeur de plan sont simulés. Données inventées.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDocument } from '../../../src/core/types';
import { collectAssumptionCards, collectDoubts, createEmptyProject, isNewBuildAssumed, windowTypeHypothesis } from '../../../src/engine';
import { App } from '../../../src/ui/shell';
import { selectAssumptionCards, selectOpenDoubts, selectProject, selectProjectDocuments, selectReading } from '../../../src/ui/shell/store';
import { documentFromTruth, writeTextsOnPlan } from '../../engine/auto-planche';
import type { PlancheName, Truth } from '../../engine/auto-planche';
import { answerTrust, windowValues } from '../../../src/ui/shell/components/cards/edits';
import { testStore } from './helpers';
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

vi.mock('../../../src/ui/plan', async () => {
  const React = await import('react');
  type Props = import('../../../src/ui/plan').PlanEditorProps;
  const PlanEditor = (props: Props) => React.createElement('div', { 'data-testid': 'stub-editor', 'data-tool': props.tool });
  return { PlanEditor };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

async function unmount(m: Mounted): Promise<void> {
  await act(async () => {
    m.root.unmount();
  });
  m.container.remove();
  m.store.getState().dispose();
  mounted = null;
}

const q = (testId: string, scope: ParentNode = document): HTMLElement => {
  const el = scope.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`élément introuvable : ${testId}`);
  return el;
};
const has = (testId: string, scope: ParentNode = document): boolean => scope.querySelector(`[data-testid="${testId}"]`) !== null;
const input = (testId: string): HTMLInputElement => q(testId) as HTMLInputElement;
const field = (id: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="field"][data-field="${id}"]`);
  if (!el) throw new Error(`ligne introuvable : ${id}`);
  return el;
};
/** Étiquette affichée d'une valeur de la carte (lu, vous, hypothèse, à saisir). */
const tag = (name: string): string | null => document.querySelector(`[data-testid="card-trust"][data-field="${name}"]`)?.getAttribute('data-trust') ?? null;

async function click(target: HTMLElement | string): Promise<void> {
  const el = typeof target === 'string' ? q(target) : target;
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

async function type(el: HTMLElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const radio = (selector: string): HTMLInputElement => {
  const el = document.querySelector<HTMLInputElement>(`${selector} input`);
  if (!el) throw new Error(`choix introuvable : ${selector}`);
  return el;
};
const unit = (value: string): HTMLInputElement => radio(`[data-testid="vent-unit"][data-value="${value}"]`);
const choice = (group: string, value: string): HTMLInputElement => radio(`[data-testid="doubt-choice"][data-group="${group}"][data-value="${value}"]`);
async function pick(el: HTMLInputElement): Promise<void> {
  await act(async () => {
    el.click();
  });
}
const saveButton = (): HTMLButtonElement => q('assumption-save') as HTMLButtonElement;

const TRUTHS: Record<'planche_A1_archicad' | 'planche_A2_de_titres_dessus', () => Promise<{ default: unknown }>> = {
  planche_A1_archicad: () => import('../../fixtures/pdf/planche/planche_A1_archicad.truth.json'),
  planche_A2_de_titres_dessus: () => import('../../fixtures/pdf/planche/planche_A2_de_titres_dessus.truth.json'),
};

async function read(name: Extract<PlancheName, keyof typeof TRUTHS>, texts: string[] = [], lang: 'fr' | 'de' = 'fr'): Promise<Mounted> {
  const m = await mount();
  if (lang === 'de') act(() => m.store.getState().setLang('de'));
  const doc: PlanDocument = documentFromTruth(structuredClone((await TRUTHS[name]()).default) as Truth);
  if (texts.length > 0) writeTextsOnPlan(doc, texts.map((text) => ({ text })), lang);
  readers.documents.set(doc.fileName, doc);
  await act(async () => {
    await m.store.getState().ingestFiles([{ name: doc.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
  });
  expect(m.store.getState().step).toBe('overview');
  return m;
}

const answers = (m: Mounted) => selectProject(m.store.getState()).answers;
const openVentilation = async (): Promise<void> => click(q('field-assumption', field('ventilation')));

beforeEach(() => {
  readers.documents.clear();
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = (() => undefined) as typeof window.scrollTo;
});

afterEach(async () => {
  if (mounted) await unmount(mounted);
  document.body.innerHTML = '';
});

// ───────────────────────────── R5 : cartes champ par champ ─────────────────────────────

const openCard = async (row: string): Promise<void> => click(q('field-assumption', field(row)));

describe('chauffage et menuiseries : seul ce que l’utilisateur touche devient « vous »', () => {
  it('« Modifier » Chauffage, seule l’émission changée : températures, eau chaude et ballon restent des hypothèses', async () => {
    const m = await read('planche_A1_archicad');
    await openCard('heating');
    await pick(choice('heat-emission', 'radiators'));
    await click(saveButton());
    const a = answers(m);
    expect(a.heatEmission).toBe('radiators');
    expect(a.proposed?.['heatEmission']).toBeUndefined();
    for (const k of ['hotWater', 'hotWaterStorageInside'] as const) expect(isNewBuildAssumed(a, k)).toBe(true);
    // Le régime 35/28 supposé est celui d'un plancher chauffant : avec des radiateurs, il est à saisir.
    expect(a.emissionTemps ?? null).toBeNull();
    // Rouvert : les valeurs non touchées sont toujours étiquetées « hypothèse ».
    await openCard('heating');
    expect(tag('heat-emission')).toBe('user');
    expect(tag('heat-temps')).toBe('missing');
    expect(tag('heat-water')).toBe('assumption');
    expect(tag('heat-tank')).toBe('assumption');
  });

  it('« Modifier » Vitrage, seul Uf vidé : Uf et Uw à saisir, Ug, g et cadre restent des hypothèses (jamais « vous »)', async () => {
    const m = await read('planche_A1_archicad');
    await openCard('glazing');
    await type(q('windows-uf'), '');
    await click(saveButton());
    const types = selectProject(m.store.getState()).model.windowTypes.filter((w) => w.geometry);
    expect(types.length).toBeGreaterThan(0);
    for (const w of types) {
      expect(w.uf ?? null).toBeNull();
      expect(w.uw ?? null).toBeNull();
      expect(w.ug?.from).toBe('default');
      expect(w.g?.from).toBe('default');
      expect(w.geometry!.frameWidth.from).toBe('default');
    }
    await openCard('glazing');
    expect(tag('windows-ug')).toBe('assumption');
    expect(tag('windows-g')).toBe('assumption');
    expect(tag('windows-uf')).toBe('missing');
  });

  it('« Modifier » Vitrage, Ug saisi seul : Ug « vous », le reste garde son étiquette', async () => {
    const m = await read('planche_A2_de_titres_dessus', [], 'de');
    await openCard('glazing');
    await type(q('windows-ug'), '0,6');
    await click(saveButton());
    for (const w of selectProject(m.store.getState()).model.windowTypes.filter((x) => x.geometry)) {
      expect(w.ug).toEqual({ value: 0.6, from: 'user' });
      expect(w.uf?.from).toBe('default');
      expect(w.g?.from).toBe('default');
    }
  });
});

// ───────────────────────────── R4 : valeur vidée, une seule marque (celle du moteur) ─────────────────────────────

describe('ventilation : une valeur vidée garde la marque du moteur ; un autre appareil choisi lève celles de ses valeurs', () => {
  it('rendement et débit vidés, puis le Q450 choisi : rendement et puissance du certificat du Q450 (hypothèses), débit toujours vide', async () => {
    const m = await read('planche_A1_archicad');
    await openVentilation();
    await type(q('vent-recovery'), '');
    await type(q('vent-flow'), '');
    await click(saveButton());
    expect(answers(m).heatRecovery ?? null).toBeNull();
    expect(answers(m).ventilationFlow ?? null).toBeNull();
    expect(answers(m).clearedByUser).toEqual(expect.arrayContaining(['heatRecovery', 'ventilationFlow']));
    // Rouvert : toujours vides (la carte ne renvoie rien de spécial, le moteur garde la marque).
    await openVentilation();
    expect(input('vent-recovery').value).toBe('');
    expect(tag('vent-recovery')).toBe('missing');
    await pick(unit('zehnder-comfoair-q450'));
    expect(input('vent-recovery').value).toBe('88');
    expect(tag('vent-recovery')).toBe('assumption');
    expect(input('vent-flow').value).toBe('');
    await click(saveButton());
    const a = answers(m);
    expect(a.heatRecovery).toBeCloseTo(0.88, 6);
    expect(isNewBuildAssumed(a, 'heatRecovery')).toBe(true);
    expect(a.fanPower).toBeCloseTo(0.21, 6);
    expect(a.ventilationFlow ?? null).toBeNull();
    expect(a.clearedByUser ?? []).not.toContain('heatRecovery');
  });

  it('l’appareil vidé passe par la même marque : il ne revient pas après un changement de An', async () => {
    const m = await read('planche_A1_archicad');
    const card = selectAssumptionCards(m.store.getState()).find((d) => d.id === 'ventilation')!;
    act(() => m.store.getState().saveAssumption(card, 'balanced-hr', undefined, { ventilation: { ventilationUnit: null } }));
    expect(answers(m).ventilationUnit ?? null).toBeNull();
    expect(answers(m).clearedByUser).toContain('ventilationUnit');
    const stair = selectOpenDoubts(m.store.getState()).find((d) => d.id === 'an-unlabelled');
    if (stair) act(() => m.store.getState().answerDoubt(stair, 'include'));
    expect(answers(m).ventilationUnit ?? null).toBeNull();
    await openVentilation();
    expect(has('vent-unit-empty')).toBe(true);
  });
});

// ───────────────────────────── R3 : une seule lecture des propositions ─────────────────────────────

describe('étiquette d’une réponse proposée : la même règle que les exports', () => {
  it('proposition `read` de confiance nulle = lu ; proposition `tool` = hypothèse, même avec une confiance', () => {
    const base = createEmptyProject('fr');
    const a = {
      ...base.answers,
      thermalMass: 'heavy' as const,
      heatEmission: 'floor-heating' as const,
      proposed: { thermalMass: { confidence: 0, source: 'compositions', read: true as const }, heatEmission: { confidence: 0.6, source: 'usage', tool: true as const } },
    };
    expect(answerTrust(a, 'thermalMass')).toBe('read');
    expect(answerTrust(a, 'heatEmission')).toBe('assumption');
  });
});

// ───────────────────────────── R2 : une valeur lue puis validée reste lue ─────────────────────────────

const windowsRow = (id?: string): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('[data-testid="dossier-sheet"][data-sheet="windows"] [data-testid="dossier-row"]')].filter((r) => !id || r.getAttribute('data-row') === id);

describe('vitrage écrit sur la planche, carte validée : la valeur reste « lu », la carte ne revient pas', () => {
  it('« Triple vitrage Uw 0,80 » écrit, puis « Enregistrer » sans rien changer : Uw 0,80 lu, jamais « vous » ; ni question ni carte supposée', async () => {
    const m = await read('planche_A1_archicad', ['Triple vitrage Uw 0,80 W/m²K']);
    const before = selectProject(m.store.getState()).model.windowTypes.filter((w) => w.geometry);
    expect(before.every((w) => w.uw?.from === 'plan' && w.uw.value === 0.8)).toBe(true);
    await openCard('glazing');
    await click(saveButton());
    const types = selectProject(m.store.getState()).model.windowTypes.filter((w) => w.geometry);
    for (const w of types) {
      expect(w.uw?.value).toBe(0.8);
      expect(w.uw?.from).toBe('plan');
      expect(w.ug?.from).toBe('default');
    }
    const state = m.store.getState();
    expect(selectOpenDoubts(state).some((d) => d.id === 'windows')).toBe(false);
    const project = selectProject(state);
    const { reading } = selectReading(state);
    const sheets = selectProjectDocuments(state).flatMap((d) => d.doc.sheets);
    expect(collectDoubts(reading, project, sheets, 'fr').some((d) => d.id === 'windows')).toBe(false);
    expect(collectAssumptionCards(reading, project, sheets, 'fr').some((d) => d.id === 'windows')).toBe(false);
    // Dossier, feuille 4 : chaque ligne dit « lu » (Uw et dimensions) avec ses valeurs supposées, jamais « vous ».
    act(() => m.store.getState().goTo('dossier'));
    const rows = windowsRow();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(q('trust', r).getAttribute('data-trust')).toBe('read');
      expect(q('trust', r).getAttribute('data-also') ?? '').not.toContain('user');
      expect(Number(q('trust', r).getAttribute('data-assumed'))).toBeGreaterThan(0);
    }
  });
});

// ───────────────────────────── M12 : étiquettes de la carte sur tous les types ─────────────────────────────

describe('carte des menuiseries : une étiquette vaut pour tous les types de fenêtres', () => {
  it('Ug lu sur un type, supposé sur l’autre : base mixte « lu + hypothèse »', () => {
    const p = createEmptyProject('fr');
    const a = windowTypeHypothesis('a', 'A', 1.2, 1.4, 'fr');
    const b = windowTypeHypothesis('b', 'B', 2.0, 1.4, 'fr');
    const project = { ...p, model: { ...p.model, windowTypes: [{ ...a, ug: { value: 0.6, from: 'plan' as const, confidence: 0.6 } }, b] } };
    const v = windowValues(project);
    expect(v.trusts.ug).toBe('read');
    expect(v.also.ug).toEqual(['assumption']);
    expect(v.trusts.uf).toBe('assumption');
    expect(v.also.uf).toEqual([]);
  });
});

// ───────────────────────────── M6 : neuf → existant, les valeurs du triple vitrage partent ─────────────────────────────

describe('neuf → existant : les valeurs d’usage du triple vitrage quittent les fenêtres, la question revient', () => {
  it('planche neuve lue, puis « existant » : ni Ug ni g supposés, la question du vitrage est posée ; retour au neuf : l’hypothèse revient', async () => {
    const m = await read('planche_A1_archicad');
    act(() => m.store.getState().changeOccasion('existing'));
    const types = selectProject(m.store.getState()).model.windowTypes.filter((w) => w.geometry);
    expect(types.length).toBeGreaterThan(0);
    for (const w of types) {
      expect(w.ug ?? null).toBeNull();
      expect(w.g ?? null).toBeNull();
      expect(w.uw ?? null).toBeNull();
    }
    expect(selectOpenDoubts(m.store.getState()).some((d) => d.id === 'windows')).toBe(true);
    act(() => m.store.getState().changeOccasion('new'));
    for (const w of selectProject(m.store.getState()).model.windowTypes.filter((x) => x.geometry)) expect(w.ug).toMatchObject({ value: 0.5, from: 'default' });
    expect(selectAssumptionCards(m.store.getState()).some((d) => d.id === 'windows')).toBe(true);
  });
});

// ───────────────────────────── M10 : débit au-delà de toute la gamme, appareil choisi ─────────────────────────────

describe('ventilation : débit au-delà de toute la gamme avec un appareil choisi', () => {
  it('Q600 choisi, 500 m³/h saisis : « dépasse la gamme » ET l’avertissement précis (« plus que son maximum de 460 m³/h »)', async () => {
    await read('planche_A1_archicad');
    await openVentilation();
    await pick(unit('zehnder-comfoair-q600'));
    await type(q('vent-flow'), '500');
    expect(has('vent-beyond')).toBe(true);
    expect(has('vent-out-of-range')).toBe(true);
    expect(q('vent-out-of-range').getAttribute('data-range')).toBe('above');
    expect(q('vent-out-of-range').textContent).toContain('460');
  });
});

// ───────────────────────────── M13 : le message « Enregistré » ne recouvre pas le dialogue suivant ─────────────────────────────

describe('message « Enregistré : … » et dialogue suivant', () => {
  it('le message d’un enregistrement est retiré quand un autre dialogue « Modifier » s’ouvre', async () => {
    const m = await read('planche_A1_archicad');
    await openCard('heating');
    await click(saveButton());
    expect(m.store.getState().toast?.text ?? '').toMatch(/Enregistré/);
    expect(document.querySelector('.toast')).not.toBeNull();
    await openVentilation();
    expect(m.store.getState().toast).toBeNull();
    expect(document.querySelector('.toast')).toBeNull();
    expect(has('assumption-save')).toBe(true);
  });
});
