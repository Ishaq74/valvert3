# Captures de stabilité de profondeur

Captures du 7 décembre 2026 générées par `scripts/capture-annecy-hydrography.mjs` avec `ANNECY_CAPTURE_PROFILE=profondeur`, `ANNECY_SMOKE_URL=http://127.0.0.1:3000` (profil développeur, Chromium headless + SwiftShader, données livrées).

Quatorze points de vue reproductibles : 380 m du lycée dans huit azimuts (tour complet, recherche de paroi synthétique), puis 800 m et 2 000 m dans trois azimuts (0°, 120°, 240°). Le hook `__vvFlyAt(distance, azimut)` place la caméra à 60 m au-dessus d'une altitude communale mesurée, regarde vers le lycée et fige l'heure. `capture.json` consigne le contexte WebGL réel (`VERSION`, `VENDOR`, `RENDERER`, `DEPTH_BITS`, near/far, disponibilité de `WEBGL_debug_renderer_info`) et, pour chaque point de vue, `stable` : majorité identique parmi trois images de la bande au sol espacées de 0,6 s (une bascule de LOD ponctuelle ne compte pas comme scintillement). Les quatorze observations sont `stable: true`, sans scintillement détecté.

L'anneau synthétique est masqué par défaut : la bascule F3 « Anneau » ne l'affiche que sur demande. La profondeur reste standard (pas de reverse-Z, pas de seconde passe), avec un plan proche à 0,5 m et un `polygonOffset` localisé sur les chaussées et trottoirs ; la décision est tracée dans `docs/adr/0004-profondeur.md`.
