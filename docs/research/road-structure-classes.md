# Classes structurelles des voies — mapping source

Le paquet `annecy-city.json` conserve le champ source BD TOPO `surfacePosition` (`position_par_rapport_au_sol`) sur les tronçons routiers. Le bake ne devine aucune classe : il traduit uniquement les valeurs présentes dans la source.

|   Valeur source | Classe de rendu | Conséquence géométrique                                                                         |
| --------------: | --------------- | ----------------------------------------------------------------------------------------------- |
| `0` (ou absent) | `ground`        | chaussée et trottoirs drapés sur le MNT communal                                                |
|             `1` | `bridge`        | tablier à altitude de deck, épaisseur, garde-corps et piles ancrées ; pas de drapage latéral    |
|            `-1` | `tunnel`        | chaussée interrompue sous la colline, portail vertical à chaque entrée ; pas de drapage latéral |
|             `2` | `upper-level`   | niveau supérieur décalé, tablier et garde-corps ; pas de drapage latéral                        |

## Justification et limite de preuve

Les valeurs sont celles du champ source `surfacePosition` tel que conservé par `scripts/fetch-annecy-bdtopo.mjs` (couche `BDTOPO_V3:troncon_hydrographique` pour l'hydrographie et `BDTOPO_V3:route` pour les voies ; le champ est extrait sans interprétation). Le rapprochement `1 → pont`, `-1 → tunnel`, `2 → niveau supérieur` est une **convention de rendu** cohérente avec le nom du champ et avec les définitions utilisées dans `docs/audit/corrections-exterieur.md` § « classes de structure ». Aucune table officielle BD TOPO 3.5 n'a pu être consultée parmi les sources disponibles lors de cette décision : ce mapping reste donc explicitement une hypothèse de travail, pas une validation documentaire. Les valeurs inconnues restent `ground` par défaut ; aucune classe n'est inventée à partir de la forme de la géométrie.

Critère de réouverture : obtenir la table officielle des codes `position_par_rapport_au_sol` (WFS BD TOPO 3.5) et confronter chaque ligne de ce tableau. Si elle diffère, mettre à jour cette table **et** `src/engine/roadSurface.mjs` : le bake et le graphe piéton importent la même fonction `roadSurfaceClass()` ; l'empreinte du générateur force alors un rebake.
