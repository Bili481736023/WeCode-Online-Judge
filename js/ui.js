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

const NAV_ITEMS = [
    {
        key: 'home',
        label: '主页',
        href: '#/home',
        icon: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
    },
    {
        key: 'problems',
        label: '题库',
        href: '#/problems',
        icon: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5"/>',
    },
    {
        key: 'trainings',
        label: '训练题单',
        href: '#/trainings',
        icon: '<path d="M4 6h16M4 12h16M4 18h9"/><path d="m15 17 2 2 4-4"/>',
    },
    {
        key: 'contests',
        label: '比赛',
        href: '#/contests',
        icon: '<path d="M8 21h8M12 17v4"/><path d="M7 4h10v4a5 5 0 0 1-10 0V4z"/><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3"/>',
    },
    {
        key: 'submissions',
        label: '评测记录',
        href: '#/submissions',
        icon: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="m9 14 2 2 4-4"/>',
    },
    {
        key: 'discussions',
        label: '讨论区',
        href: '#/discussions',
        icon: '<path d="M4 5h16v11H9l-5 4V5z"/><path d="M8 9h8M8 12h5"/>',
    },
    {
        key: 'articles',
        label: '文章广场',
        href: '#/articles',
        icon: '<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    },
];

function currentRoute() {
    const raw = location.hash.replace(/^#\/?/, '');
    const name = raw.split('/')[0] || 'home';
    const map = {
        problem: 'problems',
        training: 'trainings',
        contest: 'contests',
        discussion: 'discussions',
        article: 'articles',
    };
    return map[name] || name;
}

export function renderSidebar() {
    const el = document.getElementById('sidebar');
    if (!el) return;
    if (!store.isLoggedIn()) {
        el.innerHTML = '';
        return;
    }
    const active = currentRoute();
    const items = NAV_ITEMS.filter((item) => {
        if (['trainings', 'contests', 'discussions', 'articles'].includes(item.key)) {
            return store.featureOn(item.key);
        }
        return true;
    });
    el.innerHTML = `
        <nav class="sidebar-nav" aria-label="功能导航">
            ${items.map((item) => `
                <a class="sidebar-item ${active === item.key ? 'active' : ''}" href="${item.href}" title="${item.label}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${item.icon}</svg>
                    <span>${item.label}</span>
                </a>
            `).join('')}
        </nav>
    `;
}

document.addEventListener('click', (e) => {
    const menu = document.getElementById('userMenu');
    if (menu && !menu.contains(e.target)) menu.classList.remove('open');
});

export function renderNav() {
    const nav = document.getElementById('navActions');
    if (!nav) return;

    if (store.isLoggedIn()) {
        const u = store.currentUser;
        nav.innerHTML = `
            <div class="user-menu" id="userMenu">
                <button class="user-menu-trigger" id="userMenuToggle" type="button" aria-haspopup="true">
                    <span class="avatar">${escapeHtml((u.username || '?').slice(0, 1))}</span>
                    <span class="user-name">${escapeHtml(u.username)}</span>
                    <span class="user-caret">▾</span>
                </button>
                <div class="user-menu-pop" role="menu">
                    <a class="user-menu-item" href="#/profile">个人中心</a>
                    <a class="user-menu-item" href="#/submissions">我的提交</a>
                    ${u.isAdmin ? '<a class="user-menu-item" href="back_platform.html">管理后台</a>' : ''}
                    <button class="user-menu-item" id="navLogout" type="button">退出登录</button>
                </div>
            </div>
        `;
        nav.querySelector('#userMenuToggle').onclick = (e) => {
            e.stopPropagation();
            document.getElementById('userMenu').classList.toggle('open');
        };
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
                renderSidebar();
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
