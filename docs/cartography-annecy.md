# Cartographie complète d’Annecy — chantier de migration

## Emprise et repère

Le périmètre cible est la commune nouvelle d’Annecy, code INSEE **74010** (Annecy, Annecy-le-Vieux, Cran-Gevrier, Meythet, Pringy et Seynod). La superficie cadastrale publiée est **66,94 km²**, tandis que le polygone administratif BD TOPO mesuré en Lambert-93 couvre **69,76 km²**. Ce n’est pas un décalage de frontière : la documentation IGN précise que la superficie cadastrale exclut les lacs, étangs et glaciers de plus d’un kilomètre carré, alors que la géométrie administrative conserve la partie communale des surfaces d’eau. Le monde géographique utilise la géométrie administrative, soit 69,76 km² ; la valeur cadastrale est conservée comme référence distincte. Les données sont projetées en RGF93 / Lambert-93 (EPSG:2154), puis converties dans un repère local métrique commun (X vers l’est, Z vers le sud). Aucun des anciens meshes du monde jouable n’est déplacé automatiquement : leur géoréférencement source doit être établi avant de les raccorder à cette nouvelle emprise.

## Sources

- **IGN BD TOPO V3.5 via le WFS ouvert de la Géoplateforme** : commune, bâtiments, tronçons de route, voies nommées, végétation, hydrographie, zones d’activité/intérêt, communes déléguées, toponymie. Les lieux-dits non habités proviennent de la couche différentielle BD TOPO.
- **IGN Géoplateforme — API de calcul altimétrique**, ressource `ign_rge_alti_wld`, pour les altitudes.
- **Admin Express COG** comme référence indépendante à comparer avec la frontière BD TOPO.
- OpenStreetMap peut compléter des détails absents après contrôle des obligations de licence ODbL.

Références : [IGN BD TOPO](https://geoservices.ign.fr/bdtopo), [Descriptif de contenu BD TOPO 3.5 — définition de la superficie cadastrale](https://geoservices.ign.fr/sites/default/files/2025-08/DC_BDTOPO_3-5.pdf), [Géoplateforme WFS](https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/diffusion/wfs/), [documentation API altimétrique](https://github.com/IGNF/cartes.gouv.fr-documentation/blob/main/content/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/calcul-altimetrique.md), [Admin Express COG](https://cartes.gouv.fr/aide/fr/partenaires/ign/generalites-ign/actualites/2026-05-admin-express-cog/), [INSEE — commune 74010](https://www.insee.fr/fr/metadonnees/geographie/commune/74010-annecy).

## Génération des données

Depuis la branche `feat/annecy-city-cartography`, exécuter dans cet ordre :

```bash
pnpm install
pnpm cartography:annecy
pnpm dev
```

Le script `scripts/fetch-annecy-bdtopo.mjs` :
1. récupère la limite de la commune avec le code INSEE 74010 ;
2. contrôle la superficie calculée en Lambert-93 (plage de sécurité 45–90 km², cible ~66,94 km²) ;
3. télécharge les classes WFS par pagination de 1 000 objets ;
4. interroge la boîte englobante de la commune, puis filtre les géométries par intersection avec la limite ;
5. conserve les noms BAN/collaboratifs, attributs de routes, hauteurs et altitudes de bâtiments et toponymes lorsqu’ils existent ;
6. produit `public/data/annecy-city.json` sans écraser `world.json`.

Le script `scripts/fetch-annecy-terrain.mjs` :
- échantillonne le MNT à **10 m** par défaut (résolution configurable de 2 à 50 m via `ANNECY_TERRAIN_STEP_M`) ;
- rasterise la limite communale par scanlines, y compris les trous et parties multiparties ;
- interroge l’API IGN par lots de 5 000 points, avec au plus quatre requêtes simultanées et des départs espacés de 220 ms ;
- conserve les cellules NoData à `-99999` au lieu d’inventer une altitude ;
- produit `annecy-terrain.bin` et son manifeste JSON avec le ratio de couverture.

Le script `scripts/bake-annecy-tiles.mjs` :
- génère des tuiles détaillées de **500 m** avec terrain, rubans routiers, trottoirs urbains et bâtiments extrudés individuellement ;
- utilise `z_max_toit - z_min_sol` quand c’est disponible, puis les hauteurs ou nombre d’étages ; les estimations sont comptabilisées à part ;
- génère aussi un aperçu global de terrain décimé à **50 m**, axes routiers, contours de bâtiments, frontière communale, surfaces d’eau et zones végétalisées ;
- écrit `public/data/annecy-tiles/manifest.json` et les meshes binaires.

Les trois commandes peuvent être lancées séparément pour diagnostiquer une étape ; `pnpm cartography:annecy` les enchaîne dans le bon ordre. Les extractions et meshes sont ignorés par Git afin de ne pas versionner des fichiers très volumineux avant leur contrôle qualité et leur optimisation.

## Inspecteur développeur 2D et 3D

Dans le panneau développeur, ouvrir **Inspecter la carte complète d’Annecy**.

- **Plan 2D** : limite communale, routes, eau, végétation, grille de 500 m et couches distinctes des noms de rues et des secteurs/lieux-dits.
- **Vue 3D** : terrain global, réseau routier, contours de bâtiments et frontière communale en aperçu peu coûteux ; les meshes détaillés de 500 m se chargent autour de la caméra et sont libérés lorsqu’ils ne sont plus proches.
- Les noms des rues et les secteurs sont des sprites 3D géoréférencés, positionnés à partir de l’altitude MNT, avec des interrupteurs indépendants.
- La caméra 3D permet l’orbite, le zoom et le déplacement.

La vue 3D est un inspecteur cartographique indépendant de la scène narrative. Elle sert à contrôler la couverture et les géométries avant de migrer les ancres de jeu et le gameplay dans le repère communal.

## Automatisation et critères de qualité

Le workflow GitHub Actions `Annecy cartography data extraction` exécute les trois commandes de génération. Il vérifie :
- routes et bâtiments non vides ;
- surface communale dans la plage attendue ;
- couverture d’altimétrie d’au moins 95 % ;
- fichiers d’aperçu global terrain/routes/bâtiments/frontière présents ;
- triangles de terrain, tronçons routiers et bâtiments extrudés non nuls.

Le workflow dépose les données générées comme artefact GitHub de courte durée. La CI code habituelle exécute lint, tests et build.

## État de l’intégration moteur

La scène narrative existante conserve encore le monde Seynod et ses positions historiques. Elle n’est **pas** artificiellement étendue à 66,94 km². Les coordonnées de départ, portes, bancs, zones d’interaction, PNJ, sauvegardes et limites de collision doivent être recalées sur des données de référence explicites avant de remplacer le monde jouable.

L’inspecteur 3D fournit déjà un contrôle géométrique complet et un streaming de meshes cartographiques, mais ce n’est pas encore le monde narratif jouable. La migration gameplay nécessite :
1. géoréférencer les anciennes sources 3D et les ancres de scénario par rapport aux mêmes repères ;
2. dériver des zones de collision et un graphe piéton praticable depuis les routes et bâtiments ;
3. associer les personnages, portes et lieux de scénario à des objets géographiques identifiés, pas à des échantillons arbitraires ;
4. adapter le pathfinding et les sauvegardes au nouvel identifiant de monde et aux coordonnées métriques ;
5. tester le déplacement sur les six secteurs, puis mesurer les FPS et la mémoire sur le matériel cible.

## Limites à ne pas masquer

- Les objets traversant la frontière sont conservés entiers dans l’export vectoriel ; un clipping exact par polygone communal reste nécessaire pour supprimer tout débordement à la couture administrative.
- Le réseau routier détaillé utilise les largeurs source lorsqu’elles sont présentes, sinon des largeurs de secours signalées dans les statistiques.
- La hauteur de bâtiment sans mesure verticale explicite est estimée depuis le nombre d’étages ou une valeur par défaut et n’est pas une hauteur IGN mesurée.
- La vérification visuelle réelle et le benchmark WebGL/GPU doivent être effectués sur l’application exécutée ; la CI headless ne prouve pas le framerate réel.
