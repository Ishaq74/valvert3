# Cartographie complète d’Annecy — chantier

## Emprise verrouillée

Le monde cible est la commune nouvelle d’Annecy, code INSEE **74010**. Elle regroupe les territoires historiques d’Annecy, Annecy-le-Vieux, Cran-Gevrier, Meythet, Pringy et Seynod. Surface de contrôle attendue : environ **66,94 km²**. Le monde de jeu existant est environ 1,3 km de côté ; il ne peut pas être simplement étiré pour couvrir la commune.

## Sources retenues et vérifiées

- **IGN BD TOPO V3 via Géoplateforme WFS**, édition 3.5. Le pipeline interroge notamment BDTOPO_V3:commune, batiment, troncon_de_route, voie_nommee, zone_de_vegetation, surface_hydrographique, troncon_hydrographique, zone_d_activite_ou_d_interet, commune_associee_ou_deleguee et la classe BDTOPO_V3:toponymie. Les lieux-dits non habités relèvent de BDTOPO_V3_DIFF:lieu_dit_non_habite.
- **IGN Géoplateforme — API de calcul altimétrique**, ressource ign_rge_alti_wld, utilisée pour produire une grille de terrain à partir de coordonnées échantillonnées.
- **Admin Express COG** comme référence indépendante à comparer avec la frontière BD TOPO avant validation finale.
- **OpenStreetMap** peut compléter les noms et détails absents, mais seulement après contrôle des droits et des obligations ODbL.

Références : [IGN BD TOPO — métadonnées et licences](https://geobretagne.fr/geonetwork/srv/api/records/IGNF_BD-TOPO), [Géoplateforme WFS](https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/diffusion/wfs/), [documentation API altimétrique](https://github.com/IGNF/cartes.gouv.fr-documentation/blob/main/content/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/calcul-altimetrique.md), [Admin Express COG](https://cartes.gouv.fr/aide/fr/partenaires/ign/generalites-ign/actualites/2026-05-admin-express-cog/), [INSEE — commune 74010](https://www.insee.fr/fr/metadonnees/geographie/commune/74010-annecy).

## Extraction des données vectorielles

Le script scripts/fetch-annecy-bdtopo.mjs :

1. interroge la classe COMMUNE de la BD TOPO avec le code INSEE 74010 ;
2. contrôle la superficie calculée en Lambert-93 (plage de sécurité 45–90 km², cible ~66,94 km²) ;
3. télécharge les classes WFS par pagination de 1 000 objets ;
4. interroge les couches dans la boîte englobante géographique de la commune, puis filtre les objets par intersection avec la limite communale (pas uniquement par inclusion des sommets) ;
5. reprojette le tout dans un repère local métrique commun (X vers l’est, Z vers le sud) ;
6. conserve les noms BAN et collaboratifs des voies, les largeurs/nombres de voies et attributs de circulation disponibles ;\n7. conserve les toponymes à partir de graphie_du_toponyme et les caractéristiques de nature/classe ;\n8. conserve les hauteurs, niveaux et altitudes de sol/toiture des bâtiments lorsqu’ils sont disponibles ;
7. prépare les labels de rues et de secteurs pour le panneau développeur ;
8. écrit public/data/annecy-city.json sans écraser world.json.

Commande : pnpm fetch:annecy.

Le paquet indique les compteurs d’objets candidats, retenus et rejetés hors limite. Les objets intersectant la frontière sont conservés dans leur géométrie source ; ils devront être masqués/clippés à la limite au moment du rendu.

## Terrain altimétrique

Le script scripts/fetch-annecy-terrain.mjs lit le paquet vectoriel et échantillonne la commune sur une grille régulière. Résolution par défaut : **10 m**, configurable avec ANNECY_TERRAIN_STEP_M (2 à 50 m).

Commande : pnpm fetch:annecy:terrain.

- Chaque point est converti du repère local vers WGS84, puis envoyé à l’API altimétrique IGN.
- Maximum 5 000 points par requête et cadence d’environ 4,5 requêtes/seconde, en-dessous de la limite documentée de 5 requêtes/seconde.
- Les points hors commune sont exclus par un masque ; les points sans altitude restent marqués -99999, sans interpolation inventée.
- Le résultat est écrit en binaire avec un manifeste adjacent : annecy-terrain.bin et annecy-terrain.json.
- Le manifeste garde l’identifiant de ressource, la résolution, le nombre de mesures valides et le ratio de couverture.

La grille de 10 m est une base de relief cohérente à l’échelle de la commune. Elle ne remplace pas un terrain haute résolution localisé près du joueur ; ce raffinement devra être tuilé et adapté au budget GPU. La référence verticale exacte doit être vérifiée dans les métadonnées de la ressource utilisée avant de fusionner le MNT avec d’autres modèles d’altitude.

Les détails sont streamés par tuiles de 500 m. Chaque manifeste de tuile référence les meshes locaux terrain, routes, trottoirs et bâtiments. La vue de contrôle 3D dispose en plus de meshes d’aperçu globaux : terrain décimé à 50 m, axes routiers, contours de bâtiments, limite communale, surfaces hydrographiques et zones végétalisées. Cela permet d’afficher l’ensemble de la commune avec quelques appels de rendu, puis de remplacer les zones proches par la géométrie détaillée.

## Contrat de données

annecy-city.json (schemaVersion: 2) expose :
- frame : EPSG:2154, origine projetée, unités et bornes métriques locales ;
- boundary : contour de la commune reprojeté ;
- features.roads et features.namedRoads : réseau viaire, classes, largeurs, noms ;
- features.buildings : empreintes et attributs de hauteur/usage disponibles ;
- features.vegetation, waterAreas, waterways, landmarks, localities, delegatedCommunes, toponyms ;
- labels.streets et labels.sectors : ancres locales pour l’overlay développeur.

annecy-terrain.bin commence par le magic VVTERRA1, suivi de la longueur et du JSON d’en-tête, du masque d’appartenance à la commune et des altitudes float32 row-major. Le manifeste JSON décrit les dimensions et le repère.

## Inspection en mode développeur

Le panneau développeur comporte « Inspecter la carte complète d’Annecy » et deux présentations :

- **Plan 2D** : contour administratif, routes, eau, végétation, grille métrique et couches indépendantes de noms de rues / secteurs.
- **Vue 3D** : relief communal global simplifié à 50 m, réseau routier et contours de bâtiments globalement regroupés, limite administrative, labels 3D géoréférencés. Les meshes détaillés terrain/routes/trottoirs/bâtiments des tuiles de 500 m sont chargés autour du point visé par la caméra et libérés quand on s’en éloigne.

La vue 3D utilise OrbitControls (orbite, zoom, déplacement). Les sprites de rue/secteur sont positionnés avec l’altitude du MNT, et les deux couches de labels sont activables indépendamment. Les données cartographiques et binaires sont locales et ignorées par git ; exécuter les trois commandes de génération après checkout de la branche pour obtenir les vues complètes.

## Automatisation

Le workflow Annecy cartography data extraction lance les deux commandes sur la branche de cartographie, contrôle que les routes et bâtiments existent, vérifie la superficie et exige au moins 95 % de couverture altimétrique. Les paquets sont conservés comme artefact GitHub de courte durée ; les données massives ne sont pas ajoutées directement au dépôt source.

## Étapes d’intégration moteur

La branche ne bascule pas encore le jeu sur ces données. Le moteur actuel attend un petit monde local avec heightmap et assets baked existants ; le nouveau repère doit être introduit comme une migration coordonnée.

1. Contrôler l’extraction sur la commune entière : compteurs, doublons, géométries invalides, trous, couverture altimétrique et comparaison Admin Express.
2. Transformer la grille MNT en tuiles terrain multi-LOD avec normales calculées, limites propres et chargement spatial.
3. Construire les rubans de route à partir des polylignes réelles et de largeur, segmenter les classes de route, assembler les intersections et ajouter trottoirs / passages piétons quand les sources le permettent.
4. Extruder chaque empreinte de bâtiment indépendamment, avec altitude de base ; la hauteur est calculée depuis z_max_toit - z_min_sol lorsqu'ils sont disponibles, puis depuis l'attribut hauteur ou le nombre d'étages. Les hauteurs reconstruites sont marquées estimées et ne sont pas confondues avec les mesures ; ne pas fusionner arbitrairement les îlots en boîtes.
5. Migrer bounds, collisions, streaming, minimap, spawn, portes, NPC, pathfinding et sauvegardes vers EPSG:2154 local.
6. Brancher les couches développeur : noms des rues, secteurs/toponymes, limites administratives, identifiants source, classes de route et diagnostic de terrain.
7. Capturer des vues aériennes et au niveau de la rue dans les six secteurs, puis mesurer les FPS sur le matériel cible.

## Critères d’acceptation

- La couverture vectorielle correspond à toute la commune et non à une simple boîte rectangulaire.
- Les couches obligatoires routes et bâtiments ne sont pas vides ; tous les offsets de pagination sont lus.
- Les intersections de routes sont raccordées et les voies restent à leur largeur source raisonnablement disponible.
- Les bâtiments ont chacun une empreinte distincte et ne flottent pas / ne sont pas enterrés.
- Les labels rues et secteurs sont activables indépendamment et restent lisibles sans encombrer le mode normal.
- Pas de déplacement hors commune, de couture terrain, de route flottante ou de chargement massif hors champ.
- CI, contrôles qualité de données, captures et benchmark GPU sont verts.

## Limites actuelles

- La disponibilité complète des classes et de l’altimétrie doit être mesurée par une extraction réelle ; le code seul ne prouve pas la couverture.
- Le filtrage d’intersection utilise un échantillonnage des segments ; le clipping précis de chaque objet viendra avec le tuilage.
- Les labels existent en 2D et en sprites 3D dans l’inspecteur du mode développeur. Ils ne sont pas encore des panneaux intégrés à la scène narrative existante : celle-ci conserve volontairement l’ancien repère de Seynod tant que les ancres de départ, d’interaction et de PNJ n’ont pas été recalées sur des données vérifiées.
- La géométrie est projetée métriquement mais reste une représentation de données, pas encore les meshes optimisés finaux.
- Le monde jouable world.json reste inchangé tant que terrain, routes, bâtiments et gameplay ne sont pas validés ensemble.
