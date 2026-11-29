# Plan2CPE

Plan2CPE lit une planche d'autorisation de bâtir et prépare tout ce qu'il faut saisir dans **LuxEeB-Tool**, l'outil
officiel luxembourgeois de calcul du certificat de performance énergétique (CPE) des bâtiments d'habitation.

On dépose la planche. Le logiciel y reconnaît les plans, les coupes, les façades, le tableau des surfaces et le
cartouche, construit le bâtiment tout seul, puis ne pose que les questions où il a un doute. Il rend un dossier
rangé dans l'ordre des feuilles de LuxEeB-Tool 6.25, avec les intitulés de l'outil. Chaque valeur dit d'où elle
vient : lue et recoupée, lue, hypothèse, manquante, ou saisie par vous.

Tout se passe dans le navigateur : aucun fichier ne quitte l'ordinateur, il n'y a ni serveur ni compte.

Seuls les architectes et ingénieurs membres de l'OAI et les experts agréés peuvent établir un CPE. Plan2CPE prépare
la saisie et fait gagner le temps du métré et de la mise en forme. Il ne remplace ni le contrôle de l'expert ni la
visite du bâtiment.

## Ce que fait le logiciel

**Il lit la planche entière, même quand une seule page porte plusieurs vues.** Une planche d'autorisation réunit
souvent sur une page les plans de chaque niveau, le plan de toiture, des coupes, des façades, le tableau des surfaces,
une photo, la flèche du nord et le cartouche. Le logiciel découpe la page en vues d'après leurs titres (« PLAN
REZ-DE-CHAUSSÉE », « COUPE AA », « FAÇADE AVANT », « GRUNDRISS ERDGESCHOSS », « ANSICHT SÜD »…) et d'après leur
contenu (surfaces de pièces, cotes de niveau, grille d'un tableau). Une planche sur plusieurs pages se lit de la même
façon. Les titres en français et en allemand sont reconnus.

Sur chaque plan d'étage, il lit :

- **les pièces** et leur surface écrite (« S: 48,73 m² », « 21,95 m² »), comparée à la surface mesurée entre les
  murs ;
- **l'emprise** du bâtiment, recoupée par les cotes hors tout et par le tableau des surfaces ;
- **le contour chauffé** : un garage ou une cave que l'isolant dessiné sépare du logement est retiré du volume
  chauffé, et le mur qui les sépare devient un mur « vers un local non chauffé » ; un mur mitoyen est reconnu ;
- **les baies** avec leurs cotes : largeur et hauteur écrites l'une sous l'autre, allège (« ALL. 0,90 »), cotes au
  demi-centimètre (« 78⁵ »). La porte d'entrée, la porte de garage et la porte vers un local non chauffé sont
  distinguées des fenêtres ;
- **les surfaces sans étiquette** (escalier, dégagement) : elles sont mesurées mais jamais comptées sans votre
  accord.

Sur le reste de la planche, il lit :

- **les niveaux et les hauteurs** : cotes de niveau (« +0,20=+312,45 », « NF », acrotère, faîtage, égout) en plan et
  en coupe, et hauteurs libres cotées dans une coupe ou écrites (« HSP 2,45 ») ;
- **la toiture** : plate (acrotère dessiné, « pente 2 % ») ou inclinée, et ses dimensions sur le plan de toiture ;
- **les façades dessinées** : leurs baies, et le côté du plan qu'elles montrent. Elles confirment les hauteurs de
  baies lues sur les plans, ou les donnent quand le plan n'en écrit pas ;
- **les compositions de parois** annotées (« Composition mur : 24cm Béton / 18cm Isolation type EPS / 2cm Enduit de
  façade », « Wandaufbau », « Dachaufbau »…) : couches, épaisseurs, rôle de la paroi (mur extérieur, dalle sur sol,
  plancher au-dessus du garage, toiture) ;
- **les équipements écrits** (« PAC », « Boiler », « VMC », « Wärmepumpe »…), dont il tire une proposition de
  chauffage, d'eau chaude et de ventilation, toujours à confirmer ;
- **le nord**, sur la flèche dessinée ;
- **l'identité du projet** dans le cartouche : objet, type de bâtiment, nombre de logements, construction neuve ou
  existante, adresse, date, échelle.

**Il construit le projet tout seul** : étages chauffés, pièces comptées dans An, murs par orientation et par nature
(extérieur, mitoyen, vers le non chauffé), fenêtres et portes, planchers, toiture, volume.

**Il pré-calcule les valeurs U** à partir des couches lues (méthode simplifiée de la norme EN ISO 6946 pour les
parois, EN ISO 10077-1 pour les fenêtres). Une planche ne donne jamais les conductivités λ : le logiciel propose
des **valeurs d'usage**, relevées dans un CPE réel établi avec LuxEeB-Tool 6.25, et les affiche comme
**hypothèses** à remplacer par les valeurs déclarées des produits. Ce ne sont pas des valeurs réglementaires. Un
matériau sans valeur d'usage (brique, laine minérale, bois…) reste sans λ : il se choisit dans la base de LuxEeB-Tool.
Les menuiseries (Ug, Uf, Ψg, g, cadre) sont proposées de la même façon. LuxEeB-Tool fait foi : ces U servent à
contrôler la saisie et à voir l'effet d'une hypothèse.

**En construction neuve, il suppose au lieu de demander.** Pour un bâtiment neuf, il part toujours d'un **triple
vitrage**, d'une **pompe à chaleur air/eau** qui fait aussi l'eau chaude avec un **ballon dans le volume chauffé**, et
d'une **ventilation double flux** dont l'appareil est choisi d'après la taille du logement — **sauf si la planche dit
autre chose** (« double vitrage », « chaudière gaz », « VMC simple flux », « chauffe-eau électrique », ballon dessiné
dans le garage…). Ces valeurs entrent dans le projet sans question ; elles restent des **hypothèses** visibles
(« hypothèse · construction neuve »), modifiables à tout moment, et listées dans le dossier. Voir
[plus bas](#hypothèses-de-construction-neuve).

**Il ne pose que les questions où il a un doute** (voir plus bas la règle), et présente le dossier dans l'ordre des
feuilles de LuxEeB-Tool 6.25. Sur une planche neuve sans contradiction, il reste en général : les surfaces sans
étiquette (escalier), les matériaux (λ), les ponts thermiques et, si plan et façade ne disent pas la même hauteur de
baie, la convention des hauteurs de baies.

**Le parcours guidé reste le repli.** Pour un DWG, un DXF, une maquette IFC, une image, un PDF scanné, plusieurs
fichiers déposés ensemble, ou une planche que la lecture automatique ne comprend pas assez, le logiciel propose le
relevé guidé sur le plan, étape par étape, et dit pourquoi.

## Ce qu'il ne fait pas

- **Le passeport officiel et ses classes sortent de LuxEeB-Tool** (ou d'un autre outil reconnu), établis et signés
  par l'expert habilité. Plan2CPE prépare les données, il ne produit pas de certificat.
- **Il n'estime aucune classe énergétique**, ni besoin de chaleur : afficher une classe avant le calcul officiel
  serait trompeur.
- **Il n'écrit pas directement dans LuxEeB-Tool.** Il prépare des valeurs à copier, ligne par ligne ou en bloc. Pour
  aller plus loin, il faudrait un fichier de projet enregistré par l'outil (voir
  [plus bas](#pour-aller-jusquau-remplissage-direct-de-luxeeb-tool)).
- **Ce qu'un plan ne porte pas reste une hypothèse à confirmer** : conductivités des matériaux, vitrages et cadres,
  ventilation (appareil, débit, rendement), détail des installations de chauffage et d'eau chaude, ponts thermiques.
  Le logiciel propose une valeur courante, l'étiquette comme telle, et la liste dans « Hypothèses à confirmer ». Les
  valeurs de l'appareil de ventilation proposé en construction neuve sont celles de son certificat, pas celles de
  l'appareil que l'on posera : à remplacer.
- **Il ne lit pas les fichiers natifs** Archicad (`.pln`), Revit (`.rvt`) ou SketchUp (`.skp`) : il explique comment
  les exporter.

## Le parcours

### Parcours automatique (planche PDF)

1. **Dépôt** — on dépose la planche (un seul PDF, une ou plusieurs pages). Le logiciel montre où il en est : « J'ouvre
   la planche », « Je repère les vues », « Je lis les pièces », « Je mesure l'enveloppe », « Je lis les compositions
   des parois », « Je recoupe ce que j'ai lu », « Je prépare les questions ».
2. **« Voici ce que j'ai lu »** — les données lues, rangées en six groupes (projet, surfaces chauffées An, enveloppe,
   parois et couches, fenêtres et portes, installations), chacune avec son niveau de confiance. La miniature de la
   planche reste visible pendant qu'on fait défiler la liste : les vues reconnues y sont encadrées et « Voir sur la
   planche » entoure l'endroit d'où vient une donnée. En construction neuve, menuiseries, portes, chauffage, eau
   chaude et ventilation y sont des lignes « hypothèse · construction neuve » avec leur valeur en clair (« Double flux
   — Zehnder ComfoAir Q350 · 96 m³/h · 90 % · 0,24 W/(m³/h) »), la règle est dite une fois, près des installations,
   et CHAQUE ligne supposée a son « Modifier » (l'eau chaude ouvre la carte du chauffage, les portes celle des
   menuiseries) : la carte de l'hypothèse s'ouvre par-dessus l'écran, ce qu'on enregistre devient « vous » (un pas
   d'annulation), et reste modifiable ensuite. Un débit hors de la plage certifiée de l'appareil est signalé sous la
   ligne. La ligne « Type de preuve » a son « Modifier » (« Bâtiment neuf » ou « existant ») : toute la règle en
   dépend (voir plus bas).
   **Étiquettes.** « lu » = écrit ou dessiné sur la planche ; « vous » = saisi ou choisi par vous ; « hypothèse » =
   supposé par l'outil (un « Non » au photovoltaïque déduit de l'absence de panneaux en est une) ; « outil » = fixé
   par LuxEeB-Tool lui-même (n50 = 0,6 de l'option « classe A » choisie, Fx vers l'extérieur, version du règlement).
   Une ligne du dossier qui mêle des valeurs lues et saisies le dit (« lu + vous ») ; les colonnes qui ne font que
   nommer une ligne (numéro, nom) ne comptent pas : une porte dont le U est supposé est une « hypothèse ». Les
   contrôles du « Plausibilitätscheck » sont calculés : chacun prend l'étiquette des valeurs dont il vient (n50 de
   l'option supposée ou rendement de l'appareil supposé = « hypothèse », rapports de surfaces lues = « lu ») ; un
   contrôle que LuxEeB-Tool calcule lui-même (vide ici) n'a pas d'étiquette.
3. **Les questions de doute** — une carte par question, de la plus importante à la moins importante. Chaque carte
   donne la réponse proposée, la raison de la question (« je ne l'ai lu qu'à un seul endroit », « deux endroits de la
   planche ne disent pas la même chose », « le plan ne porte pas ces valeurs »…), l'extrait de la planche concerné et
   le temps estimé. On peut confirmer, choisir une autre réponse, répondre « Je ne sais pas » (la proposition est
   gardée et marquée hypothèse dans le dossier) ou **corriger sur le plan**. Les questions sur des valeurs d'usage
   (matériaux, menuiseries, ventilation, chauffage, ponts thermiques) se confirment toutes d'un seul geste. Une
   question posée parce que la planche contredit une hypothèse de construction neuve commence par le dire (« La
   planche écrit « VMC simple flux » … Je ne suppose donc pas une ventilation double flux. »).
4. **Le dossier** — un seul parcours : d'abord les chiffres clés, les questions encore ouvertes et les hypothèses à
   confirmer (dont le groupe « Hypothèses de construction neuve », un « Modifier » par hypothèse ; quand la question
   posée sur une hypothèse est déjà répondue, « Modifier » rouvre cette question) ; puis les feuilles
   de LuxEeB-Tool dans l'ordre de l'outil, chacune repliable avec un résumé aux unités de l'outil (« Zehnder ComfoAir
   Q350 · 105 m³/h »), avec ses lignes à copier (un pourcentage se copie « 90% », comme dans le guide de saisie) et à
   cocher « saisie » (la coche tient à la valeur, pas à la forme de son texte ; une valeur à saisir sur laquelle une
   question reste ouverte mène à la question qui la tranche, et à aucune autre) ; enfin « Ce qui reste à faire dans LuxEeB-Tool » (coller et relire, choisir les appareils
   réels, lancer le calcul, contrôler la plausibilité, signer). Les tableaux se copient aussi en bloc ; un relevé CSV,
   un dossier imprimable et le projet (`.json`) s'enregistrent.

**Corriger sur le plan.** Depuis une carte, ce bouton ouvre l'éditeur de plan sur l'étage et l'outil concernés
(contour, façades, baies, pièces, hauteur, nord, échelle). « Terminé, revenir » ramène à l'écran de départ, et les
questions sont recalculées avec la correction.

**Niveaux de confiance.** Ils suivent les mêmes paliers partout dans le logiciel :

| Étiquette | Ce qu'elle veut dire |
| --- | --- |
| lu et recoupé | lu sur la planche et confirmé par une deuxième source indépendante (confiance ≥ 0,85) |
| lu | lu sur la planche, à un seul endroit, ou calculé à partir de valeurs lues |
| hypothèse | rien sur la planche : valeur courante proposée par l'outil, à confirmer |
| hypothèse · construction neuve | supposée pour un bâtiment neuf (triple vitrage, pompe à chaleur air/eau, ballon dans le volume chauffé, ventilation double flux), sans question ; une mention concordante de la planche est citée dans la source, mais la valeur reste une hypothèse |
| manquant | ni lu ni proposé : à saisir |
| vous | saisi ou confirmé par vous |

Une donnée liée à une question encore ouverte porte en plus la mention « à vérifier ». Rien de ce que le logiciel
met dans le projet ne passe à « vous » sans un geste de votre part.

**La règle des questions de doute.** Chaque donnée reçoit des signaux de sources indépendantes : texte de la
planche, géométrie du plan, coupe, façades dessinées, cartouche, hypothèse de l'outil. Deux sources qui concordent
donnent une donnée sûre ; une seule source donne une donnée lue ; deux sources qui se contredisent font tomber la
confiance. Une question n'est posée que si la confiance reste sous un seuil qui dépend du poids de la donnée dans le
calcul : 0,85 pour ce qui pèse lourd (échelle, toiture, plancher bas, locaux non chauffés, An), 0,65 pour ce qui
pèse moins (hauteurs, pièces ambiguës), 0,35 pour le reste (nord, année). Ce que le plan ne peut pas dire
(λ, menuiseries, ventilation, chauffage, ponts thermiques) fait une seule question par feuille de LuxEeB-Tool, dont
les détails sont des lignes.

En construction neuve, menuiseries, chauffage et ventilation ne font pas de question : ce sont des hypothèses (voir
ci-dessous), sauf si la planche les contredit. Tant que « neuf ou existant » est douteux, cette question passe
d'abord, et rien n'est supposé avant la réponse.

Si la lecture ne suffit pas — aucun plan d'étage avec un contour chauffé, échelle non recoupée, toiture ou plancher
bas non lus, plus de huit questions sur le plan lui-même — le logiciel le dit en une phrase et passe au parcours
guidé.

### Hypothèses de construction neuve

**La règle.** Pour un bâtiment neuf (lu sur le cartouche, ou dit par vous), le logiciel suppose sans demander :

- **menuiseries** : triple vitrage, avec les valeurs d'usage des fenêtres et des portes ;
- **chauffage et eau chaude** : pompe à chaleur air/eau, qui fait aussi l'eau chaude, ballon dans le volume chauffé,
  plancher chauffant 35/28 ;
- **ventilation** : double flux, 24 h/j, étanchéité « classe A+ ou A avec ventilation » (n50 = 0,6, sans mesure), et
  un appareil par défaut (ci-dessous).

**« Sauf si la planche dit autre chose. »** Est reconnu comme contradiction, en français et en allemand : un double
vitrage écrit, un Uw écrit ou un Ug différent de la valeur d'usage ; une pompe à chaleur sol/eau ou eau/eau (« PAC
sol/eau », « sonde géothermique », « Sole/Wasser », « Erdwärme »), un autre générateur nommé (« Chaudière gaz »,
« Gasheizung », « Ölkessel », « Pelletkessel », « Holzheizung », « Fernwärme », « Nahwärme »…), une chaudière ou un poêle
sans pompe à chaleur écrite ; un chauffe-eau électrique (« Ballon ECS électrique », « Elektro-Boiler »,
« Durchlauferhitzer ») ou thermodynamique, des capteurs solaires thermiques, un ballon dessiné dans un local non
chauffé ou hors du contour chauffé ; une ventilation simple flux (« Simple-flux », « VMC SF ») ou naturelle, un
appareil nommé hors de la gamme ou dont la plage ne couvre pas le débit. La question est alors posée, avec ce que dit
la planche comme proposition. Une pompe à chaleur ET un autre générateur écrits : la question les cite tous les deux,
sans rien proposer, et aucun générateur n'est retenu tant qu'elle n'est pas tranchée. Une mention qui va dans le même sens (« PAC », « PAC air/eau », « Luft/Wasser-Wärmepumpe »,
« triple vitrage », « VMC double flux », « KWL mit WRG », ballon dessiné dans le local technique) est citée dans la
source, mais la valeur reste une hypothèse.

**Ce qui n'est pas une contradiction.** Un compteur, un raccordement ou une conduite de gaz (« Compteur gaz »,
« Gaszähler », « Hausanschluss Gas ») : ce n'est pas une chaudière. Un local (« Chaufferie », « Heizraum »). Une
chaudière qui part (« Chaudière existante à démonter », « Heizkessel Abbruch »). « PAC sur console » ou « sonde
extérieure » : une pompe à chaleur sans type, pas une sol/eau. Une pompe à chaleur nommée (« Stiebel Eltron WPL 25 A ») :
ce n'est pas une ventilation. Un nom de rue, de personne ou d'entreprise avec un chiffre (« Rue Paul Eyschen 12 »,
« Paul Wurth 2 ») n'est pas un appareil de ventilation, même si un fabricant porte ce nom. « UG 2,45 », « Fenster UG
1,20 » (sous-sol) : ce n'est pas un Ug ; un Ug lu s'écrit « Ug » avec « = », « : », l'unité W/(m²K) ou un mot de
vitrage sur la ligne (« UG » en capitales seulement avec l'unité, ou « UG-Wert » avec une valeur de vitrage ; « UG Wert
2,45 » n'est pas un Ug). Un appareil de la gamme écrit (« Zehnder Q350 », ou son code avec un mot de ventilation :
« VMC Q350 », « KWL Q450 ») est retenu, lu, avec les valeurs de son certificat ; avec un autre fabricant (« VMC Brink
Q350 ») ou une variante (« Q350 ERV »), non.

**Vitrage écrit.** Un Ug ou un Uw écrit est la valeur, « lu ». Il confirme le triple vitrage s'il en a l'ordre de
grandeur : Ug ≤ 0,8 et Uw ≤ 0,9 seuls, Ug ≤ 1,0 et Uw ≤ 1,3 avec « triple vitrage » écrit (seuils de
reconnaissance, jamais posés dans le CPE). Au-delà, c'est une contradiction : la question est posée.

**Existant, à déposer, conservé.** Le mot (« existant », « à démonter », « à déposer », « à remplacer », « conservé »,
« Bestand », « bestehend », « vorhanden », « entfernen », « bleibt »…) vaut pour le nom le plus proche, pas pour la
ligne. « PAC air/eau avec chaudière à démonter » : la PAC est lue, la chaudière écartée. « Chaudière gaz conduit
existant », « Gasheizung (vorhandener Gasanschluss) » : la chaudière n'est pas existante, elle contredit la PAC. Sur un
projet neuf, une chaudière existante seule est celle du bâtiment d'avant (la PAC reste supposée) ; une chaudière
existante CONSERVÉE (« conservée », « bleibt ») fait partie du projet : la question est posée.

**Contradiction partielle.** Si la planche ne contredit que l'eau chaude ou le ballon, la pompe à chaleur air/eau et
le plancher chauffant restent supposés ; la question porte sur l'eau chaude, avec ce qui a été lu. Une fois la question
répondue, le plancher chauffant 35/28 et le ballon restent des hypothèses (jamais « proposé par la lecture »).

**Vitrage contredit.** Si la planche dit double vitrage (ou un Ug qui n'est pas celui du triple), les valeurs du triple
vitrage disparaissent : Ug, g et Ψg sont à saisir, le Uw n'est pas calculé. Un Ug chiffré écrit sur la planche devient
la valeur, « lu ». Le cadre et les portes restent des hypothèses à vérifier. Valider sans rien saisir ne confirme rien.

**La ventilation par défaut.** Débit de dimensionnement = 0,35 renouvellement d'air par heure (minimum que retient
LuxEeB-Tool pour le bâtiment de référence) × volume d'air (An × 2,5 m), arrondi : 96 m³/h pour An = 110 m². L'appareil
proposé est le plus petit de la gamme Zehnder ComfoAir qui couvre ce débit : Q350 (70 à 270 m³/h, récupération 90 %,
0,24 W/(m³/h)), Q450 (jusqu'à 345 m³/h, 88 %, 0,21), Q600 (jusqu'à 460 m³/h, 87 %, 0,24). Ces valeurs sont celles de la
base des composants certifiés du Passive House Institute (consultée le 28.11.2026), plus prudentes que les fiches des
fabricants. Au-delà de 460 m³/h, aucun appareil n'est proposé : la question est posée. Sous 70 m³/h (petit
logement), le Q350 reste proposé mais signalé : « sous la plage certifiée », jamais « qui couvre ». Tant que la
ventilation est une hypothèse, débit et appareil suivent An (escalier compté, contour corrigé sur le plan). Sur la
carte de ventilation, on choisit un autre appareil de la gamme ou « Autre appareil » (nom, rendement et puissance à
saisir). Ce que vous saisissez est à vous et ne bouge plus ; ce que vous ne touchez pas reste une hypothèse (le débit
suit An ; rendement et puissance sont ceux du certificat de l'appareil choisi). Pour un autre appareil, un rendement
ou une puissance laissés vides restent vides : jamais les valeurs d'un appareil de la gamme ; un rendement vidé
reste vide quand An change, et quand on retire puis remet le même appareil.

**Ce que la planche écrit et qui contredit la règle.** Un débit écrit (« Q 450 m3/h », « Débit 150 m³/h ») est lu ;
s'il diffère du débit de dimensionnement, la question est posée — ce n'est jamais un appareil (« Q 450 m3/h » n'est
pas le ComfoAir Q450). « VMC Q450 », « Ventilation Q450 », « KWL Q600 » nomment le ComfoAir par son code (même règle).
Un chauffage électrique, une pompe à chaleur eau glycolée/eau ou des radiateurs écrits posent la question ;
« Nouvelle chaudière gaz, ancienne à déposer » : la chaudière neuve est lue, l'ancienne part.

**Étiquettes.** « lu » : écrit ou dessiné sur la planche. « vous » : saisi ou choisi par vous. « hypothèse » : supposé
par l'outil (règle de construction neuve, valeur d'usage, « je ne sais pas » : « hypothèse de l'outil »). « outil » :
fixé par l'outil ou par l'option choisie (24 h/j de ventilation, n50 = 0,6 de la classe A, Fx = 1,00, règlement, une
zone par niveau). Une ligne qui mêle des bases les dit toutes : « vous + hypothèse » (appareil choisi, débit encore
supposé), « lu + vous · dont 3 valeurs supposées » (fenêtre : dimensions lues, Ug saisi). Une valeur lue que vous
validez reste « lu ». Une valeur DÉDUITE n'est pas lue : « PAC » écrit sans type donne une pompe à chaleur air/eau
« hypothèse » ; un ballon écrit donne une eau chaude « par le générateur » « hypothèse ». À l'inverse, une hypothèse
de construction neuve que la planche écrit telle quelle (« Triple vitrage », « PAC air/eau », « double flux ») est
« lu ». Le dossier, le CSV, le rapport et le guide de saisie suivent la même règle et les mêmes mots (« hypothèse »,
jamais « défaut »). A et A/Ve ont la base des parois qui composent A (une hauteur de fenêtre supposée ne change pas A).

**Modifier, champ par champ.** Les cartes et les dialogues « Modifier » des menuiseries, du chauffage et de la
ventilation n'enregistrent que ce que vous changez : changer l'émission ne fait pas passer les températures, l'eau
chaude ni le ballon en « vous » ; vider Uf laisse Ug, g et le cadre en « hypothèse » (et le Uw, qui ne peut plus être
calculé, devient « à saisir »). Un Uw lu ou saisi n'est jamais remplacé par le pré-calcul. Le choix principal de la
carte (générateur, système de ventilation, triple vitrage) ne devient « vous » que si vous le changez (ou le donnez
sur une note du parcours guidé) ; inchangé, il garde sa base (hypothèse ou lu). Les valeurs touchées sur la carte des
menuiseries restent sur tous les types du tableau, même quand les types sont refaits (hauteurs des baies répondues).
La carte du chauffage montre ce que le dossier écrira (plancher chauffant 35/28 d'une pompe à chaleur, « hypothèse »).

**Valeur vidée.** Un champ que vous videz reste vide, « à saisir », même quand An change, après un rechargement ou la
réouverture du fichier de projet. Seule exception : choisir un AUTRE appareil de la gamme rend le rendement et la
puissance de son certificat (hypothèses) ; un débit vidé reste vidé. Le rendement se saisit en % (« 0,88 » est refusé :
« en %, par exemple 88 »).

**Pourquoi ce sont des hypothèses.** Aucune planche ne porte l'appareil réellement posé, son rendement ni sa
puissance, ni le débit réglé à la mise en service. Un appareil certifié récent est souvent plus favorable que celui
qui sera posé : remplacez ces valeurs par celles de l'appareil posé avant de signer. Le dossier les liste à part,
sous « Hypothèses de construction neuve », chacune une fois, comptées dans le seul total d'hypothèses.

**Après votre réponse.** Ce que vous modifiez depuis « Modifier » devient « vous » (les champs touchés ; le reste
garde son étiquette) et reste modifiable, aussi après un rechargement ou la réouverture
du fichier de projet. Une question posée parce que la
planche contredisait l'hypothèse n'est jamais rangée parmi les hypothèses, même une fois répondue : c'est ce que dit
la planche, pas une supposition. « Je ne sais pas » ne vaut jamais confirmation : sur une hypothèse, elle reste une
hypothèse, modifiable. Si le bâtiment s'avère existant (« Modifier » sur la ligne « Type de preuve » de l'écran
« lu »), les hypothèses s'en vont, ce que la planche écrivait (« PAC », ballon) revient comme proposition, et les
questions sur le vitrage, le chauffage et la ventilation reviennent ; « Annuler » revient au neuf. Dans l'autre sens,
« Bâtiment neuf » applique les hypothèses avec l'analyse de la planche (une contradiction reste une question) ; vos
saisies restent, et les champs que vous n'avez pas touchés retrouvent leur hypothèse (sauf si vous aviez choisi un
autre générateur, un autre vitrage ou une autre ventilation).
Deux générateurs écrits : le générateur reste « à saisir », avec le lien vers sa question, sur l'écran « lu » comme
dans le dossier.

**Règle de prudence.** « lu » veut dire écrit ou dessiné sur la planche, jamais deviné. Le mot doit être écrit
lui-même ; dans un mot composé allemand, c'est le dernier élément qui compte (« Plattenheizkörper » est un radiateur,
« Heizkörpernische » une niche) ; ce qui part (« à déposer », « wird entfernt ») et un appoint ne sont pas du projet,
mais un appoint n'efface pas le générateur écrit à côté (« Wärmepumpe mit Heizstab ») ; ce qui est nié ou en option
(« Pas de radiateurs », « Fußbodenheizung optional ») n'est pas lu, sans effacer le reste de la ligne (« Chaudière gaz,
PV en option ») ; si la planche nie l'hypothèse elle-même (« Pas de triple vitrage », « Keine Wärmepumpe », « Triple
vitrage : non », « PAC non prévue »), la question est posée et rien n'est prérempli — mais seulement si la négation
porte sur la chose elle-même, pour tout le projet (« Pas de PAC dans ce projet », « Pas de triple vitrage pour
raisons de coût » nient ; « Pas d'unité extérieure PAC en façade », « Pas de VMC dans le garage », « Garage non
chauffé, sans VMC » laissent l'hypothèse) ; un titre d'option en tête de ligne (« Option chauffage : … », « Variante 2: … ») met toute la ligne
en option ; un accessoire de salle de bains (« Heizkörper im
Bad ») n'est pas l'émission du logement, mais n'efface pas le reste de la ligne (« Heizkörper (außer Bad) ») ; un débit en m³/h n'est celui
de l'installation que si la ligne le dit (pas une bouche, une pièce, une hotte, une fourchette ni la capacité d'un
appareil), il est lu exactement, et pris sans question s'il est plausible (du débit de dimensionnement au double) ;
« VMC » seul ne dit pas la double flux, et la source le dit (« sans dire le système de ventilation »). Dans le doute, rien n'est lu : l'hypothèse reste, étiquetée
« hypothèse », ou la question est posée en citant la mention. Détail : docs/lecture-automatique.md (étape 9 bis) ; les
mentions essayées sont gardées dans un corpus de tests figé.

**Ce qui reste demandé sur une planche neuve sans contradiction** : surfaces sans étiquette (s'il y en a), matériaux,
ponts thermiques, convention des hauteurs de baies (si plan et façade diffèrent), et les énergies renouvelables quand
la planche n'a pas de plan de toiture.

**Bâtiment existant** : rien de tout cela ; menuiseries, chauffage et ventilation restent des questions, comme avant.

### Parcours guidé (repli)

1. **Plans** — déposer un ou plusieurs fichiers, ou continuer sans plan sur une grille.
2. **Lecture** — ce qui a été trouvé : feuilles, échelle, contour, pièces, ouvertures, nord.
3. **Plan** — sept gestes par étage : échelle, contour chauffé, hauteur d'étage, ce qu'il y a derrière chaque
   façade, fenêtres et portes, nord, pièces comptées dans An. Deux jauges disent ce qui est complet et ce qui est
   confirmé.
4. **Questions** — la toiture et le plancher bas, que le plan ne montre pas, et, sur le même écran, « bâtiment neuf
   ou existant ? » (repris du cartouche quand la planche le dit) ; puis des notes de visite facultatives. Une réponse
   donnée ici est la vôtre (« vous ») : elle remplace ce que la lecture ou l'outil proposait.
   **Bâtiment neuf : la même règle que dans le parcours automatique.** Triple vitrage, pompe à chaleur air/eau qui fait
   l'eau chaude, ballon dans le volume chauffé, double flux Zehnder dimensionnée d'après An sont supposés (avec
   l'analyse de la planche quand c'est un PDF) ; les notes de visite fenêtres, chauffage, eau chaude et ventilation
   les montrent « hypothèse · construction neuve » avec « Modifier » (la même carte), et choisir une autre réponse
   la remplace (seule la donnée répondue devient « vous »). La décision « neuf » suit la même règle que le parcours
   automatique : un « neuf » lu sur le cartouche sans assez d'assurance reste à confirmer avant d'appliquer quoi que
   ce soit. Répondu avant les pièces (An encore inconnue), l'appareil et le débit viennent dès que An est connue. Les
   types de fenêtres reçoivent les valeurs d'usage du triple vitrage (Ug, Uf, g, cadre), comme dans le parcours
   automatique ; elles repartent si le bâtiment s'avère existant, et la question du vitrage revient. Bâtiment
   existant : rien n'est supposé, comme avant.
5. **Résultat** — en construction neuve, le groupe « Hypothèses de construction neuve » (une ligne par donnée
   supposée, avec « Modifier ») ; puis le guide de saisie section par section, avec les mêmes tableaux à copier et les
   mêmes téléchargements (les hypothèses y sont marquées comme telles).

Dans les deux parcours, le projet s'enregistre tout seul dans le navigateur (jamais les fichiers de plans) :
« Reprendre » ramène là où l'on s'était arrêté. Pour revoir les vues et les endroits lus, il faut redéposer la
planche. Le « mode expert » donne accès à toutes les tables (pièces, ouvertures, types de parois et de fenêtres,
lignes ajoutées à la main pour ce que le plan ne montre pas).

Pour essayer sans plan : bouton **« Essayer avec un exemple »** de l'écran d'accueil. Il ouvre une planche
d'autorisation fictive en PDF (parcours automatique) ; un second exemple, une maison fictive en DXF, montre le
parcours guidé.

## Fichiers lus

| Format | Ce qui est lu | Parcours |
| --- | --- | --- |
| PDF vectoriel (planche d'autorisation) | vues, pièces, emprise, contour chauffé, baies, niveaux, coupes, façades, compositions, équipements, cartouche, nord | automatique si la lecture suffit, sinon guidé |
| IFC 2x3 / IFC4 | niveaux, emprise, pièces (IfcSpace), fenêtres et portes avec leurs dimensions, hauteurs, nord | guidé |
| DWG (R13 à 2018), DXF | unité du dessin, contour sur le calque des murs, pièces, ouvertures, flèche du nord ; un dessin peut contenir plusieurs plans | guidé |
| PDF scanné, PNG, JPG | rien n'est lu automatiquement : l'image sert de fond, on pose la règle sur une cote puis on trace | guidé |

**Archicad, Revit, SketchUp.** Leurs fichiers natifs ne se lisent que dans ces logiciels. L'application affiche la
marche à suivre et un courriel type pour l'architecte : un IFC (modèle entier, zones comprises, quantités de base
activées), à défaut un DWG/DXF par niveau ou des PDF vectoriels à l'échelle avec une coupe. Pour le parcours
automatique, le plus simple est de demander la planche d'autorisation elle-même, exportée en PDF vectoriel (pas
imprimée en image ni « ajustée à la page »).

### Ce qu'il faut sur une planche pour que la lecture automatique marche bien

- **Du texte réel**, pas du texte vectorisé ni un scan : sans reconnaissance de caractères, des lettres dessinées en
  traits ne se lisent pas.
- **Un titre par vue**, plus gros que le texte courant (« PLAN 1ER ÉTAGE », « COUPE A-A », « FAÇADE ARRIÈRE »).
  Sans titres, la page se découpe encore d'après le contenu (étiquettes de pièces, cotes, cartouche), avec moins
  d'assurance sur le niveau de chaque plan.
- **Les surfaces des pièces écrites** à côté de leur nom : elles fixent An et recoupent l'échelle.
- **L'échelle dans le cartouche** (« 1/100 »), ou des cotes lisibles.
- **Des murs dessinés avec leur matière** (hachure, remplissage) et **l'isolant visible** : c'est lui qui dit où
  passe l'enveloppe thermique, par exemple entre le garage et le logement.
- **Les baies cotées** (largeur et hauteur), ou des façades dessinées.
- **Une coupe cotée** avec les niveaux finis et l'acrotère ou le faîtage : sans elle, les hauteurs sont des valeurs
  par défaut.
- **Les compositions de parois annotées** (couches et épaisseurs) : sans elles, la paroi existe mais sa valeur U
  reste à définir.
- **Une flèche du nord** avec la lettre « N » ou le mot « NORD ».

La lecture retombe sur le parcours guidé quand aucun plan d'étage ne livre de contour chauffé sûr, quand l'échelle
ne se recoupe pas (PDF « ajusté à la page », pas de surfaces écrites), quand ni toiture ni plancher bas ne sont lus,
ou quand il resterait plus de huit questions sur le plan.

## Conventions de mesure appliquées

Elles suivent le règlement grand-ducal du 9 juin 2021 et le manuel de LuxEeB-Tool.

- **An** : surface NETTE des pièces de la zone chauffée. La surface écrite sur le plan est retenue quand elle
  concorde à 5 % près avec la surface mesurée ; au-delà, c'est la mesure qui compte, avec les deux valeurs en note
  (une surface écrite suit parfois une autre règle, comme la surface habitable sous rampant).
- **Escalier, dégagement sans étiquette** : mesurés, mais comptés dans An seulement si vous le dites (question
  « an-unlabelled », étage par étage si besoin).
- **Ve et enveloppe A** : dimensions EXTÉRIEURES. Le contour d'un étage suit la face extérieure des murs.
- **Hauteurs brutes** : par défaut, cotes extérieures, du dessous de l'isolant du plancher bas au-dessus de la
  toiture (niveau fini du dernier étage, plus hauteur libre lue, plus épaisseur de la toiture). Si la coupe ne donne
  pas de quoi faire ce calcul, de niveau fini à niveau fini puis jusqu'à l'acrotère ou au faîtage. La convention
  appliquée est écrite à côté de chaque hauteur. Sans hauteur libre lue, 2,50 m est pris et marqué valeur par défaut.
- **Fenêtres et portes** : dimensions brutes du gros œuvre (Rohbaumaß), déduites de leur paroi (colonne « Abzug »).
  Quand la hauteur écrite sur le plan et celle vue en façade diffèrent de plus de 5 cm, une seule question est posée
  pour tout le projet : cote du plan, cote du plan + 5 cm, ou hauteur vue en façade.
- **Orientation** : huit secteurs de 45° et « Horizontal ». Les azimuts sont affichés en degrés, parce que « O » veut
  dire ouest en français et est (Ost) en allemand. Une façade nommée « avant » ou « arrière » est rattachée au côté
  du plan d'après la position de ses baies.
- **Contour chauffé** : un garage accolé ou un abri est hors de l'enveloppe. Un local technique ou une buanderie
  dans l'isolant reste dans le volume chauffé : il compte dans A et Ve, et dans An s'il est chauffé. Une pièce
  ambiguë hors de l'isolant fait une question.
- **Mitoyenneté** : un mur mitoyen lu sur les plans fait proposer « accolé d'un côté » ; une maison dont tous les
  côtés portent des baies ou un isolant extérieur est proposée isolée.
- **Échelle** : l'échelle écrite dans un cartouche n'est qu'un indice (un PDF « ajusté à la page » la rend fausse).
  Elle est recoupée par les surfaces écrites et les cotes hors tout. Poser la règle sur une cote connue fait foi.

## Limites connues

À lire avant de faire confiance à un chiffre.

- **La lecture automatique a été mise au point sur UNE planche réelle** (export Archicad, maison unifamiliale,
  format A1, 1/100) **et sur quatre planches synthétiques** dessinées pour les tests. Ses seuils (finesse des
  hachures, écart des exposants, distance d'une baie à son mur, pas des marches d'escalier…) sont réglés sur ce petit
  échantillon. Une autre façon de dessiner, un autre logiciel d'export ou un autre bureau mettra des cas en défaut :
  le logiciel doit alors poser plus de questions ou passer au parcours guidé, mais il peut aussi se tromper sans le
  savoir.
- **Écarts mesurés sur cette planche réelle**, face au CPE établi par l'expert pour le même bâtiment : les 13 pièces
  à 0,2 % près ; la surface d'enveloppe environ 4 % au-dessus, le volume Ve environ 2 % au-dessus, les surfaces de
  fenêtres environ 2 % en dessous ; An à 7 % sous le CPE sans l'escalier et à 2 % au-dessus avec lui (l'expert en
  compte une partie). L'essentiel des écarts vient d'une **convention de hauteur différente** : l'expert a pris des
  hauteurs de façade plus basses d'environ 7 % que les cotes extérieures lues, des longueurs un peu plus courtes, et
  la cote du plan + 5 cm pour les fenêtres. Avec les λ d'usage, les U pré-calculés retombent à 1 % près pour la
  toiture et la dalle sur sol, à 6 % pour le mur extérieur (« béton » lu là où l'expert a pris des blocs) ; celui du
  plancher au-dessus du garage s'écarte de 26 % (couche mixte, signalée par la question des matériaux) et le mur vers
  le garage, sans composition sur la planche, reste sans U. Sur cette planche (construction neuve), il reste 4
  questions : 2 sur le plan (escalier sans étiquette, convention des hauteurs de baies) et 2 sur des valeurs d'usage
  (matériaux, ponts thermiques) ; menuiseries, chauffage et ventilation sont des hypothèses de construction neuve.
  La ventilation proposée (96 m³/h, puis 105 m³/h une fois l'escalier compté) est environ 7 % sous le débit saisi
  par l'expert, avec un appareil d'une autre marque, aux rendement et puissance moins favorables que ceux proposés.
- **Ce qui se lit mal ou pas** : la hauteur d'une porte vers un local non chauffé sans cote ni façade (2,10 m par
  défaut, marqué tel) ; une porte d'entrée dans un grand trou de maçonnerie (largeur prise entre les tableaux,
  confiance basse) ; un local séparé par l'isolant mais sans nom de local non chauffé (« Atelier ») reste compté
  chauffé sans question ; une toiture inclinée cachée derrière un acrotère coté peut être prise pour plate ; des
  annexes séparées (abri, garage détaché) peuvent faire croire à deux plans.
- **Le collage en bloc dans le classeur LuxEeB-Tool n'a pas été essayé dans Excel.** Le format (tabulations, virgule
  décimale, orientation en allemand) suit le manuel et une sortie de la version 6.25 ; si Excel refuse ou décale, il
  reste la copie ligne par ligne.
- **Intitulés allemands** : ceux des feuilles et colonnes viennent d'une sortie imprimée de LuxEeB-Tool 6.25 ;
  d'autres viennent du manuel v1.7, plus ancien.
- **Pas de reconnaissance de caractères** : un scan ou un PDF dont le texte est vectorisé ne livre ni échelle ni
  pièces, et passe au parcours guidé.
- **Durée** : une planche A1 chargée se lit en 3 à 4 secondes (mesuré sur une machine partagée), dont la moitié pour
  l'extraction du PDF ; les planches d'essai en moins de 1,5 seconde. Une grosse maquette IFC peut figer la page une
  à deux secondes à la fois.
- **Un seul PDF à la fois pour le parcours automatique.** Plusieurs fichiers déposés ensemble (un PDF par étage, par
  exemple) passent par le parcours guidé.
- **DWG, DXF, IFC** : leurs lecteurs n'ont pas changé ; sur de vrais plans (hachures, mobilier, calques exotiques)
  la lecture échouera plus souvent que sur nos plans d'essai, et l'on pose alors la règle et trace le contour à la
  main. Un DWG endommagé est refusé ou signalé ; un DWG dont quelques octets seulement ont changé peut encore se lire
  sans alerte.
- **Toitures complexes** : lucarnes, toits mansardés et toitures à plusieurs faîtages se saisissent en lignes
  manuelles. La règle du 1,00 m sous rampant n'est pas calculée géométriquement à partir d'un PDF ou d'un DXF.
- **Hypothèses de construction neuve** : les contradictions se reconnaissent à un vocabulaire (français, allemand) et
  à une liste de fabricants de ventilation ; une mention écrite autrement n'est pas vue, et l'hypothèse reste posée.
  La gamme de ventilation par défaut ne compte que trois appareils d'un seul fabricant. Les sources enregistrées dans
  le projet restent dans la langue où les hypothèses ont été posées.
- **Textes allemands** : rédigés avec soin, pas encore relus par un expert germanophone.
- **Étiquette d'une ligne de tableau** : elle donne la provenance la plus faible de ses valeurs.
- Vérifié dans Chromium (bureau et écran de téléphone). Safari, Firefox et de vrais écrans tactiles restent à
  essayer.
- **Page hébergée dans un cadre** (page d'essai) : l'enregistrement des fichiers passe par la page hôte quand elle le
  propose ; sinon le contenu est copié. Voir [`tools/page-essai/LISEZMOI.md`](tools/page-essai/LISEZMOI.md).

## Pour aller jusqu'au remplissage direct de LuxEeB-Tool

LuxEeB-Tool enregistre ses projets dans un fichier texte dont le format n'est pas documenté. Pour écrire ce fichier
directement, il faut pouvoir l'étudier :

1. un projet enregistré par votre LuxEeB-Tool, presque vide ;
2. le même projet après saisie de quelques valeurs reconnaissables (un mur de 12,34 m, une fenêtre de 1,23 × 1,45 m…) ;
3. la version exacte de l'outil.

Avec ces deux fichiers, on peut vérifier si un fichier projet généré par Plan2CPE est relu correctement par l'outil.
Sans eux, toute écriture serait une supposition — et une donnée fausse dans un certificat coûte plus cher qu'une
saisie manuelle.

## Démarrer

Il faut [Node.js](https://nodejs.org) 22 ou plus récent.

```bash
npm install
npm run dev        # ouvre l'application en développement
npm run build      # vérifie les types et construit dist/
npm run preview    # sert dist/ sur http://localhost:4173
npm test           # lance les tests
```

Le dossier `dist/` est un site statique : il se dépose tel quel sur n'importe quel hébergement, ou se sert en local.
Il ne s'ouvre pas par double-clic sur `index.html` (les navigateurs refusent de charger des modules depuis `file://`).

## Organisation du code

```
src/core            contrat entre modules : types du projet (types.ts), lecture d'une planche avec confiance et
                    preuve (reading.ts), feuilles et colonnes de LuxEeB-Tool 6.25 (cpe.ts), géométrie
src/semantics       sens des textes : surfaces, échelles, noms de pièces et de niveaux, cotes de niveau,
                    compositions de parois, équipements, tableau des surfaces
src/readers         lecteurs IFC, DWG/DXF, PDF, image → une même description de feuille
src/readers/pdf     extraction pdf.js (extract.ts, seul fichier qui touche pdf.js) et analyse pure de la page :
                    allègement des hachures (hatch.ts), découpage en vues (sheetviews.ts), emprise (building.ts),
                    textes (textlines.ts, sheettext.ts), cartouche, nord, hauteurs libres, lecture complète
                    (integrate.ts)
src/readers/pdf/geometry
                    géométrie d'un plan d'étage (pièces, emprise, contour chauffé, baies), toiture, façades
src/engine          du document lu au projet : projet automatique (auto.ts), questions de doute (doubts.ts) et
                    réponses (doubtAnswer.ts), matériaux et λ d'usage (materials.ts), pré-calcul U (uvalue.ts),
                    mitoyenneté (party.ts), tableaux de LuxEeB-Tool et contrôles (derive.ts)
src/export          dossier feuille par feuille (dossier.ts), guide de saisie, blocs à coller, CSV, dossier
                    imprimable, fichier projet
src/ui/plan         éditeur de plan (échelle, contour, façades, ouvertures, nord, pièces)
src/ui/shell        application : écrans des deux parcours, état, enregistrement automatique, annuler/rétablir
src/i18n            mécanique des textes français et allemands (chaque module a son messages.ts)
docs                fonctionnement de la lecture automatique ; notes d'étude (docs/recherche)
tests               tests unitaires, planches et plans d'essai (tous inventés pour ce projet)
tools               préparation de la page d'essai pour un hébergement en cadre restreint
```

Le détail de la lecture d'une planche (étapes, signaux, seuils, replis) est dans
[`docs/lecture-automatique.md`](docs/lecture-automatique.md). Les notes d'étude qui ont servi à concevoir l'outil
sont dans [`docs/recherche/`](docs/recherche/LISEZMOI.md).

Bibliothèques tierces : `web-ifc` (MPL-2.0), `@node-projects/acad-ts` (MIT), `pdfjs-dist` (Apache-2.0), `jsts`
(EDL/EPL), React et zustand (MIT).

## Tests

```bash
npm test                                            # toute la suite
npx vitest run tests/readers/pdf/planche-lecture.test.ts   # une planche de bout en bout
```

Les tests n'utilisent que des données inventées. Quatre **planches d'autorisation synthétiques** imitent la
structure d'une vraie planche (plusieurs vues par page, hachures, isolant, cotes, compositions, coupes, façades,
cartouche) : une A1 en français avec maison jumelée et garage, une A2 en allemand avec sous-sol non chauffé et
titres au-dessus des vues, une planche sur deux pages, une planche sans titres de vues. Chacune a sa vérité
(`*.truth.json` : vues, pièces, contours, baies, niveaux, compositions, cartouche, nord). Elles se régénèrent avec
un script Python déterministe ; voir [`tests/fixtures/pdf/planche/LISEZMOI.txt`](tests/fixtures/pdf/planche/LISEZMOI.txt).

Quelques tests sont marqués `it.fails` : ils décrivent ce que le logiciel ne sait pas encore faire (texte
vectorisé, scan, plan « tout en trait fin »…). Ils ne sont pas cachés : ils échouent comme prévu.

## Page d'essai hébergée

Le dossier `dist/` suffit pour un hébergement statique ordinaire. Pour un hébergement qui enveloppe la page dans son
propre squelette et filtre les fichiers servis, voir [`tools/page-essai/LISEZMOI.md`](tools/page-essai/LISEZMOI.md).
