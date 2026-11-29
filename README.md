# Val Vert II

Application 3D narrative située dans le secteur du Val Vert à Seynod.

## Installation et lancement

```bash
pnpm install
pnpm dev
```

Le monde narratif historique est lancé comme auparavant.

## Inspecteur cartographique d’Annecy

La branche `feat/annecy-city-cartography` ajoute un inspecteur géographique indépendant, fondé sur IGN BD TOPO V3.5 et le RGE ALTI de la Géoplateforme.

Pour générer les données locales complètes :

```bash
pnpm cartography:annecy
pnpm dev
```

La commande enchaîne l’extraction vectorielle, le MNT à 10 m et le bake des meshes. Les fichiers générés sont placés sous `public/data/` et ignorés par Git afin de ne pas versionner les gros jeux de données.

Dans le jeu :
1. entrer dans une session ;
2. ouvrir le panneau avec **F3 Dev** dans le HUD ;
3. sélectionner **Inspecter la carte complète d’Annecy** ;
4. basculer entre **Plan 2D** et **Vue 3D** ;
5. activer séparément **Noms des rues** et **Secteurs et lieux-dits**.

La vue 3D affiche le relief communal, le réseau viaire, les zones d’eau et de végétation, la limite administrative et les contours de bâtiments. Les meshes détaillés terrain/routes/trottoirs/bâtiments sont chargés autour de la caméra en tuiles de 500 m. Le mode **Explorer à pied** permet de se déplacer en ZQSD ou avec les flèches ; maintenir Maj pour courir et cliquer dans la vue pour capturer la souris. Les collisions maintiennent le personnage dans la commune et hors des empreintes de bâtiments et des surfaces d’eau.

Les trois étapes peuvent être lancées séparément pour diagnostiquer une génération :

```bash
pnpm fetch:annecy
pnpm fetch:annecy:terrain
pnpm bake:annecy
```

Le détail des sources, formats, contrôles et limites figure dans [docs/cartography-annecy.md](docs/cartography-annecy.md).

## Portée actuelle de la carte

L’inspecteur est une scène cartographique de contrôle/exploration indépendante. Il ne remplace pas encore le monde narratif historique : les points de scénario, portes, interactions, personnages non joueurs et sauvegardes n’ont pas été projetés dans ce nouveau repère, faute de géoréférencement commun vérifié avec les anciens assets. Ils ne sont donc pas déplacés automatiquement.

## Sources et attribution

Données vectorielles : **IGN — BD TOPO®**, diffusées par la Géoplateforme, Licence Ouverte Etalab 2.0. Relief : **IGN — RGE ALTI®**, via l’API de calcul altimétrique de la Géoplateforme. Les métadonnées et attributions sont également enregistrées dans les manifestes générés.
