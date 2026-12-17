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
        grid.innerHTML = emptyHtml('加载失败', err.message, 'icon-wa.svg');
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

    const heroTotal = document.getElementById('heroTotal');
    const heroSolved = document.getElementById('heroSolved');
    const heroAttempted = document.getElementById('heroAttempted');
    if (heroTotal) heroTotal.textContent = String(store.problems.length);
    if (heroSolved) heroSolved.textContent = String(solved.size);
    if (heroAttempted) heroAttempted.textContent = String(attempted.size);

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
        grid.innerHTML = emptyHtml('暂无题目', '请等待管理员添加题目，或换一个搜索关键词', 'icon-problems.svg');
        return;
    }

    grid.innerHTML = list.map(p => {
        let status = 'todo';
        let statusText = '未做';
        let statusIcon = 'icon-plus.svg';
        if (solved.has(p.id)) {
            status = 'solved';
            statusText = '已通过';
            statusIcon = 'icon-ac.svg';
        } else if (attempted.has(p.id)) {
            status = 'attempted';
            statusText = '已尝试';
            statusIcon = 'icon-pending.svg';
        }

        const tags = Array.isArray(p.tags) ? p.tags.filter(Boolean).slice(0, 2) : [];
        return `
            <article class="problem-card" data-id="${p.id}">
                <div class="problem-top">
                    <span class="problem-id">#${escapeHtml(String(p.id).padStart(3, '0'))}</span>
                    <span class="difficulty ${difficultyClass(p.difficulty)}">${escapeHtml(p.difficulty || '未知')}</span>
                </div>
                <h3>${escapeHtml(p.title)}</h3>
                <div class="problem-meta">
                    <span class="meta-chip">
                        <img src="assets/icons/icon-problems.svg" alt="" />${escapeHtml(p.category || '未分类')}
                    </span>
                    ${tags.map(t => `
                        <span class="meta-chip">
                            <img src="assets/icons/icon-tag.svg" alt="" />${escapeHtml(t)}
                        </span>
                    `).join('')}
                </div>
                <div class="problem-foot">
                    <span class="problem-status ${status}">
                        <img src="assets/icons/${statusIcon}" alt="" />${statusText}
                    </span>
                    <span class="problem-arrow">查看题目 →</span>
                </div>
            </article>
        `;
    }).join('');

    grid.querySelectorAll('.problem-card').forEach(card => {
        card.onclick = () => navigate('problem', card.dataset.id);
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
