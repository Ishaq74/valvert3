# Captures au sol du relief lointain

Captures du 7 décembre 2026 générées par `scripts/capture-annecy-hydrography.mjs` avec `ANNECY_CAPTURE_PROFILE=relief`, `ANNECY_SMOKE_URL=http://127.0.0.1:3000` (profil développeur, Chromium headless + SwiftShader, données livrées).

- `01-lycee-sol.png` : depuis l'ancre du lycée Gabriel Fauré.
- `02-bord-communal.png` : depuis le nœud piéton valide le plus éloigné du centre communal, regardant vers l'extérieur, là où la couture rejoint le relief lointain.
- `03-lac.png` : depuis le nœud piéton valide le plus proche du centre du lac, face au lac.

Avant correction, les vues de bord et de lac montraient un mur orange et une fente de ciel triangulaire : le ruban suivait le rectangle englobant, où le MNT communal est `NoData`, et retombait sur l'altitude du premier cellule lointain (865 m). Le ruban suit désormais le contour réel du masque communal : sommets à altitude mesurée, aucun repli, jonction au premier cellule lointain rendu. Les trois vues montrent une crête continue, sans fente de ciel ni paroi de bord.

Le rapport géométrique distingue l'écart brut de résolution (14,79 m max / 0,534 m moyen entre MNT 10 m et 100 m) du décalage systématique de datum (−0,017 m, médiane 0), qui valide l'absence de correction globale. Le bord communal est échantillonné au pas source de 10 m : l'écart de couture mesuré au milieu de chaque arête rendue contre la surface triangulée du MNT communal est de 0,000 m (`tests/far-relief.test.ts`). Le budget est de 109 108 triangles détaillés + 15 458 en LOD, avec culling par bloc et hystérésis. Aucune altitude du MNT lointain n'est remplacée par une valeur de repli : les cellules sans altitude sont exclues du maillage.
