import { discussionApi } from '../api.js';
import { escapeHtml, formatShort } from '../utils.js';
import { loadingHtml, emptyHtml, toast } from '../ui.js';
import { navigate } from '../router.js';

export async function renderDiscussions() {
    const listEl = document.getElementById('discussionList');
    const formWrap = document.getElementById('discussionFormWrap');
    const newBtn = document.getElementById('newDiscussionBtn');
    formWrap.innerHTML = '';
    listEl.innerHTML = loadingHtml('加载讨论中...');

    try {
        const discussions = await discussionApi.list();
        if (!discussions.length) {
            listEl.innerHTML = emptyHtml('还没有讨论', '点击右上角「发起讨论」，提出你的第一个问题');
        } else {
            listEl.innerHTML = `
                <div class="card thread-list">
                    ${discussions.map((d) => `
                        <a class="thread-row" href="#/discussion/${escapeHtml(String(d.id))}">
                            <div class="thread-row-main">
                                <span class="thread-title">${escapeHtml(d.title || '无标题')}</span>
                                <span class="thread-meta">${escapeHtml(d.authorName || '匿名')} 发起 · ${escapeHtml(formatShort(d.lastActivityAt))}</span>
                            </div>
                            <span class="reply-count"><b>${Number(d.replyCount) || 0}</b> 回复</span>
                        </a>
                    `).join('')}
                </div>
            `;
        }
    } catch (err) {
        listEl.innerHTML = emptyHtml('加载失败', err.message);
    }

    newBtn.onclick = () => openDiscussionForm();
}

function openDiscussionForm() {
    const wrap = document.getElementById('discussionFormWrap');
    wrap.innerHTML = `
        <div class="card form-card">
            <div class="form-card-head">
                <h2>发起讨论</h2>
                <button class="btn btn-ghost btn-sm" id="closeDiscussionForm" type="button">收起</button>
            </div>
            <div class="form-row">
                <label for="discussionTitle">标题</label>
                <input type="text" id="discussionTitle" maxlength="100" placeholder="简明扼要地描述你的问题或话题" />
            </div>
            <div class="form-row">
                <label for="discussionContent">正文</label>
                <textarea id="discussionContent" rows="6" maxlength="20000" placeholder="写下你的思路、问题描述或代码片段…"></textarea>
            </div>
            <div class="form-actions">
                <button class="btn btn-outline btn-sm" id="cancelDiscussion" type="button">取消</button>
                <button class="btn btn-primary btn-sm" id="saveDiscussion" type="button">发布讨论</button>
            </div>
        </div>
    `;

    const close = () => { wrap.innerHTML = ''; };
    document.getElementById('closeDiscussionForm').onclick = close;
    document.getElementById('cancelDiscussion').onclick = close;
    document.getElementById('saveDiscussion').onclick = async () => {
        const title = document.getElementById('discussionTitle').value.trim();
        const content = document.getElementById('discussionContent').value.trim();
        if (!title) return toast('请填写标题', 'error');
        if (!content) return toast('请填写正文', 'error');
        const btn = document.getElementById('saveDiscussion');
        btn.disabled = true;
        btn.textContent = '发布中…';
        try {
            await discussionApi.create({ title, content });
            toast('讨论已发布', 'success');
            wrap.innerHTML = '';
            await renderDiscussions();
        } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
            btn.textContent = '发布讨论';
        }
    };
    document.getElementById('discussionTitle').focus();
}

export async function renderDiscussionDetail(id) {
    const container = document.getElementById('discussionDetailContainer');
    container.innerHTML = loadingHtml('加载讨论中...');

    const did = Number(id);
    if (!Number.isInteger(did) || did <= 0) {
        container.innerHTML = emptyHtml('讨论不存在', '请返回讨论区');
        return;
    }

    let thread;
    try {
        thread = await discussionApi.detail(did);
    } catch (err) {
        container.innerHTML = emptyHtml('加载失败', err.message);
        return;
    }

    const replies = Array.isArray(thread.replies) ? thread.replies : [];

    container.innerHTML = `
        <div class="crumbs">
            <a href="#/discussions">讨论区</a>
            <span>/</span>
            <span>${escapeHtml(thread.title || '')}</span>
        </div>

        <article class="card thread-card">
            <h1 class="thread-title-main">${escapeHtml(thread.title || '无标题')}</h1>
            <div class="thread-meta-line">${escapeHtml(thread.authorName || '匿名')} · ${escapeHtml(formatShort(thread.createdAt))}</div>
            <div class="thread-content">${escapeHtml(thread.content || '')}</div>
        </article>

        <section class="card replies-card">
            <h2 class="replies-title">回复（${replies.length}）</h2>
            ${replies.length ? replies.map((r, i) => `
                <div class="reply-item">
                    <div class="reply-head">
                        <span class="reply-floor">#${i + 1}</span>
                        <b>${escapeHtml(r.authorName || '匿名')}</b>
                        <span class="reply-time">${escapeHtml(formatShort(r.createdAt))}</span>
                    </div>
                    <div class="reply-content">${escapeHtml(r.content || '')}</div>
                </div>
            `).join('') : '<div class="mini-empty">还没有回复，来说两句吧</div>'}

            <div class="reply-form">
                <textarea id="replyContent" rows="4" maxlength="5000" placeholder="写下你的回复…"></textarea>
                <div class="form-actions">
                    <button class="btn btn-primary btn-sm" id="replySubmit" type="button">发表回复</button>
                </div>
            </div>
        </section>
    `;

    const submitBtn = document.getElementById('replySubmit');
    submitBtn.onclick = async () => {
        const content = document.getElementById('replyContent').value.trim();
        if (!content) return toast('回复内容不能为空', 'error');
        submitBtn.disabled = true;
        submitBtn.textContent = '发送中…';
        try {
            await discussionApi.reply(did, content);
            toast('回复成功', 'success');
            await renderDiscussionDetail(did);
        } catch (err) {
            toast(err.message, 'error');
            submitBtn.disabled = false;
            submitBtn.textContent = '发表回复';
        }
    };
}
