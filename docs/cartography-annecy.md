# Monde jouable Val Vert II — commune d’Annecy

## Périmètre et référentiel

Le monde extérieur du jeu couvre toute la commune nouvelle d’Annecy, code INSEE **74010** : Annecy, Annecy-le-Vieux, Cran-Gevrier, Meythet, Pringy et Seynod. La superficie cadastrale publiée est 66,94 km² ; la géométrie administrative BD TOPO mesurée en Lambert-93 couvre 69,76 km², car la superficie cadastrale exclut les lacs, étangs et glaciers de plus d'un kilomètre carré. Le moteur utilise la géométrie administrative complète.

Toutes les couches sont projetées en RGF93 / Lambert-93 (EPSG:2154), puis converties dans un repère local métrique commun (X vers l’est, Z vers le sud). L'élévation provient du RGE ALTI IGN.

## Sources de données

- **IGN BD TOPO V3.5 / Géoplateforme WFS** : commune, bâtiments, tronçons de route, voies nommées, végétation, hydrographie, lieux et équipements, communes déléguées, toponymie. Les lieux-dits non habités proviennent de la couche différentielle.
- **IGN Géoplateforme / RGE ALTI** : terrain à 10 m par défaut.
- **OpenStreetMap** : mobilier urbain et arbres individuels présents dans les catégories interrogées sur toute l'emprise. Cette source est obligatoire pour publier le snapshot complet ; le script utilise des requêtes POST avec un User-Agent identifié et une seconde instance Overpass en secours. Aucun objet absent des données source n'est inventé.

Références : [IGN BD TOPO](https://geoservices.ign.fr/bdtopo), [Géoplateforme WFS](https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/diffusion/wfs/), [API de calcul altimétrique](https://github.com/IGNF/cartes.gouv.fr-documentation/blob/main/content/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/calcul-altimetrique.md), [descriptif BD TOPO 3.5](https://geoservices.ign.fr/sites/default/files/2025-08/DC_BDTOPO_3-5.pdf).

## Génération locale

Depuis la branche de cartographie :

```bash
pnpm install
pnpm cartography:annecy
pnpm dev
```

La commande enchaîne `pnpm fetch:annecy`, `pnpm fetch:annecy:terrain` et `pnpm bake:annecy`.

#### Reprise après erreur réseau

L'extraction vectorielle conserve chaque étape terminée dans `.cache/annecy-fetch-v1/` : limite communale, trois adresses BAN, chacune des neuf couches IGN et mobilier/arbres OSM. Si Overpass ou une couche échoue, relancer simplement `pnpm cartography:annecy` : les étapes déjà terminées sont reprises depuis le cache et ne sont pas téléchargées une deuxième fois. Le cache est supprimé automatiquement après la création complète du paquet.

Après génération complète, les commandes de collecte vérifient les fichiers locaux et réutilisent le snapshot vectoriel, le MNT et les meshes déjà produits : un lancement normal de `pnpm cartography:annecy` ne refait pas les téléchargements réseau ni le baking. Les manifestes sont liés à la date des instantanés sources ; un fichier manquant, invalide ou une résolution différente déclenche sa reconstruction.

Pour forcer une actualisation intégrale depuis les sources IGN et OSM, puis reconstruire le relief et les tuiles 3D, sous PowerShell :

```powershell
$env:ANNECY_FETCH_FORCE = "1"
pnpm cartography:annecy
Remove-Item Env:ANNECY_FETCH_FORCE
```

OpenStreetMap Overpass est un service public best-effort : une réponse HTTP 502/503 peut signaler une instance saturée. Le script essaie les instances publiques l'une après l'autre, sans requêtes parallèles ni répétitions rapides sur une instance en échec. Il refuse toute réponse Overpass marquée comme incomplète.

### Paquet vectoriel

Le paquet `public/data/annecy-city.json` contient :

- la limite communale et le repère métrique local ;
- les polylignes routières, les noms BAN/collaboratifs, les largeurs et attributs de circulation disponibles ;
- les empreintes des bâtiments, hauteurs, nombres d'étages, altitude de sol/toiture quand disponibles ;
- les surfaces de végétation et d'eau, les cours d'eau, équipements, communes déléguées et toponymes ;
- les labels de rues et de secteurs pour la scène jouable et l'inspecteur ;
- les mobiliers et arbres OSM ponctuels issus des catégories interrogées.

Les hauteurs sans mesure verticale explicite sont estimées depuis le nombre d'étages ou une valeur par défaut ; le manifeste les distingue des hauteurs sourcées.

### Terrain et meshes

`scripts/fetch-annecy-terrain.mjs` produit le MNT à 10 m (résolution 2–50 m configurable), un masque de frontière et un manifeste de couverture. Les NoData restent explicites.

Un second jeu `public/data/annecy-far-terrain.{bin,json}` couvre l'**emprise paysagère** : même format `VVTERRA1`, pas de 100 m, marge de 12 km au-delà de la commune, 359 × 407 cellules. L'emprise de simulation (commune, 10 m) et l'emprise paysagère (100 m) sont distinctes : seule la première régit la collision du joueur. Le maillage lointain n'exclut pas encore la commune et n'a pas de couture vérifiée (audit 2026-12-06, A01). Son emprise couvre quatre des huit sommets documentés dans `docs/research/annecy-massifs.md` ; l'ADR-0003 retient ces quatre sommets proches comme promesse de la version démontrable et publie l'emprise et le far plane dans le manifeste.

`scripts/bake-annecy-tiles.mjs` fabrique :

- des tuiles détaillées de **500 m** : terrain, chaussées, trottoirs et volumes de bâtiments extrudés individuellement ;
- un aperçu communal global à faible détail : terrain décimé à 50 m, axes routiers, contours de bâtiments, frontière, surfaces d'eau, végétation et cours d'eau.

Les surfaces de chaussée et de trottoir sont coupées aux limites exactes des tuiles afin de supprimer les chevauchements aux joints. Les fichiers complets produits dans `public/data/` sont versionnés avec le projet : après la première génération validée, l'application les lit localement et ne relance aucun téléchargement au démarrage. L'écran de chargement affiche maintenant la lecture des fichiers, le décodage du relief, l'indexation des bâtiments, la construction du réseau piéton, les maillages globaux, les arbres et l'assemblage de la scène. En cas d'échec, il affiche la dernière étape et l'erreur exacte, avec un bouton de nouvelle tentative. La commande `pnpm cartography:annecy` reste disponible pour actualiser volontairement ce snapshot.

## Intégration dans le moteur principal

Le moteur extérieur charge maintenant `loadAnnecyWorld('/data/annecy-city.json')` à la place du chargeur de l'ancien petit monde Seynod. Trois intérieurs indépendants sont chargés : l'appartement de Karim, la salle de classe du lycée et le logement de Claire.

Le nouveau `WorldData` communal fournit :

- bornes géographiques, altitude et profondeur de caméra adaptées à l'échelle de la commune ;
- aperçu global et streaming des tuiles détaillées autour du joueur ;
- textures/meshes de terrain, routes, trottoirs et bâtiments ;
- minimap à l'échelle de toute la commune ;
- labels 3D de rues et de secteurs ;
- arbres instanciés depuis les zones boisées IGN, plus arbres OSM exacts lorsqu'ils sont disponibles ;
- bancs, lampadaires, arrêts et mobilier OSM ; les lampadaires de repli sont décalés vers le bord de chaussée et restent identifiés comme estimations ;
- portes d'appartement et de lycée positionnées depuis des empreintes de bâtiments réels ;
- collisions sur la limite communale, les empreintes de bâtiments, l'eau et les troncs d'arbres.

Le scénario utilise trois points d'adresse vérifiés par la Base Adresse Nationale : **Karim — 9 rue du Val Vert**, **Claire — 5 rue du Val Vert**, et **Lycée Gabriel Fauré — 2 avenue du Rhône**. Karim est élève du lycée et Claire y enseigne. Chaque point BAN est rattaché à l'empreinte de bâtiment BD TOPO la plus proche (distance maximale contrôlée), puis une porte de façade et une sortie praticable sont calculées vers le réseau viaire. Les deux domiciles restent distincts ; Claire et Karim ne partagent pas la même porte. Le Parc du Val Vert reste une zone explorable du monde communal, mais ce n'est plus le point de départ de Karim.

## Navigation des PNJ et collisions

Le graphe piéton est construit sur les véritables polylignes BD TOPO :

1. les axes routiers non accessibles aux piétons (dont les voies à caractère autoroutier) sont exclus ;
2. les croisements géométriques des segments sont nœudés avant l'échantillonnage ;
3. les arêtes sont échantillonnées en mètres et les intersections sont fusionnées ;
4. les nœuds et arêtes qui traversent la limite, un bâtiment ou une surface d'eau sont filtrés ;
5. A* calcule les chemins du joueur/PNJ sur le graphe.

Les PNJ du récit possèdent des patrouilles dans les secteurs du parc et du lycée. Ils avancent le long du chemin calculé ; si une collision bloque une étape, leur itinéraire est recalculé au lieu de continuer en ligne droite à travers un obstacle.

Le panneau développeur permet de placer le personnage sur un point piéton sûr. Les collisions de l'extérieur se basent sur les empreintes de bâtiments et l'eau ; les troncs d'arbres sont aussi traités comme obstacles.

## Ancres narratives, portes et sauvegardes

Le joueur et les personnages extérieurs sont initialisés depuis les ancres de scénario recalées à Annecy. Les portes des deux domiciles et du lycée possèdent chacune une position de façade, une orientation et un point de sortie praticable. Les trois scènes intérieures ont chacune leur géométrie, leurs collisions, leurs sièges et leurs interactions. Le logement de Claire dispose de son propre séjour, de sa bibliothèque, de son bureau pour les copies et de sa porte de sortie vers le 5 rue du Val Vert. Il n'utilise plus la géométrie de l'appartement de Karim. Les scènes intérieures restent dans leur propre repère local et ne sont pas déformées par l'échelle communale.

La version de sauvegarde passe à **v5** et porte un identifiant de monde `annecy-74010-v1`. Les sauvegardes v3 et v4 sont acceptées puis migrées : les personnages extérieurs sont replacés aux ancres de la nouvelle carte, les PNJ sont rattachés au graphe, les poses de Karim et des scènes scolaires sont conservées, et une ancienne Claire enregistrée dans l'appartement commun est transférée dans sa nouvelle scène `claireHome`. Les coordonnées extérieures invalides/bloquées sont replacées sur un point sûr.

## Outils développeur

Dans le HUD, ouvrir **F3 Dev** :

- interrupteur **Noms des rues** ;
- interrupteur **Secteurs et lieux-dits** ;
- **Inspecter la carte complète d’Annecy** pour une vue 2D/3D de diagnostic ;
- vol libre borné à l'emprise et au plafond d'altitude de la commune.

Les labels du jeu sont chargés autour du joueur et ne saturent pas toute la commune en permanence.

## Validation automatisée

La CI code exécute TypeScript, tests unitaires et build. Les tests couvrent les projections, les géométries, les intersections du réseau piéton, les collisions, les meshes, les trottoirs, la migration des sauvegardes v3/v4 vers v5 et la transition entre les domiciles distincts.

Le workflow de données réextrait la commune, le MNT et les tuiles, valide la superficie, les couches obligatoires, les labels, la couverture altimétrique, les trottoirs, les meshes globaux et les bâtiments. Il exécute maintenant aussi `pnpm validate:annecy-navigation`, qui mesure le graphe réel et vérifie les itinéraires Lycée Gabriel Fauré ↔ 9 rue du Val Vert et Lycée Gabriel Fauré ↔ 5 rue du Val Vert.

## Limites de validation à ce stade

- La génération 3D et les fichiers de données ont déjà réussi un contrôle automatisé complet sur les exécutions antérieures ; une nouvelle exécution est requise après les derniers ajustements OSM et le filtre d'obstacles piétons.
- Le smoke test lance le monde, puis le logement de Claire et la salle de classe sous Chromium/SwiftShader ; il ne remplace pas un contrôle visuel manuel sur un GPU matériel.
- Aucun FPS, temps de frame p95 ou budget mémoire n'est revendiqué pour le GPU matériel cible tant qu'un benchmark exécuté sur cette machine n'a pas été réalisé.
- L'extraction OSM fait partie des conditions de validation du snapshot complet ; seules les occurrences réellement présentes dans les catégories interrogées sont intégrées. Les éléments générés faute de relevé (arbres de zones boisées, lampadaires estimés et bancs de repli) restent des approximations visibles et ne sont pas comptés comme mobilier IGN mesuré.
