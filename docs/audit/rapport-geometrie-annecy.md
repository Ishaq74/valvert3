# Rapport géométrique — Annecy (tuiles livrées)

Généré le 2026-12-08T21:24:20.236Z · statut **pass**

Sources : snapshot BD TOPO 2026-11-30T16:18:59.443Z · schéma de manifeste 2 · 3 547 361 triangles.

| Métrique            |  Observé |        Seuil | Statut |
| ------------------- | -------: | -----------: | :----- |
| zeroAltitudes       |        0 |          ≤ 0 | OK     |
| degenerateRatio     | 0.000024 |      ≤ 0.002 | OK     |
| sidewalkBuriedRatio |        0 |          ≤ 0 | OK     |
| sidewalkP99DiffM    |     0.35 |       ≤ 0.35 | OK     |
| roadTerrainP99DiffM |    0.182 |        ≤ 1.2 | OK     |
| farOverlapMaxM      |    14.79 |         ≤ 60 | OK     |
| farDatumOffsetM     |   -0.017 | ≥ -0.5 ≤ 0.5 | OK     |
| roofOver45Ratio     |        0 |          ≤ 0 | OK     |
| waterways           |      271 |        ≥ 271 | OK     |
| vegetationAreas     |     3110 |       ≥ 3000 | OK     |
| osmTrees            |     7447 |       ≥ 7000 | OK     |

## Contexte

- Altitudes nulles : 0 ; triangles dégénérés : 85.
- Trottoirs : 0.00 % enterrés > 0,3 m ; écart p99 0.35 m.
- Relief lointain : 6925 cellules communales en recouvrement brut ; écart brut max 14.79 m, moyen 0.534 m (résolution 10 m vs 100 m).
- Datum : écart signé moyen -0.017 m, médiane 0 m (3251 positifs / 3204 négatifs), points de contrôle [-0.1,-2.01,0] : aucun décalage systématique. La couture rendue est validée au pas source dans `tests/far-relief.test.ts`.
- Parapets (triangles verticaux de tablier) : 15928 (objectif : > 0 (parapets de ponts attendus)) ; toits > 45° : 0 ; toits refusés : 0, toits plats par règle : 22035, toits orientés : 8176 (montée max 4 m), triangles de toit aplatis (pente > 45° ou face fine) : 127748.
- Attributs sources : buildings.roofElevationM 0.0 % ; buildings.groundElevationM 0.0 % ; buildings.heightM 97.5 % ; buildings.usage 100.0 % ; roads.widthM 79.0 % ; roads.surfacePosition 100.0 % ; waterways.widthM 100.0 %.
- Largeurs de cours d'eau : {"estimated":271} ; schéma archivé dans docs/research/bdtopo-schema-2026-11-30.json.
- Eau : 271 cours d'eau, 101 surfaces ; végétation : 3110 zones ; arbres OSM : 7447.

Constats relevés sur les tuiles livrées le 6 décembre 2026. Ces valeurs décrivent l'état observé, pas des objectifs : les objectifs sont déclarés séparément et les seuils de non-régression vivent dans scripts/report-annecy-geometry.mjs.
