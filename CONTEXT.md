# Panorama Streetviewer — Context

Glossary for the 360° panorama viewer. Engineering skills use these terms
verbatim; avoid synonyms listed as _avoid_.

## Language

**Panorama**:
A single equirectangular 360° image anchored at one geographic position.
Avoid: photo, image (too generic when a Panorama is meant).

**Project**:
The whole collection of Panoramas plus their Connections, stored in one
SQLite database file (`.sqlite`/`.db`). Exportable as a ZIP package.
Avoid: database (the file is the Project; SQLite is the storage engine).

**Connection**:
A navigable edge from one Panorama to another. Connections are either
**Auto** (computed from distance + bearing) or **Manual** (user-created,
bidirectional). Avoid: link, edge (use Connection in UI copy).

**Heading**:
The compass direction (degrees, 0–360) a Panorama's imagery is oriented to,
from EXIF `GPSImgDirection` or set manually from the current view.

**Bearing**:
The initial compass direction from one Panorama to another, in degrees.

**Tour**:
A guided sequence of Panoramas along the shortest path (Dijkstra) between a
start Panorama and a destination; the user advances step by step.

**Viewer mode / Admin mode**:
The read/explore surface (`/`) versus the editing surface (`/admin`) where
images can be imported, Panoramas added, and Connections created.

**Street name**:
The human-readable address for a Panorama from reverse geocoding
(Nominatim), shown in the info panel. Avoid: address (the formatted label
is a Street name).

## Domain rules

- Auto-connections: a Panorama always connects to its closest neighbour
  within 50 m; further neighbours only when their bearing differs by at
  least 90° from every existing connection.
- Tours follow Connections only; if no path exists, no tour starts.
- A Panorama with no Connections is still viewable (from the map).
- Imports without EXIF GPS land at the default centre (39.76, -84.19) with
  ±22 m jitter, so they still auto-connect (legacy jitter was ±550 m,
  which silently produced connection-less panoramas).
