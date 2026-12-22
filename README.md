# La Pensine

Hub 3D des souvenirs : une crypte gothique modélisée et éclairée dans Blender, rendue en temps réel avec Three.js.

## Lancer en local

    python3 -m http.server 8000
    # puis http://localhost:8000

Il faut un serveur : ouvrir `index.html` par double-clic ne suffit plus, car la page charge des modèles et des textures. Aucune compilation n'est nécessaire pour modifier la page ou ajouter un souvenir (liste `MEMORIES_INLINE` dans `index.html`).

## Où est quoi

| Fichier | Rôle |
| --- | --- |
| `index.html` | souvenirs, interface, caméra, interactions |
| `assets/pensine-world.js` | crypte, lumière, reflets, brume, cierges, post-traitement (réglages en tête : `LIGHT`) |
| `assets/pensine-shaders.js` | liquide, filaments, sphères de verre |
| `assets/pensine/` | `pensine.glb` (Draco + KTX2), lightmaps, HDRI de la crypte |
| `assets/vendor/` | three.js 0.187 et postprocessing 6.39.6, plus les décodeurs |
| `tools/blender/` | script Blender qui fabrique tous les assets |
| `tools/web/` | compression des textures et paquet JavaScript |

## Refabriquer les assets

    python3.13 -m venv .venv && .venv/bin/pip install bpy==5.3.1 numba scipy pillow
    .venv/bin/python tools/blender/build_pensine.py tex bake env export
    cd tools/web && npm install --legacy-peer-deps && npm run vendor && npm run encode

Pour un brouillon rapide : `PENSINE_Q=0.5 PENSINE_LQ=0.5 PENSINE_SPP=0.3`. L'étape `preview` produit un rendu Cycles de contrôle.

`pensine.glb` contient un seul secteur de chaque élément : la page le répète en cercle (bassin × 3, sol et travées × 12).

## Les ambiances

`index.html` s'ouvre sur **Les Eaux primordiales** (`<html data-jet="2">`). Les autres restent accessibles par l'adresse :

- `?jet=1` : L'Empyrée, la crypte en ruine ouverte sur une rose céleste.
- `?jet=0` : la crypte d'origine.

Palettes, cadrages et ciels sont dans `assets/pensine-visions.js`. Les filaments qui tentent de s'échapper du liquide sont dans `fugitives()` (`assets/pensine-shaders.js`). Les murs (`crypte.glb`, `crypte.hdr`, `bay_light.ktx2`) ne sont téléchargés que pour les deux autres ambiances.
