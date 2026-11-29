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

Supprimés comme inutiles au jeu : l'archive ZIP redondante (`export_archive.zip`) et les 11 STL d'impression 3D (`print_stl/`). Les attribution ODbL ont été conservées à la racine de `valvert_loverchy/` et recopiées dans `public/data/sectors/`.

`public/data/baked/*.bin` sont les **chunks binaires LOD** cuits hors ligne depuis les OBJ : routes, parcs, eau, sols, **et bâtiments extrudés avec UV de façade + AO**. Le jeu charge uniquement ces fichiers (manifeste + `.bin` quantifié), jamais les OBJ. Chaque LOD est découpé en **tuiles de 320 m** (15 tuiles de décor + 32 de bâtiments pour `merged` en `lod1`) ; `BakedStreamer` charge/décharge les tuiles selon la distance à la caméra (rayon 280 m, 4 chargements simultanés max). `?lod=lod0|lod1|lod2` choisit le niveau. Les bâtiments utilisent un matériau `MeshStandardMaterial` avec normal map dérivée de la texture de façade (roughness 0,92, metalness 0).

`public/data/sectors/*.json` sont les **secteurs générés**, prêts pour le moteur :
- `oldtown.json` (Vieille ville seule) ;
- `valvert.json` (Val Vert seul) ;
- `merged.json` (**monde continu** : Vieille ville à l'ouest, Val Vert à l'est, sans rue artificielle). C'est le monde chargé par défaut.

Ne jamais éditer ces fichiers à la main.

Le champ `frame`, présent dans `merged.json` et dans `public/data/baked/manifest.json`, documente le repère commun : CRS EPSG:4326 par convention, bbox exacte du Val Vert, bbox introuvable pour la vieille ville (assemblage approximatif assumé, jamais présenté comme une mesure) et décalage altimétrique médian corrigé comme une erreur de référence. Les deux OBJ citent des attributions Mini Skyline (OSM/ODbL, Mapterhorn, Overture, IGN BD TOPO) mais aucun manifeste n'identifie leur référence verticale : les deux systèmes exacts ne peuvent pas être nommés. C'est pourquoi l'écart médian de 24,65 m est corrigé sur Val Vert comme erreur de datum, jamais conservé comme relief réel. Voir `docs/research/oldtown-georeferencing.md`. Aucun ruban de rue n'est généré : la collision n'est plus effacée artificiellement à la jointure.

## Origine et licence

Exports **Mini Skyline** (https://miniskyline.com) à partir d'OpenStreetMap (ODbL 1.0) et Mapterhorn. Unités : millimètres, axe +Z vers le haut. Le bbox OSM du Val Vert est `6.1202, 45.8934 → 6.1286, 45.8992` (~646 × 646 m).

Les fichiers d'attribution sont copiés dans `public/data/sectors/` par le convertisseur. Ils doivent accompagner toute redistribution.

## Commands

- `npm run prepare:world` : **outil d'authoring hors ligne uniquement**. Il lit les OBJ une fois pour régénérer `public/data/sectors/*.json` et `public/data/baked/*.bin`. Le jeu ne lit jamais les OBJ et ne lance jamais cette commande. Les JSON/bin générés sont les assets du jeu.
- Sans paramètre : `merged.json`. `?sector=oldtown` ou `?sector=valvert` : secteur isolé.
- `public/data/seynod-survey.json` reste le relevé historique (non utilisé par défaut).

Conversion : 1 mm du modèle ≈ 4,04 m (`646 m / 160 mm`). La carte de hauteur est encodée sur 161×161, le masque de collision sur 320×320.
