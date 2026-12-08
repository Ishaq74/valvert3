# Captures de stabilité de profondeur

Captures du 8 décembre 2026 générées par `scripts/capture-annecy-hydrography.mjs` avec `ANNECY_CAPTURE_PROFILE=profondeur`, `ANNECY_SMOKE_URL=http://127.0.0.1:3000` (profil développeur, Chromium headless + SwiftShader, données livrées).

- **380 m** : tour complet (8 azimuts) depuis le lycée, puis 4 azimuts depuis le parc du Val Vert et 4 depuis le lac, plus une marche de 10 m depuis le lycée. Aucune paroi synthétique n'apparaît : l'anneau à 380 m est masqué par défaut.
- **800 m et 2 km** : trois directions (0°, 120°, 240°) depuis l'ancre du lycée, caméra posée à 60 m au-dessus d'une altitude communale mesurée et heure figée.

Les hooks `__vvFlyAt`, `__vvTurn` et `__vvWalk` sont réservés au profil développeur. `capture.json` consigne le contexte WebGL réel (`VERSION`, `VENDOR`, `RENDERER`, `DEPTH_BITS`, near/far, disponibilité de `WEBGL_debug_renderer_info`), les points de vue de contrôle de paroi (`wallChecks`) et, pour chaque vue 800 m / 2 km, les empreintes de trois images de la bande au sol espacées de 0,6 s. Le script échoue si une vue n'est pas strictement stable ; les six observations de stabilité sont stables, sans scintillement détecté.

La profondeur reste standard (pas de reverse-Z, pas de seconde passe), avec un plan proche à 0,5 m et un `polygonOffset` localisé sur les chaussées et trottoirs ; la décision est tracée dans `docs/adr/0004-profondeur.md`.
