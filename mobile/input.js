"use strict";

// 手机端演示台的服务端配置：坐标与围栏来自部署方，客户端只能提交坐标和时间。
const TARGET = {
  id: "P1",
  name: "泛微软件园",
  lat: 31.082371,
  lng: 121.519783,
  radiusMeters: 400
};

const SHIFT = { start: "09:00", end: "18:00", breakMinutes: 60 };

const POLICY = {
  geofence: {
    center: { lat: TARGET.lat, lng: TARGET.lng },
    radiusMeters: TARGET.radiusMeters,
    points: [
      { id: TARGET.id, lat: TARGET.lat, lng: TARGET.lng, radiusMeters: TARGET.radiusMeters }
    ]
  },
  // 演示台：放宽签到窗口，让任意时刻的点击都能进入后续规则被如实判定。
  shiftWindow: {
    earliestCheckIn: "00:00",
    latestCheckIn: "23:59",
    allowPreviousDayCheckIn: false,
    allowNextDayCheckIn: false
  },
  punctuality: {
    allowLateMinutes: 15,
    seriousLateMinutes: 60,
    excludeAllowanceInStats: false
  },
  absence: { absentAfterMinutes: 60 },
  flex: {
    earlyArriveEarlyLeave: true,
    lateArriveLateLeave: true,
    lateLeaveLateArrive: true,
    compensateLate: true
  },
  makeup: {
    maxPerMonth: 3,
    usedThisMonth: 0,
    forbidFullDayMissing: true,
    forbidSeriousLate: true
  },
  // 演示台不开放外勤豁免：客户端声明的 mode 永远不能跳过围栏。
  fieldWork: { allowFieldPunch: false, convertFieldToInternal: false }
};

function validatePunch(body) {
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  const kind = body.kind === "OUT" ? "OUT" : "IN";
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error("lat/lng 必须是数值");
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) throw new Error("坐标超出合法范围");
  if (typeof body.time !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/.test(body.time)) {
    throw new Error("time 必须是带 +08:00 的 ISO 时间");
  }
  return { lat, lng, kind, time: body.time };
}

function dateInShanghai(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * 把客户端提交的单次打卡合并进会话，构造规则引擎输入。
 * 客户端只能提供 kind / time / lat / lng；policy 与 context 全部由服务端下发。
 */
function buildEngineInput(session, punch) {
  // 会话中的历史打卡用 kind 存储（前端友好），引擎认 type，这里统一映射。
  const punches = (Array.isArray(session.punches) ? session.punches : []).map((p) => ({
    type: p.type || (p.kind === "OUT" ? "OUT" : "IN"),
    time: p.time,
    lat: Number(p.lat),
    lng: Number(p.lng),
    mode: "INTERNAL",
    source: "MOBILE"
  }));
  if (punch) {
    punches.push({
      type: punch.kind === "OUT" ? "OUT" : "IN",
      time: punch.time,
      lat: Number(punch.lat),
      lng: Number(punch.lng),
      mode: "INTERNAL",
      source: "MOBILE"
    });
  }
  return {
    workDate: punch && punch.workDate ? punch.workDate : dateInShanghai(),
    employee: { id: session.id || "DEMO" },
    shift: { ...SHIFT },
    policy: POLICY,
    punches,
    makeupRequests: [],
    context: { makeupUsedThisMonth: 0 }
  };
}

module.exports = { TARGET, SHIFT, POLICY, dateInShanghai, validatePunch, buildEngineInput };
