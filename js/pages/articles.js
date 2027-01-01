import { articleApi } from '../api.js';
import { escapeHtml, formatShort } from '../utils.js';
import { loadingHtml, emptyHtml, toast } from '../ui.js';

export async function renderArticles() {
    const listEl = document.getElementById('articleList');
    const formWrap = document.getElementById('articleFormWrap');
    const newBtn = document.getElementById('newArticleBtn');
    formWrap.innerHTML = '';
    listEl.innerHTML = loadingHtml('加载文章中...');

    try {
        const articles = await articleApi.list();
        if (!articles.length) {
            listEl.innerHTML = emptyHtml('还没有文章', '点击右上角「写文章」，分享你的学习笔记或题解');
        } else {
            listEl.innerHTML = `
                <div class="article-grid">
                    ${articles.map((a) => `
                        <a class="article-card" href="#/article/${escapeHtml(String(a.id))}">
                            <h3>${escapeHtml(a.title || '无标题')}</h3>
                            <p>${escapeHtml(a.preview || '')}</p>
                            <div class="article-meta">${escapeHtml(a.authorName || '匿名')} · ${escapeHtml(formatShort(a.createdAt))}</div>
                        </a>
                    `).join('')}
                </div>
            `;
        }
    } catch (err) {
        listEl.innerHTML = emptyHtml('加载失败', err.message);
    }

    newBtn.onclick = () => openArticleForm();
}

function openArticleForm() {
    const wrap = document.getElementById('articleFormWrap');
    wrap.innerHTML = `
        <div class="card form-card">
            <div class="form-card-head">
                <h2>写文章</h2>
                <button class="btn btn-ghost btn-sm" id="closeArticleForm" type="button">收起</button>
            </div>
            <div class="form-row">
                <label for="articleTitle">文章标题</label>
                <input type="text" id="articleTitle" maxlength="100" placeholder="例：01 背包从入门到理解" />
            </div>
            <div class="form-row">
                <label for="articleContent">正文</label>
                <textarea id="articleContent" rows="10" maxlength="30000" placeholder="支持换行，直接写下你的内容…"></textarea>
            </div>
            <div class="form-actions">
                <button class="btn btn-outline btn-sm" id="cancelArticle" type="button">取消</button>
                <button class="btn btn-primary btn-sm" id="saveArticle" type="button">发布文章</button>
            </div>
        </div>
    `;

    const close = () => { wrap.innerHTML = ''; };
    document.getElementById('closeArticleForm').onclick = close;
    document.getElementById('cancelArticle').onclick = close;
    document.getElementById('saveArticle').onclick = async () => {
        const title = document.getElementById('articleTitle').value.trim();
        const content = document.getElementById('articleContent').value.trim();
        if (!title) return toast('请填写文章标题', 'error');
        if (!content) return toast('请填写文章正文', 'error');
        const btn = document.getElementById('saveArticle');
        btn.disabled = true;
        btn.textContent = '发布中…';
        try {
            await articleApi.create({ title, content });
            toast('文章已发布', 'success');
            wrap.innerHTML = '';
            await renderArticles();
        } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
            btn.textContent = '发布文章';
        }
    };
    document.getElementById('articleTitle').focus();
}

export async function renderArticleDetail(id) {
    const container = document.getElementById('articleDetailContainer');
    container.innerHTML = loadingHtml('加载文章中...');

    const aid = Number(id);
    if (!Number.isInteger(aid) || aid <= 0) {
        container.innerHTML = emptyHtml('文章不存在', '请返回文章广场');
        return;
    }

    let article;
    try {
        article = await articleApi.detail(aid);
    } catch (err) {
        container.innerHTML = emptyHtml('加载失败', err.message);
        return;
    }

    container.innerHTML = `
        <div class="crumbs">
            <a href="#/articles">文章广场</a>
            <span>/</span>
            <span>${escapeHtml(article.title || '')}</span>
        </div>

        <article class="card article-detail-card">
            <h1 class="article-title-main">${escapeHtml(article.title || '无标题')}</h1>
            <div class="thread-meta-line">${escapeHtml(article.authorName || '匿名')} · ${escapeHtml(formatShort(article.createdAt))}</div>
            <div class="article-content">${escapeHtml(article.content || '')}</div>
        </article>
    `;
}
