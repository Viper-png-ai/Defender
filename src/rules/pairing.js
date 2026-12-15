"use strict";

const { haversineMeters } = require("./geofence");

// 相邻两次打卡之间可容忍的移动速度上限（m/s）。
// 取 250 m/s（约 900 km/h，民航客机量级）作为物理可行性上界：
// 任何人不可能在两个打卡点之间超过这个速度移动。
const MAX_TRAVEL_SPEED_MPS = 250;
const MIN_GAP_SECONDS = 1;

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
      const inId = open.punch.matchedPointId;
      const outId = p.matchedPointId;
      const bothConcrete = inId !== "FIELD" && outId !== "FIELD";
      const differentSite = bothConcrete && inId !== outId && inId !== null && outId !== null;
      if (differentSite) {
        flags.push("CROSS_SITE_PAIR");
        anomalies.push({
          type: "CROSS_SITE_PAIR",
          inPointId: inId,
          outPointId: outId,
          note: `配对两端分属不同考勤点 ${inId} / ${outId}`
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
