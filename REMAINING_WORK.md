# Valvert3 — reste à faire

Dernière mise à jour : 2 décembre 2026 (après les commits `dedc38d` et `4f8e1c2`).
Mesures faites sous Chromium headless + SwiftShader (rendu logiciel, sans GPU), 1280×800.

## Déjà corrigé

### `dedc38d` — rendu sans GPU

- **Altitude du ciel** : le dôme suit la hauteur de la caméra (~450 m) et est peint en premier (`renderOrder -1000`, `depthTest: false`). Avant, il n'affichait que le zénith (bleu nuit uni) et masquait le relief au-delà de ~170 m.
- **Maillage global basse résolution** (overview 50 m) : il ne recouvre plus routes et trottoirs (décalage provisoire de -4 m, remplacé dans `4f8e1c2`).
- **Textures de façade** : UV monde + couleurs de sommet générés au chargement des tuiles ; façades à fenêtres, toits, grain sur terrain/routes/trottoirs ; `MeshLambertMaterial`.
- **Brouillard** : densité 0.0004 (0.00008 revenait à le désactiver).
- **Plafond de résolution** : rendu logiciel 1.0 DPR (plancher 0.85), iGPU 0.85 au lieu de 0.7.
- **Culling des arbres** : LOD par compactage de `InstancedMesh.count` (avant, 7000 × 2 instances à échelle 0 traitées à chaque image).
- Résultat : 350–372 ms/image à 0.7 DPR → 299–327 ms à 1.0 DPR ; 874k → 562k triangles.

### `4f8e1c2` — deuxième lot

- Le maillage global et ses lignes routes/bâtiments sont masqués (discard via texture-masque) sous les tuiles détaillées chargées ; le hack -4 m est supprimé.
- Le plancher du rayon de streaming passe de 320 m à 100 m : les paliers de qualité agissent (plancher 280 m conservé en rendu logiciel).
- Contrôleur de qualité : les compteurs d'hystérésis étaient perdus à chaque fenêtre, le palier restait bloqué à 0. Il atteint maintenant le palier 4.
- La « courbe noire flottante » était le modèle du protagoniste, coupé par le plan proche au démarrage du vol libre : il est masqué quand la caméra est dedans.
- Sortie du shader du ciel convertie en sRGB (`colorspace_fragment`).

## Reste à faire, par priorité

1. **Arbres manquants : bug de code, pas de données.** `treeMeshes()` (`annecyWorldLoader.ts`) ajoute d'abord les 7447 arbres OSM puis s'arrête à la limite codée en dur de 7000 (la constante `MAX_TREES` est déclarée mais pas utilisée). Conséquences : 447 arbres OSM perdus, dont 91 des 109 arbres situés à moins de 200 m du point de départ (le lycée), et **aucun** arbre échantillonné dans les forêts/bois IGN. Correctif proposé : utiliser `MAX_TREES`, le monter (~16–20k, coût faible depuis le compactage : imposteurs = 1 quad par arbre), et/ou prioriser par distance aux ancres du récit. À vérifier en perf CPU.
2. **Pelouse vide au départ** : Karim apparaît devant la porte du lycée, dos au bâtiment (`startYaw = schoolDoor.exitYaw + π`) et face à la cour/pelouse du campus. Le lycée est bien derrière lui. La pelouse vide vient surtout du point 1 (arbres coupés). Option narrative : orienter la vue de départ vers la rue ou le bâtiment.
3. **Raccords au bord des tuiles détaillées** : le maillage global (50 m) et le terrain détaillé (10 m) ne coïncident pas exactement entre les points de grille. Des fentes de ciel peuvent apparaître à la frontière tuile chargée / non chargée (vers 300 m et plus, atténuées par le brouillard). Correctif : jupes verticales sur les bords des tuiles, ou interpolation de l'overview sur la même grille.
4. **Fluidité sans GPU** : environ 3–4 images/s en SwiftShader. Pistes mesurées ou à mesurer :
   - le ciel plein écran (shader nuages) coûte environ 100 ms/image en logiciel : version low-cost (dégradé simple ou texture précalculée) quand `softwareRenderer` ;
   - ~2000 petits groupes (mobilier, bancs, lampadaires) dans `exteriorGroup` : fusionner ou instancier ;
   - le maillage de végétation overview (176k triangles) et les lignes overview sont dessinés en entier : découper en tuiles pour le frustum culling ;
   - envisager un mode « sans GPU » explicite (paramètre de confort) plutôt que la seule détection par chaîne de renderer.
5. **Détection GPU fragile** (cf. `docs/audit/audit-integral.md` §8) : dépend de `WEBGL_debug_renderer_info`. Sans l'extension, ni le rendu logiciel ni les iGPU ne sont détectés. Ajouter un repli (renderer non masqué, mini-benchmark au démarrage).
6. **Contrôleur de qualité en rendu logiciel** : il descend toujours au palier 4 (le budget de 16,7 ms est inatteignable). En logiciel, le DPR (plancher 0.85) et le rayon (plancher 280 m) sont protégés, mais la distance LOD des arbres tombe à 24 m. Envisager un budget adapté (p. ex. 100 ms) ou geler les paliers.
7. **Texture du terrain** : grain uniforme. Varier selon la pente/l'altitude ou la végétation IGN (herbe, forêt, minéral), avec des couleurs de sommet bon marché.
8. **Bâtiments** : une seule texture de façade et une couleur de toit pour tout Annecy. Varier par usage BD TOPO (résidentiel, industriel, scolaire), hauteur et toit en pente. L'ancien `surveyLoader` avait des enduits et des toits qui ne sont pas réutilisés.
9. **Antialiasing** : désactivé hors preset `high` ; les bords en escalier restent visibles à 0.85 DPR. Un FXAA léger est possible, mais coûte en rendu logiciel (à mesurer).
10. **Smoke test CI** : ajouter une capture du point de départ avec un seuil sur la couleur du ciel et la présence de bâtiments, pour éviter une régression du type « ciel bleu nuit uni ».
11. ~~**Docs** : `AGENTS.md` décrit encore `world.json`/`surveyLoader` comme chargement principal.~~ ✅ Corrigé le 4 déc. 2026 : `AGENTS.md` et `README.md` décrivent le monde Annecy comme monde actif et les données comme versionnées. Le cahier de corrections géographiques est dans `docs/audit/corrections-exterieur.md`.

## Captures de référence (machine de dev, hors dépôt)

`/workspace/polbotweb/screenshots-valvert/` : `before-*`, `after-*`, `after-dpr1-*`, `step2-before-*`, `step2-final-*`.
