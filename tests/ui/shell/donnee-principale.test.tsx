// @vitest-environment jsdom
/**
 * Donnée principale d'une carte (générateur, système de ventilation, triple vitrage) : non touchée, elle garde sa
 * base (hypothèse ou lu) ; et la carte du chauffage montre ce que le dossier écrira. VRAI moteur ; seuls les lecteurs
 * (vérité des planches synthétiques) et l'éditeur de plan sont simulés. Données inventées.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDocument } from '../../../src/core/types';
import { isNewBuildAssumed } from '../../../src/engine';
import { App } from '../../../src/ui/shell';
import { selectProject } from '../../../src/ui/shell/store';
import { documentFromTruth, writeTextsOnPlan } from '../../engine/auto-planche';
import type { PlancheName, Truth } from '../../engine/auto-planche';
import { answerTrust } from '../../../src/ui/shell/components/cards/edits';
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


const openCard = async (row: string): Promise<void> => click(q('field-assumption', field(row)));

describe('« Modifier » : la donnée principale non touchée garde sa base', () => {
  it('Chauffage, seule l’émission changée : la pompe à chaleur reste une hypothèse (jamais « vous »)', async () => {
    const m = await read('planche_A1_archicad');
    await openCard('heating');
    await pick(choice('heat-emission', 'radiators'));
    await click(saveButton());
    const a = answers(m);
    expect(a.heatEmission).toBe('radiators');
    expect(a.heatGenerator).toBe('heat-pump-air');
    expect(isNewBuildAssumed(a, 'heatGenerator')).toBe(true);
  });

  it('Ventilation, seul le débit changé : la double flux reste une hypothèse', async () => {
    const m = await read('planche_A1_archicad');
    await openVentilation();
    await type(q('vent-flow'), '120');
    await click(saveButton());
    const a = answers(m);
    expect(a.ventilationFlow).toBe(120);
    expect(a.proposed?.['ventilationFlow']).toBeUndefined();
    expect(isNewBuildAssumed(a, 'ventilation')).toBe(true);
  });

  it('Vitrage, seul g changé : le triple vitrage reste une hypothèse', async () => {
    const m = await read('planche_A2_de_titres_dessus', [], 'de');
    await openCard('glazing');
    await type(q('windows-g'), '0,45');
    await click(saveButton());
    expect(isNewBuildAssumed(answers(m), 'windowGeneration')).toBe(true);
  });

  it('Chauffage, un autre générateur choisi : il devient « vous »', async () => {
    const m = await read('planche_A1_archicad');
    await openCard('heating');
    await pick(choice('heat-gen', 'pellets'));
    await click(saveButton());
    const a = answers(m);
    expect(a.heatGenerator).toBe('pellets');
    expect(a.proposed?.['heatGenerator']).toBeUndefined();
  });
});

describe('question posée par la planche : la carte montre ce que le dossier écrira, une valeur lue validée reste lue', () => {
  it('« PAC sol/eau » : émission, régime et ballon montrés tels que retenus ; validé sans changement, le générateur reste lu', async () => {
    const m = await read('planche_A1_archicad', ['PAC sol/eau']);
    act(() => m.store.getState().showDoubt('heating'));
    expect(q('doubt-card').getAttribute('data-doubt')).toBe('heating');
    // Ce que la carte montre est ce que le moteur retiendra : jamais « à saisir » pour une valeur que le dossier remplit.
    expect(choice('heat-emission', 'floor-heating').checked).toBe(true);
    expect(tag('heat-emission')).toBe('assumption');
    expect(choice('heat-temps', '35/28').checked).toBe(true);
    expect(tag('heat-temps')).toBe('assumption');
    expect(tag('heat-tank')).toBe('assumption');
    await click('doubt-ok');
    const a = answers(m);
    expect(a.heatGenerator).toBe('heat-pump-ground');
    expect(answerTrust(a, 'heatGenerator')).toBe('read');
    expect(a.heatEmission).toBe('floor-heating');
    expect(answerTrust(a, 'heatEmission')).toBe('assumption');
  });

  it('« VMC simple flux » validée sans changement : l’extraction reste lue', async () => {
    const m = await read('planche_A1_archicad', ['VMC simple flux']);
    act(() => m.store.getState().showDoubt('ventilation'));
    await click('doubt-ok');
    const a = answers(m);
    expect(a.ventilation).toBe('exhaust');
    expect(answerTrust(a, 'ventilation')).toBe('read');
  });
});

describe('pastille d’étiquette', () => {
  it('« hypothèse · construction neuve » : espaces insécables autour du point (jamais « hypothèse· … », jamais le point en début de ligne)', async () => {
    await read('planche_A1_archicad');
    const text = q('trust', field('glazing')).textContent ?? '';
    expect(text).toContain('\u00a0·\u00a0');
    expect(text).not.toMatch(/\S·|·\S/);
  });
});
