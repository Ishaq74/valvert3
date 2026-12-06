# Cahier de corrections techniques — environnement extérieur réel (Annecy 74010)

Date : 2026-12-04. Périmètre : **uniquement le monde extérieur IGN chargé au démarrage** (`src/App.tsx:139-148` → `loadAnnecyWorld`). Le monde historique `world.json` / `surveyLoader.ts` (OBJ Seynod + vieille ville) reste hors périmètre : ses invariants sont documentés dans `AGENTS.md` et `DATA.md` et ne doivent pas être réappliqués au monde Annecy.

Ce document transforme le diagnostic géographique en prescriptions fichier par fichier. Il ne lance pas de chantier : les corrections sont à exécuter dans l'ordre indiqué, avec les critères de validation associés. Il ne remplace pas le blocage P0.1 de `docs/audit/audit-integral.md` (benchmark p95 sur la machine cible toujours non mesuré).

> **État au 6 décembre 2026 — document historique.** La source canonique est désormais [`audit-exterieur-2026-12-06.md`](audit-exterieur-2026-12-06.md). Plusieurs sections ci-dessous décrivent l'état d'entrée du 4 décembre et sont périmées :
>
> - §2 : le MNT lointain `annecy-far-terrain.bin/.json` **existe déjà** (359 × 407, pas de 100 m, marge 12 km) ; le défaut restant est le recouvrement de la commune et l'absence de couture. Son emprise couvre 4 des 8 sommets, pas 8.
> - §3 : l'anneau est **déjà ancré à l'altitude du sol** (`WorldRenderer.ts:1055-1056`), pas à Y=0 ; il reste sans parallaxe et son profil max est ~66 m, pas 57. Les azimuts 184°/83°/119° sont une estimation grossière : les valeurs calculées depuis le lycée sont dans `docs/research/annecy-massifs.md`.
> - §4 : `sampleHeight()` renvoie déjà `null` hors grille et interpole les triangles rendus ; le repli `?? 0` subsiste dans `heightAt()` (`annecyWorldLoader.ts:1248-1249`).
> - §5 : le rééchantillonnage à 4 m, la pente transversale et les classes de structure sont déjà dans le bake ; les tests qui les attendent encore à l'ancien comptage sont rouges.
> - §7 : le lac à 447 m est déjà horizontal pour les polygones > 1 km² ; l'aperçu de végétation est déjà masqué sous les tuiles chargées.
> - §8 : l'assise par sommet (`min - 0,5 m`) et les toits en pente sont déjà implémentés ; le défaut restant est l'orientation du faîtage et les pentes excessives.
> - §9.2 : `MAX_TREES = 18000`, les 7 447 arbres OSM ne sont plus tronqués ; reste le quota par ordre de polygone et les arbres hors commune.
> - §12 : les corrections de documentation y sont décrites comme à faire ; elles ont été appliquées le 6 décembre.
>
> Les chiffres de la §1 restent valables pour les **tuiles livrées** (snapshots du 30 novembre), pas pour le bake courant, qui n'a pas été régénéré.

## 1. État d'entrée vérifié

### Monde actif et référentiel

- `src/App.tsx:148` charge `/data/annecy-city.json` ; `src/engine/annecyWorldLoader.ts:114-119` lit les tuiles `/data/annecy-tiles/` et le MNT `VVTERRA1`. Les fichiers générés sont **versionnés** dans `public/data/` (1 376 fichiers, ~210 MiB dont 1 209 tuiles) : aucun téléchargement n'est nécessaire au premier lancement.
- Repère local : X = est, Z = sud, origine Lambert-93 `[942468.9, 6538276]` (`public/data/annecy-city.json`, `frame`). Nord de scène = `-Z`. **Les altitudes du MNT sont des altitudes absolues** : 397,84 à 1 163,47 m (`public/data/annecy-terrain.json`) ; la caméra est donc autour de Y = 450 m, pas autour de Y = 0.
- `annecyWorldLoader.ts:1484-1485` fixe `farPlane: 28_000`, `fogDensity: 0.0004` (et `maxAltitude: 1_300` juste après). Le plan de coupe n'est donc pas la limite du paysage ; **le brouillard, lui, l'est** : avec `FogExp2` à 0,0004, un relief à 5 km est à ~98 % noyé dans la couleur de ciel. Toute correction du relief lointain doit traiter ce paramètre en même temps.

### Jeu de données livré

| Couche                                             | Valeur mesurée                                                                                   | Source                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| Bâtiments                                          | 30 245 empreintes                                                                                | `annecy-city.json` → `source.counts.buildings` |
| Tronçons routiers                                  | 13 325                                                                                           | `annecy-city.json` → `source.counts.roads`     |
| Segments de chaussée après découpe                 | 72 029 ; trottoirs 115 006                                                                       | `annecy-tiles/manifest.json` → `roadStats`     |
| Zones de végétation / surfaces d'eau / cours d'eau | 3 110 / 101 / 271                                                                                | `annecy-city.json` → `source.counts`           |
| MNT communal                                       | 1 179 × 1 659 = 1 956 111 cellules, pas de 10 m, 697 549 valides (35,66 %)                       | `annecy-terrain.json` + en-tête `VVTERRA1`     |
| Arbres OSM ponctuels                               | 7 447                                                                                            | `annecy-city.json` → `osmExtras`               |
| Hauteurs de bâtiment                               | 27 559 mesurées, 2 686 estimées ; `groundElevationM` / `roofElevationM` **nuls pour les 30 245** | `annecy-tiles/manifest.json` + JSON source     |
| `surfacePosition` des routes                       | `0` × 13 142, `1` × 173, `-1` × 9, `2` × 1                                                       | `annecy-city.json`                             |

### Base de défauts reproduite sur les fichiers livrés

Mesures recalculées le 2026-12-04 depuis `annecy-city.json` + `annecy-terrain.bin`, avec l'interpolation bilinéaire et le repli à ±2 cellules de `bake-annecy-tiles.mjs:153-198` :

| Anomalie                                                             | Base mesurée                                                                                     | Diagnostic fourni          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------- |
| Segments routiers > 10 m                                             | 35 901 / 69 934 = **51,3 %** (> 20 m : 15 346)                                                   | 51 %                       |
| Écart chaussée/terrain au milieu du segment, hors décalage de 0,06 m | > 6 cm : **30,5 %**, > 20 cm : **10,3 %**, > 50 cm : **2,8 %**, max 7,79 m                       | 36 % / 12 % / 3 %          |
| Dénivelé du terrain sous une emprise de bâtiment                     | > 1 m : **7 941 / 30 245 (22,9 %)**, > 2 m : **2 565 (8,5 %)**, > 5 m : **206**, max **14,32 m** | 6 902 / 2 538 / 190 / 14 m |
| Arbres OSM perdus par le plafond codé en dur                         | 7 447 présents → **447 perdus**, **0** arbre échantillonné en forêt                              | identique                  |
| MNT hors commune                                                     | **1 258 412 cellules masquées** sur 1 956 111                                                    | 36 % de cellules valides   |

Les légers écarts avec le diagnostic viennent du choix du point de comparaison (milieu de segment, repli ±2 cellules) : ils ne changent ni l'ordre de grandeur ni la correction. Ces nombres constituent la **ligne de base que le rapport de géométrie doit faire échouer avant correction et passer après** (§10).

---

## 2. P0-A — Le relief s'arrête à la limite communale

**Fichiers** : `scripts/fetch-annecy-terrain.mjs` ; nouveau `public/data/annecy-far-terrain.{bin,json}` ; `src/engine/annecyWorldLoader.ts` / `src/engine/WorldRenderer.ts` pour le maillage lointain ; `docs/cartography-annecy.md`.

**État actuel** : `fetch-annecy-terrain.mjs:144` tire l'emprise de `city.frame.bounds` (commune seule) ; `:153-165` ne demande à l'API altimétrique que les cellules intérieures au masque communal, les autres restent à `NO_DATA` (`:290-291`). Il existe un paramètre de résolution (`ANNECY_TERRAIN_STEP_M`, `:237`) mais aucun paramètre d'emprise. Le MNT livré couvre 69,76 km² ; Semnoz, Veyrier, Parmelan et Tournette sont dehors. `bake-annecy-tiles.mjs:320` et `:499` suppriment un quad dès qu'un de ses quatre coins est invalide : le bord est en escalier.

**Correction** :

1. Ajouter une sortie **séparée** `annecy-far-terrain` : même format `VVTERRA1` (magie, en-tête JSON, masque `Uint8Array`, hauteurs `Float32Array` little-endian), emprise = bbox communale étendue d'au moins **12 km de chaque côté**, résolution **50–100 m** (≈ 100 000 points demandés, ~20 requêtes de 5 000 points, quelques minutes avec la cadence de 220 ms existante). Ne pas remplacer le MNT communal 10 m.
2. Conserver le cache et la reprise : une requête interrompue doit reprendre par paquet, comme le fait déjà le cache vectoriel par étape (`fetch-annecy-bdtopo.mjs:933-951`). Le manifeste du MNT lointain porte `resolutionM`, `bbox`, date, endpoint, `resource`, nombre de points valides et **provenance mesurée** (pas d'estimation).
3. Générer le maillage lointain depuis ce MNT dans `annecyWorldLoader.ts` (une seule géométrie, comme le maillage d'aperçu actuel), avec un raccord progressif vers le MNT 10 m : recouvrement d'au moins 2 cellules 10 m, pas de quatrième coin invalide supprimé dans la zone de raccord, jupes verticales aux bords extérieurs (§9.1).
4. Mettre à jour `docs/cartography-annecy.md:57-65` avec les deux emprises : **emprise de simulation** (commune, 10 m) et **emprise paysagère** (12–15 km, 50–100 m).

**Critères de validation** :

- `public/data/annecy-far-terrain.json` déclare une emprise contenant les huit sommets de `docs/research/annecy-massifs.md:9-18` avec au moins 12 km de marge au-delà de la commune ; `pnpm fetch:annecy:terrain` régénère sans refaire les paquets déjà en cache.
- Test `tests/annecy-cartography.test.ts` : lecture de l'en-tête, contrôle `largeur × hauteur × 5` octets, 100 % des cellules de l'ancienne bbox communale ont une hauteur finie dans le nouveau MNT, écart max ≤ 2 m sur les cellules de recouvrement.
- Aucun quad du maillage lointain n'est supprimé pour cause de coin hors masque à l'intérieur de la bbox paysagère.

## 3. P0-B — L'horizon est un anneau factice, mal ancré verticalement

**Fichiers** : `src/engine/distantHorizon.ts`, `src/engine/WorldRenderer.ts`, `tests/distant-horizon.test.ts`, `docs/research/annecy-massifs.md`.

**État actuel** :

- `distantHorizon.ts:29-30` : `VIEWER_ELEVATION_M = 450`, `BASE_RIDGE_M = 6`. Le calcul d'angle (`:37-42`) est correct pour un spectateur à 450 m d'altitude absolue.
- `distantHorizon.ts:60-72` : huit bosses gaussiennes (`:44-57`) sur un anneau de 380 m, sommets à `y = -40 … h` avec `h ≈ 6…57 m` autour de **Y = 0 local**.
- `WorldRenderer.ts:1053` : `this.horizon.position.set(px, 0, pz)` — l'anneau suit X/Z mais **reste à Y = 0** ; `WorldRenderer.ts:1054` fait suivre le dôme de `camera.position.y`. Dans le monde Annecy, la caméra est à Y ≈ 450 : les crêtes sont ~400 m sous le joueur.
- `distantHorizon.ts:16-25` : azimuts/distances calculés depuis un point approximatif (45,90 N / 6,13 E, `docs/research/annecy-massifs.md:7`), pas depuis le lycée. Le test `tests/distant-horizon.test.ts` ne vérifie que la forme mathématique du profil (`:12-48`), jamais son altitudes dans la scène.
- Aucune parallaxe : l'anneau recentré chaque frame se comporte comme un ciel peint, alors que le relief réel doit se déplacer quand le joueur avance.
- `annecyWorldLoader.ts:1171` : `fogDensity = 0.0004` → relief réel à 12 km invisible (§1).

**Correction** :

1. Supprimer l'anneau comme **représentation principale**. Construire le relief lointain à partir du MNT étendu (§2), en coordonnées monde absolues (X/Z projetés depuis lat/lon, Y = altitude MNT). Ne plus recentrer ce maillage sur la caméra : la parallaxe devient naturelle.
2. L'anneau synthétique ne subsiste qu'en **LOD très lointain** (au-delà de la couverture du MNT étendu), avec le même référentiel vertical : Y exprimé en altitude absolue, angle recalculé depuis `groundHeightAt(world, 'exterior', px, pz)` (ou `camera.position.y`) et la distance réelle au sommet. Supprimer `VIEWER_ELEVATION_M` fixe du calcul de placement.
3. Recalculer la table `ANNECY_SUMMITS` depuis l'ancre réelle `storyPlaces.school` de `annecy-city.json` (45,897406 N / 6,120247 E) ; distances et azimuts actuels sont ceux d'un point approximatif. Valeurs attendues du diagnostic : Semnoz **184° / 11,2 km**, Veyrier **83° / 4,8 km**, Tournette **119° / 18,3 km** (à recalculer exactement et à documenter avec la méthode haversine).
4. Traiter l'atmosphère : soit réduire `fogDensity` quand le relief lointain est chargé, soit exclure ce maillage du `FogExp2` et appliquer une perspective aérienne par hauteur/distance dans son matériau. Mettre à jour `WorldRenderer.ts:1053-1059` en même temps (ne pas laisser un `position.y = 0` résiduel).
5. `docs/research/annecy-massifs.md` doit distinguer explicitement **mesures IGN / valeurs de travail / azimuts calculés depuis une ancre**, comme il le fait déjà partiellement en `:20`.

**Critères de validation** :

- `tests/distant-horizon.test.ts` : nouveau test qui construit le groupe, place la caméra à Y = 450 et vérifie `horizon.position.y` cohérent avec l'altitude du sol au point de vue (pas `0`), puis vérifie que la crête du Semnoz est **au-dessus** de l'horizon de la caméra. Test de non-régression du bug actuel.
- Test de parallaxe : déplacer le point d'observation de 200 m ; l'azimut calculé d'un sommet doit varier d'au moins 0,5° (aucune variation aujourd'hui).
- Azimuts depuis l'ancre du lycée : écart ≤ 2° et distance ≤ 0,3 km pour Semnoz, Veyrier, Tournette ; hauteur apparente du Semnoz ≤ 0,8 × l'ancienne valeur surestimée.
- Capture `vue-vers-Semnoz` (§11) : la silhouette est visible au-dessus de la ligne de terrain, pas noyée dans le brouillard.

## 4. P0-C — Échantillonnage du terrain : valeur de secours et interpolation

**Fichiers** : `src/engine/annecyWorldLoader.ts:288-313`, `scripts/bake-annecy-tiles.mjs:153-198`, `src/engine/worldData.ts:143-188`.

**État actuel** : `sampleHeight` du runtime renvoie **`0` hors grille** (`:291`) ; le bake renvoie `null` (`:157`) avec un repli ±2 cellules contre ±3 au runtime (`:303-312`). Le runtime interpole **bilinéairement** quatre sommets alors que le maillage affiché utilise deux triangles par quad (`bake-annecy-tiles.mjs:321`, diagonale `b↔c`) : sol, physique et hauteur de caméra peuvent diverger de plusieurs centimètres sur une cellule de 10 m. Un point hors couverture devient donc une surface au niveau zéro — dangereux à 450 m d'altitude.

**Correction** :

1. Renvoyer un état explicite (`null` ou exception contrôlée) hors couverture ; le moteur doit refuser/clamp la position au lieu d'utiliser 0. Aucune interpolation à partir d'un masque invalide.
2. Aligner l'interpolation runtime sur les triangles effectivement rendus (comme le fait déjà `worldData.ts:143-160` pour l'ancien monde) ; aligner le rayon de repli du bake et du runtime sur une seule constante.
3. `getHeight` (`annecyWorldLoader.ts:1175`) et `clampFlyPosition` (`worldData.ts:168-188`) doivent utiliser le même échantillonneur.

**Critères de validation** :

- Test synthétique sur une grille 2 × 2 dont les quatre sommets ont des hauteurs distinctes : `sampleHeight` retourne exactement la hauteur du triangle rendu au point choisi ; écart ≤ 1 mm.
- Test hors grille : aucune coordonnée hors couverture ne retourne `0` ; le vol libre reste dans l'emprise valide.
- `pnpm lint` et `pnpm test` verts.

## 5. P1-A — Routes : rééchantillonnage, pente transversale, carrefours

**Fichiers** : `scripts/bake-annecy-tiles.mjs:328-407`, `src/engine/annecyWorldLoader.ts:1066-1079`.

**État actuel** : un quad par segment, hauteur échantillonnée **uniquement aux deux extrémités** (`:358-359`), même décalage `0.06` (`:361`) sur les deux bords, normals `(0,1,0)` codés en dur, aucun `polygonOffset`, aucun raccord de virage/carrefour. 51,3 % des 69 934 segments dépassent 10 m. Le découpage aux frontières de tuiles (`:95-123`) est correct et doit être conservé.

**Correction** :

1. Densifier chaque polyligne tous les **3–5 m** avant extrusion ; échantillonner la hauteur à **chaque sommet**, séparément pour le bord gauche et le bord droit (pente transversale réelle, pas une hauteur unique par extrémité).
2. Passer le décalage chaussée à **0,15–0,25 m** et ajouter `polygonOffset` aux matériaux `roads` / `sidewalks` dans `annecyWorldLoader.ts:1068-1070` (`polygonOffset: true`, facteur unité négatifs, à calibrer en capture).
3. Construire des raccordements explicites aux carrefours en T et à quatre branches : nœudage des segments, patch de jonction, continuité entre largeurs différentes. Conserver le découpage exact des surfaces aux tuiles (test existant `tests/annecy-cartography.test.ts:310-354`).
4. Option préférable mais plus lourde : aplatir légèrement le terrain sous les chaussées au bake, avec mise à jour du masque de collision. À faire seulement après validation du resampling.

**Critères de validation** :

- Rapport de géométrie (§10) : 100 % des segments de chaussée ≤ 5 m ; écart au terrain > 20 cm sur **0 %** des sommets ; > 6 cm sur ≤ 1 % ; aucun sommet de chaussée sous le terrain.
- Test synthétique : route en virage serré + carrefour à quatre branches → surface continue, sans trou ni triangle en double ; test de pente transversale sur un terrain en talus (`ya ≠ yb` à un même nœud).
- Captures `route-en-pente` et `carrefour` (§11) : bords de chaussée continus, pas de ruban à dents de scie.

## 6. P1-B — Ponts et tunnels : utiliser `surfacePosition`

**Fichiers** : `scripts/fetch-annecy-bdtopo.mjs:436`, `scripts/bake-annecy-tiles.mjs`, `src/engine/annecyWorldLoader.ts`, `src/engine/cityNavigation.ts`.

**État actuel** : `surfacePosition` est bien extrait mais **jamais lu ailleurs** (seule occurrence du champ dans le dépôt). codes livrés : `0` × 13 142, `1` × 173, `-1` × 9, `2` × 1. Hypothèse de travail à confirmer contre la documentation BD TOPO 3.5 : `1` = pont, `-1` = tunnel, `2` = niveau supérieur. Les 173 ponts et 9 tunnels sont donc plaqués au sol ; les pointillés blancs plongent dans le cours d'eau et les tunnels passent au-dessus des collines.

**Correction** :

1. Propager `surfacePosition` du JSON source jusqu'au manifeste de tuiles et au graphe piéton ; ne pas dessiner de chaussée au sol pour les tronçons `1`, `-1`, `2`.
2. Pont : interpoler linéairement la hauteur du tablier entre les deux culées (hauteur du MNT à chaque extrémité augmentée de la valeur de `[1]` après validation), générer tablier + garde-corps, laisser passer le cours d'eau dessous.
3. Tunnel : omettre la partie centrale du ruban, créer des portails aux entrées, exclure le tronçon du graphe piéton de surface.
4. Niveau supérieur : conserver la hauteur explicitement, sans la confondre avec un pont.

**Critères de validation** :

- Manifeste : 100 % des 183 tronçons non au sol ont une classe `bridge` / `tunnel` / `upper-level` et une hauteur de tablier ; 0 sommet de pont sous la surface d'eau, 0 sommet de tunnel au-dessus du terrain.
- Test synthétique avec un cours d'eau et un pont : le tablier reste au-dessus de l'eau ; un tunnel ne produit aucun triangle dans sa partie centrale.
- Capture `pont-sur-le-Thiou` : le tablier enjambe le cours d'eau, les garde-corps visibles.

## 7. P1-C — Eau et végétation : niveaux réels, pas de drapé de contour

**Fichiers** : `scripts/bake-annecy-tiles.mjs:553-611`, `src/engine/annecyWorldLoader.ts:1076-1093`.

**État actuel** : `buildDrapedPolygons` triangule uniquement les sommets du contour (`ShapeUtils.triangulateShape`, `:565`) puis drape chaque sommet sur le MNT avec `+0,35 m` pour l'eau et `+0,2 m` pour la végétation (`:596-597`). Aucun point intérieur : les grands triangles traversent le relief. Le lac n'a pas de niveau horizontal. Les cours d'eau sont des lignes à `+1,1 m` (`:608`), sans largeur ni profil monotone. La végétation est un maillage d'aperçu (~176 k triangles, `REMAINING_WORK.md:32`) qui reste dessiné sous les tuiles détaillées (le masque `createTileMask` ne s'applique qu'à terrain/routes/bâtiments, `annecyWorldLoader.ts:1088-1092`).

**Correction** :

1. Plans d'eau fermés (lac, étangs) : **niveau horizontal constant**. Valeur de travail 447 m à confirmer contre une source IGN ; stocker la valeur dans le manifeste comme mesure ou estimation explicite.
2. Cours d'eau : profil **monotone aval** (pas de remontée), largeur réelle issue de la donnée ou estimée et étiquetée comme telle ; raccordements lac ↔ Thiou ↔ Fier, affluents (Eau Morte, Ire, Laudon, Bornette), passages sous ponts (§6), berges et zones humides distinctes de la pelouse.
3. Insérer des points intérieurs (pas de 10–25 m) dans la triangulation des surfaces d'eau pour éviter les triangles qui traversent le terrain.
4. Végétation : ne plus la dessiner comme maillage. L'intégrer dans les **couleurs de sommets du terrain** (§9.3) ou en splat texture ; retirer `vegetation-overview` de la scène. Appliquer le masque de tuiles à tout ce qui reste drapé (eau, cours d'eau) pour éviter le z-fighting sous les tuiles chargées.

**Critères de validation** :

- Test `tests/annecy-cartography.test.ts` : tous les sommets du plan d'eau du lac ont le même Y à ±0,01 m ; un cours d'eau synthétique en pente n'a aucune arête montante ; un grand polygone avec point intérieur produit des triangles dont l'écart au MNT reste < 0,1 m.
- Draw calls / triangles : `vegetation-overview.bin` n'est plus chargé ni dessiné ; baisse d'environ 176 k triangles mesurée dans la télémétrie F4.
- Captures `lac-Paquier`, `Thiou-centre-ville` : niveau du lac plat, rives propres, cours d'eau continu sous les ponts.

## 8. P1-D — Bâtiments : assise par sommet, toits en pente, matériaux

**Fichiers** : `scripts/bake-annecy-tiles.mjs:676-818`, `scripts/fetch-annecy-bdtopo.mjs:455-461`, `src/engine/annecyWorldLoader.ts:394-430`.

**État actuel** : `baseY = sampleHeight(terrain, cx, cz)` au centroïde (`:761-762`) puis `roofY = baseY + heightInfo.value` (`:768`) ; `addRoofTriangle` écrit un Y constant (`:676-687`) : murs flottants à l'aval, enterrés à l'amont (7 941 empreintes > 1 m, max 14,32 m). `groundElevationM` / `roofElevationM` sont nuls pour les 30 245 bâtiments, donc la branche `roof-ground-delta` (`:705-713`) ne sert jamais. `usage` est bien présent (14 342 « Indifférencié », 10 722 « Résidentiel ») mais les champs de matériau ne sont pas conservés. Une seule texture de façade et une couleur de toit pour toute la ville (`annecyWorldLoader.ts:417`).

**Correction** :

1. Échantillonner le MNT à **chaque sommet d'emprise** ; `baseMin = min(hauteurs des sommets) - 0,5 m` ; descendre chaque mur jusqu'à `baseMin` (socle enterré côté aval) et poser le toit à `baseMin + hauteur`. Conserver la provenance hauteur mesurée/estimée dans le manifeste.
2. Récupérer dans `normalizeFeature` les champs de matériau de murs et de toiture réellement fournis par le WFS (noms exacts à vérifier sur le schéma BD TOPO 3.5) ; ne rien inventer si le champ est absent.
3. Toits : toit à deux pans selon l'axe long pour les emprises étroites (pente à calibrer), toit plat uniquement pour les typologies concernées (industriel, collectif). Colorer selon le matériau de toiture et de murs.
4. Façades : varier texture/teinte par hash d'identifiant, par `usage` et par hauteur ; garder les UV monde par façade déjà en place (`BAY = 2,2 × 4`, `STOREY = 3,1`) — ne pas revenir à des UV par triangle.

**Critères de validation** :

- Rapport de géométrie : **0 bâtiment dont un mur flotte** — pour chaque sommet, `baseY ≤ terrain(vertex) - 0,3 m` ; nombre de bâtiments avec dénivelé d'emprise > 1 m reste informatif mais ne produit plus de dalle imaginaire.
- Test synthétique : bâtiment sur pente de 10 m de dénivelé → mur aval enterré, toit horizontal à `baseMin + h` ; bâtiment étroit → deux pentes opposées ; variation de façade déterministe pour deux identifiants différents.
- Manifestes : compteurs `measuredHeights` / `estimatedHeights` inchangés (27 559 / 2 686) ; matériaux absents explicitement marqués « non renseigné », pas une valeur par défaut silencieuse.
- Captures `lycee`, `Val-Vert`, `Pringy` : toits en pente visibles, pas de soubassement suspendu.

## 9. P2 — Continuité, arbres, couleurs du sol

### 9.1 Jupes et raccords de tuiles

**Fichiers** : `scripts/bake-annecy-tiles.mjs:258-326` et `:448-502`, `src/engine/annecyWorldLoader.ts:530-572`, `REMAINING_WORK.md:28`.

**État actuel** : aucun skirt ; quad supprimé si un coin hors masque ; overview 50 m et tuiles 10 m ne coïncident pas entre points de grille ; le masque `discard` ne couvre pas eau/végétation.

**Correction / critères** : jupes verticales sur les bords des tuiles détaillées jusqu'au minimum des hauteurs voisines ; interpoler l'overview sur la même grille ou masquer **tous** les aperçus sous une tuile chargée ; normales cohérentes aux jointures (test : écart de normale < 5° de part et d'autre d'une frontière). Aucune fente de ciel dans les 8–10 captures (§11).

### 9.2 Arbres

**Fichiers** : `src/engine/annecyWorldLoader.ts:114-119` et `:716-792`, `src/engine/WorldRenderer.ts:533-566`.

**État actuel** : `MAX_TREES = 7000` (`:118`) jamais utilisé ; trois comparaisons littérales `>= 7000` (`:725`, `:736`, `:749`) ; les 7 447 arbres OSM passent en premier (`:734`) et épuisent le budget, donc **aucun** arbre de forêt IGN n'est échantillonné.

**Correction / critères** : utiliser `MAX_TREES`, le porter à ~16–20 k, réserver un quota OSM (7 447), puis échantillonner les forêts/bois/haies/parcs avec des densités distinctes selon `nature` ; conserver le LOD par compactage de `InstancedMesh.count` (`WorldRenderer.ts:533-566`), pas de remise à zéro d'échelle. Test : 7 447 arbres OSM conservés, > 0 arbre de forêt, ≥ 109 arbres à moins de 200 m du lycée (base `REMAINING_WORK.md:26`), budget CPU mesuré en F4.

### 9.3 Couleurs de sommet du terrain

**Fichiers** : `src/engine/annecyWorldLoader.ts:1066-1079` et `:394-430`, `scripts/bake-annecy-tiles.mjs:258-326`.

**État actuel** : `MeshLambertMaterial({ color: 0x8fa070, map: grain })` uniforme, sans couleurs de sommet sur le terrain.

**Correction / critères** : ajouter un attribut `color` au terrain (ou au bake) calculé depuis la pente (roche au-delà de 35°), la végétation IGN (forêt/pré), la proximité de l'eau et l'urbain ; `vertexColors: true`. Aucun draw call supplémentaire ; palette cohérente avec `docs/audit/audit-integral.md` scorecard ; captures comparées avant/après.

---

## 10. Garde-fou 1 — rapport de géométrie bloquant au bake

**Fichiers** : `scripts/bake-annecy-tiles.mjs` (nouvelle option `--report`), `public/data/annecy-geometry-report.json` (généré), `tests/annecy-geometry-report.test.ts`, `.github/workflows/annecy-cartography-data.yml`.

Le rapport doit être produit à chaque bake et **faire échouer la commande** au-delà des seuils. Il lit les `.bin` `VVTILE01` (en-tête JSON + positions/normaux/indices, `encodeMesh` `:820-848`) et joint les compteurs du `manifest.json`.

| Métrique                                                       | Base avant correction   | Seuil après correction                                                             |
| -------------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------- |
| Segments de chaussée > 5 m                                     | 51,3 % > 10 m           | 0 %                                                                                |
| Écart chaussée/terrain > 20 cm                                 | 10,3 %                  | 0 %                                                                                |
| Écart chaussée/terrain > 6 cm                                  | 30,5 % (hors lift)      | ≤ 1 %                                                                              |
| Bâtiments avec mur flottant sous l'emprise                     | 7 941 > 1 m de dénivelé | 0                                                                                  |
| Sommets d'eau à plus de 0,01 m du niveau du lac                | 100 % (drapé)           | 0                                                                                  |
| Triangles de végétation d'aperçu                               | ~176 000                | 0                                                                                  |
| Tronçons `surfacePosition ≠ 0` plaqués au sol                  | 183                     | 0                                                                                  |
| Cellules MNT valides / grille communale                        | 35,66 %                 | 100 % des cellules de l'ancienne bbox et des huit sommets dans l'emprise paysagère |
| Quads supprimés pour coin hors masque dans l'emprise paysagère | bord en escalier        | 0                                                                                  |

Le rapport porte aussi le SHA du commit des sources, la date du snapshot et la version de schéma ; CI exécute `pnpm bake:annecy --report` et échoue sur dépassement. `pnpm test` ajoute un test qui lit le rapport et vérifie `status: "pass"`.

## 11. Garde-fou 2 — campagne de validation visuelle

**Fichier** : `scripts/annecy-browser-smoke.mjs` (extension), `artifacts/annecy-browser/` (sortie), `docs/benchmark.md` (archivage des métriques).

Le smoke test existant (`annecy-browser-smoke.mjs:1-126`) sait déjà lancer Chromium/SwiftShader, prendre des captures et mesurer le temps de frame. L'étendre avec **8 à 10 points de vue fixes** résolus depuis les données (`storyPlaces.school`, `karimHome`, `claireHome`, surfaces d'eau, emprise communale) — pas de coordonnées en dur :

| #   | Point de vue                               | Ce qui doit être visible                                     |
| --- | ------------------------------------------ | ------------------------------------------------------------ |
| 1   | Lycée Gabriel Fauré (`school`)             | bâtiment du lycée, façades variées, arbres à moins de 200 m  |
| 2   | Val Vert / 9 rue du Val Vert (`karimHome`) | départ du joueur, pelouse et arbres, pas de ciel dans le sol |
| 3   | 5 rue du Val Vert (`claireHome`)           | même quartier, raccord de voirie                             |
| 4   | Centre-ville / Thiou                       | pont enjambant le cours d'eau, berges                        |
| 5   | Lac / Pâquier / Albigny                    | niveau d'eau horizontal, rives                               |
| 6   | Vue vers le Semnoz depuis le lycée         | crête réelle au-dessus de l'horizon, azimut 184°             |
| 7   | Vue vers le Veyrier                        | azimut 83°, distance 4,8 km                                  |
| 8   | Vue vers la Tournette / Dents de Lanfon    | azimut 119°, parallaxe après déplacement de 200 m            |
| 9   | Annecy-le-Vieux (coteaux)                  | routes en pente, végétation, bâtiments sur pente             |
| 10  | Pringy                                     | transition quartier dense / espaces agricoles / relief       |

Pour chaque point : position X/Z, altitude `groundHeightAt`, yaw/pitch, heure du monde (18 h 50 reproductible) et saison fixes. Critères automatisés minimum : canvas non vide, ciel non uniforme, nombre de bâtiments > 0, crête du Semnoz au-dessus de la ligne d'horizon, écart entre deux captures après déplacement de 200 m > seuil de parallaxe. Les comparaisons à l'orthophotographie IGN restent **manuelles** : archiver les captures validées dans `docs/benchmark.md` avec la date et la référence IGN utilisée.

## 12. Alignement de la documentation

À faire **avant** de lancer les corrections, sinon les agents IA lisent le mauvais monde :

- `README.md:7-20` : les données sont **déjà dans Git** (1 376 fichiers, ~210 MiB, 1 209 tuiles) ; le premier lancement ne télécharge rien. `pnpm cartography:annecy` est une régénération volontaire, pas une étape d'installation.
- `AGENTS.md:3,16,18-21,32` : le monde extérieur actif est `loadAnnecyWorld` + tuiles `VVTILE01` + `VVTERRA1`, pas `surveyLoader` / `world.json` ; `App.tsx` importe dynamiquement `annecyWorldLoader`. Conserver les invariants de l'ancien monde en les marquant explicitement « monde historique, non chargé au démarrage ».
- `REMAINING_WORK.md:40` : même correction ; ses points 1–10 restent valides pour le monde Annecy.
- `docs/cartography-annecy.md` : ajouter l'emprise paysagère et le MNT lointain ; ne pas présenter la limite communale comme la limite du paysage visible.
- `docs/audit/audit-integral.md` : ajouter un renvoi vers ce cahier ; ne pas clore le P0.1 (p95) tant qu'il n'est pas mesuré.

## 13. Ordre d'exécution et définition de terminé

1. **Doc d'abord** (§12), puis P0-A/P0-B/P0-C (relief, horizon, datum) — aucune autre amélioration visuelle n'a de sens tant que les montagnes sont 400 m sous le joueur.
2. P1-A routes, P1-B ponts/tunnels, P1-C eau/végétation, P1-D bâtiments (le rapport de géométrie est mis en place **avant** de toucher au bake, pour mesurer l'avant/après).
3. P2 jupes, arbres, couleurs du sol.
4. Campagne de captures et benchmark cible.

**Done gate** : `pnpm lint`, `pnpm test` (78 tests au 2026-12-04), `pnpm build` verts ; `pnpm bake:annecy --report` au vert avec les seuils du §10 ; 10 captures du §11 archivées et comparées ; p95 mesuré sur la machine cible ou réserve explicitement maintenue dans `docs/benchmark.md` ; zéro référence morte dans `README.md`, `AGENTS.md`, `REMAINING_WORK.md`, `docs/cartography-annecy.md`.
