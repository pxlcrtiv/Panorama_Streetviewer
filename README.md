# Streetviewer

## Next.js rewrite (in progress)

This repository is being rewritten as a production **Next.js (App Router) +
TypeScript** application — see the [rewrite epic #2](https://github.com/pxlcrtiv/Panorama_Streetviewer/issues/2).
The legacy static files (`index.html`, `admin.html`, `viewer.js`, …) remain
in the repo until the rewrite reaches parity (final ticket), but all new
work happens in `src/`.

Run the new app locally (Node ≥ 20.9):

```bash
npm install
npm run dev        # http://localhost:3000  (GET /api/health for status)
npm run build      # production build
npm run start      # serve the production build
npm run lint       # eslint
npm run typecheck  # tsc --noEmit (strict)
npm run test       # vitest unit tests
```

## 360° Panorama Viewer with Smart Navigation

A powerful, interactive web application that enables users to explore panoramic imagery with advanced navigation capabilities, similar to Google Street View but with custom functionality and enhanced control.

## Table of Contents

- [Features](#features)
- [Project Structure](#project-structure)
- [Technologies Used](#technologies-used)
- [Getting Started](#getting-started)
- [Usage Guide](#usage-guide)
- [Admin Interface](#admin-interface)
- [Data Management](#data-management)
- [Customization](#customization)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)

## Features

### Interactive 360° Viewer
- Immersive panorama viewing experience using Three.js
- Smooth transitions between connected panoramic images
- Intuitive controls for panning, zooming, and rotating
- Compass indicator for orientation

### Smart Navigation System
- Automated pathfinding between panorama points using Dijkstra's algorithm
- Visual directional arrows indicating available navigation points
- Guided tours with step-by-step navigation instructions

### Interactive Map Interface
- Leaflet-based map with multiple base layers (OpenStreetMap, Esri Satellite, Google Satellite)
- Cluster markers for efficient display of numerous panorama locations
- Heatmap visualization of panorama density
- Reverse geocoding for location information

### Data Management
- SQLite database integration for storing and retrieving panorama data
- Project import/export functionality
- Support for EXIF data extraction from images

### User Experience Features
- Loading indicators and transition effects
- Responsive design for various screen sizes
- Information panel displaying location details
- Debug mode for developers

## Project Structure

```
├── admin.html         # Administrative interface
├── db.js              # Database management and operations
├── index.html         # Main application entry point
├── map.js             # Map functionality and visualization
├── pathfinder.js      # Pathfinding and navigation logic
├── style.css          # Styling for the application
├── utils.js           # Utility functions
└── viewer.js          # Panorama viewer implementation
```

## Technologies Used

- **Frontend**: HTML5, CSS3, JavaScript
- **Libraries**: 
  - Three.js (3D panorama rendering)
  - Leaflet (interactive maps)
  - GSAP (animations and transitions)
  - Turf.js (geospatial analysis)
  - sql.js (SQLite database in browser)
  - EXIF.js (image metadata extraction)
  - FileSaver.js (file download functionality)
  - JSZip (zip file handling)

## Getting Started

### Prerequisites
- A modern web browser (Chrome, Firefox, Safari, or Edge)
- Basic knowledge of web technologies
- For local development: A web server (e.g., VS Code Live Server, Apache, Nginx)

### Installation

1. Clone or download the repository to your local machine
2. Place the files in your web server's root directory
3. Ensure all JavaScript files and dependencies are correctly referenced
4. Open the application through your web server (not directly as a file)

### Development Setup

For a better development experience, we recommend using a local development server:

```bash
# If you have Node.js installed
npm install -g http-server
cd /path/to/streetviewer
http-server
```

Or use the VS Code Live Server extension for instant reloading during development.

## Usage Guide

### Basic Navigation
- **Panorama Viewing**: Click and drag within the viewer to rotate the view
- **Map Interaction**: Use the map to browse available panorama locations
- **Location Switching**: Click on markers in the map or directional arrows in the viewer

### Tour Mode
- Select a starting point on the map
- Choose a destination point to initiate an automated tour
- Follow the on-screen instructions to navigate the suggested path

### File Management
- Upload custom panorama images
- Import/export entire projects as zip files
- Load existing databases containing panorama collections

## Admin Interface

The application includes a dedicated admin interface (`admin.html`) with enhanced capabilities:
- Advanced database management
- Bulk import/export operations
- Debugging tools
- Additional configuration options

## Data Management

### Database Structure
The application uses an SQLite database to store panorama information, including:
- Image metadata
- Geographical coordinates
- Connection information between panoramas
- User-defined tags and categories

### Importing Data
You can import panorama data in several ways:
- Direct image upload with automatic EXIF extraction
- Importing an existing SQLite database
- Loading a project zip file

### Exporting Data
Projects can be exported as:
- SQLite database files
- Complete zip packages including images and database

## Customization

### Styling
Modify `style.css` to customize the application's appearance, including:
- Color schemes
- Layout proportions
- UI element positioning
- Animation effects

### Map Layers
You can add additional map layers by modifying the layer configuration in `map.js`.

### Navigation Logic
The pathfinding algorithm can be adjusted in `pathfinder.js` to optimize for different criteria such as distance, time, or user preferences.

## Troubleshooting

### Common Issues

- **Panorama not loading**: Ensure the image paths are correct and the files are accessible
- **Map not displaying**: Check your internet connection and ensure Leaflet.js is properly loaded
- **Navigation arrows not showing**: Verify that panorama connections are correctly defined in the database
- **Performance issues**: Reduce the number of visible markers or use lower resolution images

### Debug Mode
Enable debug mode to view additional information about the application state, including:
- Panorama connection details
- Database query results
- Performance metrics

## Contributing

Contributions to improve Streetviewer are welcome! Please follow these steps:

1. Fork the repository
2. Create a new branch for your feature
3. Make your changes and commit them with descriptive messages
4. Push your changes to your fork
5. Submit a pull request

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Acknowledgments

- Three.js community for their excellent 3D rendering library
- Leaflet contributors for the powerful mapping framework
- All other open-source projects and libraries used in this application

---

© 2025 Streetviewer Project. All rights reserved.