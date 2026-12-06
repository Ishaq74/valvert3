# Captures de référence — couverture géographique (ADR-0003)

Captures du 6 décembre 2026 générées par `scripts/capture-annecy-hydrography.mjs` avec `ANNECY_CAPTURE_PROFILE=sommets`, contre `pnpm preview` (build de production, Chromium headless + SwiftShader), à partir des données livrées dans `public/data`.

- `01-lycee-13h00.png` : vue aérienne depuis l'ancre du lycée Gabriel Fauré, heure 13:00 — point de vue et heure de la promesse des quatre sommets proches.
- `02-carte-emprise.png` : carte complète d'Annecy après chargement, pour situer l'emprise paysagère par rapport à la commune.
- `capture.json` : horodatage, profil, source et erreurs de page (aucune).

La promesse porte sur **Crêt de Châtillon (Semnoz), Mont Veyrier, La Tournette et Tête du Parmelan** ; Grand Bargy, Pointe Blanche, Pointe Percée et Pointe d'Arcalod sont hors emprise et hors promesse. L'emprise (`grid.bounds` : X ±17 880,2 m, Z ±20 287 m, pas de 100 m, marge 12 km) et le far plane (28 000 m) sont publiés dans `public/data/annecy-tiles/manifest.json` sous `geographicCoverage`, avec la référence de ces captures.

Ces captures fixent le **point de vue de référence**, pas la validité visuelle des silhouettes : le recouvrement communal du relief lointain et le masquage de l'anneau synthétique restent suivis respectivement par #24 et #27.
