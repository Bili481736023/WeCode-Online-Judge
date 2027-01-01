import { problemApi, submissionApi } from '../api.js';
import { store } from '../store.js';
import { escapeHtml, formatTime } from '../utils.js';
import { loadingHtml, emptyHtml } from '../ui.js';

const FAILED_STATUSES = new Set([
    'Wrong Answer', 'Compile Error', 'Runtime Error',
    'Output Limit Exceeded', 'Memory Limit Exceeded',
]);

function statusMeta(status) {
    if (status === 'Accepted') return { cls: 'accepted' };
    if (status === 'Time Limit Exceeded') return { cls: 'pending' };
    if (FAILED_STATUSES.has(status)) return { cls: 'wrong' };
    return { cls: 'pending' };
}

export async function renderProfile() {
    if (!store.isLoggedIn()) return;

    document.getElementById('profileUsername').textContent = store.currentUser.username;
    const statsGrid = document.getElementById('statsGrid');
    const recentDiv = document.getElementById('recentSubmissions');
    const progressBar = document.getElementById('profileProgressBar');
    const progressText = document.getElementById('profileProgressText');

    statsGrid.innerHTML = loadingHtml('加载中...');
    recentDiv.innerHTML = '';

    try {
        const [problems, submissions] = await Promise.all([
            problemApi.list(),
            submissionApi.list(),
        ]);
        store.problems = problems;
        store.submissions = submissions;

        const total = problems.length;
        const solved = new Set(submissions.filter(s => s.status === 'Accepted').map(s => s.problemId)).size;
        const attempted = new Set(submissions.map(s => s.problemId)).size;
        const trying = Math.max(0, attempted - solved);
        const pct = total ? Math.round(solved / total * 100) : 0;

        statsGrid.innerHTML = `
            <div class="stat-item">
                <div class="label">总题目</div>
                <div class="number blue">${total}</div>
            </div>
            <div class="stat-item">
                <div class="label">已通过</div>
                <div class="number green">${solved}</div>
            </div>
            <div class="stat-item">
                <div class="label">尝试中</div>
                <div class="number orange">${trying}</div>
            </div>
            <div class="stat-item">
                <div class="label">完成率</div>
                <div class="number">${pct}%</div>
            </div>
        `;
        if (progressBar) progressBar.style.width = `${pct}%`;
        if (progressText) progressText.textContent = `${pct}% · ${solved} / ${total}`;

        const recent = submissions.slice(-5).reverse();
        if (!recent.length) {
            recentDiv.innerHTML = '<div class="recent-empty">暂无提交记录，去做第一道题吧。</div>';
            return;
        }
        recentDiv.innerHTML = recent.map(s => {
            const meta = statusMeta(s.status);
            return `
                <div class="recent-row">
                    <span class="recent-row-left">
                        <span class="recent-title">${escapeHtml(s.problemTitle || '#' + s.problemId)}</span>
                        <span class="status-badge ${meta.cls}">${escapeHtml(s.status || '')}</span>
                    </span>
                    <span class="recent-time">${escapeHtml(formatTime(s.createdAt))}</span>
                </div>
            `;
        }).join('');
    } catch (err) {
        statsGrid.innerHTML = emptyHtml('加载失败', err.message);
    }
}
