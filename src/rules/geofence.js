"use strict";

const EARTH_RADIUS_METERS = 6371000;

function toRadians(degrees) {
  return degrees * Math.PI / 180;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const deltaLat = toRadians(lat2 - lat1);
  const deltaLng = toRadians(lng2 - lng1);
  const firstLat = toRadians(lat1);
  const secondLat = toRadians(lat2);
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(firstLat) *
      Math.cos(secondLat) *
      Math.sin(deltaLng / 2) ** 2;

  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(a));
}

function nearestPoint(points, lat, lng, fallbackRadius) {
  let nearest;

  for (const point of points) {
    const distanceMeters = haversineMeters(lat, lng, point.lat, point.lng);
    if (!nearest || distanceMeters < nearest.distanceMeters) {
      nearest = {
        distanceMeters,
        radiusMeters:
          point.radiusMeters === undefined
            ? fallbackRadius
            : point.radiusMeters
      };
    }
  }

  return nearest;
}

function isFieldPunchExempt(policy, punch) {
  const fieldWork = policy.fieldWork || {};
  const evidence = punch.fieldWorkEvidence;
  const hasCustomer = Boolean(
    evidence &&
      typeof evidence === "object" &&
      typeof evidence.customerId === "string" &&
      evidence.customerId.trim() !== ""
  );

  // v0.2.0：外勤豁免必须携带客户证据，否则退回内勤坐标校验
  return (
    punch.mode === "FIELD" &&
    fieldWork.allowFieldPunch === true &&
    fieldWork.convertFieldToInternal !== true &&
    hasCustomer
  );
}

function evaluateGeofence(input) {
  const policy = input.policy;
  const geofence = policy.geofence;
  const points = Array.isArray(geofence.points) ? geofence.points : [];
  const validPunches = [];
  const outOfRangePunches = [];

  for (const punch of input.punches) {
    if (isFieldPunchExempt(policy, punch)) {
      validPunches.push(punch);
      continue;
    }

    let distanceMeters;
    let radiusMeters;

    if (points.length > 0) {
      const nearest = nearestPoint(
        points,
        punch.lat,
        punch.lng,
        geofence.radiusMeters
      );
      distanceMeters = nearest.distanceMeters;
      radiusMeters = nearest.radiusMeters;
    } else {
      distanceMeters = haversineMeters(
        punch.lat,
        punch.lng,
        geofence.center.lat,
        geofence.center.lng
      );
      radiusMeters = geofence.radiusMeters;
    }

    if (distanceMeters > radiusMeters) {
      outOfRangePunches.push(punch);
    } else {
      validPunches.push(punch);
    }
  }

  return {
    validPunches,
    outOfRangePunches,
    step: {
      rule: "L1_GEOFENCE",
      input: {
        punchCount: input.punches.length,
        pointCount: points.length
      },
      output: {
        validCount: validPunches.length,
        outOfRangeCount: outOfRangePunches.length
      },
      note: "按最近考勤点半径过滤打卡"
    }
  };
}

module.exports = { evaluateGeofence, haversineMeters };
