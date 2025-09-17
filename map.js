// map.js
import { panoramas, currentPanorama, loadPanorama, logDebugMessage, isTourActive, getNextTourStep, startTour, stopTour } from './viewer.js';
import { calculateDistance, calculateBearing, reverseGeocode } from './utils.js';
import { db } from './db.js';

export let map;
export const mapMarkers = new Map();
export let markerClusterGroup = L.markerClusterGroup();

let selectedMarker1 = null;
let mapClickLat = null;
let mapClickLng = null;
let tourPromptActive = false; // New state to indicate if map is waiting for tour destination click

// Heatmap layer
let heatmapLayer = null;
let heatmapVisible = true;
let heatmapAvailable = false;

export function initMap(initialPanoramas) {
    map = L.map("map", {
        maxZoom: 23 // Increased maxZoom as per request
    }).setView([39.76, -84.19], 15);

    map.addLayer(markerClusterGroup);

    const osmTiles = L.tileLayer(
        "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            name: "OpenStreetMap",
            maxZoom: 19
        }
    );

    const esriSatellite = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        {
            attribution: "Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community",
            name: "Esri Satellite",
            maxZoom: 18
        }
    );

    const googleSatellite = L.tileLayer(
        "https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}",
        {
            attribution: "&copy; Google",
            name: "Google Satellite",
            maxZoom: 20
        }
    );

    const googleHybrid = L.tileLayer(
        "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
        {
            attribution: "&copy; Google",
            name: "Google Hybrid",
            maxZoom: 20
        }
    );

    const usgsAerial = L.tileLayer(
        "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
        {
            attribution: 'Tiles courtesy of the <a href="https://usgs.gov/">U.S. Geological Survey</a>',
            name: "USGS Aerial",
            maxZoom: 19
        }
    );

    esriSatellite.addTo(map);

    if (initialPanoramas && initialPanoramas.length > 0) {
        const firstPano = initialPanoramas[0];
        if (firstPano.lat && firstPano.lng && isFinite(firstPano.lat) && isFinite(firstPano.lng)) {
            map.setView([firstPano.lat, firstPano.lng], 18);
        }
    }

    const baseMaps = {
        "Esri Satellite": esriSatellite,
        "Google Satellite": googleSatellite,
        "Google Hybrid": googleHybrid,
        "USGS Aerial": usgsAerial,
        "OpenStreetMap": osmTiles,
    };

    L.control.layers(baseMaps).addTo(map); // Allows user to change map background source
    L.control.scale().addTo(map);

    map.on('contextmenu', handleMapRightClick);
    map.on('click', handleMapClick);
    
    // Check if heatmap is available
    heatmapAvailable = typeof L.heatLayer === 'function';
    
    if (heatmapAvailable) {
        // Add heatmap toggle button
        const heatmapControl = L.control({position: 'topleft'});
        heatmapControl.onAdd = function(map) {
            const div = L.DomUtil.create('div', 'leaflet-bar leaflet-control');
            // Using a simple icon for the button for now. You can replace with a custom SVG/image if desired.
            div.innerHTML = `<a href="#" title="Toggle Heatmap" style="display:block;background-color:#fff;padding:6px;border-radius:4px;border:2px solid rgba(0,0,0,0.2);font-size:1.5em;line-height:1em;">🔥</a>`;
            L.DomEvent.on(div, 'click', L.DomEvent.stop)
                      .on(div, 'click', toggleHeatmap, this);
            return div;
        };
        heatmapControl.addTo(map);
        
        // Initialize heatmap
        updateHeatmap();
    } else {
        console.warn("Leaflet.heat plugin not available. Heatmap disabled.");
        logDebugMessage("Leaflet.heat plugin not found. Heatmap disabled.");
    }

    // Add a 'Stop Tour' button to map controls
    const stopTourControl = L.control({position: 'topleft'});
    stopTourControl.onAdd = function(map) {
        const div = L.DomUtil.create('div', 'leaflet-bar leaflet-control');
        div.innerHTML = `<a href="#" title="Stop Current Tour" style="display:block;background-color:#F44336;color:white;padding:6px;border-radius:4px;border:2px solid rgba(0,0,0,0.2);font-size:1em;line-height:1em;">Stop Tour</a>`;
        L.DomEvent.on(div, 'click', L.DomEvent.stop)
                  .on(div, 'click', () => {
                      stopTour();
                      map.closePopup(); // Close any open popups related to tour
                  }, this);
        return div;
    };
    stopTourControl.addTo(map);
}

export function updateMapMarkers() {
    markerClusterGroup.clearLayers();
    // Clear existing polylines as they will be redrawn
    map.eachLayer(function(layer) {
        if (layer instanceof L.Polyline) {
            map.removeLayer(layer);
        }
    });
    mapMarkers.clear();

    const lines = [];

    panoramas.forEach((pano) => {
        if (
            typeof pano.lat !== "number" ||
            typeof pano.lng !== "number" ||
            !isFinite(pano.lat) ||
            !isFinite(pano.lng)
        ) {
            console.warn(
                `Panorama ${pano.filename} (ID: ${pano.id}) has invalid coordinates. Skipping map marker.`
            );
            logDebugMessage(`Error: Panorama ${pano.filename} (ID: ${pano.id}) has invalid coordinates.`);
            return;
        }

        const customIcon = L.divIcon({
            className: pano.connections.length === 0 ? 'default-pano-marker unlinked-pano-marker' : 'default-pano-marker',
            iconSize: [7, 7], // Changed to a small dot
            iconAnchor: [3, 3] // Adjust anchor for the dot size
        });

        const marker = L.marker([pano.lat, pano.lng], {
            icon: customIcon,
            title: pano.filename
        });

        marker.panoId = pano.id;

        marker.on("click", (e) => {
            if (e.originalEvent.shiftKey) {
                handleMarkerShiftClick(marker);
            } else {
                loadPanorama(pano.id);
            }
        });
        markerClusterGroup.addLayer(marker);
        mapMarkers.set(pano.id, marker);

        pano.connections.forEach((connId) => {
            const connPano = panoramas.find((p) => p.id === connId);
            if (
                !connPano ||
                typeof connPano.lat !== "number" ||
                typeof connPano.lng !== "number" ||
                !isFinite(connPano.lat) ||
                !isFinite(connPano.lng)
            ) {
                return;
            }
            // Draw connection lines
            const line = L.polyline(
                [
                    [pano.lat, pano.lng],
                    [connPano.lat, connPano.lng],
                ],
                { color: "blue", weight: 2, opacity: 0.5, dashArray: "5, 5" }
            );
            lines.push(line);
        });
    });

    lines.forEach(line => line.addTo(map));
    
    if (currentPanorama) {
        highlightCurrentPanoramaMarker(currentPanorama.id);
    }
    
    // Update heatmap if available
    if (heatmapAvailable) {
        updateHeatmap();
    }
}

function toggleHeatmap() {
    if (!heatmapAvailable) return false;
    
    heatmapVisible = !heatmapVisible;
    
    if (heatmapLayer) {
        if (heatmapVisible) {
            map.addLayer(heatmapLayer);
        } else {
            map.removeLayer(heatmapLayer);
        }
    }
    
    return false;
}

function updateHeatmap() {
    if (!heatmapAvailable) return;
    
    // Remove existing heatmap layer
    if (heatmapLayer) {
        map.removeLayer(heatmapLayer);
    }
    
    // Prepare heatmap data
    const heatmapData = [];
    
    panoramas.forEach(pano => {
        if (isFinite(pano.lat) && isFinite(pano.lng)) {
            // Higher intensity for current panorama
            const intensity = currentPanorama && pano.id === currentPanorama.id ? 1.0 : 0.2;
            heatmapData.push([pano.lat, pano.lng, intensity]);
        }
    });
    
    // Create new heatmap layer
    heatmapLayer = L.heatLayer(heatmapData, {
        radius: 25,
        blur: 15,
        maxZoom: 18,
        minOpacity: 0.05,
        gradient: {
            0.1: 'blue',
            0.25: 'cyan',
            0.5: 'lime',
            0.75: 'yellow',
            1.0: 'red'
        }
    });
    
    // Add to map if visible
    if (heatmapVisible) {
        heatmapLayer.addTo(map);
    }
}

export function highlightCurrentPanoramaMarker(panoramaId) {
    mapMarkers.forEach((marker) => {
        if (marker.getElement()) {
            marker.getElement().classList.remove('current-panorama-marker');
            marker.getElement().classList.add('default-pano-marker');
            if (marker.panoId === panoramaId && marker.getElement().classList.contains('unlinked-pano-marker')) {
                 marker.getElement().classList.remove('unlinked-pano-marker');
            }
        }
    });

    const currentMarker = mapMarkers.get(panoramaId);
    if (currentMarker && currentMarker.getElement()) {
        currentMarker.getElement().classList.remove('default-pano-marker');
        currentMarker.getElement().classList.add('current-panorama-marker'); // Makes it green
        // Ensure that a currently selected marker that might have been unlinked is still highlighted correctly.
        if (currentMarker.getElement().classList.contains('unlinked-pano-marker')) {
             currentMarker.getElement().classList.remove('unlinked-pano-marker');
        }
    }
    
    // Update heatmap to highlight current location
    if (heatmapAvailable) {
        updateHeatmap();
    }
}

async function handleMapRightClick(e) {
    mapClickLat = e.latlng.lat;
    mapClickLng = e.latlng.lng;

    const address = await reverseGeocode(mapClickLat, mapClickLng);

    const popupContent = `
        <b>Map Editor</b><br>
        Lat: ${mapClickLat.toFixed(6)}<br>
        Lng: ${mapClickLng.toFixed(6)}<br>
        Location: ${address}<br><br>
        <button id="addPanoBtn">Add New Panorama Here</button><br>
        <button id="addManualConnectionBtn" style="margin-top: 5px;">Create Manual Connection</button>
        ${panoramas.length > 1 && currentPanorama ? `<button id="startTourBtn" style="margin-top: 5px; background-color: #4CAF50;">Start Tour From Current Pano</button>` : ''}
        ${isTourActive ? `<button id="stopCurrentTourBtn" style="margin-top: 5px; background-color: #F44336;">Stop Current Tour</button>` : ''}
    `;

    L.popup()
        .setLatLng(e.latlng)
        .setContent(popupContent)
        .openOn(map);

    document.getElementById('addPanoBtn')?.addEventListener('click', () => {
        const fileName = prompt("Enter filename for new panorama (e.g., 'new_pano.jpg'):");
        if (fileName) {
            addNewPanoramaManually(mapClickLat, mapClickLng, fileName);
        }
        map.closePopup();
    });

    document.getElementById('addManualConnectionBtn')?.addEventListener('click', () => {
        alert("Shift-click the first panorama marker, then Shift-click the second panorama marker to create a connection.");
        map.closePopup();
        selectedMarker1 = null; // Clear any previously selected marker
        tourPromptActive = false; // Ensure tour mode is off
    });
    
    document.getElementById('startTourBtn')?.addEventListener('click', () => {
        map.closePopup();
        if (!currentPanorama) {
            alert("No panorama loaded. Please load a panorama first to set a starting point for the tour.");
            return;
        }
        alert(`Tour will start from current panorama (ID: ${currentPanorama.id}). Shift-click the destination panorama on the map.`);
        tourPromptActive = true; // Activate tour destination selection mode
        selectedMarker1 = mapMarkers.get(currentPanorama.id); // Pre-select current pano as start
        if (selectedMarker1) {
            selectedMarker1.getElement().style.outline = '2px solid yellow'; // Highlight it
        }
    });

    document.getElementById('stopCurrentTourBtn')?.addEventListener('click', () => {
        map.closePopup();
        stopTour();
    });
}

function handleMapClick(e) {
    // If not shift-clicking and not in tour prompt active mode, clear selections
    if (!e.originalEvent.shiftKey) {
        if (selectedMarker1) {
            selectedMarker1.getElement().style.outline = '';
            selectedMarker1 = null;
            logDebugMessage('Cleared selected marker 1.');
        }
        tourPromptActive = false;
    }
}

function handleMarkerShiftClick(clickedMarker) {
    if (tourPromptActive) {
        // Second click in tour initiation: this is the destination
        if (selectedMarker1 && selectedMarker1.panoId !== clickedMarker.panoId) {
            const startId = selectedMarker1.panoId;
            const endId = clickedMarker.panoId;

            if (confirm(`Start tour from Panorama ID ${startId} to ID ${endId}?`)) {
                // Ensure the viewer module's startTour is called
                startTour(endId); // viewer.js will handle loading the start pano
            }
            selectedMarker1.getElement().style.outline = '';
            selectedMarker1 = null;
            tourPromptActive = false;
        } else if (selectedMarker1 && selectedMarker1.panoId === clickedMarker.panoId) {
            // Clicked the same marker twice for tour start/end
            selectedMarker1.getElement().style.outline = '';
            selectedMarker1 = null;
            tourPromptActive = false;
            logDebugMessage('Tour selection cancelled: clicked same panorama for start/end.');
        } else {
            // First click in tour selection mode (should already be set by right-click menu)
            selectedMarker1 = clickedMarker;
            selectedMarker1.getElement().style.outline = '2px solid yellow';
            logDebugMessage(`Selected tour starting point: ID ${selectedMarker1.panoId}. Now Shift-click the destination.`);
        }
    } else {
        // Standard manual connection logic
        if (selectedMarker1) {
            if (selectedMarker1.panoId === clickedMarker.panoId) {
                // Deselect if clicking the same marker again
                selectedMarker1.getElement().style.outline = '';
                selectedMarker1 = null;
                logDebugMessage('Deselected first marker (clicked same one).');
            } else {
                const panoId1 = selectedMarker1.panoId;
                const panoId2 = clickedMarker.panoId;

                if (confirm(`Connect Panorama ID ${panoId1} with ID ${panoId2}?`)) {
                    createManualConnection(panoId1, panoId2);
                }

                selectedMarker1.getElement().style.outline = ''; // Remove highlight from first marker
                selectedMarker1 = null; // Reset selection
            }
        } else {
            // First marker selected for connection
            selectedMarker1 = clickedMarker;
            selectedMarker1.getElement().style.outline = '2px solid yellow';
            logDebugMessage(`Selected first marker for connection: ID ${selectedMarker1.panoId}. Shift-click second marker.`);
        }
    }
}

async function addNewPanoramaManually(lat, lng, filename) {
    if (!db) {
        logDebugMessage('DB not ready for manual panorama addition.');
        return;
    }

    try {
        const stmt = db.prepare(
            "INSERT INTO panoramas (filename, lat, lng, heading) VALUES (:filename, :lat, :lng, :heading)"
        );
        stmt.bind({
            ":filename": filename,
            ":lat": lat,
            ":lng": lng,
            ":heading": 0,
        });
        stmt.step();
        stmt.free();

        const rowIdResult = db.exec("SELECT last_insert_rowid();");
        const newPanoramaId = rowIdResult[0].values[0][0];

        const newPano = {
            id: newPanoramaId,
            filename: filename,
            lat: lat,
            lng: lng,
            heading: 0,
            location_id: null,
            connections: [],
        };
        panoramas.push(newPano);
        panoramas.sort((a, b) => a.id - b.id);

        logDebugMessage(`Manually added panorama: ${filename} (ID: ${newPanoramaId}) at ${lat.toFixed(6)}, ${lng.toFixed(6)}`);
        updateMapMarkers();
        alert(`Panorama '${filename}' added at ${lat.toFixed(6)}, ${lng.toFixed(6)}.`);
    } catch (e) {
        console.error("Error adding panorama manually:", e);
        logDebugMessage(`Error adding panorama manually: ${e.message}`);
        alert("Failed to add panorama manually. See debug console.");
    }
}

async function createManualConnection(panoId1, panoId2) {
    if (!db) {
        logDebugMessage('DB not ready for manual connection.');
        return;
    }

    const pano1 = panoramas.find(p => p.id === panoId1);
    const pano2 = panoramas.find(p => p.id === panoId2);

    if (!pano1 || !pano2) {
        logDebugMessage(`Error: Could not find one or both panoramas for connection (IDs: ${panoId1}, ${panoId2}).`);
        return;
    }

    try {
        // Insert bidirectional connection
        const stmt = db.prepare("INSERT OR IGNORE INTO connections (panorama_id_from, panorama_id_to) VALUES (:from, :to)");
        stmt.run({ ":from": panoId1, ":to": panoId2 });
        stmt.run({ ":from": panoId2, ":to": panoId1 });
        stmt.free();

        // Update in-memory panorama objects
        if (!pano1.connections.includes(panoId2)) pano1.connections.push(panoId2);
        if (!pano2.connections.includes(panoId1)) pano2.connections.push(panoId1);

        logDebugMessage(`Manually connected Pano ID ${panoId1} and ID ${panoId2}.`);
        updateMapMarkers(); // Redraw map to show new connection
        alert(`Connection created between Panorama ID ${panoId1} and ID ${panoId2}.`);
    } catch (e) {
        console.error("Error creating manual connection:", e);
        logDebugMessage(`Error creating manual connection: ${e.message}`);
        alert("Failed to create manual connection. See debug console.");
    }
}