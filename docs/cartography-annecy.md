# Cartographie complète d’Annecy — chantier

## Emprise verrouillée

Le monde cible est la commune nouvelle d’Annecy, code INSEE **74010**. Elle comprend les territoires des six anciennes communes déléguées : Annecy, Annecy-le-Vieux, Cran-Gevrier, Meythet, Pringy et Seynod. La superficie de référence publiée dans le rapport de présentation du PLU est d’environ **66,94 km²**. Cette emprise est sensiblement plus grande que le monde actuel (environ 1,3 km de côté).

## Sources cartographiques retenues

- **IGN BD TOPO V3 via Géoplateforme WFS** : routes, bâtiments, végétation, hydrographie, lieux nommés, zones d’activité et anciennes communes déléguées.
- **Admin Express COG 2026** : source de contrôle indépendante pour le contour administratif et le code officiel géographique.
- **OpenStreetMap** : source complémentaire à intégrer ensuite pour les noms et détails urbains qui ne seraient pas présents dans BD TOPO. Toute donnée OSM publiée doit conserver son attribution et faire l’objet d’une vérification ODbL.

Références : [IGN — BD TOPO](https://geoservices.ign.fr/bdtopo), [Géoplateforme WFS](https://data.geopf.fr/wfs/ows), [Admin Express COG 2026](https://cartes.gouv.fr/aide/fr/partenaires/ign/generalites-ign/actualites/2026-05-admin-express-cog/), [INSEE — commune 74010](https://www.insee.fr/fr/metadonnees/geographie/commune/74010-annecy).

## Première brique livrée dans cette branche

Le script `scripts/fetch-annecy-bdtopo.mjs` :

1. récupère la géométrie officielle de la commune par son code INSEE ;
2. contrôle que l’aire est plausible (45 à 90 km², autour de 66,94 km² attendu) ;
3. télécharge les couches BD TOPO par pagination WFS, avec délai maximal, reprise sur erreur et plafond de sécurité ;
4. filtre les objets qui intersectent la limite communale ;
5. reprojette les géométries en **RGF93 / Lambert-93 (EPSG:2154)**, puis dans un repère local métrique commun (X est-ouest, Z nord-sud) ;
6. produit les données de bâtiments, routes, eau, végétation, lieux et labels de rues/secteurs ;
7. écrit `public/data/annecy-city.json` sans écraser `world.json`.

Exécution : `pnpm fetch:annecy`.

Le fichier généré est volontairement un artefact local non commité automatiquement : son volume, les limites de réutilisation et la qualité géométrique doivent être inspectés avant inclusion dans le dépôt.

## Contrat de données

`schemaVersion: 1` expose :
- `frame` : EPSG:2154, origine projetée, unités et bornes métriques locales ;
- `boundary` : contour exact de la commune reprojeté ;
- `features.roads` et `features.namedRoads` : réseau viaire et géométries nommées ;
- `features.buildings` : emprises et attributs de hauteur/usage disponibles ;
- `features.vegetation`, `waterAreas`, `waterways`, `places`, `landmarks`, `localities`, `delegatedCommunes` ;
- `labels.streets` et `labels.sectors` : ancres locales destinées au futur overlay développeur ;
- `source` : provenance, date d’extraction, couches et nombres d’objets.

## Étapes d’intégration suivantes

Cette branche n’agrandit pas encore le monde jouable. Le moteur actuel est construit autour d’un carré de 1,3 km, d’un heightmap grossier et de deux maillages Mini Skyline assemblés sans géoréférencement commun fiable. Il serait incorrect de placer ces maillages arbitrairement sur une nouvelle carte Lambert-93.

L’intégration doit donc se faire dans cet ordre :

1. **Valider l’extraction** : comparer le contour au référentiel Admin Express COG, contrôler les compteurs, les géométries invalides, les trous, doublons et couches manquantes.
2. **Construire le terrain** : récupérer un MNT/altimétrie IGN sur l’emprise, échantillonner à une résolution adaptée et calculer un maillage tuilé.
3. **Construire la ville** : routes en rubans 3D selon la largeur et la classe, carrefours raccordés, trottoirs, emprises bâties individuelles, eau, espaces verts et mobilier ; toutes les hauteurs doivent être drapées sur le même terrain.
4. **Basculer le repère du moteur** : remplacer les dimensions fixes de `world.json`, les limites de déplacement, les collisions, le streaming, le spawn, les portes et les sauvegardes par des coordonnées géographiques converties dans le même repère.
5. **Overlay dev** : commandes indépendantes pour afficher/masquer noms de rues, secteurs/lieux-dits, identifiants de features, limites communales, classes de routes et points de géométrie. Les labels doivent être orientés selon la rue, filtrés par distance/LOD et jamais actifs en mode normal.
6. **Validation visuelle** : captures aériennes et au niveau de la rue dans les six secteurs, puis benchmark GPU. Ne pas fusionner le basculement du monde avant cette validation.

## Critères d’acceptation

- Le contour jouable et les six anciennes communes sont dans le même repère métrique.
- Toutes les routes principales et secondaires de BD TOPO dans la limite sont récupérées, sans page WFS manquante.
- Les rues ont une largeur issue des attributs disponibles, et les intersections sont topologiquement connectées.
- Les bâtiments ont chacun une empreinte distincte ; hauteur et usage utilisent les attributs de source quand disponibles.
- Les labels de rues et de secteurs peuvent être activés séparément dans le panneau développeur.
- Pas de déplacement hors limite, pas de coutures visibles de terrain, routes flottantes ou bâtiments enterrés.
- CI, tests, validation des données et benchmark de performance sont verts.

## Limites connues de cette première brique

- Le service WFS est distant et peut limiter son débit ou ses fonctionnalités de pagination.
- La géométrie des objets récupérés est filtrée par intersection échantillonnée ; le découpage précis de chaque segment sur la frontière sera finalisé pendant l’étape de tuilage.
- L’export des couches ne garantit pas à lui seul un terrain 3D : le MNT doit être extrait séparément.
- Les labels préparés ne sont pas encore rendus dans le jeu ; l’overlay développeur sera implémenté lors de la bascule du nouveau repère.
- Le script doit être exécuté et son résultat inspecté sur une machine disposant d’un accès réseau avant de valider la couverture et le volume réel.
