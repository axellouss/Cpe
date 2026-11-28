/**
 * Cartes de doute et reprise du parcours automatique, en logique pure : couches et λ changées sur la carte (U qui
 * suit), menuiseries, réponses d'installation, propositions acceptables d'un geste, nom des vues, planche gardée avec
 * le projet (forme allégée, relecture prudente, ancien enregistrement sans elle). Données inventées.
 */
import { describe, expect, it } from 'vitest';
import type { ReadView } from '../../../src/core/reading';
import { emptyReading } from '../../../src/core/reading';
import type { Construction, Project } from '../../../src/core/types';
import { createEmptyProject, precalculatedU } from '../../../src/engine';
import type { Doubt } from '../../../src/engine';
import { bulkAcceptable, viewName } from '../../../src/ui/shell/auto';
import { lightPlanche, restoredDocument, sanitizeMarks, sanitizePlanche } from '../../../src/ui/shell/autosave';
import { applyLayerEdits, applyWindowValues, layerKey, materialWalls, parseDecimal, withUserAnswers } from '../../../src/ui/shell/components/cards/edits';
import { doc, rect, sheet } from './helpers';

function wall(): Construction {
  return {
    id: 'mur-a',
    name: 'Mur inventé',
    category: 'wall',
    luxeebType: 'aussenwand',
    u: null,
    layers: [
      { name: 'Béton', material: 'beton', lambda: { value: 2.1, from: 'default', confidence: 0 }, thicknessCm: { value: 24, from: 'plan' }, planText: '24cm Béton', doubt: 'coulé ou en blocs ?' },
      { name: 'EPS', material: 'eps', lambda: { value: 0.032, from: 'default', confidence: 0 }, thicknessCm: { value: 20, from: 'plan' }, planText: '20cm EPS' },
    ],
  };
}

function project(): Project {
  const p = createEmptyProject('fr');
  const c = wall();
  c.u = precalculatedU(c);
  return { ...p, model: { ...p.model, constructions: [c, { id: 'vide', name: 'Mur vers garage', category: 'wall', u: null }] } };
}

const doubt = (extra: Partial<Doubt>): Doubt => ({
  id: 'windows',
  sheet: 'windows',
  impact: 'high',
  grouped: true,
  datum: 'x',
  question: 'x ?',
  proposal: null,
  options: [],
  details: [],
  effect: null,
  effectShare: null,
  confidence: 0,
  signals: [],
  ...extra,
});

describe('carte des matériaux', () => {
  it('montre les couches par paroi, la paroi sans composition en tête « à saisir », la couche douteuse marquée', () => {
    const walls = materialWalls(project(), null);
    expect(walls[0]).toMatchObject({ id: 'vide', missing: true });
    const w = walls.find((x) => x.id === 'mur-a')!;
    expect(w.rows.map((r) => r.label)).toEqual(['24cm Béton', '20cm EPS']);
    expect(w.rows[0]!.doubt).toContain('blocs');
    expect(w.doubtful).toBe(true);
    expect(w.u).toBeGreaterThan(0);
  });

  it('changer le matériau d’UNE couche reprend sa λ de la bibliothèque et refait le U ; la couche n’est plus douteuse', () => {
    const p = project();
    const before = materialWalls(p, null).find((x) => x.id === 'mur-a')!.u!;
    const edits = { [layerKey('mur-a', 0)]: { material: 'bloc-beton' as const } };
    const preview = materialWalls(p, null, edits).find((x) => x.id === 'mur-a')!;
    expect(preview.rows[0]!.lambda).toBe(0.484);
    expect(preview.rows[0]!.doubt).toBeNull();
    expect(preview.u!).toBeLessThan(before);
    const next = applyLayerEdits(p, edits, 'fr');
    const layer = next.model.constructions.find((c) => c.id === 'mur-a')!.layers![0]!;
    expect(layer).toMatchObject({ material: 'bloc-beton', lambda: { value: 0.484, from: 'user' } });
    expect(layer.doubt).toBeUndefined();
    // L'autre couche n'a pas bougé.
    expect(next.model.constructions.find((c) => c.id === 'mur-a')!.layers![1]!.lambda?.from).toBe('default');
  });

  it('une λ saisie l’emporte ; un champ vidé laisse la λ à choisir dans LuxEeB-Tool (jamais inventée)', () => {
    const p = applyLayerEdits(project(), { [layerKey('mur-a', 1)]: { lambda: 0.031 } }, 'fr');
    expect(p.model.constructions[0]!.layers![1]!.lambda).toEqual({ value: 0.031, from: 'user' });
    const empty = applyLayerEdits(project(), { [layerKey('mur-a', 1)]: { lambda: null } }, 'fr');
    expect(empty.model.constructions[0]!.layers![1]!.lambda).toBeNull();
    expect(empty.model.constructions[0]!.u).toBeNull();
  });

  it('lit les nombres écrits avec une virgule', () => {
    expect(parseDecimal('0,035')).toBe(0.035);
    expect(parseDecimal('abc')).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });
});

describe('menuiseries et installations', () => {
  it('Ug, Uf, g et U des portes donnés sur la carte prennent la provenance « vous »', () => {
    const p = createEmptyProject('fr');
    const door = p.model.constructions.find((c) => c.category === 'door');
    const next = applyWindowValues(p, { ug: 0.6, uf: 0.9, g: 0.45 }, door ? { [door.id]: 1.1 } : {});
    for (const w of next.model.windowTypes) {
      expect(w.ug).toEqual({ value: 0.6, from: 'user' });
      expect(w.g).toEqual({ value: 0.45, from: 'user' });
    }
    if (door) expect(next.model.constructions.find((c) => c.id === door.id)!.u).toEqual({ value: 1.1, from: 'user' });
  });

  it('une réponse d’installation donnée sur la carte n’est plus une proposition', () => {
    const p = createEmptyProject('fr');
    const proposed = { ...p, answers: { ...p.answers, heatEmission: 'floor-heating' as const, proposed: { heatEmission: { confidence: 0, source: 'usage' } } } };
    const next = withUserAnswers(proposed, { heatEmission: 'radiators' });
    expect(next.answers.heatEmission).toBe('radiators');
    expect(next.answers.proposed).toBeUndefined();
  });
});

describe('accepter les propositions d’un geste', () => {
  it('jamais une question sans proposition, jamais une question qui porte sur le plan', () => {
    const list = [
      doubt({ id: 'materials', proposal: null }),
      doubt({ id: 'windows', proposal: { value: 'triple-new', label: 'Triple' } }),
      doubt({ id: 'heating', proposal: null }),
      doubt({ id: 'scale', grouped: false, proposal: { value: 'confirm', label: '1:100' } }),
      doubt({ id: 'thermal-bridges', proposal: { value: '0.10', label: 'Forfait' } }),
    ];
    expect(bulkAcceptable(list).map((d) => d.id)).toEqual(['windows', 'thermal-bridges']);
  });
});

describe('nom des vues', () => {
  const v = (title: string | null, kind: ReadView['kind'] = 'elevation'): Pick<ReadView, 'kind' | 'storeyRank' | 'title'> => ({ kind, storeyRank: null, title });
  it('titre lu en casse de phrase, sigles gardés ; sans titre, le genre de la vue', () => {
    expect(viewName(v('FAÇADE AVANT'), 'fr')).toBe('Façade avant');
    expect(viewName(v('COUPE AA', 'section'), 'fr')).toBe('Coupe AA');
    expect(viewName(v('ANSICHT SÜD'), 'de')).toBe('Ansicht Süd');
    // Une planche française lue en allemand garde ses mots.
    expect(viewName(v('PLAN REZ-DE-CHAUSSÉE', 'floor-plan'), 'de')).toBe('Plan rez-de-chaussée');
    expect(viewName(v(null), 'fr')).toBe('Façade');
  });
});

describe('planche gardée avec le projet', () => {
  const loaded = () => {
    const reading = { ...emptyReading(), views: [{ id: 'p1-floor-plan1', page: 1, kind: 'floor-plan' as const, title: 'PLAN REZ', titleBox: null, storeyRank: 0, sides: null, box: { minX: 0, minY: 0, maxX: 100, maxY: 100 }, buildingBox: null, sheetId: 'rez', confidence: 0.9, sources: [], doubts: [] }], log: ['journal'] };
    const s = { ...sheet('rez', 'Rez', { outline: rect(10, 8), imageUrl: 'blob:inventee' }), page: 1, segments: new Float32Array([0, 0, 1, 1]), texts: [{ text: 'Séjour', x: 1, y: 1, height: 1 }] };
    return { id: 'planche.pdf', signature: 'sig', doc: doc('planche.pdf', [s], { kind: 'pdf', reading }) };
  };

  it('forme allégée : ni traits, ni textes, ni image, ni journal ; relue à l’identique', () => {
    const light = lightPlanche(loaded())!;
    const json = JSON.stringify(light);
    expect(json).not.toContain('blob:inventee');
    expect(json).not.toContain('Séjour');
    expect(json).not.toContain('journal');
    const back = sanitizePlanche(JSON.parse(json))!;
    expect(back.reading.views).toHaveLength(1);
    expect(back.sheets[0]!.id).toBe('rez');
    const d = restoredDocument(back);
    expect(d).toMatchObject({ id: 'planche.pdf', restored: true, urls: [], signature: 'sig' });
    expect(d.doc.reading?.views[0]!.id).toBe('p1-floor-plan1');
  });

  it('relecture prudente : une forme inattendue est écartée sans perdre les autres repères', () => {
    expect(sanitizePlanche({ v: 1, docId: 'x', fileName: 'x', reading: { views: 'non' }, sheets: [] })).toBeNull();
    expect(sanitizePlanche({ v: 99 })).toBeNull();
    const marks = sanitizeMarks({ flow: 'auto', asked: ['materials'], planche: { v: 1 } });
    expect(marks.flow).toBe('auto');
    expect(marks.asked).toEqual(['materials']);
    expect(marks.planche).toBeUndefined();
  });

  it('ancien enregistrement sans planche : relu sans perte', () => {
    const marks = sanitizeMarks({ flow: 'auto', doubts: { materials: { value: 'confirm', stamp: 's', via: 'card' } } });
    expect(marks.doubts?.materials?.value).toBe('confirm');
    expect(marks.planche).toBeUndefined();
  });
});
