# Atmosphère commune, silhouettes et lac

Captures du 8 décembre 2026 générées par `scripts/capture-annecy-hydrography.mjs` avec `ANNECY_CAPTURE_PROFILE=atmosphere`, `ANNECY_SMOKE_URL=http://127.0.0.1:3000` (profil développeur, Chromium headless + SwiftShader, données livrées).

- `silhouette-0630.png`, `silhouette-1300.png`, `silhouette-1850.png`, `silhouette-2230.png` : point de vue de référence ADR-0003 (lycée) aux quatre heures demandées.
- `lac-0630.png` … `lac-2230.png` : même heure depuis le lac, avec contrôle de stabilité de la surface (deux images de la bande d'eau espacées de 0,6 s).
- `parallaxe-avant.png` / `parallaxe-apres.png` : 380 m du lycée, puis 200 m de déplacement latéral au même palier horaire (13:00). Les crêtes se décalent réellement : le relief n'est pas un décor recentré.

`capture.json` consigne pour chaque heure l'heure réelle, la couleur du brouillard, sa densité et le fond de scène, ainsi que `lakeStable` et le déplacement de parallaxe mesuré (200,0 m). Les quatre vues de lac sont stables. Le même `FogExp2` s'applique désormais au terrain, aux routes, au relief lointain, à l'eau et à la végétation ; sa couleur est celle du ciel et sa densité reste bornée (ADR-0005). Les quatre sommets promis par l'ADR-0003 sont vérifiés contre le MNT livré et le maillage rendu dans `tests/atmosphere.test.ts`.
