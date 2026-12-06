# Val Vert II

Val Vert II est un jeu narratif 3D dont le récit est centré sur le secteur du Val Vert à Seynod. Le monde extérieur jouable utilise désormais la géométrie de **toute la commune nouvelle d'Annecy** (code INSEE 74010), dans un repère métrique Lambert-93. Les trois intérieurs narratifs — logement de Karim, logement distinct de Claire et salle de classe du lycée — restent des scènes séparées.

## Installation et premier lancement

Les données communales et les meshes détaillés sont **versionnés dans Git** (`public/data/` : 1 345 fichiers, environ 573 MiB, dont 816 tuiles après le rebake du 6 décembre 2026). Le premier lancement fonctionne donc sans téléchargement ni génération locale. Le cache local `.cache/` est exclu de Git et reconstruisible ; `pnpm bake:annecy --validate` vérifie les versions et les fichiers sans écrire, et `pnpm bake:annecy --force` force un rebake. Les commandes de cartographie ci-dessous servent uniquement à **régénérer volontairement** le snapshot depuis les services IGN et, lorsque disponibles, OpenStreetMap.

```bash
pnpm install
pnpm dev
```

Pour actualiser le snapshot (facultatif, nécessite l'accès aux services IGN/OSM) :

```bash
pnpm cartography:annecy
```

La commande de génération enchaîne :

1. l'extraction BD TOPO IGN (routes, voies nommées, bâtiments, végétation, eau, équipements, toponymes et limites) ;
2. le MNT RGE ALTI IGN à 10 m ;
3. le bake des tuiles terrain, chaussées, trottoirs et bâtiments.

Les fichiers générés sont placés sous `public/data/` et **committés avec le projet** : l'application les lit localement au démarrage. La récupération du mobilier et des arbres individuels OSM est facultative ; les manifestes enregistrent le nombre récupéré et les attributions. Les arbres échantillonnés dans les zones boisées IGN et les lampadaires estimés sont des éléments explicitement générés, et non des relevés individuels. Les défauts géographiques encore ouverts et leurs critères de correction sont détaillés dans [docs/audit/corrections-exterieur.md](docs/audit/corrections-exterieur.md).

## Monde jouable

Au démarrage, le moteur charge la commune entière d'Annecy : relief IGN, surfaces d'eau et de végétation, axes routiers et tuiles détaillées autour du joueur. Les empreintes de bâtiments sont extrudées individuellement. Les arbres, bancs, lampadaires et éléments de mobilier sont instanciés à partir des données disponibles ou signalés comme estimés.

Le scénario est ancré sur trois adresses géocodées indépendamment par la Base Adresse Nationale : Karim habite au **9 rue du Val Vert**, Claire au **5 rue du Val Vert**, et tous deux sont rattachés au **lycée Gabriel Fauré, 2 avenue du Rhône** (Karim y est élève, Claire y enseigne). Les portes sont reliées aux empreintes de bâtiments BD TOPO correspondantes ; elles ne sont pas déduites d'anciennes coordonnées locales. Les PNJ suivent le réseau piéton construit à partir des routes réelles ; le graphe est contrôlé contre les bâtiments, l'eau et la limite communale. Le logement de Claire possède maintenant sa propre scène, son mobilier, sa bibliothèque et son bureau de correction ; il ne réutilise plus l'appartement de Karim. Le format de sauvegarde v5 migre les sauvegardes v3 et v4 ; une Claire qui était enregistrée dans l'ancien appartement commun est replacée dans sa nouvelle scène.

## Mode développeur

Ouvrir le panneau avec **F3 Dev** dans le HUD.

- **Noms des rues** : affiche/masque les labels géoréférencés issus de la BAN/BD TOPO.
- **Secteurs et lieux-dits** : affiche/masque les labels de toponymie et de communes déléguées.
- **Inspecter la carte complète d'Annecy** : ouvre un outil cartographique séparé en plan 2D et vue 3D pour diagnostiquer la couverture, les labels et les meshes.
- **Vol libre** : reste borné à l'emprise communale et à l'enveloppe d'altitude.

L'inspecteur cartographique sert au diagnostic ; le monde extérieur principal est chargé par le moteur de jeu.

## Validation automatisée

La CI code exécute TypeScript, tests unitaires et build. Le workflow de données extrait Annecy, géocode les trois adresses, échantillonne le MNT, génère les tuiles et contrôle la présence du terrain, des routes, des bâtiments, des surfaces, des labels et des trottoirs. Le smoke test Chromium vérifie la scène extérieure, le logement de Claire et la salle de classe. Le contrôle de navigation supplémentaire construit le graphe piéton sur les données réelles et mesure deux itinéraires : du lycée Gabriel Fauré au domicile de Karim et à celui de Claire.

Les validations automatisées ne remplacent pas une session visuelle WebGL ni un benchmark sur le GPU matériel cible. Les temps de frame et la mémoire doivent encore être mesurés dans un navigateur sur la machine de déploiement.

## Sources et attribution

Données vectorielles : **IGN — BD TOPO®**, via la Géoplateforme, Licence Ouverte Etalab 2.0. Relief : **IGN — RGE ALTI®**, via l'API altimétrique de la Géoplateforme. Mobilier et arbres ponctuels éventuels : **© OpenStreetMap contributors**, Open Database License (ODbL) 1.0. Les sources, licences et compteurs sont conservés dans les manifestes générés.

Voir [docs/cartography-annecy.md](docs/cartography-annecy.md) pour les formats, le repère, les limites et les contrôles de qualité.
