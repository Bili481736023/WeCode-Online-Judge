import { problemApi, submissionApi } from '../api.js';
import { store } from '../store.js';
import { escapeHtml, difficultyClass } from '../utils.js';
import { loadingHtml, emptyHtml } from '../ui.js';
import { navigate } from '../router.js';

const filters = {
    keyword: '',
    difficulty: '',
    category: '',
};
let eventsBound = false;

export async function renderProblems() {
    const grid = document.getElementById('problemGrid');
    grid.innerHTML = loadingHtml('加载题目中...');

    try {
        store.problems = await problemApi.list();
        if (store.isLoggedIn()) {
            try { store.submissions = await submissionApi.list(); } catch {}
        }
    } catch (err) {
        grid.innerHTML = emptyHtml('加载失败', err.message);
        return;
    }

    populateFilters();
    renderList();

    if (!eventsBound) {
        bindEvents();
        eventsBound = true;
    }
}

function populateFilters() {
    const diffSelect = document.getElementById('filterDifficulty');
    const catSelect = document.getElementById('filterCategory');

    const difficulties = [...new Set(store.problems.map(p => p.difficulty).filter(Boolean))];
    diffSelect.innerHTML = '<option value="">全部难度</option>' +
        difficulties.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');

    const categories = [...new Set(store.problems.map(p => p.category).filter(Boolean))];
    catSelect.innerHTML = '<option value="">全部分类</option>' +
        categories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

    diffSelect.value = filters.difficulty;
    catSelect.value = filters.category;
}

function renderList() {
    const grid = document.getElementById('problemGrid');
    const countEl = document.getElementById('problemCount');

    const solved = new Set();
    const attempted = new Set();
    store.submissions.forEach(s => {
        if (s.status === 'Accepted') solved.add(s.problemId);
        else attempted.add(s.problemId);
    });
    attempted.forEach(id => {
        if (solved.has(id)) attempted.delete(id);
    });

    const list = store.problems.filter(p => {
        if (filters.difficulty && p.difficulty !== filters.difficulty) return false;
        if (filters.category && p.category !== filters.category) return false;
        if (filters.keyword) {
            const kw = filters.keyword.toLowerCase();
            if (!p.title.toLowerCase().includes(kw) && !(p.category || '').toLowerCase().includes(kw)) {
                return false;
            }
        }
        return true;
    });

    countEl.textContent = `共 ${list.length} 题`;

    if (!list.length) {
        grid.innerHTML = emptyHtml('暂无题目', '请换一个搜索条件，或等待管理员添加题目');
        return;
    }

    const rows = list.map(p => {
        let status = 'todo';
        let statusText = '未做';
        if (solved.has(p.id)) {
            status = 'solved';
            statusText = '已通过';
        } else if (attempted.has(p.id)) {
            status = 'attempted';
            statusText = '已尝试';
        }

        const tags = Array.isArray(p.tags) ? p.tags.filter(Boolean).slice(0, 3) : [];
        const statusIcon = status === 'solved' ? '✓' : (status === 'attempted' ? '−' : '');
        return `
            <tr class="problem-row" data-id="${p.id}">
                <td class="problem-status-cell">
                    <span class="st ${status}" title="${statusText}" aria-label="${statusText}">${statusIcon}</span>
                </td>
                <td>
                    <span class="problem-id">P${escapeHtml(String(p.id).padStart(4, '0'))}</span>
                    <span class="problem-title">${escapeHtml(p.title)}</span>
                </td>
                <td><span class="difficulty ${difficultyClass(p.difficulty)}">${escapeHtml(p.difficulty || '未知')}</span></td>
                <td class="problem-category">${escapeHtml(p.category || '未分类')}</td>
                <td>${tags.map(t => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}</td>
            </tr>
        `;
    }).join('');

    grid.innerHTML = `
        <table class="problem-table">
            <thead>
                <tr>
                    <th>状态</th><th>题目</th><th>难度</th><th>分类</th><th>标签</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    `;

    grid.querySelectorAll('.problem-row').forEach(row => {
        row.onclick = () => navigate('problem', row.dataset.id);
    });
}

function bindEvents() {
    document.getElementById('searchInput').addEventListener('input', e => {
        filters.keyword = e.target.value.trim();
        renderList();
    });
    document.getElementById('filterDifficulty').addEventListener('change', e => {
        filters.difficulty = e.target.value;
        renderList();
    });
    document.getElementById('filterCategory').addEventListener('change', e => {
        filters.category = e.target.value;
        renderList();
    });
}
