# Panneau de bascules de diagnostic

Capture du 7 décembre 2026 du panneau F3 avec les bascules indépendantes : relief, anneau, frontières de tuiles, filaire des toits, couleurs de régions, eau, routes, végétation, collisions, NoData et LOD.

`scripts/capture-annecy-hydrography.mjs` avec `ANNECY_CAPTURE_PROFILE=debug` rejoue la capture. Les bascules ne modifient aucun fichier de données ; elles ne sont présentes que dans le profil développeur (`import.meta.env.DEV`), pas dans le build Release.
