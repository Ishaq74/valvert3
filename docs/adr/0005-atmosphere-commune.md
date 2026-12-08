# Atmosphère commune, silhouettes et lac

Décision acceptée le 8 décembre 2026 — Équipe Val Vert II.

## Contexte

L'audit du 6 décembre (§4/A06) constate une atmosphère scindée : le MNT proche utilise un `FogExp2` dont la couleur suit l'heure, tandis que le relief lointain porte `fog: false` et des couleurs de sommets figées, dont un terme de brume cuit dans les couleurs. Le loader publie dans `WorldData.fogDensity` la valeur source `0,0004` (`FOG_DENSITY_BASE` dans `fogDensity.ts`) ; appliquée telle quelle à toutes les couches, elle rendrait les montagnes à 12 km invisibles. Le manifeste des tuiles ne porte pas ce champ : la densité est un paramètre de rendu, pas une propriété des tuiles cuites. Le lac est un maillage statique à 447 m avec une jupe de rive, sans animation, mais la surface et la jupe sont coplanaires sur le bord.

## Considered Options

- **Deux passes avec brouillard séparé** : rejetée. Coût GPU supplémentaire non mesuré sur la Machine cible ; décision du spec de ne l'envisager qu'en dernier recours après profilage.
- **Conserver `fog: false` sur le lointain** : rejetée. C'est la couture de couleur constatée en A06.
- **Un seul `FogExp2`, couleur synchronisée et densité bornée** : retenue. Toutes les couches opaques, y compris le relief lointain, utilisent le même brouillard ; la densité reste liée à l'heure mais dans une plage qui préserve les crêtes mesurées.
- **Animation de l'eau (shader de vagues, réflexion temps réel)** : rejetée. Aucun gain demande par la spec ; le risque de scintillement et de coût GPU est supérieur au bénéfice.

## Décision

- Le matériau du relief lointain participe au brouillard de la scène. Les couleurs de sommets ne contiennent plus de terme de brume : elles décrivent la matière (vallée, roche, neige), pas l'atmosphère.
- La couleur du `FogExp2` et le fond de scène restent `atmo.horizonColor`, donc synchronisés avec l'heure et la saison pour **toutes** les couches. La densité effective est :
  `clamp((world.fogDensity ?? 0,0004) × 0,25 × clamp(haze / 0,0019, 0,4 ; 1,4) ; 0,00003 ; 0,00013)`.
  Le facteur 0,25 et les bornes sont publics (`FOG_DENSITY_SCALE`, `FOG_DENSITY_MIN`, `FOG_DENSITY_MAX` dans `WorldRenderer.ts`) ; `FOG_DENSITY_BASE` reste la valeur source, pas la densité rendue.
- Les silhouettes sont celles du MNT IGN réel, sans anneau synthétique visible. Aucun pic n'est décalé selon la caméra : le relief est ancré dans le repère communal, donc la parallaxe est réelle et vérifiable par déplacement latéral.
- La surface du lac et les rubans hydrographiques portent un `polygonOffset` borné (`-1/-1`) pour éviter le scintillement avec les jupes de rive. Le maillage reste statique, sans shader ni passe supplémentaire.

## Conséquences

- Aucune couture de couleur n'est introduite à la limite communale : la même couleur de brouillard s'applique au terrain, aux routes, au relief lointain, à l'eau et à la végétation.
- Les captures `artifacts/annecy-atmosphere/` couvrent 06:30, 13:00, 18:50 et 22:30 aux points de vue de référence, avec la teinte de brouillard et la densité consignées, plus un contrôle de parallaxe par déplacement latéral et un contrôle de stabilité du lac.
- La Machine cible reste la porte de livraison : si le budget d'image tombe sous le plancher, on réduit le contenu, jamais la fidélité des silhouettes par un décor recentré.

## Critères de réouverture

- Une mesure reproductible montre une couture de couleur persistante malgré le brouillard partagé ; ou
- les crêtes livrées ne correspondent plus aux quatre sommets de l'ADR-0003 ; ou
- le lac scintille encore après le biais appliqué, auquel cas un correctif géométrique de la jupe sera écrit dans un nouvel ADR.
