import { store } from './store.js';
import { escapeHtml } from './utils.js';
import { authApi } from './api.js';

export function toast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 2600);
}

export function confirmDialog(message) {
    return new Promise((resolve) => {
        const root = document.getElementById('modalRoot');
        root.innerHTML = `
            <div class="modal-mask">
                <div class="modal">
                    <h3>确认操作</h3>
                    <p>${escapeHtml(message)}</p>
                    <div class="actions">
                        <button class="btn btn-outline btn-sm" id="modalCancel">取消</button>
                        <button class="btn btn-danger btn-sm" id="modalOk">确定</button>
                    </div>
                </div>
            </div>
        `;
        root.querySelector('#modalCancel').onclick = () => {
            root.innerHTML = '';
            resolve(false);
        };
        root.querySelector('#modalOk').onclick = () => {
            root.innerHTML = '';
            resolve(true);
        };
    });
}

function currentRoute() {
    const raw = location.hash.replace(/^#\/?/, '');
    const name = raw.split('/')[0] || 'problems';
    if (name === 'problem') return 'problems';
    return name;
}

export function renderNav() {
    const nav = document.getElementById('navActions');
    if (!nav) return;
    const route = currentRoute();

    if (store.isLoggedIn()) {
        const u = store.currentUser;
        const link = (name, href, label) => `
            <a href="${href}" class="nav-link ${route === name ? 'active' : ''}">${label}</a>
        `;
        let links = link('problems', '#/problems', '题库');
        links += link('submissions', '#/submissions', '提交记录');
        links += link('profile', '#/profile', '我的进度');
        if (u.isAdmin) {
            links += '<a href="back_platform.html" class="nav-link">管理后台</a>';
        }
        nav.innerHTML = `
            <nav class="nav-links" aria-label="主导航">${links}</nav>
            <div class="nav-user">
                <span class="user-info">
                    <span class="avatar">${escapeHtml((u.username || '?').slice(0, 1))}</span>
                    <span class="user-name">${escapeHtml(u.username)}</span>
                    ${u.isAdmin ? '<span class="admin-tag">管理员</span>' : ''}
                </span>
                <button class="btn btn-ghost btn-sm" id="navLogout">退出</button>
            </div>
        `;
        nav.querySelector('#navLogout').onclick = async () => {
            if (await confirmDialog('确定要退出吗？')) {
                try {
                    await authApi.logout();
                } catch {
                    // 忽略网络错误，本地状态照样清空
                }
                store.clearUser();
                location.hash = '#/login';
                renderNav();
            }
        };
    } else {
        nav.innerHTML = `
            <a href="#/login" class="btn btn-outline btn-sm">登录</a>
            <a href="#/register" class="btn btn-primary btn-sm">注册</a>
        `;
    }
}

export function setAuthMsg(el, msg, type) {
    if (!el) return;
    el.textContent = msg;
    el.className = `auth-msg ${type}`;
}

export function loadingHtml(text = '加载中...') {
    return `<div class="loading">${escapeHtml(text)}</div>`;
}

export function emptyHtml(title, subtitle = '') {
    return `
        <div class="empty-state">
            <h3>${escapeHtml(title)}</h3>
            ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
        </div>
    `;
}
