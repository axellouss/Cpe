// @vitest-environment jsdom
/**
 * Accueil : l'exemple par défaut est la planche d'autorisation synthétique (parcours automatique), le plan DXF reste
 * proposé en second (parcours guidé). Lecture guidée : un titre distinct de l'écran « lu » et une raison toujours dite.
 * Données inventées.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDocument } from '../../../src/core/types';
import { App } from '../../../src/ui/shell';
import type { SampleKind } from '../../../src/ui/shell/store';
import { houseDoc, testStore } from './helpers';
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
  return { UnsupportedFormatError, documents: new Map<string, unknown>(), calls: [] as string[] };
});

vi.mock('../../../src/readers', () => ({
  UnsupportedFormatError: readers.UnsupportedFormatError,
  readPlanFile: async (f: { name: string }) => {
    readers.calls.push(f.name);
    const found = readers.documents.get(f.name);
    if (!found) throw new Error('lecture impossible');
    return structuredClone(found);
  },
}));

vi.mock('../../../src/ui/plan', async () => {
  const React = await import('react');
  const PlanEditor = () => React.createElement('div', { 'data-testid': 'stub-editor' });
  return { PlanEditor };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: (TestStore & { root: Root; container: HTMLElement }) | null = null;

async function mount(test: TestStore): Promise<TestStore> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<App store={test.store} />);
  });
  mounted = { ...test, root, container };
  return test;
}

const q = (testId: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`élément introuvable : ${testId}`);
  return el;
};
const has = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null;

async function click(testId: string): Promise<void> {
  await act(async () => {
    q(testId).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

/** Exemples servis : la planche (document lu inventé) et le DXF. */
function samples(asked: (SampleKind | undefined)[]): (kind?: SampleKind) => Promise<{ name: string; arrayBuffer: () => Promise<ArrayBuffer> }> {
  return async (kind) => {
    asked.push(kind);
    const name = kind === 'planche' ? 'planche-exemple.pdf' : 'maison-exemple.dxf';
    return { name, arrayBuffer: async () => new ArrayBuffer(4) };
  };
}

beforeEach(() => {
  readers.documents.clear();
  readers.calls.length = 0;
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = (() => undefined) as typeof window.scrollTo;
});

afterEach(async () => {
  if (mounted) {
    const m = mounted;
    await act(async () => {
      m.root.unmount();
    });
    m.container.remove();
    m.store.getState().dispose();
    mounted = null;
  }
  document.body.innerHTML = '';
});

describe('accueil : deux exemples', () => {
  it('« Essayer avec un exemple » ouvre la planche d’autorisation ; le DXF reste proposé en second', async () => {
    const asked: (SampleKind | undefined)[] = [];
    await mount(testStore({ fetchSample: samples(asked) }));
    expect(q('try-sample').textContent).toContain('Essayer avec un exemple');
    expect(q('try-sample').textContent).toContain('planche d’autorisation');
    expect(q('try-sample-dxf').textContent).toBe('ou un plan DXF, parcours guidé');
    // La planche d'exemple est déposée comme une planche : un seul PDF, lu par le lecteur.
    await click('try-sample');
    expect(asked).toEqual(['planche']);
    expect(readers.calls).toEqual(['planche-exemple.pdf']);
  });

  it('le lien DXF charge le plan DXF et mène à la lecture guidée, avec sa raison', async () => {
    const asked: (SampleKind | undefined)[] = [];
    readers.documents.set('maison-exemple.dxf', houseDoc('maison-exemple.dxf'));
    const m = await mount(testStore({ fetchSample: samples(asked) }));
    await click('try-sample-dxf');
    expect(asked).toEqual(['dxf']);
    expect(m.store.getState().step).toBe('read');
    expect(document.querySelector('h1')?.textContent).toBe('Lecture guidée : vérifions le plan ensemble');
    expect(q('format-reason').textContent).toContain('Ce format ne porte pas les annotations d’une planche');
  });

  it('sans précision, l’exemple rechargé reste le DXF (reprise d’un projet né de lui)', async () => {
    const asked: (SampleKind | undefined)[] = [];
    readers.documents.set('maison-exemple.dxf', houseDoc('maison-exemple.dxf'));
    const m = await mount(testStore({ fetchSample: samples(asked) }));
    await act(async () => {
      await m.store.getState().loadSample();
    });
    expect(asked).toEqual(['dxf']);
  });

  it('promesse en positif, en français et en allemand, sans « (s) »', async () => {
    const m = await mount(testStore());
    const fr = document.body.textContent ?? '';
    expect(fr).toContain('Glissez votre planche ici');
    expect(fr).not.toContain('un PDF par étage');
    expect(fr).not.toMatch(/\((s|n|en)\)/);
    act(() => m.store.getState().setLang('de'));
    const de = document.body.textContent ?? '';
    expect(de).toContain('Planblatt hierher ziehen');
    expect(de).toContain('oder ein DXF-Plan, geführter Ablauf');
    expect(de).not.toMatch(/\b(planche|parcours|dont)\b/);
  });
});

describe('lecture guidée', () => {
  it('un DXF déposé : titre distinct de « Voici ce que j’ai lu » et raison du format, dans les deux langues', async () => {
    readers.documents.set('maison.dxf', houseDoc('maison.dxf') as PlanDocument);
    const m = await mount(testStore());
    await act(async () => {
      await m.store.getState().ingestFiles([{ name: 'maison.dxf', arrayBuffer: async () => new ArrayBuffer(4) }]);
    });
    expect(m.store.getState().step).toBe('read');
    expect(document.querySelector('h1')?.textContent).not.toBe('Voici ce que j’ai lu');
    expect(has('format-reason')).toBe(true);
    act(() => m.store.getState().setLang('de'));
    expect(document.querySelector('h1')?.textContent).toBe('Geführtes Lesen: Wir prüfen den Plan gemeinsam');
    expect(q('format-reason').textContent).toContain('Dieses Format trägt nicht die Angaben eines Planblatts');
  });
});
