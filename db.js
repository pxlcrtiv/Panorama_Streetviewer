// db.js
import { debugPanel, loadingEl, fileSelector, fileInput } from './viewer.js';
import { panoramas, currentPanorama, imageCache, isTransitioning, currentDbFileName, setCurrentDbFileName, loadPanorama, calculateConnections, logDebugMessage } from './viewer.js';
import { updateMapMarkers, map } from './map.js';

let db; // Local variable to hold the SQLite database instance

export async function initDB(dbFileArrayBuffer = null) {
    try {
        const SQL = await initSqlJs({
            locateFile: (file) =>
                `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.6.2/${file}`,
        });

        if (dbFileArrayBuffer && dbFileArrayBuffer.byteLength > 0) {
            db = new SQL.Database(new Uint8Array(dbFileArrayBuffer));
            logDebugMessage(`Database loaded from file: ${currentDbFileName}.`);
        } else {
            db = new SQL.Database();
            db.run(`CREATE TABLE IF NOT EXISTS panoramas (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT,
                image_data BLOB,
                lat REAL,
                lng REAL,
                heading REAL
            )`);
            db.run(`CREATE TABLE IF NOT EXISTS connections (
                panorama_id_from INTEGER,
                panorama_id_to INTEGER,
                PRIMARY KEY (panorama_id_from, panorama_id_to),
                FOREIGN KEY (panorama_id_from) REFERENCES panoramas(id),
                FOREIGN KEY (panorama_id_to) REFERENCES panoramas(id)
            )`);
            db.run(`CREATE TABLE IF NOT EXISTS locations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE,
                description TEXT
            )`);
            try {
                // Check if column exists before adding to prevent errors on existing DBs
                const columns = db.exec("PRAGMA table_info(panoramas)");
                const hasLocationId = columns[0].values.some(col => col[1] === 'location_id');
                if (!hasLocationId) {
                    db.run(`ALTER TABLE panoramas ADD COLUMN location_id INTEGER REFERENCES locations(id)`);
                    logDebugMessage(`Added 'location_id' column to panoramas table.`);
                } else {
                    logDebugMessage(`'location_id' column already exists in panoramas table.`);
                }
            } catch (e) {
                console.warn("Could not add location_id column, possibly already exists or other error:", e.message);
                logDebugMessage(`Warning: Could not add location_id column: ${e.message}`);
            }
            logDebugMessage("New empty database initialized.");
        }
        await loadPanoramasFromDB();
    } catch (err) {
        console.error("Failed to initialize/load SQLite database:", err);
        logDebugMessage(`Error initializing/loading database: ${err.message}. Attempting to create a new one.`);
        alert(
            "Failed to initialize or load the database. A new database will be used. Check console for errors."
        );
        try {
            const SQL = await initSqlJs({
                locateFile: (file) =>
                    `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.6.2/${file}`,
            });
            db = new SQL.Database();
            db.run(
                `CREATE TABLE panoramas (id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT, image_data BLOB, lat REAL, lng REAL, heading REAL)`
            );
            db.run(
                `CREATE TABLE connections (panorama_id_from INTEGER, panorama_id_to INTEGER, PRIMARY KEY (panorama_id_from, panorama_id_to), FOREIGN KEY (panorama_id_from) REFERENCES panoramas(id), FOREIGN KEY (panorama_id_to) REFERENCES panoramas(id))`
            );
            db.run(
                `CREATE TABLE locations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, description TEXT)`
            );
            db.run(`ALTER TABLE panoramas ADD COLUMN location_id INTEGER REFERENCES locations(id)`); // Add it in fallback too
            logDebugMessage("Fallback: New empty database created with location_id.");
            await loadPanoramasFromDB();
        } catch (fallbackErr) {
            console.error("Fallback database creation failed:", fallbackErr);
            logDebugMessage(`CRITICAL ERROR: Could not create fallback database: ${fallbackErr.message}`);
            alert(
                "CRITICAL ERROR: Could not initialize the database. The application may not work correctly."
            );
        }
    }
}

export async function loadPanoramasFromDB() {
    if (!db) {
        logDebugMessage("loadPanoramasFromDB: DB not ready.");
        return;
    }
    panoramas.length = 0;
    imageCache.clear();

    const panoStmt = db.prepare(
        "SELECT id, filename, lat, lng, heading, location_id FROM panoramas"
    );
    while (panoStmt.step()) {
        const row = panoStmt.getAsObject();
        const panorama = {
            id: row.id,
            filename: row.filename,
            lat: row.lat,
            lng: row.lng,
            heading: row.heading,
            location_id: row.location_id,
            connections: [],
        };
        panoramas.push(panorama);
    }
    panoStmt.free();

    for (const pano of panoramas) {
        const connStmt = db.prepare(
            "SELECT panorama_id_to FROM connections WHERE panorama_id_from = :id"
        );
        connStmt.bind({ ":id": pano.id });
        while (connStmt.step()) {
            const connRow = connStmt.getAsObject();
            pano.connections.push(connRow.panorama_id_to);
        }
        connStmt.free();
    }

    panoramas.sort((a, b) => a.id - b.id);

    if (panoramas.length > 0) {
        logDebugMessage(`Loaded ${panoramas.length} panoramas from database.`);
    } else {
        logDebugMessage("No panoramas found in current database state.");
    }
}

export function triggerDbFileUpload() {
    dbFileInput.click();
}

export async function handleDbFileSelected(event) {
    const file = event.target.files[0];
    if (file) {
        setCurrentDbFileName(file.name);
        loadingEl.textContent = `Loading database: ${file.name}...`;
        loadingEl.style.display = "block";
        logDebugMessage(`Attempting to load database file: ${file.name}`);
        try {
            const arrayBuffer = await file.arrayBuffer();
            await initDB(arrayBuffer);

            if (panoramas.length > 0) {
                fileSelector.style.display = "none";
                updateMapMarkers();
                if (
                    panoramas[0].lat &&
                    panoramas[0].lng &&
                    isFinite(panoramas[0].lat) &&
                    isFinite(panoramas[0].lng) &&
                    map
                ) {
                    map.setView([panoramas[0].lat, panoramas[0].lng], 18);
                }
                loadPanorama(panoramas[0].id);
                logDebugMessage(`Successfully loaded ${panoramas.length} panoramas from ${currentDbFileName}.`);
            } else {
                logDebugMessage(`Loaded database '${currentDbFileName}' is empty or contains no valid panorama data.`);
                fileSelector.style.display = "block"; // Show file selector if DB is empty
            }
        } catch (e) {
            console.error("Error processing database file:", e);
            logDebugMessage(`Error processing database file ${file.name}: ${e.message}`);
            alert(
                `Could not load the database file: ${e.message}. A new empty database will be used.`
            );
            await initDB(); // Initialize a fresh empty DB
            fileSelector.style.display = "block"; // Always show file selector on error
        } finally {
            loadingEl.style.display = "none";
            event.target.value = null; // Clear file input
        }
    }
}
export async function handleFileSelect() {
    if (!db) {
        alert(
            "Database not initialized. Please refresh the page or wait for initialization."
        );
        logDebugMessage("Error: handleFileSelect called before DB was ready.");
        return;
    }
    const files = fileInput.files;
    if (!files || files.length === 0) {
        return;
    }

    fileSelector.style.display = "none";
    loadingEl.style.display = "block";
    
    // Chunked processing configuration
    const TOTAL_FILES = files.length;
    const DEFAULT_BATCH_SIZE = Math.min(50, Math.max(10, Math.floor(TOTAL_FILES / 20)));
    let batchSize = DEFAULT_BATCH_SIZE;
    let processedCount = 0;
    const startTime = performance.now();
    const newlyAddedPanoramas = [];

    // Process files in optimized batches
    for (let batchStart = 0; batchStart < TOTAL_FILES; batchStart += batchSize) {
        const batchEnd = Math.min(batchStart + batchSize, TOTAL_FILES);
        
        // Update progress display
        loadingEl.textContent = `Processing images ${batchStart+1}-${batchEnd} of ${TOTAL_FILES}\n` +
            `(${Math.round((processedCount/TOTAL_FILES)*100)}% complete)\n` +
            `Estimated time left: ${calculateTimeLeft(startTime, processedCount, TOTAL_FILES)}`;

        // Process current batch
        const batchResults = await processFileBatch(
            Array.from(files).slice(batchStart, batchEnd),
            newlyAddedPanoramas
        );
        processedCount += batchResults.length;

        // Update UI and map after each batch
        if (batchResults.length > 0) {
            await loadPanoramasFromDB();
            updateMapMarkers();
            logDebugMessage(`Processed batch ${batchStart+1}-${batchEnd}: ${batchResults.length} images added`);
        }

        // Adjust batch size dynamically if memory is constrained
        if (performance.memory?.usedJSHeapSize > 36000 * 1024 * 1024) {
            batchSize = Math.max(5, Math.floor(batchSize * 0.7));
            logDebugMessage(`Reducing batch size to ${batchSize} due to memory pressure`);
        }
    }

    // Final processing after all batches complete
    calculateConnections();
    if (panoramas.length > 0) {
        fileSelector.style.display = "none";
        const panoToLoad = newlyAddedPanoramas.length > 0 ? newlyAddedPanoramas[0].id : panoramas[0].id;
        loadPanorama(panoToLoad);
        
        if (map && panoramas[0].lat && panoramas[0].lng) {
            map.setView([panoramas[0].lat, panoramas[0].lng], 18);
        }
        
        await saveProjectAsZip();
        logDebugMessage(`Finished processing ${processedCount}/${TOTAL_FILES} images. ${panoramas.length} total panoramas.`);
    } else {
        loadingEl.textContent = "No valid panoramas loaded. Please try again.";
        fileSelector.style.display = "block";
    }

    loadingEl.style.display = "none";
    fileInput.value = null;
}

// Helper function to process a batch of files
async function processFileBatch(files, newlyAddedPanoramas) {
    const insertStmt = db.prepare(
        "INSERT INTO panoramas (filename, image_data, lat, lng, heading) VALUES (:filename, :image_data, :lat, :lng, :heading)"
    );

    for (const file of files) {
        try {
            const result = await loadImageWithExif(file);
            const { img, gpsData } = result;

            logDebugMessage(`[DB_INSERT_PREP] Extracted GPS data for ${file.name}: ` +
                `Lat: ${gpsData.latitude?.toFixed(6) || 'N/A'}, ` +
                `Lng: ${gpsData.longitude?.toFixed(6) || 'N/A'}, ` +
                `Heading: ${gpsData.heading?.toFixed(1) || 'N/A'}`);

            if (!gpsData || !isFinite(gpsData.latitude) || !isFinite(gpsData.longitude)) {
                logDebugMessage(`Warning: ${file.name} missing/invalid GPS data. Using defaults.`);
            }
            if (!isFinite(gpsData.heading)) {
                logDebugMessage(`Warning: ${file.name} missing/invalid heading. Using default.`);
            }

            // Process image with immediate cleanup
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            
            const imageBlob = await new Promise(resolve => 
                canvas.toBlob(resolve, file.type || "image/jpeg")
            );
            const imageData = new Uint8Array(await imageBlob.arrayBuffer());

            // Insert with prepared statement
            const defaultLat = 39.76 + (Math.random() * 0.01 - 0.005);
            const defaultLng = -84.19 + (Math.random() * 0.01 - 0.005);
            
            insertStmt.bind({
                ":filename": file.name,
                ":image_data": imageData,
                ":lat": gpsData.latitude || defaultLat,
                ":lng": gpsData.longitude || defaultLng,
                ":heading": gpsData.heading || 0
            });
            insertStmt.step();
            insertStmt.reset();

            // Store metadata
            const rowId = db.exec("SELECT last_insert_rowid()")[0].values[0][0];
            newlyAddedPanoramas.push({
                id: rowId,
                filename: file.name,
                lat: gpsData.latitude || defaultLat,
                lng: gpsData.longitude || defaultLng,
                heading: gpsData.heading || 0,
                connections: []
            });

            // Clean up resources
            URL.revokeObjectURL(img.src);
        } catch (e) {
            console.error(`Error processing ${file.name}:`, e);
            logDebugMessage(`Skipping ${file.name}: ${e.message}`);
        }
    }

    insertStmt.free();
    return newlyAddedPanoramas.slice(-files.length); // Return just this batch's results
}

// Helper function to estimate time remaining
function calculateTimeLeft(startTime, processedCount, totalCount) {
    if (processedCount === 0) return "Calculating...";
    const elapsed = (performance.now() - startTime) / 1000;
    const speed = processedCount / elapsed;
    const remaining = Math.max(1, (totalCount - processedCount) / speed);
    return remaining > 60 ? 
        `${Math.round(remaining/60)} minutes remaining` : 
        `${Math.round(remaining)} seconds remaining`;
}

function loadImageWithExif(file) {
    return new Promise((resolve) => {
        const img = new Image();
        img.src = URL.createObjectURL(file); // Use file directly for image src, not array buffer

        img.onload = () => {
            let gpsData = { latitude: null, longitude: null, heading: null };

            // Check if EXIF is loaded and usable
            if (typeof EXIF === 'undefined' || typeof EXIF.getData !== 'function') {
                logDebugMessage(`ERROR: EXIF library (exif-js) not loaded or EXIF.getData not found. Ensure exif.min.js is correctly linked.`);
                URL.revokeObjectURL(img.src);
                resolve({ img, gpsData }); // Resolve with null GPS data
                return; // Exit early if EXIF library is not ready
            }

            // exif-js works directly with the HTML Image element
            EXIF.getData(img, function() { // `this` inside this function refers to the image element
                try {
                    // Latitude
                    const gpsLat = EXIF.getTag(this, 'GPSLatitude');
                    const gpsLatRef = EXIF.getTag(this, 'GPSLatitudeRef');
                    if (gpsLat && gpsLatRef) {
                        const latVal = convertDMSArrayToDD(gpsLat, gpsLatRef);
                        gpsData.latitude = isFinite(latVal) ? latVal : null;
                    } else {
                        logDebugMessage(`Info: GPSLatitude/Ref tag not found in EXIF for ${file.name}.`);
                    }

                    // Longitude
                    const gpsLon = EXIF.getTag(this, 'GPSLongitude');
                    const gpsLonRef = EXIF.getTag(this, 'GPSLongitudeRef');
                    if (gpsLon && gpsLonRef) {
                        const lonVal = convertDMSArrayToDD(gpsLon, gpsLonRef);
                        gpsData.longitude = isFinite(lonVal) ? lonVal : null;
                    } else {
                        logDebugMessage(`Info: GPSLongitude/Ref tag not found in EXIF for ${file.name}.`);
                    }

                    // Heading (GPSImgDirection)
                    const gpsImgDirection = EXIF.getTag(this, 'GPSImgDirection');
                    if (gpsImgDirection) {
                        let headingVal = null;
                        // exif-js returns rational numbers as objects {numerator, denominator}
                        // or just the value if it's already a number.
                        if (typeof gpsImgDirection === 'number') {
                            headingVal = gpsImgDirection;
                        } else if (gpsImgDirection && typeof gpsImgDirection.numerator !== 'undefined' && typeof gpsImgDirection.denominator !== 'undefined' && gpsImgDirection.denominator !== 0) {
                            headingVal = gpsImgDirection.numerator / gpsImgDirection.denominator;
                        }

                        if (isFinite(headingVal)) {
                            gpsData.heading = headingVal;
                        } else {
                            logDebugMessage(`Info: GPSImgDirection found but invalid value for ${file.name}.`);
                            gpsData.heading = 0; // Default if value is invalid
                        }
                    } else {
                        logDebugMessage(`Info: GPSImgDirection tag not found in EXIF for ${file.name}.`);
                        gpsData.heading = 0; // Default if tag is missing
                    }

                } catch (exifError) {
                    console.error(`Error processing EXIF data for ${file.name} with exif-js:`, exifError);
                    logDebugMessage(`ERROR: Failed to process EXIF data for ${file.name}: ${exifError.message}. This could indicate malformed EXIF or unexpected tag structure.`);
                } finally {
                    URL.revokeObjectURL(img.src); 
                    resolve({ img, gpsData }); 
                }
            });
        };

        img.onerror = () => {
            logDebugMessage(`ERROR: Failed to load image ${file.name} for EXIF processing.`);
            URL.revokeObjectURL(img.src); // Clean up URL even on error
            resolve({ img: null, gpsData: { latitude: null, longitude: null, heading: null } });
        };
    });
}

// Helper function to convert DMS array from exif-js format to Decimal Degrees
function convertDMSArrayToDD(dmsArray, ref) {
    if (!Array.isArray(dmsArray) || dmsArray.length < 3) return null;

    // exif-js returns D,M,S as objects like {numerator, denominator} or numbers
    // Need to handle both cases for Degrees, Minutes, Seconds
    let d = typeof dmsArray[0] === 'object' ? dmsArray[0].numerator / dmsArray[0].denominator : dmsArray[0];
    let m = typeof dmsArray[1] === 'object' ? dmsArray[1].numerator / dmsArray[1].denominator : dmsArray[1];
    let s = typeof dmsArray[2] === 'object' ? dmsArray[2].numerator / dmsArray[2].denominator : dmsArray[2];

    if (!isFinite(d) || !isFinite(m) || !isFinite(s)) {
        return null; // Ensure all parts are finite numbers before calculation
    }

    let dd = d + m / 60 + s / 3600;
    // 'ref' can be an object from exif-js {value: 'S'} or a string 'S'
    // Ensure `ref` is not null/undefined and check its value property or direct string value
    if (ref && (ref === "S" || ref === "W" || (ref.value && (ref.value === "S" || ref.value === "W")))) {
        dd *= -1;
    }
    return dd;
}

/**
 * Saves only the current SQLite database as a .sqlite file.
 */
export async function saveProjectAsZip() { // Function name remains saveProjectAsZip for consistency but it only saves DB now
    if (!db) {
        logDebugMessage('Database not initialized, cannot save database.<br>');
        alert('Database not initialized. Please load images first.');
        return;
    }

    loadingEl.textContent = 'Preparing database for download...';
    loadingEl.style.display = 'block';
    logDebugMessage('Attempting to export database for download...<br>');

    try {
        const dbData = db.export(); // Exports the entire database as a Uint8Array
        const dbBlob = new Blob([dbData], { type: 'application/x-sqlite3' });

        // Using FileSaver.js to trigger download
        // 'saveAs' function is provided by FileSaver.js (loaded via CDN in index.html)
        saveAs(dbBlob, currentDbFileName); 

        logDebugMessage(`Database '${currentDbFileName}' generated and download initiated using FileSaver.js.<br>`);
        alert(`Database file (${currentDbFileName}) is ready for download.\n\nSave this file. To load it back into the viewer later, use the "Load Database" button.`);

    } catch (e) {
        console.error('Error creating database file for download:', e);
        logDebugMessage(`Error creating database file for download: ${e.message}<br>`);
        alert(`Could not create the database file for download: ${e.message}. Please check the console for details.`);

    } finally {
        loadingEl.style.display = 'none';
    }
}
export { db };