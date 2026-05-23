/** حساب المسافة بالأمتار بين نقطتين (Haversine) */
function distanceMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isInsideGeofence(userLat, userLng, branchLat, branchLng, radiusMeters) {
    if (branchLat == null || branchLng == null || !radiusMeters) return false;
    return distanceMeters(userLat, userLng, branchLat, branchLng) <= radiusMeters;
}

module.exports = { distanceMeters, isInsideGeofence };
