# Profondeur standard et anneau masqué

Décision acceptée le 7 décembre 2026 — Équipe Val Vert II.

## Contexte

L'audit du 6 décembre (§4/A04–A06) constate un plan proche à 0,1 m pour un plan éloigné à 28 000 m (rapport 280 000:1), aucun biais de profondeur explicite, aucun `DEPTH_BITS` mesuré, et un anneau synthétique opaque à 380 m recentré sur le joueur à chaque image. Cet anneau n'a aucune parallaxe et se comporte comme un relief proche, distinct des vrais sommets du MNT IGN livré. Le relief réel est maintenant découpé en blocs avec couture communale (issue #24), ce qui rend l'anneau inutile dans le monde actif.

## Considered Options

- **Reverse-Z** : rejeté. Il exigerait une inversion du `depthFunc`, une matrice de projection adaptée et une validation sur la **Machine cible** (HD P3000) sans preuve que le pilote la gère ; decision explicite du spec de ne pas le présumer.
- **Rendu en deux passes (proche / lointain)** : rejeté en l'état. Le budget d'image n'a pas encore été mesuré ; une seconde passe est une évolution conditionnée aux mesures, pas la trajectoire de base.
- **Profondeur standard, plan proche prudent et biais localisé** : retenue. On garde `WebGLRenderer` par défaut (pas de `logarithmicDepthBuffer`), on éloigne le plan proche et on applique un `polygonOffset` minuscule uniquement aux matériaux coplanaires (chaussées, trottoirs).
- **Extension `WEBGL_debug_renderer_info` obligatoire** : rejetée. Elle reste optionnelle ; son absence donne `unmaskedVendor`/`unmaskedRenderer` à `null` et ne change ni le rendu ni la détection matérielle.

## Décision

- Le plan proche passe de **0,1 m à 0,5 m** (`NEAR_PLANE_M` dans `src/engine/WorldRenderer.ts`) ; le plan éloigné reste à **28 000 m**, valeur publiée dans le manifeste et cohérente avec l'emprise du MNT paysager.
- Aucun reverse-Z, aucun tampon logarithmique et aucun rendu en deux passes ne sont activés. Les chaussées et trottoirs portent `polygonOffset: true`, `polygonOffsetFactor: -1`, `polygonOffsetUnits: -1`.
- L'anneau synthétique est **masqué par défaut** dès que le relief lointain réel est présent. La bascule F3 « Anneau » reste disponible en profil développeur pour isoler sa contribution, mais elle ne l'active que sur demande explicite.
- Au démarrage, le contexte WebGL est consigné (`console.info('[vv-webgl]', …)` et callback `onContextInfo`) : `VERSION`, `VENDOR`, `RENDERER`, `DEPTH_BITS`, `near`, `far`, disponibilité de `WEBGL_debug_renderer_info` et valeurs non masquées quand l'extension existe. Le HUD F4 affiche near/far et `DEPTH_BITS`.

## Conséquences

- La résolution de profondeur réelle dépend du `DEPTH_BITS` effectivement mesuré ; elle n'est plus supposée. Les captures `artifacts/annecy-profondeur/` consignent le contexte et comparent deux images du canvas à 1,2 s d'intervalle pour détecter un scintillement.
- La Machine cible reste la porte de livraison : si `DEPTH_BITS` est inférieur à 24 ou si les captures à 800 m / 2 km scintillent, on réduit le contenu ou on réévalue la profondeur dans un nouvel ADR — on ne relâche pas le plancher.
- Aucune extension indisponible n'est utilisée sans repli testé : les champs non masqués sont `null` quand `WEBGL_debug_renderer_info` est absente.

## Critères de réouverture

- Une mesure sur la Machine cible montre que le `polygonOffset` choisi crée un décalage visible ; ou
- les captures à 800 m et 2 km montrent un scintillement persistant malgré le plan proche à 0,5 m ; ou
- une extension de profondeur est confirmée disponible sur la Machine cible et un benchmark justifie de changer de stratégie.
