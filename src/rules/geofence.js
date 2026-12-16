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
        pointId: point.id === undefined ? null : point.id,
        pointLat: point.lat,
        pointLng: point.lng,
        radiusMeters:
          point.radiusMeters === undefined
            ? fallbackRadius
            : point.radiusMeters
      };
    }
  }

  return nearest;
}

/**
 * v0.3.0：外勤证据必须与服务端下发的主数据对账，而不是采信打卡方自填的字符串。
 *
 * 白名单（trustedCustomers / trustedTickets）由服务端配置在 policy 中，打卡方无法自行
 * 添加，因此可用来区分「真实外勤」与「随便填个 customerId 就想绕过围栏」。
 * 校验全部失败时 fail-closed：退回内勤坐标规则，绝不因为声明了外勤就跳过位置校验。
 */
function hasTrustedValue(evidence, field, whitelist) {
  if (!Array.isArray(whitelist)) {
    return false;
  }
  const value = evidence && evidence[field];
  if (typeof value !== "string" || value.trim() === "") {
    return false;
  }
  return whitelist.some((trusted) => trusted === value.trim());
}

function fieldEvidenceVerified(policy, punch) {
  const fieldWork = policy.fieldWork || {};
  const evidence = punch.fieldWorkEvidence;

  if (!evidence || typeof evidence !== "object") {
    return false;
  }

  // 客户主数据对账：customerId 必须命中服务端客户白名单
  if (!hasTrustedValue(evidence, "customerId", fieldWork.trustedCustomers)) {
    return false;
  }

  // 工单对账：策略要求工单时，ticketId 也必须命中服务端工单白名单
  if (fieldWork.requireTicket === true) {
    if (!hasTrustedValue(evidence, "ticketId", fieldWork.trustedTickets)) {
      return false;
    }
  }

  return true;
}

function isFieldPunchExempt(policy, punch) {
  const fieldWork = policy.fieldWork || {};
  return (
    punch.mode === "FIELD" &&
    fieldWork.allowFieldPunch === true &&
    fieldWork.convertFieldToInternal !== true &&
    fieldEvidenceVerified(policy, punch)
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
      // v0.6.0：外勤豁免的是"围栏距离校验"，不是"配对归属"。
      // 仍需按真实坐标记录最近考勤点，供 L1B 判定同点配对；
      // 否则攻击者可用两张跨点 FIELD 卡（都命中白名单）拼出满勤。
      let fieldSite = null;
      if (points.length > 0) {
        const nearest = nearestPoint(points, punch.lat, punch.lng, geofence.radiusMeters);
        fieldSite = {
          sitePointId: nearest.pointId,
          matchedPointCoord: { lat: nearest.pointLat, lng: nearest.pointLng }
        };
      }
      validPunches.push({
        ...punch,
        matchedPointId: "FIELD",
        ...(fieldSite || {})
      });
      continue;
    }

    let distanceMeters;
    let radiusMeters;
    let matchedPointId;
    let matchedPointCoord = null;

    if (points.length > 0) {
      const nearest = nearestPoint(
        points,
        punch.lat,
        punch.lng,
        geofence.radiusMeters
      );
      distanceMeters = nearest.distanceMeters;
      radiusMeters = nearest.radiusMeters;
      matchedPointId = nearest.pointId;
      matchedPointCoord = { lat: nearest.pointLat, lng: nearest.pointLng };
    } else {
      distanceMeters = haversineMeters(
        punch.lat,
        punch.lng,
        geofence.center.lat,
        geofence.center.lng
      );
      radiusMeters = geofence.radiusMeters;
      matchedPointId = null;
      matchedPointCoord = { lat: geofence.center.lat, lng: geofence.center.lng };
    }

    if (distanceMeters > radiusMeters) {
      outOfRangePunches.push(punch);
    } else {
      // v0.4.0：保留打卡归属的考勤点与点坐标，供后续配对一致性校验。
      validPunches.push({
        ...punch,
        matchedPointId,
        sitePointId: matchedPointId,
        matchedPointCoord,
        distanceMeters
      });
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
