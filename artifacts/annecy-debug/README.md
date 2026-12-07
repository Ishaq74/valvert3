# Panneau de bascules de diagnostic

Capture du 7 décembre 2026 du panneau F3 avec les bascules indépendantes : relief, anneau, frontières de tuiles, filaire des toits, couleurs de régions, eau, routes, végétation, collisions, NoData et LOD.

`scripts/capture-annecy-hydrography.mjs` avec `ANNECY_CAPTURE_PROFILE=debug` et `ANNECY_SMOKE_URL=http://127.0.0.1:3000` rejoue la capture (profil développeur obligatoire : les outils sont absents du build Release). Une capture par bascule est jointe (`bascule-*.png`), en plus du panneau `01-panneau-bascules.png`. Les bascules ne modifient aucun fichier de données.
