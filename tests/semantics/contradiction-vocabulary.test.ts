/**
 * Vocabulaire des installations écrites sur une planche, cas POSITIFS et NÉGATIFS, en français et en allemand :
 * ce qui nomme un générateur (et lequel), ce qui n'en est pas un (compteur, raccordement, local), le type de pompe à
 * chaleur, le chauffe-eau électrique, le type de ventilation et l'appareil nommé, un Ug écrit. Textes inventés.
 */
import { describe, expect, it } from 'vitest';
import { equipmentMentions, proposeSystems, systemMentions, writtenGlazingValue } from '../../src/semantics/equipment';
import { unitInText } from '../../src/engine/newbuild';
import { box, lines, mk, view } from './lines';

const plan = view('plan', 'floor-plan', box(0, 0, 400, 400), { buildingBox: box(100, 100, 300, 300) });
const views = [plan];
const eqOf = (text: string) => equipmentMentions(lines([mk(text, 120, 150, 4)]), views);
/** « genre/générateur » de chaque équipement lu sur la ligne. */
const kinds = (text: string): string[] => eqOf(text).map((e) => `${e.kind}${e.generator ? `/${e.generator}` : ''}`);
const mentions = (text: string): string[] =>
  systemMentions(lines([mk(text, 120, 150, 4)]), views).map((m) => `${m.topic}:${m.value}${m.number !== undefined ? `=${m.number}` : ''}`);

describe('générateur nommé : lequel', () => {
  it.each([
    ['PAC air/eau', 'heat-pump/heat-pump-air'],
    ['Pompe à chaleur air-eau', 'heat-pump/heat-pump-air'],
    ['Pompe a chaleur AIR/EAU', 'heat-pump/heat-pump-air'],
    ['Aérothermie', 'heat-pump/heat-pump-air'],
    ['Luft/Wasser-Wärmepumpe', 'heat-pump/heat-pump-air'],
    ['LWWP', 'heat-pump/heat-pump-air'],
    ['PAC', 'heat-pump'],
    ['WP', 'heat-pump'],
    ['PAC sol/eau', 'heat-pump/heat-pump-ground'],
    ['PAC sol-eau', 'heat-pump/heat-pump-ground'],
    ['PAC eau/eau', 'heat-pump/heat-pump-ground'],
    ['Pompe à chaleur géothermique', 'heat-pump/heat-pump-ground'],
    ['Sole/Wasser-Wärmepumpe', 'heat-pump/heat-pump-ground'],
    ['Wasser/Wasser-Wärmepumpe', 'heat-pump/heat-pump-ground'],
    ['Chaudière gaz à condensation', 'gas/gas-condensing'],
    ['Chauffage gaz', 'gas/gas-condensing'],
    ['CHAUDIERE GAZ', 'gas/gas-condensing'],
    ['Gasheizung', 'gas/gas-condensing'],
    ['Gas-Heizung', 'gas/gas-condensing'],
    ['Gaskessel', 'gas/gas-condensing'],
    ['Gasbrennwertkessel', 'gas/gas-condensing'],
    ['Gasbrennwerttherme', 'gas/gas-condensing'],
    ['Gastherme', 'gas/gas-condensing'],
    ['Chaudière fioul', 'oil/oil-condensing'],
    ['Mazout', 'oil/oil-condensing'],
    ['Ölheizung', 'oil/oil-condensing'],
    ['Ölkessel', 'oil/oil-condensing'],
    ['Pelletkessel', 'pellets/pellets'],
    ['Chaudière à granulés', 'pellets/pellets'],
    ['Pellets', 'pellets/pellets'],
    ['Poêle à granulés (chauffage principal)', 'pellets/pellets'],
    ['Holzheizung', 'boiler/wood-logs'],
    ['Stückholzkessel', 'boiler/wood-logs'],
    ['Chaudière bois', 'boiler/wood-logs'],
    ['Chaudière à bûches', 'boiler/wood-logs'],
    ['Nahwärme', 'district-heating/district-heating'],
    ['Fernwärme', 'district-heating/district-heating'],
    ['Réseau de chaleur', 'district-heating/district-heating'],
    ['Chauffage urbain', 'district-heating/district-heating'],
    ['Chaudière', 'boiler'],
    ['Brennwertkessel', 'boiler'],
  ])('« %s » → %s', (text, expected) => {
    expect(kinds(text)).toEqual([expected]);
  });

  it('une ligne qui nomme une pompe à chaleur ET une chaudière donne les deux', () => {
    expect(kinds('PAC + chaudière gaz')).toEqual(['heat-pump', 'gas/gas-condensing']);
    // Règle de prudence P3 : une chaudière dite d'appoint n'est pas un générateur du logement.
    expect(kinds('PAC + chaudière gaz (appoint)')).toEqual(['heat-pump']);
    expect(kinds('Wärmepumpe mit Gaskessel')).toEqual(['heat-pump', 'gas/gas-condensing']);
  });

  it.each([
    'Compteur gaz',
    'Raccordement gaz',
    'Arrivée gaz',
    'Conduite de gaz',
    'Gaz',
    'Gaszähler',
    'Hausanschluss Gas',
    'Gasleitung',
    'Chaufferie',
    'Local chaudière',
    'Heizraum',
    'Chauffage au sol',
    'Plaquettes de parement',
  ])('« %s » : pas un générateur', (text) => {
    expect(eqOf(text).filter((e) => ['gas', 'oil', 'pellets', 'boiler', 'district-heating', 'heat-pump'].includes(e.kind))).toEqual([]);
  });

  it('un poêle à granulés n’est un générateur principal que s’il est dit tel', () => {
    expect(kinds('Poêle à granulés')).toEqual(['stove']);
    expect(kinds('Pelletofen')).toEqual(['stove']);
  });
});

describe('proposeSystems : deux générateurs écrits, type de pompe à chaleur', () => {
  it('« PAC » et « Chaudière gaz » : la proposition reste à trancher (confiance basse, doute qui les cite)', () => {
    const eq = equipmentMentions(lines([mk('PAC', 60, 180, 4), mk('Chaudière gaz', 150, 150, 4)]), views);
    const sys = proposeSystems(eq, views, 'fr');
    expect(sys.heatGenerator!.confidence).toBeLessThan(0.5);
    expect(sys.heatGenerator!.doubt).toMatch(/PAC/);
    expect(sys.heatGenerator!.doubt).toMatch(/Chaudière gaz/);
  });

  it('« PAC sol/eau » : sol/eau, jamais air/eau', () => {
    expect(proposeSystems(eqOf('PAC sol/eau'), views).heatGenerator).toMatchObject({ value: 'heat-pump-ground', confidence: 0.9 });
    expect(proposeSystems(eqOf('PAC eau/eau'), views).heatGenerator!.value).toBe('heat-pump-ground');
    expect(proposeSystems(eqOf('PAC air/eau'), views).heatGenerator).toMatchObject({ value: 'heat-pump-air', confidence: 0.9 });
  });

  it('« Gasheizung » seul : chaudière gaz proposée ; « Gaszähler » seul : rien', () => {
    expect(proposeSystems(eqOf('Gasheizung'), views, 'de').heatGenerator!.value).toBe('gas-condensing');
    expect(proposeSystems(eqOf('Gaszähler'), views, 'de').heatGenerator).toBeNull();
    expect(proposeSystems(eqOf('Holzheizung'), views, 'de').heatGenerator!.value).toBe('wood-logs');
  });

  it('ballon électrique écrit : eau chaude par un chauffe-eau électrique', () => {
    expect(proposeSystems(eqOf('Ballon ECS électrique 200 L'), views).hotWater!.value).toBe('separate-electric');
    expect(proposeSystems(eqOf('Elektro-Boiler'), views, 'de').hotWater!.value).toBe('separate-electric');
    expect(proposeSystems(eqOf('Boiler'), views).hotWater!.value).toBe('with-heating');
  });
});

describe('systemMentions : contradictions et concordances', () => {
  it.each([
    ['PAC sol/eau', 'heating:heat-pump-ground'],
    ['PAC eau/eau', 'heating:heat-pump-ground'],
    ['Pompe à chaleur géothermique', 'heating:heat-pump-ground'],
    ['Sonde géothermique', 'heating:heat-pump-ground'],
    ['Sole/Wasser-Wärmepumpe', 'heating:heat-pump-ground'],
    ['Wasser/Wasser-Wärmepumpe', 'heating:heat-pump-ground'],
    ['Erdwärme', 'heating:heat-pump-ground'],
    ['Ballon ECS électrique 200 L', 'hot-water:electric'],
    ['ECS électrique', 'hot-water:electric'],
    ['ECS electrique', 'hot-water:electric'],
    ['Elektro-Boiler', 'hot-water:electric'],
    ['E-Boiler', 'hot-water:electric'],
    ['Elektroboiler', 'hot-water:electric'],
    ['Durchlauferhitzer', 'hot-water:electric'],
    ['Chauffe-eau instantané', 'hot-water:electric'],
    ['Chauffe-eau électrique', 'hot-water:electric'],
    ['Simple-flux', 'ventilation:exhaust'],
    ['VMC SF', 'ventilation:exhaust'],
    ['VMC simple-flux hygro', 'ventilation:exhaust'],
    ['VMC DF', 'ventilation:balanced-hr'],
    ['VMC double-flux', 'ventilation:balanced-hr'],
    ['KWL mit WRG', 'ventilation:balanced-hr'],
    ['Komfortlüftung', 'ventilation:balanced-hr'],
  ])('« %s » → %s', (text, expected) => {
    expect(mentions(text)).toEqual([expected]);
  });

  it.each(['PAC air/eau', 'Pompe à chaleur air-eau', 'Aérothermie', 'Luft/Wasser-Wärmepumpe', 'LWWP', 'PAC', 'WP', 'Boiler', 'Ballon', 'Tableau électrique', 'Chauffe-eau instantané gaz', 'Gas-Durchlauferhitzer'])(
    '« %s » : rien qui contredise',
    (text) => {
      expect(mentions(text)).toEqual([]);
    },
  );

  it('une pompe à chaleur nommée n’est pas un appareil de ventilation', () => {
    for (const text of ['Stiebel Eltron WPL 25 A', 'Vaillant aroTHERM plus 7', 'Daikin Altherma 3 H', 'Zehnder Charleston 2056']) expect(mentions(text), text).toEqual([]);
  });

  it('un appareil de ventilation nommé : fabricant de ventilation, ou mot de ventilation, et modèle', () => {
    expect(mentions('Zehnder Q350')).toEqual(['ventilation:unit']);
    expect(mentions('ComfoAir Q 450')).toEqual(['ventilation:unit']);
    expect(mentions('Vallox MV 350')).toEqual(['ventilation:unit']);
    expect(mentions('Stiebel Eltron Lüftungsgerät VRC 300')).toEqual(['ventilation:unit']);
  });

  it('appareil de la gamme reconnu sous ses écritures courantes', () => {
    expect(unitInText('Zehnder Q350')?.id).toBe('zehnder-comfoair-q350');
    expect(unitInText('ComfoAir Q 450')?.id).toBe('zehnder-comfoair-q450');
    expect(unitInText('Zehnder ComfoAir Q600 ST')?.id).toBe('zehnder-comfoair-q600');
    expect(unitInText('Vallox MV 350')).toBeNull();
  });
});

describe('writtenGlazingValue : un Ug lu demande un contexte de vitrage', () => {
  it.each([
    ['Ug = 0,6 W/m²K', { kind: 'ug', value: 0.6 }],
    ['Ug 0,6 W/(m²K)', { kind: 'ug', value: 0.6 }],
    ['Ug: 1,0', { kind: 'ug', value: 1 }],
    ['Vitrage Ug 1,1', { kind: 'ug', value: 1.1 }],
    ['Fenster Ug 1,1', { kind: 'ug', value: 1.1 }],
    ['Fenêtres Uw 0,80', { kind: 'uw', value: 0.8 }],
  ])('« %s » lu', (text, expected) => {
    expect(writtenGlazingValue(text)).toEqual(expected);
  });

  it.each(['UG 2,45', 'Raumhöhe UG 2,45', 'UG +2,45', 'Ug 0,6', 'OK FFB UG 2,45 m'])('« %s » : pas un Ug de vitrage', (text) => {
    expect(writtenGlazingValue(text)).toBeNull();
    expect(mentions(text)).toEqual([]);
  });
});

describe('writtenGlazingValue : « UG » en capitales est d’abord un sous-sol', () => {
  it.each(['Fenster UG 1,20', 'Fenster UG 1,01 x 1,26', 'LH UG: 2,45', 'UG: 2,45', 'UG = 2,45', 'Kellerfenster UG 1,0', 'FENSTER UG 1,1'])(
    '« %s » : pas un Ug de vitrage',
    (text) => {
      expect(writtenGlazingValue(text)).toBeNull();
      expect(mentions(text).filter((m) => m.startsWith('glazing:ug'))).toEqual([]);
    },
  );

  it.each([
    ['UG = 0,6 W/m²K', { kind: 'ug', value: 0.6 }],
    ['Ug-Wert: 0,6 W/m²K', { kind: 'ug', value: 0.6 }],
    ['Ug-Wert 0,7', { kind: 'ug', value: 0.7 }],
    ['U_g = 0,5', { kind: 'ug', value: 0.5 }],
    ['FENÊTRES UW = 0,80 W/M²K', { kind: 'uw', value: 0.8 }],
  ])('« %s » : lu (symbole « Ug », ou unité W/(m²K))', (text, expected) => {
    expect(writtenGlazingValue(text)).toEqual(expected);
  });
});

describe('appareil de ventilation : un nom de rue, de personne ou d’entreprise n’en est pas un', () => {
  it.each(['Rue Paul Eyschen 12', 'Paul Wurth 2', 'Architecte Paul 2024', 'Avenue Paul Helios 3', 'Helios 2', 'Brink 12', 'Hauptstraße 12 Renson', 'Bureau Ostberg 1987'])(
    '« %s » : aucune mention d’appareil',
    (text) => {
      expect(mentions(text)).not.toContain('ventilation:unit');
    },
  );

  it.each(['Paul Novus 300', 'Lüftungsgerät Paul 350', 'Brink Flair 325', 'Helios KWL EC 340', 'Vallox MV 350', 'Pluggit Avent P310', 'Zehnder ComfoD 550', 'VMC Renson Endura Delta 330'])(
    '« %s » : appareil nommé',
    (text) => {
      expect(mentions(text)).toContain('ventilation:unit');
    },
  );
});

describe('pompe à chaleur : « console » ou « sonde extérieure » ne disent pas sol/eau', () => {
  it.each(['Unité extérieure PAC sur console', 'PAC console murale', 'PAC sonde extérieure', 'WP Außeneinheit auf Konsole', 'Wärmepumpe Außenfühler'])(
    '« %s » : pompe à chaleur sans type, aucune mention sol/eau',
    (text) => {
      expect(kinds(text)).toEqual(['heat-pump']);
      expect(mentions(text)).not.toContain('heating:heat-pump-ground');
    },
  );
});

describe('vocabulaire voisin : fioul « oe », Kombitherme, chauffe-eau électrique, générateur démonté', () => {
  it.each([
    ['OELHEIZUNG', 'oil/oil-condensing'],
    ['Oelkessel', 'oil/oil-condensing'],
    ['Heizoel-Tank', 'oil/oil-condensing'],
    ['Kombitherme', 'boiler'],
  ])('« %s » → %s', (text, expected) => {
    expect(kinds(text)).toEqual([expected]);
  });

  it.each(['Chaudière existante à démonter', 'Ancienne chaudière à déposer', 'Heizkessel Abbruch', 'Kessel wird entfernt'])('« %s » : pas un générateur du projet', (text) => {
    expect(kinds(text).filter((k) => /^(boiler|gas|oil|pellets|district-heating)/.test(k))).toEqual([]);
  });

  it.each(['Boiler elektrisch', 'Warmwasserspeicher elektrisch', 'Speicher 200 l elektrisch'])('« %s » : chauffe-eau électrique', (text) => {
    expect(mentions(text)).toContain('hot-water:electric');
  });
});
