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
<div id="snatcher-floating-bar" style="position: fixed; top: 10px; right: 10px; z-index: 999999; background: rgba(15, 23, 42, 0.96); color: #f8fafc; padding: 10px 14px; border-radius: 12px; box-shadow: 0 6px 20px rgba(0,0,0,0.45); font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 13px; width: 300px; border: 1px solid #10b981;">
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
            <div id="snatcher-countdown-text" style="color: #fbbf24; font-weight: bold; margin-top: 3px;">⏰ 状态: 等待操作</div>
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
    const barEl = document.getElementById("snatcher-floating-bar");

    // 折叠/展开按钮
    const toggleBtn = document.getElementById("snatcher-toggle-btn");
    const bodyPanel = document.getElementById("snatcher-body-panel");
    if (toggleBtn && bodyPanel && barEl) {
        toggleBtn.onclick = function() {
            const isHidden = bodyPanel.style.display === "none";
            bodyPanel.style.display = isHidden ? "block" : "none";
            barEl.style.width = isHidden ? "300px" : "auto";
            toggleBtn.innerText = isHidden ? "收起" : "展开";
        };
    }

    // 持续保活
    setInterval(() => {
        if (!document.getElementById("snatcher-floating-bar") && barEl) {
            document.body.appendChild(barEl);
        }
        updateDocUI();
    }, 2000);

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

    function updateDocUI() {
        const v = findVueComponent(false);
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
                        if (r.id && /^\d+$/.test(r.id)) {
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
                const txt = pDom.innerText.trim().split(/\s+/)[0];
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
            let available = [];
            let item = null;
            let pointList = [];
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
                    pointList = item.regPointList || [];

                    let withStock = pointList.filter(p => Number(p.regRemainder || 0) > 0);
                    if (withStock.length > 0) {
                        available = withStock;
                        break;
                    } else if (!isRush) {
                        available = pointList;
                        break;
                    }
                }
            }

            if (available.length === 0) {
                logUI("❌ " + dateStr + " 暂未扫描到可约余号！", "#f87171");
                return;
            }

            // 智能偏好匹配（无偏好余号时自动兜底 available[0]）
            let targetPoint = available[0];
            const preferred = ["09:30-10:00", "09:30–10:00", "10:00-10:30", "10:00–10:30", "14:30-15:00", "15:00-15:30"];
            for (let pref of preferred) {
                let matched = available.find(p => p.pointName.includes(pref));
                if (matched) { targetPoint = matched; break; }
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
            logUI("已开启 16:00 准点突击待命，请保持此页面打开！", "#38bdf8");

            autoTimer = setInterval(() => {
                const now = new Date();
                const h = now.getHours();
                const m = now.getMinutes();
                const s = now.getSeconds();
                const ms = now.getMilliseconds();

                const cdEl = document.getElementById("snatcher-countdown-text");
                if (cdEl) {
                    cdEl.innerText = "⏰ 系统时钟: " + now.toLocaleTimeString() + "." + String(ms).padStart(3, '0');
                }

                // 在 15:59:59.850 准点提前 150ms 触发突击并高频重试轮询
                if ((h === 15 && m === 59 && s === 59 && ms >= 850) || (h === 16 && m === 0 && s <= 4)) {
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
