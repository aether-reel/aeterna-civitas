# AETERNA – Chronik der Menschheit

3D-Echtzeit-Strategie & Menschheitssimulation im Browser: Führe deinen Stamm von der Altsteinzeit (12.000 v. Chr.) bis ins Zeitalter der Aufklärung und vollende das Monument der Menschheit.

**Live spielen:** https://aether-reel.web.app/aeterna-civitas/  
**Showcase:** https://aether-reel.web.app/#showcase/aeterna-civitas

![AETERNA Poster](https://aether-reel.web.app/media/aeterna-civitas/poster.webp)

## Features

- **5 Epochen** mit sichtbarem Architektur-Aufstieg (Altsteinzeit → Jungsteinzeit → Bronzezeit → Eisenzeit → Aufklärung)
- **Lebendige Simulation:** benannte Siedler mit Nahrungsbedarf, Moral, Bevölkerungswachstum, Auto-Arbeit und Zivilisations-Fokus
- **10 Gebäude, 6 Einheitentypen, 12 Technologien**, Wildtiere, Marktplatz, Ereignis-Chronik
- **Diplomatie, Handel & Krieg** mit zwei KI-Reichen
- **WebGL2-Grafik:** Three.js mit HDR, ACES Tone Mapping, Bloom, Multi-Splat-Terrain, Beer-Lambert-Wasser, 16.000 Grashalme, Fog of War, Tag/Nacht-Zyklus
- **22 maßgeschneiderte `.glb`-Modelle**, vollständig prozedural per Headless-Blender-Pipeline erzeugt

## Steuerung

| Eingabe | Aktion |
| --- | --- |
| WASD / Pfeiltasten | Kamera bewegen |
| Mausrad | Zoom |
| Rechte Maustaste ziehen / Q & E | Karte drehen |
| Linksklick / Rahmen ziehen | Auswählen |
| Rechtsklick | Bewegen, Sammeln, Bauen, Jagen, Forschen, Angreifen |
| Leertaste | Zum Dorfzentrum |
| ESC | Bau-Modus abbrechen |

## Entwicklung

```bash
npm install
npm run dev          # Dev-Server auf http://localhost:8765
npm run build        # TypeScript-Check + Produktions-Build nach dist/
npm run gen:models   # Alle 22 .glb-Modelle via Blender neu erzeugen (Blender 5.3+ unter /Applications)
```

Für Hosting unter einem Unterpfad:

```bash
npx vite build --base=/aeterna-civitas/
```

## Projektstruktur

```
src/
  core/       Konfiguration, Typen, Mathe-Utilities
  data/       Epochen, Gebäude, Einheiten, Technologien
  sim/        WorldState, Terrain, Navigation (A*), SpatialGrid, KI
  graphics/   Szene, Terrain/Wasser-Shader, Instanced Renderer, Kamera, Partikel, GLB-Loader
  ui/         HUD, Minimap, SVG-Icons
  audio/      Prozedurale Web-Audio-Klangsynthese
scripts/      Headless-Blender-Pipeline (Python/BMesh) für alle GLB-Assets
public/models Generierte .glb-Modelle (buildings, characters, nature)
```

## Tech-Stack

TypeScript · Three.js · WebGL2 · GLSL · Vite · Blender 5.3 (Python/BMesh) · glTF/GLB · Web Audio API · Firebase Hosting
