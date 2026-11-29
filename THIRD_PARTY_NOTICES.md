# Third-party notices

## Données géographiques

Les modèles sources dans `data_sources/` ont été générés avec **Mini Skyline**
(https://miniskyline.com) à partir de :

- **OpenStreetMap** — licence ODbL 1.0, https://www.openstreetmap.org/copyright
- **Overture Maps** — https://overturemaps.org/
- **Mapterhorn** (altimétrie) — https://mapterhorn.com/

Les fichiers `data_sources/valvert_loverchy/miniskylines_attribution.txt` et
`miniskylines_sources.json` contiennent les déclarations de provenance complètes
et sont copiés dans `public/data/` par `npm run prepare:world`. Ils doivent
accompagner toute redistribution des données dérivées (`public/data/world.json`,
`public/data/baked/*.bin`).

Pour la vieille ville d'Annecy, l'export `data_sources/oldtown_annecy/model.obj`
ne contient **aucun** fichier d'attribution ni manifeste (voir
`docs/research/oldtown-georeferencing.md`). Son en-tête (`model.obj:1-5`) déclare
uniquement les sources Mini Skyline — OpenStreetMap/ODbL, Overture, Mapterhorn,
IGN BD TOPO — sans identifiant d'export permettant de retrouver le manifeste.
La redistribution publique de ces données doit donc soit récupérer ce manifeste
auprès du fournisseur, soit signaler explicitement cette lacune.

Les attributions doivent rester visibles dans le jeu avant toute distribution publique.

## Code

- **EZ-Tree** (https://github.com/dgreenheck/ez-tree) — générateur d'arbres
  procédural, licence **MIT** (copie dans `tools/eztree/LICENSE`). Les sources
  sont vendorisées dans `tools/eztree/` et utilisées uniquement par
  `scripts/generate-trees.mjs` au moment de `prepare:world`. Aucun code EZ-Tree
  n'est chargé au runtime : seules les géométries cuitées dans `world.json` sont
  consommées par le jeu.

La licence du code source du projet n'est pas encore choisie. Ce point doit être
décidé avant une diffusion publique.
