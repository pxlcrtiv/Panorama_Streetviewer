// viewer.js
import {
  initDB,
  loadPanoramasFromDB,
  handleFileSelect,
  triggerDbFileUpload,
  handleDbFileSelected,
  saveProjectAsZip,
  db,
} from "./db.js";
import {
  initMap,
  updateMapMarkers,
  highlightCurrentPanoramaMarker,
  map,
  mapMarkers,
  markerClusterGroup,
} from "./map.js";
import {
  calculateDistance,
  calculateBearing,
  parseExifGPSData,
  reverseGeocode,
  formatAddressFromNominatim,
} from "./utils.js";
import { buildNavigationGraph, findShortestPath } from "./pathfinder.js";

export const viewerEl = document.getElementById("viewer");
export const loadingEl = document.getElementById("loading");
export const infoPanel = document.getElementById("info-panel");
export const compassEl = document.getElementById("compass");
export const debugPanel = document.getElementById("debug-panel");
export const fileSelector = document.getElementById("file-selector");
export const fileInput = document.getElementById("file-input");
export const loadButton = document.getElementById("load-button");
export const transitionOverlay = document.getElementById("transition-overlay");
export const loadDbButton = document.getElementById("load-db-button");
export const directionalArrowsOverlay = document.getElementById(
  "directional-arrows-overlay"
);
export const tourGuidance = document.getElementById("tour-guidance-overlay");
export const tourInstruction = document.getElementById("tour-instruction");
export const tourCurrentStep = document.getElementById("tour-current-step");
export const tourTotalSteps = document.getElementById("tour-total-steps");

const dbFileInput = document.createElement("input");
dbFileInput.type = "file";
dbFileInput.accept = ".sqlite,.db,.sqlite3";
dbFileInput.style.display = "none";

export let camera, scene, renderer;
export let isUserInteracting = false;
export let onPointerDownMouseX = 0,
  onPointerDownMouseY = 0;
export let lon = 0,
  onPointerDownLon = 0;
export let lat = 0,
  onPointerDownLat = 0;
export let phi = 0,
  theta = 0;

export let panoramas = [];
export let currentPanorama = null;
export const imageCache = new Map();
export let isTransitioning = false;
export let currentDbFileName = "panoramas.sqlite";

// Tour System
export let currentTourPath = [];
export let currentTourIndex = 0;
export let isTourActive = false;
export let tourDestinationId = null;

// Ground Markers (for tour guidance) - These are flat on the ground
export let groundMarkers = [];
export const groundMarkerGroup = new THREE.Group();

// Road Markers (Intersection Arrows - Google Street View style) - These are upright
export let roadMarkers = [];
export const roadMarkerGroup = new THREE.Group();
export let roadMarkerVisible = false;

// Navigation UI
const navStatus = document.createElement("div");
navStatus.className = "nav-status";
document.querySelector(".viewer-container").appendChild(navStatus);

// Connection parameters
const MAX_CONNECTION_DISTANCE = 50; // meters
const ANGLE_DIFFERENCE_THRESHOLD = 90; // degrees

let lastCameraLon = 0;
let cameraMovementThreshold = 1.0; // Degrees per frame to consider moving
let arrowVisibilityTimer = 0;
let arrowVisibilityTimeout = 180;

let arrowGeometryCache = null;

export function setCurrentDbFileName(name) {
  currentDbFileName = name;
}

export function logDebugMessage(message) {
  const debugPanel = document.getElementById("debug-panel");
  if (!debugPanel) return;

  const messageElement = document.createElement("div");
  messageElement.className = "debug-message";
  messageElement.textContent = message;

  debugPanel.insertBefore(messageElement, debugPanel.firstChild);

  setTimeout(() => {
    if (messageElement.parentNode === debugPanel) {
      debugPanel.removeChild(messageElement);
    }
  }, 12000);

  const messages = debugPanel.querySelectorAll(".debug-message");
  if (messages.length > 10) {
    debugPanel.removeChild(messages[messages.length - 1]);
  }
}
  
  function getDirectionalArrowPosition(direction) {
    switch(direction) {
      case 'N': return { top: '40%', left: '50%', rotation: 0 };
      case 'S': return { bottom: '40%', left: '50%', rotation: 180 };
      case 'E': return { top: '50%', right: '40%', rotation: 90 };
      case 'W': return { top: '50%', left: '40%', rotation: -90 };
      case 'NE': return { top: '40%', right: '40%', rotation: 45 };
      case 'SE': return { bottom: '30%', right: '40%', rotation: 135 };
      case 'SW': return { bottom: '30%', left: '25%', rotation: 225 };
      case 'NW': return { top: '40%', left: '40%', rotation: -45 };
      default: return { top: '50%', left: '50%', rotation: 0 };
    }
  }  

function getRelativeBearing(absoluteBearing) {
    const relative = absoluteBearing - currentPanorama.heading;
    return (relative + 360) % 360;
  }
  
  function categorizeBearing(bearing) {
    bearing = (bearing + 360) % 360;
    if (bearing >= 315 || bearing <= 45) return 'forward';
    if (bearing > 45 && bearing <= 135) return 'right';
    if (bearing > 135 && bearing <= 225) return 'backward';
    if (bearing > 225 && bearing < 315) return 'left';
    return 'forward';
  }

  export async function init() {
  document.body.appendChild(dbFileInput);
  dbFileInput.addEventListener("change", handleDbFileSelected);

  if (loadDbButton) {
    loadDbButton.addEventListener("click", () => {
      dbFileInput.click();
    });
  } else {
    logDebugMessage("load-db-button not found. DB loading UI will be missing.");
  }

  await initDB();
  initMap(panoramas);
  initThreeJS();
  setupSceneInteraction(); // Contains mousemove/click for 3D objects

  // The core double-click listener is here, outside of setupSceneInteraction, to avoid conflicts
  // It's crucial this listener is present and not overridden.
  viewerEl.addEventListener("dblclick", handleDoubleClick);

  loadButton.addEventListener("click", handleFileSelect);

  const setCurrentHeadingBtn = document.createElement("button");
  setCurrentHeadingBtn.id = "setCurrentHeadingBtn";
  setCurrentHeadingBtn.textContent = "Set Current Heading";
  setCurrentHeadingBtn.style.cssText =
    "background-color:#F44336; color:white; border:none; padding:5px 10px; border-radius:3px; margin-top:5px; cursor:pointer; font-size:12px;";
  infoPanel.appendChild(document.createElement("br"));
  infoPanel.appendChild(setCurrentHeadingBtn);
  setCurrentHeadingBtn.addEventListener("click", setCurrentHeading);

  if (panoramas.length === 0) {
    fileSelector.style.display = "block";
  } else {
    fileSelector.style.display = "none";
    if (panoramas.length > 0) {
      updateMapMarkers();
      loadPanorama(panoramas[0].id);
    }
  }
  animate();
}

export function initThreeJS() {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(
    75,
    viewerEl.clientWidth / viewerEl.clientHeight,
    1,
    1100
  );
  camera.target = new THREE.Vector3(0, 0, 0);
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(viewerEl.clientWidth, viewerEl.clientHeight);
  viewerEl.appendChild(renderer.domElement);

  scene.add(groundMarkerGroup);
  scene.add(roadMarkerGroup);

  viewerEl.addEventListener("mousedown", onDocumentMouseDown, false);
  viewerEl.addEventListener("mousemove", onDocumentMouseMove, false);
  viewerEl.addEventListener("mouseup", onDocumentMouseUp, false);
  viewerEl.addEventListener("touchstart", onDocumentTouchStart, false);
  viewerEl.addEventListener("touchmove", onDocumentTouchMove, false);
  viewerEl.addEventListener("touchend", onDocumentTouchEnd, false);
  viewerEl.addEventListener("wheel", onDocumentWheel, false);
  window.addEventListener("resize", onWindowResize, false);
}

function createPanoramaMesh(texture) {
  const geometry = new THREE.SphereGeometry(500, 60, 40);
  geometry.scale(-1, 1, 1);
  const material = new THREE.MeshBasicMaterial({ map: texture });
  return new THREE.Mesh(geometry, material);
}

function createArrowGeometry() {
  if (arrowGeometryCache) return arrowGeometryCache.clone();

  const arrowBase = 1;
  const arrowHeight = 2;
  const thickness = 0.1;

  const vertices = new Float32Array([
    // Front face (pointing towards +Z)
    -arrowBase / 2,
    0,
    thickness / 2, // 0: bottom-left
    arrowBase / 2,
    0,
    thickness / 2, // 1: bottom-right
    0,
    arrowHeight,
    thickness / 2, // 2: top (tip)

    // Back face (pointing towards -Z)
    -arrowBase / 2,
    0,
    -thickness / 2, // 3: bottom-left
    arrowBase / 2,
    0,
    -thickness / 2, // 4: bottom-right
    0,
    arrowHeight,
    -thickness / 2, // 5: top (tip)

    // Side 1 (left)
    -arrowBase / 2,
    0,
    thickness / 2, // 0
    -arrowBase / 2,
    0,
    -thickness / 2, // 3
    0,
    arrowHeight,
    -thickness / 2, // 5
    0,
    arrowHeight,
    thickness / 2, // 2

    // Side 2 (right)
    arrowBase / 2,
    0,
    thickness / 2, // 1
    arrowBase / 2,
    0,
    -thickness / 2, // 4
    0,
    arrowHeight,
    -thickness / 2, // 5
    0,
    arrowHeight,
    thickness / 2, // 2

    // Bottom face
    -arrowBase / 2,
    0,
    thickness / 2, // 0
    arrowBase / 2,
    0,
    thickness / 2, // 1
    arrowBase / 2,
    0,
    -thickness / 2, // 4
    -arrowBase / 2,
    0,
    -thickness / 2, // 3
  ]);

  const indices = new Uint16Array([
    // Front
    0, 1, 2,
    // Back
    3, 5, 4,
    // Left side
    0, 3, 5, 0, 5, 2,
    // Right side
    1, 4, 5, 1, 5, 2,
    // Bottom
    0, 4, 1, 0, 3, 4,
  ]);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();

  geometry.rotateX(-Math.PI / 2); // Rotate to point along +Z, with Y as up.

  geometry.scale(50, 50, 50);

  geometry.computeBoundingBox();
  arrowGeometryCache = geometry;
  return arrowGeometryCache.clone();
}

function createTextTexture(
  text,
  width,
  height,
  backgroundColor = "rgba(0,0,0,0)",
  textColor = "white",
  fontSize = 48,
  font = "Bold Arial",
  paddingX = 0,
  paddingY = 0
) {
  const canvas = document.createElement("canvas");
  canvas.width = width + paddingX * 2;
  canvas.height = height + paddingY * 2;
  const context = canvas.getContext("2d");

  context.fillStyle = backgroundColor;
  context.fillRect(0, 0, canvas.width, canvas.height);

  context.font = `${fontSize}px ${font}`;
  context.fillStyle = textColor;
  context.textAlign = "center";
  context.textBaseline = "middle";

  context.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}


// Update the updateOnScreenDirectionalArrows function
export function updateOnScreenDirectionalArrows() {
    directionalArrowsOverlay.innerHTML = "";
    
    if (!currentPanorama) return;
    
    const connections = currentPanorama.connections
      .map(connId => panoramas.find(p => p.id === connId))
      .filter(Boolean);
    
    if (connections.length === 0) return;
    
    // Find closest connection in each direction
    const directionMap = {};
    
    connections.forEach(connPano => {
      const bearing = calculateBearing(
        currentPanorama.lat,
        currentPanorama.lng,
        connPano.lat,
        connPano.lng
      );
      
      const direction = getCardinalDirection(bearing);
      const distance = calculateDistance(
        currentPanorama.lat,
        currentPanorama.lng,
        connPano.lat,
        connPano.lng
      );
      
      // Only keep the closest connection in each direction
      if (!directionMap[direction] || distance < directionMap[direction].distance) {
        directionMap[direction] = {
          pano: connPano,
          distance: distance
        };
      }
    });
    
    // Create arrows for each direction with connection
    Object.entries(directionMap).forEach(([direction, connection]) => {
      const position = getDirectionalArrowPosition(direction);
      const arrowDiv = document.createElement("div");
      arrowDiv.className = "directional-arrow";
      arrowDiv.dataset.targetPanoId = connection.pano.id;
      
      arrowDiv.style.cssText = `
        position: absolute;
        ${position.top ? `top: ${position.top};` : ''}
        ${position.bottom ? `bottom: ${position.bottom};` : ''}
        ${position.left ? `left: ${position.left};` : ''}
        ${position.right ? `right: ${position.right};` : ''}
        transform: translate(-50%, -50%) rotate(${position.rotation}deg);
      `;
      
      arrowDiv.innerHTML = `
        <svg viewBox="0 0 100 100">
          <polygon points="50,15 80,85 50,70 20,85" />
        </svg>
      `;
      
      // Add click handler
      arrowDiv.addEventListener("click", () => handleDirectionalArrowClick(arrowDiv, connection.pano));
      
      directionalArrowsOverlay.appendChild(arrowDiv);
    });
  }

// Update the arrow click handler to snap camera to bearing
function handleDirectionalArrowClick(arrowElement, targetPano) {
    if (isTransitioning) return;
    
    // Calculate bearing to target panorama
    const bearing = calculateBearing(
      currentPanorama.lat,
      currentPanorama.lng,
      targetPano.lat,
      targetPano.lng
    );
    
    // Snap camera to bearing
    gsap.to(this, {
      lon: bearing,
      duration: 0.5,
      ease: "power2.out",
      onUpdate: update,
      onComplete: () => {
        // Load panorama after camera has snapped
        loadPanorama(targetPano.id, { preserveView: true });
      }
    });
  }

export async function loadPanorama(id, options = {}) {
  if (isTransitioning) return;
  const pano = panoramas.find((p) => p.id === id);
  if (!pano) {
    logDebugMessage(`Error: Panorama with ID ${id} not found.`);
    return;
  }

  const previousPanorama = currentPanorama;
  currentPanorama = pano;
  isTransitioning = true;
  loadingEl.style.display = "block";
  loadingEl.textContent = "Loading panorama...";

  const panoLat = isFinite(pano.lat) ? pano.lat : 0;
  const panoLng = isFinite(pano.lng) ? pano.lng : 0;
  const panoHeading = isFinite(pano.heading) ? pano.heading : 0;

  infoPanel.innerHTML = `Image: ${pano.filename}<br>Position: ${panoLat.toFixed(
    6
  )}, ${panoLng.toFixed(
    6
  )}<br>Heading: ${panoHeading}°<br>Street: Fetching location...<br>Connections: ${pano.connections.join(
    ", "
  )}`;

  reverseGeocode(panoLat, panoLng)
    .then((nominatimData) => {
      const formattedAddress = formatAddressFromNominatim(nominatimData);
      currentPanorama.streetName = formattedAddress;
      infoPanel.innerHTML = `Image: ${
        pano.filename
      }<br>Position: ${panoLat.toFixed(6)}, ${panoLng.toFixed(
        6
      )}<br>Heading: ${panoHeading}°<br>Street: ${
        formattedAddress || "Unknown"
      }<br>Connections: ${pano.connections.join(", ")}`;
      logDebugMessage(
        `Reverse geocoded ${pano.filename}: ${formattedAddress || "Unknown"}`
      );
    })
    .catch((error) => {
      console.error("Failed to reverse geocode:", error);
      currentPanorama.streetName = null;
      infoPanel.innerHTML = `Image: ${
        pano.filename
      }<br>Position: ${panoLat.toFixed(6)}, ${panoLng.toFixed(
        6
      )}<br>Heading: ${panoHeading}°<br>Street: Unknown Location (Error)<br>Connections: ${pano.connections.join(
        ", "
      )}`;
      logDebugMessage(
        `Reverse geocoding failed for ${pano.filename}: ${error.message}`
      );
    });

  highlightCurrentPanoramaMarker(pano.id);

  if (map && isFinite(panoLat) && isFinite(panoLng)) {
    map.setView([panoLat, panoLng], map.getZoom());
  }

  let texture = imageCache.get(pano.id);
  if (!texture && db) {
    logDebugMessage(
      `Texture for ${pano.filename} (ID: ${pano.id}) not in cache, loading from DB...`
    );
    const dbStmt = db.prepare(
      "SELECT image_data FROM panoramas WHERE id = :id"
    );
    dbStmt.bind({ ":id": pano.id });
    try {
      if (dbStmt.step()) {
        const row = dbStmt.getAsObject();
        const imageData = row.image_data;
        if (imageData && imageData.length > 0) {
          const blob = new Blob([imageData]);
          const img = new Image();
          await new Promise((resolve, reject) => {
            img.onload = () => {
              texture = new THREE.Texture(img);
              texture.needsUpdate = true;
              imageCache.set(pano.id, texture);
              URL.revokeObjectURL(img.src);
              logDebugMessage(
                `Texture for ${pano.filename} loaded from DB and cached.`
              );
              resolve();
            };
            img.onerror = (err) => {
              console.error(
                `Error loading image from DB blob for ${pano.filename}:`,
                err
              );
              logDebugMessage(
                `Error loading image from DB for ${pano.filename}.`
              );
              reject(err);
            };
            img.src = URL.createObjectURL(blob);
          });
        } else {
          logDebugMessage(`No image data in DB for ${pano.filename}.`);
        }
      } else {
        logDebugMessage(
          `Panorama ${pano.filename} not found in DB for image data.`
        );
      }
    } catch (dbError) {
      console.error(
        `DB error loading image data for ${pano.filename}:`,
        dbError
      );
      logDebugMessage(
        `DB error loading image for ${pano.filename}: ${dbError.message}`
      );
    } finally {
      dbStmt.free();
    }
  } else if (texture) {
    logDebugMessage(
      `Texture for ${pano.filename} (ID: ${pano.id}) found in cache.`
    );
  }

  if (texture) {
    const newMesh = createPanoramaMesh(texture);

    const oldMesh = scene.children.find(
      (child) =>
        child.type === "Mesh" && child.geometry.type === "SphereGeometry"
    );

    if (oldMesh) {
      newMesh.material.opacity = 0;
      newMesh.material.transparent = true;
      scene.add(newMesh);

      const originalFov = camera.fov;
      gsap.to(camera, {
        fov: Math.max(30, camera.fov - 15),
        duration: 0.5,
        onUpdate: () => camera.updateProjectionMatrix(),
        ease: "power2.inOut",
      });

      gsap
        .timeline()
        .to(oldMesh.material, {
          opacity: 0,
          duration: 0.7,
          ease: "power1.inOut",
          onComplete: () => {
            if (oldMesh.material.map) oldMesh.material.map.dispose();
            if (oldMesh.material) oldMesh.material.dispose();
            if (oldMesh.geometry) oldMesh.geometry.dispose();
            scene.remove(oldMesh);
            logDebugMessage(`Disposed old panorama mesh resources.`);
          },
        })
        .to(
          newMesh.material,
          {
            opacity: 1,
            duration: 0.7,
            ease: "power1.inOut",
          },
          "<"
        )
        .to(
          camera,
          {
            fov: originalFov,
            duration: 0.5,
            onUpdate: () => camera.updateProjectionMatrix(),
            ease: "power2.inOut",
            onComplete: () => {
              isTransitioning = false;
              loadingEl.style.display = "none";
              onPanoramaReady();
            },
          },
          ">-0.4"
        );
    } else {
      displayPanorama(texture);
      if (!options.preserveView) {
        lon = 180;
      }
      lat = 0;
      isTransitioning = false;
      loadingEl.style.display = "none";
      update();
      onPanoramaReady();
    }
  } else {
    loadingEl.textContent = "Error: Texture could not be loaded.";
    logDebugMessage(
      `Failed to load texture for panorama ${pano.filename} (ID: ${pano.id}).`
    );
    isTransitioning = false;
    gsap.to(transitionOverlay, {
      opacity: 0,
      duration: 0.5,
      onComplete: function () {
        loadingEl.style.display = "none";
      },
    });
  }

  if (isTourActive) {
    if (id === getNextTourStep()) {
      advanceTour();
    } else if (id === currentTourPath[currentTourIndex]) {
      tourCurrentStep.textContent = (currentTourIndex + 1).toString();
      updateGroundMarkers();
      updateRoadMarkers();
    } else {
      logDebugMessage("User navigated off tour path. Tour stopped.");
      stopTour();
    }
  }

  updateGroundMarkers();
  updateRoadMarkers();
}

function displayPanorama(texture) {
  const childrenToRemove = [];
  scene.children.forEach((child) => {
    if (child.type === "Mesh" && child.geometry.type === "SphereGeometry") {
      childrenToRemove.push(child);
    }
  });
  childrenToRemove.forEach((child) => scene.remove(child));

  const mesh = createPanoramaMesh(texture);
  scene.add(mesh);
}

export function onWindowResize() {
  if (!camera || !renderer) return;
  camera.aspect = viewerEl.clientWidth / viewerEl.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(viewerEl.clientWidth, viewerEl.clientHeight);
  updateOnScreenDirectionalArrows();
}

export function onDocumentMouseDown(event) {
  isUserInteracting = true;
  onPointerDownMouseX = event.clientX;
  onPointerDownMouseY = event.clientY;
  onPointerDownLon = lon;
  onPointerDownLat = lat;
}

export function onDocumentMouseMove(event) {
  if (isUserInteracting) {
    lon = (onPointerDownMouseX - event.clientX) * 0.1 + onPointerDownLon;
    lat = (event.clientY - onPointerDownMouseY) * 0.1 + onPointerDownLat;
    lat = Math.max(-85, Math.min(85, lat));
    lon = ((lon % 360) + 360) % 360;
    updateOnScreenDirectionalArrows();
  }
}

export function onDocumentMouseUp() {
  isUserInteracting = false; // Ensure this is reset after mouse interaction
}

export function onDocumentTouchStart(event) {
  if (event.touches.length === 1) {
    isUserInteracting = true;
    onPointerDownMouseX = event.touches[0].pageX;
    onPointerDownMouseY = event.touches[0].pageY;
    onPointerDownLon = lon;
    onPointerDownLat = lat;
  }
}
export function onDocumentTouchMove(event) {
  if (event.touches.length === 1 && isUserInteracting) {
    lon =
      (onPointerDownMouseX - event.touches[0].pageX) * 0.1 + onPointerDownLon;
    lat =
      (event.touches[0].pageY - onPointerDownMouseY) * 0.1 + onPointerDownLat;

    lat = Math.max(-85, Math.min(85, lat));
    lon = ((lon % 360) + 360) % 360;
    updateOnScreenDirectionalArrows();
  }
}
export function onDocumentTouchEnd() {
  isUserInteracting = false; // Ensure this is reset after touch interaction
}

export function onDocumentWheel(event) {
  if (!camera) return;
  const newFov = camera.fov + event.deltaY * 0.05;
  camera.fov = Math.max(30, Math.min(90, newFov));
  camera.updateProjectionMatrix();
}

// Update in animate() function
export function animate() {
  requestAnimationFrame(animate);
  
  // Calculate camera movement
  const cameraMovement = Math.abs(lon - lastCameraLon);
  lastCameraLon = lon;
  
  // Update arrow visibility state
  if (cameraMovement > cameraMovementThreshold) {
    arrowVisibilityTimer = arrowVisibilityTimeout;
  } else if (arrowVisibilityTimer > 0) {
    arrowVisibilityTimer--;
  }
  
  // Update arrows
  if (roadMarkers.length > 0) {
    const visible = arrowVisibilityTimer > 0;
    
    roadMarkers.forEach((arrowMesh) => {
      // Position scaling
      const arrowWorldPos = new THREE.Vector3();
      arrowMesh.getWorldPosition(arrowWorldPos);
      const cameraWorldPos = new THREE.Vector3();
      camera.getWorldPosition(cameraWorldPos);
      const distance = arrowWorldPos.distanceTo(cameraWorldPos);
      const baseScaleFactor = 0.003;
      const scale = distance * baseScaleFactor * (camera.fov / 75);
      arrowMesh.scale.setScalar(scale);
      
      // Camera-aligned rotation
      arrowMesh.lookAt(camera.position);
      
      // Dynamic opacity based on camera movement
      const minOpacity = 0.1;
      const maxOpacity = 0.9;
      const opacityFactor = Math.min(1, arrowVisibilityTimer / 30);
      const targetOpacity = minOpacity + (maxOpacity - minOpacity) * opacityFactor;
      
      arrowMesh.material.opacity = THREE.MathUtils.lerp(
        arrowMesh.material.opacity, 
        targetOpacity, 
        0.1
      );
    });
  }
  
  update();
}

export function update() {
  if (!camera || !renderer || !scene) return;
  const currentLat = isFinite(lat) ? lat : 0;
  const currentLon = isFinite(lon) ? lon : 0;

  phi = THREE.MathUtils.degToRad(90 - currentLat);
  theta = THREE.MathUtils.degToRad(currentLon);

  camera.target.x = Math.sin(phi) * Math.cos(theta);
  camera.target.y = Math.cos(phi);
  camera.target.z = Math.sin(phi) * Math.sin(theta);

  camera.lookAt(camera.target);
  compassEl.style.transform = `rotate(${currentLon}deg)`;
  renderer.render(scene, camera);
}

export function onPanoramaReady() {
  isTransitioning = false;
  loadingEl.style.display = "none";
  updateOnScreenDirectionalArrows();
}

export async function setCurrentHeading() {
  if (!currentPanorama || !db) {
    logDebugMessage("No panorama loaded or DB not ready to set heading.");
    return;
  }

  const confirmed = confirm(
    `Set current view (${lon.toFixed(1)}°) as heading for ${
      currentPanorama.filename
    }?`
  );
  if (!confirmed) {
    logDebugMessage("Setting heading cancelled.");
    return;
  }

  const newHeading = lon;

  try {
    const stmt = db.prepare(
      "UPDATE panoramas SET heading = :heading WHERE id = :id"
    );
    stmt.bind({ ":heading": newHeading, ":id": currentPanorama.id });
    stmt.step();
    stmt.free();

    currentPanorama.heading = newHeading;
    logDebugMessage(
      `Set heading for ${currentPanorama.filename} (ID: ${
        currentPanorama.id
      }) to ${newHeading.toFixed(1)}°.`
    );
    alert(`Heading saved: ${newHeading.toFixed(1)}°`);
    infoPanel.innerHTML = `Image: ${
      currentPanorama.filename
    }<br>Position: ${currentPanorama.lat.toFixed(
      6
    )}, ${currentPanorama.lng.toFixed(
      6
    )}<br>Heading: ${currentPanorama.heading.toFixed(1)}°<br>Street: ${
      currentPanorama.streetName || "Unknown"
    }<br>Connections: ${currentPanorama.connections.join(", ")}`;
  } catch (e) {
    console.error("Error setting current heading:", e);
    logDebugMessage(`Error setting heading: ${e.message}`);
    alert("Failed to set heading. See debug console.");
  }
}

export function calculateConnections() {
  if (!db) {
    logDebugMessage("DB not ready for calculateConnections.");
    return;
  }
  if (panoramas.length < 2) {
    logDebugMessage("Not enough panoramas to calculate connections.");
    return;
  }

  try {
    db.run("DELETE FROM connections");
    logDebugMessage("Cleared existing connections from DB. Recalculating...");
  } catch (e) {
    logDebugMessage(`Error clearing connections from DB: ${e.message}`);
    console.error("Error clearing connections:", e);
  }

  panoramas.forEach((pano) => (pano.connections = []));
  logDebugMessage("Calculating connections...");

  for (let i = 0; i < panoramas.length; i++) {
    const panoA = panoramas[i];
    if (!isFinite(panoA.lat) || !isFinite(panoA.lng)) {
      logDebugMessage(
        `Skipping connection calculation for ${panoA.filename} due to invalid coordinates.`
      );
      continue;
    }

    let nearbyConnections = [];

    for (let j = 0; j < panoramas.length; j++) {
      if (i === j) continue;
      const panoB = panoramas[j];

      if (!isFinite(panoB.lat) || !isFinite(panoB.lng)) {
        console.warn(
          `Skipping distance calculation between ${panoA.filename} and ${panoB.filename} due to invalid/missing coordinates for Pano B.`
        );
        continue;
      }

      const distance = calculateDistance(
        panoA.lat,
        panoA.lng,
        panoB.lat,
        panoB.lng
      );

      if (isFinite(distance) && distance <= MAX_CONNECTION_DISTANCE) {
        nearbyConnections.push({ pano: panoB, distance: distance });
      }
    }

    nearbyConnections.sort((a, b) => a.distance - b.distance);

    const addedConnectionIds = new Set();

    if (nearbyConnections.length > 0) {
      const closestPano = nearbyConnections[0].pano;
      if (!panoA.connections.includes(closestPano.id)) {
        panoA.connections.push(closestPano.id);
        addedConnectionIds.add(closestPano.id);
        logDebugMessage(
          `Added closest connection for ${panoA.filename} to ${
            closestPano.filename
          } (${closestPano.id}) at ${nearbyConnections[0].distance.toFixed(
            2
          )}m.`
        );
      }
    }

    for (const conn of nearbyConnections) {
      if (addedConnectionIds.has(conn.pano.id)) continue;

      const bearingToB = calculateBearing(
        panoA.lat,
        panoA.lng,
        conn.pano.lat,
        conn.pano.lng
      );

      let isUniqueAngle = true;
      for (const existingConnId of panoA.connections) {
        const existingConnPano = panoramas.find((p) => p.id === existingConnId);
        if (existingConnPano) {
          const bearingToExisting = calculateBearing(
            panoA.lat,
            panoA.lng,
            existingConnPano.lat,
            existingConnPano.lng
          );
          let angleDiff = Math.abs(bearingToB - bearingToExisting);
          const normalizedAngleDiff = Math.min(angleDiff, 360 - angleDiff);

          if (normalizedAngleDiff < ANGLE_DIFFERENCE_THRESHOLD) {
            isUniqueAngle = false;
            break;
          }
        }
      }

      if (isUniqueAngle) {
        panoA.connections.push(conn.pano.id);
        addedConnectionIds.add(conn.pano.id);
        logDebugMessage(
          `Added divergent connection for ${panoA.filename} to ${
            conn.pano.filename
          } (${conn.pano.id}) at ${conn.distance.toFixed(
            2
          )}m (bearing: ${bearingToB.toFixed(1)}).`
        );
      }
    }

    if (panoA.connections.length === 0) {
      logDebugMessage(
        `Warning: Panorama ${panoA.filename} (ID: ${panoA.id}) has no automatic connections.`
      );
    }
  }

  const stmt = db.prepare(
    "INSERT OR IGNORE INTO connections (panorama_id_from, panorama_id_to) VALUES (:from, :to)"
  );
  for (const pano of panoramas) {
    if (!pano.id) continue;
    for (const connId of pano.connections) {
      stmt.run({ ":from": pano.id, ":to": connId });
    }
  }
  stmt.free();
  logDebugMessage("Connections recalculated and saved to database.");
}

export function updateGroundMarkers() {
  groundMarkerGroup.clear();
  groundMarkers = [];

  if (!currentPanorama || !scene) return;

  const connections = currentPanorama.connections
    .map((connId) => panoramas.find((p) => p.id === connId))
    .filter(
      (connPano) =>
        connPano &&
        isFinite(connPano.lat) &&
        isFinite(connPano.lng) &&
        connPano.id !== currentPanorama.id
    );

  connections.forEach((connPano) => {
    const bearing = calculateBearing(
      currentPanorama.lat,
      currentPanorama.lng,
      connPano.lat,
      connPano.lng
    );

    const radBearing = THREE.MathUtils.degToRad(bearing);
    const markerDistance = 5;
    const x = markerDistance * Math.sin(radBearing);
    const z = markerDistance * Math.cos(radBearing);
    const y = -490;

    const geometry = new THREE.PlaneGeometry(40, 40);
    const material = new THREE.MeshBasicMaterial({
      color:
        isTourActive && connPano.id === getNextTourStep() ? 0x00ff00 : 0xff0000,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
    });

    const marker = new THREE.Mesh(geometry, material);
    marker.position.set(x, y, z);
    marker.lookAt(0, y, 0);
    marker.rotateX(Math.PI / 2);
    marker.userData = {
      panoId: connPano.id,
      isTourStep: isTourActive && connPano.id === getNextTourStep(),
    };

    groundMarkers.push(marker);
    groundMarkerGroup.add(marker);
  });
}

// Update in updateRoadMarkers() function
export function updateRoadMarkers() {
  roadMarkerGroup.clear();
  roadMarkers = [];
  
  if (!currentPanorama || !scene) return;
  
  const connections = currentPanorama.connections
    .map((connId) => panoramas.find((p) => p.id === connId))
    .filter((connPano) => 
      connPano &&
      isFinite(connPano.lat) &&
      isFinite(connPano.lng) &&
      connPano.id !== currentPanorama.id
    );
  
  if (connections.length < 1) {
    roadMarkerVisible = false;
    return;
  }
  
  // Only show arrows at intersections (2+ connections) or during tours
  const isIntersection = connections.length > 1;
  if (!isIntersection && !isTourActive) {
    roadMarkerVisible = false;
    return;
  }
  
  roadMarkerVisible = true;
  
  connections.forEach((connPano) => {
    const bearing = calculateBearing(
      currentPanorama.lat,
      currentPanorama.lng,
      connPano.lat,
      connPano.lng
    );
    
    const distance = calculateDistance(
      currentPanorama.lat,
      currentPanorama.lng,
      connPano.lat,
      connPano.lng
    );
    
    const radBearing = THREE.MathUtils.degToRad(bearing);
    const markerDistance = 480;
    const yOffset = -460;
    
    const x = markerDistance * Math.sin(radBearing);
    const z = markerDistance * Math.cos(radBearing);
    const y = yOffset;
    
    // Create arrow with dynamic properties
    const arrowMaterial = new THREE.MeshBasicMaterial({
      color: 0xffff00,
      transparent: true,
      opacity: 0.1, // Start nearly transparent
      depthTest: false
    });
    
    const arrowMesh = new THREE.Mesh(createArrowGeometry(), arrowMaterial);
    arrowMesh.position.set(x, y, z);
    arrowMesh.rotation.y = radBearing;
    
    // Add direction indicator
    const directionIndicator = new THREE.Mesh(
      new THREE.ConeGeometry(15, 30, 4),
      new THREE.MeshBasicMaterial({ color: 0xff0000 })
    );
    directionIndicator.position.z = 25;
    directionIndicator.rotation.x = Math.PI/2;
    arrowMesh.add(directionIndicator);
    
    // Store connection data
    arrowMesh.userData = {
      panoId: connPano.id,
      streetName: connPano.streetName || `Pano ${connPano.id}`,
      isTourStep: isTourActive && connPano.id === getNextTourStep(),
      direction: bearing,
      distance: distance
    };
    
    // Highlight tour steps
    if (arrowMesh.userData.isTourStep) {
      arrowMesh.material.color.set(0x00ff00);
      directionIndicator.material.color.set(0x00ff00);
    }
    
    roadMarkers.push(arrowMesh);
    roadMarkerGroup.add(arrowMesh);
  });
}

function getCardinalDirection(bearing, precision = 8) {
  // Validate input
  if (typeof bearing !== 'number' || !isFinite(bearing)) {
    console.warn('Invalid bearing value:', bearing);
    return 'N/A';
  }
  
  // Normalize bearing to 0-360 range
  bearing = ((bearing % 360) + 360) % 360;
  
  // Define direction sectors with interpolation
  const SECTORS = [
    { min: 348.75, max: 11.25, abbr: 'N', name: 'North' },
    { min: 11.25, max: 33.75, abbr: 'NNE', name: 'North-Northeast' },
    { min: 33.75, max: 56.25, abbr: 'NE', name: 'Northeast' },
    { min: 56.25, max: 78.75, abbr: 'ENE', name: 'East-Northeast' },
    { min: 78.75, max: 101.25, abbr: 'E', name: 'East' },
    { min: 101.25, max: 123.75, abbr: 'ESE', name: 'East-Southeast' },
    { min: 123.75, max: 146.25, abbr: 'SE', name: 'Southeast' },
    { min: 146.25, max: 168.75, abbr: 'SSE', name: 'South-Southeast' },
    { min: 168.75, max: 191.25, abbr: 'S', name: 'South' },
    { min: 191.25, max: 213.75, abbr: 'SSW', name: 'South-Southwest' },
    { min: 213.75, max: 236.25, abbr: 'SW', name: 'Southwest' },
    { min: 236.25, max: 258.75, abbr: 'WSW', name: 'West-Southwest' },
    { min: 258.75, max: 281.25, abbr: 'W', name: 'West' },
    { min: 281.25, max: 303.75, abbr: 'WNW', name: 'West-Northwest' },
    { min: 303.75, max: 326.25, abbr: 'NW', name: 'Northwest' },
    { min: 326.25, max: 348.75, abbr: 'NNW', name: 'North-Northwest' }
  ];
  
  // Find matching sector
  for (const sector of SECTORS) {
    if (sector.min > sector.max) {
      // Handle wrap-around (north)
      if (bearing >= sector.min || bearing < sector.max) {
        return precision >= 16 ? sector.abbr : 
               precision === 4 ? sector.name : 
               sector.abbr.replace(/(NNE|ENE|ESE|SSE|SSW|WSW|WNW|NNW)/g, (m) => 
                 m[0] + m[2]); // Simplify to 8-point
      }
    } else if (bearing >= sector.min && bearing < sector.max) {
      return precision >= 16 ? sector.abbr : 
             precision === 4 ? sector.name : 
             sector.abbr.replace(/(NNE|ENE|ESE|SSE|SSW|WSW|WNW|NNW)/g, (m) => 
               m[0] + m[2]); // Simplify to 8-point
    }
  }
  
  return 'N'; // Fallback to North
}

function handleRoadMarkerClick(arrowMesh) {
  if (isTransitioning) return;

  const targetPanoId = arrowMesh.userData.panoId;
  const targetPano = panoramas.find((p) => p.id === targetPanoId);

  if (targetPano) {
    logDebugMessage(
      `3D arrow click: Navigating to ${targetPano.filename} (ID: ${targetPano.id})`
    );

    const arrowPosition = new THREE.Vector3();
    arrowMesh.getWorldPosition(arrowPosition);

    const arrowProjected = new THREE.Vector3(
      arrowPosition.x,
      0,
      arrowPosition.z
    );
    const angleToArrow = Math.atan2(arrowProjected.x, arrowProjected.z);
    lon = THREE.MathUtils.radToDeg(angleToArrow);
    lat = 0;

    loadPanorama(targetPano.id, { preserveView: true });
  }
}

function setupSceneInteraction() {
  const raycaster = new THREE.Raycaster();
  const mouse = new THREE.Vector2();
  let hoveredArrow = null;

  function onMouseMove(event) {
    if (isUserInteracting || isTransitioning) {
      // Only check for hover if not dragging or transitioning
      if (hoveredArrow) {
        hoveredArrow.material.color.setHex(hoveredArrow.userData.originalColor);
        if (hoveredArrow.userData.isTourStep) {
          hoveredArrow.material.color.set(0x00ff00);
        }
        hoveredArrow = null;
      }
      return;
    }

    const rect = viewerEl.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(mouse, camera);

    const interactiveObjects = roadMarkers;

    const intersects = raycaster.intersectObjects(interactiveObjects, true);

    let newHoveredArrow = null;
    if (intersects.length > 0) {
      newHoveredArrow = intersects[0].object;
    }

    if (hoveredArrow && hoveredArrow !== newHoveredArrow) {
      hoveredArrow.material.color.setHex(hoveredArrow.userData.originalColor);
      if (hoveredArrow.userData.isTourStep) {
        hoveredArrow.material.color.set(0x00ff00);
      }
      hoveredArrow = null;
    }

    if (newHoveredArrow && newHoveredArrow !== hoveredArrow) {
      hoveredArrow = newHoveredArrow;
      hoveredArrow.material.color.set(0xffa500); // Orange on hover
    }
  }

  function onMouseClick(event) {
    if (isTransitioning || isUserInteracting) return; // Prevent clicks while dragging or transitioning

    const rect = viewerEl.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(mouse, camera);

    const arrowIntersects = raycaster.intersectObjects(roadMarkers, true);
    if (arrowIntersects.length > 0) {
      handleRoadMarkerClick(arrowIntersects[0].object);
      return;
    }

    const groundIntersects = raycaster.intersectObjects(
      groundMarkerGroup.children
    );
    if (groundIntersects.length > 0) {
      handleGroundMarkerClick(groundIntersects[0].object);
    }
  }

  viewerEl.addEventListener("mousemove", onMouseMove);
  viewerEl.addEventListener("click", onMouseClick, false); // This is for single clicks on markers
}

export function startTour(destinationId) {
  if (!currentPanorama || isTransitioning) return;

  buildNavigationGraph();
  const path = findShortestPath(currentPanorama.id, destinationId);

  if (path.length < 2) {
    logDebugMessage("No valid path found to destination");
    alert("No valid path found to the destination panorama.");
    return;
  }

  tourDestinationId = destinationId;
  currentTourPath = path;
  currentTourIndex = 0;
  isTourActive = true;

  tourGuidance.style.display = "block";
  tourInstruction.textContent = "Following tour path";
  tourCurrentStep.textContent = (currentTourIndex + 1).toString();
  tourTotalSteps.textContent = path.length.toString();

  logDebugMessage(`Tour started! Path: ${path.join(" → ")}`);
  if (currentPanorama.id !== currentTourPath[0]) {
    loadPanorama(currentTourPath[0], { preserveView: true });
  } else {
    updateGroundMarkers();
    updateRoadMarkers();
    updateOnScreenDirectionalArrows();
    orientCameraToNextTourStep();
  }
}

export function stopTour() {
  isTourActive = false;
  currentTourPath = [];
  currentTourIndex = 0;
  tourDestinationId = null;
  tourGuidance.style.display = "none";
  logDebugMessage("Tour stopped.");
  updateGroundMarkers();
  updateRoadMarkers();
}

export function getNextTourStep() {
  if (!isTourActive || currentTourIndex >= currentTourPath.length - 1) {
    return null;
  }
  return currentTourPath[currentTourIndex + 1];
}

function advanceTour() {
  if (!isTourActive) return;

  currentTourIndex++;
  tourCurrentStep.textContent = (currentTourIndex + 1).toString();

  if (currentTourIndex >= currentTourPath.length - 1) {
    isTourActive = false;
    tourGuidance.style.display = "none";
    logDebugMessage("Tour completed!");
    alert("You've reached your destination!");
    updateGroundMarkers();
    updateRoadMarkers();
    return;
  }
  orientCameraToNextTourStep();
  updateGroundMarkers();
  updateRoadMarkers();
}

function orientCameraToNextTourStep() {
  const nextStepId = getNextTourStep();
  if (!nextStepId || !currentPanorama) return;

  const nextPano = panoramas.find((p) => p.id === nextStepId);
  if (nextPano) {
    const bearingToNext = calculateBearing(
      currentPanorama.lat,
      currentPanorama.lng,
      nextPano.lat,
      nextPano.lng
    );
    gsap.to(this, {
      lon: bearingToNext,
      duration: 1,
      ease: "power2.out",
      onUpdate: update,
    });
    logDebugMessage(
      `Orienting camera towards next tour step: ${nextPano.filename}`
    );
  }
}

function findPanoramaInViewDirectionByClick(
  currentLon,
  currentLat,
  clickScreenY
) {
  if (!currentPanorama) return null;

  const currentPanoLat = currentPanorama.lat;
  const currentPanoLng = currentPanorama.lng;

  const allOtherPanoramas = panoramas.filter(
    (p) => p.id !== currentPanorama.id && isFinite(p.lat) && isFinite(p.lng)
  );

  if (allOtherPanoramas.length === 0) {
    logDebugMessage(
      "findPanoramaInViewDirectionByClick: No other panoramas available to navigate to."
    );
    return null;
  }

  let eligiblePanoramas = [];

  const TOP_SKIP_5_THRESHOLD = 0.3;
  const MIDDLE_SKIP_3_THRESHOLD = 0.6;

  let desiredSkipLevel;
  let skipMessage;

  if (clickScreenY < TOP_SKIP_5_THRESHOLD) {
    desiredSkipLevel = 5;
    skipMessage = "Skip 5 photos";
  } else if (clickScreenY < MIDDLE_SKIP_3_THRESHOLD) {
    desiredSkipLevel = 3;
    skipMessage = "Skip 3 photos";
  } else {
    desiredSkipLevel = 1;
    skipMessage = "Go to next photo";
  }
  logDebugMessage(
    `Double-click detected at Y:${clickScreenY.toFixed(
      2
    )}. Aiming for: ${skipMessage}`
  );

  const MAX_BEARING_DIFF_SEARCH = 90;
  const MAX_SEARCH_DISTANCE = 150;

  for (const pano of allOtherPanoramas) {
    const bearingToPano = calculateBearing(
      currentPanoLat,
      currentPanoLng,
      pano.lat,
      pano.lng
    );
    let angleDiff = Math.abs(bearingToPano - currentLon);
    angleDiff = Math.min(angleDiff, 360 - angleDiff);

    if (angleDiff <= MAX_BEARING_DIFF_SEARCH) {
      const distance = calculateDistance(
        currentPanoLat,
        currentPanoLng,
        pano.lat,
        pano.lng
      );
      if (distance > 0 && distance <= MAX_SEARCH_DISTANCE) {
        eligiblePanoramas.push({
          pano: pano,
          distance: distance,
          bearingDiff: angleDiff,
        });
      }
    }
  }

  eligiblePanoramas.sort((a, b) => {
    if (a.distance !== b.distance) {
      return a.distance - b.distance;
    }
    return a.bearingDiff - b.bearingDiff;
  });

  if (eligiblePanoramas.length === 0) {
    logDebugMessage(
      "findPanoramaInViewDirectionByClick: No eligible panoramas found within search parameters."
    );
    return null;
  }

  let targetIndex = desiredSkipLevel - 1;
  if (targetIndex >= eligiblePanoramas.length) {
    targetIndex = eligiblePanibable.length - 1; // Corrected typo here
    logDebugMessage(
      `Adjusted skip level to ${
        targetIndex + 1
      } as desired skip (${desiredSkipLevel}) was too far.`
    );
  }

  const selectedPano = eligiblePanoramas[targetIndex].pano;
  logDebugMessage(
    `Selected for jump (Y:${clickScreenY.toFixed(
      2
    )}, desired skip:${desiredSkipLevel}, actual skip:${targetIndex + 1}): ${
      selectedPano.filename
    } (ID: ${selectedPano.id}) at ${eligiblePanoramas[
      targetIndex
    ].distance.toFixed(2)}m.`
  );
  return selectedPano;
}

// Update in handleDoubleClick()
function handleDoubleClick(event) {
  if (isTransitioning || isUserInteracting) return;
  
  const rect = viewerEl.getBoundingClientRect();
  const clickX = (event.clientX - rect.left) / rect.width;
  const clickY = (event.clientY - rect.top) / rect.height;
  
  // Activate arrows temporarily
  arrowVisibilityTimer = arrowVisibilityTimeout;
  
  // Find best arrow to navigate to
  let bestArrow = null;
  let bestDot = -Infinity;
  
  const mouse = new THREE.Vector2(
    (clickX * 2) - 1,
    -(clickY * 2) + 1
  );
  
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(mouse, camera);
  
  const intersects = raycaster.intersectObjects(roadMarkers);
  
  if (intersects.length > 0) {
    bestArrow = intersects[0].object;
  } else {
    // Fallback to closest arrow in view direction
    const viewDirection = new THREE.Vector3();
    raycaster.ray.direction(viewDirection);
    
    roadMarkers.forEach(arrow => {
      const arrowDirection = new THREE.Vector3();
      arrow.getWorldDirection(arrowDirection);
      const dot = viewDirection.dot(arrowDirection);
      
      if (dot > bestDot) {
        bestDot = dot;
        bestArrow = arrow;
      }
    });
  }
  
  if (bestArrow) {
    const targetPanoId = bestArrow.userData.panoId;
    const targetPano = panoramas.find(p => p.id === targetPanoId);
    
    if (targetPano) {
      // Orient camera toward arrow before transition
      gsap.to(this, {
        lon: bestArrow.userData.direction,
        duration: 0.8,
        ease: "power2.out",
        onUpdate: update,
        onComplete: () => {
          loadPanorama(targetPanoId, { preserveView: true });
        }
      });
      
      navStatus.textContent = `Navigating to ${targetPano.filename}`;
      navStatus.style.display = "block";
      
      setTimeout(() => {
        navStatus.style.display = "none";
      }, 3000);
      return;
    }
  }
  
  // Fallback to spatial navigation if no arrow found
  const targetPano = findPanoramaInViewDirectionByClick(lon, lat, clickY);
  if (targetPano) {
    loadPanorama(targetPano.id, { preserveView: true });
  }
}

init();
