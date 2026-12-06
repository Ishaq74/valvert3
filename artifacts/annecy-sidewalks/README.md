# Trottoirs en pente — avant / après

Point de vue reproductible : preset F3 « Vue aérienne » (18:50, depuis le point de départ), build de production, Chromium headless + SwiftShader, données BD TOPO livrées.

- **Avant** : `../annecy-hydrographie/01-vue-aerienne-cours-deau.png`, capture du 6 décembre avant le correctif, avec les trottoirs drapés sur l'altitude de l'axe routier.
- **Après** : `01-vue-aerienne-cours-deau.png` et `capture.json` dans ce dossier, après le rebake des bords intérieur/extérieur.

Les métriques correspondantes sont dans `artifacts/annecy-geometry-report.json` : `sidewalkBuriedRatio = 0`, `sidewalkP99DiffM = 0,18 m` (limite 0,35 m). Les ponts et niveaux supérieurs restent sur leur tablier et ne participent pas à ces métriques (`groundVertices` dans l'en-tête des tuiles de trottoir).
