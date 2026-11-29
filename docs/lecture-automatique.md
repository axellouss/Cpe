# Lecture automatique d'une planche d'autorisation

Ce document explique comment Plan2CPE lit une planche PDF et en tire le projet, puis les questions de doute. Il
s'adresse à qui veut comprendre, vérifier ou faire évoluer le code. Le [README](../README.md) dit ce que l'outil fait
du point de vue de l'utilisateur.

## Principes

- **Signaux par la structure du dessin**, jamais par une couleur ou une coordonnée d'une planche précise : « texte
  nettement plus gros que le corps courant », « bande mince à hachure croisée », « deux nombres superposés sur une
  chaîne de cotes ». Une couleur peut être *apprise* sur la page (vote des remplissages sous les zones d'isolant),
  jamais codée.
- **Chaque règle a un repli.** Quand un morceau ne donne rien, la feuille garde la lecture de l'ancien chemin
  (murs par épaisseur de trait, faces fermées) ; quand un morceau lève une erreur, il est noté au journal et laissé
  de côté.
- **Chaque résultat porte une confiance et une preuve** (page, endroit, signal). Les paliers sont ceux de
  [`src/core/reading.ts`](../src/core/reading.ts) :

  | Confiance | Lecture |
  | --- | --- |
  | ≥ 0,85 | lu et recoupé par deux signaux indépendants : pas de question |
  | ≥ 0,65 | lu, une seule source : pas de question si l'effet est faible |
  | < 0,65 | à confirmer : question |
  | 0 | hypothèse de l'outil (rien sur la planche) : toujours montrée comme telle |

- **Aucune valeur réglementaire inventée.** Les λ, Ug, Uf, Ψg proposés sont des valeurs d'usage relevées dans un
  CPE réel, toujours marquées hypothèses ; un matériau sans valeur d'usage reste vide. Les valeurs de l'appareil de
  ventilation proposé par défaut viennent du certificat publié de cet appareil (voir l'étape 9 bis).
- **Analyse pure.** Seuls `extract.ts`, `render.ts` et `init-*.ts` touchent pdf.js ou le DOM. Tout le reste reçoit
  la page brute ([`src/readers/pdf/raw.ts`](../src/readers/pdf/raw.ts)) et se teste sans navigateur.

## Les étapes

### 1. Extraction et allègement — `src/readers/pdf/extract.ts`, `hatch.ts`

pdf.js donne les textes (position, corps, sens de lecture) et les tracés. L'extraction suit les zones de découpe
(clip), les couleurs, l'opacité, et rend les remplissages. Une planche Archicad porte des centaines de milliers de
traits : pointillés de terrain dans les coupes, hachures des murs, de l'isolant, du carrelage. `hatch.ts` reconnaît
ces trames (sous-tracés minuscules, découpe commune, traits parallèles à pas régulier, épaisseur et couleur
homogènes), les retire de la liste des traits et n'en garde qu'un résumé (zone, directions, pas, couleur). Sur la
planche réelle d'essai, la page passe ainsi de 400 000 traits tronqués au plafond à environ 71 000 traits lus en
entier. Ce qui ne passe pas tous les critères reste un trait ordinaire.

### 2. Découpage en vues — `sheetviews.ts`, `titleblock.ts`

1. Corps courant = médiane des corps des textes horizontaux.
2. Titres = textes au moins 1,6 fois plus gros, ou 1,15 fois s'ils portent le vocabulaire des vues (français,
   allemand), recollés avec leurs morceaux (« PLAN 1 » + « ER » en exposant + « ÉTAGE »).
3. Blocs de contenu = zones de découpe chargées de dessin, images, paquets d'encre (dessin et cotes), paquets de
   texte, cartouche.
4. Association titre ↔ bloc (dessous, dessus, à côté, dedans), la convention majoritaire de la page l'emportant.
5. Genre de la vue d'après le titre et d'après le contenu : 0,9 s'ils s'accordent, 0,7 sur le titre seul, 0,5 sur le
   contenu seul, 0,4 s'ils se contredisent.

Un trait peint sous une découpe mais hors de sa boîte est invisible (le cadre de situation répété sous chaque plan) :
il n'est compté nulle part. Le cartouche se reconnaît à son vocabulaire et à sa place dans un angle du cadre ; il
s'étend aux traits de son cadre. Une page sans aucun titre se découpe d'après le contenu seul.

### 3. Emprise du bâtiment dans sa vue — `building.ts`

Un plan d'autorisation montre aussi la parcelle, la rue, les voisins. L'emprise part des zones de pièces (aplats
clairs avec un nom et une surface), s'étend aux murs de proche en proche, se reporte d'une vue à l'autre par le
cadre de situation répété, et se recoupe par les cotes hors tout. Largeur et profondeur sont retenues quand deux
sources concordent à 5 cm près ; sinon la confiance est basse et un doute est posé.

### 4. Textes — `textlines.ts`, `sheettext.ts`, `src/semantics/`

`textlines.ts` rattache les exposants (« m² », le « ⁵ » du demi-centimètre, « ER »), recolle les morceaux de ligne et
lit les paires de cotes de baies (largeur au-dessus, hauteur dessous, allège « ALL. »). `sheettext.ts` lit en une
fois, sur toutes les pages : cartouche, tableau des surfaces (`siteareas.ts`), niveaux (`levels.ts` : niveau fini,
altitude, acrotère, faîtage, égout ; recoupement « relatif + référence = altitude »), compositions
(`compositions.ts` : couches de l'intérieur vers l'extérieur, matériau, épaisseur, couches hors calcul comme le film
ou le béton de propreté, rôle de la paroi), équipements (`equipment.ts`), flèche du nord (`north.ts` : texte « N »,
cercle ajusté, forme pleine décentrée), encadrés d'éclairement, pièces par vue (`labels.ts`).

### 5. Géométrie de chaque plan d'étage — `geometry/`

- **Matières des murs** (`materials.ts`) : hachure simple → maçonnerie, hachure croisée → isolant ; repli : poché
  sombre en bandes minces → maçonnerie, et la hachure simple devient l'isolant. Seules les formes de 0,8 m
  d'épaisseur au plus comptent comme murs. Une maçonnerie atteinte seulement à travers un isolant est celle du
  voisin (mur mitoyen).
- **Pièces et échelle** (`rooms.ts`) : chaque étiquette (nom + surface) est appariée aux remplissages qui la
  contiennent ; chaque candidat donne une échelle √(surface écrite / aire dessinée), et l'échelle de la vue est le
  mode de ces valeurs à ±2 %. Repli sans remplissage : faces fermées par les murs et par des « ponts de portes ».
- **Emprise** (`footprint.ts`) : union des murs du bâtiment et des pièces, trous remplis, coupée sur la face du mur
  mitoyen, recoupée par les cotes hors tout.
- **Enveloppe** (`envelope.ts`, `grid.ts`) : croissance simultanée des zones chauffée et non chauffée sur une trame
  de 2 cm, l'isolant faisant barrière, les portes dans l'isolant pontées. Un local est une graine non chauffée si son
  nom le dit (garage, cave…) ; un local ainsi nommé que l'isolant ne sépare pas reste chauffé, avec une question.
  Puis la nature de chaque arête (façade, vers le non chauffé, mitoyenne) et les surfaces sans étiquette, classées
  par leur dessin : escalier (au moins cinq marches parallèles au pas de 0,15 à 0,40 m), trémie, passage.
- **Baies** (`bays.ts`) : trous de la maçonnerie et de l'isolant, tableaux, cote écrite en face, symbole dans le trou
  (vitrage, vantail, arc d'ouverture), pièce derrière (local non chauffé → porte de garage, hall → porte d'entrée).
  La largeur retenue est la cote écrite recoupée à 7 cm près ; sans cote, les tableaux et le trou d'isolant.

**Garde-fou.** La géométrie remplace la détection de l'ancien chemin seulement si elle donne un contour, une échelle
recoupée (≥ 0,85) d'accord avec celle de la feuille, des murs reconnus par leur matière, au moins autant de pièces
mesurées et au moins 75 % des baies (`geometryIsBetter` dans `integrate.ts`). Sinon la feuille garde l'ancienne
lecture : c'est ce qui protège les PDF d'essai plus anciens.

### 6. Bâtiment — `geometry/roof.ts`, `geometry/elevation.ts`, `clearheights.ts`

- **Toiture** : anneau extérieur du remplissage de toiture ; plate si un acrotère est dessiné (bande parallèle au
  bord, 0,1 à 0,8 m) ou si la pente écrite est de 5 % au plus.
- **Façades** : baies reconnues comme rectangles emboîtés (cadre, vitrage), sans supposer de couleur ; rattachement
  au côté du plan en comparant la position des baies, recoupé par le nord (façade nommée par son orientation) ou par
  le côté de l'entrée (façade « avant »).
- **Hauteurs de baies** : la cote du plan est confirmée par la façade à 5 cm près ; au-delà, les deux valeurs sont
  gardées et le moteur pose la question de convention.
- **Calage des plans** d'étage dans un repère commun, **plancher au-dessus d'un local non chauffé** (garage sous une
  chambre) ou de l'extérieur.
- **Hauteurs libres** : une cote de coupe posée entre deux niveaux finis, plus petite de 5 à 90 cm que la hauteur
  d'étage, ou la mention « HSP ». Lue deux fois : 0,85 ; une fois : 0,65 ; deux valeurs différentes : 0,5.

### 7. Recoupements — `integrate.ts`

Local technique ou buanderie dans l'isolant → chauffé ; surface vitrée écrite dans un encadré d'éclairement comparée
aux baies le long de la pièce ; emprise comparée au tableau des surfaces (confiance relevée sous 3 % d'écart, doute
au-delà) ; nord lu sur la flèche avec sa marge à la limite de secteur. Chaque désaccord devient un doute porté par la
donnée.

### 8. Projet automatique — `src/engine/auto.ts`

`buildAutoProject` construit les étages chauffés (du bas vers le haut), leurs contours et arêtes, pièces, baies,
hauteurs (convention extérieure par défaut, repli de niveau fini à niveau fini), toiture, plancher bas, nord, parois à
couches (`materials.ts`, U pré-calculé par `uvalue.ts`), types de fenêtres, identité et installations proposées.
Rien de ce qu'il met dans le projet ne porte la provenance « vous » ; une valeur déjà confirmée par l'utilisateur
n'est jamais écrasée par une nouvelle lecture.

Le parcours automatique est retenu (`sufficient`) s'il y a au moins un plan d'étage lu avec son contour et une échelle
sûre, une toiture et un plancher bas proposés, et au plus huit questions sur le plan (`MAX_AUTO_DOUBTS`). Sinon, la
première raison est montrée à l'utilisateur et le parcours guidé reprend la main.

### 9. Questions de doute — `src/engine/doubts.ts`, `doubtAnswer.ts`

Chaque donnée reçoit des signaux de groupes indépendants (texte, géométrie, coupe, façades, cartouche, IFC,
bibliothèque du bureau, hypothèse). Confiance = 1 − Π(1 − w), un signal par groupe, w = 0,7 (fort), 0,4 (faible),
0 (hypothèse) ; plafonnée à 0,4 si un signal fort la contredit, 0,6 si c'est un signal faible. Une question est
posée sous 0,85, 0,65 ou 0,35 selon l'impact de la donnée. Le catalogue (`DOUBT_CATALOG`) compte 21 questions ;
celles qui portent sur ce qu'aucun plan ne donne (matériaux, menuiseries, ventilation, chauffage, ponts thermiques,
solaire) ne comptent pas dans le plafond du parcours. « Je ne sais pas » garde la proposition, étiquetée hypothèse.
En construction neuve, menuiseries, chauffage et ventilation ne sont plus des questions mais des hypothèses (étape
suivante), sauf contradiction écrite sur la planche.

### 9 bis. Hypothèses de construction neuve — `src/engine/newbuild.ts`, `assumptions.ts`, `ventilation.ts`

Règle demandée par l'utilisateur : **pour une construction neuve, on part toujours d'un triple vitrage, d'une pompe à
chaleur air/eau qui fait aussi l'eau chaude avec un ballon dans le volume chauffé, et d'une ventilation double flux,
sauf si la planche dit autre chose.**

**Quand elle s'applique.** Seulement quand le bâtiment est NEUF : occasion lue avec assez de confiance pour que la
question « neuf ou existant » ne soit pas posée (`newBuildSettled`), ou tranchée « neuf » par l'utilisateur. Tant que
cette question est ouverte, rien n'est supposé : ni question ni carte sur ces trois sujets. Une réponse « neuf »
applique les hypothèses avec l'analyse de la planche (l'interface passe la lecture à `applyDoubtAnswer`) ; une
réponse « existant » les retire. Bâtiment existant : les trois questions restent posées comme avant, sans gamme
d'appareils ni bornes de saisie nouvelles.

**Ce qui est posé** (`applyNewBuildAssumptions`), toujours comme réponse PROPOSÉE (confiance 0, marque
`proposed[clé].assumption = 'new-build'`), jamais comme réponse de l'utilisateur :

| Hypothèse | Réponses | D'où viennent les valeurs |
| --- | --- | --- |
| menuiseries | triple vitrage ; Ug, Uf, Ψg, g, cadre et U des portes | valeurs d'usage de `materials.ts` (CPE réel) |
| chauffage et eau chaude | pompe à chaleur air/eau ; eau chaude par la pompe à chaleur ; ballon dans le volume chauffé ; plancher chauffant 35/28 | propositions d'usage d'une pompe à chaleur |
| ventilation | double flux ; débit de dimensionnement ; appareil de la gamme ; rendement et puissance de son certificat ; 24 h/j ; étanchéité « classe A+ ou A avec ventilation » (n50 = 0,6, sans mesure) | `ventilation.ts` |

Une réponse déjà confirmée par l'utilisateur, ou une question déjà tranchée, n'est jamais touchée.

**« Sauf si la planche dit autre chose ».** `systemMentions` (`src/semantics/equipment.ts`) relève, sur des lignes
courtes (au plus 120 caractères) hors cartouche, photo et couches de paroi, en français et en allemand ; puis
`analyzeNewBuild` décide :

**Règle de prudence** (ce que l'outil lit d'une mention écrite, et pourquoi). Une valeur « lu » doit être écrite ou
dessinée sur la planche ; dans le doute, l'outil ne lit rien et l'hypothèse reste, étiquetée « hypothèse ».

- *Mot entier.* L'équipement doit être écrit lui-même : « Heizkörpernische » est une niche, « Badheizkörper » ou
  « sèche-serviettes » un appoint de salle de bains, « Gaszähler » un compteur. Dans un mot composé allemand, c'est le
  DERNIER élément qui dit la chose : « Plattenheizkörper », « Kompaktheizkörper » sont des radiateurs,
  « Solewasserwärmepumpe » une pompe à chaleur sol/eau ; « Heizkörperventil », « Heizkörper-Anschluss » n'en sont pas.
  « Heizkörperheizung », « Röhrenradiator », « Radiatorenheizung » sont des radiateurs. Un umlaut écrit en deux
  lettres est le même mot (« Waermepumpe », « Heizkoerper », « Lueftungsgeraet »).
  Un radiateur ou un chauffage électrique de salle de bains (« Radiateur de salle de bains », « Elektroheizkörper
  Bad », « Heizkörper im Bad », « Infrarotheizung Bad ») est un appoint. Mais seul l'accessoire est écarté, pas la
  ligne : « Heizkörper (außer Bad) », « Radiateurs dans toutes les pièces sauf SdB », « Radiateurs (SdB :
  sèche-serviettes) », « Fußbodenheizung (elektrisch im Bad) », « Fußbodenheizung - Bad mit Handtuchheizkörper »,
  « Plancher chauffant dans la salle de bains et radiateurs », « Elektro-Direktheizung (Bad + Wohnräume) » nomment
  l'équipement du logement. De même quand la pièce est dite d'abord (« FBH, im Bad zusätzlich E-Heizkörper »,
  « Plancher chauffant ; SdB : radiateur électrique », « Heizkörper (im Bad elektrisch) ») ou que l'émetteur n'est
  que là (« Heizkörper nur im Bad », « Radiateur électrique uniquement dans la salle de bains »), panneau infrarouge
  ou plancher chauffant électrique compris (« Bad: Infrarotheizung », « Heizkörper; Bad: elektrische
  Fußbodenheizung »). Un « Öltank » est un
  réservoir, pas une chaudière ; un « Kollektor FBH » est la nourrice d'un plancher chauffant, pas un capteur solaire.
  Un local en titre laisse lire ce qui suit (« Chaufferie : chaudière à granulés », « Heizraum – Pelletkessel »).
- *Ce qui est nié ou en option n'est pas du projet* : « Pas de radiateurs », « Radiateurs non prévus », « Plancher
  chauffant en option », « Fußbodenheizung optional », « nicht vorgesehen » : rien n'est lu de la chose niée. La
  négation et l'option ne valent que pour ce qu'elles qualifient : « Chaudière gaz, PV en option », « Gas-Brennwertkessel,
  Heizstab optional », « Sole/Wasser-Wärmepumpe (ggf. mit Kühlung) », « Wärmepumpe Luft/Wasser ggf. mit PV » gardent
  leur générateur lu ; « sans », « ohne » nient ce qui suit (« PAC sans appoint »), jusqu'aux deux-points (« Ohne Gas:
  Sole/Wasser-Wärmepumpe », « Chaudière gaz non prévue : PAC sol/eau » : ce qui suit les deux-points est lu). Un simple
  qualificatif avant les deux-points vaut pour ce qui suit (« Option : chaudière gaz », « Ersetzt: Ölkessel »).
  Un TITRE d'option ou de variante en tête de ligne, avec ou sans nom de rubrique (« Option chauffage : radiateurs »,
  « Options : poêle, radiateurs », « Variante 2: Pelletkessel », « Alternative: Gastherme », « Mehrpreis: … »,
  « Plus-value : … », « Chauffage (option) : radiateurs », « Option WP: Sole/Wasser »), met TOUTE la ligne en option :
  rien n'en est lu, pas même un élément qui suit une virgule (« Option : PV en toiture, PAC air/eau » : la pompe à
  chaleur reste une hypothèse). De même un titre de démontage (« Rückbau: Öltank und Ölkessel », « À démonter :
  chaudière fioul, radiateurs »), sauf si la ligne dit aussi ce qui vient (« Démontage : chaudière fioul, nouvelle PAC
  air/eau »). L'option dite juste avant « avec » / « mit » ne passe à ce qui suit que si c'est un AUTRE équipement
  (« Gasbrennwertkessel optional mit Solar », « Wärmepumpe Luft/Wasser ggf. mit PV ») ; devant un accessoire de la
  chose elle-même (« Fußbodenheizung optional mit Einzelraumregelung », « Kaminofen optional mit Sichtscheibe »),
  elle reste sur le nom qui précède. En français l'option suit toujours son nom : « PAC air/eau en option avec
  géocooling », « Chaudière gaz en option avec ballon solaire » mettent la pompe à chaleur ou la chaudière en option.
  Un titre d'option peut aussi s'ouvrir par un tiret (« Option - chaudière gaz », « Variante A – chaudière gaz »).
  L'option RETENUE est le projet (« Option retenue : chaudière gaz », « Variante 1 ausgeführt: Gas-Brennwerttherme »,
  « Gewählte Variante: Pelletkessel ») ; « Alternative Energien » n'est pas une variante.
- *La planche nie l'hypothèse elle-même* (« Pas de triple vitrage », « Keine Wärmepumpe », « Pas de plancher
  chauffant », « Sans VMC », « Keine KWL ») : c'est une contradiction. La question est posée en citant la mention, et
  RIEN n'est prérempli (ni lu, ni supposé) pour ce qui est nié ; avec une pompe à chaleur choisie ensuite, le plancher
  chauffant nié n'est plus proposé, et le dossier dit que c'est la planche qui l'écarte. Valent aussi négation : après
  le nom (« Triple vitrage non prévu », « non retenu », « PAC non prévue », « Fußbodenheizung nicht vorgesehen ») et
  la réponse d'une liste, quel que soit le séparateur (« Triple vitrage : non », « Triple vitrage – non », « Triple
  vitrage (non) », « Triple vitrage = non », « Wärmepumpe: nein », « VMC double flux : sans objet »). La négation ne
  vaut que si elle porte sur la chose ELLE-MÊME, pour tout le projet. Ce qui la PRÉCÈDE ne peut être qu'une rubrique
  ou un lien (« Pas de ventilation à double flux », « Pas de système double flux », « Keine Fenster mit
  Dreifachverglasung », « Pas de ventilation avec récupération de chaleur », « Ventilation : pas de double flux ») :
  un autre nom (« Pas d'unité extérieure PAC en façade principale », « Pas d'appoint électrique sur la PAC », « Keine
  Kühlung über Wärmepumpe », « Keine reversible Wärmepumpe ») est ce qui est nié, et l'hypothèse reste. Ce qui la
  SUIT ne la limite pas quand c'est le projet entier ou une raison (« dans le logement », « dans ce projet », « im
  ganzen Haus », « im Projekt », « pour raisons de coût », « aus Kostengründen », « car … », « wegen … ») ; un lieu
  précis (« dans le garage », « im Keller », « à l'étage », « côté rue », « pour la porte de garage »), un mot
  composé (« KWL-Leitungen ») ou un adjectif collé à la chose (« Pas de PAC réversible », « VMC simple flux : non »)
  la limitent : l'hypothèse reste, sans question. Après un lieu, même séparé par une virgule, un tiret, une
  parenthèse ou des deux-points (« Garage sans VMC », « Garage non chauffé, sans VMC », « Keller (ohne
  Fußbodenheizung) », « Garage : pas de plancher chauffant »), la négation ne vaut que pour ce lieu, et rien n'est
  lu ; après un équipement ou le bâtiment entier (« PAC air/eau sans plancher chauffant », « Maison sans VMC »), elle
  vaut pour le projet.
- *Récupération de chaleur niée* : « KWL ohne WRG », « VMC sans récupération de chaleur » disent une extraction (lue,
  question posée) ; avec un soufflage ET une extraction écrits (« VMC double flux sans récupération de chaleur »,
  « Zu- und Abluftanlage ohne WRG », « VMC DF sans récup. », « Double flux sans échangeur »), ce n'est ni une
  extraction ni la double flux avec récupération : la question est posée, rien n'est prérempli (« sans échangeur
  enthalpique » ne nie que la récupération d'humidité : la double flux reste lue).
- *Ce qui part n'est pas du projet* : à déposer, à démonter, à remplacer, supprimé, démoli, entfernen, wird entfernt,
  Abbruch, stillgelegt, ausbauen, wird abgebaut, demontieren, entsorgen, außer Betrieb, hors service… avant ou après
  le nom (un vitrage compris : « Einfachverglasung wird entfernt »), entre parenthèses (« Chaudière fioul (ancienne à démonter) »),
  même avec un adjectif entre les deux (« Convecteurs électriques existants à déposer »). Après un nom dit nouveau
  (« Nouvelle chaudière gaz, ancienne à déposer »), « ancienne » désigne l'autre élément, qui part ; le nouveau reste
  lu. Remplacement : « X remplacé par Y », « Remplacement X par Y », « Ersatz X durch Y » : Y est lu ; à la forme active
  (« Neuer Gaskessel ersetzt alten Ölkessel », « PAC air/eau remplace la chaudière fioul », « PAC air/eau en
  remplacement de la chaudière gaz », « … au lieu de … », « … anstelle … »), c'est le sujet qui est lu. « Ölkessel,
  ersetzt durch Wärmepumpe » : ce qui précède part. En tête de ligne, « Statt Gaskessel: Wärmepumpe », « Au lieu de la
  chaudière gaz : PAC sol/eau » : ce qui suit les deux-points est lu ; sans deux-points (« Statt Ölkessel Luft/Wasser-
  WP »), rien ne dit où finit ce qui part : la question « deux générateurs » est posée. « Ausbau » ne dit un démontage
  qu'à côté d'un équipement, avant lui (« Ausbau Ölkessel », « Ausbau der alten Ölheizung ») ou seul après lui
  (« Ölkessel: Ausbau », « Ölkessel (Ausbau) », « Ölkessel – Ausbau ») : « DG-Ausbau », « Ausbau DG: »,
  « Dachausbau », « Innenausbau », « Fußbodenheizung im Ausbau DG » sont un aménagement. Une ligne qui parle d'un
  AUTRE bâtiment (« Chaudière de l'immeuble voisin », « chaudière gaz du voisin », « des Nachbargebäudes »,
  « Gastherme im Nachbarhaus », « Ölkessel des Nachbarn », « Maison voisine : chaudière fioul », « hors projet ») ne
  dit rien du projet. « Maison mitoyenne » n'en est pas un : c'est souvent le projet lui-même (« Maison mitoyenne :
  chaudière gaz », « Construction d'une maison mitoyenne ») ; dans le doute (« Chaudière fioul de la maison
  mitoyenne ») la question est posée ; le voisin comme simple repère (« local voisin de la cuisine », « commune avec la maison voisine », « à 3 m
  du voisin », « rejet éloigné du voisin », « mur du voisin isolé », « Abstand zum Nachbarn », « zum
  Nachbargrundstück », « côté voisin ») laisse la ligne au projet : « du voisin », « des Nachbarn » ne désignent
  l'équipement d'un autre que juste après un nom d'équipement. Un
  équipement d'un bâtiment existant à côté (« Bestandsgebäude: Ölkessel », « Altbau: Ölkessel ») est existant : pour
  un projet neuf, ce n'est pas son générateur.
- *Un appoint n'est pas le générateur* (« d'appoint », « Zusatz- », « Heizstab ») : pas de question « deux
  générateurs ». Mais il ne retire que lui-même : dans « Sole/Wasser-Wärmepumpe mit Heizstab » ou « PAC air/eau +
  appoint électrique », la pompe à chaleur est lue. « Chaudière gaz - appoint » : après un tiret, « appoint » qualifie
  le nom qui précède. Une résistance (« Heizstab »), ou un appoint lui-même en option (« appoint en option »), ne dit
  jamais rien du générateur écrit avant.
- *Débit* : un nombre en m³/h n'est le débit de l'installation que si la ligne le dit (« Débit VMC 140 m³/h »,
  « Nennvolumenstrom »). Bouche, pièce, Zuluft/Abluft, hotte, capacité d'un appareil (« max », « bis », « ComfoAir
  Q350 (350 m³/h) ») : rien n'est lu. « 1 200 m³/h » est un seul nombre ; « 139,5 m³/h » est lu exactement. Une
  fourchette (« 120-150 m³/h »), un multiplicateur (« 2 x 150 m³/h »), plusieurs débits sur la ligne, un code
  d'appareil (« VMC Q350 m3/h ») ou un débit de fuite : rien n'est lu. Un débit écrit entre le débit de
  dimensionnement et deux fois ce débit est pris, lu, sans question ; hors de cette plage, la question est posée, et la
  carte ne nie que le débit (la double flux écrite reste lue).
- *Système* : la double flux n'est lue que si elle est écrite (double flux, WRG, récupération de chaleur) ou si un
  appareil double flux de la gamme est nommé ; « VMC », « KWL », « Lüftung » seuls la laissent en hypothèse. Une
  « Zu- und Abluftanlage », « Zuluft- und Abluftanlage » n'est pas une simple flux (avec « mit WRG », c'est la double
  flux) ; un ventilateur de pièce (« Abluftventilator Bad ») n'est pas le système du logement. Une récupération de
  chaleur sur les eaux usées (« Duschwasser-WRG », « récupérateur de chaleur sur eaux grises ») n'est pas de la
  ventilation, sans effacer une double flux écrite ailleurs sur la ligne ; sur une ligne de douche sans aucun mot de
  ventilation (« Douche à récupération de chaleur », « Dusche mit WRG », « Duschrinne mit Wärmerückgewinnung »), toute
  récupération est celle de l'eau. Une simple flux qui part (« VMC simple flux remplacée par VMC double flux ») n'est pas lue.
- *Eau glycolée, Sole* : une pompe à chaleur sol/eau seulement avec une pompe à chaleur ou un captage sur la ligne
  (pas un puits canadien ni un Erdwärmetauscher, pas un circuit solaire ; une « sonde de température » ne capte rien).
  Le type ÉCRIT l'emporte sur le fluide : « PAC air/eau monobloc, eau glycolée » reste air/eau.
- *Émission* : « Radiateurs », « Heizkörper » contredisent le plancher chauffant supposé (question) ; « Plancher
  chauffant », « Fußbodenheizung », « FBH », « Chauffage par le sol » écrits sont lus (le régime 35/28, non écrit,
  reste une hypothèse) ; électrique (« Fußbodenheizung elektrisch », « Plancher chauffant (électrique) »), c'est un
  chauffage électrique direct. Une émission écrite à côté d'un autre générateur (« Gastherme mit Heizkörpern »,
  « Chaudière gaz + radiateurs ») est lue elle aussi ; une pompe à chaleur air/eau écrite reste lue quand seule
  l'émission ou l'eau chaude est contredite (« PAC air/eau, radiateurs »).
- *Un texte de source ne dit jamais plus que la planche* : « VMC » seul donne « la planche écrit « VMC », sans dire le
  système de ventilation » ; « PAC » seule, « sans dire le type de pompe à chaleur ».
- *Doute sur le générateur, le vitrage ou le système de ventilation* : la question est posée en citant la mention,
  sans rien préremplir comme « lu ».

Une ligne d'équipement est lue jusqu'à 60 caractères ; au-delà, c'est une phrase de notes générales (« Nouvelle
chaudière à pellets, ancienne chaudière fioul à démonter », 65 caractères, n'est donc pas lue : limite connue).

Le vocabulaire est fini : une mention qu'il ne sait pas lire laisse l'hypothèse (étiquetée telle), c'est une limite
annoncée. Toutes les mentions essayées (2984, dont 20 limites connues, visibles comme tests attendus en échec) sont
gardées dans un corpus figé (`tests/semantics/corpus/mentions.ts`), jugé
par `tests/engine/corpus-mentions.test.ts` d'après cette règle : une correction de vocabulaire qui casse un cas voisin
y échoue. Pour les mentions qui nient l'hypothèse, le corpus exige aussi que rien ne soit prérempli.

Tout est comparé sur le texte replié (minuscules, sans accents, « ß » → « ss »), mots entiers ; traits d'union, barres
et espaces sont équivalents là où l'usage hésite (« air/eau », « air-eau », « Luft/Wasser », « Luft-Wasser »).

| Sujet | Contredit l'hypothèse (la question est posée, avec ce que dit la planche) | La confirme (confiance relevée, citée dans la source ; reste une hypothèse) |
| --- | --- | --- |
| vitrage | « double vitrage », « Zweifachverglasung », « 2-fach », « Doppelverglasung » ; un Uw écrit ; un Ug écrit différent de la valeur d'usage | « triple vitrage », « Dreifachverglasung » ; Ug écrit égal à la valeur d'usage |
| générateur | pompe à chaleur sol/eau ou eau/eau : « PAC sol/eau », « PAC eau/eau », « pompe à chaleur géothermique », « sonde géothermique », « Sole/Wasser », « Wasser/Wasser », « Erdwärme », « Erdsonde » ; un autre générateur nommé (voir ci-dessous) ; une chaudière ou un poêle sans pompe à chaleur écrite | « PAC », « WP », « PAC air/eau », « air-eau », « aérothermie », « Luft/Wasser-Wärmepumpe », « LWWP » |
| deux générateurs | une pompe à chaleur ET un autre générateur écrits (« PAC » et « Chaudière gaz ») : la question les cite tous les deux et ne propose rien ; aucun générateur n'est retenu (« à saisir ») tant qu'elle n'est pas tranchée | — |
| eau chaude | chauffe-eau électrique (« Ballon ECS électrique », « ECS électrique », « chauffe-eau instantané », « Elektro-Boiler », « E-Boiler », « Elektroboiler », « Durchlauferhitzer ») ou thermodynamique ; capteurs solaires thermiques ; ballon dessiné dans un local non chauffé ou hors du contour chauffé (et aucun ballon dedans) | ballon dessiné dans le contour chauffé |
| ventilation | simple flux : « VMC simple flux », « Simple-flux », « VMC SF », « VMC hygroréglable », « Abluftanlage » ; ventilation naturelle, « Fensterlüftung » ; un appareil de ventilation nommé hors de la gamme, ou de la gamme mais dont la plage ne couvre pas le débit | « double flux », « double-flux », « VMC DF », « KWL », « KWL mit WRG », « Komfortlüftung », « Wärmerückgewinnung » ; un appareil de la gamme nommé et adapté au débit |

**Générateurs reconnus** (`equipmentMentions`, `ReadEquipment.generator`). Un générateur demande un mot de générateur
(« chaudière », « chauffage », « Heizung », « Kessel », « Therme », « Brennwert »…) ou un mot composé qui en est un :
gaz (« Chaudière gaz à condensation », « Chauffage gaz », « Gasheizung », « Gas-Heizung », « Gaskessel »,
« Gasbrennwertkessel », « Gasbrennwerttherme », « Gastherme ») ; fioul (« Chaudière fioul », « Mazout », « Ölheizung »,
« Oelheizung », « Ölkessel », « Heizöl ») ; granulés (« Chaudière à granulés », « Pellets », « Pelletkessel », « Hackschnitzel ») ; bois
(« Chaudière bois », « Chaudière à bûches », « Holzheizung », « Stückholzkessel », « Scheitholz ») ; réseau de chaleur
(« Réseau de chaleur », « Chauffage urbain », « Fernwärme », « Nahwärme »). Le fioul, les granulés et le réseau de
chaleur ne servent qu'au chauffage : leur nom suffit. « Kombitherme » est une chaudière sans combustible dit. Une
ligne « PAC + chaudière gaz » donne les deux. Le type d'une pompe à chaleur n'est lu que par ce vocabulaire
(`writtenHeatPumpType`) : « PAC sur console », « PAC console murale » ou « sonde extérieure » (une sonde de
température) ne disent pas sol/eau.

**Ce qui n'est PAS une contradiction.** Un compteur, un raccordement, une arrivée ou une conduite (« Compteur gaz »,
« Raccordement gaz », « Arrivée gaz », « Gaszähler », « Hausanschluss Gas », « Gasleitung ») : une alimentation, pas un
générateur ; rien n'est présenté comme « lu : chaudière gaz » et l'hypothèse reste. Un local nommé d'après le
générateur (« Chaufferie », « Local chaudière », « Heizraum »). Un poêle à granulés, sauf s'il est dit chauffage
principal. « Chauffage au sol ». Un générateur qui part (« Chaudière existante à démonter », « à déposer »,
« Heizkessel Abbruch », « wird entfernt »). Une pompe à chaleur nommée (« Stiebel Eltron WPL 25 A », « Vaillant aroTHERM »,
« Daikin Altherma ») : ce n'est pas un appareil de ventilation (un fabricant suivi d'un chiffre ne suffit pas ; pour un
fabricant qui fait aussi des pompes à chaleur ou des radiateurs — Zehnder, Stiebel Eltron… — il faut un mot de
ventilation ou un modèle ComfoAir). Un fabricant de ventilation dont le nom est aussi un prénom, un nom de famille,
de rue ou d'entreprise (« Paul », « Helios », « Brink », « Renson », « Östberg ») ne suffit jamais avec un chiffre :
il faut un mot de ventilation ou une de ses gammes (« Paul Novus 300 », « Brink Flair 325 ») ; une adresse (« Rue Paul
Eyschen 12 », « …straße 12 ») ou « Paul Wurth 2 » n'est pas un appareil. Pour les autres fabricants, le modèle chiffré
doit suivre le nom (trois mots au plus). « UG 2,45 », « Raumhöhe UG 2,45 », « Fenster UG 1,20 », « LH UG: 2,45 »
(Untergeschoss) : un Ug ou un Uw lu demande un contexte de vitrage — un signe « = », « : » ou « ≤ », l'unité W/(m²K),
« -Wert », ou un mot de vitrage ou de fenêtre sur la ligne — et une hauteur (« 2,45 m », « OK », « Raumhöhe ») n'en est
jamais un. La casse du symbole compte : « Ug » est un vitrage ; « UG » en capitales n'en est un qu'avec son unité
(« UG = 0,6 W/m²K »).

**Contradiction partielle (eau chaude).** Une contradiction qui ne porte QUE sur l'eau chaude ou le ballon
(`NewBuildFinding.scope === 'hot-water'` : chauffe-eau électrique ou thermodynamique, capteurs solaires, ballon hors du
volume chauffé) ne fait pas tomber la pompe à chaleur : générateur, émission et températures restent posés comme
hypothèses ; seule la partie contredite prend ce que dit la planche (« lu »), la partie non contredite garde son
hypothèse (ballon dans le volume chauffé pour un chauffe-eau électrique). La question de chauffage est posée
(« Eau chaude : la planche dit autre chose… »), avec la pompe à chaleur air/eau proposée. Y répondre une pompe à
chaleur (l'accepter, la choisir, ou « je ne sais pas ») tranche le GÉNÉRATEUR seulement : l'émission, les températures
et le ballon supposés restent des hypothèses de construction neuve, étiquetées comme telles dans le dossier, jamais
« proposé par la lecture ». Un autre générateur retire l'émission d'une pompe à chaleur.

**Vitrage contredit** (`glazingFromPlan`). Quand la planche ne dit pas triple vitrage, ses valeurs d'usage ne sont plus
posées : Ug, g et Ψg des types de fenêtres sont vides (« à saisir ») et le Uw n'est plus calculé ; un Ug ou un Uw chiffré
écrit sur la planche devient la valeur, étiquetée « lu » (provenance `plan`). Le cadre (Uf, largeur) et le U des
portes restent des hypothèses « à vérifier », avec une source qui ne parle plus de triple vitrage. La question ne
propose rien ; la valider sans rien saisir n'inscrit rien comme « vous » (seules les valeurs saisies sur la carte le
sont). Les types de fenêtres refaits ensuite (hauteurs, nord) gardent ce vitrage.

La phrase de contradiction (`Doubt.contradiction`) est rendue dans la langue demandée ; l'interface la met en tête
de la carte, suivie de « Je ne suppose donc pas … ». Sans lecture (projet rouvert sans sa planche), seule une
proposition déjà faite par la lecture et différente de l'hypothèse vaut contradiction.

**Ventilation par défaut** (`ventilation.ts`). Débit de dimensionnement = renouvellement d'air minimal de LuxEeB-Tool
pour le bâtiment de référence (0,35 par heure) × volume d'air Vn = An × 2,5 m, arrondi au m³/h. Il suit An tant que la
ventilation est une hypothèse (`followNewBuildAssumptions`, appelé par le moteur après chaque réponse, par le dossier,
et par l'interface après TOUTE modification du projet, correction du contour ou des pièces dans l'éditeur comprise,
dans le même pas d'annulation). L'appareil proposé est le plus petit de la gamme dont la plage certifiée couvre le
débit :

| Appareil | Plage certifiée | Récupération de chaleur | Puissance spécifique |
| --- | --- | --- | --- |
| Zehnder ComfoAir Q350 | 70 à 270 m³/h | 90 % | 0,24 W/(m³/h) |
| Zehnder ComfoAir Q450 | 70 à 345 m³/h | 88 % | 0,21 W/(m³/h) |
| Zehnder ComfoAir Q600 | 70 à 460 m³/h | 87 % | 0,24 W/(m³/h) |

Valeurs : base des composants certifiés du Passive House Institute (versions à échangeur de chaleur), consultée le
28.11.2026 ; la puissance y est en Wh/m³, la même grandeur que les W/(m³/h) de LuxEeB-Tool. Les fiches des fabricants
(EN 13141-7) donnent des rendements plus élevés : on garde les valeurs certifiées par un tiers, plus prudentes. Au-delà
de 460 m³/h, aucun appareil n'est proposé et la question de ventilation est posée (plusieurs appareils ou une centrale
à dimensionner). Sous 70 m³/h (petit logement), le Q350 reste proposé, mais SIGNALÉ : la source de ses valeurs ne dit
plus « qui couvre » mais « attention : 55 m³/h, sous la plage certifiée… », la carte porte l'avertissement en tête de
ses détails, et `ventilationRangeWarning(answers, lang)` le rend à l'interface et aux exports (`{ unit, flow, range:
'below' | 'above', text }`, null dans la plage) : 'below' pour un petit logement, 'above' pour un appareil choisi
trop petit. Un appareil de la gamme écrit sur la planche est retenu (lu), même plus grand que le dimensionnement ; la
question n'est posée que si le débit sort de sa plage.

**Contrat de la carte de ventilation** (`applyDoubtAnswer(projet, carte, 'balanced-hr', langue, { ventilation })`).
`ventilation` dit ce que l'utilisateur a fait de CHAQUE champ (`ventilationUnit`, `ventilationFlow`, `heatRecovery`
en fraction, `fanPower`, `airtightness`, `n50`) : champ ABSENT = non touché ; `null` = vidé ; valeur = saisie.
- Saisi : « vous », ne bouge plus (un débit saisi ne suit plus An).
- Vidé : reste vide, « à saisir », à l'utilisateur ; rien n'y revient, même quand An change et que l'appareil supposé
  suit le débit (un appareil vidé est noté `''`). Limite : un rendement vidé, puis l'appareil retiré (débit hors de la
  gamme) puis revenu, est rempli de nouveau ; un nombre vidé ne garde pas de marque.
- Non touché : une hypothèse reste une hypothèse. Le débit suit An ; un appareil supposé suit le débit ; rendement et
  puissance sont ceux du certificat de l'appareil RETENU s'il est de la gamme (hypothèses, source « Appareil choisi par
  vous : … ; valeurs de son certificat »), vides pour un autre appareil — jamais ceux d'un autre appareil. Le nom
  affiché (« Zehnder ComfoAir Q450 »), l'identifiant ou le modèle seul (« ComfoAir Q450 ») désignent l'appareil de la gamme.
- Bâtiment neuf : un débit, une étanchéité ou un appareil manquants reçoivent leur valeur par défaut (hypothèses) ;
  une question « simple flux » corrigée en double flux reçoit donc l'appareil dimensionné.
Sans `ventilation` (réponses d'avant), valider la carte confirme les valeurs supposées, sauf le rendement et la
puissance d'un appareil qui n'est pas de la gamme (vidés).

**« Je ne sais pas » sur une carte d'hypothèse** : l'hypothèse reste une hypothèse (confiance 0), la question n'est pas
notée tranchée et la carte reste disponible ; rien ne devient une proposition de la lecture. Un fichier enregistré
avant `settledAssumptions` : une réponse égale à l'hypothèse, que la planche ne contredit pas, venait de sa carte
(qui reste modifiable) ; la liste est désormais toujours écrite, même vide, pour que son absence désigne ces fichiers.

**Neuf → existant** (`removeNewBuildAssumptions(projet, lecture, langue)`). Les hypothèses non confirmées s'en vont,
et les propositions de la LECTURE qu'elles recouvraient reviennent (PAC lue, ballon lu, ventilation lue :
`readingSystemProposals`), comme pour un bâtiment lu existant d'emblée. Sans la lecture, les valeurs retirées
restent vides.

**Corriger « neuf ou existant » dans l'interface** (`store.changeOccasion`). La ligne « Type de preuve » de l'écran
« lu » porte un « Modifier » (deux choix) tant que la question « occasion » n'est pas posée. La réponse passe par
`applyDoubtAnswer` sur la question « occasion » (celle du moteur quand elle est ouverte, sinon la même à deux choix,
`auto.occasionDoubt`), avec la lecture et les feuilles : « existant » retire les hypothèses et fait revenir les
questions vitrage, chauffage et ventilation ; « neuf » les applique avec l'analyse de la planche. Un pas d'annulation.
Le même chemin sert quand « neuf ou existant » est répondu dans les questions du parcours guidé ou dans le mode
expert (`store.answer` avec `occasion`).

**Parcours guidé** (plans DWG/DXF/IFC, images, PDF qui ne suffisent pas à la lecture automatique). La règle vaut aussi
là, sans second mécanisme : une planche dont le cartouche dit « neuf » ou « existant » donne le type de preuve à
l'acceptation du plan, comme proposition de la lecture ; un « neuf » lu avec une confiance d'au moins 0,65 (ou
`newBuildSettled`) applique aussitôt `applyNewBuildAssumptions` / `followNewBuildAssumptions` avec sa lecture, et la
réponse lue reste montrée, à confirmer d'un geste, sur l'écran de la question indispensable ; sinon la question « neuf ou existant » est posée sur l'écran de la question indispensable
(toiture et plancher bas), avant le résultat et avant les notes fenêtres, chauffage et ventilation. Les cartes
`collectAssumptionCards` sont offertes dans le parcours guidé pour un bâtiment neuf : les notes de visite et le
résultat montrent les valeurs supposées « hypothèse · construction neuve » avec « Modifier ». Une réponse donnée sur
une note de visite (`setAnswers`) retire `answers.proposed[clé]` : elle est « vous », jamais « hypothèse » ni
« proposée par la lecture ». Une réponse à la donnée PRINCIPALE d'une hypothèse encore supposée (générateur,
système de ventilation) passe par la carte du moteur (`applyDoubtAnswer` sur la carte, `store.withAssumptionAnswer`),
comme depuis son dialogue : la carte reste (marquée confirmée), et ce qui reste supposé (eau chaude, ballon, appareil,
débit, rendement, puissance, étanchéité) reste montré « hypothèse · construction neuve » avec « Modifier ». Seule la
donnée répondue devient « vous » : la ventilation passe sans champ d'appareil touché, et une valeur que le moteur
confirmerait avec la carte sans que l'utilisateur l'ait touchée garde sa marque d'hypothèse. Bâtiment existant : rien
n'est supposé.

**Étiquettes à l'écran** (`ui/shell/auto.ts`, `DossierExtras.tsx`). La confiance d'une réponse se lit sur
`answers.proposed` (`answerProvenance`, la même règle que les exports) : rien de proposé = « vous » ; hypothèse de
l'outil ou absence seulement déduite (photovoltaïque « Non » faute de panneaux) = « hypothèse » ; proposition de la
lecture = « lu ». Une valeur du dossier se lit sur `DossierValue.basis` : 'tool' (n50 de l'option, Fx, règlement) =
« outil », 'usage' = « hypothèse », 'user' = « vous ». Une ligne de tableau se juge sans ses colonnes
`identifier` ; lues et saisies, elle dit les deux (« lu + vous ») ; une valeur « outil » ne fait pas la confiance
d'une ligne qui en porte d'autres. `GuideItem.tool` et `ProjectFact.tool` s'affichent « outil ». Les contrôles du
Plausibilitätscheck (`plausibilityRowTrust`) prennent la base des valeurs du dossier dont ils sont calculés (n50 →
champ n50 de la feuille 8, rendement → champ « Wärmerückgewinnung », rapports → surfaces et hauteurs des tableaux),
jamais celle de la plage ou du verdict ; non calculés, ils n'ont pas d'étiquette. Une ligne d'hypothèse de construction neuve
(vitrage, chauffage, eau chaude, ventilation) n'est « vous » que si TOUTES les réponses qu'elle montre sont les
vôtres (`assumedRowTrust`) : l'eau chaude restée supposée après un autre générateur reste « hypothèse », et une note
de visite ne montre que ce qui est encore supposé.

**Pourquoi des hypothèses.** Aucune planche d'autorisation ne porte le rendement ni la puissance de la centrale
réellement posée, ni le débit réglé à la mise en service. Les valeurs proposées sont plausibles pour un logement neuf
mais ce ne sont pas celles du projet, et elles peuvent être plus favorables que celles de l'appareil posé (sur la
planche réelle d'essai, l'expert a saisi un appareil d'une autre marque, avec un débit plus élevé d'environ 7 % et un
rendement et une puissance moins favorables). Elles restent donc étiquetées hypothèses partout et listées dans le
dossier, à remplacer par celles de l'appareil posé.

**Convention de l'appareil.** `answers.ventilationUnit` porte le NOM AFFICHÉ de l'appareil (« Zehnder ComfoAir
Q350 »), ou le nom libre d'un autre appareil tel que l'expert l'a écrit : c'est ce que le dossier montre et ce qu'on
reporte dans LuxEeB-Tool. `ventilationUnitByName` accepte aussi l'identifiant de la gamme et ignore la casse, pour
rouvrir un projet écrit autrement. Un appareil libre ne suit plus An.

**Cartes.** `collectAssumptionCards` rend, pour chaque hypothèse appliquée sans question, la même carte que la
question qu'elle remplace (`assumed: true`) : l'interface l'ouvre par « Modifier » et la réponse passe par
`applyDoubtAnswer`. Avec `{ confirmed: true }`, une hypothèse déjà tranchée par l'utilisateur garde sa carte, marquée
`confirmed` (et jamais `assumed`), avec ses valeurs actuelles : elle reste modifiable, aussi après un rechargement ou
la réouverture du fichier de projet, et ne compte plus parmi les hypothèses. Seule une hypothèse tranchée DEPUIS SA
CARTE (réponse donnée, pas « je ne sais pas ») garde cette carte : le projet la note dans `answers.settledAssumptions`
(gardé dans le fichier de projet). Une question posée parce que la planche contredisait l'hypothèse (« VMC simple
flux ») porte une valeur lue, pas supposée : une fois répondue, c'est une réponse ordinaire, hors du groupe des
hypothèses de construction neuve, modifiable comme toute autre réponse.

**Questions qui restent sur une planche neuve sans contradiction.** Surfaces sans étiquette (s'il y en a), matériaux,
ponts thermiques, convention des hauteurs de baies (si plan et façade diffèrent) ; et les énergies renouvelables
quand la planche n'a pas de plan de toiture (rien ne dit alors s'il y a des panneaux) : un doute réel, pas une
hypothèse de construction neuve.

**Raccords moteur ↔ interface.**

- *Qualificatifs* (`src/semantics/equipment.ts`, `qualifiersOf`) : chaque mot « existant / à démonter / conservé »
  (« Bestand / entfernen / bleibt ») s'attache au nom le plus proche du même morceau ; un adjectif allemand décliné
  (« vorhandener ») au nom qui le suit. Il ne vaut pour l'équipement que si ce nom en fait partie (combustible, type
  compris). « avec », « mit », « plus » séparent deux équipements d'un même morceau.
- *Uw* (`engine/uvalue.ts`, `refreshedUw`) : une seule règle, pour la carte, le moteur et les exports. Un Uw lu ou
  saisi reste ; seul un Uw absent ou pré-calculé est refait, ou vidé s'il ne peut plus l'être.
- *Cartes champ par champ* (`engine/doubtAnswer.ts`) : `applyDoubtAnswer` prend un contexte `ventilation`, `heating`
  ou `windows`. Clé absente = non touché (l'hypothèse reste une hypothèse, la lecture reste lue) ; null = vidé
  (marque durable `clearedByUser`) ; valeur = saisie (« vous »). Sans contexte : comportement d'avant.
- *Parcours guidé* : `applyNewBuildAssumptions` suppose la double flux même sans An ; `followNewBuildAssumptions`
  pose débit et appareil dès que An est connue. `tripleUsageOnTypes` pose les valeurs d'usage du triple vitrage sur
  les types sans valeurs (marque `assumption: 'new-build'` sur la valeur) ; `removeNewBuildAssumptions` les retire.
  Une seule décision « neuf » pour les deux parcours : `newBuildSettled`.
- *Choix principal* (`engine/doubtAnswer.ts`, `setMainChoice`) : dans une réponse champ par champ, un générateur ou un
  système inchangé et seulement proposé garde sa base ; `mainChosen` (note du parcours guidé) le rend « vous ».
- *Types refaits* (`retypeExpertWindows`) : chaque nouveau type reprend, champ par champ, les valeurs de l'ancien type
  de ses baies. La carte des menuiseries lit les types que les baies utilisent (`windowTypesInUse`).
- *Débit écrit* (`semantics/equipment.ts`, `writtenAirFlow`) : lu, jamais un code de modèle (`NOT_FLOW_AFTER`) ;
  autre que le dimensionnement : question. Code de modèle avec un mot de ventilation : `namesUnitByCode`.
- *Déduit ou écrit* (`readingSystemProposals`) : air/eau d'une « PAC » sans type, eau chaude par le générateur, double
  flux d'après « VMC » seul, absence de panneaux : propositions `tool` (hypothèse). Hypothèse neuve écrite telle
  quelle : `read` (lu). Provenance de A : `envelopeAreaProvenance` (parois non déduites).

### 10. Dossier — `src/export/dossier.ts`

Une section par feuille de LuxEeB-Tool 6.25 (`SHEETS_625` dans `src/core/cpe.ts`), colonnes aux intitulés de l'outil,
chaque valeur avec sa provenance, sa confiance et sa source ; puis les pré-contrôles du « Plausibilitätscheck », les
hypothèses à confirmer (réponses proposées sous 0,65 et valeurs d'usage) et les questions déjà tranchées. Les
hypothèses de construction neuve forment un bloc à part (`DossierAssumption.group === 'new-build'`, intitulé
« Hypothèses de construction neuve »), après les autres, dans le dossier à l'écran, le CSV et le rapport ; chacune n'y
figure qu'une fois et compte dans le total unique des hypothèses. À l'écran, une entrée par hypothèse avec son
« Modifier » ; une hypothèse tranchée par l'expert depuis sa carte y reste, « vous », et quand toutes le sont, le bloc
s'intitule « Construction neuve : valeurs tranchées par vous ». La feuille « Ventilation » donne l'appareil, le
débit, 24 h/j, le rendement et la puissance, chacun avec sa provenance et la source des valeurs de l'appareil.

## Essais

- **Planches synthétiques** du dépôt : [`tests/fixtures/pdf/planche/`](../tests/fixtures/pdf/planche/LISEZMOI.txt).
  `tests/readers/pdf/planche-lecture.test.ts` les lit de bout en bout et compare chaque résultat à la vérité :
  pièces à 1 %, emprise et contour chauffé à 2 %, arêtes mitoyennes et vers le non chauffé à 5 %, baies à 3 cm, nord
  à 3°. `tests/engine/auto*.test.ts` vérifient le projet automatique et chaque réponse du catalogue ;
  `tests/engine/newbuild*.test.ts` les hypothèses de construction neuve et chaque contradiction (mentions ajoutées à
  la lecture, les PDF synthétiques n'en portant pas) ; `tests/ui/shell/autoflow-planches.test.tsx` et
  `autoflow-hypotheses.test.tsx` font tout le parcours dans l'interface avec le vrai moteur.
- **Planche réelle** : une seule, privée, jamais copiée dans le dépôt ; les essais se font hors dépôt. Les écarts
  mesurés sont résumés dans le README, en pourcentages.

## Ce qui reste fragile

- Les seuils viennent d'une planche réelle (export Archicad) et de quatre planches synthétiques. Une autre chaîne
  d'export peut mettre en défaut l'opacité d'un voile, le contraste vitre / cadre, l'écart des exposants, la portée
  d'un vantail.
- Le garde-fou `geometryIsBetter` est tout ou rien : une géométrie meilleure sur un point et moins bonne sur un autre
  garde l'ancienne lecture en entier.
- Une cote de baie est rattachée au plan le plus proche (à 4 m) : deux plans très proches sur la page pourraient se
  voler une chaîne de cotes.
- Un local séparé par l'isolant mais sans nom de local non chauffé reste compté chauffé, sans question.
- La règle « maison isolée » demande au moins trois côtés, chacun avec une baie ou un isolant : un pignon aveugle
  sans isolant extérieur dessiné laisse la question de mitoyenneté.
- Durée : de 3 à 4 secondes pour une planche A1 chargée, dont environ la moitié pour l'extraction pdf.js.
- Hypothèses de construction neuve : la détection des contradictions repose sur un vocabulaire (français, allemand)
  et une liste de fabricants ; une mention écrite autrement (abréviation de bureau, autre langue) n'est pas vue, et
  l'hypothèse reste posée. Un appareil n'est reconnu que si le fabricant et un numéro sont sur la même ligne. Les
  sources enregistrées dans le projet restent dans la langue où les hypothèses ont été posées.
