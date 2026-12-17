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
                    <img src="assets/icons/icon-pending.svg" alt="" class="modal-icon" />
                    <h3>确认操作</h3>
                    <p>${escapeHtml(message)}</p>
                    <div class="actions">
                        <button class="btn btn-outline" id="modalCancel">取消</button>
                        <button class="btn btn-danger" id="modalOk">确定</button>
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
        const link = (name, href, icon, label) => `
            <a href="${href}" class="nav-link ${route === name ? 'active' : ''}">
                <img src="assets/icons/${icon}" alt="" />${label}
            </a>
        `;
        let links = link('problems', '#/problems', 'icon-problems.svg', '题库');
        links += link('submissions', '#/submissions', 'icon-history.svg', '记录');
        links += link('profile', '#/profile', 'icon-user.svg', '进度');
        if (u.isAdmin) {
            links += `
                <a href="back_platform.html" class="nav-link">
                    <img src="assets/icons/icon-admin.svg" alt="" />管理
                </a>
            `;
        }
        nav.innerHTML = `
            <nav class="nav-links" aria-label="主导航">${links}</nav>
            <div class="nav-user">
                <span class="user-info">
                    <img src="assets/icons/icon-user.svg" alt="" class="avatar" />
                    <span class="user-name">${escapeHtml(u.username)}</span>
                    ${u.isAdmin ? '<span class="admin-tag">管理员</span>' : ''}
                </span>
                <button class="btn btn-ghost btn-sm nav-logout" id="navLogout">
                    <img src="assets/icons/icon-logout.svg" alt="" class="btn-icon" />退出
                </button>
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
            <a href="#/register" class="btn btn-outline">
                <img src="assets/icons/icon-register.svg" alt="" class="btn-icon" />注册
            </a>
            <a href="#/login" class="btn btn-primary">
                <img src="assets/icons/icon-login.svg" alt="" class="btn-icon" />登录
            </a>
        `;
    }
}

export function setAuthMsg(el, msg, type) {
    if (!el) return;
    el.textContent = msg;
    el.className = `auth-msg ${type}`;
}

export function loadingHtml(text = '加载中...') {
    return `
        <div class="loading">
            <img src="assets/icons/icon-pending.svg" alt="" class="loading-icon" />
            <div>${escapeHtml(text)}</div>
        </div>
    `;
}

export function emptyHtml(title, subtitle = '', icon = 'icon-problems.svg') {
    return `
        <div class="empty-state">
            <img src="assets/icons/${escapeHtml(icon)}" alt="" class="empty-art" />
            <h3>${escapeHtml(title)}</h3>
            ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
        </div>
    `;
}
