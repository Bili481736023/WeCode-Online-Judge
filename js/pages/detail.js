import { problemApi, submissionApi } from '../api.js';
import { store } from '../store.js';
import { escapeHtml, difficultyClass } from '../utils.js';
import { loadingHtml, emptyHtml, toast } from '../ui.js';
import { DEFAULT_CODE } from '../config.js';

export async function renderDetail(id) {
    const container = document.getElementById('detailContainer');
    container.innerHTML = loadingHtml('加载题目中...');

    try {
        if (!store.problems.length) {
            store.problems = await problemApi.list();
        }
        if (store.isLoggedIn() && !store.submissions.length) {
            try { store.submissions = await submissionApi.list(); } catch {}
        }
    } catch (err) {
        container.innerHTML = emptyHtml('加载失败', err.message, 'icon-wa.svg');
        return;
    }

    const problem = store.problems.find(p => String(p.id) === String(id));
    if (!problem) {
        container.innerHTML = emptyHtml('题目不存在', '请返回题库重新选择', 'icon-problems.svg');
        return;
    }

    const prevSubs = store.submissions.filter(s => String(s.problemId) === String(problem.id));
    const lastSub = prevSubs.length ? prevSubs[prevSubs.length - 1] : null;

    const defaultLang = lastSub ? lastSub.language : 'cpp';
    const defaultCode = lastSub ? lastSub.code : DEFAULT_CODE[defaultLang];
    const tags = Array.isArray(problem.tags) ? problem.tags.filter(Boolean) : [];

    container.innerHTML = `
        <button class="back-link" id="detailBack" type="button">
            <img src="assets/icons/icon-back.svg" alt="" />返回题库
        </button>
        <header class="detail-header">
            <div>
                <span class="detail-kicker">PROBLEM #${escapeHtml(String(problem.id).padStart(4, '0'))}</span>
                <h2>${escapeHtml(problem.title)}</h2>
                <div class="detail-meta">
                    <span class="difficulty ${difficultyClass(problem.difficulty)}">${escapeHtml(problem.difficulty || '未知')}</span>
                    <span class="meta-chip">
                        <img src="assets/icons/icon-problems.svg" alt="" />${escapeHtml(problem.category || '未分类')}
                    </span>
                </div>
            </div>
            <div class="detail-art"><img src="assets/icons/icon-submit.svg" alt="" /></div>
        </header>
        <div class="detail-body">
            <section class="card desc-card">
                <div class="section-heading">
                    <img src="assets/icons/icon-problems.svg" alt="" />题目描述
                </div>
                <p class="desc-text">${escapeHtml(problem.description || '暂无题目描述')}</p>
                <div class="io-grid">
                    <div class="example-block">
                        <div class="example-head">示例输入</div>
                        <div class="example-box">${escapeHtml(problem.exampleInput || '无')}</div>
                    </div>
                    <div class="example-block">
                        <div class="example-head">示例输出</div>
                        <div class="example-box">${escapeHtml(problem.exampleOutput || '无')}</div>
                    </div>
                </div>
                ${tags.length ? `
                    <div class="tags-row">
                        <span class="tags-label"><img src="assets/icons/icon-tag.svg" alt="" />标签</span>
                        ${tags.map(t => `<span class="detail-tag"><img src="assets/icons/icon-tag.svg" alt="" />${escapeHtml(t)}</span>`).join('')}
                    </div>
                ` : ''}
            </section>
            <section class="card code-card">
                <div class="code-bar">
                    <div class="code-bar-title">
                        <span class="traffic"><i></i><i></i><i></i></span>
                        代码编辑器
                    </div>
                    <select id="codeLanguage" aria-label="选择语言">
                        <option value="cpp" ${defaultLang === 'cpp' ? 'selected' : ''}>C++</option>
                        <option value="python" ${defaultLang === 'python' ? 'selected' : ''}>Python</option>
                    </select>
                </div>
                <textarea id="codeEditor" class="code-editor" spellcheck="false"></textarea>
                <div class="code-actions">
                    <button class="btn btn-primary btn-lg" id="submitCode">
                        <img src="assets/icons/icon-submit.svg" alt="" class="btn-icon" />
                        提交判题
                    </button>
                    <button class="btn btn-outline" id="resetCode">
                        <img src="assets/icons/icon-reset.svg" alt="" class="btn-icon" />
                        重置代码
                    </button>
                </div>
                <div id="submitResult" class="submit-result"></div>
            </section>
        </div>
    `;

    const editor = document.getElementById('codeEditor');
    editor.value = defaultCode;

    // Tab 键缩进：支持单行插入、多行整体缩进、Shift+Tab 取消缩进
    editor.addEventListener('keydown', function (e) {
        if (e.key === 'Tab') {
            e.preventDefault();
            const start = this.selectionStart;
            const end = this.selectionEnd;

            if (start !== end) {
                const text = this.value;
                const selectedText = text.substring(start, end);
                let newText = '';

                if (!e.shiftKey) {
                    newText = selectedText.split('\n').map(line => '    ' + line).join('\n');
                } else {
                    newText = selectedText.split('\n').map(line => {
                        if (line.startsWith('    ')) return line.substring(4);
                        if (line.startsWith('\t')) return line.substring(1);
                        return line;
                    }).join('\n');
                }
                this.setRangeText(newText, start, end, 'select');
            } else {
                document.execCommand('insertText', false, '    ');
            }
        }
    });

    document.getElementById('codeLanguage').onchange = (e) => {
        editor.value = DEFAULT_CODE[e.target.value] || '';
    };
    document.getElementById('detailBack').onclick = () => { location.hash = '#/problems'; };
    document.getElementById('resetCode').onclick = () => {
        editor.value = DEFAULT_CODE[document.getElementById('codeLanguage').value] || '';
        const r = document.getElementById('submitResult');
        r.className = 'submit-result';
        r.textContent = '';
    };
    document.getElementById('submitCode').onclick = () => handleSubmit(problem);
}

async function handleSubmit(problem) {
    if (!store.isLoggedIn()) return toast('请先登录', 'error');

    const code = document.getElementById('codeEditor').value.trim();
    if (!code) return toast('请先写代码', 'error');

    const language = document.getElementById('codeLanguage').value;
    const resultEl = document.getElementById('submitResult');
    const btn = document.getElementById('submitCode');

    btn.disabled = true;
    btn.innerHTML = '<img src="assets/icons/icon-pending.svg" alt="" class="btn-icon spin" /> 判题中...';
    resultEl.className = 'submit-result show';
    resultEl.innerHTML = '<div class="result-line">正在提交并判题，请稍候...</div>';

    try {
        const res = await problemApi.submit({
            code,
            language,
            problemId: problem.id,
            problemTitle: problem.title,
            input: problem.exampleInput || '',
            expected: problem.exampleOutput || '',
        });

        const status = res.status || 'error';
        const accepted = status === 'Accepted';
        const icon = accepted ? 'icon-ac.svg' : 'icon-wa.svg';
        resultEl.className = `submit-result show ${accepted ? 'accepted' : 'wrong'}`;
        let body = `通过（${status}）`;
        if (!accepted) body = `未通过（${status}）`;
        const lines = [];
        if (res.output) lines.push(`输出: ${res.output}`);
        if (res.detail) lines.push(`详情: ${res.detail}`);
        if (res.message) lines.push(`消息: ${res.message}`);
        resultEl.innerHTML = `
            <div class="result-head">
                <img src="assets/icons/${icon}" alt="" />
                ${escapeHtml(body)}
            </div>
            ${lines.length ? `<div class="result-line">${escapeHtml(lines.join('\n'))}</div>` : ''}
        `;
        toast(accepted ? '通过' : '未通过', accepted ? 'success' : 'error');
    } catch (err) {
        resultEl.className = 'submit-result show wrong';
        resultEl.innerHTML = `
            <div class="result-head">
                <img src="assets/icons/icon-wa.svg" alt="" />
                请求失败
            </div>
            <div class="result-line">${escapeHtml(err.message)}</div>
        `;
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<img src="assets/icons/icon-submit.svg" alt="" class="btn-icon" /> 提交判题';
    }
}
