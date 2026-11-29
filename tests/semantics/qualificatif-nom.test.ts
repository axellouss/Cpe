/**
 * Le qualificatif d'un équipement (existant, à démonter, à déposer, à remplacer, conservé ; Bestand, bestehend,
 * vorhanden, bleibt, entfernen…) s'attache au NOM le plus proche, jamais à la ligne entière ni à une liste de
 * prépositions. Cas POSITIFS et NÉGATIFS, en français et en allemand, capitales, accents absents, traits d'union.
 * Et deux finitions voisines : un « UG » sans unité ni mot de vitrage n'est pas un Ug ; « VMC Q350 », « KWL Q450 »
 * nomment un appareil de la gamme. Textes inventés.
 */
import { describe, expect, it } from 'vitest';
import { unitInText } from '../../src/engine/newbuild';
import { equipmentMentions, systemMentions, writtenGlazingValue } from '../../src/semantics/equipment';
import { box, lines, mk, view } from './lines';

const plan = view('plan', 'floor-plan', box(0, 0, 400, 400), { buildingBox: box(100, 100, 300, 300) });
const views = [plan];
const eqOf = (text: string) => equipmentMentions(lines([mk(text, 120, 150, 4)]), views);
const kinds = (text: string): string[] => eqOf(text).map((e) => `${e.kind}${e.generator ? `/${e.generator}` : ''}${e.existing ? '(existant)' : ''}`);
const mentions = (text: string): string[] => systemMentions(lines([mk(text, 120, 150, 4)]), views).map((m) => `${m.topic}:${m.value}`);

describe('ce qui part : l’équipement que le qualificatif vise, pas son voisin', () => {
  it.each([
    ['PAC air/eau avec chaudière à démonter', ['heat-pump/heat-pump-air']],
    ['PAC AIR/EAU AVEC CHAUDIERE A DEMONTER', ['heat-pump/heat-pump-air']],
    ['Pompe à chaleur air-eau avec ancienne chaudière à déposer', ['heat-pump/heat-pump-air']],
    ['Luft/Wasser-Wärmepumpe mit Kessel entfernen', ['heat-pump/heat-pump-air']],
    ['Wärmepumpe Luft/Wasser mit altem Ölkessel Abbruch', ['heat-pump/heat-pump-air']],
    ['Chaudière gaz à condensation à démonter', []],
    ['Chaudiere gaz a demonter', []],
    ['Gaskessel entfernen', []],
  ])('« %s » : %j', (text, expected) => {
    expect(kinds(text)).toEqual(expected);
  });

  it.each([
    ['Chaudière gaz, conduit à démonter', ['gas/gas-condensing']],
    ['Chaudière gaz conduit à démonter', ['gas/gas-condensing']],
    ['Gas-Brennwertkessel, Kamin entfernen', ['gas/gas-condensing']],
  ])('« %s » : le générateur reste (le qualificatif vise un autre nom) — %j', (text, expected) => {
    expect(kinds(text)).toEqual(expected);
  });

  it('« Double vitrage existant à déposer » : pas une mention de vitrage ; « Triple vitrage avec ancien vitrage à déposer » : triple', () => {
    expect(mentions('Double vitrage existant à déposer')).toEqual([]);
    expect(mentions('Triple vitrage avec ancien vitrage à déposer')).toEqual(['glazing:triple']);
  });
});

describe('existant : seulement si le mot vise l’équipement lui-même', () => {
  it.each([
    ['Chaudière gaz conduit existant', 'gas/gas-condensing'],
    ['Chaudiere gaz conduit existant', 'gas/gas-condensing'],
    ['Chaudière gaz à condensation raccordée au conduit existant', 'gas/gas-condensing'],
    ['Gasheizung (vorhandener Gasanschluss)', 'gas/gas-condensing'],
    ['Gasheizung vorhandener Gasanschluss', 'gas/gas-condensing'],
    ['Gas-Brennwertkessel an bestehenden Kamin', 'gas/gas-condensing'],
    ['Gaskessel bestehender Schornstein', 'gas/gas-condensing'],
  ])('« %s » : %s, pas existant', (text, kind) => {
    expect(kinds(text)).toEqual([kind]);
  });

  it.each([
    ['Chaudière gaz existante', 'gas/gas-condensing(existant)'],
    ['CHAUDIERE GAZ EXISTANTE', 'gas/gas-condensing(existant)'],
    ['Chaudière à condensation existante', 'boiler(existant)'],
    ['bestehende Gasheizung', 'gas/gas-condensing(existant)'],
    ['vorhandener Ölkessel', 'oil/oil-condensing(existant)'],
    ['Gaskessel Bestand', 'gas/gas-condensing(existant)'],
    ['Kessel (Bestand)', 'boiler(existant)'],
  ])('« %s » : %s', (text, kind) => {
    expect(kinds(text)).toEqual([kind]);
  });

  it.each(['Chaudière gaz existante conservée', 'bestehender Gaskessel bleibt', 'Bestehender Gaskessel bleibt', 'Chaudiere gaz existante conservee'])(
    '« %s » : existant mais GARDÉ, il compte pour le projet (une question sur un projet neuf)',
    (text) => {
      const e = eqOf(text);
      expect(e.length).toBe(1);
      expect(e[0]!.existing).toBeUndefined();
    },
  );
});

describe('« UG » sans unité ni mot de vitrage : pas un Ug', () => {
  it.each(['UG Wert 2,45', 'LH UG-Wert 2,45', 'UG 2,45', 'Höhe UG 2,45'])('« %s » : aucun Ug', (text) => {
    expect(writtenGlazingValue(text)).toBeNull();
  });
  it.each([
    ['Ug = 0,6 W/m²K', 0.6],
    ['Fenster Ug 1,1', 1.1],
    ['UG-Wert: 0,6', 0.6],
  ])('« %s » : Ug %s', (text, value) => {
    expect(writtenGlazingValue(text)).toEqual({ kind: 'ug', value });
  });
});

describe('appareil de la gamme nommé par son code avec un mot de ventilation', () => {
  it.each([
    ['VMC Q350', 'zehnder-comfoair-q350'],
    ['vmc q 350', 'zehnder-comfoair-q350'],
    ['KWL Q450', 'zehnder-comfoair-q450'],
    ['VMC double flux Q600', 'zehnder-comfoair-q600'],
    ['Lüftungsgerät Q-450', 'zehnder-comfoair-q450'],
  ])('« %s » : %s', (text, id) => {
    expect(unitInText(text)?.id).toBe(id);
    // Et la lecture de la planche le voit comme un appareil nommé.
    expect(mentions(text)).toContain('ventilation:unit');
  });

  it.each(['Q350', 'Pièce Q350', 'VMC Brink Q350', 'KWL Vallox Q450', 'VMC Q3500', 'VMC Q350 ERV', 'Bureau Q450'])('« %s » : aucun appareil de la gamme', (text) => {
    expect(unitInText(text)).toBeNull();
  });
  it.each(['Pièce Q350', 'Bureau Q450', 'Q350'])('« %s » : pas un appareil nommé', (text) => {
    expect(mentions(text)).not.toContain('ventilation:unit');
  });
});
