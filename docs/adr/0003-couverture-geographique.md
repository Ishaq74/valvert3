# Couverture géographique de l'horizon : quatre sommets proches

Décision acceptée le 6 décembre 2026 — Équipe Val Vert II.

## Contexte

Le paysage vérifiable autour d'Annecy compte huit sommets documentés dans `docs/research/annecy-massifs.md` (altitudes publiées, azimuts et distances calculés depuis l'ancre réelle du lycée Gabriel Fauré). Le MNT paysager livré `public/data/annecy-far-terrain.{bin,json}` (`VVTERRA1`, pas de 100 m, marge de 12 km au-delà de la commune, 359 × 407 cellules) couvre quatre de ces huit sommets : Semnoz, Veyrier, Tournette et Parmelan. Grand Bargy, Pointe Blanche, Pointe Percée et Arcalod sont à 25–34 km, hors de cette emprise. L'audit du 6 décembre (§3/B09, §8.6) écarte l'hypothèse d'une couverture des huit sommets dans les données livrées et demande une décision produit explicite avant de figer le relief lointain.

## Considered Options

- **Option A — quatre sommets proches dans l'emprise livrée** : retenue pour la version démontrable. Aucune altitude ni aucun sommet hors emprise n'est inventé ; l'emprise, la marge et le plan de coupe sont publics et vérifiables dans le manifeste.
- **Option B — huit sommets avec une couronne de relief 250–500 m** : différée. Elle exige un nouveau MNT lointain, un découpage en blocs avec LOD et une mesure sur la **Machine cible** avant de pouvoir promettre 34 km de parallaxe sans dégrader le Budget d'image.
- **Conserver l'anneau synthétique recentré comme horizon** : rejeté. Il n'a pas de parallaxe et masque la différence entre sommets mesurés et décor peint (audit §4/A05).

## Décision

La promesse géographique de la version démontrable porte sur **quatre sommets proches**, explicitement :

| Sommet                               | Massif | Altitude publiée | Azimut depuis le lycée | Distance depuis le lycée |
| ------------------------------------ | ------ | ---------------: | ---------------------: | -----------------------: |
| Crêt de Châtillon (sommet du Semnoz) | Semnoz |          1 702 m |                 186,2° |                 11,21 km |
| Mont Veyrier                         | Bornes |          1 291 m |                  85,7° |                  4,84 km |
| La Tournette                         | Bornes |          2 351 m |                 121,3° |                 15,04 km |
| Tête du Parmelan                     | Bornes |          1 834 m |                  58,2° |                 10,72 km |

Grand Bargy (31,69 km), Pointe Blanche (28,60 km), Pointe Percée (34,32 km) et Pointe d'Arcalod (25,40 km) restent **hors promesse** pour cette version ; ils ne sont pas rendus comme silhouettes mesurées. L'emprise publiée est celle du MNT paysager livré : `grid.bounds` X ∈ [−17 880,2 ; 17 880,2] m, Z ∈ [−20 287 ; 20 287] m dans le repère local EPSG:2154, pas de 100 m, marge de 12 km au-delà de la commune (les coins de la grille 359 × 407 atteignent ±17 900 m et ±20 300 m). Le plan de coupe est `farPlane = 28 000 m`, cohérent avec cette emprise.

## Conséquences

- Le manifeste des tuiles porte `geographicCoverage` : sommets attendus, sommets différés, emprise, marge et far plane. Toute modification de ces valeurs force un rebake via l'empreinte du générateur.
- Le relief lointain réel reste la seule source d'altitude des silhouettes ; l'anneau synthétique doit être masqué dès que ce relief est chargé (issue #27). Le recouvrement communal, la couture et le LOD du MNT 100 m restent des correctifs distincts (issue #24).
- Les captures de référence sont prises depuis l'ancre du lycée (preset F3 « Lycée · vue ADR-0003 »), à l'heure de la promesse (13:00), et référencées dans `geographicCoverage.captureReference` du manifeste ; elles ne montrent pas les quatre sommets lointains.
- Aucune altitude, largeur ni provenance n'est fabriquée pour les sommets hors emprise.

## Critères de réouverture

- Une mesure reproductible sur la **Machine cible** montre que la couronne 250–500 m tient le Budget d'image sans réduire la fidélité de la commune ; ou
- un nouveau MNT IGN couvrant 25–34 km est livré avec sa provenance, son datum vertical et son emprise ; ou
- une évolution produit demande explicitement les quatre sommets lointains dans le Champ de vision.

Dans ces cas, rédiger un nouvel ADR plutôt que modifier silencieusement celui-ci.
