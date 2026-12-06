# Massifs et sommets autour d'Annecy / Seynod — géographie réelle pour l'horizon

**Réponse courte :** le bassin annécien est pris entre les **Bornes** à l'est/nord-est, les **Bauges** au sud-ouest, l'**Aravis** plus à l'est et le **Semnoz** au sud immédiat. Les sommets ci-dessous ont des coordonnées et altitudes vérifiables ; les azimuts et distances sont des valeurs **calculées** depuis l'ancre réelle du lycée, pas des mesures sur le terrain exporté.

Le service patrimoine de la Ville d'Annecy résume la situation : « À la limite entre les massifs des Bornes et des Bauges, le lac d'Annecy […] » et sa carte intitulée « Montagnes entourant le lac d'Annecy » nomme Bornes, Bauges, Mont Veyrier, Dents de Lanfon, Tournette, Semnoz, Roc des Bœufs, Taillefer, Arcalod, Parmelan ([Musées d'Annecy, *Le lac d'Annecy et sa géographie*][musees]). La TOP25 IGN 3431OT « Lac d'Annecy » confirme les mêmes repères : « Massif des Bauges, la Tournette, […] Crêt de Châtillon, Mont Veyrier, […] le Semnoz » ([IGN 3431OT][ign3431]).

## Sommets — altitudes mesurées, azimuts calculés depuis le lycée

**Ancre de calcul :** le lycée Gabriel Fauré, `storyPlaces.school` de `annecy-city.json`, **45,897406 N / 6,120247 E**. Nord = 0°, sens horaire.

| Sommet | Massif | Lat. / Long. (WGS84, [OSM]) | Altitude **mesurée / publiée** | Azimut **calculé** / distance **calculée** depuis le lycée |
|---|---|---|---|---|
| Crêt de Châtillon (**sommet du Semnoz**) | Semnoz, balcon sud-ouest du lac ([HST][hst-semnoz]) | 45,79718 N / 6,10462 E [OSM][o26862742] | 1 702 m ([HST][hst-semnoz]) | **186,2° / 11,21 km** |
| Mont Veyrier | Bornes, rive est ([IGN][ign3431]) | 45,90062 N / 6,18262 E [OSM][o26863770] | 1 291 m [OSM][o26863770] | **85,7° / 4,84 km** |
| La Tournette | Bornes / chaîne de la Tournette ([Musées][musees]) | 45,82709 N / 6,28615 E [OSM][o26863492] | 2 351 m ([HST][hst-tournette]) | **121,3° / 15,04 km** |
| Tête du Parmelan | **Bornes** ([HST][hst-parmelan]) | 45,94820 N / 6,23809 E [OSM][o4496849313] | 1 834 m [OSM][o4496849313] (1 832 m ([HST][hst-parmelan])) | **58,2° / 10,72 km** |
| Grand Bargy | Chaîne du Bargy, Bornes au sens large ([HST][hst-bargy]) | 46,01575 N / 6,49322 E [OSM][o2315867136] | 2 301 m [OSM][o2315867136] | **65,3° / 31,69 km** |
| Pointe Blanche | Chaîne du Bargy ([HST][hst-bargy]) | 45,99889 N / 6,46010 E [OSM][o1293388575] | 2 438 m [OSM][o1293388575] | **66,6° / 28,60 km** |
| Pointe Percée | **Aravis**, point culminant ([HST][hst-aravis]) | 45,95576 N / 6,55595 E [OSM][o26864345] | 2 750 m ([HST][hst-aravis] ; [IGN][ign-bornes]) | **78,9° / 34,32 km** |
| Pointe d'Arcalod | **Bauges** ([IGN][ign3432]) | 45,68171 N / 6,22814 E [OSM][o670535213] | 2 217 m [OSM][o670535213] | **160,7° / 25,40 km** |

### Ce qui est mesuré et ce qui est calculé

- **Mesuré / publié (colonnes « Lat. / Long. » et « Altitude ») :** nœuds OSM cités (coordonnées WGS84) et altitudes de TOP25 reprises par les sources citées. Les altitudes OSM sont arrondies au mètre ; les sources touristiques divergent de 2 à 8 m (Semnoz 1 699/1 702, Parmelan 1 832/1 834, Pointe Percée 2 742/2 750/2 752). Pour un horizon, un arrondi au ±5 m est raisonnable.
- **Calculé (dernière colonne) :** azimuts (degrés) et distances à vol d'oiseau (km) obtenus par **haversine sur sphère de rayon R = 6 371,008 8 km** (rayon moyen de WGS84), de l'ancre du lycée vers chaque nœud OSM. Formules : `azimut = atan2(sin Δλ · cos φ₂, cos φ₁ · sin φ₂ − sin φ₁ · cos φ₂ · cos Δλ)`, `distance = 2R · atan2(√a, √(1−a))` avec `a = sin²(Δφ/2) + cos φ₁ · cos φ₂ · sin²(Δλ/2)`. Les valeurs sont arrondies à 0,1° et 0,01 km dans le tableau ; le code (`src/engine/distantHorizon.ts`) conserve la précision complète.
- **Incertitude :** l'ancre est un point précis (~10 m), mais les coordonnées des sommets sont des nœuds OSM et les altitudes des TOP25 arrondies : ~±0,1° sur l'azimut et ~±0,05 km sur la distance, ±5 m sur l'altitude. **Ce ne sont pas des mesures IGN ni des azimuts relevés sur le terrain du jeu.** Les classements en « massif » suivent les sources citées ; les frontières entre Bornes, Bargy et Aravis sont conventionnelles et variables selon les auteurs — ne pas les durcir dans le code.
- **Anciennes valeurs (historique) :** le tableau précédent utilisait le centre approximatif 45,90 N / 6,13 E et donnait 190°/8,4 km (Semnoz), 89°/5,9 km (Veyrier), 124°/18,3 km (Tournette), etc. Ces distances n'étaient pas reproductibles depuis les coordonnées citées — notamment les 18,3 km de la Tournette, qui valent **15,04 km** depuis le lycée. Les valeurs récalculées ci-dessus remplacent ce jeu approximatif ; le diagnostic `docs/audit/corrections-exterieur.md` §3 (184°/83°/119°) restait une estimation grossière, non le résultat du calcul haversine.

## Conséquence pour le projet

Les OBJ `data_sources/valvert_loverchy/model.obj` et `data_sources/oldtown_annecy/model.obj` déclarent seulement « Units: millimetres, +Z up. » ([`model.obj:4`][obj]) et aucun axe nord, ni bbox pour la vieille ville ([géolocalisation, §Sources][geo]). Le repère local ne peut donc **pas** fournir d'azimut : il faut choisir explicitement un nord de scène et lui appliquer les azimuts du tableau. Seul Valvert porte une bbox lon/lat, documentée dans `world.json` / `miniskylines_sources.json`, mais elle ne donne pas d'orientation de maillage ([géolocalisation][geo]). Aucune de ces coordonnées ne doit être présentée comme une mesure géodésique du terrain exporté. Les azimuts calculés ci-dessus décrivent la géographie réelle autour du lycée ; ils ne disent rien de l'orientation ni de l'altimétrie du MNT `annecy-terrain.bin` livré, dont l'ancrage géodésique n'a jamais été mesuré (voir aussi `docs/audit/corrections-exterieur.md`).

[musees]: https://cms.musees.annecy.fr/fileadmin/mediatheque_musees/kiosque/DP_Le_lac_d%27Annecy_et_sa_g%C3%A9ographie.pdf
[ign3431]: https://boutique.ign.fr/cartes-de-randonnees-3431ot-lac-d-annecy-9782758552314-6.html
[ign3432]: https://boutique.ign.fr/cartes-de-randonnees-3432ot-massif-des-bauges-9782758552338-6.html
[ign-bornes]: https://boutique.ign.fr/massif-bornes-aravis-9782844662200.html
[hst-semnoz]: https://www.haute-savoie-tourisme.org/vues-aeriennes-360/cret-de-chatillon-sommet-du-semnoz-1702
[hst-tournette]: https://www.haute-savoie-tourisme.org/7734442-la-tournette-depuis-le-col-de-laulp
[hst-parmelan]: https://www.haute-savoie-tourisme.org/114359-le-parmelan
[hst-bargy]: https://www.haute-savoie-tourisme.org/842253-massif-du-bargy
[hst-aravis]: https://www.haute-savoie-tourisme.org/120483-la-chaine-des-aravis
[o26862742]: https://www.openstreetmap.org/node/26862742
[o26863770]: https://www.openstreetmap.org/node/26863770
[o26863492]: https://www.openstreetmap.org/node/26863492
[o4496849313]: https://www.openstreetmap.org/node/4496849313
[o2315867136]: https://www.openstreetmap.org/node/2315867136
[o1293388575]: https://www.openstreetmap.org/node/1293388575
[o26864345]: https://www.openstreetmap.org/node/26864345
[o670535213]: https://www.openstreetmap.org/node/670535213
[obj]: ../data_sources/valvert_loverchy/model.obj
[geo]: ./oldtown-georeferencing.md
