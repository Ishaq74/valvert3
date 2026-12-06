# Plancher de jouabilité sur la machine cible

Le jeu doit rester jouable sur un Xeon E3 / Intel HD Graphics P3000 (32 Mo de VRAM dédiée). Le 6 décembre 2026, le plancher non négociable est révisé : **p95 ≤ 22,2 ms (45 FPS)** sur la **Machine cible**, mesuré avec le HUD intégré sur un parcours reproductible et corrigé. Le **Budget d'image** de 60 FPS reste l'objectif sur les autres machines ; le **Plancher machine cible** est la limite en dessous de laquelle la livraison est bloquée. Si la mesure dépasse 22,2 ms, on réduit réellement le contenu et la fidélité visuelle, jamais silencieusement la cible.

## Considered Options

- **60 FPS non négociable partout** (décision initiale de cet ADR, révisée le 6 décembre 2026) : rejeté, parce qu'aucune mesure reproductible sur la machine cible ne permet d'affirmer que c'est tenable avec 30 245 bâtiments et le relief lointain. Un objectif non mesurable conduirait à livrer un profil dégradé non déclaré.
- **45 FPS plancher sur la machine cible, 60 FPS objectif ailleurs** : retenu, parce que le seuil est mesurable (p95 ≤ 22,2 ms), préserve la jouabilité sur la cible et ne redéfinit pas le **Budget d'image**.
- **Fidélité visuelle d'abord, performance comme aspiration** : rejeté, car un jeu saccadé sur la machine cible n'est pas jouable.
- **Paliers fixes réglés à l'aveugle, sans mesure du Budget d'image** : rejeté, car on ne peut pas arbitrer ce qui doit céder sans temps-par-image mesuré.

## Consequences

- L'instrumentation temps-par-image précède tout réglage du rendu ; le protocole de `docs/benchmark.md` doit être corrigé (`?lod=lod1` ne pilote pas le monde Annecy ; le p95 du HUD est un intervalle `rAF`, pas un temps GPU).
- Les paliers de qualité sacrifient d'abord la résolution interne et les distances de streaming/LOD, jamais la géométrie ni la topographie de la ville réelle.
- Toute mesure au-dessus de 22,2 ms sur la machine cible bloque la livraison : c'est un arbitrage produit explicite, pas un changement de seuil implicite.
- Critères de réouverture : machine cible différente, ou mesure reproductible montrant que 60 FPS est tenable — dans ce cas, rétablir le plancher initial de cet ADR.
