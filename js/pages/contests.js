import { contestApi, problemApi, submissionApi } from '../api.js';
import { store } from '../store.js';
import { escapeHtml, formatShort, difficultyClass } from '../utils.js';
import { loadingHtml, emptyHtml, toast } from '../ui.js';
import { navigate } from '../router.js';

let cachedProblems = [];

function contestStatus(c) {
    const now = Date.now();
    const start = new Date(c.startTime).getTime();
    const end = new Date(c.endTime).getTime();
    if (now < start) return { key: 'upcoming', label: '未开始' };
    if (now <= end) return { key: 'running', label: '进行中' };
    return { key: 'ended', label: '已结束' };
}

function formatRange(startIso, endIso) {
    const s = new Date(startIso);
    const e = new Date(endIso);
    if (isNaN(s) || isNaN(e)) return '时间待定';
    const p = (n) => String(n).padStart(2, '0');
    const datePart = (d) => `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    const sameDay = s.getFullYear() === e.getFullYear()
        && s.getMonth() === e.getMonth()
        && s.getDate() === e.getDate();
    return sameDay
        ? `${datePart(s)} ~ ${p(e.getHours())}:${p(e.getMinutes())}`
        : `${datePart(s)} ~ ${datePart(e)}`;
}

function sortContests(list) {
    const order = { running: 0, upcoming: 1, ended: 2 };
    return [...list].sort((a, b) => {
        const sa = order[contestStatus(a).key];
        const sb = order[contestStatus(b).key];
        if (sa !== sb) return sa - sb;
        const ta = new Date(a.startTime).getTime() || 0;
        const tb = new Date(b.startTime).getTime() || 0;
        return sa === 2 ? tb - ta : ta - tb;
    });
}

function pidText(id) {
    return 'P' + String(id).padStart(4, '0');
}

function toLocalValue(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export async function renderContests() {
    const listEl = document.getElementById('contestList');
    const formWrap = document.getElementById('contestFormWrap');
    const newBtn = document.getElementById('newContestBtn');
    formWrap.innerHTML = '';
    listEl.innerHTML = loadingHtml('加载比赛中...');
    newBtn.style.display = 'none';

    try {
        const [contests, problems, submissions] = await Promise.all([
            contestApi.list(),
            problemApi.list(),
            submissionApi.list().catch(() => []),
        ]);
        cachedProblems = problems;
        store.problems = problems;
        store.submissions = submissions;

        const sorted = sortContests(contests);
        if (!sorted.length) {
            listEl.innerHTML = emptyHtml('暂无比赛', store.isAdmin() ? '点击右上角「新建比赛」发布第一场比赛' : '敬请期待下一场比赛');
        } else {
            listEl.innerHTML = `
                <div class="contest-grid">
                    ${sorted.map((c) => {
                        const st = contestStatus(c);
                        const ids = Array.isArray(c.problemIds) ? c.problemIds : [];
                        return `
                            <div class="contest-card" data-id="${escapeHtml(String(c.id))}">
                                <div class="contest-card-head">
                                    <h3><a href="#/contest/${escapeHtml(String(c.id))}">${escapeHtml(c.title || '未命名比赛')}</a></h3>
                                    <span class="contest-status ${st.key}">${st.label}</span>
                                </div>
                                <p class="contest-desc">${escapeHtml(c.description || '暂无比赛说明')}</p>
                                <div class="contest-meta">
                                    <span>时间：${escapeHtml(formatRange(c.startTime, c.endTime))}</span>
                                    <span>题目：${ids.length} 道</span>
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>
            `;
            listEl.querySelectorAll('.contest-card').forEach((card) => {
                card.onclick = (e) => {
                    if (e.target.closest('a')) return;
                    navigate('contest', card.dataset.id);
                };
            });
        }
    } catch (err) {
        listEl.innerHTML = emptyHtml('加载失败', err.message);
    }

    if (store.isAdmin()) {
        newBtn.style.display = '';
        newBtn.onclick = () => openContestForm();
    }
}

function openContestForm() {
    const wrap = document.getElementById('contestFormWrap');
    if (!cachedProblems.length) {
        return toast('题库里还没有题目，无法创建比赛', 'error');
    }
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    const end = new Date(start.getTime() + 2 * 3600 * 1000);

    wrap.innerHTML = `
        <div class="card form-card">
            <div class="form-card-head">
                <h2>新建比赛</h2>
                <button class="btn btn-ghost btn-sm" id="closeContestForm" type="button">收起</button>
            </div>
            <div class="form-row">
                <label for="contestTitle">比赛标题</label>
                <input type="text" id="contestTitle" maxlength="100" placeholder="例：周末练习赛 #1" />
            </div>
            <div class="form-row">
                <label for="contestDesc">比赛说明</label>
                <textarea id="contestDesc" rows="2" maxlength="2000" placeholder="比赛规则、面向对象等说明"></textarea>
            </div>
            <div class="form-row form-row-inline">
                <div>
                    <label for="contestStart">开始时间</label>
                    <input type="datetime-local" id="contestStart" value="${toLocalValue(start)}" />
                </div>
                <div>
                    <label for="contestEnd">结束时间</label>
                    <input type="datetime-local" id="contestEnd" value="${toLocalValue(end)}" />
                </div>
            </div>
            <div class="form-row">
                <label>选择题目 <span class="form-hint" id="contestPicked">已选 0 题</span></label>
                <div class="problem-check-list">
                    ${cachedProblems.map((p) => `
                        <label class="check-item">
                            <input type="checkbox" value="${p.id}" />
                            <span class="problem-id">${pidText(p.id)}</span>
                            <span class="check-title">${escapeHtml(p.title)}</span>
                            <span class="difficulty ${difficultyClass(p.difficulty)}">${escapeHtml(p.difficulty || '未知')}</span>
                        </label>
                    `).join('')}
                </div>
            </div>
            <div class="form-actions">
                <button class="btn btn-outline btn-sm" id="cancelContest" type="button">取消</button>
                <button class="btn btn-primary btn-sm" id="saveContest" type="button">发布比赛</button>
            </div>
        </div>
    `;

    const pickedEl = document.getElementById('contestPicked');
    const checks = wrap.querySelectorAll('.problem-check-list input[type="checkbox"]');
    checks.forEach((c) => c.addEventListener('change', () => {
        pickedEl.textContent = `已选 ${Array.from(checks).filter((x) => x.checked).length} 题`;
    }));

    const close = () => { wrap.innerHTML = ''; };
    document.getElementById('closeContestForm').onclick = close;
    document.getElementById('cancelContest').onclick = close;
    document.getElementById('saveContest').onclick = async () => {
        const title = document.getElementById('contestTitle').value.trim();
        const description = document.getElementById('contestDesc').value.trim();
        const startTime = document.getElementById('contestStart').value;
        const endTime = document.getElementById('contestEnd').value;
        const problemIds = Array.from(checks).filter((c) => c.checked).map((c) => Number(c.value));
        if (!title) return toast('请填写比赛标题', 'error');
        if (!startTime || !endTime) return toast('请填写比赛时间', 'error');
        if (new Date(endTime) <= new Date(startTime)) return toast('结束时间必须晚于开始时间', 'error');
        if (!problemIds.length) return toast('请至少选择一道题目', 'error');
        const btn = document.getElementById('saveContest');
        btn.disabled = true;
        btn.textContent = '发布中…';
        try {
            await contestApi.create({ title, description, startTime, endTime, problemIds });
            toast('比赛发布成功', 'success');
            wrap.innerHTML = '';
            await renderContests();
        } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
            btn.textContent = '发布比赛';
        }
    };
    document.getElementById('contestTitle').focus();
}

export async function renderContestDetail(id) {
    const container = document.getElementById('contestDetailContainer');
    container.innerHTML = loadingHtml('加载比赛中...');

    const cid = Number(id);
    if (!Number.isInteger(cid) || cid <= 0) {
        container.innerHTML = emptyHtml('比赛不存在', '请返回比赛列表');
        return;
    }

    let contest, problems, submissions;
    try {
        [contest, problems, submissions] = await Promise.all([
            contestApi.detail(cid),
            problemApi.list(),
            submissionApi.list().catch(() => []),
        ]);
        store.problems = problems;
        store.submissions = submissions;
    } catch (err) {
        container.innerHTML = emptyHtml('加载失败', err.message);
        return;
    }

    const st = contestStatus(contest);
    const problemMap = new Map(problems.map((p) => [p.id, p]));
    const solvedSet = new Set(submissions.filter((s) => s.status === 'Accepted').map((s) => s.problemId));
    const attemptedSet = new Set(submissions.filter((s) => s.status !== 'Accepted').map((s) => s.problemId));
    const ids = Array.isArray(contest.problemIds) ? contest.problemIds : [];

    let bodyHtml = '';
    if (st.key === 'upcoming') {
        bodyHtml = `
            <div class="card contest-locked">
                <h2>比赛尚未开始</h2>
                <p>开始时间：${escapeHtml(formatShort(contest.startTime))}，比赛开始后可查看题目。</p>
            </div>
        `;
    } else if (!ids.length) {
        bodyHtml = `<div class="card">${emptyHtml('本场比赛暂无题目')}</div>`;
    } else {
        const rows = ids.map((pid) => {
            const p = problemMap.get(pid);
            const cls = solvedSet.has(pid) ? 'solved' : (attemptedSet.has(pid) ? 'attempted' : 'todo');
            const icon = cls === 'solved' ? '✓' : (cls === 'attempted' ? '−' : '');
            if (!p) {
                return `
                    <tr>
                        <td class="problem-status-cell"><span class="st todo"></span></td>
                        <td><span class="problem-id">${pidText(pid)}</span><span class="problem-title disabled">题目已下架</span></td>
                        <td></td><td></td><td></td>
                    </tr>
                `;
            }
            const tags = Array.isArray(p.tags) ? p.tags.filter(Boolean).slice(0, 3) : [];
            return `
                <tr class="problem-row" data-id="${p.id}">
                    <td class="problem-status-cell"><span class="st ${cls}">${icon}</span></td>
                    <td><span class="problem-id">${pidText(p.id)}</span><span class="problem-title">${escapeHtml(p.title)}</span></td>
                    <td><span class="difficulty ${difficultyClass(p.difficulty)}">${escapeHtml(p.difficulty || '未知')}</span></td>
                    <td class="problem-category">${escapeHtml(p.category || '未分类')}</td>
                    <td>${tags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}</td>
                </tr>
            `;
        }).join('');
        bodyHtml = `
            <div class="table-card">
                <table class="problem-table">
                    <thead>
                        <tr><th>状态</th><th>题目</th><th>难度</th><th>分类</th><th>标签</th></tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        `;
    }

    container.innerHTML = `
        <div class="crumbs">
            <a href="#/contests">比赛</a>
            <span>/</span>
            <span>${escapeHtml(contest.title || '')}</span>
        </div>
        <div class="problem-header">
            <h1><span class="pid">比赛</span>${escapeHtml(contest.title || '未命名比赛')} <span class="contest-status ${st.key}">${st.label}</span></h1>
            <div class="problem-meta">
                <span>比赛时间 <b>${escapeHtml(formatRange(contest.startTime, contest.endTime))}</b></span>
                <span>题目数 <b>${ids.length}</b></span>
                <span>发布者 <b>${escapeHtml(contest.createdByName || '系统')}</b></span>
            </div>
        </div>
        <div class="card contest-desc-card">
            <p>${escapeHtml(contest.description || '暂无比赛说明')}</p>
        </div>
        ${bodyHtml}
    `;

    container.querySelectorAll('.problem-row').forEach((row) => {
        row.onclick = () => navigate('problem', row.dataset.id);
    });
}
