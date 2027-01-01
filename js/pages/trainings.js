import { trainingApi, problemApi, submissionApi } from '../api.js';
import { store } from '../store.js';
import { escapeHtml, formatShort, difficultyClass } from '../utils.js';
import { loadingHtml, emptyHtml, toast } from '../ui.js';
import { navigate } from '../router.js';

let cachedProblems = [];

function pidText(id) {
    return 'P' + String(id).padStart(4, '0');
}

function statusOfProblem(problemId, solvedSet, attemptedSet) {
    if (solvedSet.has(problemId)) return { cls: 'solved', icon: '✓', label: '已通过' };
    if (attemptedSet.has(problemId)) return { cls: 'attempted', icon: '−', label: '已尝试' };
    return { cls: 'todo', icon: '', label: '未做' };
}

export async function renderTrainings() {
    const listEl = document.getElementById('trainingList');
    const formWrap = document.getElementById('trainingFormWrap');
    const newBtn = document.getElementById('newTrainingBtn');
    formWrap.innerHTML = '';
    listEl.innerHTML = loadingHtml('加载题单中...');

    try {
        const [trainings, problems, submissions] = await Promise.all([
            trainingApi.list(),
            problemApi.list(),
            submissionApi.list().catch(() => []),
        ]);
        cachedProblems = problems;
        store.problems = problems;
        store.submissions = submissions;

        const solvedSet = new Set(submissions.filter((s) => s.status === 'Accepted').map((s) => s.problemId));

        if (!trainings.length) {
            listEl.innerHTML = emptyHtml('暂无训练题单', '点击右上角「新建题单」，把同一专题的题目整理到一起');
        } else {
            listEl.innerHTML = `
                <div class="training-grid">
                    ${trainings.map((t) => {
                        const ids = Array.isArray(t.problemIds) ? t.problemIds : [];
                        const solved = ids.filter((id) => solvedSet.has(id)).length;
                        const pct = ids.length ? Math.round(solved / ids.length * 100) : 0;
                        return `
                            <a class="training-card" href="#/training/${escapeHtml(String(t.id))}">
                                <div class="training-card-head">
                                    <h3>${escapeHtml(t.title || '未命名题单')}</h3>
                                    <span class="training-count">${ids.length} 题</span>
                                </div>
                                <p class="training-desc">${escapeHtml(t.description || '暂无简介')}</p>
                                <div class="training-progress">
                                    <div class="training-progress-bar"><span style="width:${pct}%"></span></div>
                                    <span class="training-progress-text">${solved}/${ids.length}</span>
                                </div>
                                <div class="training-meta">${escapeHtml(t.createdByName || '系统')} · ${escapeHtml(formatShort(t.createdAt))}</div>
                            </a>
                        `;
                    }).join('')}
                </div>
            `;
        }
    } catch (err) {
        listEl.innerHTML = emptyHtml('加载失败', err.message);
    }

    newBtn.onclick = () => openTrainingForm();
}

function openTrainingForm() {
    const wrap = document.getElementById('trainingFormWrap');
    if (!cachedProblems.length) {
        return toast('题库里还没有题目', 'error');
    }
    wrap.innerHTML = `
        <div class="card form-card">
            <div class="form-card-head">
                <h2>新建训练题单</h2>
                <button class="btn btn-ghost btn-sm" id="closeTrainingForm" type="button">收起</button>
            </div>
            <div class="form-row">
                <label for="trainingTitle">题单标题</label>
                <input type="text" id="trainingTitle" maxlength="80" placeholder="例：动态规划入门题单" />
            </div>
            <div class="form-row">
                <label for="trainingDesc">题单简介</label>
                <textarea id="trainingDesc" rows="2" maxlength="1000" placeholder="简单说明这个题单的练习目标"></textarea>
            </div>
            <div class="form-row">
                <label>选择题目 <span class="form-hint" id="trainingPicked">已选 0 题</span></label>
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
                <button class="btn btn-outline btn-sm" id="cancelTraining" type="button">取消</button>
                <button class="btn btn-primary btn-sm" id="saveTraining" type="button">创建题单</button>
            </div>
        </div>
    `;

    const pickedEl = document.getElementById('trainingPicked');
    const checks = wrap.querySelectorAll('.problem-check-list input[type="checkbox"]');
    const updatePicked = () => {
        const count = Array.from(checks).filter((c) => c.checked).length;
        pickedEl.textContent = `已选 ${count} 题`;
    };
    checks.forEach((c) => c.addEventListener('change', updatePicked));

    const close = () => { wrap.innerHTML = ''; };
    document.getElementById('closeTrainingForm').onclick = close;
    document.getElementById('cancelTraining').onclick = close;
    document.getElementById('saveTraining').onclick = async () => {
        const title = document.getElementById('trainingTitle').value.trim();
        const description = document.getElementById('trainingDesc').value.trim();
        const problemIds = Array.from(checks).filter((c) => c.checked).map((c) => Number(c.value));
        if (!title) return toast('请填写题单标题', 'error');
        if (!problemIds.length) return toast('请至少选择一道题目', 'error');
        const btn = document.getElementById('saveTraining');
        btn.disabled = true;
        btn.textContent = '创建中…';
        try {
            await trainingApi.create({ title, description, problemIds });
            toast('题单创建成功', 'success');
            wrap.innerHTML = '';
            await renderTrainings();
        } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
            btn.textContent = '创建题单';
        }
    };
    document.getElementById('trainingTitle').focus();
}

export async function renderTrainingDetail(id) {
    const container = document.getElementById('trainingDetailContainer');
    container.innerHTML = loadingHtml('加载题单中...');

    const tid = Number(id);
    if (!Number.isInteger(tid) || tid <= 0) {
        container.innerHTML = emptyHtml('题单不存在', '请返回训练题单列表');
        return;
    }

    let training, problems, submissions;
    try {
        [training, problems, submissions] = await Promise.all([
            trainingApi.detail(tid),
            problemApi.list(),
            submissionApi.list().catch(() => []),
        ]);
        store.problems = problems;
        store.submissions = submissions;
    } catch (err) {
        container.innerHTML = emptyHtml('加载失败', err.message);
        return;
    }

    const problemMap = new Map(problems.map((p) => [p.id, p]));
    const solvedSet = new Set(submissions.filter((s) => s.status === 'Accepted').map((s) => s.problemId));
    const attemptedSet = new Set(submissions.filter((s) => s.status !== 'Accepted').map((s) => s.problemId));
    const ids = Array.isArray(training.problemIds) ? training.problemIds : [];
    const solved = ids.filter((item) => solvedSet.has(item)).length;
    const pct = ids.length ? Math.round(solved / ids.length * 100) : 0;

    const rows = ids.map((pid) => {
        const p = problemMap.get(pid);
        const st = statusOfProblem(pid, solvedSet, attemptedSet);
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
                <td class="problem-status-cell"><span class="st ${st.cls}" title="${st.label}" aria-label="${st.label}">${st.icon}</span></td>
                <td><span class="problem-id">${pidText(p.id)}</span><span class="problem-title">${escapeHtml(p.title)}</span></td>
                <td><span class="difficulty ${difficultyClass(p.difficulty)}">${escapeHtml(p.difficulty || '未知')}</span></td>
                <td class="problem-category">${escapeHtml(p.category || '未分类')}</td>
                <td>${tags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}</td>
            </tr>
        `;
    }).join('');

    container.innerHTML = `
        <div class="crumbs">
            <a href="#/trainings">训练题单</a>
            <span>/</span>
            <span>${escapeHtml(training.title || '')}</span>
        </div>
        <div class="problem-header">
            <h1><span class="pid">题单</span>${escapeHtml(training.title || '未命名题单')}</h1>
            <div class="problem-meta">
                <span>创建者 <b>${escapeHtml(training.createdByName || '系统')}</b></span>
                <span>创建时间 <b>${escapeHtml(formatShort(training.createdAt))}</b></span>
                <span>题目数 <b>${ids.length}</b></span>
            </div>
        </div>
        <div class="card training-detail-desc">
            <p>${escapeHtml(training.description || '暂无简介')}</p>
            <div class="progress-head">
                <span>完成进度</span>
                <span>${pct}% · ${solved} / ${ids.length}</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
        <div class="table-card">
            ${ids.length ? `
                <table class="problem-table">
                    <thead>
                        <tr><th>状态</th><th>题目</th><th>难度</th><th>分类</th><th>标签</th></tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            ` : emptyHtml('这个题单还没有题目')}
        </div>
    `;

    container.querySelectorAll('.problem-row').forEach((row) => {
        row.onclick = () => navigate('problem', row.dataset.id);
    });
}
