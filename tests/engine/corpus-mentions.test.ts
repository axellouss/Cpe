/**
 * Le CORPUS FIGÉ des mentions (tests/semantics/corpus/mentions.ts), jugé par la règle de prudence : pour chaque
 * mention posée sur une planche synthétique, les questions de la règle « construction neuve », ce qui est lu (base
 * « lu » au dossier, avec sa valeur), et ce qui ne doit jamais l'être. Un tableau lisible des écarts est affiché.
 * Les limites connues sont des tests attendus en échec (it.fails) : elles restent visibles.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DossierBasis } from '../../src/core/cpe';
import type { Lang, ProjectAnswers } from '../../src/core/types';
import { buildAutoProject, collectDoubts, createEmptyProject } from '../../src/engine';
import { buildDossier } from '../../src/export';
import { answerProvenance } from '../../src/export/answers';
import { basisOfProvenance } from '../../src/core/cpe';
import { documentFromTruth, readPlancheTruth, writeTextsOnPlan, type PlancheName, type TextPlace, type Truth } from './auto-planche';
import { CLES, MENTIONS, type Cle, type Mention, type Valeur } from '../semantics/corpus/mentions';

const NAMES: Record<Mention['planche'], PlancheName> = { A1: 'planche_A1_archicad', A2: 'planche_A2_de_titres_dessus' };
const truths = new Map<PlancheName, Truth>();
beforeAll(async () => {
  for (const n of Object.values(NAMES)) truths.set(n, await readPlancheTruth(n));
});

/** Champ du dossier qui montre chaque réponse (section, champ) ; le vitrage n'a pas de champ : sa base vient de la réponse. */
const FIELD: Partial<Record<Cle, [string, string]>> = {
  heatGenerator: ['heating', 'generator'],
  heatEmission: ['heating', 'emission'],
  emissionTemps: ['heating', 'temps'],
  hotWater: ['hotWater', 'hotWater'],
  hotWaterStorageInside: ['hotWater', 'storageInside'],
  ventilation: ['ventilation', 'kind'],
  ventilationUnit: ['ventilation', 'unit'],
  ventilationFlow: ['ventilation', 'flow'],
  heatRecovery: ['ventilation', 'recovery'],
  fanPower: ['ventilation', 'power'],
  airtightness: ['ventilation', 'airtightness'],
};

const NB_IDS = ['heating', 'windows', 'ventilation'];

interface Observed {
  q: string;
  bases: Record<Cle, DossierBasis | 'vide'>;
  values: Record<Cle, unknown>;
}

function placeOf(raw: string): { text: string; place?: TextPlace; view?: number } {
  if (raw.endsWith('@2')) return { text: raw.slice(0, -2), view: 1 };
  if (raw.endsWith('@out')) return { text: raw.slice(0, -4), place: 'outside' };
  if (raw.endsWith('@unh')) return { text: raw.slice(0, -4), place: 'unheated' };
  return { text: raw };
}

function observe(c: Mention): Observed {
  const lang: Lang = c.langue;
  const doc = writeTextsOnPlan(documentFromTruth(structuredClone(truths.get(NAMES[c.planche])!)), c.textes.map(placeOf), lang);
  const project = buildAutoProject(doc, createEmptyProject(lang), lang).project;
  const q = collectDoubts(doc.reading, project, doc.sheets, lang)
    .map((d) => d.id)
    .filter((id) => NB_IDS.includes(id))
    .sort()
    .join('+');
  const dossier = buildDossier(project, doc.sheets, lang, { reading: doc.reading! });
  const a = project.answers as ProjectAnswers & Record<string, unknown>;
  const bases = {} as Observed['bases'];
  const values = {} as Observed['values'];
  for (const k of CLES) {
    values[k] = a[k] ?? null;
    const at = FIELD[k];
    if (at) {
      const field = dossier.sections.find((s) => s.key === at[0])?.fields.find((f) => f.key === at[1]);
      bases[k] = field?.value.basis ?? 'vide';
    } else {
      const v = a[k];
      bases[k] = v === null || v === undefined || v === '' ? 'vide' : (basisOfProvenance(answerProvenance(a, k).from) ?? 'vide');
    }
  }
  return { q, bases, values };
}

/** Écarts entre l'observé et l'attendu de la règle (liste vide : conforme). */
function gaps(c: Mention, o: Observed): string[] {
  const out: string[] = [];
  if (o.q !== c.q) out.push(`questions [${o.q}] au lieu de [${c.q}]`);
  const libre = new Set<Cle>(c.libre ?? []);
  for (const k of CLES) {
    const never = c.interdit?.[k];
    if (never && o.bases[k] === 'read' && never.includes(o.values[k] as Valeur)) {
      out.push(`${k} lu ${String(o.values[k])} : valeur interdite`);
      continue;
    }
    const basis = o.bases[k];
    // La planche nie l'hypothèse : rien n'est prérempli, ni lu ni supposé (P11 bis).
    if (c.vide?.includes(k)) {
      if (basis !== 'vide') out.push(`${k} ${basis === 'read' ? 'lu' : 'supposé'} (${String(o.values[k])}) : rien ne doit être prérempli`);
      continue;
    }
    if (libre.has(k)) continue;
    const want: Valeur | undefined = c.lu[k];
    if (want !== undefined) {
      if (basis !== 'read') out.push(`${k} ${basis} au lieu de lu`);
      else if (want !== '*' && o.values[k] !== want) out.push(`${k} lu ${String(o.values[k])} au lieu de ${String(want)}`);
      continue;
    }
    if (basis === 'read') out.push(`${k} lu (${String(o.values[k])}) : rien ne doit l’être`);
    else if (c.q === '' && basis !== 'usage') out.push(`${k} ${basis} au lieu de hypothèse`);
  }
  return out;
}

const rows: string[] = [];
afterAll(() => {
  if (rows.length > 0) console.log(`\nCorpus des mentions : ${rows.length} écart(s)\n${rows.join('\n')}\n`);
});

describe('corpus figé des mentions écrites (règle de prudence)', () => {
  for (const c of MENTIONS) {
    const name = `${c.src} ${c.planche} « ${c.textes.join(' | ')} » → [${c.q}]${c.discutable ? ' (discutable)' : ''}`;
    const run = (): void => {
      const g = gaps(c, observe(c));
      if (g.length > 0) rows.push(`${c.limite ? 'LIMITE ' : 'ÉCART  '} ${name} : ${g.join(' ; ')}`);
      expect(g).toEqual([]);
    };
    if (c.limite) it.fails(`${name} — limite connue : ${c.limite}`, run);
    else it(name, run);
  }
});
