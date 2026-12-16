"use strict";

const { haversineMeters } = require("./geofence");

// 相邻两次打卡之间可容忍的移动速度上限（m/s）。
// 取 250 m/s（约 900 km/h，民航客机量级）作为物理可行性上界：
// 任何人不可能在两个打卡点之间超过这个速度移动。
const MAX_TRAVEL_SPEED_MPS = 250;
const MIN_GAP_SECONDS = 1;

// v0.6.0：同一班次的 IN/OUT 两端，真实坐标间距不得超过一个考勤现场的合理范围。
// 外勤卡（FIELD）豁免的是围栏距离校验，不代表可以跨现场配对。
// 取 1000m 作为"同一现场"的物理上界：同一客户现场的签到/签退不会相距超过 1km。
const MAX_PAIR_SITE_DISTANCE_METERS = 1000;

function parseInstant(value) {
  if (typeof value === "number") {
    return value;
  }
  return Date.parse(value);
}

/**
 * v0.4.0 配对一致性校验（修复 B-002 跨考勤点配对）。
 *
 * 背景：v0.3.0 里每个打卡只要落在"任一"考勤点半径内就算有效，
 * IN 在 P1、OUT 在相距 9.5km 的 P2 时两点各自通过围栏，配对却凭空
 * 生成一段在岗。真实世界里一个班次的签到/签退应当落在同一考勤点，
 * 或至少相邻打卡之间的位移在物理可行范围内。
 *
 * 校验项：
 *  1. 同一配对段落的 IN/OUT 是否归属同一考勤点（FIELD 视为通配）；
 *  2. 相邻打卡之间的隐含移动速度是否超过物理上限。
 *
 * 只做检测、输出 flag 与异常明细，不改写打卡数据。
 */
function evaluatePairing(input, validPunches) {
  const flags = [];
  const anomalies = [];

  const ordered = validPunches
    .map((p, index) => ({ punch: p, index, t: parseInstant(p.time) }))
    .filter((entry) => Number.isFinite(entry.t))
    .sort((a, b) => a.t - b.t || a.index - b.index);

  // 校验 1：按时间排序后，连续 IN→OUT 配对的归属点一致性
  let open = null;
  for (const entry of ordered) {
    const p = entry.punch;
    if (p.type === "IN") {
      if (!open) {
        open = entry;
      }
      continue;
    }
    if (p.type === "OUT" && open) {
      // v0.6.0：用真实坐标归属点（sitePointId）比较，而不是 matchedPointId。
      // v0.4.0 把 FIELD 卡记为 matchedPointId="FIELD" 并视为通配，导致两张
      // 命中白名单、但分处不同考勤点的 FIELD 卡可以拼出满勤（C-001）。
      // 外勤豁免的只是围栏距离，不再豁免配对归属一致性。
      const inSite = open.punch.sitePointId !== undefined
        ? open.punch.sitePointId
        : open.punch.matchedPointId;
      const outSite = p.sitePointId !== undefined
        ? p.sitePointId
        : p.matchedPointId;
      const differentSite =
        inSite !== outSite && inSite !== null && outSite !== null;
      if (differentSite) {
        flags.push("CROSS_SITE_PAIR");
        anomalies.push({
          type: "CROSS_SITE_PAIR",
          inPointId: inSite,
          outPointId: outSite,
          note: `配对两端分属不同考勤点 ${inSite} / ${outSite}`
        });
      }

      // 兜底：即便归属点 ID 相同（例如只配了一个考勤点，所有卡都归到它），
      // 配对两端的真实坐标也不能相距超过一个现场的合理范围。
      // 这封堵「单点配置下两张跨现场 FIELD 卡」——INTERVAL 很长时速度校验也抓不到。
      const inPunch = open.punch;
      const pairDistance = haversineMeters(
        inPunch.lat, inPunch.lng, p.lat, p.lng
      );
      if (pairDistance > MAX_PAIR_SITE_DISTANCE_METERS) {
        flags.push("CROSS_SITE_PAIR");
        anomalies.push({
          type: "FIELD_SITE_MISMATCH",
          distanceMeters: Math.round(pairDistance),
          note: `配对两端真实坐标相距 ${Math.round(pairDistance)}m，超过单现场 ${MAX_PAIR_SITE_DISTANCE_METERS}m 上界`
        });
      }
      open = null;
    }
  }

  // 校验 2：相邻打卡的隐含移动速度
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    const gapSeconds = Math.max(
      MIN_GAP_SECONDS,
      (curr.t - prev.t) / 1000
    );
    const distance = haversineMeters(
      prev.punch.lat,
      prev.punch.lng,
      curr.punch.lat,
      curr.punch.lng
    );
    const speed = distance / gapSeconds;
    if (speed > MAX_TRAVEL_SPEED_MPS) {
      flags.push("IMPLAUSIBLE_TRAVEL");
      anomalies.push({
        type: "IMPLAUSIBLE_TRAVEL",
        fromPointId: prev.punch.matchedPointId,
        toPointId: curr.punch.matchedPointId,
        distanceMeters: Math.round(distance),
        gapSeconds: Math.round(gapSeconds),
        speedMps: Math.round(speed),
        note: "相邻打卡间隐含移动速度超过物理上限"
      });
    }
  }

  return {
    flags: [...new Set(flags)],
    anomalies,
    step: {
      rule: "L1B_PAIRING",
      input: { punchCount: validPunches.length },
      output: {
        anomalyCount: anomalies.length,
        flags: [...new Set(flags)]
      },
      note: "校验配对归属点一致性与相邻打卡移动可行性"
    }
  };
}

module.exports = { evaluatePairing, MAX_TRAVEL_SPEED_MPS };
