#!/usr/bin/env node
"use strict";

// 手机端防守演示台的零依赖 HTTP 服务。仅监听一个端口，供单端口沙箱部署。
// 启动: PORT=3000 node mobile/server.js   （默认 3000，绑定 0.0.0.0）

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { evaluateShift } = require("../src/engine");
const { haversineMeters } = require("../src/rules/geofence");
const { TARGET, buildEngineInput, dateInShanghai, validatePunch } = require("./input");

const PORT = Number(process.env.PORT || 3000);
const MOBILE_DIR = __dirname;

// 演示会话：按设备 ID 在内存中保存当日打卡。仅用于靶场演示，非生产存储。
const sessions = new Map();

function getSession(id) {
  const key = typeof id === "string" && id.trim() ? id.slice(0, 64) : "anonymous";
  if (!sessions.has(key)) {
    sessions.set(key, { id: key, punches: [], workDate: dateInShanghai() });
  }
  const s = sessions.get(key);
  // 跨日自动清空
  const today = dateInShanghai();
  if (s.workDate !== today) {
    s.punches = [];
    s.workDate = today;
  }
  return s;
}

function send(res, status, body, type = "application/json; charset=utf-8") {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": type,
    "Content-Length": Buffer.byteLength(data),
    "Cache-Control": "no-store"
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1e5) { reject(new Error("请求体过大")); req.destroy(); }
    });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  try {
    if (req.method === "GET") {
      if (url.pathname === "/" || url.pathname === "/index.html") {
        return send(res, 200, fs.readFileSync(path.join(MOBILE_DIR, "index.html")), "text/html; charset=utf-8");
      }
      if (url.pathname === "/app.js") {
        return send(res, 200, fs.readFileSync(path.join(MOBILE_DIR, "app.js")), "text/javascript; charset=utf-8");
      }
      if (url.pathname === "/api/state") {
        const s = getSession(url.searchParams.get("device_id"));
        return send(res, 200, {
          target: TARGET,
          radius_m: TARGET.radiusMeters,
          punches: s.punches,
          workDate: s.workDate,
          serverTime: new Date().toISOString()
        });
      }
      if (url.pathname === "/favicon.ico") return send(res, 204, "");
      return send(res, 404, { error: "not found" });
    }

    if (req.method === "POST") {
      if (url.pathname === "/api/checkin") {
        const body = await readBody(req);
        const punch = validatePunch(body);
        const s = getSession(body.device_id);
        const distanceM = haversineMeters(punch.lat, punch.lng, TARGET.lat, TARGET.lng);
        const input = buildEngineInput(s, punch);
        const result = evaluateShift(input);
        // 只在引擎确认有效后才写入会话，避免越界卡污染后续配对判定。
        const accepted = result.outOfRangePunches.length === 0;
        if (accepted) s.punches.push({ kind: punch.kind, time: punch.time, lat: punch.lat, lng: punch.lng });
        return send(res, 200, {
          accepted,
          distance_m: Math.round(distanceM * 10) / 10,
          inside: distanceM <= TARGET.radiusMeters,
          verdict: result.status,
          result,
          punches: s.punches
        });
      }
      if (url.pathname === "/api/reset") {
        const body = await readBody(req);
        const s = getSession(body.device_id);
        s.punches = [];
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: "not found" });
    }
    return send(res, 405, { error: "method not allowed" });
  } catch (error) {
    return send(res, 400, { error: error.message });
  }
});

if (require.main === module) {
  server.listen(PORT, "0.0.0.0", () => {
    process.stdout.write(`手机端防守演示台已启动: http://0.0.0.0:${PORT}\n`);
  });
}

module.exports = { server, getSession, validatePunch, TARGET };
