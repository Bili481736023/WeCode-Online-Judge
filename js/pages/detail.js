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
        container.innerHTML = emptyHtml('加载失败', err.message);
        return;
    }

    const problem = store.problems.find(p => String(p.id) === String(id));
    if (!problem) {
        container.innerHTML = emptyHtml('题目不存在', '请返回题库重新选择');
        return;
    }

    const prevSubs = store.submissions.filter(s => String(s.problemId) === String(problem.id));
    const lastSub = prevSubs.length ? prevSubs[prevSubs.length - 1] : null;

    const defaultLang = lastSub ? lastSub.language : 'cpp';
    const defaultCode = lastSub ? lastSub.code : DEFAULT_CODE[defaultLang];
    const tags = Array.isArray(problem.tags) ? problem.tags.filter(Boolean) : [];
    const samples = (Array.isArray(problem.samples) && problem.samples.length
        ? problem.samples
        : (problem.exampleInput || problem.exampleOutput
            ? [{ input: problem.exampleInput || '', output: problem.exampleOutput || '' }]
            : []));
    const renderMd = (text) => (window.WOJMarkdown ? window.WOJMarkdown.render(text) : escapeHtml(text || ''));
    const timeLimitSec = (Number(problem.timeLimit) > 0 ? Number(problem.timeLimit) / 1000 : 2);
    const pid = 'P' + String(problem.id).padStart(4, '0');

    container.innerHTML = `
        <div class="crumbs">
            <a id="detailBack" href="#/problems">题库</a>
            <span>/</span>
            <span>${escapeHtml(pid)}</span>
        </div>

        <div class="problem-header">
            <h1><span class="pid">${escapeHtml(pid)}</span>${escapeHtml(problem.title)}</h1>
            <div class="problem-meta">
                <span class="difficulty ${difficultyClass(problem.difficulty)}">${escapeHtml(problem.difficulty || '未知')}</span>
                <span>时间限制 <b>${timeLimitSec.toFixed(2)} s</b></span>
                <span>分类 <b>${escapeHtml(problem.category || '未分类')}</b></span>
                ${tags.length ? `<span class="meta-tags">标签${tags.map(t => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}</span>` : ''}
            </div>
        </div>

        <section class="statement-card">
            ${problem.background ? `<h2>题目背景</h2><div class="md-body">${renderMd(problem.background)}</div>` : ''}

            <h2>题目描述</h2>
            <div class="md-body">${problem.description ? renderMd(problem.description) : '<p>暂无题目描述</p>'}</div>

            ${problem.inputFormat ? `<h2>输入格式</h2><div class="md-body">${renderMd(problem.inputFormat)}</div>` : ''}

            ${problem.outputFormat ? `<h2>输出格式</h2><div class="md-body">${renderMd(problem.outputFormat)}</div>` : ''}

            ${samples.length ? `
            <h2>样例</h2>
            ${samples.map((s, i) => `
                <div class="sample-group">
                    <div class="sample-grid">
                        <div class="sample-block">
                            <div class="sample-head">
                                <span>输入 #${i + 1}</span>
                                <button class="sample-copy" type="button" data-target="sampleInput-${i}">复制</button>
                            </div>
                            <pre class="sample-box" id="sampleInput-${i}">${escapeHtml(s.input || '无')}</pre>
                        </div>
                        <div class="sample-block">
                            <div class="sample-head">
                                <span>输出 #${i + 1}</span>
                                <button class="sample-copy" type="button" data-target="sampleOutput-${i}">复制</button>
                            </div>
                            <pre class="sample-box" id="sampleOutput-${i}">${escapeHtml(s.output || '无')}</pre>
                        </div>
                    </div>
                </div>
            `).join('')}` : ''}

            ${problem.hint ? `<h2>提示说明</h2><div class="md-body">${renderMd(problem.hint)}</div>` : ''}
        </section>

        <section class="submit-card">
            <div class="submit-head">
                <span class="submit-title">提交代码</span>
                <label class="lang-label">
                    语言
                    <select id="codeLanguage" aria-label="选择语言">
                        <option value="cpp" ${defaultLang === 'cpp' ? 'selected' : ''}>C++</option>
                        <option value="python" ${defaultLang === 'python' ? 'selected' : ''}>Python</option>
                    </select>
                </label>
            </div>
            <div class="editor-shell">
                <div class="line-numbers" id="lineNumbers" aria-hidden="true"></div>
                <textarea id="codeEditor" class="code-editor" wrap="off" spellcheck="false"></textarea>
            </div>
            <div id="submitResult" class="result-panel"></div>
            <div class="submit-foot">
                <button class="btn btn-outline" id="resetCode" type="button">重置</button>
                <button class="btn btn-primary" id="submitCode" type="button">提交评测</button>
            </div>
        </section>
    `;

    const editor = document.getElementById('codeEditor');
    const gutter = document.getElementById('lineNumbers');
    editor.value = defaultCode;

    function syncLineNumbers() {
        const count = editor.value.split('\n').length;
        let text = '';
        for (let i = 1; i <= count; i++) text += i + '\n';
        gutter.textContent = text;
        gutter.scrollTop = editor.scrollTop;
    }
    syncLineNumbers();

    editor.addEventListener('input', syncLineNumbers);
    editor.addEventListener('scroll', () => { gutter.scrollTop = editor.scrollTop; });

    // Tab 键缩进：支持单行插入、多行整体缩进、Shift+Tab 取消缩进
    editor.addEventListener('keydown', function (e) {
        if (e.key !== 'Tab') return;
        e.preventDefault();
        const start = this.selectionStart;
        const end = this.selectionEnd;

        if (start !== end) {
            const text = this.value;
            const selectedText = text.substring(start, end);
            let newText;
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
            syncLineNumbers();
        } else {
            this.setRangeText('    ', start, end, 'end');
            syncLineNumbers();
        }
    });

    document.getElementById('codeLanguage').onchange = (e) => {
        editor.value = DEFAULT_CODE[e.target.value] || '';
        syncLineNumbers();
    };
    document.getElementById('detailBack').onclick = () => { location.hash = '#/problems'; };
    document.getElementById('resetCode').onclick = () => {
        editor.value = DEFAULT_CODE[document.getElementById('codeLanguage').value] || '';
        syncLineNumbers();
        clearResult();
    };
    document.getElementById('submitCode').onclick = () => handleSubmit(problem);

    container.querySelectorAll('.sample-copy').forEach(btn => {
        btn.onclick = async () => {
            const box = document.getElementById(btn.dataset.target);
            const text = box ? box.textContent : '';
            try {
                if (navigator.clipboard && window.isSecureContext) {
                    await navigator.clipboard.writeText(text);
                } else {
                    const ta = document.createElement('textarea');
                    ta.value = text;
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    ta.remove();
                }
                toast('已复制', 'success');
            } catch {
                toast('复制失败，请手动选择文本', 'error');
            }
        };
    });
}

function clearResult() {
    const r = document.getElementById('submitResult');
    r.className = 'result-panel';
    r.textContent = '';
}

async function handleSubmit(problem) {
    if (!store.isLoggedIn()) return toast('请先登录', 'error');

    const code = document.getElementById('codeEditor').value.trim();
    if (!code) return toast('请先写代码', 'error');

    const language = document.getElementById('codeLanguage').value;
    const resultEl = document.getElementById('submitResult');
    const btn = document.getElementById('submitCode');

    btn.disabled = true;
    btn.textContent = '评测中…';
    resultEl.className = 'result-panel running';
    resultEl.textContent = '正在评测，请稍候…';

    try {
        const res = await problemApi.submit({
            code,
            language,
            problemId: problem.id,
            problemTitle: problem.title,
            input: problem.exampleInput || '',
            expected: problem.exampleOutput || '',
        });

        const status = res.status || 'Error';
        const accepted = status === 'Accepted';
        resultEl.className = `result-panel ${accepted ? 'accepted' : 'wrong'}`;

        const lines = [];
        if (res.output) lines.push('输出：' + res.output);
        if (res.detail) lines.push('详情：' + res.detail);
        if (res.message) lines.push('消息：' + res.message);
        resultEl.innerHTML = `
            <div class="result-head">
                <strong>${escapeHtml(status)}</strong>
                <span class="result-verdict">${accepted ? '通过' : '未通过'}</span>
            </div>
            ${lines.length ? `<pre class="result-detail">${escapeHtml(lines.join('\n'))}</pre>` : ''}
        `;
        toast(accepted ? '通过' : '未通过', accepted ? 'success' : 'error');
    } catch (err) {
        resultEl.className = 'result-panel wrong';
        resultEl.textContent = '请求失败：' + err.message;
    } finally {
        btn.disabled = false;
        btn.textContent = '提交评测';
    }
}
