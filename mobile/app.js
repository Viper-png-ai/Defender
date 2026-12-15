(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var deviceId = localStorage.getItem("checkin-device") || ("D-" + Math.random().toString(36).slice(2, 10));
  localStorage.setItem("checkin-device", deviceId);

  // 单端口沙箱用 sharecode 鉴权：页面内所有 API 请求都必须原样带上它。
  function api(path) {
    var share = new URLSearchParams(location.search).get("sharecode");
    if (!share) return path;
    return path + (path.indexOf("?") >= 0 ? "&" : "?") + "sharecode=" + encodeURIComponent(share);
  }

  var lat = null, lng = null, accuracy = null;
  var session = { punches: [] };
  var target = { lat: 31.082371, lng: 121.519783, radius_m: 400 };

  var STATUS_TEXT = {
    NORMAL: "正常", LATE: "迟到", EARLY_LEAVE: "早退", ABSENT: "旷工",
    OUT_OF_RANGE: "超出考勤范围", PAIRING_ANOMALY: "配对异常",
    MISSING_PUNCH: "缺卡", INSUFFICIENT_PRESENCE: "在岗不足",
    EXCESSIVE_PRESENCE: "在岗超时", UNKNOWN: "未知"
  };

  function pad(n) { return String(n).padStart(2, "0"); }

  function updateClock() {
    var now = new Date();
    $("clock").textContent = pad(now.getHours()) + ":" + pad(now.getMinutes()) + ":" + pad(now.getSeconds());
    var week = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][now.getDay()];
    $("weekday").textContent = week;
    $("today").textContent = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
  }

  function isoShanghai(date) {
    var fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
    });
    var parts = {};
    fmt.formatToParts(date).forEach(function (p) { parts[p.type] = p.value; });
    return parts.year + "-" + parts.month + "-" + parts.day + "T" +
      parts.hour + ":" + parts.minute + ":" + parts.second + "+08:00";
  }

  function setLocation(text, ok) {
    $("locText").textContent = text;
    $("locDot").textContent = ok ? "✓" : "!";
    $("locDot").className = ok ? "dot" : "dot out";
  }

  function getLocation() {
    if (!navigator.geolocation) {
      setLocation("当前浏览器不支持定位", false);
      return;
    }
    setLocation("正在获取定位…", true);
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
        accuracy = pos.coords.accuracy;
        var dist = haversine(lat, lng, target.lat, target.lng);
        var inside = dist <= target.radius_m;
        setLocation((inside ? "您已进入考勤范围：泛微软件园" : "您已超出考勤范围") +
          " · 约 " + Math.round(dist) + "m（点「打卡」提交判定）", inside);
      },
      function (err) {
        setLocation("定位失败：" + (err.message || "未知原因") + "（请允许定位权限）", false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  }

  // 探针只探测距离：后端 /api/state 返回中心点，前端用 Haversine 本地估算用于提示。
  function loadState() {
    fetch(api("/api/state?device_id=" + encodeURIComponent(deviceId)))
      .then(function (r) { return r.json(); })
      .then(function (s) {
        session = s;
        target = s.target || target;
        renderStamps(s.punches);
      })
      .catch(function () {});
  }

  function haversine(a, b, c, d) {
    var R = 6371000, rad = Math.PI / 180;
    var dLat = (c - a) * rad, dLng = (d - b) * rad;
    var la1 = a * rad, la2 = c * rad;
    var x = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  function renderStamps(punches) {
    var inP = null, outP = null;
    (punches || []).forEach(function (p) {
      if (p.kind === "IN" && !inP) inP = p;
      if (p.kind === "OUT" && !outP) outP = p;
    });
    if (inP) {
      $("inStamp").textContent = inP.time.slice(11, 16) + " 已打卡";
      $("inBadge").style.display = "inline-block";
      $("inBadge").textContent = "正常";
      $("inBadge").className = "badge b-ok";
    } else {
      $("inStamp").textContent = "未打卡";
      $("inBadge").style.display = "none";
    }
    if (outP) {
      $("outStamp").textContent = outP.time.slice(11, 16) + " 已打卡";
      $("outBadge").style.display = "inline-block";
      $("outBadge").textContent = "已签退";
      $("outBadge").className = "badge b-ok";
    } else {
      $("outStamp").textContent = "未打卡";
      $("outBadge").style.display = "inline-block";
      $("outBadge").textContent = "未签退";
      $("outBadge").className = "badge b-wait";
    }
  }

  function showDialog(payload) {
    var result = payload.result || {};
    var status = result.status || "UNKNOWN";
    var text = STATUS_TEXT[status] || status;
    var cls = status === "NORMAL" ? "v-normal" :
      (status === "LATE" || status === "EARLY_LEAVE" ? "v-late" :
        (status === "PAIRING_ANOMALY" ? "v-review" : "v-bad"));
    $("verdict").className = "verdict " + cls;
    $("verdict").textContent = text + " · 距离中心 " + payload.distance_m + "m" +
      (payload.inside ? "（圈内）" : "（圈外）");

    var rows = [
      ["实证在岗(分钟)", result.verifiedPresenceMinutes],
      ["迟到 / 早退(分钟)", (result.lateMinutes || 0) + " / " + (result.earlyLeaveMinutes || 0)],
      ["缺卡", JSON.stringify(result.missing || {})],
      ["弹性", result.flexApplied ? result.flexApplied.type : "-"],
      ["越界打卡数", (result.outOfRangePunches || []).length],
      ["配对异常", (result.pairingAnomalies || []).length]
    ];
    var html = "";
    rows.forEach(function (r) {
      html += '<div class="kv"><span>' + r[0] + "</span><span>" + r[1] + "</span></div>";
    });
    if ((result.flags || []).length) {
      html += '<div class="kv"><span>告警 flags</span><span>' + result.flags.join(", ") + "</span></div>";
    }
    if (Array.isArray(result.steps)) {
      html += '<div class="steps">';
      result.steps.forEach(function (s) {
        html += "<div>" + (s.rule || "") + " · " + (s.note || "") + "</div>";
      });
      html += "</div>";
    }
    $("details").innerHTML = html;
    $("mask").classList.add("on");
  }

  function punch() {
    if (lat === null || lng === null) {
      getLocation();
      setLocation("请先获取定位，再点击打卡", false);
      return;
    }
    var kind = (session.punches || []).filter(function (p) { return p.kind === "IN"; }).length === 0 ? "IN" : "OUT";
    fetch(api("/api/checkin"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId, kind: kind, lat: lat, lng: lng, time: isoShanghai(new Date())
      })
    })
      .then(function (r) { return r.json(); })
      .then(function (payload) {
        if (payload.error) throw new Error(payload.error);
        session.punches = payload.punches;
        renderStamps(payload.punches);
        setLocation(payload.inside
          ? "您已进入考勤范围：泛微软件园 · 距离 " + payload.distance_m + "m"
          : "您已超出考勤范围 · 距离 " + payload.distance_m + "m",
          payload.inside);
        $("flags").textContent = (payload.result && payload.result.flags || []).length
          ? "告警：" + payload.result.flags.join(", ") : "";
        showDialog(payload);
      })
      .catch(function (e) {
        setLocation("提交失败：" + e.message, false);
      });
  }

  $("punchBtn").addEventListener("click", punch);
  $("refresh").addEventListener("click", function () {
    fetch(api("/api/reset"), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_id: deviceId })
    }).then(function () {
      session.punches = [];
      renderStamps([]);
      getLocation();
    });
  });
  $("closeBtn").addEventListener("click", function () { $("mask").classList.remove("on"); });

  updateClock();
  setInterval(updateClock, 1000);
  loadState();
  getLocation();
})();
