# Captures au sol du relief lointain

Captures du 7 décembre 2026 générées par `scripts/capture-annecy-hydrography.mjs` avec `ANNECY_CAPTURE_PROFILE=relief`, contre `pnpm preview`, build de production, Chromium headless + SwiftShader, données livrées.

- `01-lycee-sol.png` : depuis l'ancre du lycée Gabriel Fauré.
- `02-bord-communal.png` : depuis le nœud piéton le plus éloigné du centre communal, face au centre.
- `03-lac.png` : depuis le nœud piéton le plus proche du centre du lac, face au lac.

Ces vues au sol complètent la vue aérienne de `artifacts/annecy-sommets/` pour vérifier l'absence de recouvrement communal, de paroi de bord et de fente de ciel. Les écarts de couture et le budget de triangles sont dans `artifacts/annecy-geometry-report.json`.
