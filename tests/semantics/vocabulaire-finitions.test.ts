/**
 * Vocabulaire des installations, finitions : variantes voisines (adjectif après le nom, parenthèses, abréviations,
 * capitales, « oe » pour « ö »), gammes de ventilation des fabricants qui font aussi du chauffage, équipement qui
 * part ou EXISTANT. Cas POSITIFS et NÉGATIFS (adresses, noms de personnes, cotes), en français et en allemand.
 * Textes inventés.
 */
import { describe, expect, it } from 'vitest';
import { equipmentMentions, proposeSystems, systemMentions, writtenGlazingValue } from '../../src/semantics/equipment';
import { box, lines, mk, view } from './lines';

const plan = view('plan', 'floor-plan', box(0, 0, 400, 400), { buildingBox: box(100, 100, 300, 300) });
const views = [plan];
const eqOf = (text: string) => equipmentMentions(lines([mk(text, 120, 150, 4)]), views);
const kinds = (text: string): string[] => eqOf(text).map((e) => `${e.kind}${e.generator ? `/${e.generator}` : ''}`);
const mentions = (text: string): string[] =>
  systemMentions(lines([mk(text, 120, 150, 4)]), views).map((m) => `${m.topic}:${m.value}${m.number !== undefined ? `=${m.number}` : ''}`);

describe('chauffe-eau électrique : toutes les écritures courantes', () => {
  it.each([
    'Boiler elektrisch',
    'Warmwasserspeicher elektrisch',
    'Boiler (elektrisch)',
    'Warmwasserspeicher, elektrisch',
    'Warmwasserspeicher elektr.',
    'elektrischer Boiler',
    'Elektrischer Warmwasserspeicher',
    'Ballon ECS élec.',
    'Ballon (électrique)',
    'BALLON ECS ELECTRIQUE',
    'Chauffe-eau - électrique',
  ])('« %s » : eau chaude électrique', (text) => {
    expect(mentions(text)).toContain('hot-water:electric');
  });

  it.each(['Boiler', 'Ballon ECS 300 L', 'Elektroverteilung', 'Tableau électrique', 'Local électrique'])('« %s » : pas un chauffe-eau électrique', (text) => {
    expect(mentions(text)).not.toContain('hot-water:electric');
  });
});

describe('fioul : capitales, « oe » pour « ö », mots séparés', () => {
  it.each(['OELHEIZUNG', 'Oelkessel', 'ÖL BRENNWERTKESSEL', 'Öl-Brennwertkessel', 'Öl Heizkessel', 'Chaudière fuel', 'Chaudière au fuel'])('« %s » : chaudière fioul', (text) => {
    expect(kinds(text)).toEqual(['oil/oil-condensing']);
  });

  it.each(['Pol 2', 'Bol 12', 'Kesselraum'])('« %s » : pas une chaudière fioul', (text) => {
    expect(kinds(text)).not.toContain('oil/oil-condensing');
  });
});

describe('Ug et Uw écrits avec « -Wert »', () => {
  it.each([
    ['Ug-Wert: 0,6 W/m²K', 'ug', 0.6],
    ['UG-Wert: 0,6', 'ug', 0.6],
    ['UG-WERT 0,7 W/M2K', 'ug', 0.7],
    ['Uw-Wert 0,8 W/m²K', 'uw', 0.8],
    ['UW-Wert = 0,85', 'uw', 0.85],
  ] as const)('« %s » : %s %s', (text, kind, value) => {
    expect(writtenGlazingValue(text)).toEqual({ kind, value });
  });

  it.each(['Fenster UG 1,20', 'UG = 2,45', 'LH UG: 2,45', 'Raumhöhe UG 2,45'])('« %s » : le sous-sol, pas un Ug', (text) => {
    expect(writtenGlazingValue(text)).toBeNull();
  });
});

describe('appareils de ventilation des fabricants qui font aussi du chauffage', () => {
  it.each([
    'Zehnder ComfoD 550',
    'Zehnder ComfoAir E 300',
    'Zehnder ComfoSpot 50',
    'Vaillant recoVAIR VAR 260/4',
    'recoVAIR 360/4',
    'Buderus Logavent HRV2-230',
    'Wolf CWL-300 Excellent',
    'WOLF CWL 400',
    'Dantherm HCV 400',
    'Nilan Comfort 300',
    'Stiebel Eltron LWZ 5 CS',
  ])('« %s » : appareil de ventilation nommé', (text) => {
    expect(mentions(text)).toContain('ventilation:unit');
  });

  it.each([
    'Rue Wolf 12',
    'Wolfstraße 3',
    'Architecte Wolf 2024',
    'Nilan 2',
    'Stiebel Eltron WPL 25 A',
    'Vaillant aroTHERM plus 7',
    'Dantherm 12',
    'Comfort 300',
    'Paul Wurth 2',
  ])('« %s » : pas un appareil de ventilation', (text) => {
    expect(mentions(text)).not.toContain('ventilation:unit');
  });
});

describe('équipement qui part : ni générateur, ni ballon, ni mention', () => {
  it.each([
    'Chaudière existante à démonter',
    'CHAUDIERE EXISTANTE A DEMONTER',
    'Chaudière à supprimer',
    'Chaudière gaz à déposer',
    'Dépose de la chaudière',
    'Chaudière fioul - démontage',
    'Chaudière à remplacer',
    'Kessel Abbruch',
    'Ölkessel zu entfernen',
    'Kessel rückbauen',
    'Heizkessel wird demontiert',
    'Gaskessel abbauen',
    'Ballon ECS à déposer',
  ])('« %s » : rien', (text) => {
    expect(eqOf(text)).toEqual([]);
    expect(mentions(text)).toEqual([]);
  });

  it('« Double vitrage existant à déposer » : pas une mention de vitrage', () => {
    expect(mentions('Double vitrage existant à déposer')).toEqual([]);
  });
});

describe('équipement EXISTANT : marqué, pour un bâtiment existant il compte toujours', () => {
  it.each([
    ['Chaudière gaz existante', 'gas/gas-condensing'],
    ['Kessel Bestand', 'boiler'],
    ['Gaskessel (Bestand)', 'gas/gas-condensing'],
    ['bestehende Gasheizung', 'gas/gas-condensing'],
    ['vorhandener Ölkessel', 'oil/oil-condensing'],
  ])('« %s » : %s, existant', (text, kind) => {
    const e = eqOf(text);
    expect(e.map((x) => `${x.kind}${x.generator ? `/${x.generator}` : ''}`)).toEqual([kind]);
    expect(e.every((x) => x.existing === true)).toBe(true);
  });

  it('« Chaudière gaz existante » : la proposition de la lecture reste une chaudière gaz (bâtiment existant)', () => {
    expect(proposeSystems(eqOf('Chaudière gaz existante'), views, 'fr').heatGenerator?.value).toBe('gas-condensing');
  });

  it.each(['Chaudière gaz à condensation', 'PAC air/eau', 'Mise en place PAC', 'Gaskessel'])('« %s » : pas existant', (text) => {
    expect(eqOf(text).some((x) => x.existing === true)).toBe(false);
  });
});

describe('« existant » qui qualifie un AUTRE nom : le générateur écrit reste celui du projet', () => {
  it.each([
    ['Chaudière gaz à condensation, raccordée au conduit existant', 'gas/gas-condensing'],
    ['Chaudière gaz à condensation sur mur existant', 'gas/gas-condensing'],
    ['Gas-Brennwertkessel an bestehenden Kamin', 'gas/gas-condensing'],
    ['Gasheizung (vorhandener Gasanschluss)', 'gas/gas-condensing'],
    ['CHAUDIERE GAZ CONTRE MUR EXISTANT', 'gas/gas-condensing'],
    ['Gaskessel am bestehenden Schornstein', 'gas/gas-condensing'],
  ])('« %s » : %s, pas existant', (text, kind) => {
    const e = eqOf(text);
    expect(e.map((x) => `${x.kind}${x.generator ? `/${x.generator}` : ''}`)).toEqual([kind]);
    expect(e.some((x) => x.existing === true)).toBe(false);
  });

  it.each(['Chaudière gaz existante conservée', 'Chaudière existante (conservée)', 'Bestehender Gaskessel bleibt', 'Gaskessel Bestand, wird beibehalten'])(
    '« %s » : existant mais GARDÉ, il fait partie du projet',
    (text) => {
      const e = eqOf(text);
      expect(e.length).toBeGreaterThan(0);
      expect(e.some((x) => x.existing === true)).toBe(false);
    },
  );

  it.each(['Chaudière à condensation existante', 'Kessel (Bestand)', 'Chaudière gaz - existante'])('« %s » : existant', (text) => {
    expect(eqOf(text).length).toBeGreaterThan(0);
    expect(eqOf(text).every((x) => x.existing === true)).toBe(true);
  });
});

describe('ce qui part est écarté, pas la ligne entière', () => {
  it.each([
    ['Menuiseries à remplacer par double vitrage', 'glazing:double'],
    ['Fenster Zweifachverglasung, alte Fenster entfernen', 'glazing:double'],
    ['Châssis existants à démonter, nouveaux châssis double vitrage', 'glazing:double'],
    ['Fenster durch Zweifachverglasung ersetzen', 'glazing:double'],
    ['Ancien vitrage à déposer ; triple vitrage', 'glazing:triple'],
  ])('« %s » : %s lu', (text, mention) => {
    expect(mentions(text)).toContain(mention);
  });

  it.each([
    ['PAC air/eau, chaudière existante à démonter', ['heat-pump/heat-pump-air']],
    ['Chaudière à démonter + PAC air/eau', ['heat-pump/heat-pump-air']],
    ['Chaudière à remplacer par chaudière gaz à condensation', ['gas/gas-condensing']],
    ['Kessel Abbruch, neue Gasheizung', ['gas/gas-condensing']],
    ['Chaudière fioul (à démonter)', []],
  ])('« %s » : %j', (text, expected) => {
    expect(kinds(text)).toEqual(expected);
  });

  it('« Ug 1,1 W/m²K, ancien vitrage à déposer » : le Ug écrit reste lu', () => {
    expect(mentions('Ug 1,1 W/m²K, ancien vitrage à déposer')).toContain('glazing:ug=1.1');
  });
});

describe('« électrique » qui qualifie un autre nom : pas un chauffe-eau électrique', () => {
  it.each([
    'Ballon ECS, tableau électrique',
    'Local technique : ballon ECS, tableau élec.',
    'Ballon ECS / local élec.',
    'Boiler, Elektr. Verteiler',
    'Boiler / Elektroverteiler',
    'BALLON ECS, TABLEAU ELECTRIQUE',
    'Warmwasserspeicher, Elektr. Unterverteilung',
    'Ballon ECS, coffret électrique',
  ])('« %s » : pas électrique', (text) => {
    expect(mentions(text)).not.toContain('hot-water:electric');
    expect(proposeSystems(eqOf(text), views, 'fr').hotWater?.value ?? null).not.toBe('separate-electric');
  });

  it.each(['Ballon ECS électrique 200 L', 'Speicher 200 l elektrisch', 'Ballon 300 litres électrique', 'Boiler (elektrisch)', 'Ballon ECS sanitaire électrique'])(
    '« %s » : toujours électrique',
    (text) => {
      expect(mentions(text)).toContain('hot-water:electric');
    },
  );
});

describe('« UG » en capitales avec « Wert » : un Ug seulement avec une valeur de vitrage', () => {
  it.each(['UG Wert 2,45', 'LH UG-Wert 2,45', 'UG-Wert 2,80'])('« %s » : aucun Ug', (text) => {
    expect(writtenGlazingValue(text)).toBeNull();
  });
  it.each([
    ['UG-Wert: 0,6', 0.6],
    ['Ug-Wert 1,1', 1.1],
    ['UG-Wert 2,45 W/m²K', 2.45],
  ])('« %s » : Ug %s', (text, value) => {
    expect(writtenGlazingValue(text)).toEqual({ kind: 'ug', value });
  });
});
