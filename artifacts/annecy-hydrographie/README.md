# Capture hydrographique — données Annecy livrées

Captures reproductibles du 6 décembre 2026, générées par `scripts/capture-annecy-hydrography.mjs` contre `pnpm preview` (build de production, Chromium headless + SwiftShader). Les fichiers `public/data/annecy-city.json` et les tuiles `VVTILE01` livrées sont la source ; aucun téléchargement n'a été fait pendant la capture.

- `01-vue-aerienne-cours-deau.png` : vue aérienne depuis le lycée Gabriel Fauré (preset F3 « Vue aérienne »), plan d'eau et réseau hydrographique colorés dans le monde jouable.
- `02-carte-cours-deau.png` : carte complète d'Annecy après chargement du relief et des détails ; le lac et les tronçons hydrographiques sont visibles en bleu/cyan sur les données BD TOPO réelles.
- `capture.json` : horodatage, URL, source et erreurs de page (aucune).

Pour rejouer : lancer `pnpm preview --host 127.0.0.1 --port 4173`, puis `PLAYWRIGHT_MODULE_PATH=<chemin vers playwright> node scripts/capture-annecy-hydrography.mjs`. Le script accepte aussi `ANNECY_SMOKE_URL` et `ANNECY_CAPTURE_OUTPUT`.

La couleur du terrain produite par `createTerrainColorIndex` est vérifiée séparément sur les 271 cours d'eau livrés dans `tests/annecy-hydrography.test.ts`.
