# Données géographiques

## Arborescence propre

```
data_sources/
├── oldtown_annecy/          # Vieille ville d'Annecy (export Mini Skyline)
│   ├── model.obj            # 27 Mo, millimètres, +Z up
│   └── model.mtl
└── valvert_loverchy/        # Parc du Val Vert + bassin de Loverchy
    ├── model.obj            # 27 Mo, millimètres, +Z up
    ├── model.mtl
    ├── README.txt
    └── miniskylines_sources.json      # sources et licences — NE PAS SUPPRIMER
```

Supprimés comme inutiles au jeu : l'archive ZIP redondante (`export_archive.zip`) et les 11 STL d'impression 3D (`print_stl/`). Les attributions ODbL ont été conservées à la racine de `valvert_loverchy/` et recopiées dans `public/data/`.

`public/data/baked/*.bin` sont les **chunks binaires LOD** cuits hors ligne depuis les OBJ : routes, parcs, eau, sols, **et bâtiments extrudés avec UV de façade + AO**. Le jeu charge uniquement ces fichiers (manifeste + `.bin` quantifié), jamais les OBJ. Chaque LOD est découpé en **tuiles de 320 m** (tuiles de décor + bâtiments pour `world` en `lod1`) ; `BakedStreamer` charge/décharge les tuiles selon la distance à la caméra (rayon 280 m, 4 chargements simultanés max). `?lod=lod0|lod1|lod2` choisit le niveau. Les bâtiments utilisent un matériau `MeshStandardMaterial` avec normal map dérivée de la texture de façade (roughness 0,92, metalness 0).

`public/data/world.json` est **le seul jeu de données généré**, prêt pour le moteur : un monde continu construit directement à partir des deux sources brutes, Vieille ville à l'ouest et Val Vert à l'est, sans rue artificielle. C'est le monde chargé par le jeu.

Ne jamais éditer ces fichiers à la main.

Le champ `frame`, présent dans `world.json` et dans `public/data/baked/manifest.json`, documente le repère commun : CRS EPSG:4326 par convention, bbox exacte du Val Vert, bbox introuvable pour la vieille ville (assemblage approximatif assumé, jamais présenté comme une mesure) et décalage altimétrique médian corrigé comme une erreur de référence. Les deux OBJ citent des attributions Mini Skyline (OSM/ODbL, Mapterhorn, Overture, IGN BD TOPO) mais aucun manifeste n'identifie leur référence verticale : les deux systèmes exacts ne peuvent pas être nommés. C'est pourquoi l'écart médian de 24,65 m est corrigé sur Val Vert comme erreur de datum, jamais conservé comme relief réel. Voir `docs/research/oldtown-georeferencing.md`. Aucun ruban de rue n'est généré : la collision n'est plus effacée artificiellement à la jointure.

## Origine et licence

Exports **Mini Skyline** (https://miniskyline.com) à partir d'OpenStreetMap (ODbL 1.0) et Mapterhorn. Unités : millimètres, axe +Z vers le haut. Le bbox OSM du Val Vert est `6.1202, 45.8934 → 6.1286, 45.8992` (~646 × 646 m).

Les fichiers d'attribution sont copiés dans `public/data/` par le convertisseur. Ils doivent accompagner toute redistribution.

## Commands

- `npm run prepare:world` : **outil d'authoring hors ligne uniquement** (`scripts/build-world.mjs`). Il lit les deux OBJ une fois, construit `public/data/world.json` et cuit `public/data/baked/*.bin` en LOD0/1/2. Il n'y a ni étape de fusion ni fichier de secteur en sortie. Le jeu ne lit jamais les OBJ et ne lance jamais cette commande.
- Le jeu charge toujours `/data/world.json`; il n'existe plus de sélecteur de secteur.
- `public/data/seynod-survey.json` reste le relevé historique (non utilisé par défaut).

Conversion : 1 mm du modèle ≈ 4,04 m (`646 m / 160 mm`). La carte de hauteur du monde est encodée sur 321×321 (161×161 par source), le masque de collision sur 640×640 (320×320 par source).
