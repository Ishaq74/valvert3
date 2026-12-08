# Parcours de benchmark

Ce parcours mesure le **budget d'image** sur la **Machine cible** (Xeon E3 / Intel HD Graphics P3000, 32 Mo de VRAM dédiée). Le plancher d'acceptation y est **p95 ≤ 22,2 ms (45 FPS)** ; **p95 ≤ 16,7 ms (60 FPS)** reste l'objectif du _Budget d'image_ (glossaire, ADR-0001, audit 2026-12-06 §8). Le temps relevé est l'intervalle entre deux images (`rAF`), attente de synchronisation comprise : c'est la _Stabilité de frame time_ perçue, pas un temps GPU.

## Protocole automatisé

1. Construire et servir la version de production : `pnpm build` puis `pnpm preview --host 127.0.0.1 --port 4173`.
2. Lancer `pnpm benchmark:annecy` (ou `node scripts/benchmark-annecy.mjs`). Playwright doit être disponible : soit comme dépendance locale, soit via `PLAYWRIGHT_MODULE_PATH` pointant vers son `index.js` installé hors du dépôt. Le script ouvre `?benchmark=1` : cette option active uniquement une API de mesure silencieuse (`window.__vvBenchmark`), **aucun panneau ni touche de développement n'est rendu en Release**. Aucun `?lod` historique n'est utilisé : le monde Annecy actif est mesuré.
3. Le script enchaîne trois passages (un froid, deux chauds) : 12 s de préchauffage, phase extérieure au point de départ de Val Vert avec aller-retour `W`/`S` (12 s de mesure), phase intérieure dans l'appartement (12 s), puis dix téléportations vers les centres de tuiles du manifeste (500 m) avec relevé mémoire à chaque arrêt et 3 s de frame time.
4. Chaque phase consigne p50/p95/p99, appels de rendu, triangles, tuiles en attente, palier de qualité et mémoire JS. Le contexte WebGL (`VERSION`, `VENDOR`, `RENDERER`, `DEPTH_BITS`, near/far) est consigné depuis le `console.info('[vv-webgl]')` du runtime.
5. Résultat : `artifacts/annecy-benchmark/benchmark.json`, avec l'empreinte `buildHash` du build servi, le mode GPU (`gpuMode`) et le mode fenêtre (`headless`). Par défaut le script utilise SwiftShader (`ANNECY_BENCHMARK_GPU=software`) pour être reproductible partout. Sur la Machine cible, lancer `ANNECY_BENCHMARK_GPU=hardware ANNECY_BENCHMARK_HEADED=1 pnpm benchmark:annecy` dans une session graphique : aucun backend ANGLE n'est forcé, c'est le pilote Intel qui est mesuré. Le script échoue si la Machine cible est identifiée et que le pire p95 extérieur dépasse 22,2 ms. Il échoue aussi si la Machine cible n'est pas identifiée, sauf `ANNECY_BENCHMARK_ALLOW_NON_TARGET=1` pour archiver explicitement une mesure de développement.

`F3`/`F4` restent réservés au profil développeur (`import.meta.env.DEV`) : le protocole de production ne dépend plus de ces raccourcis.

## Relevé archivé — machine de développement (SwiftShader)

Exécuté le 8 décembre 2026 sur `http://127.0.0.1:4173/?benchmark=1`, Chromium headless + SwiftShader (rendu logiciel, **pas** la Machine cible), avec `ANNECY_BENCHMARK_ALLOW_NON_TARGET=1`.

| Passage   | Phase     | p50 (ms)  | p95 (ms) | p99 (ms)  | Appels | Triangles | Mémoire (Mo) |
| --------- | --------- | --------- | -------- | --------- | ------ | --------- | ------------ |
| 1 (froid) | Extérieur | voir JSON | 866,7    | voir JSON | 329    | 496 039   | 179,3        |
| 1 (froid) | Intérieur | voir JSON | 2466,5   | voir JSON | —      | —         | —            |
| 2 (chaud) | Extérieur | voir JSON | 1616,6   | voir JSON | 329    | 496 039   | 179,3        |
| 2 (chaud) | Intérieur | voir JSON | 2383,3   | voir JSON | —      | —         | —            |
| 3 (chaud) | Extérieur | voir JSON | 1980,5   | voir JSON | 329    | 496 039   | 179,3        |
| 3 (chaud) | Intérieur | voir JSON | 1683,2   | voir JSON | —      | —         | —            |

Pire p95 extérieur : **1980,5 ms** sur rendu logiciel. Dix tuiles du manifeste visitées à chaque passage, variation mémoire **0,0 Mo** : pas de fuite observée sur ce parcours. `DEPTH_BITS = 24`, `WebGL 2.0`, empreinte du build consignée dans le JSON.

**Ces valeurs ne valident ni le plancher de 22,2 ms ni l'objectif de 16,7 ms** : elles proviennent d'un rendu logiciel sans GPU, où un image/s est attendu. Le rapport porte `verdict: "target-machine-not-measured"`. La livraison reste bloquée tant que le même protocole n'a pas été exécuté sur la Machine cible et que son pire p95 extérieur n'y est pas ≤ 22,2 ms.

## Relevé à remplir sur la machine cible

| Passage | Phase              | p95 (ms) | Appels de rendu | Triangles | Mémoire (Mo) | Palier |
| ------- | ------------------ | -------- | --------------- | --------- | ------------ | ------ |
| 1       | Extérieur dense    | —        | —               | —         | —            | —      |
| 1       | Intérieur statique | —        | —               | —         | —            | —      |
| 2       | Extérieur dense    | —        | —               | —         | —            | —      |
| 2       | Intérieur statique | —        | —               | —         | —            | —      |
| 3       | Extérieur dense    | —        | —               | —         | —            | —      |
| 3       | Intérieur statique | —        | —               | —         | —            | —      |

Pire p95 extérieur sur Machine cible : **non mesuré**. Benchmark cible : **non exécuté**.
