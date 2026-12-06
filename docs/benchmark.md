# Parcours de benchmark

Ce parcours mesure le **budget d'image** sur la machine cible (Xeon E3 / Intel HD Graphics P3000, 32 Mo de VRAM dédiée). Il est reproductible : même point de départ, même trajet, mêmes durées. Le plancher d'acceptation sur la machine cible est **p95 ≤ 22,2 ms (45 FPS)**, lu dans le HUD `F4` ; **p95 ≤ 16,7 ms (60 FPS)** reste l'objectif du *Budget d'image*.

Le temps affiché est l'intervalle entre deux images affichées (`rAF`), attente de synchronisation comprise : c'est la *Stabilité de frame time* perçue, pas le seul temps de calcul du rendu, et non une mesure GPU. Le contrôleur de qualité pilote les paliers sur cette même mesure en jeu (fenêtre glissante et hystérésis) ; le relevé ci-dessous reste l'arbitre d'acceptation sur la machine cible. Le *Budget d'image* (60 FPS) reste l'objectif ; sur la *Machine cible*, le **Plancher machine cible** (45 FPS, p95 ≤ 22,2 ms) est la limite de livraison (glossaire, ADR-0001 révisé, audit 2026-12-06 §8). Un dépassement bloque la livraison et exige un arbitrage produit explicite.

## Préparation

1. Sur la machine cible, construire et servir la version de production : `pnpm build` puis `pnpm preview --port=3000 --host=0.0.0.0`.
2. Ouvrir le jeu sans paramètre de monde : `?lod=lod1` ne pilote que le monde historique (`surveyLoader.ts`) et **ne fixe pas** le niveau de détail du monde Annecy actif. Ne pas changer de monde pendant la mesure.
3. Lancer une partie et appuyer sur **F4** : le HUD « Budget d'image » s'affiche en haut à droite, indépendamment du panneau `F3`. La touche fonctionne aussi au menu.
4. Laisser 15 s de préchauffage avant de relever une valeur : les premières images chargent les tuiles et ne sont pas représentatives.

## Phase 1 — Extérieur dense en mouvement

1. Ouvrir le panneau `F3`, téléporter vers **Parc du Val Vert**, fermer le panneau avec `F3`, puis ne plus bouger la souris de toute la phase.
2. Maintenir `Z` pendant **60 s** à vitesse de marche normale (sans course), puis `S` pendant **60 s**. C'est l'aller-retour de référence.
3. Noter le plus grand nombre de « tuiles en attente » observé pendant la phase ; il peut rester à zéro si le chargement a déjà été fait lors du préchauffage.
4. Relever le p95 affiché.

## Phase 2 — Intérieur statique

1. Ouvrir `F3`, téléporter vers **Appartement**, fermer `F3`.
2. Rester immobile, caméra fixe, pendant **60 s**.
3. Relever le p95 affiché.

## Relevé

Refaire les deux phases **trois fois** et consigner le **pire p95** des trois passages pour chaque phase. La livraison est bloquée si l'un des deux pires p95 dépasse **22,2 ms** ; **16,7 ms** reste l'objectif à atteindre. Noter aussi les appels de rendu, les triangles et le nombre maximal de tuiles en attente afin de pouvoir expliquer un écart.

Le panneau `F3` sert uniquement à préparer le point de départ ; la mesure elle-même se lit dans le HUD `F4`.

## Relevé à remplir sur la machine cible

| Passage | Phase              | p95 (ms) | Moyenne (ms) | Appels de rendu | Triangles | Tuiles en attente max | Palier actif |
| ------- | ------------------ | -------- | ------------ | --------------- | --------- | --------------------- | ------------ |
| 1       | Extérieur dense    | —        | —            | —               | —         | —                     | —            |
| 1       | Intérieur statique | —        | —            | —               | —         | —                     | —            |
| 2       | Extérieur dense    | —        | —            | —               | —         | —                     | —            |
| 2       | Intérieur statique | —        | —            | —               | —         | —                     | —            |
| 3       | Extérieur dense    | —        | —            | —               | —         | —                     | —            |
| 3       | Intérieur statique | —        | —            | —               | —         | —                     | —            |

Pire p95 extérieur : **non mesuré**. Pire p95 intérieur : **non mesuré**. Benchmark cible : **non exécuté**.

Tant que ces deux valeurs ne sont pas renseignées, ni le plancher `p95 ≤ 22,2 ms` ni l'objectif `p95 ≤ 16,7 ms` ne sont validés : c'est une réserve explicite, pas une réussite (ADR-0001 révisé).
