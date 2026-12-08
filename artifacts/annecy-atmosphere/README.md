# Atmosphère commune, silhouettes et lac

Captures du 8 décembre 2026 générées par `scripts/capture-annecy-hydrography.mjs` avec `ANNECY_CAPTURE_PROFILE=atmosphere`, `ANNECY_SMOKE_URL=http://127.0.0.1:3000` (profil développeur, Chromium headless + SwiftShader, données livrées).

- `silhouette-<heure>-121_3.png` et `silhouette-<heure>-186_2.png` : depuis l'ancre du lycée, au niveau du sol, vers la Tournette (121,3°) et le Crêt de Châtillon (186,2°), aux quatre heures 06:30, 13:00, 18:50 et 22:30.
- `lac-<heure>.png` : même heure depuis le lac, avec contrôle de stabilité de la surface (deux images de la bande d'eau espacées de 0,6 s).
- `parallaxe-avant.png` / `parallaxe-apres.png` : 380 m du lycée, puis 200 m de déplacement latéral à 13:00 ; l'image change et le relief reste ancré dans le repère communal (pas de décor recentré).

`capture.json` consigne pour chaque heure l'heure réelle (contrôlée), la couleur du brouillard, sa densité et le fond de scène, les fichiers de silhouette, `lakeStable`, ainsi que le déplacement de parallaxe mesuré (200,0 m) et le changement d'image. Les quatre vues de lac sont stables. Le même `FogExp2` s'applique désormais au terrain, aux routes, au relief lointain, à l'eau et à la végétation ; sa couleur est celle du ciel et sa densité reste bornée (ADR-0005). Les quatre sommets promis par l'ADR-0003 sont vérifiés contre le MNT livré et le maillage rendu dans `tests/atmosphere.test.ts`.

Le coût de l'ajout du brouillard sur le relief lointain doit encore être mesuré sur la **Machine cible** dans le protocole de benchmark (#34/#35) : ces captures ne constituent pas une mesure de performance.
