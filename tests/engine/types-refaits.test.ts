/**
 * Types de fenêtres refaits après la réponse sur les hauteurs des baies : ce que l'utilisateur a touché sur la carte
 * des menuiseries (un Uf vidé, un g ou un cadre saisis) reste sur TOUS les types du tableau ; et la carte lit les
 * types que les baies utilisent, jamais le type par défaut qui ne sert pas. Planche synthétique, vrai lecteur PDF.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang, Project } from '../../src/core/types';
import { applyDoubtAnswer, buildAutoProject, collectAssumptionCards, collectDoubts, createEmptyProject, windowTypesInUse } from '../../src/engine';
import { windowValues } from '../../src/ui/shell/components/cards/edits';
import type { PlanDocument } from '../../src/core/types';
import { readPdfDetailed } from '../../src/readers/pdf';
import { fixtureBytes } from '../readers/pdf/helpers';

// Le vrai lecteur PDF : la planche « 2 pages » pose la question des hauteurs des baies (cotes sans hauteur).
const docs = new Map<Lang, PlanDocument>();
beforeAll(async () => {
  for (const lang of ['fr', 'de'] as Lang[]) docs.set(lang, (await readPdfDetailed(fixtureBytes('planche/planche_2pages.pdf'), 'planche_2pages.pdf', { lang })).doc);
});

function start(lang: Lang) {
  const doc = structuredClone(docs.get(lang)!);
  const project = buildAutoProject(doc, createEmptyProject(lang), lang).project;
  const ctx = { reading: doc.reading, sheets: doc.sheets };
  const card = collectAssumptionCards(doc.reading, project, doc.sheets, lang, { confirmed: true }).find((c) => c.id === 'windows')!;
  const heights = (p: Project) => {
    const d = collectDoubts(doc.reading, p, doc.sheets, lang).find((x) => x.id === 'opening-heights')!;
    const value = d.options.some((o) => o.value === 'elevation') ? 'plan+5' : '2,15';
    return applyDoubtAnswer(p, d, value, lang, ctx);
  };
  return { doc, project, ctx, card, heights };
}

describe('hauteurs des baies répondues après la carte des menuiseries', () => {
  it.each(['fr', 'de'] as Lang[])('%s : Uf vidé, g et cadre saisis restent sur tous les types du tableau', (lang) => {
    const { doc, project, ctx, card, heights } = start(lang);
    expect(collectDoubts(doc.reading, project, doc.sheets, lang).map((d) => d.id)).toContain('opening-heights');
    const edited = applyDoubtAnswer(project, card, 'confirm', lang, { ...ctx, windows: { uf: null, g: 0.45, frame: 0.09 } });
    const after = heights(edited);
    const used = windowTypesInUse(after.model).filter((w) => w.geometry);
    expect(used.length).toBeGreaterThan(1);
    for (const w of used) {
      expect(w.uf).toBeNull();
      expect(w.g).toEqual({ value: 0.45, from: 'user' });
      expect(w.geometry!.frameWidth).toEqual({ value: 0.09, from: 'user' });
      // Uf vidé : le Uw n'est plus calculé.
      expect(w.uw ?? null).toBeNull();
      // Le Ug non touché reste une hypothèse.
      expect(w.ug?.from).toBe('default');
    }
  });

  it('un g seul saisi reste aussi (avant : seul un Ug ou un Uw confirmé passait)', () => {
    const { project, ctx, card, heights } = start('fr');
    const after = heights(applyDoubtAnswer(project, card, 'confirm', 'fr', { ...ctx, windows: { g: 0.45 } }));
    for (const w of windowTypesInUse(after.model)) expect(w.g).toEqual({ value: 0.45, from: 'user' });
  });
});

describe('carte des menuiseries : les types que les baies utilisent', () => {
  it('le type par défaut inutilisé ne compte pas : cadre lu sur les types, nombre de types du tableau', () => {
    const { project } = start('fr');
    const used = windowTypesInUse(project.model);
    expect(used.some((w) => w.id === 'window-default')).toBe(false);
    const v = windowValues(project);
    expect(v.types).toBe(used.length);
    expect(v.values.frame).not.toBeNull();
    expect(v.trusts.frame).toBe('assumption');
    expect(v.also.frame).toEqual([]);
  });
});
