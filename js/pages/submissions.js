import { submissionApi } from '../api.js';
import { store } from '../store.js';
import { escapeHtml, formatTime } from '../utils.js';
import { loadingHtml, emptyHtml } from '../ui.js';

let bound = false;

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

export async function renderSubmissions() {
    const wrap = document.getElementById('submissionTableWrap');
    wrap.innerHTML = loadingHtml('加载提交记录...');

    if (!bound) {
        document.getElementById('refreshSubmissions').onclick = renderSubmissions;
        bound = true;
    }

    if (!store.isLoggedIn()) {
        wrap.innerHTML = emptyHtml('请先登录', '登录后即可查看提交记录');
        return;
    }

    try {
        store.submissions = await submissionApi.list();
    } catch (err) {
        wrap.innerHTML = emptyHtml('加载失败', err.message);
        return;
    }

    if (!store.submissions.length) {
        wrap.innerHTML = emptyHtml('暂无提交记录', '去题库挑一道题开始吧');
        return;
    }

    const list = [...store.submissions].reverse();
    wrap.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>题目</th><th>状态</th><th>语言</th><th>提交时间</th><th>代码预览</th>
                </tr>
            </thead>
            <tbody>
                ${list.slice(0, 50).map(s => {
                    const meta = statusMeta(s.status);
                    const preview = (s.code || '').slice(0, 80).replace(/\n/g, ' ');
                    const title = escapeHtml(s.problemTitle || 'P' + String(s.problemId).padStart(4, '0'));
                    return `
                        <tr>
                            <td><a href="#/problem/${escapeHtml(String(s.problemId))}">${title}</a></td>
                            <td>
                                <span class="status-badge ${meta.cls}">${escapeHtml(s.status || '')}</span>
                            </td>
                            <td>${escapeHtml(s.language || '')}</td>
                            <td>${escapeHtml(formatTime(s.createdAt))}</td>
                            <td class="submission-code-preview">${escapeHtml(preview)}</td>
                        </tr>
                    `;
                }).join('')}
            </tbody>
        </table>
        <p class="submission-foot-note">共 ${list.length} 条，显示最近 50 条</p>
    `;
}
