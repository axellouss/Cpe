// @vitest-environment jsdom
/**
 * Repli de l'interface quand le moteur des hypothèses de construction neuve échoue : aucune carte d'hypothèse, les
 * questions restent posées, l'écran « lu » et le dossier tiennent. Seul collectAssumptionCards est remplacé (il lève) ;
 * le reste du moteur est le vrai. Planche synthétique, données inventées.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDocument } from '../../../src/core/types';
import { App } from '../../../src/ui/shell';
import { selectAssumptionCards, selectOpenDoubts } from '../../../src/ui/shell/store';
import { documentFromTruth } from '../../engine/auto-planche';
import type { Truth } from '../../engine/auto-planche';
import { testStore } from './helpers';

const readers = vi.hoisted(() => ({ documents: new Map<string, unknown>() }));

vi.mock('../../../src/readers', () => ({
  UnsupportedFormatError: class extends Error {},
  readPlanFile: async (f: { name: string }) => {
    const found = readers.documents.get(f.name);
    if (!found) throw new Error('lecture impossible');
    return structuredClone(found);
  },
}));

vi.mock('../../../src/engine', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/engine')>();
  return {
    ...real,
    collectAssumptionCards: () => {
      throw new Error('moteur des hypothèses en échec');
    },
  };
});

vi.mock('../../../src/ui/plan', async () => {
  const React = await import('react');
  return { PlanEditor: () => React.createElement('div', { 'data-testid': 'stub-editor' }) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;
let dispose: (() => void) | null = null;

beforeEach(() => {
  readers.documents.clear();
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = (() => undefined) as typeof window.scrollTo;
});

afterEach(async () => {
  if (root) {
    const r = root;
    await act(async () => {
      r.unmount();
    });
  }
  container?.remove();
  dispose?.();
  root = null;
  container = null;
  dispose = null;
  document.body.innerHTML = '';
});

describe('moteur des hypothèses en échec', () => {
  it('aucune carte d’hypothèse, aucune ligne « construction neuve » ; l’écran « lu » et le dossier tiennent', async () => {
    const truth = structuredClone((await import('../../fixtures/pdf/planche/planche_A1_archicad.truth.json')).default) as unknown as Truth;
    const doc: PlanDocument = documentFromTruth(truth);
    readers.documents.set(doc.fileName, doc);
    const t = testStore();
    dispose = () => t.store.getState().dispose();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const r = root;
    await act(async () => {
      r.render(<App store={t.store} />);
    });
    await act(async () => {
      await t.store.getState().ingestFiles([{ name: doc.fileName, arrayBuffer: async () => new ArrayBuffer(4) }]);
    });
    expect(t.store.getState().step).toBe('overview');
    expect(selectAssumptionCards(t.store.getState())).toEqual([]);
    expect(document.querySelector('[data-testid="field-assumption"]')).toBeNull();
    expect(document.querySelector('[data-testid="ov-lead"]')).not.toBeNull();
    expect(selectOpenDoubts(t.store.getState()).length).toBeGreaterThan(0);
    act(() => t.store.getState().goTo('dossier'));
    expect(document.querySelector('[data-testid="dossier-sheets"]')).not.toBeNull();
    // Le dossier du moteur liste encore les hypothèses (sans « Modifier », faute de carte).
    expect(document.querySelectorAll('[data-testid="newbuild-edit"]')).toHaveLength(0);
  });
});
