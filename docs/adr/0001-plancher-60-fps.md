# Plancher 60 FPS sur la machine cible

Le jeu doit rester jouable sur un Xeon E3 / Intel HD Graphics P3000 (32 Mo de VRAM dédiée). Nous décidons que 60 FPS — mesurés en p95 du temps par image sur la **Machine cible**, avec un HUD intégré sur un parcours de benchmark reproductible — sont un plancher non négociable. La **Vraisemblance visuelle** s'adapte par paliers de qualité ; la **Fidélité de reconstitution** cède en dernier.

## Considered Options

- **Fidélité visuelle d'abord, 60 FPS comme aspiration** : rejeté, car un jeu saccadé sur la machine cible n'est pas jouable.
- **Paliers fixes réglés à l'aveugle, sans mesure du Budget d'image** : rejeté, car on ne peut pas arbitrer ce qui doit céder sans temps-par-image mesuré.

## Consequences

- L'instrumentation temps-par-image précède tout réglage du rendu.
- Des paliers de qualité doivent exister et sacrifier d'abord la résolution interne et les distances de streaming/LOD, jamais la géométrie ni la topographie de la ville réelle.
