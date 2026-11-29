# Monde unique, sans secteurs ni fusion

Les deux sources OBJ (vieille ville d'Annecy, Valvert/Loverchy à Seynod) sont des apports de données, pas deux mondes. Nous décidons que le jeu et le pipeline de sortie produisent **un seul monde continu** : aucun sélecteur de secteur, aucune étape de fusion, aucun ruban de rue artificiel ni masquage de couture. Les deux sources restent des matières premières et doivent être recalées dans un seul repère géographique réel ; leur géolocalisation manquante est recherchée d'abord dans les sources primaires, et si elle est introuvable on procède avec les données disponibles plutôt que de bloquer. Le décalage vertical de 24,65 m mesuré entre elles est une erreur de datum à corriger, pas un artifice à masquer.

## Considered Options

- **Conserver des secteurs séparés et un monde `merged` relié par la Rue de Loverchy** : rejeté, car le ruban est une rue inventée et le joueur ne doit voir qu'une carte.
- **Assembler les deux sources approximativement sans géoréférencement** : rejeté comme premier choix ; toléré seulement en dernier recours si la géolocalisation reste introuvable, et toujours sans ruban artificiel.

## Consequences

- Le jeu et le pipeline de sortie perdent tout concept de secteur : sélecteur `?sector=`, fichiers de secteurs générés, étape de merge et tests associés disparaissent.
- La géolocalisation manquante de la vieille ville est recherchée en premier ; en son absence, le monde unique est produit avec les données disponibles.
