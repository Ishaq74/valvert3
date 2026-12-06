# Audit intégral — environnement extérieur Annecy (6 décembre 2026)

Date : 2026-12-06. Périmètre prioritaire : **le monde extérieur réel chargé au démarrage** (`loadAnnecyWorld` : `annecy-city.json`, `annecy-terrain.bin`, `annecy-far-terrain.*`, tuiles `VVTILE01` de `public/data/`). Périmètre secondaire, après stabilisation : narration, personnages, sauvegardes, interface, livraison. Le monde historique `world.json` / `surveyLoader.ts` est hors périmètre.

Ce document est la **source canonique** de l'état du monde extérieur. Il remplace les chiffres non reproductibles des audits précédents. `docs/audit/audit-integral.md` (2026-11-29) et `docs/audit/corrections-exterieur.md` (2026-12-04) restent consultables comme historique, mais plusieurs de leurs affirmations sont périmées (voir §3 et §11).

## 0. Méthode et limites de preuve

Trois niveaux de preuve, **jamais à confondre** :

1. **Livré** : ce que lit le joueur aujourd'hui — fichiers versionnés dans `public/data/` et leur `manifest.json` (snapshots du 30 novembre 2026).
2. **Code courant** : ce que produirait un bake relancé maintenant (commit `8239ce6`, 6 décembre 2026). Les métriques de géométrie citées ici viennent d'un rejeu des fonctions de bake sur les snapshots livrés ; elles décrivent le **futur** bake, pas le rendu actuel.
3. **Machine cible** : Xeon E3 / Intel HD Graphics P3000 (`GLOSSARY.md` : *Machine cible*). Aucun benchmark reproductible n'existe : les « 9 FPS » et les estimations de profondeur sont des ordres de grandeur, pas une mesure. Les captures SwiftShader de `REMAINING_WORK.md` viennent d'une machine de développement.

Règle : **aucun correctif visuel n'est déclaré vérifié avant un rebake et une capture sur données réelles** ; aucune optimisation n'est déclarée gagnée sans mesure sur la machine cible.

## 1. Acquis à conserver

- Commune 74010, origine locale Lambert-93 `[942468.9, 6538276]`, X = est, Z = sud, nord de scène = `-Z`. Altitudes **absolues** ~398–1163 m ; caméra extérieure ~450 m.
- MNT communal `VVTERRA1` 1179 × 1659, pas de 10 m (697 549 cellules valides) ; MNT lointain `VVTERRA1` 359 × 407, pas de 100 m, marge 12 km, 146 113 cellules valides, fichiers `public/data/annecy-far-terrain.{bin,json}`.
- 30 245 emprises bâties, 13 325 tronçons routiers, 3 110 zones de végétation, 101 surfaces d'eau, 271 cours d'eau, 7 447 arbres OSM ponctuels.
- `sampleHeight()` (`annecyWorldLoader.ts:296-319`) renvoie `null` hors couverture et interpole **les deux triangles réellement rendus** (diagonale `b↔c`). Cet invariant rendu = physique doit rester.
- Rééchantillonnage routier à 4 m, pente transversale, classes pont/tunnel/niveau supérieur, arbre LOD par compactage de `InstancedMesh.count`, streaming de tuiles, DPR 0,85 sur iGPU et repli logiciel 1,0/0,85, sky dome peint en premier (`renderOrder -1000`, `depthTest: false`).
- `MAX_TREES = 18000` (`annecyWorldLoader.ts:118`) ; les 7 447 points OSM sont ajoutés **en premier** (`annecyWorldLoader.ts:1018-1019`) et ne sont plus tronqués.
- Lac à **447 m** (`bake-annecy-tiles.mjs:656`), cohérent avec le MNT (446,88 m ± 0,03 sur ~30 000 cellules). Niveau à enregistrer avec provenance et datum vertical dans le manifeste.

## 2. État réel du dépôt

| Contrôle | Résultat observé le 2026-12-06 |
| --- | --- |
| `pnpm lint` | **Échec : 10 diagnostics**, tous dans `annecyWorldLoader.ts` (lignes 485, 486, 492, 525, 533, 537, 545, 1249, 1445, 1489) : 7 profondeurs de tableaux `CityPoint`, 3 nullabilité `Terrain | null` / `number | null`. |
| `pnpm test` | **Échec : 81/83**. Deux tests de routes attendent l'ancien nombre de segments (`tests/annecy-cartography.test.ts:291` : 1 au lieu de 5 ; `:330` : 2 au lieu de 6). |
| `pnpm build` | **Passe** (Vite 8.4.0, 1693 modules). Le build ne typecheck pas : « compile » et « type-check » sont deux portes distinctes. |
| CI | `.github/workflows/ci.yml` exécute lint + tests : HEAD est rouge. |
| Cache | 30 fichiers `.cache/annecy-far-terrain-v1/batch-*.json` sont suivis par Git ; `.gitignore` ne couvre que `.cache/annecy-fetch-v1/`. |
| Manifeste des tuiles | `schemaVersion: 2`, snapshots 2026-11-30, 816 tuiles, 72 029 segments de chaussée, 115 006 trottoirs. |
| Code vs livré | Le rejeu du bake courant donne 342 tuiles, 290 702 segments de chaussée, 450 593 trottoirs et 2 709 328 sommets de trottoir. **Aucun de ces changements n'est dans les tuiles livrées.** |
| Invalidation | `sameSnapshot()` (`bake-annecy-tiles.mjs:1049-1054`) compare seulement `insee`, dates de snapshot, pas terrain, origine. Aucun `bakeVersion` dans le dépôt. |
| Rapport géométrique | Aucun outil, aucun baseline JSON. Seulement une spécification dans `corrections-exterieur.md` §10. |

## 3. Correction des affirmations reçues

| Affirmation reçue | Verdict | Preuve / nuance |
| --- | --- | --- |
| « Le projet n'est pas compilable » | Faux | `pnpm build` passe ; seuls lint et tests sont rouges. |
| « 2 tests de routes rouges après rééchantillonnage » | Vrai | Les tests sont obsolètes, pas la production : un segment de 20 m à pas de 4 m donne 5 morceaux. |
| « `paths.flat()` détruit les 271 cours d'eau » | Vrai, mais mal localisé | Le bug est dans le helper de bornes `region()` (`annecyWorldLoader.ts:525`) : les 271 voies d'eau perdent leur `ColorRegion`. La géométrie linéaire, elle, reste correcte. |
| « `ColorRegion.rings` a la mauvaise profondeur » | Vrai pour le type, faux pour le runtime | `rings: CityPoint[][]` est déclaré trop plat, mais `polygonRings()` fournit bien 3 niveaux et le code runtime les utilise correctement. |
| « Cinq `?? 0` d'altitude » | Presque | Six `?? 0` au total : 5 d'altitude (`bake:388,650,651,674`, loader `:1249`) et un angle (`loader:946`). Le vrai piège est `heightAt()` : `sampleHeight()` renvoie déjà `null`. |
| « `sampleHeight()` renvoie 0 et interpole bilinéairement » | Faux (périmé) | `annecyWorldLoader.ts:296-319` renvoie `null` et suit les triangles. `AGENTS.md` et `corrections-exterieur.md` §4 décrivent l'ancien code. |
| « L'anneau reste à Y=0 » | Faux (périmé) | `WorldRenderer.ts:1055-1056` l'ancre à `groundY`. Par contre il est toujours recentré sur le joueur : **aucune parallaxe**, et c'est un faux relief. |
| « Silhouette −40 à +57 m » | Faux | Max réel ~66 m (`horizonHeightAt`, cap 85,75°). |
| « Les 7 447 arbres OSM sont tronqués par le plafond 7 000 » | Faux (périmé) | Plafond 18 000, OSM en premier. Le défaut réel est le quota épuisé au polygone 347/3 110 et des arbres hors commune. |
| « 9 891 toits non plats, 1 612 > 5 m » | Méthode-dépendant | Rejeu : 10 025 / 1 624 en hauteur de sommets, 10 027 / 2 142 en bbox. Les 31,85 m max et 6 096 triangles > 35° sont confirmés. |
| « Le lac est à 447 m partout » | Trop général | Seuls les polygones > 1 km² sont mis à niveau plat (`bake:710`) ; les petites pièces d'eau restent drapées. |
| « Relief lointain : 30,8 % / 4,2 % / 56 m / 290 k triangles » | Confirmé | 214 910 / 697 549 cellules > 0,5 m, 29 120 > 5 m, max 55,85 m, 290 696 triangles. Aucun trou communal dans la grille 100 m. |
| « Trottoirs : 12,1 % sous terrain, p99 +1,02 m » | Confirmé | 12,09 %, 3,49 % enterrés > 0,3 m, p99 +1,018 m ; les deux bords utilisent `centerY` de l'axe (`bake:489-494`). |
| « `railingSegments = 0` » | Confirmé | Quads verticaux envoyés au clipper XZ → aire projetée nulle. 2 278 segments de pont, 40 de niveau supérieur. |
| « Eau/végétation hors commune » | Confirmé | 62,16/24,69 km² (végétation), 27,54/3,46 km² (eau), hors/total dans la commune. |
| « Altitudes de bâtiments nulles » | Confirmé | 30 245/30 245 `groundElevationM`/`roofElevationM` nuls malgré le mapping WFS `z_min_sol`/`z_max_toit`. |
| « Le MNT lointain couvre les huit sommets » | Faux | `annecy-far-terrain.json` : X ∈ [−17 880, 17 880] m, Z ∈ [−20 287, 20 287] m. Grand Bargy (31,7 km), Pointe Blanche (28,6), Pointe Percée (34,3) et Arcalod (25,4) sont hors emprise ; seuls Semnoz, Veyrier, Tournette et Parmelan sont couverts. |
| « Ajouter un MNT lointain de 12 km » | Déjà fait | Il existe depuis le 4 décembre ; le problème est maintenant le recouvrement communal et le raccord, pas l'absence de données. |

## 4. Défauts confirmés du code courant (priorisés)

- **A01 — Relief lointain superposé.** La grille 100 m n'exclut pas la commune et recouvre le MNT 10 m jusqu'à 55,85 m ; 290 696 triangles en une seule géométrie, sans découpage, sans jupe, sans LOD, `fog: false`.
- **A02 — Toits incohérents.** Pente estimée depuis une boîte X/Z au lieu du rectangle orienté de l'emprise, pas de vrai faîtage partagé, montée jusqu'à 31,85 m, 6 096 triangles > 35°.
- **A03 — Trottoirs drapés sur l'axe.** Les deux bords reprennent `centerY` au lieu d'échantillonner leur propre bord ; 3,49 % enfouis > 0,3 m.
- **A04 — Profondeur.** near 0,1 / far 28 000 (rapport 280 000:1), aucun reverse-Z, aucun `polygonOffset`, aucun biais de profondeur, aucun `DEPTH_BITS` mesuré. Le lift chaussée de 0,18 m ne peut pas séparer des surfaces à grande distance.
- **A05 — Anneau synthétique.** Opaque à 380 m, recentré chaque image : pas de parallaxe, silhouette max 66 m, distincte des vrais sommets. À masquer dès que le relief réel est chargé.
- **A06 — Atmosphère scindée.** `FogExp2` à 0,0004 sur le proche, `fog: false` et couleurs de sommets figées sur le lointain ; le ciel et le brouillard changent avec l'heure, pas les montagnes.
- **A07 — Ponts sans parapets.** `railingSegments = 0` ; tablier sans épaisseur, pas de piles, portails de tunnel absents ; classes source non encore revalidées contre la doc BD TOPO.
- **A08 — Communication entre couches.** `paths.flat()` prive 271 cours d'eau de couleur ; la coloration de terrain est calculée au runtime par recherche spatiale sur de nombreux sommets/régions, au lieu d'être cuite.
- **A09 — Absences d'altitude transformées en zéro.** `heightAt()` : `sampleHeight(terrain) ?? sampleHeight(farTerrain) ?? 0` ; 5 replis `?? 0` dans le bake. Un point hors couverture devient Y=0 dans un monde à ~450 m.
- **A10 — Bake non invalidé et actifs périmés.** `sameSnapshot()` ignore le générateur et ses constantes ; aucun `bakeVersion` ; snapshots du 30/11 dans le manifeste ; cache local committé.
- **A11 — Données hors emprise.** Eau et végétation non clipées à la commune ; quota d'arbres consommé par ordre de fichier (polygone 347/3 110), arbres hors commune possibles.
- **A12 — Attributs source absents.** Altitudes bâtiment nulles ; matériaux mur/toit non conservés ; provenance `measured`/`estimated`/`unknown` à expliciter sans rien inventer.

## 5. Défauts omis par l'audit reçu

- **B01 — Le livré n'est pas le code.** Toutes les métriques du plan viennent d'un rejeu ; les tuiles committées n'ont pas été régénérées le 6 décembre. Tant que `pnpm bake:annecy` n'a pas tourné et que les binaires ne sont pas committés, corriger le générateur ne change **rien** à l'écran.
- **B02 — Instrumentation trompeuse.** Le p95 de F4 est un intervalle `rAF` (attente de synchronisation comprise), pas le temps de rendu. Le controller de qualité réagit donc à la fréquence d'affichage autant qu'au GPU.
- **B03 — Protocole de benchmark invalide.** `docs/benchmark.md` demande `?lod=lod1`, un paramètre lu uniquement par le monde historique (`surveyLoader.ts`) : il ne fixe pas le niveau de détail d'Annecy.
- **B04 — Coûts cachés.** `zeroTrunks`/`zeroCrowns` dupliquent 18 000 × 2 matrices jamais utilisées ; le LOD d'arbres rescane tout et réupload les matrices toutes les ≤ 300 ms ; les meshes d'arbres et imposteurs ont `frustumCulled = false`.
- **B05 — Matériaux et rendu.** `MeshStandardMaterial` transparent sur l'eau d'aperçu (plus cher que Lambert en logiciel) ; ombres désactivées ; aucun post-traitement ; l'aperçu de végétation est déjà masqué sous les tuiles chargées (`annecyWorldLoader.ts:1383-1386`) — ne pas le compter comme dette ouverte.
- **B06 — Outils de diagnostic.** `DevControlsState` ne contient que panneau, vol libre, vitesse, temps, noms de rues/secteurs. Pas de filaire, normales, frontières de tuiles, NoData, LOD, brouillard/horizon. Les outils F3/F4 sont importés statiquement dans `App.tsx` et **non battus en Release**.
- **B07 — Couches non exploitées.** `surfacePosition` est extrait mais non interprêté ; `docs/cartography-annecy.md` ne documente pas l'emprise paysagère ; CI de régénération des données limitée à `feat/annecy-city-cartography` ou `workflow_dispatch`.
- **B08 — Licences et provenance.** `THIRD_PARTY_NOTICES.md` n'a pas de section Annecy (BD TOPO® Licence Ouverte 2.0, RGE ALTI®, OSM ODbL) ; le `worldId`/SAVE_VERSION 5 et les ancres de `tests/annecy-story-anchors.test.ts` contraignent tout déplacement de lieu dans le jeu.
- **B09 — Couverture géographique.** La validation §2 de `corrections-exterieur.md` exigeait huit sommets dans l'emprise : c'est faux dans les données livrées (4 seulement). Une décision produit est nécessaire, pas une supposition.
- **B10 — Tests de navigation.** Le graphe piéton doit partager la sémantique de traversabilité des routes rendues ; les ancres des trois personnages et les temps de marche sont à retester après terrassement ou déplacement d'emprise.

## 6. Invariants non négociables

1. **Aucune altitude inventée** : `null` reste `null`, un `number` n'est produit que si la validité est garantie ; pas de repli zéro, pas de substitution automatique du MNT lointain pour la collision du joueur, pas de log par sommet (compteurs bornés).
2. **Un seul référentiel** : WGS84 → EPSG:2154 → origine du paquet ville → axes X/Z centralisés → datum vertical documenté. Tester plusieurs points connus, pas seulement l'origine.
3. **Une seule surface pour rendu et physique** : interpolation triangulaire identique pour joueur, collisions, routes, arbres et objets ; tester les deux triangles, les bords, NoData et le raccord 10 m / 100 m.
4. **Une géométrie source, une sémantique stable** : polygones, anneaux, lignes et points restent distincts ; ne jamais aplatir un tableau sans nommer le niveau supprimé ; distinguer voie au sol, pont, tunnel, niveau supérieur.
5. **Bake déterministe et versionné** : `schemaVersion` (structure) séparé de `bakeVersion` (logique de production), empreintes des scripts/constantes/sources, `--force` et mode validation sans écriture.
6. **Machine cible** : aucune dépendance à une extension non confirmée sur HD P3000 ; tout chemin avancé a une détection et un repli testé.

## 7. Plan ordonné

| Phase | Contenu | Porte de sortie |
| --- | --- | --- |
| **P0 — Stabilisation** | Corriger les 10 diagnostics et les 2 tests de routes ; supprimer les 5 replis zéro ; réparer `region()` et `ColorRegion.rings` ; retirer le cache du Git ; introduire `bakeVersion` + `sameSnapshot()` strict ; **rebake et recommiter les tuiles** ; ajouter le rapport géométrique et ses baselines. | lint/test/build/format verts ; manifeste cohérent avec le code ; rapport généré ; 0 cache suivi. |
| **P1 — Défauts bloquants** | Découper le relief lointain en blocs 32×32, exclure la commune avec couture, LOD ; refaire les toits (rectangle orienté, faîtage réel, plafond 4 m) ; trottoirs échantillonnés sur leurs bords ; masquer l'anneau ; profondeur standard + near réglé + biais calibré ; ponts/tunnels avec parapets et portails. | Aucun recouvrement communal, aucune couture > 0,5 m, triangles lointains rapportés, 0 triangle de toit > 45° sans typologie justifiée, captures avant/après. |
| **Décision géographique** | ADR avant de figer l'emprise : 4 sommets proches (recommandé pour la première version) ou 8 avec couronne 250–500 m. | ADR signé, emprise et far plane publiés dans le manifeste. |
| **P2 — Données** | Clipper eau/végétation à la commune ; inspecter le schéma WFS et corriger les altitudes bâtiments ; répartir le Budget d'arbres par tuile et par nature en préservant les 7 447 OSM ; cuire les couleurs de terrain ; rubans hydrographiques avec largeur et provenance. | 0 arbre ni eau/végétation détaillée hors commune ; taux de disponibilité des attributs publié ; coloration runtime supprimée. |
| **P3 — Cohérence** | Jonctions routières, terrassement dérivé (MNT source intact), assise des bâtiments, rives du lac, graphe piéton et collisions alignés. | Mêmes classes de surface pour rendu et navigation ; trajets de régression reproductibles. |
| **P4 — Atmosphère** | Brouillard commun à tous les matériaux, couleur synchronisée avec l'heure ; silhouettes validées aux points de vue ; lac finalisé. Deux passes **uniquement en dernier recours** après profilage. | Aucune couture de couleur aux limites ; captures à 06:30 / 13:00 / 18:50 / 22:30. |
| **P5 — Performance** | Protocole machine cible corrigé (pas de `?lod=` historique), trois passages froids/chauds, p50/p95/p99, draw calls, triangles, mémoire ; stabilité sur 8–10 frontières de tuiles. | Benchmark archivé, niveau qualité minimal décidé sur mesure, mémoire stable. |

## 8. Décisions

Décisions arrêtées le 6 décembre 2026 :

1. **Source de vérité** (délégation « fais au mieux ») : tuiles committées = vérité du runtime jusqu'au rebake ; baseline officielle = rapport généré après rebake, pas le rejeu du bake.
2. **Porte CI** (acceptée explicitement) : traiter d'abord lint + 2 tests, en enregistrant que le build est déjà vert.
3. **Budget d'image et plancher** (arbitrage du 6 décembre) : le **Budget d'image** de 60 FPS (p95 ≤ 16,7 ms) reste l'objectif sur les autres machines ; sur la *Machine cible* Xeon E3 / HD P3000, le **Plancher machine cible** est p95 ≤ 22,2 ms (45 FPS). Nouveau terme ajouté au glossaire et ADR-0001 révisé. Une mesure au-dessus de 22,2 ms bloque la livraison : on réduit réellement le contenu et la *Fidélité visuelle*, jamais silencieusement la cible. Le protocole corrigé (B02/B03) est obligatoire avant tout arbitrage.
4. **Vocabulaire** (délégation) : écrire le plan dans les termes du glossaire (*Budget d'image*, *Stabilité de frame time*, *Machine cible*, *Fidélité de reconstitution*) ; n'ajouter au glossaire que des notions de domaine réellement absentes (provenance d'une valeur : mesurée / estimée / absente ; emprise communale), sans détails d'implémentation.
5. **Altitude absente** (délégation) : `null` reste `null`, placement refusé avec compteur de rejets et logs bornés, MNT lointain jamais substitué au MNT communal pour la collision.

Décisions complémentaires arrêtées le 6 décembre :

6. **Couverture des sommets** (accepté) : Option A — 4 sommets proches pour la version démontrable ; Option B en couronne 250–500 m seulement après benchmark.
7. **Profondeur** (accepté) : near plane prudente + profondeur standard + biais contrôlé ; pas de reverse-Z présumé, pas de deux passes par défaut.
8. **Livraison des tuiles** (délégation « fais au mieux ») : les tuiles runtime restent versionnées dans le dépôt, comme aujourd'hui ; le cache local est exclu de Git et documenté comme reconstruisible ; un clone propre est testé avant livraison. LFS ou artefact de release ne sera envisagé que si le volume (~210 MiB) devient bloquant.

ADR-0001 a été révisé (plancher 45 FPS, cible 60 FPS) et ADR-0002 (monde unique) reste en place. Les ADR de couverture géographique, de livraison des tuiles et de profondeur sont à rédiger quand ces choix seront figés dans le code ; ne pas dupliquer ADR-0001/0002. Toute réouverture du budget d'image sur la machine cible est un arbitrage produit explicite, jamais un changement silencieux de cible.

## 9. Définition de terminé

Une tâche n'est terminée que si : `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm format:check` sont verts ; un test de non-régression couvre le défaut ; le bake a été relancé si la géométrie a changé et le manifeste porte les bons hashes ; le rapport géométrique est comparé à la baseline ; le comportement est observé sur les données réelles ; une capture avant/après reproductible est jointe pour tout correctif visuel ; l'impact performance est mesuré sur la machine cible ; aucune donnée manquante n'a été inventée ; la documentation et les compteurs utilisent la sémantique actuelle du code.

## 10. Fichiers à traiter en premier

`src/engine/annecyWorldLoader.ts` (types, `region()`, `heightAt()`, coloration) ; `scripts/bake-annecy-tiles.mjs` (toits, trottoirs, arbres, eau, chemins, invalidation, manifeste) ; `tests/annecy-cartography.test.ts` ; `src/engine/WorldRenderer.ts` (caméra, brouillard, horizon, profondeur, qualité) ; `src/engine/distantHorizon.ts` ; `src/engine/worldData.ts` ; `.gitignore` ; `public/data/annecy-tiles/manifest.json` ; `docs/benchmark.md` ; `README.md`, `AGENTS.md`, `REMAINING_WORK.md`.

## 11. Ménage documentaire effectué le 6 décembre 2026

- `AGENTS.md` : quatre scènes et non trois ; `MAX_TREES = 18000` ; `sampleHeight()` triangle-exact et nullable ; anneau ancré au sol mais sans parallaxe ; état réel lint/test/build ; renvoi vers le présent audit.
- `docs/audit/audit-integral.md` et `docs/audit/corrections-exterieur.md` : avertissement historique et état d'application ; leurs chiffres antérieurs ne font plus foi.
- `REMAINING_WORK.md` : retrait du plafond 7 000 et de la dette « arbres OSM tronqués », ajout de la dette réelle (quota, hors commune) et du renvoi vers l'audit.
- `docs/benchmark.md` : le drapeau `?lod=lod1` ne pilote pas le monde Annecy ; p95 = intervalle `rAF`, pas temps de rendu.
- `GLOSSARY.md` : ajout du **Plancher machine cible** (45 FPS / p95 ≤ 22,2 ms), distinct du **Budget d'image** ; `docs/adr/0001-plancher-60-fps.md` révisé en conséquence.
