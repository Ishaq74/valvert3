# Val Vert II

Val Vert II est une reconstitution jouable d'Annecy/Seynod : un seul monde continu, habité par une narration en français. Ce glossaire fixe le sens des termes avec lesquels on décide de la fidélité et de la qualité d'exécution.

## Fidélité

**Fidélité de reconstitution** :
La correspondance entre le **Monde unique** et l'Annecy/Seynod réels : topographie, géométrie et façades. C'est la priorité quand le **Budget d'image** se resserre.
_Avoid_: ultra réalisme, photoréalisme, réalisme graphique

**Vraisemblance d'ambiance** :
La sensation de ville réelle produite par le son, la narration et la densité urbaine, indépendamment du détail visuel.
_Avoid_: immersion, feeling

**Vraisemblance visuelle** :
La crédibilité des matériaux, de la lumière et des textures dans le **Monde unique** ; elle s'adapte au **Budget d'image**.
_Avoid_: photoréalisme, haute définition, qualité graphique

## Qualité d'exécution

**Machine cible** :
Le poste Xeon E3 / Intel HD Graphics P3000 sur lequel le **Budget d'image** doit être tenu ; c'est la référence des mesures, pas le poste de développement.
_Avoid_: PC de dev, machine de test

**Budget d'image** :
Le temps maximum alloué à une image sur la **Machine cible** pour tenir 60 FPS, évalué sur la queue des images les plus lentes plutôt que sur la moyenne.
_Avoid_: FPS, performances

**Plancher machine cible** :
La limite en dessous de laquelle le jeu cesse d'être jouable sur la **Machine cible** : p95 ≤ 22,2 ms (45 FPS), mesuré comme le **Budget d'image**. Le **Budget d'image** de 60 FPS reste l'objectif sur les autres machines ; ce plancher ne le redéfinit pas.
_Avoid_: FPS minimum, mode dégradé, profil de performances

**Stabilité de frame time** :
L'absence de saccade perceptible : l'image suit le **Budget d'image** de façon régulière, pas seulement en moyenne.
_Avoid_: fluidité ressentie, FPS moyen

**Robustesse** :
La propriété du jeu de ne jamais provoquer de crash bloquant, de ne jamais produire de sauvegarde invalide et de rejouer la narration à l'identique après rechargement.
_Avoid_: stabilité, fiabilité (trop génériques)

## Monde

**Monde unique** :
L'unique carte continue sur laquelle se déroule tout le jeu. Les données d'Annecy et de Seynod y sont des apports qui se complètent, jamais des mondes distincts.
_Avoid_: secteur, monde fusionné, merged
