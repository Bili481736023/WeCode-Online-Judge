import {
    problemApi, submissionApi, checkinApi, contestApi,
    discussionApi, trainingApi, articleApi,
} from '../api.js';
import { store } from '../store.js';
import { escapeHtml, formatShort } from '../utils.js';
import { loadingHtml, emptyHtml, toast } from '../ui.js';
import { navigate } from '../router.js';

function contestStatus(c) {
    const now = Date.now();
    const start = new Date(c.startTime).getTime();
    const end = new Date(c.endTime).getTime();
    if (now < start) return { key: 'upcoming', label: '未开始' };
    if (now <= end) return { key: 'running', label: '进行中' };
    return { key: 'ended', label: '已结束' };
}

function formatRange(startIso, endIso) {
    const s = new Date(startIso);
    const e = new Date(endIso);
    if (isNaN(s) || isNaN(e)) return '时间待定';
    const p = (n) => String(n).padStart(2, '0');
    const datePart = (d) => `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    const sameDay = s.getFullYear() === e.getFullYear()
        && s.getMonth() === e.getMonth()
        && s.getDate() === e.getDate();
    return sameDay
        ? `${datePart(s)} ~ ${p(e.getHours())}:${p(e.getMinutes())}`
        : `${datePart(s)} ~ ${datePart(e)}`;
}

function checkinDots(checkin) {
    const today = checkin.today || '';
    const dates = Array.isArray(checkin.dates) ? checkin.dates : [];
    const done = new Set(dates);
    const parts = today.split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return '';
    const base = new Date(parts[0], parts[1] - 1, parts[2]);
    const days = ['日', '一', '二', '三', '四', '五', '六'];
    const out = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
        const p = (n) => String(n).padStart(2, '0');
        const iso = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
        const cls = `${done.has(iso) ? 'done' : ''} ${i === 0 ? 'today' : ''}`.trim();
        out.push(`
            <div class="checkin-dot ${cls}" title="${iso}">
                <span class="dot-day">${days[d.getDay()]}</span>
                <span class="dot-mark">${done.has(iso) ? '✓' : d.getDate()}</span>
            </div>
        `);
    }
    return out.join('');
}

export async function renderHome() {
    const container = document.getElementById('homeContainer');
    container.innerHTML = loadingHtml('加载主页...');

    const on = {
        checkin: store.featureOn('checkin'),
        contests: store.featureOn('contests'),
        discussions: store.featureOn('discussions'),
        trainings: store.featureOn('trainings'),
        articles: store.featureOn('articles'),
    };
    const emptyCheckin = { checkedInToday: false, streak: 0, total: 0, today: '', dates: [] };
    let problems, submissions, contests, discussions, trainings, articles, checkin;
    try {
        [problems, submissions, contests, discussions, trainings, articles, checkin] = await Promise.all([
            problemApi.list(),
            submissionApi.list().catch(() => []),
            on.contests ? contestApi.list().catch(() => []) : Promise.resolve([]),
            on.discussions ? discussionApi.list().catch(() => []) : Promise.resolve([]),
            on.trainings ? trainingApi.list().catch(() => []) : Promise.resolve([]),
            on.articles ? articleApi.list().catch(() => []) : Promise.resolve([]),
            on.checkin ? checkinApi.status().catch(() => emptyCheckin) : Promise.resolve(null),
        ]);
    } catch (err) {
        container.innerHTML = emptyHtml('加载失败', err.message);
        return;
    }

    store.problems = problems;
    store.submissions = submissions;
    if (!Array.isArray(contests)) contests = [];
    if (!Array.isArray(discussions)) discussions = [];
    if (!Array.isArray(trainings)) trainings = [];
    if (!Array.isArray(articles)) articles = [];
    if (!checkin) checkin = emptyCheckin;

    const solvedSet = new Set(
        submissions.filter((s) => s.status === 'Accepted').map((s) => s.problemId)
    );
    const solvedCount = problems.filter((p) => solvedSet.has(p.id)).length;
    const user = store.currentUser || {};
    const username = user.username || '同学';

    const contestOrder = { running: 0, upcoming: 1, ended: 2 };
    const recentContests = [...contests]
        .sort((a, b) => {
            const sa = contestOrder[contestStatus(a).key];
            const sb = contestOrder[contestStatus(b).key];
            if (sa !== sb) return sa - sb;
            const ta = new Date(a.startTime).getTime() || 0;
            const tb = new Date(b.startTime).getTime() || 0;
            return sa === 2 ? tb - ta : ta - tb;
        })
        .slice(0, 4);

    const recentDiscussions = discussions.slice(0, 6);
    const recentTrainings = [...trainings].slice(0, 4);
    const recentArticles = articles.slice(0, 4);

    const contestHtml = recentContests.length
        ? recentContests.map((c) => {
            const st = contestStatus(c);
            return `
                <a class="home-contest" href="#/contest/${escapeHtml(String(c.id))}">
                    <span class="contest-status ${st.key}">${st.label}</span>
                    <span class="home-contest-main">
                        <span class="home-contest-title">${escapeHtml(c.title || '未命名比赛')}</span>
                        <span class="home-contest-time">${escapeHtml(formatRange(c.startTime, c.endTime))}</span>
                    </span>
                </a>
            `;
        }).join('')
        : '<div class="mini-empty">暂无比赛，敬请期待</div>';

    const discussionHtml = recentDiscussions.length
        ? recentDiscussions.map((d) => `
            <a class="disc-row" href="#/discussion/${escapeHtml(String(d.id))}">
                <span class="disc-row-title">${escapeHtml(d.title || '无标题')}</span>
                <span class="disc-row-meta">${escapeHtml(d.authorName || '匿名')} · ${escapeHtml(formatShort(d.lastActivityAt))} · ${Number(d.replyCount) || 0} 回复</span>
            </a>
        `).join('')
        : '<div class="mini-empty">还没有讨论，去发起第一个话题吧</div>';

    const trainingHtml = recentTrainings.length
        ? recentTrainings.map((t) => {
            const ids = Array.isArray(t.problemIds) ? t.problemIds : [];
            const solved = ids.filter((id) => solvedSet.has(id)).length;
            return `
                <a class="mini-item" href="#/training/${escapeHtml(String(t.id))}">
                    <span class="mini-item-title">${escapeHtml(t.title || '未命名题单')}</span>
                    <span class="mini-item-extra">${solved}/${ids.length}</span>
                </a>
            `;
        }).join('')
        : '<div class="mini-empty">暂无题单，去创建一个吧</div>';

    const articleHtml = recentArticles.length
        ? recentArticles.map((a) => `
            <a class="mini-item" href="#/article/${escapeHtml(String(a.id))}">
                <span class="mini-item-title">${escapeHtml(a.title || '无标题')}</span>
                <span class="mini-item-extra">${escapeHtml(a.authorName || '')}</span>
            </a>
        `).join('')
        : '<div class="mini-empty">还没有文章，欢迎来投稿</div>';

    const ann = (store.settings && store.settings.announcement) || {};
    const annItems = Array.isArray(ann.items) ? ann.items : [];
    const annHtml = (annItems.length
        ? annItems.map((it) => (it.link
            ? `<li><a href="${escapeHtml(it.link)}">${escapeHtml(it.text || '')}</a></li>`
            : `<li>${escapeHtml(it.text || '')}</li>`)).join('')
        : '<li class="notice-muted">暂无公告</li>')
        + (ann.note ? `<li class="notice-muted">${escapeHtml(ann.note)}</li>` : '');

    const checkinCard = on.checkin ? `
                    <section class="checkin-card">
                        <div class="checkin-head">
                            <span class="checkin-title">每日签到</span>
                            <span class="checkin-date">${escapeHtml(checkin.today || '')}</span>
                        </div>
                        <div class="checkin-main">
                            <span class="checkin-streak-number">${Number(checkin.streak) || 0}</span>
                            <span class="checkin-streak-label">连续签到天数</span>
                        </div>
                        <div class="checkin-dots">${checkinDots(checkin)}</div>
                        <div class="checkin-meta">累计签到 ${Number(checkin.total) || 0} 天 · 今日${checkin.checkedInToday ? '已签到' : '尚未签到'}</div>
                        <button class="btn btn-primary btn-block" id="checkinBtn" type="button" ${checkin.checkedInToday ? 'disabled' : ''}>
                            ${checkin.checkedInToday ? '今日已签到' : '立即签到'}
                        </button>
                    </section>` : '';

    const contestSection = on.contests ? `
                <section class="card">
                    <div class="card-title-row">
                        <h2>近期比赛</h2>
                        <a href="#/contests">查看全部</a>
                    </div>
                    <div class="home-contest-list">${contestHtml}</div>
                </section>` : '';

    const discussionSection = on.discussions ? `
                <section class="card">
                    <div class="card-title-row">
                        <h2>最近讨论</h2>
                        <a href="#/discussions">进入讨论区</a>
                    </div>
                    <div class="home-discussion-list">${discussionHtml}</div>
                </section>` : '';

    const trainingSide = on.trainings ? `
                <section class="card">
                    <div class="card-title-row">
                        <h2>推荐题单</h2>
                        <a href="#/trainings">全部</a>
                    </div>
                    <div class="mini-list">${trainingHtml}</div>
                </section>` : '';

    const articleSide = on.articles ? `
                <section class="card">
                    <div class="card-title-row">
                        <h2>最新文章</h2>
                        <a href="#/articles">全部</a>
                    </div>
                    <div class="mini-list">${articleHtml}</div>
                </section>` : '';

    container.innerHTML = `
        <div class="home-layout">
            <div class="home-main">
                <div class="home-top${on.checkin ? '' : ' single'}">
                    <section class="home-banner">
                        <div class="banner-eyebrow">WECODE ONLINE JUDGE</div>
                        <h2>你好，${escapeHtml(username)}！今天也写几行代码吧</h2>
                        <p>题库共 ${problems.length} 题，你已通过 ${solvedCount} 题。</p>
                        <div class="banner-actions">
                            <a class="btn btn-banner" href="#/problems">浏览题库</a>
                            <button class="btn btn-banner-ghost" id="bannerRandom" type="button">随机一题</button>
                        </div>
                    </section>
                    ${checkinCard}
                </div>

                <section class="card jump-card">
                    <div class="card-title">问题跳转</div>
                    <p class="muted-line">输入题号直接跳到题目，例如 P1001 或 1001</p>
                    <div class="jump-row">
                        <input type="text" id="jumpInput" placeholder="例：P1001，可跳至题目" autocomplete="off" />
                        <button class="btn btn-primary" id="jumpBtn" type="button">跳转</button>
                        <button class="btn btn-outline" id="randomBtn" type="button">随机选题</button>
                    </div>
                </section>
                ${contestSection}
                ${discussionSection}
            </div>

            <aside class="home-side">
                <section class="card">
                    <h2 class="side-title">本站公告</h2>
                    <ul class="notice-list">${annHtml}</ul>
                </section>
                ${trainingSide}
                ${articleSide}
            </aside>
        </div>
    `;

    const pickRandom = () => {
        if (!store.problems.length) return toast('题库里还没有题目', 'error');
        const p = store.problems[Math.floor(Math.random() * store.problems.length)];
        navigate('problem', p.id);
    };

    const goJump = () => {
        const raw = (document.getElementById('jumpInput').value || '').trim();
        const m = raw.match(/^[pP]?0*(\d+)$/);
        if (!m) return toast('请输入正确的题号，例如 P1001', 'error');
        const id = Number(m[1]);
        if (!store.problems.some((p) => p.id === id)) return toast('没有找到这道题目', 'error');
        navigate('problem', id);
    };

    document.getElementById('jumpBtn').onclick = goJump;
    document.getElementById('jumpInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') goJump();
    });
    document.getElementById('randomBtn').onclick = pickRandom;
    document.getElementById('bannerRandom').onclick = pickRandom;

    const checkinBtn = document.getElementById('checkinBtn');
    if (checkinBtn && !checkin.checkedInToday) {
        checkinBtn.onclick = async () => {
            checkinBtn.disabled = true;
            checkinBtn.textContent = '签到中…';
            try {
                await checkinApi.checkin();
                toast('签到成功', 'success');
                renderHome();
            } catch (err) {
                toast(err.message, 'error');
                checkinBtn.disabled = false;
                checkinBtn.textContent = '立即签到';
            }
        };
    }
}
