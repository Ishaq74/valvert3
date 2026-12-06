# Audit intégral — Val Vert II

Date : 2026-11-29. Périmètre : `src/`, `scripts/`, `public/data/`, `data_sources/`, `tests/`, docs, pipeline GitHub, état git. Objectif de référence : **une seule carte réelle Annecy/Seynod, 60 FPS sur Intel HD Graphics P3000 / Xeon E3, rendu aussi réaliste que possible, narration et sauvegardes robustes**.

Suite géographique : [cahier de corrections de l'environnement extérieur](corrections-exterieur.md) (2026-12-04) — relief étendu, datum vertical de l'horizon, routes, bâtiments, eau, végétation, garde-fous de géométrie et campagne de captures.

> **Document historique (2026-11-29).** La source canonique de l'environnement extérieur est désormais [`audit-exterieur-2026-12-06.md`](audit-exterieur-2026-12-06.md). Ce document décrit surtout le **monde historique** (`world.json` / `surveyLoader.ts`), non chargé au démarrage. Plusieurs constats sont périmés : `pnpm lint` et `pnpm test` sont désormais rouges (10 diagnostics, 2 tests de routes) alors que `pnpm build` passe ; le monde compte quatre scènes (`claireHome`) ; le CI existe ; le MNT lointain et le plafond d'arbres 18 000 sont en place ; l'anneau d'horizon est ancré à l'altitude du sol. Les constats §2–§9 qui concernent le monde historique restent valides. Le blocage P0.1 (benchmark p95 sur la machine cible) reste ouvert : le *Budget d'image* vise 60 FPS, avec un **Plancher machine cible** de 45 FPS (p95 ≤ 22,2 ms) en dessous duquel la livraison est bloquée (ADR-0001 révisé).

## Méthode et état vérifié

- `pnpm lint` ✅, `pnpm test` ✅ **47/47**, `pnpm build` ✅.
- `npm run prepare:world` : **163/163 empreintes identiques** entre exécutions propres et avec les assets commités. Aucun cache, aucune empreinte des sources dans le manifeste.
- Assets générés : `world.json` **1 900 471 B**, `manifest.json` 29 015 B, **159 `.bin`** = 32 407 848 B (30,91 MiB). Triangles décor 180 000 / 60 000 / 20 000 ; bâtiments 51 970 / 51 890 / 51 560.
- Données : 321×321 hauteur, 640×640 collision, 70 394 triangles B, 468 arbres, 28 waypoints connectés, **aucun `connector`**, `frame` identique dans `world.json` et le manifeste.
- GitHub : 11 issues, **toutes fermées** ; #11 porte le critère p95 **non coché / non mesuré** ; #1 fermée avec la même réserve. Les tickets #5 et #9 étaient des doublons.
- Git : arbre propre, `git fsck` sans avertissement, dépôt 49,63 MiB.
- `pnpm format:check` : **147 fichiers** hors format (base préexistante, pas un correctif de cette session).

## Score visuel (provisoire)

Aucun outil de capture navigateur n'est disponible côté agent ; le dernier score fiable vient de la capture du 2026-11-29 (avant les derniers correctifs). Axes `craft-game-floors` :

| Axe                    | Score | Preuve                                                               |
| ---------------------- | ----- | -------------------------------------------------------------------- |
| Discipline palette     | 2/5   | sol vert plat, ciel dégradé orange/violet, couleurs non centralisées |
| Uniformité style       | 2/5   | bâtiments texturés à côté d'emprises plates et de toits inventés     |
| Profondeur d'éclairage | 2/5   | pas d'ombres, ambient développée mais key faible                     |
| Silhouette             | N/A   | aucune capture de personnage rapprochée exploitable                  |
| Intentionalité UI      | 3/5   | HUD lisible, réglages nombreux                                       |
| Visibilité feedback    | 3/5   | sous-titres et dev panel présents                                    |

Gate non franchi (floor = 3/5 sur les six axes). À rejouer après capture des corrected frames.

## Constats priorisés

### Critique

1. **Critère de performance non mesuré mais spec close.** `#11` et `#1` sont fermés alors que `p95 ≤ 16,7 ms` sur la machine cible reste non coché ; `docs/adr/0001-plancher-60-fps.md:3` le qualifie de non négociable. Huit commits de correction sont postérieurs à la clôture, et les issues mentionnent « 39 tests » alors que la suite en contient 47.
2. **Toits de bâtiments majoritairement inventés.** `scripts/bake-lod.mjs:322-330` : 58 044 / 60 467 cellules bloquées (96 %) n'ont aucun toit B et reçoivent `groundMax + 8` ; seulement 2 423 cellules exploitent un vrai toit. `DATA.md:19` affirme pourtant des « bâtiments extrudés avec UV de façade + AO ». 436 cellules sont plafonnées à `ground + 25` (dépassement jusqu'à 35,3 m).
3. **Validation de relevé insuffisante.** `src/engine/surveyLoader.ts:70` exige `H ≥ 161²` alors que `world.json` déclare `hw = 321` (`:149-151`) : une troncature intermédiaire passe et produit des hauteurs `NaN` (`:156,163`).
4. **Horloge et appel entrant à 23:59.** `src/simulation/worldEngine.ts:804` ajoute 10 min sans clamp → `worldTimeSec > 86399` dans l'autosave, refusé au chargement (`saveManager.ts:250`). Le temps étant borné à 86399 (`:167`), `callElapsed()` (`:149`) n'atteint jamais 180 s : sonnerie/modale potentiellement perpétuelles.
5. **Horizon mal ancré.** `src/engine/distantHorizon.ts:60` et `WorldRenderer.ts:161-162` fixent l'anneau à l'origine alors que le ciel suit la caméra (`skyDome.ts:262`) et que le monde s'étend à ±646 m avec un plan de coupe à 600 m : crêtes tronquées et parallaxe incohérente.
6. **Attributions incomplètes.** Seules les attributions Valvert sont copiées (`scripts/build-world.mjs:19-22`) ; `THIRD_PARTY_NOTICES.md:12-15` référence `public/data/sectors/*.json`, dossier supprimé. La vieille ville n'a pas de manifeste d'attribution dans les sources.

### Important

7. **Façades en mode cuit.** `facadeTriangles` reste vide quand les chunks sont actifs (`surveyLoader.ts:322-323`) ; `facadeAnchor` (`:1039-1068`) retombe sur les coordonnées brutes aux portes (`:1092,1114`), perdant l'alignement documenté.
8. **Détection GPU fragile.** `WorldRenderer.ts:139-142` dépend de `WEBGL_debug_renderer_info`, extension optionnelle ; sans elle, le plafond 0,7 DPR n'est pas appliqué sur la cible Intel. L'antialiasing est figé à la construction (`:128-132,337-346`).
9. **Coût de rendu non maîtrisé.** `buildingRadius = 1e6` (`bakedSector.ts:199,249`) et `frustumCulled = false` (`:285`) : 36 tuiles de bâtiments (~52 k triangles) toujours chargées et soumises. `setRadius` ne concerne que le sol. `findBestInteraction()` alloue desclosures chaque frame (`WorldRenderer.ts:892`, `worldEngine.ts:553-650`).
10. **PNJ traversent les obstacles.** `worldEngine.ts:233-238` déplace les PNJ en ligne droite sans `isBlocked`.
11. **Sauvegardes : erreurs avalées.** `saveManager.ts:69-74` retourne une enveloppe « réussie » même si `localStorage.setItem` échoue ; `messageSeq` n'est pas persisté (`worldEngine.ts:32,325,437`), les IDs de SMS peuvent se répéter après retour en arrière.
12. **Décalage de datum appliqué aux bâtiments.** `assemble-world.mjs:113-126` décale aussi les sommets B de −24,65 m ; la géométrie descend à −14,75 m alors que `H` est borné à ≥ 0.
13. **Documentation contradictoire.** `AGENTS.md:3` dit « no CI » alors que `.github/workflows/ci.yml:1-22` existe ; `AGENTS.md:9` cite son `frozen-lockfile`. `docs/research/oldtown-georeferencing.md:10-14` cite `import-sector.mjs`, `merge-sectors.mjs`, `public/data/sectors/` supprimés. `DATA.md:19` ignore les rayons LOD dynamiques (280→130 m). `AGENTS.md:7` cite encore des tests « sectors ».
14. **Dépendances inutilisées.** `@google/genai`, `dotenv`, `express` sont des dépendances runtime (`package.json:19,23,24`) sans usage dans `src/` ; la spec exclut backend et IA client.
15. **Process.** 147 fichiers hors Prettier, commits non atomiques (`099183a`, `7dfeb5b`, `51432dd`, `c96b831`), docs d'agent restées au modèle (`docs/agents/issue-tracker.md:23`, `triage-labels.md:15`), relevé historique `public/data/seynod-survey.json` (1 029 920 B) embarqué sans être lu.

### Mineur

16. 13 tuiles ont des `bounds` débordant de leur nom (centroïde vs sommets, `bake-lod.mjs:98-127`).
17. 11 548 cellules `H` à 0 après comblement ; import inutilisé `KV` dans `assemble-world.mjs:3`.
18. Jupes de façade en arêtes dégénérées (`surveyLoader.ts:720-743`) ; relief plafonné à 800 boîtes (`:631`).
19. Deux pièges de focus peuvent coexister (appel + dialogue, `App.tsx:442-450,711-727`).
20. Mutation de `pose.crouched` sans `notify()` (`WorldRenderer.ts:550,677`).

## Plan de remédiation

### État P0 (2026-11-29)

- P0.2 ✅ `advanceWorldTime` clamp partout ; appel entrant résolu même à 23:59 (`tests/narrative.test.ts`, `tests/time.test.ts`).
- P0.3 ✅ `validateSurveyData` exige maintenant `H === hw²` (`tests/survey-validation.test.ts`).
- P0.4 ✅ anneau d'horizon recentré sur la caméra et masqué en intérieur.
- P0.5 ✅ `THIRD_PARTY_NOTICES.md` corrigé et lacune oldtown documentée ; chemins morts de `oldtown-georeferencing.md` remplacés.
- P0.1 ⏳ benchmark cible non exécuté : grille de relevé vide ajoutée à `docs/benchmark.md`, réserve maintenue.

La suite est passée de 47 à 52 tests après ces correctifs.

### P0 — Bloquant (avant toute nouvelle feature)

| #    | Action                                                                                            | Critère de fin                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| P0.1 | Rouvrir une issue de validation et exécuter `docs/benchmark.md` sur le PC cible                   | p95 extérieur/intérieur relevé, trois passages, pire p95 ≤ 16,7 ms ou réserve explicite maintenue |
| P0.2 | Clamp `worldTimeSec` après `class-copies` et rendre `callElapsed()` indépendant du temps plafonné | aucun autosave > 86399 ; sonnerie résolue à 23:59 ; tests de non-régression                       |
| P0.3 | Valider `H` contre `hw²` et rejeter toute troncature                                              | test avec `hw=321` et `H` raccourci                                                               |
| P0.4 | Ancrer l'anneau d'horizon sur la caméra ou étendre le plan de coupe                               | crêtes visibles aux bords du monde, test de position                                              |
| P0.5 | Compléter `THIRD_PARTY_NOTICES.md` et documenter l'absence d'attribution oldtown                  | plus de chemin mort ; provenance explicite                                                        |

### P1 — Fiabilité des données

| #    | Action                                                                             | Critère de fin                                                                                         |
| ---- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| P1.1 | Corriger ou documenter les 96 % de toits estimés                                   | chaque bâtiment cuit utilise un vrai toit B OU la documentation dit « hauteur estimée » sans ambiguïté |
| P1.2 | Ne pas appliquer le shift de datum aux sommets B, ou recentrer la hauteur du monde | aucune géométrie sous `H ≥ 0`                                                                          |
| P1.3 | Empreinte des sources + version dans le manifeste                                  | régénération refusée si les OBJ changent sans `prepare:world`                                          |
| P1.4 | Nettoyer `seynod-survey.json` et les références de scripts supprimés               | Docs et assets cohérents                                                                               |
| P1.5 | Corriger `DATA.md`, `AGENTS.md`, `oldtown-georeferencing.md`                       | zéro chemin mort, zéro contradiction CI, LOD dynamiques documentés                                     |

### P2 — Rendu et performance

| #    | Action                                                                   | Critère de fin                                             |
| ---- | ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| P2.1 | Rétablir les ancres de façade en mode cuit                               | portes alignées avec les façades, test dédié               |
| P2.2 | Culling/LOD des tuiles de bâtiments et retrait du paramètre mort         | draw calls mesurés, baisse mesurable au palier 4           |
| P2.3 | Détection GPU robuste (fallback WebGL renderer string + cap conservatif) | 0,7 DPR effectif sur la cible sans extension               |
| P2.4 | Profilage navigateur : chargement, frame time, pics                      | rapport chiffré, calibration de l'hystérésis du contrôleur |
| P2.5 | Scorecard visuelle sur captures réelles                                  | six axes ≥ 3/5                                             |

### P3 — Gameplay et robustesse

| #    | Action                                                  | Critère de fin                                      |
| ---- | ------------------------------------------------------- | --------------------------------------------------- |
| P3.1 | Collision PNJ avec `isBlocked`                          | test de non-traversée                               |
| P3.2 | Persister `messageSeq` et signaler les erreurs de quota | IDs uniques après retour, message utilisateur clair |
| P3.3 | Focus trap unique (appel vs dialogue)                   | un seul piège actif                                 |
| P3.4 | Éviter les closures allouées par frame                  | coût par frame mesuré en baisse                     |

### P4 — Processus

| #    | Action                                                                        | Critère de fin                                              |
| ---- | ----------------------------------------------------------------------------- | ----------------------------------------------------------- |
| P4.1 | Supprimer `genai`/`dotenv`/`express` ou les documenter comme secrets injectés | `pnpm install` minimal                                      |
| P4.2 | Commit atomique des binaires générés et messages explicites                   | plus de va-et-vient de taille entre commits                 |
| P4.3 | Personnaliser `docs/agents/*.md`                                              | plus de texte de modèle                                     |
| P4.4 | Archiver les relevés de benchmark dans `docs/benchmark.md`                    | réserve p95 tracée dans le dépôt, pas seulement dans GitHub |

## Done gate

Le chantier n'est terminé que quand : (1) les six axes de la scorecard sont ≥ 3/5 sur captures réelles ; (2) p95 cible mesuré et ≤ 16,7 ms sur les deux parcours, ou réserve explicitement acceptée ; (3) `pnpm lint`, `pnpm test` (47+), `pnpm build` et `npm run prepare:world` verts ; (4) zéro référence morte dans les docs ; (5) attributions complètes.
