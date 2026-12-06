# Ponts et tunnels — capture de référence

Capture du 6 décembre 2026 après rebake, générée par `scripts/capture-annecy-hydrography.mjs` (profil par défaut, `ANNECY_CAPTURE_MAP=0`) contre `pnpm preview`, build de production, Chromium headless + SwiftShader, données BD TOPO livrées.

- `01-vue-aerienne-cours-deau.png` : vue aérienne depuis le point de départ à 18:50 ; le Thiou et ses franchissements sont visibles, tabliers épais, garde-corps et piles ancrées étant désormais émis dans les tuiles de route.
- `capture.json` : horodatage, source et erreurs de page (aucune).

Les preuves géométriques sont dans `tests/annecy-bridges.test.ts` (parapets non dégénérés, tablier, portails) et `artifacts/annecy-geometry-report.json` (`railingTriangles`, `bridgePiers`, `deckEdgeTriangles`, `tunnelPortalFrames`). Le mapping des codes source est documenté dans `docs/research/road-structure-classes.md`.
