// pathfinder.js
import { panoramas } from './viewer.js';
import { calculateDistance } from './utils.js';  // Fixed import

// Graph structure: { nodeId: { neighborId: distance } }
let navigationGraph = {};

/**
 * Builds the navigation graph from panoramas and connections
 */
export function buildNavigationGraph() {
    navigationGraph = {};
    
    // Initialize all panoramas as nodes
    panoramas.forEach(pano => {
        navigationGraph[pano.id] = {};
    });
    
    // Add edges with weights (distances)
    panoramas.forEach(pano => {
        pano.connections.forEach(connId => {
            const targetPano = panoramas.find(p => p.id === connId);
            if (targetPano) {
                // Use Turf.js for accurate distance calculation
                const distance = calculateDistance(
                    pano.lat, pano.lng,
                    targetPano.lat, targetPano.lng
                );
                navigationGraph[pano.id][connId] = distance;
            }
        });
    });
}

/**
 * Finds the shortest path between two panoramas using Dijkstra's algorithm
 * @param {number} startId Starting panorama ID
 * @param {number} endId Target panorama ID
 * @returns {number[]} Array of panorama IDs in path order
 */
export function findShortestPath(startId, endId) {
    if (!navigationGraph[startId] || !navigationGraph[endId]) {
        return [];
    }
    
    // Dijkstra's algorithm implementation
    const distances = {};
    const previous = {};
    const unvisited = new Set();
    
    // Initialize
    Object.keys(navigationGraph).forEach(nodeId => {
        const id = parseInt(nodeId, 10);
        distances[id] = Infinity;
        previous[id] = null;
        unvisited.add(id);
    });
    
    distances[startId] = 0;
    
    while (unvisited.size > 0) {
        // Find node with smallest distance
        let minNode = null;
        unvisited.forEach(node => {
            if (minNode === null || distances[node] < distances[minNode]) {
                minNode = node;
            }
        });
        
        // If we reached the end or no path exists
        if (minNode === endId || distances[minNode] === Infinity) {
            break;
        }
        
        unvisited.delete(minNode);
        
        // Update neighbors
        Object.entries(navigationGraph[minNode]).forEach(([neighbor, weight]) => {
            const neighborId = parseInt(neighbor, 10);
            const alt = distances[minNode] + weight;
            if (alt < distances[neighborId]) {
                distances[neighborId] = alt;
                previous[neighborId] = minNode;
            }
        });
    }
    
    // Reconstruct path
    const path = [];
    let current = endId;
    while (current !== null) {
        path.unshift(current);
        current = previous[current];
    }
    
    // Return path only if it starts from startId
    return path[0] === startId ? path : [];
}