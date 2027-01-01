/*
 * WeCode OJ · 管理后台脚本
 * 对应页面：back_platform.html（依赖 css/admin.css）
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */


(function () {
'use strict';

/* =========================================================================
 * WeCode OJ · 管理后台（管理端控制台）
 * -------------------------------------------------------------------------
 * 与 judge_server.py 同源部署，所有数据均来自后端真实接口：
 *   - 认证：启动时 GET /me 恢复会话，POST /login / POST /logout 走 Cookie 会话
 *   - 监控：定时轮询 GET /admin/monitor（CPU / 内存 / 磁盘 / 网络 / GPU、
 *           判题队列、在线状态、动态流）
 *   - 管理：/users /problems /tags /settings /admin/content 及增删改接口
 * 本文件不包含任何演示数据、模拟器或前端伪装的指标。
 * ========================================================================= */

/* ------------------------------ 工具函数 ------------------------------ */
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const pad2 = (n) => String(n).padStart(2, '0');
const esc = (str) => String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtTime(d) {
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}
function fmtDate(v) {
    if (!v) return '—';
    const d = new Date(v);
    if (isNaN(d.getTime())) return String(v).slice(0, 10);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function timeAgo(ts) {
    if (!ts) return '—';
    const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (sec < 5) return '刚刚';
    if (sec < 60) return sec + ' 秒前';
    const min = Math.floor(sec / 60);
    if (min < 60) return min + ' 分钟前';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + ' 小时前';
    return Math.floor(hr / 24) + ' 天前';
}
function fmtRate(kbps) {
    const v = Math.max(0, Number(kbps) || 0);
    if (v >= 1024) return (v / 1024).toFixed(1) + ' MB/s';
    return v.toFixed(0) + ' KB/s';
}
function fmtGB(bytes) {
    if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + ' GB';
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
    return (bytes / 1024).toFixed(0) + ' KB';
}
function fmtUptime(sec) {
    sec = Math.floor(sec || 0);
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return d + ' 天 ' + h + ' 小时 ' + m + ' 分';
    if (h > 0) return h + ' 小时 ' + m + ' 分';
    return m + ' 分 ' + (sec % 60) + ' 秒';
}
function hexA(hex, alpha) {
    const h = hex.replace('#', '');
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
}
function niceCeil(v) {
    if (!(v > 0)) return 1;
    const exp = Math.floor(Math.log10(v));
    const f = v / Math.pow(10, exp);
    let nf;
    if (f <= 1) nf = 1;
    else if (f <= 2) nf = 2;
    else if (f <= 2.5) nf = 2.5;
    else if (f <= 5) nf = 5;
    else nf = 10;
    return nf * Math.pow(10, exp);
}
function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
}
const IC = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M12 8v5"/><path d="M12 16h.01"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M1 1l22 22"/></svg>',
};

/* ------------------------------ Toast / 确认框 ------------------------------ */
function toast(msg, type) {
    type = type || 'info';
    const root = $('#toastRoot');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.innerHTML = (type === 'success' ? IC.check : type === 'error' ? IC.alert : IC.info) + '<span>' + esc(msg) + '</span>';
    root.appendChild(el);
    setTimeout(function () {
        el.style.opacity = '0';
        el.style.transform = 'translateX(10px)';
        setTimeout(function () { el.remove(); }, 220);
    }, 2800);
}

function confirmDialog(opts) {
    if (typeof opts === 'string') opts = { title: opts };
    const title = opts.title || '确认操作';
    const desc = opts.desc || '';
    const confirmText = opts.confirmText || '确定';
    const danger = opts.danger !== false;
    return new Promise(function (resolve) {
        const root = $('#modalRoot');
        root.innerHTML =
            '<div class="modal-backdrop" id="confirmBackdrop">' +
                '<div class="modal" role="dialog" aria-modal="true">' +
                    '<div class="modal-head">' +
                        '<span class="modal-ic ' + (danger ? 'danger' : '') + '">' + (danger ? IC.shield : IC.info) + '</span>' +
                        '<div><h4>' + esc(title) + '</h4>' + (desc ? '<p>' + esc(desc) + '</p>' : '') + '</div>' +
                    '</div>' +
                    '<div class="modal-actions">' +
                        '<button type="button" class="btn btn-outline btn-sm" id="confirmCancel">取消</button>' +
                        '<button type="button" class="btn btn-sm" id="confirmOk" style="' + (danger ? 'background:#ef4444;color:#fff;box-shadow:0 6px 14px rgba(239,68,68,.22)' : 'background:var(--brand);color:#fff') + '">' + esc(confirmText) + '</button>' +
                    '</div>' +
                '</div>' +
            '</div>';
        let done = false;
        function close(val) {
            if (done) return;
            done = true;
            root.innerHTML = '';
            document.removeEventListener('keydown', onKey);
            resolve(val);
        }
        function onKey(e) {
            if (e.key === 'Escape') close(false);
        }
        $('#confirmCancel', root).onclick = function () { close(false); };
        $('#confirmOk', root).onclick = function () { close(true); };
        $('#confirmBackdrop', root).onclick = function (e) { if (e.target && e.target.id === 'confirmBackdrop') close(false); };
        document.addEventListener('keydown', onKey);
        setTimeout(function () { const c = $('#confirmCancel', root); if (c) c.focus(); }, 30);
    });
}

/* ------------------------------ 常量 ------------------------------ */
const HISTORY = 60;

// 运行环境规格：进入后台后由 /admin/monitor 的真实数据填充，不预置任何示例值
const SPEC = {
    hostname: '',
    os: '',
    kernel: '',
    cpuModel: '',
    cores: 0,
    memTotalMB: 0,
    swapTotalMB: 0,
    gpuModel: '',
    gpuNames: [],
    vramTotalMB: 0,
    diskTotalGB: 0,
    diskUsedGB: 0,
    port: 0,
    judgeMax: 2,
};

const STATUS_TEXT = { online: '在线', idle: '空闲', offline: '离线' };
const EVENT_COLORS = {
    accept: '#10b981', submit: '#6366f1', login: '#0ea5e9', wrong: '#ef4444',
    tle: '#f59e0b', register: '#8b5cf6', ban: '#f59e0b', system: '#94a3b8',
};
const AVATAR_THEMES = [
    ['#6366f1', '#8b5cf6'], ['#0ea5e9', '#2563eb'], ['#10b981', '#059669'], ['#f59e0b', '#f97316'],
    ['#ec4899', '#e11d48'], ['#8b5cf6', '#d946ef'], ['#14b8a6', '#0d9488'], ['#f43f5e', '#fb7185'],
];

/* ------------------------------ 全局状态 ------------------------------ */
const state = {
    me: null,
    backend: { available: false, user: null },
    live: { api: false, gpu: true, polling: false, fails: 0, lastProbe: 0, eventSig: '', python: '' },
    loggingIn: false,
    users: [],
    problems: [],
    tags: [],
    settings: null,
    content: { trainings: [], contests: [], discussions: [], articles: [] },
    contentTab: 'trainings',
    problemEditor: null,
    events: [],
    eventVersion: 0,
    _eventVersion: -1,
    queue: { running: [], waiting: [] },
    metrics: null,
    panel: 'monitor',
    filter: 'all',
    onlineQuery: '',
    tickMs: 2000,
    timer: null,
    lastUpdate: 0,
    onlineHistory: [],
};
const charts = {};

/* ------------------------------ 图表 ------------------------------ */
function tracePath(ctx, pts) {
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
        const xc = (pts[i].x + pts[i + 1].x) / 2;
        const yc = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
}

function LineChart(canvas, tip, cfg) {
    this.canvas = canvas;
    this.tip = tip;
    this.cfg = cfg;
    this.wrap = canvas.parentElement;
    this.pad = { l: 40, r: cfg.rightMax ? 38 : 14, t: 10, b: 24 };
    this.hoverIdx = -1;
    this.data = null;
    this.n = 0;
    this.winSec = 120;
    this._bind();
    const self = this;
    if (window.ResizeObserver) {
        this._ro = new ResizeObserver(function () { self.draw(); });
        this._ro.observe(this.wrap);
    } else {
        window.addEventListener('resize', function () { self.draw(); });
    }
}
LineChart.prototype.setData = function (data, winSec) {
    this.data = data;
    this.winSec = winSec || 120;
    const first = data[this.cfg.series[0].key] || [];
    this.n = first.length;
    this.draw();
};
LineChart.prototype._bind = function () {
    const self = this;
    this.wrap.addEventListener('mousemove', function (e) {
        if (!self.data || !self.n) return;
        const rect = self.wrap.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const l = self.pad.l, r = self.pad.r;
        const pw = rect.width - l - r;
        if (pw <= 0) return;
        let idx = Math.round(((x - l) / pw) * (self.n - 1));
        idx = Math.max(0, Math.min(self.n - 1, idx));
        if (x < l - 12 || x > l + pw + 12) idx = -1;
        if (idx !== self.hoverIdx) {
            self.hoverIdx = idx;
            self.draw();
        }
    });
    this.wrap.addEventListener('mouseleave', function () {
        if (self.hoverIdx !== -1) {
            self.hoverIdx = -1;
            self.draw();
        }
    });
};
LineChart.prototype.draw = function () {
    if (!this.data) return;
    const rect = this.wrap.getBoundingClientRect();
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (w < 10 || h < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
    }
    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cfg = this.cfg;
    const l = this.pad.l, r = this.pad.r, t = this.pad.t, b = this.pad.b;
    const pw = w - l - r, ph = h - t - b;
    const n = this.n;

    let leftMax = cfg.leftMax || 100;
    if (cfg.autoMax) {
        let mx = 0;
        cfg.series.forEach(function (s) {
            const arr = this.data[s.key] || [];
            for (let i = 0; i < arr.length; i++) if (arr[i] > mx) mx = arr[i];
        }, this);
        leftMax = niceCeil(Math.max(mx * 1.25, cfg.minMax || 100));
    }
    const rightMax = cfg.rightMax || 0;

    const ticks = 4;
    ctx.font = '10px -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= ticks; i++) {
        const y = Math.round(t + ph - (i / ticks) * ph) + 0.5;
        ctx.strokeStyle = i === 0 ? '#e6e9f2' : '#f1f3f9';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(l, y);
        ctx.lineTo(l + pw, y);
        ctx.stroke();
        if (cfg.leftFormat) {
            ctx.fillStyle = '#94a3b8';
            ctx.textAlign = 'right';
            ctx.fillText(cfg.leftFormat(leftMax * i / ticks), l - 8, y);
        }
        if (rightMax && cfg.rightFormat) {
            ctx.fillStyle = '#a5a3c9';
            ctx.textAlign = 'left';
            ctx.fillText(cfg.rightFormat(rightMax * i / ticks), l + pw + 7, y);
        }
    }

    ctx.fillStyle = '#9aa5b8';
    ctx.textBaseline = 'top';
    const xTicks = 4;
    for (let i = 0; i <= xTicks; i++) {
        const frac = i / xTicks;
        const x = l + frac * pw;
        const sec = Math.round(this.winSec * (1 - frac));
        const label = sec <= 0 ? '现在' : '-' + sec + 's';
        ctx.textAlign = i === 0 ? 'left' : i === xTicks ? 'right' : 'center';
        ctx.fillText(label, x, t + ph + 8);
    }

    const ptsBySeries = [];
    cfg.series.forEach(function (s) {
        const arr = this.data[s.key] || [];
        const max = s.axis === 'right' ? (rightMax || 1) : leftMax;
        const pts = [];
        for (let i = 0; i < arr.length; i++) {
            const x = l + (n <= 1 ? 0 : (i / (n - 1)) * pw);
            const y = t + ph - clamp(arr[i] / max, 0, 1) * ph;
            pts.push({ x: x, y: y, v: arr[i] });
        }
        ptsBySeries.push(pts);
        if (pts.length < 2) return;
        if (s.fill) {
            const grad = ctx.createLinearGradient(0, t, 0, t + ph);
            grad.addColorStop(0, hexA(s.color, 0.2));
            grad.addColorStop(0.72, hexA(s.color, 0.03));
            grad.addColorStop(1, hexA(s.color, 0));
            ctx.beginPath();
            tracePath(ctx, pts);
            ctx.lineTo(pts[pts.length - 1].x, t + ph);
            ctx.lineTo(pts[0].x, t + ph);
            ctx.closePath();
            ctx.fillStyle = grad;
            ctx.fill();
        }
        ctx.beginPath();
        tracePath(ctx, pts);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
        const last = pts[pts.length - 1];
        ctx.beginPath();
        ctx.arc(last.x, last.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = hexA(s.color, 0.16);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(last.x, last.y, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = s.color;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
    }, this);

    if (this.hoverIdx >= 0 && this.hoverIdx < n) {
        const hx = l + (n <= 1 ? 0 : (this.hoverIdx / (n - 1)) * pw);
        ctx.save();
        ctx.strokeStyle = 'rgba(148,163,184,.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(hx, t);
        ctx.lineTo(hx, t + ph);
        ctx.stroke();
        ctx.restore();

        const ts = Date.now() - (n - 1 - this.hoverIdx) * state.tickMs;
        let html = '<div class="tip-time">' + fmtTime(new Date(ts)) + '</div>';
        cfg.series.forEach(function (s, si) {
            const pts = ptsBySeries[si];
            if (!pts || !pts[this.hoverIdx]) return;
            const p = pts[this.hoverIdx];
            ctx.beginPath();
            ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#fff';
            ctx.fill();
            ctx.beginPath();
            ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
            ctx.fillStyle = s.color;
            ctx.fill();
            html += '<div class="tip-row"><span class="tip-dot" style="background:' + s.color + '"></span>' + esc(s.label) + '<b>' + esc(s.format(p.v)) + '</b></div>';
        }, this);
        if (this.tip) {
            this.tip.innerHTML = html;
            this.tip.style.opacity = '1';
            const tw = this.tip.offsetWidth || 120;
            this.tip.style.left = clamp(hx, tw / 2 + 4, w - tw / 2 - 4) + 'px';
        }
    } else if (this.tip) {
        this.tip.style.opacity = '0';
    }
};

function initCharts() {
    charts.cpuMem = new LineChart(document.getElementById('chartCpuMem'), document.getElementById('tipCpuMem'), {
        series: [
            { key: 'cpu', label: 'CPU', color: '#4f46e5', fill: true, axis: 'left', format: function (v) { return v.toFixed(1) + '%'; } },
            { key: 'mem', label: '内存', color: '#10b981', fill: true, axis: 'left', format: function (v) { return v.toFixed(1) + '%'; } },
        ],
        leftMax: 100,
        leftFormat: function (v) { return Math.round(v) + '%'; },
    });
    charts.gpu = new LineChart(document.getElementById('chartGpu'), document.getElementById('tipGpu'), {
        series: [
            { key: 'gpu', label: 'GPU 利用率', color: '#f97316', fill: true, axis: 'left', format: function (v) { return v.toFixed(1) + '%'; } },
            { key: 'vram', label: '显存占用', color: '#8b5cf6', fill: false, axis: 'right', format: function (v) { return v.toFixed(2) + ' GB'; } },
        ],
        leftMax: 100,
        rightMax: 12,
        leftFormat: function (v) { return Math.round(v) + '%'; },
        rightFormat: function (v) { return v.toFixed(0) + 'G'; },
    });
    charts.net = new LineChart(document.getElementById('chartNet'), document.getElementById('tipNet'), {
        series: [
            { key: 'down', label: '下行', color: '#0ea5e9', fill: true, axis: 'left', format: function (v) { return fmtRate(v); } },
            { key: 'up', label: '上行', color: '#14b8a6', fill: false, axis: 'left', format: function (v) { return fmtRate(v); } },
        ],
        autoMax: true,
        minMax: 160,
        leftFormat: function (v) { return v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v)); },
    });
}

/* ------------------------------ 用户数据规范化 ------------------------------ */
function normalizeUser(u) {
    // 在线状态 / 页面 / IP 等由 /admin/monitor 的 presence 覆盖，这里只保证字段齐全
    return Object.assign({}, u, {
        email: u.email || '',
        isAdmin: !!u.isAdmin,
        isBanned: !!u.isBanned,
        status: 'offline',
        page: '—',
        ip: '',
        lastActiveAt: null,
        todaySubs: 0,
        solved: 0,
    });
}

/* ------------------------------ 指标数据容器 ------------------------------ */
function pushHist(arr, v) {
    arr.push(v);
    if (arr.length > HISTORY) arr.shift();
}
function createMetrics() {
    // 所有数值都由 /admin/monitor 填充；首次拉取前保持空曲线，不做任何本地估算
    state.metrics = {
        cpu: 0,
        cores: [],
        memUsed: 0,
        swapUsed: 0,
        gpu: null,
        vram: null,
        gpuTemp: null,
        gpuPower: null,
        netDown: 0,
        netUp: 0,
        netTotalDown: 0,
        netTotalUp: 0,
        load1: 0,
        load5: 0,
        load15: 0,
        uptime: 0,
        diskTotalGB: 0,
        diskUsedGB: 0,
        diskPct: 0,
        cpuHistory: new Array(HISTORY).fill(0),
        memHistory: new Array(HISTORY).fill(0),
        gpuHistory: new Array(HISTORY).fill(0),
        vramHistory: new Array(HISTORY).fill(0),
        netDownHistory: new Array(HISTORY).fill(0),
        netUpHistory: new Array(HISTORY).fill(0),
    };
    return state.metrics;
}

/* ------------------------------ 在线状态统计 ------------------------------ */
function currentPageLabel() {
    const map = {
        monitor: '管理后台 · 系统监控', online: '管理后台 · 在线用户',
        users: '管理后台 · 用户管理', problems: '管理后台 · 题目管理', tags: '管理后台 · 标签管理',
        content: '管理后台 · 内容管理', settings: '管理后台 · 系统设置',
    };
    return map[state.panel] || '管理后台';
}
function countStatus() {
    let online = 0, idle = 0, offline = 0;
    state.users.forEach(function (u) {
        if (u.status === 'online') online++;
        else if (u.status === 'idle') idle++;
        else offline++;
    });
    return { online: online, idle: idle, offline: offline, total: state.users.length };
}

/* ------------------------------ 动态流 ------------------------------ */
function addEvent(type, html, ts) {
    state.events.unshift({ id: Date.now() + '_' + Math.random(), type: type, html: html, ts: ts || Date.now() });
    if (state.events.length > 40) state.events.length = 40;
    state.eventVersion++;
}

/* ------------------------------ 渲染：监控面板 ------------------------------ */
function levelColor(base, pct, warnAt, critAt) {
    if (pct >= critAt) return '#ef4444';
    if (pct >= warnAt) return '#f59e0b';
    return base;
}
function oneMinuteAgoIdx(len) {
    const steps = Math.max(1, Math.round(60000 / state.tickMs));
    return clamp(len - 1 - steps, 0, Math.max(0, len - 1));
}
function setDelta(id, now, prev, digits, suffix, mode) {
    const el = document.getElementById(id);
    if (!el) return;
    if (prev == null || !isFinite(prev)) {
        el.className = 'kpi-delta flat';
        el.textContent = '—';
        return;
    }
    const d = now - prev;
    const eps = digits === 0 ? 0.5 : 0.05;
    if (Math.abs(d) < eps) {
        el.className = 'kpi-delta flat';
        el.textContent = '持平';
        return;
    }
    const up = d > 0;
    if (mode === 'people') {
        el.className = 'kpi-delta ' + (up ? 'good' : 'neutral');
    } else {
        el.className = 'kpi-delta ' + (up ? 'up' : 'down');
    }
    el.textContent = (up ? '▲ ' : '▼ ') + Math.abs(d).toFixed(digits) + (suffix || '');
}
function renderKpis() {
    const m = state.metrics;
    if (!m || !state.live.api) return;
    const idx = oneMinuteAgoIdx(m.cpuHistory.length);
    const liveOn = state.live.api;
    const gpuMissing = liveOn && !state.live.gpu;
    const gpuUnknown = liveOn && state.live.gpu && m.gpu == null;
    const gpuNone = gpuMissing || gpuUnknown;

    // CPU
    setText('kpiCpuVal', m.cpu.toFixed(1));
    setDelta('kpiCpuDelta', m.cpu, m.cpuHistory[idx], 1, '%');
    setText('kpiCpuSub', SPEC.cores + ' 核 · 负载 ' + m.load1.toFixed(2) + ' / ' + m.load5.toFixed(2) + ' / ' + m.load15.toFixed(2));
    const cpuBar = document.getElementById('kpiCpuBar');
    if (cpuBar) {
        cpuBar.style.width = clamp(m.cpu, 0, 100).toFixed(1) + '%';
        cpuBar.style.background = levelColor('#4f46e5', m.cpu, 62, 84);
    }

    // GPU
    if (gpuNone) {
        setText('kpiGpuVal', 'N/A');
        setText('kpiGpuUnit', '');
        const gd = document.getElementById('kpiGpuDelta');
        if (gd) { gd.className = 'kpi-delta flat'; gd.textContent = '—'; }
        const gsub = document.getElementById('kpiGpuSub');
        if (gsub) {
            gsub.title = gpuMissing
                ? '未检测到可用 GPU：没有 nvidia-smi，Windows 性能计数器也不可用（虚拟机 / 远程桌面常见）'
                : '已检测到 ' + SPEC.gpuModel + '，但读取不到利用率计数器';
        }
        setText('kpiGpuSub', gpuMissing ? '未检测到可用 GPU' : '利用率不可用');
        const gpuBarNone = document.getElementById('kpiGpuBar');
        if (gpuBarNone) { gpuBarNone.style.width = '0%'; gpuBarNone.style.background = '#e2e8f0'; }
    } else {
        setText('kpiGpuVal', m.gpu.toFixed(1));
        setText('kpiGpuUnit', '%');
        const gsub2 = document.getElementById('kpiGpuSub');
        if (gsub2) gsub2.title = '';
        setDelta('kpiGpuDelta', m.gpu, m.gpuHistory[idx], 1, '%');
        const gpuParts = [];
        if (m.gpuTemp != null) gpuParts.push(m.gpuTemp.toFixed(0) + ' °C');
        if (m.gpuPower != null) gpuParts.push(m.gpuPower.toFixed(0) + ' W');
        gpuParts.push('显存 ' + (m.vram != null ? (m.vram / 1024).toFixed(1) + ' GB' : '—'));
        setText('kpiGpuSub', gpuParts.join(' · '));
        const gpuBar = document.getElementById('kpiGpuBar');
        if (gpuBar) {
            gpuBar.style.width = clamp(m.gpu, 0, 100).toFixed(1) + '%';
            gpuBar.style.background = levelColor('#f97316', m.gpu, 72, 88);
        }
    }

    // 内存
    const memPct = m.memUsed / SPEC.memTotalMB * 100;
    setText('kpiMemVal', memPct.toFixed(1));
    setDelta('kpiMemDelta', memPct, m.memHistory[idx], 1, '%');
    setText('kpiMemSub', (m.memUsed / 1024).toFixed(1) + ' / ' + (SPEC.memTotalMB / 1024).toFixed(0) + ' GB · 交换 ' + (m.swapUsed / 1024).toFixed(2) + ' GB');
    const memBar = document.getElementById('kpiMemBar');
    if (memBar) {
        memBar.style.width = clamp(memPct, 0, 100).toFixed(1) + '%';
        memBar.style.background = levelColor('#10b981', memPct, 74, 88);
    }

    // 在线用户
    const counts = countStatus();
    const oIdx = oneMinuteAgoIdx(state.onlineHistory.length);
    setText('kpiOnlineVal', String(counts.online));
    setText('kpiOnlineUnit', '/ ' + counts.total + ' 人');
    setDelta('kpiOnlineDelta', counts.online, state.onlineHistory[oIdx], 0, ' 人', 'people');
    const rate = counts.total ? Math.round(counts.online / counts.total * 100) : 0;
    setText('kpiOnlineSub', counts.idle + ' 人空闲 · ' + counts.offline + ' 人离线 · 在线率 ' + rate + '%');
    const denom = Math.max(1, counts.total);
    const onBar = document.getElementById('kpiOnlineBarOn');
    const idleBar = document.getElementById('kpiOnlineBarIdle');
    if (onBar) onBar.style.width = (counts.online / denom * 100).toFixed(1) + '%';
    if (idleBar) idleBar.style.width = (counts.idle / denom * 100).toFixed(1) + '%';

    // 图表图例与 mini 指标
    setText('legCpuVal', m.cpu.toFixed(1) + '%');
    setText('legMemVal', memPct.toFixed(1) + '%');
    setText('legNetDown', fmtRate(m.netDown));
    setText('legNetUp', fmtRate(m.netUp));
    if (gpuNone) {
        setText('legGpuVal', '—');
        setText('legVramVal', '—');
        setText('gpuTemp', '—');
        setText('gpuPower', '—');
        setText('gpuVram', gpuMissing ? '未检测到 GPU' : '利用率不可用');
    } else {
        setText('legGpuVal', m.gpu.toFixed(1) + '%');
        setText('legVramVal', m.vram != null ? (m.vram / 1024).toFixed(1) + ' GB' : '—');
        setText('gpuTemp', m.gpuTemp != null ? m.gpuTemp.toFixed(0) + ' °C' : '—');
        setText('gpuPower', m.gpuPower != null ? m.gpuPower.toFixed(0) + ' W' : '—');
        const vramTotalTxt = SPEC.vramTotalMB > 0 ? (SPEC.vramTotalMB / 1024).toFixed(0) + ' GB' : '—';
        setText('gpuVram', (m.vram != null ? (m.vram / 1024).toFixed(1) : '—') + ' / ' + vramTotalTxt);
    }
    setText('netDownVal', fmtRate(m.netDown));
    setText('netUpVal', fmtRate(m.netUp));
    setText('netTotal', fmtGB(m.netTotalDown + m.netTotalUp));
}

function buildCores() {
    const grid = document.getElementById('coreGrid');
    if (!grid) return;
    grid.innerHTML = '';
    for (let i = 0; i < SPEC.cores; i++) {
        const el = document.createElement('div');
        el.className = 'core';
        el.innerHTML =
            '<div class="core-val" id="coreVal' + i + '">--%</div>' +
            '<div class="core-track"><div class="core-fill" id="coreFill' + i + '" style="height:0%"></div></div>' +
            '<div class="core-id">CPU ' + i + '</div>';
        grid.appendChild(el);
    }
}
function renderCores() {
    const m = state.metrics;
    if (!m || !state.live.api || !SPEC.cores) return;
    let sum = 0;
    for (let i = 0; i < SPEC.cores; i++) {
        const p = m.cores[i] || 0;
        sum += p;
        const fill = document.getElementById('coreFill' + i);
        const val = document.getElementById('coreVal' + i);
        if (fill) {
            fill.style.height = clamp(p, 2, 100).toFixed(1) + '%';
            fill.style.background = p >= 85
                ? 'linear-gradient(180deg,#f87171,#ef4444)'
                : p >= 60
                    ? 'linear-gradient(180deg,#fbbf24,#f59e0b)'
                    : 'linear-gradient(180deg,#818cf8,#4f46e5)';
        }
        if (val) val.textContent = p.toFixed(0) + '%';
    }
    setText('coreAvgText', '平均 ' + (sum / SPEC.cores).toFixed(1) + '%');
}

function renderCharts() {
    const m = state.metrics;
    if (!m || !charts.cpuMem || !state.live.api) return;
    const win = Math.round(HISTORY * state.tickMs / 1000);
    const winText = win % 60 === 0 ? (win / 60) + ' 分钟' : win + ' 秒';
    setText('chartWinLabel', '最近 ' + winText);
    charts.cpuMem.setData({ cpu: m.cpuHistory, mem: m.memHistory }, win);
    // 显存右轴按实际容量铺设，避免 4 GB 显卡按 12 GB 刻度压在底部
    if (charts.gpu && charts.gpu.cfg) {
        charts.gpu.cfg.rightMax = SPEC.vramTotalMB > 0 ? Math.max(1, Math.round(SPEC.vramTotalMB / 1024)) : 12;
    }
    charts.gpu.setData({ gpu: m.gpuHistory, vram: m.vramHistory }, win);
    charts.net.setData({ down: m.netDownHistory, up: m.netUpHistory }, win);
}

function renderServerInfo() {
    const m = state.metrics;
    if (!m || !state.live.api) return;
    setText('infoUptime', fmtUptime(m.uptime));
    setText('infoQueue', SPEC.judgeMax + ' 并发 · ' + state.queue.running.length + ' 运行 · ' + state.queue.waiting.length + ' 排队');
    if (m.diskTotalGB) {
        setText('infoDisk', m.diskUsedGB.toFixed(1) + ' / ' + m.diskTotalGB.toFixed(0) + ' GB (' + m.diskPct.toFixed(1) + '%)');
    } else {
        setText('infoDisk', SPEC.diskUsedGB.toFixed(1) + ' / ' + SPEC.diskTotalGB + ' GB (' + (SPEC.diskUsedGB / SPEC.diskTotalGB * 100).toFixed(1) + '%)');
    }
    if (state.live.api) {
        setText('srvHostname', SPEC.hostname);
        setText('srvIp', location.host);
        setText('infoOs', SPEC.os);
        setText('infoKernel', SPEC.kernel);
        setText('infoCpu', (SPEC.cpuModel || '未知处理器') + ' · ' + SPEC.cores + ' 核');
        const infoGpuEl = document.getElementById('infoGpu');
        if (infoGpuEl) infoGpuEl.title = state.live.gpu ? SPEC.gpuNames.join(' / ') : '';
        setText('infoGpu', state.live.gpu
            ? ((SPEC.gpuNames.length ? SPEC.gpuNames.join(' + ') : SPEC.gpuModel) + (SPEC.vramTotalMB > 0 ? ' · ' + Math.round(SPEC.vramTotalMB / 1024) + ' GB' : ''))
            : '未检测到可用 GPU');
        setText('infoMem', fmtGB(SPEC.memTotalMB * 1048576) + ' 物理内存');
        setText('infoRuntime', 'Python ' + (state.live.python || '—'));
        const gpuCardSubEl = document.getElementById('gpuCardSub');
        if (gpuCardSubEl) gpuCardSubEl.title = state.live.gpu ? SPEC.gpuNames.join(' / ') : '';
        setText('gpuCardSub', state.live.gpu
            ? (SPEC.gpuModel.replace(/^(NVIDIA|AMD|Intel)\s+/i, '') + (SPEC.vramTotalMB > 0 ? ' · ' + Math.round(SPEC.vramTotalMB / 1024) + ' GB' : '') +
               (SPEC.gpuNames.length > 1 ? ' · 共 ' + SPEC.gpuNames.length + ' 块 GPU' : ''))
            : '未检测到可用 GPU');
        setText('coreCardSub', SPEC.cores + ' 个逻辑核心 · ' + (SPEC.cpuModel || ''));
    }
}

function renderQueue() {
    const q = state.queue;
    const slotsEl = document.getElementById('queueSlots');
    if (!slotsEl) return;
    let slotsHtml = '';
    for (let i = 0; i < SPEC.judgeMax; i++) {
        const job = q.running[i];
        slotsHtml += '<div class="qslot ' + (job ? 'busy' : '') + '">' + (job ? '运行中 · ' + esc(job.username) : '空闲') + '</div>';
    }
    slotsEl.innerHTML = slotsHtml;

    const jobsEl = document.getElementById('queueJobs');
    if (!q.running.length) {
        jobsEl.innerHTML = '<div class="queue-empty">当前没有正在运行的判题任务</div>';
    } else {
        jobsEl.innerHTML = q.running.map(function (job) {
            const hasTotal = job.total > 0;
            const pct = hasTotal ? clamp(job.elapsed / job.total * 100, 4, 100) : 100;
            const timeText = hasTotal
                ? Math.min(job.elapsed, job.total).toFixed(1) + 's / ' + job.total.toFixed(1) + 's'
                : '已运行 ' + job.elapsed.toFixed(1) + 's';
            return '<div class="queue-job">' +
                '<div class="qj-top"><span>' + esc(job.username) + ' → #' + job.problemId + ' ' + esc(job.problemTitle || '') + '</span>' +
                '<span class="qj-time">' + timeText + '</span></div>' +
                '<div class="qj-meta"><span class="qj-lang">' + (job.lang === 'python' || job.lang === 'py' ? 'Python' : 'C++') + '</span><span>' + (hasTotal ? '编译运行 · 测试点评测中' : 'judge_server 评测中 · 完成后写入提交记录') + '</span></div>' +
                '<div class="qj-bar"><i' + (hasTotal ? '' : ' class="indet"') + ' style="width:' + pct.toFixed(0) + '%"></i></div>' +
                '</div>';
        }).join('');
    }

    const waitEl = document.getElementById('queueWaiting');
    if (!q.waiting.length) {
        waitEl.innerHTML = '';
    } else {
        waitEl.innerHTML = '<div class="waiting-title">排队等待（' + q.waiting.length + '）</div><div class="waiting-list">' +
            q.waiting.map(function (j) {
                return '<span class="waiting-chip">' + esc(j.username) + ' · #' + j.problemId + ' · ' + (j.lang === 'python' || j.lang === 'py' ? 'Python' : 'C++') + '</span>';
            }).join('') + '</div>';
    }

    const pill = document.getElementById('queueStatePill');
    if (pill) {
        if (q.running.length >= SPEC.judgeMax) {
            pill.className = 'status-pill idle';
            pill.innerHTML = '<span class="s-dot"></span>已满';
        } else if (q.running.length > 0) {
            pill.className = 'status-pill online';
            pill.innerHTML = '<span class="s-dot"></span>判题中';
        } else {
            pill.className = 'status-pill offline';
            pill.innerHTML = '<span class="s-dot"></span>空闲';
        }
    }
}

function renderEvents(force) {
    const feed = document.getElementById('eventsFeed');
    if (!feed) return;
    if (!force && state._eventVersion === state.eventVersion) return;
    state._eventVersion = state.eventVersion;
    if (!state.events.length) {
        feed.innerHTML = '<div class="queue-empty">暂无动态</div>';
        return;
    }
    feed.innerHTML = state.events.map(function (ev) {
        return '<div class="feed-item">' +
            '<span class="feed-dot" style="background:' + (EVENT_COLORS[ev.type] || '#94a3b8') + '"></span>' +
            '<span class="feed-text">' + ev.html + '</span>' +
            '<span class="feed-time" data-ts="' + ev.ts + '">' + timeAgo(ev.ts) + '</span>' +
            '</div>';
    }).join('');
}
function refreshFeedTimes() {
    $$('#eventsFeed .feed-time').forEach(function (el) {
        el.textContent = timeAgo(Number(el.dataset.ts));
    });
}

function updateLastUpdateText() {
    const el = document.getElementById('lastUpdateText');
    if (!el) return;
    el.textContent = '更新于 ' + fmtTime(new Date(state.lastUpdate || Date.now())) + ' · 每 ' + (state.tickMs / 1000) + ' 秒自动刷新';
}

/* ------------------------------ 渲染：用户 / 在线 / 题目 / 标签 ------------------------------ */
function avatarStyle(seed) {
    const idx = (Math.abs(Number(seed) || 1) - 1) % AVATAR_THEMES.length;
    const t = AVATAR_THEMES[idx < 0 ? 0 : idx];
    return 'background:linear-gradient(135deg,' + t[0] + ',' + t[1] + ')';
}
function avatarHtml(u, extraClass) {
    return '<span class="avatar ' + (extraClass || '') + '" style="' + avatarStyle(u.id) + '">' + esc(String(u.username || '?').charAt(0).toUpperCase()) + '</span>';
}
function userCellsHtml(u) {
    const isMe = state.me && u.id === state.me.id;
    const badges = [];
    if (u.isAdmin) badges.push('<span class="tag-mini admin">管理员</span>');
    if (isMe) badges.push('<span class="tag-mini you">当前</span>');
    if (u.isBanned) badges.push('<span class="tag-mini banned">已封禁</span>');
    return '<div class="user-cell">' + avatarHtml(u) + '<div><div class="u-name">' + esc(u.username) + badges.join('') + '</div>' +
        '<div class="u-meta">' + esc(u.email || '未填写邮箱') + ' · ID ' + esc(u.id) + '</div></div></div>';
}
function sortedUsers() {
    const rank = { online: 0, idle: 1, offline: 2 };
    return state.users.slice().sort(function (a, b) {
        const ra = rank[a.status] == null ? 3 : rank[a.status];
        const rb = rank[b.status] == null ? 3 : rank[b.status];
        if (ra !== rb) return ra - rb;
        return (b.lastActiveAt || 0) - (a.lastActiveAt || 0);
    });
}

function renderDashOnline() {
    const body = document.getElementById('dashOnlineBody');
    if (!body) return;
    const counts = countStatus();
    setText('dashOnlineSub', '共 ' + counts.total + ' 位用户 · ' + counts.online + ' 人在线 · ' + counts.idle + ' 人空闲 · ' + counts.offline + ' 人离线');
    const list = sortedUsers().slice(0, 8);
    if (!list.length) {
        body.innerHTML = '<tr><td colspan="6"><div class="empty"><b>暂无用户</b>连接后端或创建用户后将在此显示</div></td></tr>';
        return;
    }
    body.innerHTML = list.map(function (u) {
        return '<tr>' +
            '<td>' + userCellsHtml(u) + '</td>' +
            '<td><span class="status-pill ' + u.status + '"><span class="s-dot"></span>' + (STATUS_TEXT[u.status] || '离线') + '</span></td>' +
            '<td class="page-cell" title="' + esc(u.page || '') + '">' + esc(u.page || '—') + '</td>' +
            '<td class="mono">' + esc(u.ip || '—') + '</td>' +
            '<td>' + timeAgo(u.lastActiveAt) + '</td>' +
            '<td>' + (u.todaySubs || 0) + '</td>' +
            '</tr>';
    }).join('');
}

function renderOnlineRows() {
    const counts = countStatus();
    setText('onlineSumOnline', String(counts.online));
    setText('onlineSumIdle', String(counts.idle));
    setText('onlineSumOffline', String(counts.offline));
    setText('onlineSumTotal', String(counts.total));
    setText('cntAll', String(counts.total));
    setText('cntOnline', String(counts.online));
    setText('cntIdle', String(counts.idle));
    setText('cntOffline', String(counts.offline));
    setText('onlineUpdated', '每 ' + (state.tickMs / 1000) + ' 秒刷新 · 上次 ' + fmtTime(new Date(state.lastUpdate || Date.now())));
    setText('navOnlineBadge', String(counts.online));

    const q = state.onlineQuery.trim().toLowerCase();
    let list = sortedUsers();
    if (state.filter !== 'all') {
        list = list.filter(function (u) { return u.status === state.filter; });
    }
    if (q) {
        list = list.filter(function (u) {
            return String(u.username || '').toLowerCase().indexOf(q) >= 0 ||
                String(u.ip || '').toLowerCase().indexOf(q) >= 0 ||
                String(u.page || '').toLowerCase().indexOf(q) >= 0;
        });
    }
    const body = document.getElementById('onlineBody');
    if (!body) return;
    if (!list.length) {
        body.innerHTML = '<tr><td colspan="7"><div class="empty"><b>没有匹配的用户</b>试试调整筛选条件或搜索关键词</div></td></tr>';
        return;
    }
    body.innerHTML = list.map(function (u) {
        const action = u.isAdmin
            ? '<span style="font-size:11.5px;color:#94a3b8">—</span>'
            : '<button type="button" class="btn btn-sm ' + (u.isBanned ? 'btn-outline' : 'btn-danger') + '" data-ban-user="' + u.id + '">' + (u.isBanned ? '解封' : '封禁') + '</button>';
        return '<tr>' +
            '<td>' + userCellsHtml(u) + '</td>' +
            '<td><span class="status-pill ' + u.status + '"><span class="s-dot"></span>' + (STATUS_TEXT[u.status] || '离线') + '</span></td>' +
            '<td class="page-cell" title="' + esc(u.page || '') + '">' + esc(u.page || '—') + '</td>' +
            '<td class="mono">' + esc(u.ip || '—') + '</td>' +
            '<td>' + timeAgo(u.lastActiveAt) + '</td>' +
            '<td>' + (u.todaySubs || 0) + '</td>' +
            '<td>' + action + '</td>' +
            '</tr>';
    }).join('');
}

function renderUsers() {
    const list = document.getElementById('usersList');
    if (!list) return;
    setText('usersCount', '共 ' + state.users.length + ' 位用户');
    setText('navUsersBadge', String(state.users.length));
    if (!state.users.length) {
        list.innerHTML = '<div class="empty"><b>暂无用户</b>可通过右侧表单创建第一位用户</div>';
        return;
    }
    const sorted = state.users.slice().sort(function (a, b) {
        return (b.isAdmin ? 1 : 0) - (a.isAdmin ? 1 : 0) || (a.id - b.id);
    });
    list.innerHTML = sorted.map(function (u) {
        const isMe = state.me && u.id === state.me.id;
        const badges = [];
        if (u.isAdmin) badges.push('<span class="tag-mini admin">管理员</span>');
        if (isMe) badges.push('<span class="tag-mini you">当前</span>');
        if (u.isBanned) badges.push('<span class="tag-mini banned">已封禁</span>');
        return '<div class="user-row">' +
            '<div class="user-cell">' + avatarHtml(u) + '<div><div class="u-name">' + esc(u.username) + badges.join('') + '</div>' +
            '<div class="u-meta">ID ' + esc(u.id) + ' · ' + esc(u.email || '未填写邮箱') + ' · 注册于 ' + fmtDate(u.createdAt) + '</div></div></div>' +
            '<div class="user-row-right">' +
            '<span class="u-status ' + u.status + '" data-ustatus="' + esc(u.id) + '"><span class="dot"></span>' + (STATUS_TEXT[u.status] || '离线') + '</span>' +
            (u.isAdmin ? '' : '<button type="button" class="btn btn-sm ' + (u.isBanned ? 'btn-outline' : 'btn-danger') + '" data-ban-user="' + u.id + '">' + (u.isBanned ? '解封' : '封禁') + '</button>') +
            '</div></div>';
    }).join('');
}
function refreshUserStatusDots() {
    $$('[data-ustatus]').forEach(function (el) {
        const u = state.users.find(function (x) { return x.id === Number(el.dataset.ustatus); });
        if (!u) return;
        el.className = 'u-status ' + u.status;
        el.innerHTML = '<span class="dot"></span>' + (STATUS_TEXT[u.status] || '离线');
    });
}

function diffClass(d) {
    const s = String(d || '');
    if (s.indexOf('入门') >= 0) return 'diff-0';
    if (s.indexOf('普及-') === 0) return 'diff-1';
    if (s.indexOf('普及+') === 0) return 'diff-3';
    if (s.indexOf('普及') === 0) return 'diff-2';
    if (s.indexOf('提高+') === 0) return 'diff-5';
    if (s.indexOf('提高') === 0) return 'diff-4';
    if (s.indexOf('省选') === 0) return 'diff-6';
    if (s.indexOf('NOI') === 0) return 'diff-7';
    return 'diff-2';
}
function renderProblems() {
    const list = document.getElementById('problemsList');
    if (!list) return;
    setText('problemsCount', '共 ' + state.problems.length + ' 题');
    setText('navProblemsBadge', String(state.problems.length));
    if (!state.problems.length) {
        list.innerHTML = '<div class="empty"><b>暂无题目</b>可点击右上角「新建题目」添加第一道题目</div>';
        return;
    }
    const sorted = state.problems.slice().sort(function (a, b) { return a.id - b.id; });
    list.innerHTML = sorted.map(function (p) {
        const tags = Array.isArray(p.tags) ? p.tags : [];
        return '<div class="prob-row">' +
            '<div class="prob-main">' +
            '<div class="prob-title"><span class="prob-id">#' + esc(p.id) + '</span><span>' + esc(p.title || '未命名题目') + '</span>' +
            '<span class="diff ' + diffClass(p.difficulty) + '">' + esc(p.difficulty || '入门') + '</span></div>' +
            '<div class="prob-meta"><span>' + esc(p.category || '未分类') + '</span>' +
            (p.timeLimit ? '<span>时限 ' + esc(p.timeLimit) + ' ms</span>' : '') +
            tags.map(function (t) { return '<span class="chip">' + esc(t) + '</span>'; }).join('') +
            '</div></div>' +
            '<div class="prob-actions">' +
            '<button type="button" class="btn btn-sm btn-outline" data-edit-problem="' + p.id + '">编辑</button>' +
            '<button type="button" class="btn btn-sm btn-danger" data-del-problem="' + p.id + '">删除</button>' +
            '</div>' +
            '</div>';
    }).join('');
}

function renderTags() {
    const wrap = document.getElementById('tagsList');
    if (!wrap) return;
    setText('tagsCount', '共 ' + state.tags.length + ' 个标签');
    setText('navTagsBadge', String(state.tags.length));
    if (!state.tags.length) {
        wrap.innerHTML = '<div class="empty" style="width:100%"><b>暂无标签</b>在下方输入框添加第一个标签</div>';
        return;
    }
    wrap.innerHTML = state.tags.map(function (t) {
        return '<span class="tag-chip">' + esc(t) + '<button type="button" data-del-tag="' + esc(t) + '" title="删除标签">×</button></span>';
    }).join('');
}

/* ------------------------------ 面板切换 ------------------------------ */
function renderChartsAfterLayout() {
    requestAnimationFrame(function () {
        renderCharts();
        if (charts.cpuMem) charts.cpuMem.draw();
        if (charts.gpu) charts.gpu.draw();
        if (charts.net) charts.net.draw();
    });
}
function switchPanel(panel, silent) {
    state.panel = panel;
    $$('.nav-item').forEach(function (el) { el.classList.toggle('active', el.dataset.panel === panel); });
    $$('.panel').forEach(function (el) { el.classList.toggle('active', el.id === 'panel-' + panel); });
    const titles = {
        monitor: ['系统监控', '监控中心'], online: ['在线用户', '监控中心'],
        users: ['用户管理', '内容管理'], problems: ['题目管理', '内容管理'], tags: ['标签管理', '内容管理'],
        content: ['内容管理', '内容管理'], settings: ['系统设置', '系统'],
    };
    const t = titles[panel] || titles.monitor;
    setText('tbTitle', t[0]);
    setText('tbCrumb', t[1]);
    closeSidebar();
    const content = $('#content');
    if (content && !silent) content.scrollTop = 0;

    if (panel === 'monitor') {
        renderKpis();
        renderCores();
        renderServerInfo();
        renderQueue();
        renderEvents(true);
        renderDashOnline();
        updateLastUpdateText();
        renderChartsAfterLayout();
    } else if (panel === 'online') {
        renderOnlineRows();
    } else if (panel === 'users') {
        renderUsers();
    } else if (panel === 'problems') {
        if (!state.problemEditor) showProblemListView();
        renderProblems();
    } else if (panel === 'tags') {
        renderTags();
    } else if (panel === 'content') {
        renderContent();
        loadContent();
    } else if (panel === 'settings') {
        renderSettings();
        loadSettings();
    }
    if (state.me) {
        const meU = state.users.find(function (u) { return u.id === state.me.id; });
        if (meU) meU.page = currentPageLabel();
    }
}

/* ------------------------------ 真实监控数据接入 ------------------------------ */
function updateLiveBadges() {
    const pill = document.getElementById('dataPill');
    if (!pill) return;
    if (state.live.api) {
        setText('dataPillText', '后端实时数据');
        pill.classList.add('blue');
        pill.title = '数据来自 judge_server.py 的 /admin/monitor 接口（系统真实采集）';
        setText('serviceStateSub', '已连接真实后端 · 实时监控 · 管理员 ' + ((state.me && state.me.username) || 'admin'));
    } else {
        setText('dataPillText', '监控接口不可用');
        pill.classList.remove('blue');
        pill.title = '未能读取 /admin/monitor：后端版本过旧或接口暂不可用';
        setText('serviceStateSub', '后端已连接 · 监控不可用 · 管理员 ' + ((state.me && state.me.username) || 'admin'));
    }
    const notice = document.getElementById('liveNotice');
    const span = notice ? notice.querySelector('span') : null;
    if (span) {
        span.textContent = state.live.api
            ? '已连接后端服务：管理操作与服务器监控均来自 judge_server.py 真实接口（Cookie 会话）。CPU / GPU / 内存为系统实时采集，在线状态按最近活动时间统计。'
            : '无法读取 /admin/monitor：请确认 judge_server.py 已更新到带监控接口的版本。管理员登录与用户 / 题目 / 标签管理仍可正常使用。';
    }
}

async function pollLiveMonitor(initial) {
    if (state.live.polling) return;
    state.live.polling = true;
    state.live.lastProbe = Date.now();
    try {
        const data = await api('/admin/monitor');
        state.live.fails = 0;
        state.live.api = true;
        applyLiveMonitor(data, initial);
        state.live.error = '';
    } catch (err) {
        state.live.fails++;
        state.live.error = (err && err.message) || '监控接口不可用';
        if (initial || state.live.fails >= 3) {
            if (state.live.api && !initial) toast('监控接口连续失败，暂无法刷新服务器指标', 'error');
            state.live.api = false;
        }
    } finally {
        state.live.polling = false;
        updateLiveBadges();
    }
}

function applyLiveMonitor(data, initial) {
    const m = state.metrics;
    if (!m) return;
    const srv = (data && data.server) || {};
    const cpu = srv.cpu || {};
    const mem = srv.memory || {};
    const disk = srv.disk || {};
    const net = srv.network || {};
    const gpuList = Array.isArray(srv.gpu) ? srv.gpu : null;
    const gpu = gpuList && gpuList.length ? gpuList[0] : null;

    // 主机与硬件规格
    if (srv.hostname) SPEC.hostname = srv.hostname;
    if (srv.os) SPEC.os = srv.os;
    if (srv.kernel) SPEC.kernel = srv.kernel;
    if (srv.cpuModel) SPEC.cpuModel = srv.cpuModel;
    if (srv.python) state.live.python = srv.python;
    if (cpu.count && cpu.count !== SPEC.cores) {
        SPEC.cores = cpu.count;
        buildCores();
    }
    if (mem.total) SPEC.memTotalMB = mem.total / 1048576;
    if (mem.swapTotal != null) SPEC.swapTotalMB = mem.swapTotal / 1048576;
    if (gpu && gpu.memTotalMB) {
        SPEC.vramTotalMB = Number(gpu.memTotalMB) || 0;
    } else if (gpu) {
        SPEC.vramTotalMB = 0;
    }
    if (gpu && gpu.name) SPEC.gpuModel = gpu.name;
    SPEC.gpuNames = gpuList ? gpuList.map(function (g) { return g && g.name; }).filter(Boolean) : [];
    state.live.gpu = !!gpu;
    state.live.gpuVendor = (gpu && gpu.vendor) || '';
    state.live.gpuSource = (gpu && gpu.source) || '';

    m.cpu = Number(cpu.percent) || 0;
    m.cores = [];
    for (let i = 0; i < SPEC.cores; i++) {
        const v = (cpu.cores && cpu.cores[i] != null) ? Number(cpu.cores[i]) : m.cpu;
        m.cores.push(isFinite(v) ? v : m.cpu);
    }
    m.memUsed = (Number(mem.used) || 0) / 1048576;
    m.swapUsed = (Number(mem.swapUsed) || 0) / 1048576;
    // 缺失值记 null，避免把“读不到”显示成 0（渲染层统一显示 —）
    m.gpu = gpu && gpu.util != null && isFinite(Number(gpu.util)) ? Number(gpu.util) : null;
    m.vram = gpu && gpu.memUsedMB != null && isFinite(Number(gpu.memUsedMB)) ? Number(gpu.memUsedMB) : null;
    m.gpuTemp = gpu && gpu.temp != null && isFinite(Number(gpu.temp)) ? Number(gpu.temp) : null;
    m.gpuPower = gpu && gpu.power != null && isFinite(Number(gpu.power)) ? Number(gpu.power) : null;
    m.netDown = Number(net.rxRateKB) || 0;
    m.netUp = Number(net.txRateKB) || 0;
    m.netTotalDown = Number(net.rxTotal) || 0;
    m.netTotalUp = Number(net.txTotal) || 0;
    const load = Array.isArray(srv.load) ? srv.load : null;
    m.load1 = load ? Number(load[0]) || 0 : 0;
    m.load5 = load ? Number(load[1]) || 0 : 0;
    m.load15 = load ? Number(load[2]) || 0 : 0;
    m.uptime = Number(srv.uptime) || 0;
    m.diskTotalGB = (Number(disk.total) || 0) / 1073741824;
    m.diskUsedGB = (Number(disk.used) || 0) / 1073741824;
    m.diskPct = Number(disk.percent) || 0;

    // 判题队列
    const judge = (data && data.judge) || {};
    if (judge.concurrency) SPEC.judgeMax = Number(judge.concurrency) || SPEC.judgeMax;
    state.queue.running = (judge.running || []).map(function (j, i) {
        return {
            id: j.id != null ? j.id : ('run' + i),
            userId: j.userId,
            username: j.username || '未知用户',
            problemId: j.problemId,
            problemTitle: j.problemTitle || '',
            lang: j.lang || 'cpp',
            elapsed: Number(j.elapsed) || 0,
            total: 0,
            live: true,
        };
    });
    state.queue.waiting = (judge.waitingJobs || []).map(function (j, i) {
        return {
            id: j.id != null ? j.id : ('wait' + i),
            userId: j.userId,
            username: j.username || '未知用户',
            problemId: j.problemId,
            problemTitle: j.problemTitle || '',
            lang: j.lang || 'cpp',
            elapsed: 0,
            total: 0,
            live: true,
        };
    });

    // 在线状态
    const byId = {};
    ((data && data.online && data.online.users) || []).forEach(function (u) {
        if (u && u.id != null) byId[u.id] = u;
    });
    state.users.forEach(function (u) {
        const p = byId[u.id];
        if (!p) {
            u.status = 'offline';
            u.page = '—';
            return;
        }
        u.status = p.state || 'offline';
        u.page = u.status === 'offline' ? '—' : (p.page || '—');
        if (p.ip) u.ip = p.ip;
        if (p.lastSeen) u.lastActiveAt = Number(p.lastSeen) * 1000;
        if (p.todaySubs != null) u.todaySubs = Number(p.todaySubs) || 0;
        if (p.solved != null) u.solved = Number(p.solved) || 0;
    });

    // 动态流（只在内容变化时重排）
    if (Array.isArray(data && data.events)) {
        const list = data.events.slice().reverse().map(function (ev, i) {
            const who = ev.username ? '<b>' + esc(ev.username) + '</b> ' : '';
            return {
                id: 'live_' + ev.ts + '_' + i,
                type: ev.type || 'system',
                html: who + esc(ev.text || ''),
                ts: (Number(ev.ts) || 0) * 1000,
            };
        }).slice(0, 40);
        const sig = list.map(function (e) { return e.id; }).join('|');
        if (sig !== state.live.eventSig) {
            state.live.eventSig = sig;
            state.events = list;
            state.eventVersion++;
        }
    }

    // 历史曲线
    const memPct = SPEC.memTotalMB ? (m.memUsed / SPEC.memTotalMB * 100) : 0;
    if (initial) {
        const fill = function (arr, v) {
            arr.length = 0;
            for (let i = 0; i < HISTORY; i++) arr.push(v);
        };
        fill(m.cpuHistory, m.cpu);
        fill(m.memHistory, memPct);
        fill(m.gpuHistory, m.gpu == null ? 0 : m.gpu);
        fill(m.vramHistory, m.vram == null ? 0 : m.vram / 1024);
        fill(m.netDownHistory, m.netDown);
        fill(m.netUpHistory, m.netUp);
        const c = countStatus();
        state.onlineHistory.length = 0;
        for (let i = 0; i < HISTORY; i++) state.onlineHistory.push(c.online);
    } else {
        pushHist(m.cpuHistory, m.cpu);
        pushHist(m.memHistory, memPct);
        pushHist(m.gpuHistory, m.gpu == null ? 0 : m.gpu);
        pushHist(m.vramHistory, m.vram == null ? 0 : m.vram / 1024);
        pushHist(m.netDownHistory, m.netDown);
        pushHist(m.netUpHistory, m.netUp);
    }
}


/* ------------------------------ 定时器与主循环 ------------------------------ */
function updateClock() {
    const now = new Date();
    const week = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
    setText('clockText', now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) + ' 周' + week + ' ' + fmtTime(now));
}
function startClock() {
    updateClock();
    setInterval(updateClock, 1000);
}
function startTicker() {
    if (state.timer) clearInterval(state.timer);
    state.timer = setInterval(tick, state.tickMs);
}
async function tick() {
    if (!state.metrics) return;
    if (state.live.api) {
        await pollLiveMonitor(false);
    } else if (Date.now() - state.live.lastProbe > 10000) {
        // 监控接口掉线后低频重试，恢复后自动继续轮询
        pollLiveMonitor(false);
    }
    const counts = countStatus();
    state.onlineHistory.push(counts.online);
    if (state.onlineHistory.length > HISTORY) state.onlineHistory.shift();
    state.lastUpdate = Date.now();
    renderTickUI();
}
function updateNavBadges() {
    const counts = countStatus();
    setText('navOnlineBadge', String(counts.online));
    setText('navUsersBadge', String(state.users.length));
    setText('navProblemsBadge', String(state.problems.length));
    setText('navTagsBadge', String(state.tags.length));
    setText('navContentBadge', String(contentTotal()));
}

function contentTotal() {
    const c = state.content || {};
    return ['trainings', 'contests', 'discussions', 'articles'].reduce(function (sum, k) {
        return sum + (Array.isArray(c[k]) ? c[k].length : 0);
    }, 0);
}

function normalizeContent(raw) {
    const out = { trainings: [], contests: [], discussions: [], articles: [] };
    if (raw && typeof raw === 'object') {
        ['trainings', 'contests', 'discussions', 'articles'].forEach(function (k) {
            out[k] = Array.isArray(raw[k]) ? raw[k] : [];
        });
    }
    return out;
}
function renderTickUI() {
    updateNavBadges();
    if (state.panel === 'monitor') {
        updateLastUpdateText();
        renderKpis();
        renderCores();
        renderCharts();
        renderServerInfo();
        renderQueue();
        renderEvents();
        refreshFeedTimes();
        renderDashOnline();
    } else if (state.panel === 'online') {
        renderOnlineRows();
    } else if (state.panel === 'users') {
        refreshUserStatusDots();
    }
}

/* ------------------------------ 认证与后端接入 ------------------------------ */
/* ------------------------------ 认证与后端接入 ------------------------------ */
async function api(path, options) {
    options = options || {};
    // 告诉后端管理员当前在哪个面板，用于在线列表里的“当前页面”
    const headers = Object.assign({
        'Content-Type': 'application/json',
        'X-WOJ-Page': encodeURIComponent(currentPageLabel()),
    }, options.headers || {});
    let resp;
    try {
        resp = await fetch(path, Object.assign({ credentials: 'include', headers: headers }, options));
    } catch (e) {
        throw new Error('无法连接后端服务');
    }
    let data = null;
    try { data = await resp.json(); } catch (e) {}
    if (!resp.ok) {
        throw new Error((data && data.error) || ('请求失败 (' + resp.status + ')'));
    }
    return data || {};
}

async function probeBackend() {
    if (!/^https?:$/.test(location.protocol)) return { available: false, user: null };
    const ctrl = new AbortController();
    const tid = setTimeout(function () { ctrl.abort(); }, 2500);
    try {
        const resp = await fetch('/me', {
            credentials: 'include',
            headers: { 'Accept': 'application/json' },
            signal: ctrl.signal,
        });
        clearTimeout(tid);
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (ct.indexOf('application/json') < 0) return { available: false, user: null };
        if (resp.status === 200) {
            let user = null;
            try { user = await resp.json(); } catch (e) {}
            return { available: true, user: user };
        }
        return { available: true, user: null };
    } catch (e) {
        clearTimeout(tid);
        return { available: false, user: null };
    }
}

function showLoginError(msg) {
    setText('loginErrorText', msg);
    const box = document.getElementById('loginError');
    if (box) box.classList.add('show');
}
function hideLoginError() {
    const box = document.getElementById('loginError');
    if (box) box.classList.remove('show');
}
function setLoginLoading(loading) {
    const btn = document.getElementById('loginSubmit');
    if (!btn) return;
    btn.classList.toggle('loading', loading);
    btn.disabled = loading;
}
function updateBackendHint(probe) {
    const hint = document.getElementById('loginBackendHint');
    const text = document.getElementById('loginBackendText');
    if (!hint || !text) return;
    hint.classList.remove('ok', 'warn');
    if (probe.available) {
        hint.classList.add('ok');
        text.textContent = '已检测到后端服务（judge_server.py），将使用 Cookie 会话登录';
    } else {
        hint.classList.add('warn');
        text.textContent = '未检测到后端服务：请通过 judge_server.py 提供的地址访问本页面';
    }
}
function showLoginView() {
    const app = document.getElementById('appView');
    const login = document.getElementById('loginView');
    if (app) app.classList.add('hidden');
    if (login) login.classList.remove('hidden');
}

async function enterApp(user) {
    state.me = user;

    // 顶栏用户信息
    setText('userChipName', user.username || 'admin');
    const av = document.getElementById('userChipAvatar');
    if (av) {
        av.textContent = String(user.username || 'A').charAt(0).toUpperCase();
        av.style.background = 'linear-gradient(135deg,#4f46e5,#7c3aed)';
    }

    const notice = document.getElementById('liveNotice');
    if (notice) notice.classList.remove('hidden');
    const back = document.getElementById('backToSite');
    if (back) back.classList.remove('hidden');
    setText('dataPillText', '正在连接后端…');
    const pill = document.getElementById('dataPill');
    if (pill) {
        pill.classList.add('blue');
        pill.title = '数据来自 judge_server.py 的 /admin/monitor 接口';
    }
    setText('serviceStateText', 'judge_server 运行中');
    setText('serviceStateSub', '已连接后端 · 管理员 ' + (user.username || 'admin'));

    state.queue = { running: [], waiting: [] };
    state.events = [];
    state.eventVersion = 0;
    state._eventVersion = -1;
    state.live.api = false;
    state.live.fails = 0;
    state.live.eventSig = '';
    createMetrics();
    state.onlineHistory = new Array(HISTORY).fill(0);

    // 用户 / 题目 / 标签读取真实接口
    try {
        const results = await Promise.all([
            api('/users').catch(function () { return []; }),
            api('/problems').catch(function () { return []; }),
            api('/tags').catch(function () { return []; }),
            api('/settings').catch(function () { return null; }),
            api('/admin/content').catch(function () { return null; }),
        ]);
        const users = results[0], problems = results[1], tags = results[2];
        state.settings = results[3] || null;
        if (results[4] && typeof results[4] === 'object') state.content = normalizeContent(results[4]);
        state.users = (Array.isArray(users) ? users : []).map(normalizeUser);
        const meU = state.users.find(function (u) { return u.id === state.me.id; });
        if (meU) {
            meU.status = 'online';
            meU.page = '管理后台 · 系统监控';
            meU.lastActiveAt = Date.now();
        }
        state.problems = Array.isArray(problems) ? problems : [];
        state.tags = Array.isArray(tags) ? tags : [];
    } catch (err) {
        toast('加载后端数据失败：' + (err.message || '未知错误'), 'error');
    }

    // 第一帧实时监控数据
    await pollLiveMonitor(true);

    // 切换视图
    const login = document.getElementById('loginView');
    const app = document.getElementById('appView');
    if (login) login.classList.add('hidden');
    if (app) app.classList.remove('hidden');

    buildCores();
    state.lastUpdate = Date.now();
    updateNavBadges();
    switchPanel('monitor', true);
    startTicker();
}

async function handleLogin(e) {
    if (e) e.preventDefault();
    if (state.loggingIn) return;
    hideLoginError();
    const username = ($('#loginUsername') && $('#loginUsername').value.trim()) || '';
    const password = ($('#loginPassword') && $('#loginPassword').value) || '';
    if (!username) return showLoginError('请输入管理员账号');
    if (!password) return showLoginError('请输入密码');
    if (!state.backend.available) {
        return showLoginError('未检测到后端服务，请通过 judge_server.py 提供的地址访问本页面');
    }

    state.loggingIn = true;
    setLoginLoading(true);
    try {
        let user = null;
        try {
            user = await api('/login', { method: 'POST', body: JSON.stringify({ username: username, password: password }) });
        } catch (err) {
            showLoginError(err.message || '登录失败，请检查账号密码');
            return;
        }
        if (!user || !user.isAdmin) {
            try { await api('/logout', { method: 'POST' }); } catch (err) {}
            showLoginError('该账号不是管理员，无法访问管理后台');
            return;
        }
        await enterApp(user);
    } finally {
        state.loggingIn = false;
        setLoginLoading(false);
    }
}

async function handleLogout() {
    const ok = await confirmDialog({
        title: '确定退出登录吗？',
        desc: '退出后需要重新登录才能访问管理后台。',
        confirmText: '退出登录',
        danger: true,
    });
    if (!ok) return;
    if (state.timer) {
        clearInterval(state.timer);
        state.timer = null;
    }
    try { await api('/logout', { method: 'POST' }); } catch (e) {}
    state.me = null;
    state.metrics = null;
    state.events = [];
    state.queue = { running: [], waiting: [] };
    state.users = [];
    state.problems = [];
    state.tags = [];
    state.settings = null;
    state.content = { trainings: [], contests: [], discussions: [], articles: [] };
    state.problemEditor = null;
    state.live.api = false;
    const app = document.getElementById('appView');
    if (app) app.classList.add('hidden');
    hideLoginError();
    const probe = await probeBackend();
    state.backend = probe;
    updateBackendHint(probe);
    showLoginView();
    toast('已退出登录', 'success');
}

/* ------------------------------ 数据操作 ------------------------------ */
async function reloadLiveCollection(kind) {
    try {
        if (kind === 'users') {
            const users = await api('/users');
            const list = Array.isArray(users) ? users : [];
            const byId = new Map(state.users.map(function (u) { return [u.id, u]; }));
            state.users = list.map(function (u) {
                const prev = byId.get(u.id);
                if (prev) return Object.assign({}, prev, u, { email: u.email || '' });
                return {
                    id: u.id, username: u.username, email: u.email || '', isAdmin: !!u.isAdmin, isBanned: !!u.isBanned,
                    createdAt: u.createdAt || new Date().toISOString(), status: 'offline', page: '—', ip: '—',
                    lastActiveAt: Date.now(), todaySubs: 0, solved: 0,
                };
            });
        } else if (kind === 'problems') {
            const ps = await api('/problems');
            state.problems = Array.isArray(ps) ? ps : [];
        } else if (kind === 'tags') {
            const ts = await api('/tags');
            state.tags = Array.isArray(ts) ? ts : [];
        }
    } catch (e) {
        // 忽略刷新失败，下一次操作或刷新页面会恢复
    }
}
function refreshUserViews() {
    updateNavBadges();
    if (state.panel === 'users') renderUsers();
    if (state.panel === 'online') renderOnlineRows();
    renderDashOnline();
    if (state.panel === 'monitor') renderKpis();
}

async function toggleBan(u) {
    if (!u) return;
    if (u.isAdmin) return toast('不能操作管理员账号', 'error');
    const banning = !u.isBanned;
    const ok = await confirmDialog({
        title: (banning ? '确定要封禁用户「' : '确定要解封用户「') + u.username + '」吗？',
        desc: banning ? '封禁后该用户将无法登录、提交代码或查看提交记录。' : '解封后该用户可恢复正常登录与提交。',
        confirmText: banning ? '确认封禁' : '确认解封',
        danger: banning,
    });
    if (!ok) return;
    try {
        await api('/toggle_ban', { method: 'POST', body: JSON.stringify({ userId: u.id }) });
        await reloadLiveCollection('users');
        addEvent('ban', '<b>' + esc(u.username) + '</b> 已被管理员' + (banning ? '封禁' : '解封'));
        toast((banning ? '封禁' : '解封') + '成功', 'success');
        refreshUserViews();
    } catch (err) {
        toast(err.message || '操作失败', 'error');
    }
}

async function handleCreateUser(e) {
    e.preventDefault();
    const form = document.getElementById('createUserForm');
    const username = ($('#newUsername') && $('#newUsername').value.trim()) || '';
    const password = ($('#newPassword') && $('#newPassword').value) || '';
    const email = ($('#newEmail') && $('#newEmail').value.trim()) || '';
    if (username.length < 2 || username.length > 32) return toast('用户名长度应为 2-32 个字符', 'error');
    if (password.length < 6 || password.length > 128) return toast('密码长度应为 6-128 个字符', 'error');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('邮箱格式不正确', 'error');
    if (state.users.some(function (u) { return u.username === username; })) return toast('用户名已存在', 'error');

    const btn = form ? form.querySelector('button[type="submit"]') : null;
    if (btn) btn.disabled = true;
    try {
        await api('/create_user', { method: 'POST', body: JSON.stringify({ username: username, password: password, email: email }) });
        await reloadLiveCollection('users');
        addEvent('register', '<b>' + esc(username) + '</b> 被管理员创建为新用户');
        toast('创建成功', 'success');
        if (form) form.reset();
        refreshUserViews();
    } catch (err) {
        toast(err.message || '创建失败', 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleDeleteProblem(id) {
    const p = state.problems.find(function (x) { return x.id === id; });
    if (!p) return;
    const ok = await confirmDialog({
        title: '确定要删除题目 #' + p.id + ' 吗？',
        desc: '「' + p.title + '」及其测试点文件将被移入回收目录，该操作不可恢复。',
        confirmText: '确认删除',
        danger: true,
    });
    if (!ok) return;
    try {
        await api('/delete_problem', { method: 'POST', body: JSON.stringify({ problemId: id }) });
        await reloadLiveCollection('problems');
        toast('删除成功', 'success');
        renderProblems();
    } catch (err) {
        toast(err.message || '删除失败', 'error');
    }
}

async function handleAddTag(e) {
    e.preventDefault();
    const tag = ($('#newTag') && $('#newTag').value.trim()) || '';
    if (!tag) return toast('请输入标签名', 'error');
    if (state.tags.indexOf(tag) >= 0) return toast('标签已存在', 'error');
    try {
        await api('/add_tag', { method: 'POST', body: JSON.stringify({ tag: tag }) });
        await reloadLiveCollection('tags');
        const input = document.getElementById('newTag');
        if (input) input.value = '';
        toast('添加成功', 'success');
        renderTags();
    } catch (err) {
        toast(err.message || '添加失败', 'error');
    }
}

async function handleDeleteTag(tag) {
    const ok = await confirmDialog({
        title: '确定要删除标签「' + tag + '」吗？',
        desc: '删除后会同时从所有题目的 meta.json 中移除该标签。',
        confirmText: '确认删除',
        danger: true,
    });
    if (!ok) return;
    try {
        await api('/delete_tag', { method: 'POST', body: JSON.stringify({ tag: tag }) });
        await reloadLiveCollection('tags');
        await reloadLiveCollection('problems');
        toast('删除成功', 'success');
        renderTags();
        renderProblems();
    } catch (err) {
        toast(err.message || '删除失败', 'error');
    }
}

/* =========================================================================
 * 题目编辑器（洛谷风格题面编辑）
 * ========================================================================= */
const LP_DIFFICULTIES = ['入门', '普及-', '普及', '普及+/提高-', '提高', '提高+/省选-', '省选/NOI-', 'NOI/NOI+/CTS'];

const LP_TOOLS = [
    { cmd: 'undo', label: '↶', title: '撤销' },
    { cmd: 'redo', label: '↷', title: '重做' },
    { sep: true },
    { cmd: 'bold', label: 'B', title: '加粗' },
    { cmd: 'italic', label: 'I', title: '斜体' },
    { cmd: 'strike', label: 'S', title: '删除线' },
    { cmd: 'code', label: '</>', title: '行内代码' },
    { cmd: 'codeblock', label: '```', title: '代码块' },
    { cmd: 'quote', label: '引用', title: '引用' },
    { cmd: 'ul', label: '•', title: '无序列表' },
    { cmd: 'ol', label: '1.', title: '有序列表' },
    { cmd: 'link', label: '链接', title: '插入链接' },
    { cmd: 'image', label: '图片', title: '插入图片' },
    { cmd: 'table', label: '表格', title: '插入表格' },
    { cmd: 'hr', label: '—', title: '分隔线' },
    { cmd: 'math', label: 'Σ', title: '数学公式' },
];

function lpToolbarHtml() {
    return LP_TOOLS.map(function (t) {
        if (t.sep) return '<span class="lp-tool-sep"></span>';
        return '<button type="button" class="lp-tool lp-tool-' + t.cmd + '" data-md-cmd="' + t.cmd + '" title="' + esc(t.title) + '">' + esc(t.label) + '</button>';
    }).join('') +
        '<span class="lp-tool-right">' +
            '<button type="button" class="lp-tool lp-tool-text" data-md-preview-toggle title="切换预览">预览</button>' +
            '<button type="button" class="lp-tool lp-tool-text" data-md-fullscreen title="全屏编辑">全屏</button>' +
        '</span>';
}

function lpMdFieldHtml(id, label, value, placeholder) {
    return (
        '<div class="lp-field">' +
            '<label class="lp-label" for="' + id + '">' + esc(label) + '</label>' +
            '<div class="lp-control">' +
                '<div class="lp-md" data-md-wrap>' +
                    '<div class="lp-toolbar">' + lpToolbarHtml() + '</div>' +
                    '<div class="lp-md-body">' +
                        '<div class="lp-editor-pane">' +
                            '<div class="lp-gutter" aria-hidden="true"></div>' +
                            '<textarea id="' + id + '" class="lp-textarea" spellcheck="false" placeholder="' + esc(placeholder || '') + '">' + esc(value || '') + '</textarea>' +
                        '</div>' +
                        '<div class="lp-preview md-body" data-md-preview></div>' +
                    '</div>' +
                    '<div class="lp-md-foot">' +
                        '<span class="lp-count" data-md-count>字数统计：0 字符</span>' +
                        '<label class="lp-sync"><input type="checkbox" data-md-nosync /> 禁止滚动同步</label>' +
                        '<button type="button" class="lp-linkbtn" data-md-top>回到顶部</button>' +
                    '</div>' +
                '</div>' +
            '</div>' +
        '</div>'
    );
}

function lpSampleRowHtml(s, idx) {
    s = s || { input: '', output: '' };
    return (
        '<div class="lp-sample" data-sample>' +
            '<div class="lp-sample-head"><span data-sample-title>样例组 #' + (idx + 1) + '</span>' +
            '<button type="button" class="lp-x" data-remove-sample title="删除样例">×</button></div>' +
            '<div class="lp-sample-grid">' +
                '<label class="lp-sample-cell"><span>样例输入</span><textarea class="lp-sample-area" data-sample-input spellcheck="false" placeholder="样例输入">' + esc(s.input || '') + '</textarea></label>' +
                '<label class="lp-sample-cell"><span>样例输出</span><textarea class="lp-sample-area" data-sample-output spellcheck="false" placeholder="样例输出">' + esc(s.output || '') + '</textarea></label>' +
            '</div>' +
        '</div>'
    );
}

function lpTestRowHtml(tc, idx) {
    tc = tc || { input: '', output: '' };
    return (
        '<div class="lp-sample" data-test-row>' +
            '<div class="lp-sample-head"><span data-test-title>测试点 #' + (idx + 1) + '</span>' +
            '<button type="button" class="lp-x" data-remove-test title="删除测试点">×</button></div>' +
            '<div class="lp-sample-grid">' +
                '<label class="lp-sample-cell"><span>输入数据</span><textarea class="lp-sample-area" data-test-input spellcheck="false" placeholder="输入数据">' + esc(tc.input || '') + '</textarea></label>' +
                '<label class="lp-sample-cell"><span>输出数据</span><textarea class="lp-sample-area" data-test-output spellcheck="false" placeholder="输出数据">' + esc(tc.output || '') + '</textarea></label>' +
            '</div>' +
        '</div>'
    );
}

function lpVal(id) {
    const el = document.getElementById(id);
    return el ? el.value : '';
}

function lpSwitchTab(name) {
    const root = document.getElementById('problemEditorView');
    if (!root) return;
    root.querySelectorAll('[data-lp-tab]').forEach(function (b) {
        b.classList.toggle('active', b.dataset.lpTab === name);
    });
    root.querySelectorAll('[data-tab-panel]').forEach(function (p) {
        p.classList.toggle('hidden', p.dataset.tabPanel !== name);
    });
    if (state.problemEditor) state.problemEditor.tab = name;
}

function buildProblemEditorHtml(mode, data) {
    const d = data || {};
    const samples = Array.isArray(d.samples) && d.samples.length ? d.samples : [{ input: '', output: '' }];
    const tests = Array.isArray(d.testCases) ? d.testCases : [];
    const tags = Array.isArray(d.tags) ? d.tags : [];
    const title = mode === 'edit' ? '编辑题目 #' + (d.id != null ? d.id : '') : '新建题目';
    const diff = d.difficulty || '普及';
    const existingTags = state.tags.length
        ? '多个标签用逗号分隔，现有 ' + state.tags.length + ' 个标签可在「标签管理」中查看'
        : '可输入新标签，用逗号分隔';
    return (
        '<div class="lp-editor">' +
            '<div class="lp-head">' +
                '<div class="lp-title-row">' +
                    '<button type="button" class="lp-back" id="backToProblemsBtn">← 题目列表</button>' +
                    '<h2 class="lp-title">' + esc(title) + '</h2>' +
                '</div>' +
                '<div class="lp-tabs">' +
                    '<button type="button" class="lp-tab active" data-lp-tab="statement">题面设置</button>' +
                    '<button type="button" class="lp-tab" data-lp-tab="config">评测配置</button>' +
                '</div>' +
            '</div>' +
            '<div class="lp-body">' +
                '<div class="lp-tab-panel" data-tab-panel="statement">' +
                    '<div class="lp-field">' +
                        '<label class="lp-label" for="lpTitle">题目名称</label>' +
                        '<div class="lp-control"><input type="text" id="lpTitle" class="lp-input" maxlength="120" placeholder="请输入题目名称" value="' + esc(d.title || '') + '" /></div>' +
                    '</div>' +
                    lpMdFieldHtml('lpBackground', '题目背景', d.background, '可留空，补充题目的背景故事') +
                    lpMdFieldHtml('lpDescription', '题目描述', d.description, '详细描述题目要求…') +
                    lpMdFieldHtml('lpInputFormat', '输入格式', d.inputFormat, '说明输入数据的格式') +
                    lpMdFieldHtml('lpOutputFormat', '输出格式', d.outputFormat, '说明输出数据的格式') +
                    '<div class="lp-field">' +
                        '<label class="lp-label">样例</label>' +
                        '<div class="lp-control">' +
                            '<div class="lp-samples-head"><span class="lp-sublabel">样例组</span><button type="button" class="lp-linkbtn" id="addSampleBtn">添加</button></div>' +
                            '<div class="lp-samples" id="sampleRows">' + samples.map(lpSampleRowHtml).join('') + '</div>' +
                        '</div>' +
                    '</div>' +
                    lpMdFieldHtml('lpHint', '提示说明', d.hint, '提示、数据范围或补充说明') +
                    '<div class="lp-hint">注意填入数据范围</div>' +
                '</div>' +
                '<div class="lp-tab-panel hidden" data-tab-panel="config">' +
                    '<div class="lp-field"><label class="lp-label" for="lpCategory">分类</label><div class="lp-control"><input type="text" id="lpCategory" class="lp-input" maxlength="40" placeholder="例如：数组" value="' + esc(d.category || '') + '" /></div></div>' +
                    '<div class="lp-field"><label class="lp-label" for="lpDifficulty">难度</label><div class="lp-control"><select id="lpDifficulty" class="lp-input">' +
                        LP_DIFFICULTIES.map(function (x) {
                            return '<option value="' + esc(x) + '"' + (x === diff ? ' selected' : '') + '>' + esc(x) + '</option>';
                        }).join('') +
                    '</select></div></div>' +
                    '<div class="lp-field"><label class="lp-label" for="lpTimeLimit">时间限制</label><div class="lp-control lp-inline"><input type="number" id="lpTimeLimit" class="lp-input" min="500" step="500" value="' + esc(d.timeLimit || 2000) + '" /><span class="lp-unit">ms</span></div></div>' +
                    '<div class="lp-field"><label class="lp-label" for="lpTags">标签</label><div class="lp-control"><input type="text" id="lpTags" class="lp-input" placeholder="例如：数组,哈希表" value="' + esc(tags.join(',')) + '" /><div class="lp-hint">' + esc(existingTags) + '</div></div></div>' +
                    '<div class="lp-field"><label class="lp-label">测试数据</label><div class="lp-control">' +
                        '<div class="lp-samples-head"><span class="lp-sublabel">测试点</span><button type="button" class="lp-linkbtn" id="addTestBtn">添加</button></div>' +
                        '<div class="lp-samples" id="testRows">' + tests.map(lpTestRowHtml).join('') + '</div>' +
                        '<div class="lp-hint">' + (mode === 'edit' ? '修改后保存将整体替换题目目录下的 testcases/ 数据；不添加测试点则保持原有测试数据不变。' : '可留空，保存时默认取第一组样例作为测试点。') + '</div>' +
                    '</div></div>' +
                '</div>' +
                '<div class="lp-foot">' +
                    '<button type="button" class="lp-save" id="saveProblemBtn">保存</button>' +
                    '<button type="button" class="lp-ghost" id="cancelProblemBtn">取消</button>' +
                '</div>' +
            '</div>' +
        '</div>'
    );
}

function applyMdCommand(ta, cmd) {
    ta.focus();
    if (cmd === 'undo' || cmd === 'redo') {
        try { document.execCommand(cmd); } catch (e) {}
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        return;
    }
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const value = ta.value;
    const selected = value.slice(start, end);

    function surround(prefix, suffix, placeholder) {
        const text = selected || placeholder;
        ta.value = value.slice(0, start) + prefix + text + suffix + value.slice(end);
        const s = start + prefix.length;
        ta.setSelectionRange(s, s + text.length);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
    }

    if (cmd === 'bold') return surround('**', '**', '加粗文字');
    if (cmd === 'italic') return surround('*', '*', '斜体文字');
    if (cmd === 'strike') return surround('~~', '~~', '删除文字');
    if (cmd === 'code') return surround('`', '`', '代码');
    if (cmd === 'math') return surround('$', '$', 'x^2');
    if (cmd === 'codeblock') return surround('```\n', '\n```', selected || '代码');
    if (cmd === 'link') return surround('[', '](https://)', selected || '链接文字');
    if (cmd === 'image') return surround('![', '](https://)', selected || '图片描述');

    if (cmd === 'quote' || cmd === 'ul' || cmd === 'ol') {
        let lineStart = value.lastIndexOf('\n', start - 1) + 1;
        let lineEnd = value.indexOf('\n', end);
        if (lineEnd === -1) lineEnd = value.length;
        const lines = value.slice(lineStart, lineEnd).split('\n');
        const replaced = lines.map(function (line, i) {
            if (cmd === 'quote') return '> ' + line;
            if (cmd === 'ul') return '- ' + line;
            return (i + 1) + '. ' + line;
        }).join('\n');
        ta.value = value.slice(0, lineStart) + replaced + value.slice(lineEnd);
        ta.setSelectionRange(lineStart, lineStart + replaced.length);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        return;
    }

    let tpl = '';
    if (cmd === 'table') tpl = '\n| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |\n';
    else if (cmd === 'hr') tpl = '\n---\n';
    if (tpl) {
        ta.value = value.slice(0, start) + tpl + value.slice(end);
        const pos = start + tpl.length;
        ta.setSelectionRange(pos, pos);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

function initMarkdownEditor(wrap) {
    const ta = wrap.querySelector('.lp-textarea');
    if (!ta) return;
    const preview = wrap.querySelector('[data-md-preview]');
    const gutter = wrap.querySelector('.lp-gutter');
    const count = wrap.querySelector('[data-md-count]');
    const nosync = wrap.querySelector('[data-md-nosync]');
    const previewBtn = wrap.querySelector('[data-md-preview-toggle]');
    const fsBtn = wrap.querySelector('[data-md-fullscreen]');

    function syncGutter() {
        const lines = ta.value.split('\n').length;
        let out = '';
        for (let i = 1; i <= lines; i++) out += i + '\n';
        gutter.textContent = out;
        gutter.scrollTop = ta.scrollTop;
    }
    function renderPreview() {
        const html = window.WOJMarkdown ? window.WOJMarkdown.render(ta.value) : '';
        preview.innerHTML = html || '<div class="lp-preview-empty">预览区</div>';
    }
    function update() {
        syncGutter();
        renderPreview();
        if (count) count.textContent = '字数统计：' + ta.value.length + ' 字符';
    }

    ta.addEventListener('input', update);
    ta.addEventListener('scroll', function () {
        gutter.scrollTop = ta.scrollTop;
        if (nosync && nosync.checked) return;
        const denom = ta.scrollHeight - ta.clientHeight;
        const pdenom = preview.scrollHeight - preview.clientHeight;
        if (denom <= 0 || pdenom <= 0) return;
        preview.scrollTop = (ta.scrollTop / denom) * pdenom;
    });
    ta.addEventListener('keydown', function (e) {
        if (e.key !== 'Tab') return;
        e.preventDefault();
        const s = this.selectionStart, en = this.selectionEnd;
        this.setRangeText('    ', s, en, 'end');
        this.dispatchEvent(new Event('input', { bubbles: true }));
    });

    wrap.querySelectorAll('[data-md-cmd]').forEach(function (btn) {
        btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
        btn.addEventListener('click', function () { applyMdCommand(ta, btn.dataset.mdCmd); });
    });
    if (previewBtn) previewBtn.addEventListener('click', function () {
        wrap.classList.toggle('no-preview');
        previewBtn.classList.toggle('active', wrap.classList.contains('no-preview'));
    });
    if (fsBtn) fsBtn.addEventListener('click', function () {
        wrap.classList.toggle('is-fullscreen');
        const on = wrap.classList.contains('is-fullscreen');
        fsBtn.classList.toggle('active', on);
        fsBtn.textContent = on ? '退出' : '全屏';
        if (on) setTimeout(function () { ta.focus(); }, 20);
    });
    const topBtn = wrap.querySelector('[data-md-top]');
    if (topBtn) topBtn.addEventListener('click', function () {
        ta.scrollTop = 0;
        ta.focus();
        ta.setSelectionRange(0, 0);
    });
    update();
}

function lpRenumber(wrap, selector, prefix) {
    wrap.querySelectorAll(selector).forEach(function (el, idx) {
        el.textContent = prefix + (idx + 1);
    });
}

function initProblemEditor() {
    const root = document.getElementById('problemEditorView');
    if (!root) return;
    root.querySelectorAll('[data-md-wrap]').forEach(initMarkdownEditor);

    root.querySelectorAll('[data-lp-tab]').forEach(function (tab) {
        tab.addEventListener('click', function () { lpSwitchTab(tab.dataset.lpTab); });
    });

    const backBtn = document.getElementById('backToProblemsBtn');
    if (backBtn) backBtn.onclick = tryCloseProblemEditor;
    const cancelBtn = document.getElementById('cancelProblemBtn');
    if (cancelBtn) cancelBtn.onclick = tryCloseProblemEditor;

    const addSample = document.getElementById('addSampleBtn');
    if (addSample) addSample.onclick = function () {
        const wrap = document.getElementById('sampleRows');
        wrap.insertAdjacentHTML('beforeend', lpSampleRowHtml({ input: '', output: '' }, wrap.children.length));
        lpRenumber(wrap, '[data-sample-title]', '样例组 #');
    };
    const addTest = document.getElementById('addTestBtn');
    if (addTest) addTest.onclick = function () {
        const wrap = document.getElementById('testRows');
        wrap.insertAdjacentHTML('beforeend', lpTestRowHtml({ input: '', output: '' }, wrap.children.length));
        lpRenumber(wrap, '[data-test-title]', '测试点 #');
    };

    root.onclick = function (e) {
        const target = e.target;
        if (!target || !target.closest) return;
        const rmSample = target.closest('[data-remove-sample]');
        if (rmSample) {
            const row = rmSample.closest('[data-sample]');
            const wrap = row.parentElement;
            if (wrap.children.length <= 1) {
                wrap.querySelectorAll('textarea').forEach(function (t) { t.value = ''; });
            } else {
                row.remove();
                lpRenumber(wrap, '[data-sample-title]', '样例组 #');
            }
            return;
        }
        const rmTest = target.closest('[data-remove-test]');
        if (rmTest) {
            const row = rmTest.closest('[data-test-row]');
            const wrap = row.parentElement;
            row.remove();
            lpRenumber(wrap, '[data-test-title]', '测试点 #');
        }
    };

    const saveBtn = document.getElementById('saveProblemBtn');
    if (saveBtn) saveBtn.onclick = saveProblemEditor;
}

async function saveProblemEditor() {
    const root = document.getElementById('problemEditorView');
    if (!root) return;
    const title = lpVal('lpTitle').trim();
    if (!title) { lpSwitchTab('statement'); toast('请填写题目名称', 'error'); return; }
    const description = lpVal('lpDescription').trim();
    if (!description) { lpSwitchTab('statement'); toast('请填写题目描述', 'error'); return; }

    const samples = [];
    root.querySelectorAll('[data-sample]').forEach(function (row) {
        const inp = row.querySelector('[data-sample-input]').value;
        const outp = row.querySelector('[data-sample-output]').value;
        if (inp.trim() || outp.trim()) samples.push({ input: inp, output: outp });
    });
    const testCases = [];
    root.querySelectorAll('[data-test-row]').forEach(function (row) {
        testCases.push({
            input: row.querySelector('[data-test-input]').value,
            output: row.querySelector('[data-test-output]').value,
        });
    });
    if (!samples.length && !testCases.length) {
        lpSwitchTab('statement');
        toast('请至少填写一组样例，或在「评测配置」中添加测试数据', 'error');
        return;
    }

    const tagsRaw = lpVal('lpTags').trim();
    const tags = tagsRaw ? tagsRaw.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean) : [];
    let timeLimit = parseInt(lpVal('lpTimeLimit') || '2000', 10);
    if (!(timeLimit >= 500)) timeLimit = 2000;

    const payload = {
        title: title,
        category: lpVal('lpCategory').trim() || '未分类',
        difficulty: lpVal('lpDifficulty') || '普及',
        background: lpVal('lpBackground'),
        description: description,
        inputFormat: lpVal('lpInputFormat'),
        outputFormat: lpVal('lpOutputFormat'),
        hint: lpVal('lpHint'),
        samples: samples,
        tags: tags,
        timeLimit: timeLimit,
    };
    if (testCases.length) payload.testCases = testCases;
    const mode = state.problemEditor ? state.problemEditor.mode : 'create';
    if (mode === 'edit') payload.problemId = state.problemEditor.id;

    const btn = document.getElementById('saveProblemBtn');
    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    try {
        if (mode === 'edit') {
            await api('/update_problem', { method: 'POST', body: JSON.stringify(payload) });
        } else {
            await api('/add_problem', { method: 'POST', body: JSON.stringify(payload) });
        }
        await reloadLiveCollection('problems');
        await reloadLiveCollection('tags');
        toast(mode === 'edit' ? '题目已保存' : '题目创建成功', 'success');
        closeProblemEditor();
        if (state.panel === 'problems') renderProblems();
        renderTags();
    } catch (err) {
        toast(err.message || '保存失败', 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '保存'; }
    }
}

function showProblemListView() {
    const view = document.getElementById('problemEditorView');
    const list = document.getElementById('problemListView');
    if (view) view.classList.add('hidden');
    if (list) list.classList.remove('hidden');
}

function closeProblemEditor() {
    state.problemEditor = null;
    const view = document.getElementById('problemEditorView');
    const list = document.getElementById('problemListView');
    if (view) { view.innerHTML = ''; view.classList.add('hidden'); }
    if (list) list.classList.remove('hidden');
    renderProblems();
}

async function tryCloseProblemEditor() {
    const ok = await confirmDialog({
        title: '返回题目列表？',
        desc: '当前尚未保存的修改将丢失。',
        confirmText: '返回列表',
        danger: true,
    });
    if (!ok) return;
    closeProblemEditor();
}

async function openProblemEditor(mode, problemId) {
    state.problemEditor = { mode: mode, id: problemId || null, tab: 'statement' };
    const list = document.getElementById('problemListView');
    const view = document.getElementById('problemEditorView');
    if (list) list.classList.add('hidden');
    if (view) {
        view.classList.remove('hidden');
        view.innerHTML = '<div class="lp-editor"><div class="lp-loading">加载题目数据中…</div></div>';
    }
    let data = null;
    if (mode === 'edit') {
        try {
            data = await api('/admin/problem/' + encodeURIComponent(problemId));
        } catch (err) {
            toast(err.message || '加载失败', 'error');
            closeProblemEditor();
            return;
        }
    }
    if (!state.problemEditor) return;
    if (view) view.innerHTML = buildProblemEditorHtml(mode, data);
    initProblemEditor();
}

/* =========================================================================
 * 内容管理
 * ========================================================================= */
const CONTENT_META = {
    trainings: { label: '训练题单', empty: '暂无训练题单' },
    contests: { label: '比赛', empty: '暂无比赛' },
    discussions: { label: '讨论', empty: '暂无讨论' },
    articles: { label: '文章', empty: '暂无文章' },
};

function fmtDateTime(v) {
    if (!v) return '—';
    const d = new Date(v);
    if (isNaN(d.getTime())) return String(v).replace('T', ' ').slice(0, 16);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function toDateTimeLocal(v) {
    if (!v) return '';
    const d = new Date(v);
    if (isNaN(d.getTime())) return String(v).slice(0, 16);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function contestPill(c) {
    const now = Date.now();
    const start = new Date(c.startTime).getTime();
    const end = new Date(c.endTime).getTime();
    if (now < start) return { cls: 'upcoming', label: '未开始' };
    if (now <= end) return { cls: 'running', label: '进行中' };
    return { cls: 'ended', label: '已结束' };
}

function contentItems(type) {
    const list = (state.content && Array.isArray(state.content[type])) ? state.content[type] : [];
    const out = list.map(function (it) {
        const copy = Object.assign({}, it);
        if (type === 'discussions') {
            const replies = Array.isArray(it.replies) ? it.replies : [];
            let last = it.createdAt || '';
            replies.forEach(function (r) {
                if (r && r.createdAt && String(r.createdAt) > String(last)) last = r.createdAt;
            });
            copy.lastActivityAt = last;
        }
        return copy;
    });
    function timeOf(x) {
        if (type === 'trainings') return x.createdAt || '';
        if (type === 'contests') return x.startTime || '';
        if (type === 'discussions') return x.lastActivityAt || '';
        return x.createdAt || '';
    }
    out.sort(function (a, b) { return String(timeOf(b)).localeCompare(String(timeOf(a))); });
    out.sort(function (a, b) { return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0); });
    return out;
}

function contentRowHtml(type, item) {
    let sub = '';
    let author = '';
    let time = '';
    let status = '';
    if (type === 'trainings') {
        sub = (Array.isArray(item.problemIds) ? item.problemIds.length : 0) + ' 道题';
        author = item.createdByName || '—';
        time = fmtDateTime(item.createdAt);
    } else if (type === 'contests') {
        sub = (Array.isArray(item.problemIds) ? item.problemIds.length : 0) + ' 道题 · ' +
            fmtDateTime(item.startTime) + ' ~ ' + fmtDateTime(item.endTime);
        author = item.createdByName || '—';
        time = fmtDateTime(item.createdAt || item.startTime);
        const st = contestPill(item);
        status = '<span class="content-pill ' + st.cls + '">' + st.label + '</span>';
    } else if (type === 'discussions') {
        const replies = Array.isArray(item.replies) ? item.replies.length : 0;
        sub = replies + ' 条回复';
        author = item.authorName || '—';
        time = fmtDateTime(item.lastActivityAt || item.createdAt);
    } else {
        sub = '约 ' + String(item.content || '').length + ' 字';
        author = item.authorName || '—';
        time = fmtDateTime(item.createdAt);
    }
    const pin = item.pinned ? '<span class="content-pill pin">置顶</span>' : '';
    let actions = '';
    actions += '<button type="button" class="btn btn-sm btn-soft" data-content-pin="' + item.id + '">' + (item.pinned ? '取消置顶' : '置顶') + '</button>';
    if (type === 'discussions') actions += '<button type="button" class="btn btn-sm btn-soft" data-content-replies="' + item.id + '">回复</button>';
    actions += '<button type="button" class="btn btn-sm btn-outline" data-content-edit="' + item.id + '">编辑</button>';
    actions += '<button type="button" class="btn btn-sm btn-danger" data-content-del="' + item.id + '">删除</button>';
    return '<tr>' +
        '<td><div class="content-title">' + pin + '<span>' + esc(item.title || '未命名') + '</span></div><div class="content-sub">' + esc(sub) + '</div></td>' +
        '<td>' + esc(author) + '</td>' +
        '<td class="content-time">' + esc(time) + '</td>' +
        '<td>' + (status || '<span class="content-pill neutral">正常</span>') + '</td>' +
        '<td><div class="content-actions">' + actions + '</div></td>' +
        '</tr>';
}

function renderContent() {
    const type = state.contentTab || 'trainings';
    const c = state.content || {};
    ['trainings', 'contests', 'discussions', 'articles'].forEach(function (k) {
        setText('tabCount-' + k, String(Array.isArray(c[k]) ? c[k].length : 0));
    });
    $$('#contentTabs .content-tab').forEach(function (btn) {
        btn.classList.toggle('active', btn.dataset.contentTab === type);
    });
    const newBtn = document.getElementById('newContestAdminBtn');
    if (newBtn) newBtn.style.display = type === 'contests' ? '' : 'none';
    const body = document.getElementById('contentBody');
    if (!body) return;
    const rows = contentItems(type);
    const empty = document.getElementById('contentEmpty');
    const tableWrap = document.querySelector('#panel-content .table-scroll');
    if (!rows.length) {
        body.innerHTML = '';
        if (tableWrap) tableWrap.classList.add('hidden');
        if (empty) {
            empty.classList.remove('hidden');
            empty.innerHTML = '<b>' + CONTENT_META[type].empty + '</b>' +
                (type === 'contests' ? '可点击右上角「新建比赛」发布' : '学生创建后会自动出现在这里') ;
        }
        return;
    }
    if (empty) empty.classList.add('hidden');
    if (tableWrap) tableWrap.classList.remove('hidden');
    body.innerHTML = rows.map(function (item) { return contentRowHtml(type, item); }).join('');
}

async function loadContent() {
    try {
        const raw = await api('/admin/content');
        state.content = normalizeContent(raw);
        updateNavBadges();
        if (state.panel === 'content') renderContent();
    } catch (err) {
        if (state.panel === 'content') toast(err.message || '加载内容失败', 'error');
    }
}

async function toggleContentPin(type, id) {
    const item = (state.content[type] || []).find(function (x) { return x.id === id; });
    if (!item) return;
    try {
        await api('/admin/content/update', {
            method: 'POST',
            body: JSON.stringify({ type: type, id: id, pinned: !item.pinned }),
        });
        toast(!item.pinned ? '已置顶' : '已取消置顶', 'success');
        await loadContent();
    } catch (err) {
        toast(err.message || '操作失败', 'error');
    }
}

async function deleteContent(type, id) {
    const item = (state.content[type] || []).find(function (x) { return x.id === id; });
    if (!item) return;
    const ok = await confirmDialog({
        title: '确定要删除这条' + CONTENT_META[type].label + '吗？',
        desc: '「' + (item.title || '未命名').slice(0, 40) + '」将被永久删除，无法恢复。',
        confirmText: '确认删除',
        danger: true,
    });
    if (!ok) return;
    try {
        await api('/admin/content/delete', {
            method: 'POST',
            body: JSON.stringify({ type: type, id: id }),
        });
        toast('删除成功', 'success');
        await loadContent();
    } catch (err) {
        toast(err.message || '删除失败', 'error');
    }
}

function parseProblemIdList(text) {
    return (String(text || '').match(/\d+/g) || []).map(Number).filter(function (n) { return n > 0; });
}

function closeModalRoot() {
    const root = document.getElementById('modalRoot');
    if (root) root.innerHTML = '';
}

function openContentEdit(type, item) {
    const isNew = !item;
    const it = item || {};
    const root = document.getElementById('modalRoot');
    if (!root) return;
    const titleText = isNew ? '新建比赛' : '编辑' + CONTENT_META[type].label;

    let fields = '<div class="field"><label for="ceTitle">标题</label><input type="text" id="ceTitle" maxlength="100" value="' + esc(it.title || '') + '" /></div>';
    if (type === 'trainings') {
        fields += '<div class="field"><label for="ceDesc">题单简介</label><textarea id="ceDesc" rows="3" maxlength="1000">' + esc(it.description || '') + '</textarea></div>';
        fields += '<div class="field"><label for="ceProblems">题目列表 <span class="opt">（英文逗号分隔题号，如 1001,1002）</span></label><input type="text" id="ceProblems" value="' + esc((Array.isArray(it.problemIds) ? it.problemIds : []).join(',')) + '" /></div>';
    } else if (type === 'contests') {
        fields += '<div class="field"><label for="ceDesc">比赛说明</label><textarea id="ceDesc" rows="3" maxlength="2000">' + esc(it.description || '') + '</textarea></div>';
        fields += '<div class="field-row"><div class="field"><label for="ceStart">开始时间</label><input type="datetime-local" id="ceStart" value="' + esc(toDateTimeLocal(it.startTime)) + '" /></div><div class="field"><label for="ceEnd">结束时间</label><input type="datetime-local" id="ceEnd" value="' + esc(toDateTimeLocal(it.endTime)) + '" /></div></div>';
        fields += '<div class="field"><label for="ceProblems">题目列表 <span class="opt">（英文逗号分隔题号，如 1001,1002）</span></label><input type="text" id="ceProblems" value="' + esc((Array.isArray(it.problemIds) ? it.problemIds : []).join(',')) + '" /></div>';
    } else {
        fields += '<div class="field"><label for="ceContent">正文</label><textarea id="ceContent" rows="' + (type === 'articles' ? '12' : '8') + '">' + esc(it.content || '') + '</textarea></div>';
    }

    root.innerHTML = '<div class="modal-backdrop" id="contentModalBackdrop">' +
        '<div class="modal modal-lg" role="dialog" aria-modal="true">' +
            '<div class="modal-head modal-lg-head"><div><h4>' + esc(titleText) + '</h4><p>' + (isNew ? '发布后学生端比赛列表会立即显示' : '修改后立即生效') + '</p></div></div>' +
            '<div class="modal-form">' + fields + '</div>' +
            '<div class="modal-actions"><button type="button" class="btn btn-outline btn-sm" id="ceCancel">取消</button><button type="button" class="btn btn-primary btn-sm" id="ceSave">保存</button></div>' +
        '</div>' +
    '</div>';

    const cancelBtn = $('#ceCancel', root);
    if (cancelBtn) cancelBtn.onclick = closeModalRoot;
    const backdrop = $('#contentModalBackdrop', root);
    if (backdrop) backdrop.onclick = function (e) { if (e.target === backdrop) closeModalRoot(); };

    const saveBtn = $('#ceSave', root);
    if (!saveBtn) return;
    saveBtn.onclick = async function () {
        const title = ($('#ceTitle', root).value || '').trim();
        if (!title) return toast('请填写标题', 'error');
        const payload = { title: title };
        if (type === 'trainings') {
            payload.description = ($('#ceDesc', root).value || '').trim();
            payload.problemIds = parseProblemIdList($('#ceProblems', root).value);
            if (!payload.problemIds.length) return toast('请至少填写一个题号', 'error');
        } else if (type === 'contests') {
            payload.description = ($('#ceDesc', root).value || '').trim();
            payload.startTime = $('#ceStart', root).value;
            payload.endTime = $('#ceEnd', root).value;
            if (!payload.startTime || !payload.endTime) return toast('请填写开始和结束时间', 'error');
            payload.problemIds = parseProblemIdList($('#ceProblems', root).value);
            if (!payload.problemIds.length) return toast('请至少填写一个题号', 'error');
        } else {
            payload.content = ($('#ceContent', root).value || '').trim();
            if (!payload.content) return toast('请填写正文', 'error');
        }
        saveBtn.disabled = true;
        try {
            if (isNew) {
                await api('/contests', { method: 'POST', body: JSON.stringify(payload) });
            } else {
                payload.type = type;
                payload.id = it.id;
                await api('/admin/content/update', { method: 'POST', body: JSON.stringify(payload) });
            }
            closeModalRoot();
            toast(isNew ? '比赛已创建' : '保存成功', 'success');
            await loadContent();
        } catch (err) {
            toast(err.message || '保存失败', 'error');
            saveBtn.disabled = false;
        }
    };
}

function openDiscussionReplies(item) {
    const replies = Array.isArray(item.replies) ? item.replies : [];
    const root = document.getElementById('modalRoot');
    if (!root) return;
    const listHtml = replies.length ? replies.map(function (r) {
        return '<div class="reply-admin-row">' +
            '<div class="reply-admin-head"><span><b>' + esc(r.authorName || '匿名') + '</b> · ' + esc(fmtDateTime(r.createdAt)) + '</span>' +
            '<button type="button" class="btn btn-sm btn-danger" data-del-reply="' + r.id + '">删除</button></div>' +
            '<div class="reply-admin-content">' + esc(r.content || '') + '</div>' +
            '</div>';
    }).join('') : '<div class="empty"><b>暂无回复</b>该讨论还没有人回复</div>';

    root.innerHTML = '<div class="modal-backdrop" id="repliesBackdrop">' +
        '<div class="modal modal-lg" role="dialog" aria-modal="true">' +
            '<div class="modal-head modal-lg-head"><div><h4>「' + esc(item.title || '未命名讨论') + '」的回复</h4><p>共 ' + replies.length + ' 条回复</p></div></div>' +
            '<div class="replies-list">' + listHtml + '</div>' +
            '<div class="modal-actions"><button type="button" class="btn btn-outline btn-sm" id="repliesClose">关闭</button></div>' +
        '</div>' +
    '</div>';

    const closeBtn = $('#repliesClose', root);
    if (closeBtn) closeBtn.onclick = closeModalRoot;
    const backdrop = $('#repliesBackdrop', root);
    if (backdrop) backdrop.onclick = function (e) { if (e.target === backdrop) closeModalRoot(); };

    root.querySelectorAll('[data-del-reply]').forEach(function (btn) {
        btn.onclick = async function () {
            const ok = await confirmDialog({
                title: '删除这条回复？',
                desc: '删除后无法恢复。',
                confirmText: '删除',
                danger: true,
            });
            if (!ok) { openDiscussionReplies(item); return; }
            try {
                await api('/admin/content/delete_reply', {
                    method: 'POST',
                    body: JSON.stringify({ discussionId: item.id, replyId: Number(btn.dataset.delReply) }),
                });
                await loadContent();
                const fresh = (state.content.discussions || []).find(function (d) { return d.id === item.id; });
                toast('回复已删除', 'success');
                if (fresh) openDiscussionReplies(fresh);
                else closeModalRoot();
            } catch (err) {
                toast(err.message || '删除失败', 'error');
                openDiscussionReplies(item);
            }
        };
    });
}

/* =========================================================================
 * 系统设置
 * ========================================================================= */
const FEATURE_META = [
    { key: 'checkin', label: '每日签到', desc: '主页签到卡片、连续签到统计与 /checkin 接口' },
    { key: 'trainings', label: '训练题单', desc: '题单列表、题单详情与学生创建题单' },
    { key: 'contests', label: '比赛', desc: '比赛列表、比赛详情与发布时间规则' },
    { key: 'discussions', label: '讨论区', desc: '讨论列表、发帖与回复' },
    { key: 'articles', label: '文章广场', desc: '文章列表、详情与投稿' },
];

function defaultSettings() {
    return {
        features: { checkin: true, trainings: true, contests: true, discussions: true, articles: true },
        announcement: { items: [], note: '' },
    };
}

async function loadSettings() {
    try {
        const data = await api('/settings');
        if (data && typeof data === 'object') state.settings = data;
    } catch (err) {
        if (!state.settings) state.settings = defaultSettings();
    }
    if (state.panel === 'settings') renderSettings();
}

function announcementRowHtml(text, link) {
    return '<div class="announcement-row" data-ann-row>' +
        '<input type="text" class="ann-text" maxlength="100" placeholder="公告文字" value="' + esc(text || '') + '" />' +
        '<input type="text" class="ann-link" maxlength="200" placeholder="链接（可选）：#/problems 或 https://…" value="' + esc(link || '') + '" />' +
        '<button type="button" class="ann-del" data-ann-del title="删除公告">×</button>' +
        '</div>';
}

function renderSettings() {
    const s = state.settings || defaultSettings();
    const features = s.features || {};
    const wrap = document.getElementById('featureSwitches');
    if (wrap) {
        wrap.innerHTML = FEATURE_META.map(function (f) {
            const on = features[f.key] !== false;
            return '<div class="switch-row">' +
                '<div class="switch-info"><div class="switch-name">' + esc(f.label) + '</div><div class="switch-desc">' + esc(f.desc) + '</div></div>' +
                '<label class="switch"><input type="checkbox" data-feature="' + f.key + '"' + (on ? ' checked' : '') + ' /><span class="switch-track"></span></label>' +
                '</div>';
        }).join('');
    }
    const noteEl = document.getElementById('announcementNote');
    if (noteEl) noteEl.value = (s.announcement && s.announcement.note) || '';
    const rows = document.getElementById('announcementRows');
    if (rows) {
        const items = (s.announcement && Array.isArray(s.announcement.items)) ? s.announcement.items : [];
        rows.innerHTML = items.map(function (it) { return announcementRowHtml(it.text, it.link); }).join('');
    }
}

async function saveSettings() {
    const features = {};
    $$('#featureSwitches [data-feature]').forEach(function (cb) {
        features[cb.dataset.feature] = !!cb.checked;
    });
    const items = [];
    let invalidLink = '';
    $$('#announcementRows [data-ann-row]').forEach(function (row) {
        const text = row.querySelector('.ann-text').value.trim();
        const link = row.querySelector('.ann-link').value.trim();
        if (!text) return;
        if (link && !/^(#\/|https?:\/\/)/.test(link)) invalidLink = link;
        items.push({ text: text, link: link });
    });
    if (invalidLink) return toast('公告链接需以 #/、http:// 或 https:// 开头', 'error');
    const note = ($('#announcementNote') && $('#announcementNote').value.trim()) || '';

    const btn = document.getElementById('saveSettingsBtn');
    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    try {
        const res = await api('/settings', {
            method: 'POST',
            body: JSON.stringify({ features: features, announcement: { items: items, note: note } }),
        });
        if (res && typeof res === 'object') state.settings = res;
        renderSettings();
        toast('设置已保存', 'success');
    } catch (err) {
        toast(err.message || '保存失败', 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '保存设置'; }
    }
}

/* ------------------------------ 侧边栏 & 事件绑定 ------------------------------ */
function openSidebar() {
    const sb = document.getElementById('sidebar');
    const ov = document.getElementById('sidebarOverlay');
    if (sb) sb.classList.add('open');
    if (ov) ov.classList.add('show');
}
function closeSidebar() {
    const sb = document.getElementById('sidebar');
    const ov = document.getElementById('sidebarOverlay');
    if (sb) sb.classList.remove('open');
    if (ov) ov.classList.remove('show');
}

function bindEvents() {
    // 登录
    const loginForm = document.getElementById('loginForm');
    if (loginForm) loginForm.addEventListener('submit', handleLogin);
    const togglePwd = document.getElementById('togglePwd');
    if (togglePwd) {
        togglePwd.addEventListener('click', function () {
            const input = document.getElementById('loginPassword');
            if (!input) return;
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            togglePwd.innerHTML = show ? IC.eyeOff : IC.eye;
            togglePwd.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
        });
    }
    const forgotBtn = document.getElementById('forgotBtn');
    if (forgotBtn) {
        forgotBtn.addEventListener('click', function () {
            toast('可在服务器 config.json 重置管理员密码，或删除 data/users.json 后重启重建', 'info');
        });
    }
    const loginBack = document.getElementById('loginBack');
    if (loginBack) {
        loginBack.addEventListener('click', function () { location.href = 'index.html'; });
    }
    const lu = document.getElementById('loginUsername');
    const lp = document.getElementById('loginPassword');
    if (lu) lu.addEventListener('input', hideLoginError);
    if (lp) lp.addEventListener('input', hideLoginError);

    // 侧边栏
    const menuBtn = document.getElementById('menuBtn');
    if (menuBtn) menuBtn.addEventListener('click', openSidebar);
    const overlay = document.getElementById('sidebarOverlay');
    if (overlay) overlay.addEventListener('click', closeSidebar);
    $$('.nav-item').forEach(function (item) {
        item.addEventListener('click', function () { switchPanel(item.dataset.panel); });
    });

    // 顶栏
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', handleLogout);

    // 监控控制
    const refreshSelect = document.getElementById('refreshSelect');
    if (refreshSelect) {
        refreshSelect.addEventListener('change', function (e) {
            state.tickMs = Number(e.target.value) || 2000;
            startTicker();
            updateLastUpdateText();
            setText('onlineUpdated', '每 ' + (state.tickMs / 1000) + ' 秒刷新 · 上次 ' + fmtTime(new Date(state.lastUpdate || Date.now())));
            if (state.panel === 'monitor') renderCharts();
            toast('刷新频率已调整为每 ' + (state.tickMs / 1000) + ' 秒', 'info');
        });
    }
    const refreshNowBtn = document.getElementById('refreshNowBtn');
    if (refreshNowBtn) {
        refreshNowBtn.addEventListener('click', function () {
            tick();
            toast('已刷新', 'success');
        });
    }
    const dashOnlineMore = document.getElementById('dashOnlineMore');
    if (dashOnlineMore) dashOnlineMore.addEventListener('click', function () { switchPanel('online'); });

    // 在线用户筛选 / 搜索
    const onlineSeg = document.getElementById('onlineSeg');
    if (onlineSeg) {
        onlineSeg.addEventListener('click', function (e) {
            const btn = e.target.closest('.seg-btn');
            if (!btn) return;
            state.filter = btn.dataset.filter;
            $$('#onlineSeg .seg-btn').forEach(function (b) { b.classList.toggle('active', b === btn); });
            renderOnlineRows();
        });
    }
    const onlineSearch = document.getElementById('onlineSearch');
    if (onlineSearch) {
        onlineSearch.addEventListener('input', function (e) {
            state.onlineQuery = e.target.value;
            renderOnlineRows();
        });
    }

    // 表单
    const createUserForm = document.getElementById('createUserForm');
    if (createUserForm) createUserForm.addEventListener('submit', handleCreateUser);
    const addTagForm = document.getElementById('addTagForm');
    if (addTagForm) addTagForm.addEventListener('submit', handleAddTag);

    // 题目编辑器入口
    const newProblemBtn = document.getElementById('newProblemBtn');
    if (newProblemBtn) newProblemBtn.addEventListener('click', function () { openProblemEditor('create'); });

    // 内容管理
    const contentTabs = document.getElementById('contentTabs');
    if (contentTabs) {
        contentTabs.addEventListener('click', function (e) {
            const btn = e.target.closest('.content-tab');
            if (!btn) return;
            state.contentTab = btn.dataset.contentTab;
            renderContent();
        });
    }
    const refreshContentBtn = document.getElementById('refreshContentBtn');
    if (refreshContentBtn) refreshContentBtn.addEventListener('click', function () {
        loadContent().then(function () { toast('内容已刷新', 'success'); });
    });
    const newContestAdminBtn = document.getElementById('newContestAdminBtn');
    if (newContestAdminBtn) newContestAdminBtn.addEventListener('click', function () {
        openContentEdit('contests', null);
    });

    // 系统设置
    const saveSettingsBtn = document.getElementById('saveSettingsBtn');
    if (saveSettingsBtn) saveSettingsBtn.addEventListener('click', saveSettings);
    const resetSettingsBtn = document.getElementById('resetSettingsBtn');
    if (resetSettingsBtn) resetSettingsBtn.addEventListener('click', function () {
        loadSettings().then(function () { toast('已还原为当前已保存的设置', 'info'); });
    });
    const addAnnouncementBtn = document.getElementById('addAnnouncementBtn');
    if (addAnnouncementBtn) addAnnouncementBtn.addEventListener('click', function () {
        const rows = document.getElementById('announcementRows');
        if (!rows) return;
        if (rows.children.length >= 12) return toast('公告条目最多 12 条', 'error');
        rows.insertAdjacentHTML('beforeend', announcementRowHtml('', ''));
    });

    // 动态按钮（封禁 / 题目 / 标签 / 内容管理 / 公告）
    document.addEventListener('click', function (e) {
        const target = e.target;
        if (!target || !target.closest) return;
        const banBtn = target.closest('[data-ban-user]');
        if (banBtn) {
            const u = state.users.find(function (x) { return x.id === Number(banBtn.dataset.banUser); });
            if (u) toggleBan(u);
            return;
        }
        const editProbBtn = target.closest('[data-edit-problem]');
        if (editProbBtn) {
            openProblemEditor('edit', Number(editProbBtn.dataset.editProblem));
            return;
        }
        const probBtn = target.closest('[data-del-problem]');
        if (probBtn) {
            handleDeleteProblem(Number(probBtn.dataset.delProblem));
            return;
        }
        const tagBtn = target.closest('[data-del-tag]');
        if (tagBtn) {
            handleDeleteTag(tagBtn.dataset.delTag);
            return;
        }
        const contentPinBtn = target.closest('[data-content-pin]');
        if (contentPinBtn) {
            toggleContentPin(state.contentTab, Number(contentPinBtn.dataset.contentPin));
            return;
        }
        const contentDelBtn = target.closest('[data-content-del]');
        if (contentDelBtn) {
            deleteContent(state.contentTab, Number(contentDelBtn.dataset.contentDel));
            return;
        }
        const contentEditBtn = target.closest('[data-content-edit]');
        if (contentEditBtn) {
            const id = Number(contentEditBtn.dataset.contentEdit);
            const item = (state.content[state.contentTab] || []).find(function (x) { return x.id === id; });
            if (item) openContentEdit(state.contentTab, item);
            return;
        }
        const contentRepliesBtn = target.closest('[data-content-replies]');
        if (contentRepliesBtn) {
            const id = Number(contentRepliesBtn.dataset.contentReplies);
            const item = (state.content.discussions || []).find(function (x) { return x.id === id; });
            if (item) openDiscussionReplies(item);
            return;
        }
        const annDelBtn = target.closest('[data-ann-del]');
        if (annDelBtn) {
            const row = annDelBtn.closest('[data-ann-row]');
            if (row) row.remove();
        }
    });
}

/* ------------------------------ 启动 ------------------------------ */
async function boot() {
    initCharts();
    bindEvents();
    startClock();

    const probe = await probeBackend();
    state.backend = probe;
    updateBackendHint(probe);

    if (probe.available && probe.user && probe.user.isAdmin) {
        await enterApp(probe.user);
        return;
    }
    if (probe.available && probe.user && !probe.user.isAdmin) {
        showLoginError('当前已登录账号不是管理员，请退出后使用管理员账号登录。');
    }
    showLoginView();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}

})();
