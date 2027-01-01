import { store } from './store.js';
import { renderNav, renderSidebar, toast } from './ui.js';
import { settingsApi } from './api.js';
import { initAuthPage } from './pages/auth.js';
import { renderHome } from './pages/home.js';
import { renderProblems } from './pages/problems.js';
import { renderDetail } from './pages/detail.js';
import { renderTrainings, renderTrainingDetail } from './pages/trainings.js';
import { renderContests, renderContestDetail } from './pages/contests.js';
import { renderSubmissions } from './pages/submissions.js';
import { renderDiscussions, renderDiscussionDetail } from './pages/discussions.js';
import { renderArticles, renderArticleDetail } from './pages/articles.js';
import { renderProfile } from './pages/profile.js';

const PUBLIC_PAGES = ['login', 'register'];

const ROUTE_FEATURE = {
    trainings: 'trainings', training: 'trainings',
    contests: 'contests', contest: 'contests',
    discussions: 'discussions', discussion: 'discussions',
    articles: 'articles', article: 'articles',
};

function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '') || 'home';
    const parts = raw.split('/');
    return { name: parts[0] || 'home', param: parts[1] || null };
}

export function navigate(name, param) {
    location.hash = param ? `#/${name}/${param}` : `#/${name}`;
}

export function showPage(name) {
    document.querySelectorAll('.page').forEach((el) => el.classList.remove('active'));
    const target = document.getElementById(`page-${name}`);
    if (target) target.classList.add('active');
}

async function handleRoute() {
    const { name, param } = parseHash();

    try {
        const settings = await settingsApi.get();
        if (settings && typeof settings === 'object') store.setSettings(settings);
    } catch (err) {
        // 读取失败时沿用已有设置，不阻塞页面渲染
    }

    if (!store.isLoggedIn() && !PUBLIC_PAGES.includes(name)) {
        location.hash = '#/login';
        return;
    }
    if (store.isLoggedIn() && PUBLIC_PAGES.includes(name)) {
        location.hash = '#/home';
        return;
    }

    const feature = ROUTE_FEATURE[name];
    if (feature && !store.featureOn(feature)) {
        if (location.hash !== '#/home') {
            location.hash = '#/home';
            toast('该功能暂未开放', 'error');
        }
        return;
    }

    document.body.classList.toggle('on-auth', PUBLIC_PAGES.includes(name));
    document.body.classList.toggle('on-detail', ['problem', 'training', 'contest', 'discussion', 'article'].includes(name));

    switch (name) {
        case 'login':
        case 'register':
            showPage(name);
            initAuthPage(name);
            break;
        case 'home':
            showPage('home');
            renderHome();
            break;
        case 'problems':
            showPage('problems');
            renderProblems();
            break;
        case 'problem':
            showPage('detail');
            renderDetail(param);
            break;
        case 'trainings':
            showPage('trainings');
            renderTrainings();
            break;
        case 'training':
            showPage('training-detail');
            renderTrainingDetail(param);
            break;
        case 'contests':
            showPage('contests');
            renderContests();
            break;
        case 'contest':
            showPage('contest-detail');
            renderContestDetail(param);
            break;
        case 'submissions':
            showPage('submissions');
            renderSubmissions();
            break;
        case 'discussions':
            showPage('discussions');
            renderDiscussions();
            break;
        case 'discussion':
            showPage('discussion-detail');
            renderDiscussionDetail(param);
            break;
        case 'articles':
            showPage('articles');
            renderArticles();
            break;
        case 'article':
            showPage('article-detail');
            renderArticleDetail(param);
            break;
        case 'profile':
            showPage('profile');
            renderProfile();
            break;
        default:
            location.hash = '#/home';
    }

    renderNav();
    renderSidebar();
    if (name !== 'problem') window.scrollTo({ top: 0 });
}

export function initRouter() {
    window.addEventListener('hashchange', handleRoute);
    handleRoute();
}
