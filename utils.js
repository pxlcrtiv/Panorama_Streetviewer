// utils.js

/**
 * Calculates the distance between two geographical coordinates using Turf.js
 * @param {number} lat1 Latitude of point 1
 * @param {number} lon1 Longitude of point 1
 * @param {number} lat2 Latitude of point 2
 * @param {number} lon2 Longitude of point 2
 * @returns {number} Distance in meters
 */
export function calculateDistance(lat1, lon1, lat2, lon2) {
    if (typeof turf !== 'undefined') {
        try {
            const from = turf.point([lon1, lat1]);
            const to = turf.point([lon2, lat2]);
            return turf.distance(from, to, { units: 'meters' });
        } catch (e) {
            console.error("Turf.js distance calculation failed:", e);
            // Fallback to Haversine if Turf fails
            return haversineDistance(lat1, lon1, lat2, lon2);
        }
    }
    
    // Fallback to Haversine formula if Turf not available
    return haversineDistance(lat1, lon1, lat2, lon2);
}

/**
 * Haversine fallback distance calculation
 */
function haversineDistance(lat1, lon1, lat2, lon2) {
    const R = 6371e3; // Earth radius in meters
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;
    
    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    
    return R * c;
}

/**
 * Calculates the initial bearing from point 1 to point 2 using Turf.js
 * @param {number} lat1 Latitude of point 1
 * @param {number} lon1 Longitude of point 1
 * @param {number} lat2 Latitude of point 2
 * @param {number} lon2 Longitude of point 2
 * @returns {number} Bearing in degrees (0-360)
 */
export function calculateBearing(lat1, lon1, lat2, lon2) {
    if (typeof turf !== 'undefined') {
        try {
            const from = turf.point([lon1, lat1]);
            const to = turf.point([lon2, lat2]);
            return turf.bearing(from, to);
        } catch (e) {
            console.error("Turf.js bearing calculation failed:", e);
            // Fallback to simpleBearing if Turf fails
            return simpleBearing(lat1, lon1, lat2, lon2);
        }
    }
    
    // Fallback to basic bearing calculation
    return simpleBearing(lat1, lon1, lat2, lon2);
}

/**
 * This function was previously used for ExifReader, but is now bypassed
 * as EXIF parsing logic is handled directly in db.js's loadImageWithExif for exif-js.
 * It's kept here as a placeholder for any future need.
 */
export function parseExifGPSData() {
    console.warn("parseExifGPSData in utils.js is currently not used for EXIF extraction in db.js.");
    return null; 
}

// --- Debounce/Queue for Reverse Geocoding ---
// Increased delay to be more lenient with Nominatim's usage policy (1 request per second typically)
const GEOCODE_DELAY_MS = 1500; 
let geocodeQueue = [];
let isProcessingQueue = false;

function processGeocodeQueue() {
    if (geocodeQueue.length === 0 || isProcessingQueue) {
        return;
    }

    isProcessingQueue = true;
    const { url, resolve, reject, logMessage, retryCount = 0 } = geocodeQueue.shift();

    const currentDelay = GEOCODE_DELAY_MS * (retryCount + 1); // Exponential back-off for retries

    setTimeout(async () => {
        try {
            // console.log(`[Reverse Geocode Queue] Sending request (Attempt ${retryCount + 1}, Delay: ${currentDelay}ms): ${logMessage}`);

            const response = await fetch(url, {
                headers: {
                    // It's important to provide a valid User-Agent for Nominatim requests
                    // Replace with your actual website/email for good practice and compliance
                    'User-Agent': '360PanoramaViewer/1.0 (https://your-website.com/viewer; your-email@example.com)' 
                }
            });

            if (!response.ok) {
                if (response.status === 429 && retryCount < 5) { // Max 5 retries for rate limits
                    console.warn(`Reverse geocoding: Rate limit hit (429 Too Many Requests) for ${logMessage}. Retrying after delay.`);
                    geocodeQueue.unshift({ url, resolve, reject, logMessage, retryCount: retryCount + 1 }); 
                    // No need for separate timeout here, processGeocodeQueue will call itself after isProcessingQueue is reset
                } else if (response.status >= 500 && retryCount < 3) { // Server errors, allow a few retries
                    console.warn(`Reverse geocoding: Server error (${response.status}) for ${logMessage}. Retrying after delay.`);
                    geocodeQueue.unshift({ url, resolve, reject, logMessage, retryCount: retryCount + 1 });
                }
                else {
                    throw new Error(`HTTP error: ${response.status} - ${response.statusText}`);
                }
            } else {
                const data = await response.json();
                if (data && data.display_name) {
                    resolve(data); // Resolve with the full data object
                } else {
                    resolve(null); // No detailed location found
                }
            }
        } catch (error) {
            console.error(`Reverse geocoding error for ${logMessage}:`, error);
            reject("Unknown Location (Geocoding Error)");
        } finally {
            isProcessingQueue = false;
            // Only process next item if the current one was successfully resolved/rejected
            // or if it was a final failure after retries.
            // If it was a retry for 429/5xx, it was re-added to the queue.
            if (geocodeQueue.length > 0) {
                processGeocodeQueue(); 
            }
        }
    }, currentDelay);
}

/**
 * Reverse geocodes a given lat/lng coordinate with rate limiting.
 * @param {number} lat Latitude
 * @param {number} lng Longitude
 * @returns {Promise<object|string>} Raw Nominatim data object or error string
 */
export function reverseGeocode(lat, lng) {
    if (!isFinite(lat) || !isFinite(lng)) {
        return Promise.resolve("Invalid Location");
    }

    if (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) {
        return Promise.resolve("Null Island (No real location)");
    }

    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18`; // Request higher zoom for street details
    const logMessage = `Lat: ${lat.toFixed(6)}, Lng: ${lng.toFixed(6)}`;

    return new Promise((resolve, reject) => {
        geocodeQueue.push({ url, resolve, reject, logMessage });
        if (!isProcessingQueue) { // Start processing if not already running
            processGeocodeQueue();
        }
    });
}


/**
 * Processes Nominatim result to extract a user-friendly street address.
 * THIS FUNCTION IS NOW LESS AGGRESSIVE ABOUT TRIMMING AND TRIES TO PROVIDE MORE CONTEXT.
 * @param {object} nominatimData The full JSON response from Nominatim reverse geocode.
 * @returns {string} Formatted address string.
 */
export function formatAddressFromNominatim(nominatimData) {
    if (!nominatimData || !nominatimData.address) {
        return "Unknown Location";
    }

    const address = nominatimData.address;
    let parts = [];

    // Prioritize specific address components
    if (address.house_number && address.road) {
        parts.push(`${address.house_number} ${address.road}`);
    } else if (address.road) {
        parts.push(address.road);
    } else if (address.pedestrian) { 
        parts.push(address.pedestrian);
    } else if (address.footway) {
        parts.push(address.footway);
    }

    // Add higher-level components if they provide additional context and are not redundant
    // Use a set to track added parts to avoid duplication if multiple keys contain similar info
    const addedParts = new Set(parts.map(p => p.toLowerCase()));

    const addPart = (part, checkRedundancy = true) => {
        if (part && (!checkRedundancy || !addedParts.has(part.toLowerCase()))) {
            parts.push(part);
            addedParts.add(part.toLowerCase());
        }
    };

    // Add intersection details if available (Nominatim's "description" or "name" for junctions)
    if (nominatimData.name && nominatimData.name.toLowerCase().includes("junction") || nominatimData.osm_type === 'node' && nominatimData.osm_id && (address.road || address.pedestrian || address.footway) ) {
         // If it's a junction and we have a road, try to include the junction name if it's descriptive.
         // This is a heuristic and might need fine-tuning.
         // For now, let's just make sure the primary road is there.
    }
    
    // Add other relevant address elements, avoiding generic terms like "unnamed road", "up"
    const commonSkippedTerms = new Set(['unnamed road', 'up', 'down', 'left', 'right', 'here', 'location']);

    // Suburb, neighborhood, city, town, village
    addPart(address.suburb);
    addPart(address.neighbourhood);
    addPart(address.city || address.town || address.village);
    addPart(address.county);
    addPart(address.state); // Add state if it's not too verbose for the context

    // Filter out parts that are too generic or are common non-address terms
    parts = parts.filter(p => p.trim().length > 0 && !commonSkippedTerms.has(p.trim().toLowerCase()));

    // If no specific address parts were found, try to extract from display_name
    if (parts.length === 0 && nominatimData.display_name) {
        const displayParts = nominatimData.display_name.split(',').map(p => p.trim());
        let foundStreet = false;
        for (const part of displayParts) {
            if (part.match(/^(st|rd|ave|blvd|ln|dr|ct|pl|wy|street|road|avenue|boulevard|lane|drive|way|court|place)\.?$/i) || part.match(/^[0-9]+ /) && part.match(/(street|road|avenue|boulevard|lane|drive|way|court|place|st|rd|ave|blvd|ln|dr|ct|pl|wy)\.?$/i)) {
                addPart(part, false); // Add directly, don't check redundancy as it's the primary part
                foundStreet = true;
            } else if (!foundStreet && !part.match(/(country|state|region|postcode|zip|district|borough|county|administrative|area|republic|kingdom)/i)) {
                // If no street found yet, add other descriptive parts up to a limit
                addPart(part, false);
            }
            if (parts.length >= 3 && foundStreet) break; // Limit parts if a street is found
            if (parts.length >= 4 && !foundStreet) break; // Limit more generic parts
        }
    }

    if (parts.length > 0) {
        // Remove trailing redundant elements like city being repeated at the end of a detailed address
        // This is a common cleanup. For example, "123 Main St, Springfield, Springfield, IL"
        if (parts.length >= 2 && parts[parts.length - 1].toLowerCase() === parts[parts.length - 2].toLowerCase()) {
            parts.pop();
        }
        return parts.join(', ');
    }
    
    // Final fallback to the full display_name if nothing useful could be parsed,
    // but try to remove country if it's the very last part and the string is long
    if (nominatimData.display_name) {
        const displayName = nominatimData.display_name;
        const lastCommaIndex = displayName.lastIndexOf(',');
        if (lastCommaIndex !== -1 && displayName.length - lastCommaIndex > 2 && displayName.length - lastCommaIndex < 20 && displayName.substring(lastCommaIndex + 1).trim().match(/^[A-Z]{2,3}$|^[A-Z][a-z]+( Republic| Kingdom)?$/)) {
             // Heuristic: if last part is short (likely country/state) or just 2-3 uppercase letters
             return displayName.substring(0, lastCommaIndex).trim();
        }
        return displayName;
    }

    return "Unknown Location";
}