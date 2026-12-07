/**
 * Shadowrocket (小火箭) / Surge 兼容脚本：中山大学肿瘤防治中心 (SYSUCC) 微信内嵌全自动抢号与锁号插件
 *
 * 核心特性：
 * 1. 动态对接 Vue 原生 $http 栈，自带加解密与官方防刷签名。
 * 2. 动态跟随屏幕选中的医生与日期，支持任意医生、任意日期的锁号测试与准点抢号。
 * 3. 准点突击配备 200ms 毫秒级防延迟高速重试轮询，放号瞬间极速锁号。
 */

(function main() {
    const isResponse = typeof $response !== "undefined" && $response !== null;

    if (!isResponse) {
        // http-request: 仅对 GET 页面请求清理缓存头，POST 接口直接放行
        if (typeof $request !== "undefined" && $request) {
            const method = ($request.method || "GET").toUpperCase();
            const url = $request.url || "";
            if (method !== "GET" || !url.includes("/webappm/")) {
                $done();
                return;
            }
            const headers = Object.assign({}, $request.headers || {});
            delete headers["If-None-Match"];
            delete headers["if-none-match"];
            delete headers["If-Modified-Since"];
            delete headers["if-modified-since"];
            headers["Cache-Control"] = "no-cache";
            headers["Pragma"] = "no-cache";
            $done({ headers });
            return;
        }
        $done();
        return;
    }

    // http-response: 仅处理 GET 的 HTML 响应，POST 及非 HTML 响应直接放行
    const method = (typeof $request !== "undefined" && $request && $request.method) ? $request.method.toUpperCase() : "GET";
    const url = (typeof $request !== "undefined" && $request && $request.url) ? $request.url : "";
    if (method !== "GET" || !url.includes("/webappm/")) {
        $done();
        return;
    }

    try {
        const respHeaders = $response.headers || {};
        const ct = String(respHeaders["Content-Type"] || respHeaders["content-type"] || "").toLowerCase();
        if (ct && !ct.includes("text/html")) {
            $done();
            return;
        }

        let bodyStr = "";
        if (typeof $response.body === "string") {
            bodyStr = $response.body;
        }

        if (!bodyStr || !bodyStr.includes("</body>")) {
            $done();
            return;
        }

        const headers = Object.assign({}, $response.headers || {});
        delete headers["ETag"];
        delete headers["etag"];
        delete headers["Last-Modified"];
        delete headers["last-modified"];
        headers["Cache-Control"] = "no-store, no-cache, must-revalidate";

        const injectedCode = `
<div id="snatcher-floating-bar" style="position: fixed; top: 10px; right: 10px; z-index: 999999; background: rgba(15, 23, 42, 0.96); color: #f8fafc; padding: 10px 14px; border-radius: 12px; box-shadow: 0 6px 20px rgba(0,0,0,0.45); font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 13px; width: 308px; max-height: 85vh; overflow-y: auto; border: 1px solid #10b981;">
    <div style="display: flex; align-items: center; justify-content: space-between;">
        <span style="font-weight: bold; color: #34d399; font-size: 13px; display: flex; align-items: center; gap: 5px;">⚡ SYSUCC 抢号助手</span>
        <div style="display: flex; align-items: center; gap: 6px;">
            <span id="snatcher-status-badge" style="background: #059669; color: #fff; padding: 2px 7px; border-radius: 9999px; font-size: 11px; font-weight: bold;">就绪</span>
            <button id="snatcher-toggle-btn" style="background: rgba(255,255,255,0.15); color: #e2e8f0; border: none; padding: 2px 7px; border-radius: 6px; font-size: 11px; cursor: pointer;">收起</button>
        </div>
    </div>
    <div id="snatcher-body-panel" style="margin-top: 8px;">
        <div style="font-size: 12px; color: #94a3b8; line-height: 1.55; margin-bottom: 8px; background: rgba(0,0,0,0.3); padding: 7px 9px; border-radius: 6px;">
            <div id="snatcher-current-doc" style="color: #38bdf8; font-weight: bold;">👨⚕️ 正在检测医生与排班...</div>
            <div id="snatcher-current-patient">👤 就诊人: <b style="color: #f8fafc;">检测就绪...</b></div>
            <div id="snatcher-target-date" style="color: #a7f3d0;">📅 目标日期: 智能跟随选中</div>
            <div id="snatcher-release-time" style="color: #cbd5e1;">🕒 放号时间: 检测中...</div>
            <div id="snatcher-countdown-text" style="color: #fbbf24; font-weight: bold; margin-top: 3px;">⏰ 状态: 等待操作</div>
        </div>
        <div style="margin-bottom: 8px; background: rgba(0,0,0,0.25); padding: 7px 9px; border-radius: 6px;">
            <div style="font-size: 11px; color: #cbd5e1; margin-bottom: 5px; display: flex; justify-content: space-between; align-items: center;">
                <span>🎯 优先时段 (点击排序，不选则任意)</span>
                <span id="snatcher-clear-slots" style="color: #38bdf8; cursor: pointer; display: none;">清空</span>
            </div>
            <div id="snatcher-slot-list" style="display: flex; flex-wrap: wrap; gap: 4px; font-size: 11px; color: #94a3b8;">正在读取时段...</div>
            <label style="display: flex; align-items: center; gap: 5px; margin-top: 6px; font-size: 11px; color: #cbd5e1; cursor: pointer;">
                <input id="snatcher-fallback-chk" type="checkbox" checked style="margin: 0;">
                <span>首选无号时自动兜底抢其它有号时段</span>
            </label>
        </div>
        <div style="display: flex; gap: 8px;">
            <button id="snatcher-test-btn" style="flex: 1; background: #10b981; color: #fff; border: none; padding: 8px 10px; border-radius: 6px; font-weight: bold; cursor: pointer; font-size: 12px; box-shadow: 0 2px 8px rgba(16,185,129,0.3);">🚀 锁号此医生</button>
            <button id="snatcher-auto-btn" style="flex: 1; background: #0284c7; color: #fff; border: none; padding: 8px 10px; border-radius: 6px; font-weight: bold; cursor: pointer; font-size: 12px; box-shadow: 0 2px 8px rgba(2,132,199,0.3);">⏰ 开启准点突击</button>
        </div>
        <div id="snatcher-log-text" style="font-size: 11px; color: #94a3b8; margin-top: 6px; word-break: break-all; min-height: 14px;"></div>
    </div>
</div>

<script>
(function() {
    console.log("[SYSUCC Snatcher] 插件注入启动中...");

    let isLockedSuccess = false; // 防重锁：一旦成功抢中，全生命周期严禁二次提交
    let cachedVue = null; // 仅缓存真正包含排班业务数据的 Vue 实例
    let cachedPatientVue = null; // 缓存包含就诊人信息的 Vue 实例
    let lastDocHtml = "";
    let lastPatientHtml = "";
    let lastDateHtml = "";
    let lastReleaseHtml = "";
    let lastSlotSignature = "";
    let selectedPeriods = []; // 用户点击选择的优先时间段（标准化 HH:MM-HH:MM）
    let currentReleaseInfo = null; // { dateStr, timeStr, targetMs, isToday }
    const barEl = document.getElementById("snatcher-floating-bar");

    // 统一时间段格式，例如 "09:30–10:00" -> "09:30-10:00"
    function normalizePeriod(str) {
        return String(str || "").replace(/[–—~]/g, "-").replace(/\s+/g, "").trim();
    }

    // 折叠/展开按钮
    const toggleBtn = document.getElementById("snatcher-toggle-btn");
    const bodyPanel = document.getElementById("snatcher-body-panel");
    if (toggleBtn && bodyPanel && barEl) {
        toggleBtn.onclick = function() {
            const isHidden = bodyPanel.style.display === "none";
            bodyPanel.style.display = isHidden ? "block" : "none";
            barEl.style.width = isHidden ? "308px" : "auto";
            toggleBtn.innerText = isHidden ? "收起" : "展开";
        };
    }

    const clearSlotsBtn = document.getElementById("snatcher-clear-slots");
    if (clearSlotsBtn) {
        clearSlotsBtn.onclick = function() {
            selectedPeriods = [];
            lastSlotSignature = "";
            updateSlotButtons();
        };
    }

    // 持续保活
    setInterval(() => {
        if (!document.getElementById("snatcher-floating-bar") && barEl) {
            document.body.appendChild(barEl);
        }
        updateDocUI(false);
    }, 2000);

    // 用户点击页面（如切换日期/医生）后，0.35秒自动刷新一次悬浮窗状态
    let clickSyncTimer = null;
    document.addEventListener("click", function(ev) {
        if (barEl && barEl.contains(ev.target)) return;
        if (clickSyncTimer) clearTimeout(clickSyncTimer);
        clickSyncTimer = setTimeout(() => {
            updateDocUI(true);
        }, 350);
    }, true);

    function logUI(msg, color = '#34d399') {
        const logEl = document.getElementById("snatcher-log-text");
        if (logEl) {
            logEl.innerHTML = '<span style="color:' + color + '">' + msg + '</span>';
        }
        console.log("[Snatcher]", msg);
    }

    function hasScheduleData(v) {
        return !!(v && v.$http && (v.dateList || v.doctorCode || v.doctorInfo || v.selectedScheduleDate));
    }

    function hasPatientData(v) {
        return !!(v && (v.currentPatient || v.defaultPatient || v.patientInfo || v.patientId || (v.patient && typeof v.patient === 'object')));
    }

    // 寻找 Vue 组件实例（只缓存真正包含排班数据的业务组件，避免锁死在根组件上）
    function findVueComponent(forceRefresh = false) {
        if (!forceRefresh && hasScheduleData(cachedVue) && !cachedVue._isDestroyed && cachedVue.$el && document.contains(cachedVue.$el)) {
            return cachedVue;
        }
        cachedVue = null;

        let fallbackVue = null;
        const all = document.querySelectorAll('*');
        for (let i = 0; i < all.length; i++) {
            const el = all[i];
            const v = el.__vue__ || (el.__vueParentComponent && el.__vueParentComponent.proxy);
            if (!v) continue;
            if (!cachedPatientVue && hasPatientData(v)) {
                cachedPatientVue = v;
            }
            if (v.$http) {
                if (hasScheduleData(v)) {
                    cachedVue = v;
                    return v;
                }
                if (!fallbackVue) fallbackVue = v;
            }
        }
        return fallbackVue;
    }

    function updateDocUI(forceRefresh = false) {
        const v = findVueComponent(forceRefresh);
        const docEl = document.getElementById("snatcher-current-doc");
        const dateEl = document.getElementById("snatcher-target-date");
        const patientEl = document.getElementById("snatcher-current-patient");

        // 1. 动态检测医生
        let docName = "";
        let docCode = "";
        if (v) {
            if (v.doctorInfo) {
                docName = v.doctorInfo.doctorName || v.doctorInfo.docName || "";
                docCode = v.doctorInfo.doctorCode || v.doctorInfo.doctCode || "";
            }
            if (!docCode && v.doctorCode) docCode = v.doctorCode;
        }

        if (!docCode) {
            const m = (window.location.search + "&" + window.location.hash).match(/doctorCode=([a-zA-Z0-9]+)/);
            if (m && m[1]) docCode = m[1];
        }

        if (docEl) {
            const nextDocHtml = (docName || docCode)
                ? '👨⚕️ 医生: <b style="color:#38bdf8;">' + (docName || "目标医生") + '</b> (' + (docCode || "已识别") + ')'
                : '👨⚕️ 医生: 检测就绪';
            if (nextDocHtml !== lastDocHtml) {
                docEl.innerHTML = nextDocHtml;
                lastDocHtml = nextDocHtml;
            }
        }

        // 2. 动态检测就诊人
        let currentPatient = getActivePatient(v);
        if (patientEl && currentPatient) {
            const nextPatientHtml = '👤 就诊人: <b style="color: #f8fafc;">' + currentPatient.name + '</b>' + (currentPatient.id ? ' (ID: ' + currentPatient.id + ')' : '');
            if (nextPatientHtml !== lastPatientHtml) {
                patientEl.innerHTML = nextPatientHtml;
                lastPatientHtml = nextPatientHtml;
            }
        }

        // 3. 动态检测目标日期
        if (dateEl && v && v.selectedScheduleDate) {
            const dt = new Date(Number(v.selectedScheduleDate));
            const nextDateHtml = '📅 目标日期: <b style="color:#fbbf24;">' + (dt.getMonth() + 1) + '月' + dt.getDate() + '日</b> (已选定)';
            if (nextDateHtml !== lastDateHtml) {
                dateEl.innerHTML = nextDateHtml;
                lastDateHtml = nextDateHtml;
            }
        }

        // 4. 自动识别页面放号时间
        updateReleaseTimeUI();

        // 5. 自动读取当天时间段列表供选择
        updateSlotButtons();
    }

    function getPageTextWithoutBar() {
        let text = "";
        try {
            const children = document.body ? document.body.children : [];
            for (let i = 0; i < children.length; i++) {
                const el = children[i];
                if (el === barEl || el.id === "snatcher-floating-bar") continue;
                text += " " + (el.innerText || "");
            }
        } catch (e) {}
        return text;
    }

    function detectPageReleaseTime() {
        try {
            const txt = getPageTextWithoutBar();
            const m = txt.match(/放号时间\\s*[:：]\\s*(\\d{4})-(\\d{2})-(\\d{2})\\s+(\\d{2}):(\\d{2})/);
            if (m) {
                const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), hh = Number(m[4]), mm = Number(m[5]);
                const targetMs = new Date(y, mo - 1, d, hh, mm, 0, 0).getTime();
                const now = new Date();
                const isToday = (now.getFullYear() === y && (now.getMonth() + 1) === mo && now.getDate() === d);
                return {
                    dateStr: m[1] + "-" + m[2] + "-" + m[3],
                    timeStr: m[4] + ":" + m[5],
                    targetMs: targetMs,
                    isToday: isToday
                };
            }
        } catch (e) {}
        return null;
    }

    function updateReleaseTimeUI() {
        const relEl = document.getElementById("snatcher-release-time");
        currentReleaseInfo = detectPageReleaseTime();
        if (!relEl) return;

        let nextHtml = '🕒 放号时间: <span style="color:#94a3b8;">已放号或默认 16:00</span>';
        if (currentReleaseInfo) {
            const tag = currentReleaseInfo.isToday
                ? '<span style="color:#34d399;">(今日放号)</span>'
                : '<span style="color:#f59e0b;">(非今日)</span>';
            nextHtml = '🕒 放号时间: <b style="color:#f8fafc;">' + currentReleaseInfo.dateStr + ' ' + currentReleaseInfo.timeStr + '</b> ' + tag;
        }
        if (nextHtml !== lastReleaseHtml) {
            relEl.innerHTML = nextHtml;
            lastReleaseHtml = nextHtml;
        }
    }

    function detectPageSlots() {
        const seen = new Set();
        const slots = [];
        try {
            const txt = getPageTextWithoutBar();
            const reg = /(\\d{2}:\\d{2}\\s*[-–—]\\s*\\d{2}:\\d{2})/g;
            let m;
            while ((m = reg.exec(txt)) !== null) {
                const norm = normalizePeriod(m[1]);
                if (!seen.has(norm)) {
                    seen.add(norm);
                    slots.push(norm);
                }
            }
        } catch (e) {}
        return slots;
    }

    function updateSlotButtons() {
        const container = document.getElementById("snatcher-slot-list");
        const clearBtn = document.getElementById("snatcher-clear-slots");
        if (!container) return;

        const slots = detectPageSlots();
        // 如果当前日期变化导致某些已选时段不在新列表里，清理之（有数据时才清理）
        if (slots.length > 0) {
            selectedPeriods = selectedPeriods.filter(p => slots.includes(p));
        }

        const sig = slots.join(",") + "|" + selectedPeriods.join(",");
        if (sig === lastSlotSignature) return;
        lastSlotSignature = sig;

        if (clearBtn) {
            clearBtn.style.display = selectedPeriods.length > 0 ? "inline" : "none";
        }

        if (slots.length === 0) {
            container.innerHTML = '<span style="color:#64748b;">暂未读取到时段，将自动抢任意有号时段</span>';
            return;
        }

        container.innerHTML = "";
        slots.forEach(slot => {
            const idx = selectedPeriods.indexOf(slot);
            const btn = document.createElement("button");
            btn.type = "button";
            const isSelected = idx !== -1;
            btn.innerText = isSelected ? ((idx + 1) + ". " + slot) : slot;
            btn.style.cssText = isSelected
                ? "background:#0284c7; color:#fff; border:1px solid #38bdf8; padding:2px 6px; border-radius:4px; font-size:11px; cursor:pointer; font-weight:bold;"
                : "background:rgba(255,255,255,0.08); color:#cbd5e1; border:1px solid rgba(255,255,255,0.15); padding:2px 6px; border-radius:4px; font-size:11px; cursor:pointer;";
            btn.onclick = function() {
                const curIdx = selectedPeriods.indexOf(slot);
                if (curIdx === -1) {
                    selectedPeriods.push(slot);
                } else {
                    selectedPeriods.splice(curIdx, 1);
                }
                lastSlotSignature = "";
                updateSlotButtons();
            };
            container.appendChild(btn);
        });
    }

    function extractPatientFromObj(obj) {
        if (!obj || typeof obj !== "object") return { id: "", name: "" };
        const pObj = obj.currentPatient || obj.defaultPatient || obj.patientInfo || (obj.patient && typeof obj.patient === "object" ? obj.patient : null) || obj;
        const name = pObj.patientName || pObj.name || pObj.userName || obj.patientName || "";
        const id = pObj.patientId || pObj.id || pObj.cardId || obj.patientId || "";
        return { id: id ? String(id) : "", name: name ? String(name) : "" };
    }

    // 智能提取当前选中的就诊人（依次排查排班组件、就诊人组件、Vuex、本地存储、页面 DOM）
    function getActivePatient(v) {
        let pName = "";
        let pId = "";

        const candidates = [v, cachedPatientVue];
        for (let c of candidates) {
            if (!c) continue;
            const res = extractPatientFromObj(c);
            pId = pId || res.id;
            pName = pName || res.name;

            if ((!pId || !pName) && c.$store && c.$store.state) {
                const s = c.$store.state;
                for (let key of Object.keys(s)) {
                    const sub = s[key];
                    if (sub && typeof sub === "object") {
                        const r = extractPatientFromObj(sub);
                        pId = pId || r.id;
                        pName = pName || r.name;
                    }
                }
            }
            if (pId && pName) break;
        }

        // 尝试从 sessionStorage / localStorage 读取常见就诊人缓存
        if (!pId || !pName) {
            try {
                for (let store of [window.sessionStorage, window.localStorage]) {
                    if (!store) continue;
                    for (let i = 0; i < store.length; i++) {
                        const k = store.key(i);
                        if (!k || !/patient|user|member|card/i.test(k)) continue;
                        const raw = store.getItem(k);
                        if (!raw || raw[0] !== "{") continue;
                        const parsed = JSON.parse(raw);
                        const r = extractPatientFromObj(parsed);
                        if (r.id && /^\\d+$/.test(r.id)) {
                            pId = pId || r.id;
                            pName = pName || r.name;
                        }
                    }
                }
            } catch (e) {}
        }

        if (!pName) {
            const pDom = document.querySelector(".patient-name, .van-dropdown-menu__title, [class*='patient'], [class*='member']");
            if (pDom && pDom.innerText) {
                const txt = pDom.innerText.trim().split(/\\s+/)[0];
                if (txt && !txt.includes("切换") && !txt.includes("就诊人") && txt.length <= 6) {
                    pName = txt;
                }
            }
        }

        if (!pId) pId = "";
        if (!pName) pName = pId ? "当前就诊人" : "未检测到(请先在页面选择)";

        return { id: String(pId), name: String(pName) };
    }

    // 核心自动锁号流程 (支持毫秒级轮询重试)
    async function doLock(isRush = false) {
        if (isLockedSuccess) {
            console.log("[Snatcher] 当前就诊人已锁号成功，严格拦截重复提交，防止触发医院风控！");
            return;
        }

        logUI("正在初始化锁号引擎...", "#38bdf8");
        const v = findVueComponent(true);
        if (!v || !v.$http) {
            logUI("❌ 未检测到底层通信模块，请点击页面任一处或刷新重试", "#f87171");
            return;
        }

        const currentPatient = getActivePatient(v);
        const patientId = currentPatient.id;
        const patientName = currentPatient.name;
        if (!patientId) {
            logUI("⚠️ 未识别到就诊人 ID，请先在页面确认已选择就诊人后再试", "#f87171");
            return;
        }

        logUI("🎯 锁定就诊人: " + patientName + " (ID: " + patientId + ")", "#38bdf8");
        const urlParams = new URLSearchParams(window.location.search);
        let doctorCode = (v.doctorInfo && (v.doctorInfo.doctorCode || v.doctorInfo.doctCode)) || v.doctorCode || urlParams.get("doctorCode") || "";
        let orgId = (v.doctorInfo && v.doctorInfo.orgId) || v.orgId || urlParams.get("orgId") || "01";

        if (!doctorCode) {
            logUI("❌ 未识别到当前医生编码，请确认已进入医生排班页！", "#f87171");
            return;
        }

        // 1. 确定就诊日期（优先使用用户选中的日期）
        let targetDateMs = v.selectedScheduleDate || null;
        if (!targetDateMs && v.dateList && v.dateList.length > 0) {
            let hasPointDate = v.dateList.find(d => d.scheduleTypeCode === 1);
            if (hasPointDate) targetDateMs = hasPointDate.scheduleDate;
            else targetDateMs = v.dateList[v.dateList.length - 1].scheduleDate;
        }

        if (!targetDateMs) {
            logUI("正在拉取医生排班日期...", "#38bdf8");
            let timeRes = await v.$http({
                url: "/register/getScheduleTimeList",
                method: "post",
                data: {
                    id: doctorCode,
                    type: 0,
                    orgId: orgId,
                    newPatientFlag: 0,
                    patientId: patientId,
                    internationalFlag: "0"
                }
            });
            if (timeRes && timeRes.data && timeRes.data.dateList && timeRes.data.dateList.length > 0) {
                let dList = timeRes.data.dateList;
                let available = dList.find(d => d.scheduleTypeCode === 1) || dList[dList.length - 1];
                targetDateMs = available.scheduleDate;
            }
        }

        if (!targetDateMs) {
            logUI("❌ 未找到可预约日期！", "#f87171");
            return;
        }

        const dateObj = new Date(Number(targetDateMs));
        const dateStr = (dateObj.getMonth() + 1) + "月" + dateObj.getDate() + "日";
        logUI("正在扫描 " + dateStr + " 的号源点位...", "#38bdf8");

        try {
            // 2. 毫秒级轮询拉取号源 (突击模式下持续重试，防止医院放号延迟几十毫秒)
            const maxAttempts = isRush ? 35 : 1;
            const fallbackChk = document.getElementById("snatcher-fallback-chk");
            const allowFallback = fallbackChk ? fallbackChk.checked : true;
            let targetPoint = null;
            let item = null;
            let doctorDto = {};
            let scheduleDto = {};

            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                if (isRush && attempt > 1) {
                    logUI("⚡ 正在极速轮询放号 (第 " + attempt + " 次扫描)...", "#fbbf24");
                    await new Promise(r => setTimeout(r, 200));
                }

                let pointRes = await v.$http({
                    url: "/register/getRegPointList",
                    method: "post",
                    data: {
                        doctorCode: doctorCode,
                        scheduleDate: targetDateMs,
                        orgId: orgId,
                        newPatientFlag: 0,
                        patientId: patientId,
                        internationalFlag: "0"
                    }
                });

                if (pointRes && pointRes.data && pointRes.data.length > 0) {
                    item = pointRes.data[0];
                    doctorDto = item.doctorDto || {};
                    scheduleDto = item.scheduleDto || {};
                    let pointList = item.regPointList || [];
                    let withStock = pointList.filter(p => Number(p.regRemainder || 0) > 0);
                    let candidates = withStock.length > 0 ? withStock : (!isRush ? pointList : []);

                    if (candidates.length > 0) {
                        if (selectedPeriods.length > 0) {
                            for (let pref of selectedPeriods) {
                                let matched = candidates.find(p => normalizePeriod(p.pointName) === pref || normalizePeriod(p.pointName).includes(pref));
                                if (matched) { targetPoint = matched; break; }
                            }
                            if (!targetPoint && allowFallback) {
                                targetPoint = candidates[0];
                            }
                        } else {
                            // 未手动选择时段时，沿用默认常用偏好并兜底 candidates[0]
                            targetPoint = candidates[0];
                            const defaultPref = ["09:30-10:00", "10:00-10:30", "14:30-15:00", "15:00-15:30"];
                            for (let pref of defaultPref) {
                                let matched = candidates.find(p => normalizePeriod(p.pointName).includes(pref));
                                if (matched) { targetPoint = matched; break; }
                            }
                        }
                        if (targetPoint) break;
                    }
                }
            }

            if (!targetPoint) {
                logUI(selectedPeriods.length > 0 && !allowFallback
                    ? "❌ 所选优先时段暂无可约余号！"
                    : "❌ " + dateStr + " 暂未扫描到可约余号！", "#f87171");
                return;
            }

            const regPointId = String(targetPoint.regPointId || "");
            const pointName = targetPoint.pointName;
            const schemaId = String(scheduleDto.schemaId || "");
            const regFee = String(scheduleDto.regFee || doctorDto.regFee || "50");
            const deptName = doctorDto.deptName || (v.doctorInfo && v.doctorInfo.deptName) || "门诊";
            const deptCode = doctorDto.deptCode || (v.doctorInfo && v.doctorInfo.deptCode) || "";
            const docName = doctorDto.doctName || doctorDto.doctorName || (v.doctorInfo && v.doctorInfo.doctorName) || "目标医生";

            logUI("⚡ 正在极速锁号: " + dateStr + " " + pointName + " (¥" + regFee + ")...", "#fbbf24");

            // 3. 提交 occupyRegPoint 锁号
            let occupyRes = await v.$http({
                url: "/register/occupyRegPoint",
                method: "post",
                data: {
                    patientId: patientId,
                    regPointId: regPointId,
                    schemaId: schemaId,
                    regFee: regFee,
                    seeDate: String(targetDateMs),
                    appointPeriod: pointName,
                    deptName: deptName,
                    deptCode: deptCode,
                    docCode: doctorCode,
                    docName: docName,
                    regLevel: doctorDto.regLevelName || "专家",
                    roomName: "",
                    agreeAuth: 1
                }
            });

            if (occupyRes && occupyRes.status === 0) {
                isLockedSuccess = true;
                if (autoTimer) {
                    clearInterval(autoTimer);
                    autoTimer = null;
                }
                const testBtnEl = document.getElementById("snatcher-test-btn");
                const autoBtnEl = document.getElementById("snatcher-auto-btn");
                if (testBtnEl) { testBtnEl.disabled = true; testBtnEl.style.opacity = "0.4"; }
                if (autoBtnEl) { autoBtnEl.disabled = true; autoBtnEl.style.opacity = "0.4"; }
                const badgeEl = document.getElementById("snatcher-status-badge");
                if (badgeEl) { badgeEl.innerText = "已锁号成功"; badgeEl.style.background = "#059669"; }

                logUI("🎉 抢号成功！已终止全部提交并唤起收银台...", "#10b981");

                // 4. 写入缓存并进入支付收银台
                const cacheKey = patientId + "-" + schemaId + "-" + Date.now();
                const payVal = JSON.stringify({
                    typeName: "支付",
                    typeCode: "001",
                    params: {
                        regFee: regFee,
                        orgId: orgId,
                        patientId: patientId,
                        schemaId: schemaId,
                        regPointId: regPointId,
                        dateLimit: 1800000,
                        docName: docName,
                        regLevel: doctorDto.regLevelName || "专家",
                        deptCode: deptCode,
                        deptName: deptName,
                        orgName: "越秀院区",
                        businessType: 0
                    },
                    entrance: "01",
                    cacheKey: cacheKey
                });

                await v.$http({
                    url: "/common/setRedis",
                    method: "post",
                    data: { key: cacheKey, value: payVal }
                });

                setTimeout(() => {
                    if (v.$router) {
                        v.$router.push({
                            path: "/appointment/appointmentPayWait",
                            query: { cacheKey: cacheKey }
                        });
                    } else {
                        window.location.href = "/webappm/appointModule/appointment/appointmentPayWait?cacheKey=" + cacheKey;
                    }
                }, 300);

            } else {
                logUI("⚠️ 锁号反馈: " + (occupyRes ? occupyRes.msg : "请重试"), "#f87171");
            }

        } catch (err) {
            logUI("❌ 异常中断: " + (err.message || err), "#f87171");
        }
    }

    // 绑定立即测试按钮
    const testBtn = document.getElementById("snatcher-test-btn");
    if (testBtn) {
        testBtn.onclick = function() {
            doLock(false);
        };
    }

    // 绑定准点突击按钮
    const autoBtn = document.getElementById("snatcher-auto-btn");
    let autoTimer = null;
    if (autoBtn) {
        autoBtn.onclick = function() {
            if (autoTimer) {
                clearInterval(autoTimer);
                autoTimer = null;
                autoBtn.style.background = "#0284c7";
                autoBtn.innerText = "⏰ 开启准点突击";
                document.getElementById("snatcher-status-badge").innerText = "已停止";
                logUI("准点突击已取消", "#94a3b8");
                return;
            }

            autoBtn.style.background = "#f59e0b";
            autoBtn.innerText = "⚡ 突击待命已就绪 (点击取消)";
            document.getElementById("snatcher-status-badge").innerText = "待命中";

            const rel = detectPageReleaseTime();
            if (rel && !rel.isToday) {
                logUI("⚠️ 注意：当前日期将于 " + rel.dateStr + " " + rel.timeStr + " 放号（非今日）", "#fbbf24");
            } else if (rel) {
                logUI("已锁定今日放号时间 " + rel.timeStr + "，保持页面打开即可！", "#38bdf8");
            } else {
                logUI("已开启 16:00 准点突击待命，请保持此页面打开！", "#38bdf8");
            }

            autoTimer = setInterval(() => {
                const now = new Date();
                const nowMs = now.getTime();
                const ms = now.getMilliseconds();

                const cdEl = document.getElementById("snatcher-countdown-text");
                if (cdEl) {
                    cdEl.innerText = "⏰ 系统时钟: " + now.toLocaleTimeString() + "." + String(ms).padStart(3, '0');
                }

                let shouldTrigger = false;
                if (currentReleaseInfo && currentReleaseInfo.targetMs) {
                    // 按页面识别出的真实放号时间戳，提前 150ms 触发，窗口 5 秒
                    shouldTrigger = (nowMs >= currentReleaseInfo.targetMs - 150 && nowMs <= currentReleaseInfo.targetMs + 5000);
                } else {
                    const h = now.getHours(), m = now.getMinutes(), s = now.getSeconds();
                    shouldTrigger = ((h === 15 && m === 59 && s === 59 && ms >= 850) || (h === 16 && m === 0 && s <= 4));
                }

                if (shouldTrigger) {
                    clearInterval(autoTimer);
                    autoTimer = null;
                    logUI("⚡ 放号瞬间到达！全速突击抢号中...", "#ef4444");
                    doLock(true);
                }
            }, 80);
        };
    }

})();
</script>
`;

        bodyStr = bodyStr.replace("</body>", injectedCode + "</body>");
        $done({ body: bodyStr, headers });
    } catch (e) {
        console.log("[SYSUCC Snatcher] 注入页面出错: " + (e && e.message ? e.message : e));
        $done();
    }
})();
