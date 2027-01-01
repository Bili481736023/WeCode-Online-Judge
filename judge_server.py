# -*- coding: utf-8 -*-
"""
WeCode Online Judge - 后端服务
- 首次启动配置向导
- 扫描 problems/Qxxxx/ 目录作为题库
- data/ 目录存放用户、提交、标签、令牌
- 判题：编译运行 C++/Python，遍历 testcases/*.in/*.out；轻量沙箱限制内存 / 进程数 / 输出 / 时间
- 静态文件服务：白名单方式伺服 index.html / css / js / assets
- 认证：HttpOnly Cookie 会话令牌
- 密码：PBKDF2-SHA256 加盐哈希（旧明文自动迁移）
- CSRF：SameSite=Lax + Origin 校验
- 并发：全局锁保护 JSON 读写
- 日志：判题结果写入 logs/judge.log
- 监控：GET /admin/monitor 返回 CPU/内存/磁盘/网络/GPU、判题队列、在线状态与动态
仅使用 Python 标准库（装有 psutil 时自动优先使用）。GPU 支持 NVIDIA（nvidia-smi）、
Windows 通用采集（CIM 性能计数器，AMD / Intel / NVIDIA 均可）与 Linux sysfs（AMD）。

This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/.
文档与非代码素材采用 CC BY-NC-ND 4.0，详见 README.md「许可证」一节。
"""

import os
import sys
import json
import copy
import time
import re
import base64
import signal
import hashlib
import threading
import subprocess
import tempfile
import shutil
import platform
import datetime
import secrets
import socket
import urllib.parse
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler


# ============================================================
# 1. 路径与全局状态
# ============================================================
ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_FILE = os.path.join(ROOT_DIR, 'config.json')
DATA_DIR = os.path.join(ROOT_DIR, 'data')
PROBLEMS_DIR = os.path.join(ROOT_DIR, 'problems')
LOGS_DIR = os.path.join(ROOT_DIR, 'logs')

USERS_FILE = os.path.join(DATA_DIR, 'users.json')
SUBMISSIONS_FILE = os.path.join(DATA_DIR, 'submissions.json')
TAGS_FILE = os.path.join(DATA_DIR, 'tags.json')
TOKENS_FILE = os.path.join(DATA_DIR, 'tokens.json')
JUDGE_LOG_FILE = os.path.join(LOGS_DIR, 'judge.log')
TRAININGS_FILE = os.path.join(DATA_DIR, 'trainings.json')
CONTESTS_FILE = os.path.join(DATA_DIR, 'contests.json')
DISCUSSIONS_FILE = os.path.join(DATA_DIR, 'discussions.json')
ARTICLES_FILE = os.path.join(DATA_DIR, 'articles.json')
CHECKINS_FILE = os.path.join(DATA_DIR, 'checkins.json')
SETTINGS_FILE = os.path.join(DATA_DIR, 'settings.json')

FEATURE_KEYS = ('checkin', 'trainings', 'contests', 'discussions', 'articles')
FEATURE_LABELS = {
    'checkin': '签到',
    'trainings': '训练题单',
    'contests': '比赛',
    'discussions': '讨论区',
    'articles': '文章广场',
}
CONTENT_FILE_MAP = {
    'trainings': TRAININGS_FILE,
    'contests': CONTESTS_FILE,
    'discussions': DISCUSSIONS_FILE,
    'articles': ARTICLES_FILE,
}
CONTENT_LABELS = {'trainings': '题单', 'contests': '比赛', 'discussions': '讨论', 'articles': '文章'}

DEFAULT_SETTINGS = {
    'features': {k: True for k in FEATURE_KEYS},
    'announcement': {
        'items': [
            {'text': '题库使用说明', 'link': '#/problems'},
            {'text': '训练题单怎么用', 'link': '#/trainings'},
            {'text': '比赛与时间规则', 'link': '#/contests'},
            {'text': '讨论区发帖规范', 'link': '#/discussions'},
            {'text': '文章广场投稿说明', 'link': '#/articles'},
        ],
        'note': '提交后通常 1–2 秒内给出评测结果',
    },
}

STATIC_ALLOWED_FILES = {'index.html', 'back_platform.html'}
STATIC_ALLOWED_DIRS = ('css/', 'js/', 'assets/')

COOKIE_NAME = 'woj_token'
COOKIE_TTL_SECONDS = 7 * 24 * 3600
TOKEN_TTL_DAYS = 7

PBKDF2_ITERATIONS = 200_000
MAX_BODY_BYTES = 512 * 1024

MAX_CONCURRENT_REQUESTS = 32
REQUEST_TIMEOUT_SECONDS = 30

JUDGE_LOG_MAX_BYTES = 5 * 1024 * 1024
SUBMISSIONS_PAGE_SIZE_DEFAULT = 100
SUBMISSIONS_PAGE_SIZE_MAX = 200

EMAIL_RE = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')

DATA_LOCK = threading.RLock()
LOG_LOCK = threading.Lock()
RATE_LOCK = threading.Lock()
RATE_BUCKETS = {}

# 限制同时进行的判题数量，避免并发编译/运行把 CPU 打满、拖慢整体服务
JUDGE_CONCURRENCY = 2


class JudgeQueue:
    """判题并发闸门。

    除了限制同时判题数量，还把“谁在判、判什么、跑了多久、谁在排队”
    暴露出来，供 /admin/monitor 做实时展示。
    """

    def __init__(self, limit):
        self.limit = max(1, int(limit))
        self._cond = threading.Condition()
        self._running = {}
        self._waiting = []
        self._waiting_jobs = {}
        self._seq = 0

    def enter(self, info):
        job_id = None
        with self._cond:
            self._seq += 1
            job_id = self._seq
            entry = dict(info or {})
            entry['id'] = job_id
            entry['queuedAt'] = time.time()
            entry['startedAt'] = None
            self._waiting_jobs[job_id] = entry
            self._waiting.append(job_id)
            while len(self._running) >= self.limit or self._waiting[0] != job_id:
                self._cond.wait()
            self._waiting.pop(0)
            self._waiting_jobs.pop(job_id, None)
            entry['startedAt'] = time.time()
            self._running[job_id] = entry
        return job_id

    def leave(self, job_id):
        with self._cond:
            self._running.pop(job_id, None)
            self._waiting_jobs.pop(job_id, None)
            try:
                self._waiting.remove(job_id)
            except ValueError:
                pass
            self._cond.notify_all()

    def snapshot(self):
        with self._cond:
            now = time.time()
            running = []
            for job in self._running.values():
                item = {k: v for k, v in job.items()
                        if k not in ('queuedAt', 'startedAt')}
                started = job.get('startedAt') or now
                item['startedAt'] = round(started, 3)
                item['elapsed'] = round(max(0.0, now - started), 1)
                running.append(item)
            waiting = []
            for jid in self._waiting:
                job = self._waiting_jobs.get(jid)
                if not job:
                    continue
                item = {k: v for k, v in job.items()
                        if k not in ('startedAt',)}
                item['queuedAt'] = round(job.get('queuedAt') or now, 3)
                waiting.append(item)
            return {
                'concurrency': self.limit,
                'running': running,
                'waiting': len(waiting),
                'waitingJobs': waiting,
            }


JUDGE_QUEUE = JudgeQueue(JUDGE_CONCURRENCY)

config = {}
GPP_PATH = None
PYTHON_PATH = None
LOGIN_FAILS = {}


# ============================================================
# 2. 通用工具
# ============================================================
def load_json(path, default):
    """读取 JSON；解析失败时先备份损坏文件，再返回默认值，避免被静默覆盖。"""
    with DATA_LOCK:
        if not os.path.exists(path):
            return default
        try:
            with open(path, 'r', encoding='utf-8') as f:
                return json.load(f)
        except Exception:
            backup = (
                f"{path}.corrupt-"
                f"{datetime.datetime.now().strftime('%Y%m%d%H%M%S')}-"
                f"{secrets.token_hex(2)}"
            )
            try:
                os.replace(path, backup)
                print(f"[warn] {path} 解析失败，已备份为 {backup}")
            except Exception:
                pass
            return default


def save_json(path, data):
    with DATA_LOCK:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)


def update_json(path, default, mutator):
    """在同一把锁内完成 load -> mutator(data) -> save，避免并发丢更新。"""
    with DATA_LOCK:
        data = load_json(path, default)
        result = mutator(data)
        save_json(path, data)
        return result


def now_iso():
    return datetime.datetime.now().isoformat()


def _one_line(s, limit=None):
    text = ' '.join((s or '').splitlines())
    if limit is not None:
        text = text[:limit]
    return text


def _str_field(data, key, default=''):
    v = data.get(key, default)
    return v if isinstance(v, str) else default


def _valid_announcement_link(link):
    if not link:
        return True
    return link.startswith('#/') or link.startswith('http://') or link.startswith('https://')


def _normalize_settings(raw):
    raw = raw if isinstance(raw, dict) else {}
    fr = raw.get('features') if isinstance(raw.get('features'), dict) else {}
    features = {k: (bool(fr[k]) if k in fr else True) for k in FEATURE_KEYS}

    ann = raw.get('announcement') if isinstance(raw.get('announcement'), dict) else None
    if ann is None:
        announcement = copy.deepcopy(DEFAULT_SETTINGS['announcement'])
    else:
        items = []
        raw_items = ann.get('items')
        if isinstance(raw_items, list):
            for it in raw_items[:12]:
                if not isinstance(it, dict):
                    continue
                text = str(it.get('text') or '').strip()[:100]
                if not text:
                    continue
                link = str(it.get('link') or '').strip()[:200]
                if not _valid_announcement_link(link):
                    link = ''
                items.append({'text': text, 'link': link})
        note = str(ann.get('note') or '').strip()[:200]
        announcement = {'items': items, 'note': note}

    return {'features': features, 'announcement': announcement}


def load_settings():
    return _normalize_settings(load_json(SETTINGS_FILE, {}))


def feature_enabled(key):
    return bool(load_settings()['features'].get(key, True))


def _valid_email(email):
    return (not email) or bool(EMAIL_RE.match(email))


def _lan_ip():
    """尽力获取本机在局域网中的 IP，用于启动提示；失败则回退到回环地址。"""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('8.8.8.8', 80))
        return s.getsockname()[0]
    except Exception:
        return '127.0.0.1'
    finally:
        s.close()


def normalize_text(s):
    """忽略行尾空白和末尾空行，但保留行首空白。"""
    if s is None:
        return ''
    s = s.replace('\r\n', '\n').replace('\r', '\n')
    lines = [line.rstrip() for line in s.split('\n')]
    while lines and lines[-1] == '':
        lines.pop()
    return '\n'.join(lines)


def clamp_time_limit(value, default=2000):
    try:
        n = int(value)
    except (TypeError, ValueError):
        n = default
    return max(100, min(n, 10000))


def _rate_limit(key, limit, window_seconds):
    """简单滑动窗口限流，内存实现；超过 limit 时返回 False。"""
    now = time.time()
    with RATE_LOCK:
        bucket = RATE_BUCKETS.setdefault(key, [])
        bucket[:] = [t for t in bucket if now - t < window_seconds]
        if len(bucket) >= limit:
            return False
        bucket.append(now)

        if len(RATE_BUCKETS) > 50000:
            for k in list(RATE_BUCKETS.keys()):
                if not RATE_BUCKETS[k]:
                    del RATE_BUCKETS[k]
        return True


def log_judge(user_id, username, problem_id, language, status, detail):
    """把每次判题结果追加写入 logs/judge.log，超过大小自动轮转。"""
    try:
        os.makedirs(LOGS_DIR, exist_ok=True)
        ts = datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        detail_one_line = _one_line(detail, 300)
        line = (
            f"[{ts}] uid={user_id} ({_one_line(username)}) "
            f"problem={_one_line(str(problem_id))} lang={_one_line(language)} "
            f"status={_one_line(status)} detail={detail_one_line}\n"
        )
        with LOG_LOCK:
            if (os.path.exists(JUDGE_LOG_FILE)
                    and os.path.getsize(JUDGE_LOG_FILE) > JUDGE_LOG_MAX_BYTES):
                try:
                    os.replace(JUDGE_LOG_FILE, JUDGE_LOG_FILE + '.1')
                except OSError:
                    pass
            with open(JUDGE_LOG_FILE, 'a', encoding='utf-8') as f:
                f.write(line)
    except Exception:
        pass


# ============================================================
# 2.1 密码哈希（PBKDF2-SHA256）
# ============================================================
def hash_password(password):
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac(
        'sha256', password.encode('utf-8'), salt, PBKDF2_ITERATIONS
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${dk.hex()}"


def verify_password(password, stored):
    if not stored:
        return False, False
    if stored.startswith('pbkdf2_sha256$'):
        try:
            _, iters_s, salt_hex, hash_hex = stored.split('$')
            iters = int(iters_s)
            salt = bytes.fromhex(salt_hex)
            expected = bytes.fromhex(hash_hex)
            dk = hashlib.pbkdf2_hmac(
                'sha256', password.encode('utf-8'), salt, iters
            )
            return secrets.compare_digest(dk, expected), False
        except Exception:
            return False, False
    try:
        ok = secrets.compare_digest(
            stored.encode('utf-8'), password.encode('utf-8')
        )
    except Exception:
        ok = False
    return ok, ok


_DUMMY_HASH = None


def _get_dummy_hash():
    global _DUMMY_HASH
    if _DUMMY_HASH is None:
        _DUMMY_HASH = hash_password(secrets.token_urlsafe(16))
    return _DUMMY_HASH


# ============================================================
# 2.5 会话令牌
# ============================================================
def _parse_iso(s):
    try:
        return datetime.datetime.fromisoformat(s)
    except Exception:
        return None


def create_token(user_id):
    tok = secrets.token_urlsafe(32)
    now = datetime.datetime.now()

    def mutate(tokens):
        for t in list(tokens.keys()):
            created = _parse_iso(tokens[t].get('createdAt', ''))
            if created is None or (now - created).days >= TOKEN_TTL_DAYS:
                del tokens[t]
        tokens[tok] = {'userId': user_id, 'createdAt': now.isoformat()}

    update_json(TOKENS_FILE, {}, mutate)
    return tok


def user_from_token(token):
    if not token:
        return None
    tokens = load_json(TOKENS_FILE, {})
    entry = tokens.get(token)
    if not entry:
        return None

    created = _parse_iso(entry.get('createdAt', ''))
    if created is None or (datetime.datetime.now() - created).days >= TOKEN_TTL_DAYS:
        revoke_token(token)
        return None

    users = load_json(USERS_FILE, [])
    if not isinstance(users, list):
        users = []
    return next(
        (u for u in users if isinstance(u, dict) and u.get('id') == entry.get('userId')),
        None,
    )


def revoke_token(token):
    if not token:
        return

    def mutate(tokens):
        tokens.pop(token, None)

    update_json(TOKENS_FILE, {}, mutate)


# ============================================================
# 3. g++ / Python 自动探测
# ============================================================
def _gpp_probe(path):
    """探测 g++ 版本与目标架构：返回 ((major, minor, patch), is_64bit)。"""
    if not path or not os.path.exists(path):
        return (), False
    flags = 0x08000000 if os.name == 'nt' else 0
    ver = ''
    mach = ''
    try:
        r = subprocess.run([path, '-dumpversion'], stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, timeout=3,
                           creationflags=flags)
        if r.returncode == 0:
            ver = (r.stdout or b'').decode('utf-8', errors='replace').strip()
    except Exception:
        pass
    try:
        r = subprocess.run([path, '-dumpmachine'], stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, timeout=3,
                           creationflags=flags)
        if r.returncode == 0:
            mach = (r.stdout or b'').decode('utf-8', errors='replace').strip().lower()
    except Exception:
        pass
    m = re.search(r'(\d+)(?:\.(\d+))?(?:\.(\d+))?', ver)
    ver_tuple = tuple(int(x) for x in m.groups() if x is not None) if m else ()
    is64 = ('64' in mach or 'x86_64' in mach) and 'i686' not in mach and 'i386' not in mach
    return ver_tuple, is64


def _gpp_supports_std(path, flag):
    """实际编译一个空程序，确认此 g++ 是否认识该标准参数。"""
    if not path or not os.path.exists(path):
        return False
    flags = 0x08000000 if os.name == 'nt' else 0
    try:
        r = subprocess.run(
            [path, '-x', 'c++', '-', '-fsyntax-only', flag],
            input=b'int main(){return 0;}\n',
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
            creationflags=flags,
        )
        return r.returncode == 0
    except Exception:
        return False


def _gpp_candidates():
    """收集 PATH、Dev-Cpp 注册表安装目录以及常见目录下的全部 g++。"""
    exe = 'g++.exe' if os.name == 'nt' else 'g++'
    raw = []
    for path in os.environ.get('PATH', '').split(os.pathsep):
        if path:
            raw.append(os.path.join(path, exe))

    roots = []
    try:
        import winreg
        for sub in (r"SOFTWARE\Dev-Cpp", r"SOFTWARE\WOW6432Node\Dev-Cpp"):
            try:
                key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, sub)
                try:
                    install_dir = winreg.QueryValueEx(key, "Install_Dir")[0]
                    if install_dir:
                        roots.append(install_dir)
                finally:
                    winreg.CloseKey(key)
            except Exception:
                pass
    except Exception:
        pass

    for drive in ('C:', 'D:', 'E:', 'F:'):
        roots.append(os.path.join(drive + os.sep, 'Program Files (x86)', 'Dev-Cpp'))
        roots.append(os.path.join(drive + os.sep, 'Program Files', 'Dev-Cpp'))

    for root in roots:
        if not root:
            continue
        raw.append(os.path.join(root, 'bin', exe))
        try:
            for name in os.listdir(root):
                raw.append(os.path.join(root, name, 'bin', exe))
        except OSError:
            pass

    seen = set()
    out = []
    for path in raw:
        try:
            key = os.path.normcase(os.path.normpath(path))
        except Exception:
            continue
        if key in seen:
            continue
        seen.add(key)
        if os.path.isfile(path):
            out.append(path)
    return out


def find_gpp():
    """从所有候选里挑版本最高、同版本优先 64 位的 g++。"""
    best = None
    best_key = None
    for path in _gpp_candidates():
        ver, is64 = _gpp_probe(path)
        # 版本高优先；同版本 64 位优先；探测失败的排最后兜底
        key = (ver if ver else (0,), 1 if is64 else 0)
        if best is None or key > best_key:
            best, best_key = path, key
    return best


def find_python():
    for path in os.environ.get('PATH', '').split(os.pathsep):
        for name in ('python.exe', 'python3.exe'):
            p = os.path.join(path, name)
            if os.path.exists(p):
                return p
    user = os.environ.get('USERPROFILE', r'C:\Users\Default')
    candidates = [
        os.path.join(user, r'AppData\Local\Programs\Python\Python312\python.exe'),
        os.path.join(user, r'AppData\Local\Programs\Python\Python311\python.exe'),
        os.path.join(user, r'AppData\Local\Programs\Python\Python310\python.exe'),
        r'C:\Python312\python.exe',
        r'C:\Python311\python.exe',
        r'C:\Python310\python.exe',
    ]
    for c in candidates:
        if os.path.exists(c):
            return c
    return None


# ============================================================
# 4. 首次启动配置向导
# ============================================================
def run_setup_wizard():
    print()
    print("=" * 52)
    print("  WeCode Online Judge - First-Time Setup")
    print("=" * 52)
    print()

    port_in = input("[1/5] Server port [8000]: ").strip()
    try:
        port = int(port_in)
    except ValueError:
        port = 8000
    if not (1 <= port <= 65535):
        port = 8000

    detected_gpp = find_gpp()
    print()
    if detected_gpp:
        print(f"[2/5] Auto-detected g++: {detected_gpp}")
    else:
        print("[2/5] g++ not detected. Enter full path, or leave blank.")
    gpp_in = input("      Press Enter to use detected / type new path: ").strip()
    gpp = gpp_in if gpp_in else detected_gpp

    detected_py = find_python()
    print()
    if detected_py:
        print(f"[3/5] Auto-detected Python: {detected_py}")
    else:
        print("[3/5] Python not detected. Enter full path, or leave blank.")
    py_in = input("      Press Enter to use detected / type new path: ").strip()
    py = py_in if py_in else detected_py

    print()
    admin_user = input("[4/5] Admin username [admin]: ").strip() or "admin"
    admin_pass = input("[5/5] Admin password [admin123]: ").strip() or "admin123"

    cfg = {
        "port": port,
        "gpp": gpp,
        "python": py,
        "admin": {
            "username": admin_user,
            "password": admin_pass,
        },
    }
    save_json(CONFIG_FILE, cfg)
    print()
    print(f"Config saved to: {CONFIG_FILE}")
    print()
    return cfg


def load_config():
    if os.path.exists(CONFIG_FILE):
        cfg = load_json(CONFIG_FILE, {})
        if isinstance(cfg, dict) and cfg.get('port') and cfg.get('admin'):
            return cfg
        print("config.json is incomplete, re-running setup...")
    return run_setup_wizard()


# ============================================================
# 5. 内置标签（洛谷风格）
# ============================================================
DEFAULT_TAGS = [
    "模拟", "枚举", "贪心", "递归", "分治", "排序", "二分", "倍增",
    "前缀和", "差分", "递推",
    "栈", "队列", "链表", "哈希表", "并查集", "堆",
    "树状数组", "线段树", "平衡树", "树套树", "可持久化",
    "DFS", "BFS", "剪枝", "记忆化搜索", "A*",
    "最短路", "最小生成树", "拓扑排序", "强连通分量", "二分图",
    "网络流", "欧拉回路", "Tarjan", "2-SAT",
    "背包", "线性 DP", "区间 DP", "树形 DP", "状压 DP", "数位 DP",
    "单调队列优化", "斜率优化",
    "字符串", "KMP", "Trie", "AC 自动机", "后缀数组", "Manacher",
    "数论", "素数", "gcd", "逆元", "组合数学", "容斥", "博弈论",
    "概率", "快速幂", "Lucas 定理",
    "向量", "凸包", "线段相交", "扫描线",
    "数组", "字符串", "链表", "树", "排序", "搜索",
    "动态规划", "数学", "图论", "计算几何",
]
DEFAULT_TAGS = list(dict.fromkeys(DEFAULT_TAGS))


# ============================================================
# 6. 初始化数据
# ============================================================
def _make_admin_user(username, password, user_id):
    return {
        'id': user_id,
        'username': username,
        'password': hash_password(password),
        'email': '',
        'isAdmin': True,
        'isBanned': False,
        'createdAt': now_iso(),
    }


def init_data():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(LOGS_DIR, exist_ok=True)
    os.makedirs(PROBLEMS_DIR, exist_ok=True)

    admin_cfg = config.get('admin', {}) or {}
    admin_user = admin_cfg.get('username') or 'admin'
    admin_pass_plain = admin_cfg.get('password') or ''

    if not os.path.exists(USERS_FILE):
        if not admin_pass_plain:
            print()
            print("[错误] users.json 不存在，且 config.json 中无管理员密码。")
            print("       请删除 config.json 后重新运行本脚本。")
            input("按回车退出...")
            sys.exit(1)
        save_json(USERS_FILE, [_make_admin_user(admin_user, admin_pass_plain, 1)])
        print(f"[init] 已创建管理员账号 '{admin_user}'（密码已哈希存储）")
    else:
        users = load_json(USERS_FILE, [])
        if not isinstance(users, list):
            users = []
        users = [u for u in users if isinstance(u, dict)]

        if not any(u.get('isAdmin') for u in users):
            pwd = admin_pass_plain or secrets.token_urlsafe(12)
            new_id = max((u.get('id', 0) for u in users), default=0) + 1
            users.append(_make_admin_user(admin_user, pwd, new_id))
            save_json(USERS_FILE, users)
            if admin_pass_plain:
                print(f"[init] 未找到管理员，已根据 config.json 重建管理员 '{admin_user}'")
            else:
                print(f"[init] 未找到管理员，已创建临时管理员 '{admin_user}'")
                print(f"[init] 临时密码: {pwd}")

    if not os.path.exists(SUBMISSIONS_FILE):
        save_json(SUBMISSIONS_FILE, [])

    if not os.path.exists(TAGS_FILE):
        save_json(TAGS_FILE, DEFAULT_TAGS)

    if not os.path.exists(TOKENS_FILE):
        save_json(TOKENS_FILE, {})

    for extra_file in (TRAININGS_FILE, CONTESTS_FILE, DISCUSSIONS_FILE, ARTICLES_FILE):
        if not os.path.exists(extra_file):
            save_json(extra_file, [])
    if not os.path.exists(CHECKINS_FILE):
        save_json(CHECKINS_FILE, {})
    if not os.path.exists(SETTINGS_FILE):
        save_json(SETTINGS_FILE, DEFAULT_SETTINGS)

    if admin_pass_plain:
        config['admin']['password'] = ''
        save_json(CONFIG_FILE, config)
        print("[init] 已从 config.json 清除明文管理员密码")


# ============================================================
# 7. 题目扫描
# ============================================================
def parse_problem_dir_name(name):
    if name.startswith('Q') or name.startswith('q'):
        num = name[1:]
    else:
        num = name
    try:
        return int(num)
    except ValueError:
        return None


def find_problem_dir(problem_id):
    try:
        num = int(problem_id)
    except (ValueError, TypeError):
        return None
    if not os.path.isdir(PROBLEMS_DIR):
        return None

    candidates = []
    for name in sorted(os.listdir(PROBLEMS_DIR)):
        if parse_problem_dir_name(name) == num:
            p = os.path.join(PROBLEMS_DIR, name)
            if os.path.isdir(p):
                candidates.append(p)

    if not candidates:
        return None

    canonical = os.path.join(PROBLEMS_DIR, f"Q{num:04d}")
    if canonical in candidates:
        return canonical
    exact = os.path.join(PROBLEMS_DIR, str(num))
    if exact in candidates:
        return exact
    if len(candidates) == 1:
        return candidates[0]
    return None


def _normalize_samples(meta):
    """读取题目样例，兼容旧版只有 exampleInput / exampleOutput 的数据。"""
    raw = meta.get('samples')
    samples = []
    if isinstance(raw, list):
        for s in raw:
            if isinstance(s, dict):
                samples.append({
                    'input': s.get('input', '') if isinstance(s.get('input', ''), str) else '',
                    'output': s.get('output', '') if isinstance(s.get('output', ''), str) else '',
                })
    if not samples:
        ex_in = meta.get('exampleInput', '') if isinstance(meta.get('exampleInput', ''), str) else ''
        ex_out = meta.get('exampleOutput', '') if isinstance(meta.get('exampleOutput', ''), str) else ''
        if ex_in or ex_out:
            samples = [{'input': ex_in, 'output': ex_out}]
    return samples


def scan_problems():
    result = []
    if not os.path.isdir(PROBLEMS_DIR):
        return result
    for name in sorted(os.listdir(PROBLEMS_DIR)):
        pdir = os.path.join(PROBLEMS_DIR, name)
        if not os.path.isdir(pdir):
            continue
        num = parse_problem_dir_name(name)
        if num is None:
            continue
        meta_path = os.path.join(pdir, 'meta.json')
        if not os.path.isfile(meta_path):
            continue
        meta = load_json(meta_path, {})
        if not isinstance(meta, dict):
            meta = {}
        samples = _normalize_samples(meta)
        first = samples[0] if samples else {'input': '', 'output': ''}
        result.append({
            'id': num,
            'title': meta.get('title', '未命名题目'),
            'difficulty': meta.get('difficulty', '入门'),
            'category': meta.get('category', '未分类'),
            'background': meta.get('background', '') if isinstance(meta.get('background', ''), str) else '',
            'description': meta.get('description', '') if isinstance(meta.get('description', ''), str) else '',
            'inputFormat': meta.get('inputFormat', '') if isinstance(meta.get('inputFormat', ''), str) else '',
            'outputFormat': meta.get('outputFormat', '') if isinstance(meta.get('outputFormat', ''), str) else '',
            'hint': meta.get('hint', '') if isinstance(meta.get('hint', ''), str) else '',
            'samples': samples,
            'exampleInput': meta.get('exampleInput', first.get('input', '')),
            'exampleOutput': meta.get('exampleOutput', first.get('output', '')),
            'tags': meta.get('tags', []),
            'timeLimit': clamp_time_limit(meta.get('timeLimit', 2000)),
        })
    return result


def _next_id(items):
    best = 0
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict):
            try:
                best = max(best, int(item.get('id', 0)))
            except (TypeError, ValueError):
                pass
    return best + 1


def _clean_problem_ids(raw, require_non_empty=True):
    """把前端传来的题号列表整理成去重后的整数列表，并确认题目存在。"""
    if not isinstance(raw, list):
        raise ValueError('题目列表格式不正确')
    ids = []
    seen = set()
    for v in raw:
        try:
            num = int(v)
        except (TypeError, ValueError):
            continue
        if num > 0 and num not in seen:
            seen.add(num)
            ids.append(num)
    if require_non_empty and not ids:
        raise ValueError('请至少选择一道题目')
    existing = {p['id'] for p in scan_problems()}
    ids = [i for i in ids if i in existing]
    if require_non_empty and not ids:
        raise ValueError('所选题目不存在')
    return ids


def _checkin_status(user_id):
    today = datetime.date.today()
    today_s = today.isoformat()
    data = load_json(CHECKINS_FILE, {})
    if not isinstance(data, dict):
        data = {}
    raw = data.get(str(user_id), [])
    dates = sorted({str(d) for d in raw if isinstance(d, str)}) if isinstance(raw, list) else []
    date_set = set(dates)
    checked = today_s in date_set
    cursor = today if checked else today - datetime.timedelta(days=1)
    streak = 0
    while cursor.isoformat() in date_set:
        streak += 1
        cursor -= datetime.timedelta(days=1)
    return {
        'checkedInToday': checked,
        'streak': streak,
        'total': len(dates),
        'today': today_s,
        'dates': sorted(date_set)[-30:],
    }


def _clean_samples(raw):
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError('样例格式不正确')
    if len(raw) > 20:
        raise ValueError('样例组最多 20 组')
    out = []
    for s in raw:
        if not isinstance(s, dict):
            continue
        inp = s.get('input', '') if isinstance(s.get('input', ''), str) else ''
        outp = s.get('output', '') if isinstance(s.get('output', ''), str) else ''
        if not inp.strip() and not outp.strip():
            continue
        out.append({'input': inp, 'output': outp})
    return out


def _clean_testcases(raw):
    if not isinstance(raw, list):
        raise ValueError('测试数据格式不正确')
    if len(raw) > 100:
        raise ValueError('测试点最多 100 个')
    out = []
    for tc in raw:
        if not isinstance(tc, dict):
            continue
        inp = tc.get('input', '') if isinstance(tc.get('input', ''), str) else ''
        outp = tc.get('output', '') if isinstance(tc.get('output', ''), str) else ''
        out.append({'input': inp, 'output': outp})
    if not out:
        raise ValueError('至少需要一个测试点')
    return out


def _read_testcases(pdir):
    tc_dir = os.path.join(pdir, 'testcases')
    if not os.path.isdir(tc_dir):
        return []
    names = []
    for name in os.listdir(tc_dir):
        if name.endswith('.in'):
            stem = name[:-3]
            if stem.isdigit():
                names.append(int(stem))
    out = []
    for num in sorted(names)[:100]:
        try:
            with open(os.path.join(tc_dir, f'{num}.in'), 'r', encoding='utf-8', errors='replace') as f:
                inp = f.read()
        except OSError:
            inp = ''
        try:
            with open(os.path.join(tc_dir, f'{num}.out'), 'r', encoding='utf-8', errors='replace') as f:
                outp = f.read()
        except OSError:
            outp = ''
        out.append({'input': inp, 'output': outp})
    return out


# ============================================================
# 7.5 受限子进程执行
# ============================================================
CREATE_NO_WINDOW = 0x08000000 if os.name == 'nt' else 0
MAX_OUTPUT_BYTES = 1 << 20


class OutputLimitExceeded(Exception):
    pass


class MemoryLimitExceeded(Exception):
    pass


# 默认沙箱上限：单测试点 256 MB、最多 8 个进程（可在 config.json 用 sandboxMemoryMB 覆盖）
SANDBOX_MEMORY_LIMIT_MB = 256
SANDBOX_PROCESS_LIMIT = 8


def _sandbox_memory_limit():
    mb = SANDBOX_MEMORY_LIMIT_MB
    try:
        if isinstance(config, dict):
            raw = config.get('sandboxMemoryMB')
            if raw:
                mb = max(64, min(2048, int(raw)))
    except Exception:
        pass
    return mb * 1024 * 1024


# -------- Windows Job Object：内存 / 进程数 / CPU 时间硬限制，关闭即清理 --------
if os.name == 'nt':
    import ctypes as _ctypes

    class _JOBOBJECT_BASIC_LIMIT_INFORMATION(_ctypes.Structure):
        _fields_ = [
            ('PerProcessUserTimeLimit', _ctypes.c_int64),
            ('PerJobUserTimeLimit', _ctypes.c_int64),
            ('LimitFlags', _ctypes.c_uint32),
            ('MinimumWorkingSetSize', _ctypes.c_size_t),
            ('MaximumWorkingSetSize', _ctypes.c_size_t),
            ('ActiveProcessLimit', _ctypes.c_uint32),
            ('Affinity', _ctypes.c_size_t),
            ('PriorityClass', _ctypes.c_uint32),
            ('SchedulingClass', _ctypes.c_uint32),
        ]

    class _IO_COUNTERS(_ctypes.Structure):
        _fields_ = [
            ('ReadOperationCount', _ctypes.c_ulonglong),
            ('WriteOperationCount', _ctypes.c_ulonglong),
            ('OtherOperationCount', _ctypes.c_ulonglong),
            ('ReadTransferCount', _ctypes.c_ulonglong),
            ('WriteTransferCount', _ctypes.c_ulonglong),
            ('OtherTransferCount', _ctypes.c_ulonglong),
        ]

    class _JOBOBJECT_EXTENDED_LIMIT_INFORMATION(_ctypes.Structure):
        _fields_ = [
            ('BasicLimitInformation', _JOBOBJECT_BASIC_LIMIT_INFORMATION),
            ('IoInfo', _IO_COUNTERS),
            ('ProcessMemoryLimit', _ctypes.c_size_t),
            ('JobMemoryLimit', _ctypes.c_size_t),
            ('PeakProcessMemoryUsed', _ctypes.c_size_t),
            ('PeakJobMemoryUsed', _ctypes.c_size_t),
        ]

    _k32 = _ctypes.WinDLL('kernel32', use_last_error=True)
    _k32.CreateJobObjectW.argtypes = [_ctypes.c_void_p, _ctypes.c_wchar_p]
    _k32.CreateJobObjectW.restype = _ctypes.c_void_p
    _k32.SetInformationJobObject.argtypes = [
        _ctypes.c_void_p, _ctypes.c_int, _ctypes.c_void_p, _ctypes.c_uint32]
    _k32.SetInformationJobObject.restype = _ctypes.c_bool
    _k32.QueryInformationJobObject.argtypes = [
        _ctypes.c_void_p, _ctypes.c_int, _ctypes.c_void_p, _ctypes.c_uint32,
        _ctypes.POINTER(_ctypes.c_uint32)]
    _k32.QueryInformationJobObject.restype = _ctypes.c_bool
    _k32.AssignProcessToJobObject.argtypes = [_ctypes.c_void_p, _ctypes.c_void_p]
    _k32.AssignProcessToJobObject.restype = _ctypes.c_bool
    _k32.TerminateJobObject.argtypes = [_ctypes.c_void_p, _ctypes.c_uint]
    _k32.TerminateJobObject.restype = _ctypes.c_bool
    _k32.CloseHandle.argtypes = [_ctypes.c_void_p]
    _k32.CloseHandle.restype = _ctypes.c_bool

    _JOB_OBJECT_LIMIT_JOB_TIME = 0x00000004
    _JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 0x00000008
    _JOB_OBJECT_LIMIT_PROCESS_MEMORY = 0x00000100
    _JOB_OBJECT_LIMIT_JOB_MEMORY = 0x00000200
    _JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
    _JobObjectExtendedLimitInformation = 9

    class _WinJob:
        def __init__(self, memory_limit=None, process_limit=None, cpu_seconds=None):
            self.handle = None
            h = _k32.CreateJobObjectW(None, None)
            if not h:
                return
            info = _JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
            flags = _JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if process_limit:
                flags |= _JOB_OBJECT_LIMIT_ACTIVE_PROCESS
                info.BasicLimitInformation.ActiveProcessLimit = int(process_limit)
            if memory_limit:
                flags |= _JOB_OBJECT_LIMIT_PROCESS_MEMORY | _JOB_OBJECT_LIMIT_JOB_MEMORY
                info.ProcessMemoryLimit = int(memory_limit)
                info.JobMemoryLimit = int(memory_limit)
            if cpu_seconds:
                flags |= _JOB_OBJECT_LIMIT_JOB_TIME
                info.BasicLimitInformation.PerJobUserTimeLimit = int(cpu_seconds * 10_000_000)
            info.BasicLimitInformation.LimitFlags = flags
            if not _k32.SetInformationJobObject(
                    h, _JobObjectExtendedLimitInformation,
                    _ctypes.byref(info), _ctypes.sizeof(info)):
                _k32.CloseHandle(h)
                return
            self.handle = h

        def assign(self, process_handle):
            if not self.handle or not process_handle:
                return False
            try:
                return bool(_k32.AssignProcessToJobObject(
                    self.handle, _ctypes.c_void_p(int(process_handle))))
            except Exception:
                return False

        def peak_memory(self):
            if not self.handle:
                return 0
            info = _JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
            ret = _ctypes.c_uint32(0)
            if not _k32.QueryInformationJobObject(
                    self.handle, _JobObjectExtendedLimitInformation,
                    _ctypes.byref(info), _ctypes.sizeof(info), _ctypes.byref(ret)):
                return 0
            return int(info.PeakJobMemoryUsed or info.PeakProcessMemoryUsed or 0)

        def terminate(self):
            if self.handle:
                _k32.TerminateJobObject(self.handle, 1)

        def close(self):
            if self.handle:
                _k32.CloseHandle(self.handle)
                self.handle = None
else:
    _WinJob = None


def _minimal_env():
    env = {
        'PATH': os.environ.get('PATH', ''),
        'SystemRoot': os.environ.get('SystemRoot', r'C:\Windows'),
        'TEMP': tempfile.gettempdir(),
        'TMP': tempfile.gettempdir(),
        'LANG': 'C.UTF-8',
        'PYTHONIOENCODING': 'utf-8',
    }
    return {k: v for k, v in env.items() if v}


def _kill_tree(pid):
    try:
        if os.name == 'nt':
            subprocess.run(
                ['taskkill', '/F', '/T', '/PID', str(pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=CREATE_NO_WINDOW,
                timeout=5,
            )
        else:
            # 子进程以 setsid 启动，其 pgid 等于 pid，直接杀整个进程组
            try:
                os.killpg(pid, signal.SIGKILL)
            except Exception:
                try:
                    os.kill(pid, signal.SIGKILL)
                except Exception:
                    pass
    except Exception:
        pass


def _looks_like_memory_error(rc, err_text, peak, memory_limit):
    if not memory_limit:
        return False
    low = (err_text or '').lower()
    for kw in ('std::bad_alloc', 'bad_alloc', 'memoryerror', 'out of memory',
               'cannot allocate memory', 'not enough memory'):
        if kw in low:
            return True
    if os.name == 'nt':
        code = rc & 0xFFFFFFFF if isinstance(rc, int) else 0
        if code in (0xC0000017, 0xC000012D):  # STATUS_NO_MEMORY / COMMITMENT_LIMIT
            return True
    if peak and peak >= int(memory_limit * 0.95):
        return True
    return False


def _run_limited(cmd, stdin_data, timeout, cwd, memory_limit=None,
                 process_limit=None, cpu_seconds=None):
    stdin_path = os.path.join(cwd, '__stdin__.tmp')
    with open(stdin_path, 'wb') as f:
        f.write(stdin_data.encode('utf-8', errors='replace'))

    out_buf = bytearray()
    err_buf = bytearray()
    truncated = threading.Event()

    # Windows：先建 Job 再启动进程，启动后立刻绑定
    job = None
    if os.name == 'nt' and _WinJob is not None:
        job = _WinJob(memory_limit=memory_limit, process_limit=process_limit,
                      cpu_seconds=cpu_seconds)

    preexec = None
    if os.name != 'nt':
        preexec = _linux_preexec(memory_limit, cpu_seconds)

    try:
        with open(stdin_path, 'rb') as fin:
            p = subprocess.Popen(
                cmd,
                stdin=fin,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                cwd=cwd,
                env=_minimal_env(),
                creationflags=CREATE_NO_WINDOW,
                start_new_session=(os.name != 'nt'),
                preexec_fn=preexec,
            )
    except Exception:
        if job is not None and job.handle:
            job.close()
        try:
            os.remove(stdin_path)
        except OSError:
            pass
        raise

    job_assigned = False
    if job is not None and job.handle:
        job_assigned = job.assign(getattr(p, '_handle', None))

    def kill_child():
        if job is not None and job.handle:
            job.terminate()
        else:
            _kill_tree(p.pid)

    def pump(pipe, buf):
        try:
            while True:
                chunk = pipe.read(65536)
                if not chunk:
                    break
                room = MAX_OUTPUT_BYTES - len(buf)
                if room > 0:
                    buf += chunk[:room]
                if len(chunk) > max(room, 0):
                    truncated.set()
                    kill_child()
                    break
        except Exception:
            pass
        finally:
            try:
                pipe.close()
            except Exception:
                pass

    t_out = threading.Thread(target=pump, args=(p.stdout, out_buf), daemon=True)
    t_err = threading.Thread(target=pump, args=(p.stderr, err_buf), daemon=True)
    t_out.start()
    t_err.start()

    timed_out = False
    deadline = time.monotonic() + timeout
    try:
        while True:
            if p.poll() is not None:
                break
            if time.monotonic() >= deadline:
                timed_out = True
                kill_child()
                try:
                    p.wait(timeout=3)
                except Exception:
                    pass
                break
            time.sleep(0.02)
    finally:
        # 关闭 Job 句柄时 KILL_ON_JOB_CLOSE 会清掉残留子进程
        peak = job.peak_memory() if job is not None else 0
        if job is not None and job.handle:
            job.close()
        elif not timed_out:
            _kill_tree(p.pid)

    t_out.join(3)
    t_err.join(3)
    try:
        os.remove(stdin_path)
    except OSError:
        pass

    # 未绑定 Job 时内存限制没生效，内存错误只能看 stderr / 返回码
    effective_limit = memory_limit if (job is None or job_assigned) else None

    if truncated.is_set():
        raise OutputLimitExceeded()
    if timed_out:
        raise subprocess.TimeoutExpired(cmd, timeout)
    if p.returncode != 0 and _looks_like_memory_error(
            p.returncode, bytes(err_buf).decode('utf-8', errors='replace'),
            peak, effective_limit):
        raise MemoryLimitExceeded()

    return (
        p.returncode,
        bytes(out_buf).decode('utf-8', errors='replace'),
        bytes(err_buf).decode('utf-8', errors='replace'),
    )


def _linux_preexec(memory_limit, cpu_seconds):
    """Linux 兜底：用 rlimit 限制地址空间 / CPU 时间 / 文件大小。"""
    import resource

    def _apply():
        try:
            if memory_limit:
                resource.setrlimit(resource.RLIMIT_AS, (memory_limit, memory_limit))
            if cpu_seconds:
                sec = max(1, int(cpu_seconds))
                resource.setrlimit(resource.RLIMIT_CPU, (sec, sec + 1))
            resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024, 16 * 1024 * 1024))
            resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
        except Exception:
            pass

    return _apply


# ============================================================
# 8. 判题核心
# ============================================================
_GPP_STD_CACHE = {}


def _gpp_std_flag(path):
    """按编译器能力自动选择 -std：c++14 → c++11 → 不加。"""
    key = os.path.normcase(os.path.normpath(path or ''))
    if key in _GPP_STD_CACHE:
        return _GPP_STD_CACHE[key]
    flag = ''
    if path:
        for cand in ('-std=c++14', '-std=c++11'):
            if _gpp_supports_std(path, cand):
                flag = cand
                break
    _GPP_STD_CACHE[key] = flag
    return flag


def judge_submission(code, language, problem_dir, time_limit_ms=2000):
    time_limit_ms = clamp_time_limit(time_limit_ms)
    workdir = tempfile.mkdtemp(prefix='woj_judge_')
    try:
        language = (language or '').lower()

        # 先校验测试点，再编译，避免题目没有测试点时白编译一次
        tc_dir = os.path.join(problem_dir, 'testcases')
        if not os.path.isdir(tc_dir):
            return 'System Error', '该题目没有测试点'

        cases = []
        for fname in sorted(os.listdir(tc_dir)):
            if fname.endswith('.in'):
                base = fname[:-3]
                inp = os.path.join(tc_dir, fname)
                out = os.path.join(tc_dir, base + '.out')
                if os.path.isfile(out):
                    cases.append((inp, out))
        if not cases:
            return 'System Error', '该题目没有测试点'

        if language in ('cpp', 'c++'):
            if not GPP_PATH or not os.path.exists(GPP_PATH):
                return 'System Error', '未配置 g++'
            src = os.path.join(workdir, 'main.cpp')
            exe = os.path.join(workdir, 'main.exe' if os.name == 'nt' else 'main')
            with open(src, 'w', encoding='utf-8') as f:
                f.write(code)
            try:
                compile_cmd = [GPP_PATH, src, '-o', exe, '-O2']
                std_flag = _gpp_std_flag(GPP_PATH)
                if std_flag:
                    compile_cmd.append(std_flag)
                compile_cmd += ['-DONLINE_JUDGE', '-static-libstdc++', '-static-libgcc']
                rc, out, err = _run_limited(
                    compile_cmd,
                    '', 20, workdir,
                    process_limit=16,
                    cpu_seconds=20,
                )
            except OutputLimitExceeded:
                return 'Output Limit Exceeded', '编译输出超过限制'
            except subprocess.TimeoutExpired:
                return 'Compile Error', '编译超时'
            if rc != 0:
                return 'Compile Error', (err or out or '')[:2000]
            run_cmd = [exe]

        elif language in ('python', 'py'):
            if not PYTHON_PATH or not os.path.exists(PYTHON_PATH):
                return 'System Error', '未配置 Python'
            src = os.path.join(workdir, 'main.py')
            with open(src, 'w', encoding='utf-8') as f:
                f.write(code)
            run_cmd = [PYTHON_PATH, '-I', '-S', src]

        else:
            return 'System Error', f'暂不支持的语言: {language}'

        mem_limit = _sandbox_memory_limit()
        cpu_seconds = max(1.0, time_limit_ms / 1000.0 + 0.5)

        for idx, (inp, outp) in enumerate(cases, 1):
            with open(inp, 'r', encoding='utf-8', errors='replace') as f:
                stdin_data = f.read()
            with open(outp, 'r', encoding='utf-8', errors='replace') as f:
                expected = f.read()

            case_dir = tempfile.mkdtemp(prefix=f'case{idx}_', dir=workdir)
            try:
                try:
                    rc, out, err = _run_limited(
                        run_cmd, stdin_data, time_limit_ms / 1000.0, case_dir,
                        memory_limit=mem_limit,
                        process_limit=SANDBOX_PROCESS_LIMIT,
                        cpu_seconds=cpu_seconds,
                    )
                except OutputLimitExceeded:
                    return 'Output Limit Exceeded', f'测试点 {idx} 输出超过 1MB'
                except MemoryLimitExceeded:
                    return 'Memory Limit Exceeded', (
                        f'测试点 {idx} 超出内存限制（{mem_limit // 1048576} MB）'
                    )
                except subprocess.TimeoutExpired:
                    return 'Time Limit Exceeded', f'测试点 {idx} 超时'
            finally:
                shutil.rmtree(case_dir, ignore_errors=True)

            if rc != 0:
                return 'Runtime Error', (
                    f'测试点 {idx} 运行错误（返回码 {rc}）\n'
                    + (err or '')[:500]
                )

            if normalize_text(out) != normalize_text(expected):
                return 'Wrong Answer', f'测试点 {idx} 答案错误'

        return 'Accepted', f'通过 {len(cases)} 个测试点'

    except Exception as e:
        return 'System Error', str(e)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


# ============================================================
# 8.5 运行监控（仅标准库实现；安装 psutil 时自动优先使用）
# ============================================================
START_TIME = time.time()
CREATE_NO_WINDOW_FLAG = 0x08000000 if os.name == 'nt' else 0

try:
    import psutil as _psutil
except Exception:
    _psutil = None

MONITOR_GPU_TTL = 3.0
MONITOR_GPU_WIN_TTL = 4.0
MONITOR_GPU_FAIL_TTL = 30.0
PRESENCE_ONLINE_SECONDS = 90
PRESENCE_IDLE_SECONDS = 600
EVENT_LOG_MAX = 200
EVENTS_PAYLOAD_LIMIT = 60

PAGE_LABELS = {
    '/me': '站点首页',
    '/problems': '题库列表',
    '/submissions': '提交记录',
    '/tags': '标签列表',
    '/submit': '提交代码',
    '/users': '管理后台',
    '/admin/monitor': '管理后台 · 系统监控',
    '/settings': '管理后台 · 系统设置',
    '/admin/content': '管理后台 · 内容管理',
    '/trainings': '训练题单',
    '/contests': '比赛',
    '/discussions': '讨论区',
    '/articles': '文章广场',
    '/checkin': '主页 · 签到',
}

_PRESENCE = {}
_PRESENCE_LOCK = threading.Lock()
_EVENT_LOG = []
_EVENT_LOCK = threading.Lock()
_MONITOR_LOCK = threading.Lock()
_CPU_STATE = {'rows': None, 'ts': 0.0}
_NET_STATE = {'ts': 0.0, 'rx': 0, 'tx': 0}
_GPU_STATE = {'ts': 0.0, 'ttl': 0.0, 'data': None}
_HOST_CACHE = {}
_SUB_STATS = {'ts': 0.0, 'data': {}}


def push_event(kind, text, user=None, user_id=None, username=None):
    """记录一条管理员可见的动态，只保留最近 EVENT_LOG_MAX 条。"""
    if isinstance(user, dict):
        user_id = user.get('id', user_id)
        username = user.get('username', username)
    elif isinstance(user, str):
        username = user
    entry = {
        'type': kind,
        'text': text,
        'userId': user_id,
        'username': username or '',
        'ts': time.time(),
    }
    with _EVENT_LOCK:
        _EVENT_LOG.append(entry)
        if len(_EVENT_LOG) > EVENT_LOG_MAX:
            del _EVENT_LOG[:len(_EVENT_LOG) - EVENT_LOG_MAX]


def touch_presence(user, page=None, ip=None):
    """记录/刷新用户在线的最后活动时间，用于在线状态统计。"""
    if not isinstance(user, dict) or user.get('id') is None:
        return
    now = time.time()
    uid = user['id']
    with _PRESENCE_LOCK:
        entry = _PRESENCE.get(uid) or {}
        entry['lastSeen'] = now
        entry['username'] = user.get('username', entry.get('username', ''))
        if ip:
            entry['ip'] = ip
        if page:
            entry['page'] = page
        entry.setdefault('ip', '')
        entry.setdefault('page', '')
        _PRESENCE[uid] = entry
        if len(_PRESENCE) > 2000:
            for k in [k for k, v in _PRESENCE.items()
                      if now - v.get('lastSeen', 0) > 24 * 3600]:
                _PRESENCE.pop(k, None)


def clear_presence(user_id):
    if user_id is None:
        return
    with _PRESENCE_LOCK:
        _PRESENCE.pop(user_id, None)


# -------- 静态主机信息 --------
def _read_os_pretty_name():
    try:
        with open('/etc/os-release', 'r', encoding='utf-8', errors='ignore') as f:
            for line in f:
                if line.startswith('PRETTY_NAME='):
                    return line.split('=', 1)[1].strip().strip('"')
    except OSError:
        pass
    return ''


def _read_cpu_model():
    try:
        with open('/proc/cpuinfo', 'r', encoding='utf-8', errors='ignore') as f:
            for line in f:
                if line.lower().startswith('model name'):
                    return line.split(':', 1)[1].strip()
                if line.strip():
                    continue
    except OSError:
        pass
    if os.name == 'nt':
        try:
            import winreg
            key = winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE,
                r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            )
            return str(winreg.QueryValueEx(key, "ProcessorNameString")[0]).strip()
        except Exception:
            pass
    try:
        return platform.processor() or ''
    except Exception:
        return ''


def _host_info():
    if _HOST_CACHE:
        return _HOST_CACHE
    os_name = _read_os_pretty_name() or (platform.system() or 'Unknown')
    if not _read_os_pretty_name() and platform.release():
        os_name = f"{platform.system()} {platform.release()}"
    _HOST_CACHE.update({
        'hostname': socket.gethostname(),
        'os': os_name,
        'kernel': platform.release() or platform.version() or '',
        'cpuModel': _read_cpu_model() or '',
        'cores': os.cpu_count() or 0,
        'python': platform.python_version(),
    })
    return _HOST_CACHE


# -------- CPU 采样 --------
def _delta_pct(prev, cur):
    idle_d = cur[0] - prev[0]
    total_d = cur[1] - prev[1]
    if total_d <= 0:
        return None
    return max(0.0, min(100.0, (1.0 - idle_d / total_d) * 100.0))


def _psutil_cpu_rows():
    if _psutil is None:
        return None
    try:
        per = _psutil.cpu_times(percpu=True)
    except Exception:
        return None
    if not per:
        return None
    rows = []
    for t in per:
        idle = float(getattr(t, 'idle', 0.0) or 0.0) + float(getattr(t, 'iowait', 0.0) or 0.0)
        total = idle \
            + float(getattr(t, 'user', 0.0) or 0.0) \
            + float(getattr(t, 'nice', 0.0) or 0.0) \
            + float(getattr(t, 'system', 0.0) or 0.0) \
            + float(getattr(t, 'irq', 0.0) or 0.0) \
            + float(getattr(t, 'softirq', 0.0) or 0.0) \
            + float(getattr(t, 'steal', 0.0) or 0.0)
        rows.append((idle, total))
    return rows or None


def _proc_cpu_rows():
    try:
        with open('/proc/stat', 'r', encoding='ascii', errors='ignore') as f:
            lines = f.read().splitlines()
    except OSError:
        return None
    rows = []
    for line in lines:
        if not line.startswith('cpu'):
            continue
        parts = line.split()
        if len(parts) < 5:
            continue
        suffix = parts[0][3:]
        if not suffix.isdigit():
            continue  # 跳过汇总行 cpu
        vals = []
        for x in parts[1:9]:
            try:
                vals.append(float(x))
            except ValueError:
                vals.append(0.0)
        while len(vals) < 8:
            vals.append(0.0)
        idle = vals[3] + vals[4]
        rows.append((idle, sum(vals)))
    return rows or None


def _win_cpu_row():
    if os.name != 'nt':
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class FILETIME(ctypes.Structure):
            _fields_ = [('dwLowDateTime', wintypes.DWORD),
                        ('dwHighDateTime', wintypes.DWORD)]

        idle, kernel, user = FILETIME(), FILETIME(), FILETIME()
        ok = ctypes.windll.kernel32.GetSystemTimes(
            ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user))
        if not ok:
            return None

        def to_int(ft):
            return (ft.dwHighDateTime << 32) | ft.dwLowDateTime

        return (to_int(idle), to_int(kernel) + to_int(user))
    except Exception:
        return None


def _cpu_snapshot():
    rows = _psutil_cpu_rows()
    if rows:
        return rows, True
    rows = _proc_cpu_rows()
    if rows:
        return rows, True
    row = _win_cpu_row()
    if row:
        return [row], False
    return None, False


def _sample_cpu():
    rows, per_core_ok = _cpu_snapshot()
    count = os.cpu_count() or 0
    if not rows:
        return {'percent': None, 'cores': [], 'count': count, 'perCore': False}

    prev = _CPU_STATE.get('rows')
    prev_ts = _CPU_STATE.get('ts', 0.0)
    now = time.time()
    if prev is None or len(prev) != len(rows) or now - prev_ts > 60:
        time.sleep(0.2)
        rows2, ok2 = _cpu_snapshot()
        if rows2:
            prev, rows = rows, rows2
            per_core_ok = per_core_ok and ok2
        else:
            prev = rows

    _CPU_STATE['rows'] = rows
    _CPU_STATE['ts'] = time.time()

    overall = _delta_pct(
        (sum(r[0] for r in prev), sum(r[1] for r in prev)),
        (sum(r[0] for r in rows), sum(r[1] for r in rows)),
    )
    cores = []
    if per_core_ok and len(prev) == len(rows):
        for a, b in zip(prev, rows):
            v = _delta_pct(a, b)
            if v is not None:
                cores.append(round(v, 1))

    return {
        'percent': round(overall, 1) if overall is not None else 0.0,
        'cores': cores,
        'count': len(cores) or count,
        'perCore': bool(cores),
    }


# -------- 内存 / 磁盘 / 网络 --------
def _win_memory():
    if os.name != 'nt':
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class MEMORYSTATUSEX(ctypes.Structure):
            _fields_ = [
                ('dwLength', wintypes.DWORD),
                ('dwMemoryLoad', wintypes.DWORD),
                ('ullTotalPhys', ctypes.c_ulonglong),
                ('ullAvailPhys', ctypes.c_ulonglong),
                ('ullTotalPageFile', ctypes.c_ulonglong),
                ('ullAvailPageFile', ctypes.c_ulonglong),
                ('ullTotalVirtual', ctypes.c_ulonglong),
                ('ullAvailVirtual', ctypes.c_ulonglong),
                ('ullAvailExtendedVirtual', ctypes.c_ulonglong),
            ]

        st = MEMORYSTATUSEX()
        st.dwLength = ctypes.sizeof(st)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
            return None
        total = int(st.ullTotalPhys)
        avail = int(st.ullAvailPhys)
        used = max(0, total - avail)
        swap_total = max(0, int(st.ullTotalPageFile) - total)
        swap_used = max(0, swap_total - max(0, int(st.ullAvailPageFile) - avail))
        return {
            'total': total,
            'used': used,
            'available': avail,
            'percent': round(used / total * 100, 1) if total else 0.0,
            'swapTotal': swap_total,
            'swapUsed': swap_used,
        }
    except Exception:
        return None


def _sample_memory():
    if _psutil is not None:
        try:
            vm = _psutil.virtual_memory()
            sw = _psutil.swap_memory()
            return {
                'total': int(vm.total),
                'used': int(vm.total - vm.available),
                'available': int(vm.available),
                'percent': round(float(vm.percent), 1),
                'swapTotal': int(sw.total),
                'swapUsed': int(sw.used),
            }
        except Exception:
            pass

    info = {}
    try:
        with open('/proc/meminfo', 'r', encoding='ascii', errors='ignore') as f:
            for line in f:
                key, _, rest = line.partition(':')
                parts = rest.strip().split()
                if parts:
                    info[key.strip()] = int(parts[0]) * 1024
    except OSError:
        pass
    total = info.get('MemTotal', 0)
    if total:
        avail = info.get('MemAvailable', info.get('MemFree', 0))
        used = max(0, total - avail)
        swap_total = info.get('SwapTotal', 0)
        swap_free = info.get('SwapFree', 0)
        return {
            'total': total,
            'used': used,
            'available': avail,
            'percent': round(used / total * 100, 1),
            'swapTotal': swap_total,
            'swapUsed': max(0, swap_total - swap_free),
        }

    win = _win_memory()
    if win:
        return win
    return {'total': 0, 'used': 0, 'available': 0, 'percent': 0.0,
            'swapTotal': 0, 'swapUsed': 0}


def _sample_disk():
    try:
        usage = shutil.disk_usage(ROOT_DIR)
        return {
            'path': ROOT_DIR,
            'total': int(usage.total),
            'used': int(usage.used),
            'free': int(usage.free),
            'percent': round(usage.used / usage.total * 100, 1) if usage.total else 0.0,
        }
    except Exception:
        return {'path': ROOT_DIR, 'total': 0, 'used': 0, 'free': 0, 'percent': 0.0}


def _net_rate_bytes(now, rx, tx):
    prev_ts = _NET_STATE.get('ts', 0.0)
    dt = now - prev_ts
    if prev_ts and 0 < dt <= 60:
        rx_rate = max(0.0, (rx - _NET_STATE['rx']) / dt)
        tx_rate = max(0.0, (tx - _NET_STATE['tx']) / dt)
    else:
        rx_rate = tx_rate = 0.0
    _NET_STATE.update({'ts': now, 'rx': rx, 'tx': tx})
    return {
        'rxRateKB': round(rx_rate / 1024.0, 1),
        'txRateKB': round(tx_rate / 1024.0, 1),
        'rxTotal': rx,
        'txTotal': tx,
    }


def _sample_network():
    now = time.time()
    if _psutil is not None:
        try:
            io = _psutil.net_io_counters()
            if io is not None:
                return _net_rate_bytes(now, int(io.bytes_recv), int(io.bytes_sent))
        except Exception:
            pass

    rx = tx = None
    try:
        with open('/proc/net/dev', 'r', encoding='ascii', errors='ignore') as f:
            lines = f.readlines()[2:]
        rx = tx = 0
        for line in lines:
            if ':' not in line:
                continue
            name, _, rest = line.partition(':')
            if name.strip() == 'lo':
                continue
            cols = rest.split()
            if len(cols) < 9:
                continue
            rx += int(cols[0])
            tx += int(cols[8])
    except OSError:
        rx = tx = None
    except ValueError:
        rx = tx = None

    if rx is None:
        return {'rxRateKB': 0.0, 'txRateKB': 0.0, 'rxTotal': 0, 'txTotal': 0}
    return _net_rate_bytes(now, rx, tx)


# -------- GPU（nvidia-smi，可选） --------
def _to_float(v):
    try:
        return float(str(v).strip())
    except Exception:
        return None


def _to_int(v, default):
    try:
        return int(str(v).strip())
    except Exception:
        return default


def _query_nvidia_smi():
    exe = shutil.which('nvidia-smi')
    if not exe and os.name == 'nt':
        for cand in (
            r'C:\Windows\System32\nvidia-smi.exe',
            r'C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe',
        ):
            if os.path.exists(cand):
                exe = cand
                break
    if not exe:
        return None

    cmd = [
        exe,
        '--query-gpu=index,name,utilization.gpu,memory.used,memory.total,'
        'temperature.gpu,power.draw',
        '--format=csv,noheader,nounits',
    ]
    try:
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=3,
            creationflags=CREATE_NO_WINDOW_FLAG,
        )
    except Exception:
        return None
    if proc.returncode != 0:
        return None

    text = (proc.stdout or b'').decode('utf-8', errors='replace')
    gpus = []
    for line in text.splitlines():
        cols = [c.strip() for c in line.split(',')]
        if len(cols) < 7:
            continue
        gpus.append({
            'index': _to_int(cols[0], len(gpus)),
            'name': cols[1],
            'vendor': 'nvidia',
            'source': 'nvidia-smi',
            'util': _to_float(cols[2]),
            'memUsedMB': _to_float(cols[3]),
            'memTotalMB': _to_float(cols[4]),
            'temp': _to_float(cols[5]),
            'power': _to_float(cols[6]),
        })
    return gpus or None


def _as_list(value):
    """PowerShell 的 ConvertTo-Json 会把单元素数组序列化成对象，这里统一成列表。"""
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        return [value]
    return []


def _gpu_vendor(name):
    low = str(name or '').lower()
    if 'nvidia' in low or 'geforce' in low or 'quadro' in low or 'tesla' in low:
        return 'nvidia'
    if 'amd' in low or 'radeon' in low or 'ati ' in low:
        return 'amd'
    if 'intel' in low:
        return 'intel'
    return 'unknown'


def _gpu_name_norm(text):
    s = str(text or '').lower()
    for token in ('(tm)', '(r)', '(c)'):
        s = s.replace(token, ' ')
    s = re.sub(r'[^a-z0-9]+', ' ', s)
    return ' '.join(s.split())


_GPU_SKIP_WORDS = ('microsoft basic', 'remote display', 'virtual', 'parsec', 'indirect display', 'mirror driver')
_WIN_GPU_CLASS_KEY = r'SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'


def _is_virtual_gpu(name):
    low = str(name or '').lower()
    return any(w in low for w in _GPU_SKIP_WORDS)


def _powershell_exe():
    exe = shutil.which('powershell')
    if not exe and os.name == 'nt':
        for cand in (
            r'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe',
            r'C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe',
        ):
            if os.path.exists(cand):
                exe = cand
                break
    return exe


def _run_powershell(script, timeout=15):
    """用 -EncodedCommand 执行 PowerShell，避免参数转义 / 中文编码问题。

    返回 (stdout, error)；失败时 stdout 为 None。
    """
    exe = _powershell_exe()
    if not exe:
        return None, '未找到 powershell.exe'
    try:
        encoded = base64.b64encode(script.encode('utf-16-le')).decode('ascii')
        proc = subprocess.run(
            [exe, '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
            creationflags=CREATE_NO_WINDOW_FLAG,
        )
    except subprocess.TimeoutExpired:
        return None, 'PowerShell 查询超时（>%s 秒）' % timeout
    except Exception as e:
        return None, 'PowerShell 启动失败: %s' % e
    out = (proc.stdout or b'').decode('utf-8-sig', errors='replace').strip()
    err = (proc.stderr or b'').decode('utf-8-sig', errors='replace').strip()
    if proc.returncode != 0 or not out:
        return None, err or ('PowerShell 退出码 %s' % proc.returncode)
    return out, ''


def _reg_to_int(raw):
    if raw is None:
        return 0
    if isinstance(raw, bool):
        return 0
    if isinstance(raw, int):
        return raw if raw > 0 else 0
    if isinstance(raw, (bytes, bytearray)):
        for size in (8, 4):
            if len(raw) >= size:
                try:
                    return max(0, int.from_bytes(raw[:size], 'little'))
                except Exception:
                    return 0
        return 0
    try:
        return max(0, int(float(str(raw).strip())))
    except Exception:
        return 0


def _enum_windows_gpu_registry():
    """直接从注册表枚举显示适配器，不启动 PowerShell，作为兜底与显存来源。"""
    try:
        import winreg
    except Exception:
        return []
    try:
        root = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, _WIN_GPU_CLASS_KEY)
    except OSError:
        return []
    found = []
    try:
        idx = 0
        while True:
            try:
                sub = winreg.EnumKey(root, idx)
            except OSError:
                break
            idx += 1
            if not re.match(r'^\d{4}$', sub):
                continue
            try:
                key = winreg.OpenKey(root, sub)
            except OSError:
                continue
            try:
                def _read(key=key, val_name=''):
                    try:
                        val, _ = winreg.QueryValueEx(key, val_name)
                        return val
                    except OSError:
                        return None

                desc = _read(val_name='DriverDesc')
                if not desc or _is_virtual_gpu(desc):
                    continue
                vram = _reg_to_int(_read(val_name='HardwareInformation.qwMemorySize'))
                if not vram:
                    vram = _reg_to_int(_read(val_name='HardwareInformation.MemorySize'))
                found.append({'name': str(desc).strip(), 'vram': vram})
            finally:
                try:
                    winreg.CloseKey(key)
                except Exception:
                    pass
    finally:
        try:
            winreg.CloseKey(root)
        except Exception:
            pass

    dedup = {}
    for a in found:
        norm = _gpu_name_norm(a['name'])
        if not norm:
            continue
        prev = dedup.get(norm)
        if not prev or a['vram'] > prev['vram']:
            dedup[norm] = a
    return list(dedup.values())


_WIN_GPU_PS = (
    "$ErrorActionPreference='SilentlyContinue';"
    "$ProgressPreference='SilentlyContinue';"
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
    "$a=@(Get-CimInstance Win32_VideoController | ForEach-Object {"
    " [pscustomobject]@{name=$_.Name;ram=$_.AdapterRAM;driver=$_.DriverVersion} });"
    "$e=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | ForEach-Object {"
    " [pscustomobject]@{name=$_.Name;util=$_.UtilizationPercentage} });"
    "$m=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | ForEach-Object {"
    " [pscustomobject]@{name=$_.Name;dedicated=$_.DedicatedUsage} });"
    "$r=@(Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'"
    " | Where-Object { $_.PSChildName -match '^[0-9]{4}$' } | ForEach-Object {"
    " $p=Get-ItemProperty $_.PSPath;"
    " [pscustomobject]@{desc=$p.DriverDesc;vram=$p.'HardwareInformation.qwMemorySize'} });"
    "[pscustomobject]@{adapters=$a;engines=$e;memory=$m;regs=$r}"
    " | ConvertTo-Json -Compress -Depth 4"
)


def _query_gpu_windows(timeout=15):
    """Windows：注册表枚举型号（快且稳）+ PowerShell/CIM 读取占用。

    拆成两步的好处：即使性能计数器 CIM 查询超时或不可用，
    显卡型号 / 显存容量仍能通过注册表识别出来，不会整块显示“未检测到 GPU”。
    """
    reg_adapters = _enum_windows_gpu_registry()
    info = {}
    text, err = _run_powershell(_WIN_GPU_PS, timeout=timeout)
    if text:
        try:
            parsed = json.loads(text)
            if isinstance(parsed, dict):
                info = parsed
        except Exception:
            err = 'GPU 查询结果解析失败'
    gpus = _parse_windows_gpu(info, reg_adapters=reg_adapters)
    return gpus, err


def _parse_windows_gpu(info, reg_adapters=None):
    if not isinstance(info, dict):
        info = {}

    # ---------- 显卡列表 ----------
    ps_adapters = [
        a for a in _as_list(info.get('adapters'))
        if isinstance(a, dict) and a.get('name') and not _is_virtual_gpu(a.get('name'))
    ]
    rows = []
    ps_names = set()
    for a in ps_adapters:
        name = str(a.get('name')).strip()
        ps_names.add(_gpu_name_norm(name))
        try:
            ram = int(float(a.get('ram') or 0))
        except Exception:
            ram = 0
        # AdapterRAM 是 32 位，超过 4 GB 会溢出，溢出值不可信
        ram = ram if 0 < ram < 0xFFF00000 else 0
        rows.append({'name': name, 'vram': ram})
    if not rows:
        for a in (reg_adapters or []):
            if isinstance(a, dict) and a.get('name') and not _is_virtual_gpu(a.get('name')):
                rows.append({'name': str(a['name']).strip(), 'vram': _reg_to_int(a.get('vram'))})
    else:
        # 合并注册表里存在但 CIM 没返回的显卡
        for a in (reg_adapters or []):
            if not isinstance(a, dict) or not a.get('name'):
                continue
            norm = _gpu_name_norm(a['name'])
            if norm and norm not in ps_names:
                ps_names.add(norm)
                rows.append({'name': str(a['name']).strip(), 'vram': _reg_to_int(a.get('vram'))})

    if not rows:
        return None

    # 注册表显存容量（字节），按显卡描述建立索引
    reg_vram = {}
    for r in _as_list(info.get('regs')):
        if not isinstance(r, dict):
            continue
        desc = _gpu_name_norm(r.get('desc'))
        vram = _reg_to_int(r.get('vram'))
        if desc and vram > 0:
            reg_vram[desc] = max(reg_vram.get(desc, 0), vram)
    for a in (reg_adapters or []):
        if not isinstance(a, dict):
            continue
        desc = _gpu_name_norm(a.get('name'))
        vram = _reg_to_int(a.get('vram'))
        if desc and vram > 0:
            reg_vram[desc] = max(reg_vram.get(desc, 0), vram)

    def match_vram(adapter_name):
        n = _gpu_name_norm(adapter_name)
        if not n:
            return 0
        for desc, vram in reg_vram.items():
            if desc in n or n in desc:
                return vram
        tokens = set(n.split())
        best, best_score = 0, 0.0
        for desc, vram in reg_vram.items():
            d = set(desc.split())
            if not d:
                continue
            score = len(tokens & d) / float(len(d))
            if score > best_score:
                best, best_score = vram, score
        return best if best_score >= 0.6 else 0

    for row in rows:
        from_reg = match_vram(row['name'])
        if from_reg:
            row['vram'] = max(row['vram'], from_reg)
        row['vendor'] = _gpu_vendor(row['name'])

    # 主显卡：优先非 Intel 独显，其次显存最大
    discrete = [r for r in rows if r['vendor'] != 'intel']
    primary = max(discrete or rows, key=lambda r: r['vram'])
    rows.sort(key=lambda r: (r is not primary, -(r['vram'] or 0)))

    # ---------- 利用率：按引擎类型汇总所有进程，取最高引擎类型 ----------
    per_type = {}
    for e in _as_list(info.get('engines')):
        if not isinstance(e, dict):
            continue
        m = re.search(r'engtype_(\w+)', str(e.get('name') or ''), re.I)
        kind = m.group(1) if m else 'all'
        try:
            val = float(e.get('util') or 0)
        except Exception:
            val = 0.0
        if val > 0:
            per_type[kind] = per_type.get(kind, 0.0) + val
    util = None
    if per_type:
        util = round(min(100.0, max(per_type.values())), 1)

    # ---------- 显存占用：DedicatedUsage 之和 ----------
    used_bytes = 0.0
    has_mem = False
    for e in _as_list(info.get('memory')):
        if not isinstance(e, dict):
            continue
        has_mem = True
        try:
            used_bytes += float(e.get('dedicated') or 0)
        except Exception:
            pass

    total_mb = round(primary['vram'] / 1048576.0) if primary['vram'] else None
    used_mb = round(used_bytes / 1048576.0, 1) if has_mem else None
    if used_mb is not None and total_mb:
        used_mb = min(used_mb, float(total_mb))

    result = []
    for i, row in enumerate(rows):
        is_primary = row is primary
        result.append({
            'index': i,
            'name': row['name'],
            'vendor': row['vendor'],
            'source': 'windows-cim',
            'util': util if is_primary else None,
            'memUsedMB': used_mb if is_primary else None,
            'memTotalMB': round(row['vram'] / 1048576.0) if row['vram'] else None,
            'temp': None,
            'power': None,
        })
    return result


def _read_sysfs(path):
    try:
        with open(path, 'r', encoding='ascii', errors='replace') as f:
            return f.read().strip()
    except Exception:
        return None


def _query_gpu_sysfs(root='/sys/class/drm'):
    """Linux：从 /sys/class/drm 读取 GPU（AMD amdgpu 有 gpu_busy_percent 与显存计数）。"""
    try:
        names = sorted(os.listdir(root))
    except OSError:
        return None
    gpus = []
    for name in names:
        if not re.match(r'^card\d+$', name):
            continue
        dev = os.path.join(root, name, 'device')
        busy = _read_sysfs(os.path.join(dev, 'gpu_busy_percent'))
        total = _read_sysfs(os.path.join(dev, 'mem_info_vram_total'))
        used = _read_sysfs(os.path.join(dev, 'mem_info_vram_used'))
        if busy is None and total is None:
            continue
        total_b = _to_int(total, 0) if total else 0
        used_b = _to_int(used, 0) if used else 0
        temp = None
        power = None
        hwmon_root = os.path.join(dev, 'hwmon')
        try:
            for hw in sorted(os.listdir(hwmon_root)):
                t = _read_sysfs(os.path.join(hwmon_root, hw, 'temp1_input'))
                if t is not None and temp is None:
                    temp = round(_to_int(t, 0) / 1000.0, 1)
                p = _read_sysfs(os.path.join(hwmon_root, hw, 'power1_average'))
                if p is not None and power is None:
                    power = round(_to_int(p, 0) / 1000000.0, 1)
        except OSError:
            pass
        product = _read_sysfs(os.path.join(dev, 'product_name'))
        vendor_id = (_read_sysfs(os.path.join(dev, 'vendor')) or '').lower()
        if product:
            label = product
            vendor = _gpu_vendor(label)
        else:
            label = ('AMD Radeon GPU (' + name + ')') if vendor_id == '0x1002' else ('GPU (' + name + ')')
            vendor = 'amd' if vendor_id == '0x1002' else 'unknown'
        gpus.append({
            'index': len(gpus),
            'name': label,
            'vendor': vendor,
            'source': 'sysfs',
            'util': _to_float(busy),
            'memUsedMB': round(used_b / 1048576.0, 1) if total_b else None,
            'memTotalMB': round(total_b / 1048576.0) if total_b else None,
            'temp': temp,
            'power': power,
        })
    return gpus or None


def _query_gpus():
    """按可用性依次尝试：nvidia-smi → Windows 注册表/CIM → Linux sysfs。"""
    gpus = _query_nvidia_smi()
    if gpus:
        return gpus
    if os.name == 'nt':
        win, _err = _query_gpu_windows()
        if win:
            return win
    else:
        sysfs = _query_gpu_sysfs()
        if sysfs:
            return sysfs
    return None


def _sample_gpu(now):
    if now - _GPU_STATE.get('ts', 0.0) < _GPU_STATE.get('ttl', 0.0):
        return _GPU_STATE.get('data')
    data = _query_gpus()
    ttl = MONITOR_GPU_FAIL_TTL
    if data:
        ttl = MONITOR_GPU_TTL
        first = data[0] if isinstance(data[0], dict) else {}
        if first.get('source') == 'windows-cim':
            # PowerShell 启动有开销，降低刷新频率
            ttl = MONITOR_GPU_WIN_TTL
    _GPU_STATE.update({'ts': now, 'data': data, 'ttl': ttl})
    return data


def _system_uptime(now):
    if _psutil is not None:
        try:
            return round(now - _psutil.boot_time(), 1)
        except Exception:
            pass
    try:
        with open('/proc/uptime', 'r', encoding='ascii') as f:
            return round(float(f.read().split()[0]), 1)
    except Exception:
        pass
    if os.name == 'nt':
        try:
            import ctypes
            return round(ctypes.windll.kernel32.GetTickCount64() / 1000.0, 1)
        except Exception:
            pass
    return round(now - START_TIME, 1)


# -------- 判题统计（按提交记录汇总，带 15 秒缓存） --------
def _submission_stats():
    now = time.time()
    if now - _SUB_STATS.get('ts', 0.0) < 15 and _SUB_STATS.get('data') is not None:
        return _SUB_STATS['data']

    subs = load_json(SUBMISSIONS_FILE, [])
    if not isinstance(subs, list):
        subs = []
    today = datetime.date.today().isoformat()
    per_user = {}
    for s in subs:
        if not isinstance(s, dict):
            continue
        uid = s.get('userId')
        if uid is None:
            continue
        bucket = per_user.setdefault(uid, {'todaySubs': 0, 'accepted': set()})
        if str(s.get('createdAt', '')).startswith(today):
            bucket['todaySubs'] += 1
        if s.get('status') == 'Accepted':
            bucket['accepted'].add(str(s.get('problemId')))
    data = {
        uid: {'todaySubs': v['todaySubs'], 'solved': len(v['accepted'])}
        for uid, v in per_user.items()
    }
    _SUB_STATS.update({'ts': now, 'data': data})
    return data


def invalidate_submission_stats():
    """提交记录变化后立刻失效缓存，避免管理员看到的统计滞后。"""
    _SUB_STATS['ts'] = 0.0


# -------- 汇总 --------
def _collect_system(now):
    host = _host_info()
    cpu = _sample_cpu()
    try:
        load = [round(x, 2) for x in os.getloadavg()]
    except Exception:
        load = None
    return {
        'hostname': host.get('hostname', ''),
        'os': host.get('os', ''),
        'kernel': host.get('kernel', ''),
        'cpuModel': host.get('cpuModel', ''),
        'python': host.get('python', ''),
        'pid': os.getpid(),
        'threads': threading.active_count(),
        'startedAt': START_TIME,
        'uptime': _system_uptime(now),
        'processUptime': round(now - START_TIME, 1),
        'cpu': cpu,
        'load': load,
        'memory': _sample_memory(),
        'disk': _sample_disk(),
        'network': _sample_network(),
        'gpu': _sample_gpu(now),
    }


def build_monitor_payload():
    """组装 /admin/monitor 的返回内容：服务器指标 + 判题队列 + 在线状态 + 动态。"""
    now = time.time()
    with _MONITOR_LOCK:
        system = _collect_system(now)

    stats = _submission_stats()
    users = load_json(USERS_FILE, [])
    if not isinstance(users, list):
        users = []
    with _PRESENCE_LOCK:
        presence = {k: dict(v) for k, v in _PRESENCE.items()}
    with _EVENT_LOCK:
        events = list(_EVENT_LOG)[-EVENTS_PAYLOAD_LIMIT:]

    counts = {'online': 0, 'idle': 0, 'offline': 0}
    online_users = []
    known_ids = set()
    for u in users:
        if not isinstance(u, dict):
            continue
        uid = u.get('id')
        known_ids.add(uid)
        p = presence.get(uid)
        if u.get('isBanned'):
            state_name = 'offline'
        elif p:
            age = now - p.get('lastSeen', 0)
            if age <= PRESENCE_ONLINE_SECONDS:
                state_name = 'online'
            elif age <= PRESENCE_IDLE_SECONDS:
                state_name = 'idle'
            else:
                state_name = 'offline'
        else:
            state_name = 'offline'
        counts[state_name] += 1
        st = stats.get(uid) or {}
        online_users.append({
            'id': uid,
            'username': u.get('username', ''),
            'state': state_name,
            'ip': (p or {}).get('ip', '') if state_name != 'offline' else '',
            'page': (p or {}).get('page', '') if state_name != 'offline' else '',
            'lastSeen': (p or {}).get('lastSeen'),
            'todaySubs': st.get('todaySubs', 0),
            'solved': st.get('solved', 0),
        })

    return {
        'ts': now,
        'server': system,
        'judge': JUDGE_QUEUE.snapshot(),
        'online': {'counts': counts, 'users': online_users},
        'events': events,
        'submissions': {
            'today': sum((v.get('todaySubs', 0) for v in stats.values()), 0),
        },
    }


# 判题状态到动态类型的映射，供事件流着色
JUDGE_STATUS_EVENTS = {
    'Accepted': 'accept',
    'Wrong Answer': 'wrong',
    'Time Limit Exceeded': 'tle',
    'Compile Error': 'wrong',
    'Runtime Error': 'wrong',
    'Output Limit Exceeded': 'wrong',
    'Memory Limit Exceeded': 'wrong',
    'System Error': 'system',
}


# ============================================================
# 9. HTTP 服务器
# ============================================================
class LimitedThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, server_address, request_handler_class,
                 max_threads=MAX_CONCURRENT_REQUESTS):
        super().__init__(server_address, request_handler_class)
        self._semaphore = threading.BoundedSemaphore(max_threads)

    def process_request(self, request, client_address):
        self._semaphore.acquire()
        try:
            super().process_request(request, client_address)
        except Exception:
            self._semaphore.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._semaphore.release()

    # 判题是长耗时操作：判题期间先让出请求并发槽位，
    # 避免少量判题请求占满线程池、导致其他接口一起卡住。
    def release_request_slot(self):
        try:
            self._semaphore.release()
        except ValueError:
            pass

    def acquire_request_slot(self):
        self._semaphore.acquire()


class Handler(BaseHTTPRequestHandler):

    timeout = REQUEST_TIMEOUT_SECONDS
    _resp_started = False

    def log_message(self, fmt, *args):
        pass

    # -------- Cookie --------
    def _set_cookie_header(self, token, max_age):
        cookie = SimpleCookie()
        cookie[COOKIE_NAME] = token or ''
        morsel = cookie[COOKIE_NAME]
        morsel['path'] = '/'
        morsel['httponly'] = True
        morsel['samesite'] = 'Lax'
        morsel['max-age'] = str(max_age)
        return morsel.OutputString()

    def _read_cookie_token(self):
        raw = self.headers.get('Cookie', '')
        if not raw:
            return None
        try:
            c = SimpleCookie()
            c.load(raw)
            if COOKIE_NAME in c:
                return c[COOKIE_NAME].value
        except Exception:
            pass
        return None

    def _origin_ok(self):
        origin = self.headers.get('Origin')
        if not origin:
            return True
        host = self.headers.get('Host', '')
        try:
            parsed = urllib.parse.urlparse(origin)
            return parsed.netloc == host
        except Exception:
            return False

    # -------- 响应 --------
    def _send_json(self, code, obj, set_cookie=None):
        data = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self._resp_started = True
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        if set_cookie:
            self.send_header('Set-Cookie', set_cookie)
        self.end_headers()
        self.wfile.write(data)

    def _send_error_json(self, code, msg):
        self._send_json(code, {'error': msg})

    def _safe_500(self):
        """兜底：处理器抛未捕获异常时，尽量回一个 JSON 500（已开始响应则跳过）。"""
        if getattr(self, '_resp_started', False):
            return
        try:
            self._send_error_json(500, '服务器内部错误')
        except Exception:
            pass

    def _serve_static(self, rel_path):
        rel_path = rel_path.replace('\\', '/').lstrip('/')

        if '..' in rel_path.split('/'):
            return self._send_error_json(403, 'Forbidden')

        allowed = (
            rel_path in STATIC_ALLOWED_FILES
            or any(rel_path.startswith(d) for d in STATIC_ALLOWED_DIRS)
        )
        if not allowed:
            return self._send_error_json(404, 'Not Found')

        base = os.path.realpath(ROOT_DIR) + os.sep
        full = os.path.realpath(os.path.join(ROOT_DIR, rel_path))
        if not os.path.normcase(full).startswith(os.path.normcase(base)):
            return self._send_error_json(403, 'Forbidden')
        if not os.path.isfile(full):
            return self._send_error_json(404, 'Not Found')

        ext = os.path.splitext(full)[1].lower()
        mime = {
            '.html': 'text/html; charset=utf-8',
            '.css': 'text/css; charset=utf-8',
            '.js': 'application/javascript; charset=utf-8',
            '.json': 'application/json; charset=utf-8',
            '.svg': 'image/svg+xml',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.gif': 'image/gif',
            '.ico': 'image/x-icon',
        }.get(ext, 'application/octet-stream')
        try:
            with open(full, 'rb') as f:
                data = f.read()
        except Exception as e:
            return self._send_error_json(500, str(e))
        self._resp_started = True
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _client_ip(self):
        try:
            return self.client_address[0] if self.client_address else ''
        except Exception:
            return ''

    def _page_label(self):
        """推断用户当前所在页面：优先用前端上报的 X-WOJ-Page 头，否则按接口路径归类。"""
        raw = self.headers.get('X-WOJ-Page')
        if raw:
            try:
                label = urllib.parse.unquote(raw).strip()
            except Exception:
                label = ''
            if label:
                return label[:40]
        try:
            path = urllib.parse.urlparse(self.path).path
        except Exception:
            return ''
        return PAGE_LABELS.get(path, '')

    def _current_user(self):
        token = self._read_cookie_token()
        user = user_from_token(token)
        if user and not user.get('isBanned'):
            # 任何带会话的 API 调用都算一次活动，用于在线状态统计
            touch_presence(user, page=self._page_label(), ip=self._client_ip())
        return user

    # -------- OPTIONS --------
    def do_OPTIONS(self):
        # 仅对同源预检回写 CORS 头，避免把凭据型跨域请求开放给任意站点
        origin = self.headers.get('Origin', '')
        self._resp_started = True
        self.send_response(200)
        if origin and self._origin_ok():
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Access-Control-Allow-Credentials', 'true')
            self.send_header('Vary', 'Origin')
        self.send_header('Content-Length', '0')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-WOJ-Page')
        self.end_headers()

    # -------- GET --------
    def do_GET(self):
        try:
            self._dispatch_get()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            self._safe_500()

    def _dispatch_get(self):
        path = urllib.parse.urlparse(self.path).path

        if path == '/me':
            return self._handle_me()
        if path == '/problems':
            return self._handle_problems()
        if path == '/submissions':
            return self._handle_submissions()
        if path == '/tags':
            return self._handle_tags()
        if path == '/users':
            return self._handle_users()
        if path == '/admin/monitor':
            return self._handle_admin_monitor()
        if path == '/settings':
            return self._handle_get_settings()
        if path == '/admin/content':
            return self._handle_admin_content()
        if path == '/checkin':
            return self._handle_checkin_get()
        if path == '/trainings':
            return self._handle_trainings()
        if path == '/contests':
            return self._handle_contests()
        if path == '/discussions':
            return self._handle_discussions()
        if path == '/articles':
            return self._handle_articles()

        m = re.match(r'^/admin/problem/(\d+)$', path)
        if m:
            return self._handle_admin_problem_detail(int(m.group(1)))
        m = re.match(r'^/trainings/(\d+)$', path)
        if m:
            return self._handle_training_detail(int(m.group(1)))
        m = re.match(r'^/contests/(\d+)$', path)
        if m:
            return self._handle_contest_detail(int(m.group(1)))
        m = re.match(r'^/discussions/(\d+)$', path)
        if m:
            return self._handle_discussion_detail(int(m.group(1)))
        m = re.match(r'^/articles/(\d+)$', path)
        if m:
            return self._handle_article_detail(int(m.group(1)))

        # 轻量心跳：带上 Cookie 时顺便刷新在线状态，用于前端保活
        if path == '/ping':
            return self._handle_ping()

        if path in ('/', ''):
            path = '/index.html'
        rel = path.lstrip('/')
        self._serve_static(rel)

    # -------- POST --------
    def do_POST(self):
        try:
            self._dispatch_post()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            self._safe_500()

    def _dispatch_post(self):
        if not self._origin_ok():
            return self._send_error_json(403, 'Invalid Origin')

        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            return self._send_error_json(400, 'Invalid Content-Length')
        if length < 0 or length > MAX_BODY_BYTES:
            return self._send_error_json(413, '请求体过大')

        try:
            body = self.rfile.read(length).decode('utf-8') if length else ''
        except UnicodeDecodeError:
            return self._send_error_json(400, '请求体必须是 UTF-8')

        try:
            data = json.loads(body) if body else {}
        except Exception:
            return self._send_error_json(400, 'Invalid JSON')
        if not isinstance(data, dict):
            return self._send_error_json(400, 'JSON 必须是对象')

        path = urllib.parse.urlparse(self.path).path

        if path == '/login':
            return self._handle_login(data)
        if path == '/register':
            return self._handle_register(data)
        if path == '/logout':
            return self._handle_logout()
        if path == '/submit':
            return self._handle_submit(data)
        if path == '/create_user':
            return self._handle_create_user(data)
        if path == '/toggle_ban':
            return self._handle_toggle_ban(data)
        if path == '/add_problem':
            return self._handle_add_problem(data)
        if path == '/delete_problem':
            return self._handle_delete_problem(data)
        if path == '/update_problem':
            return self._handle_update_problem(data)
        if path == '/settings':
            return self._handle_save_settings(data)
        if path == '/admin/content/update':
            return self._handle_admin_content_update(data)
        if path == '/admin/content/delete':
            return self._handle_admin_content_delete(data)
        if path == '/admin/content/delete_reply':
            return self._handle_admin_delete_reply(data)
        if path == '/add_tag':
            return self._handle_add_tag(data)
        if path == '/delete_tag':
            return self._handle_delete_tag(data)
        if path == '/checkin':
            return self._handle_checkin_post()
        if path == '/trainings':
            return self._handle_create_training(data)
        if path == '/contests':
            return self._handle_create_contest(data)
        if path == '/discussions':
            return self._handle_create_discussion(data)
        if path == '/articles':
            return self._handle_create_article(data)

        m = re.match(r'^/discussions/(\d+)/reply$', path)
        if m:
            return self._handle_reply_discussion(int(m.group(1)), data)

        self._send_error_json(404, 'Not Found')

    # =========================================================
    # API 处理器
    # =========================================================

    def _handle_me(self):
        user = self._current_user()
        if not user:
            return self._send_error_json(401, '未登录')
        if user.get('isBanned'):
            return self._send_error_json(403, '账号已被封禁')
        safe = {k: v for k, v in user.items() if k != 'password'}
        self._send_json(200, safe)

    def _handle_problems(self):
        # 题库是公开接口，但用户若带会话就顺便刷新在线状态（当前页面=题库列表）
        self._current_user()
        self._send_json(200, scan_problems())

    def _handle_submissions(self):
        user = self._current_user()
        if not user:
            return self._send_error_json(401, '未登录')
        if user.get('isBanned'):
            return self._send_error_json(403, '账号已被封禁')

        subs = load_json(SUBMISSIONS_FILE, [])
        if not isinstance(subs, list):
            subs = []
        mine = [s for s in subs if isinstance(s, dict)
                and s.get('userId') == user['id']]

        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        try:
            page = int(qs.get('page', ['1'])[0])
        except (ValueError, TypeError):
            page = 1
        try:
            page_size = int(qs.get('pageSize', [str(SUBMISSIONS_PAGE_SIZE_DEFAULT)])[0])
        except (ValueError, TypeError):
            page_size = SUBMISSIONS_PAGE_SIZE_DEFAULT

        page = max(1, page)
        page_size = max(1, min(page_size, SUBMISSIONS_PAGE_SIZE_MAX))

        total = len(mine)
        end = total - (page - 1) * page_size
        if end <= 0:
            items = []
        else:
            start = max(0, end - page_size)
            items = mine[start:end]

        self._send_json(200, items)

    def _handle_tags(self):
        self._current_user()
        tags = load_json(TAGS_FILE, [])
        if not isinstance(tags, list):
            tags = []
        self._send_json(200, tags)

    def _handle_users(self):
        user = self._current_user()
        if not user or not user.get('isAdmin') or user.get('isBanned'):
            return self._send_error_json(403, '权限不足')
        users = load_json(USERS_FILE, [])
        if not isinstance(users, list):
            users = []
        safe = [{k: v for k, v in u.items() if k != 'password'}
                for u in users if isinstance(u, dict)]
        self._send_json(200, safe)

    def _handle_ping(self):
        user = self._current_user()
        self._send_json(200, {
            'ok': True,
            'ts': time.time(),
            'online': bool(user) and not user.get('isBanned'),
        })

    def _handle_admin_monitor(self):
        user = self._current_user()
        if not user or not user.get('isAdmin') or user.get('isBanned'):
            return self._send_error_json(403, '权限不足')
        self._send_json(200, build_monitor_payload())

    # -------- 系统设置（功能开关 / 首页公告） --------
    def _handle_get_settings(self):
        self._send_json(200, load_settings())

    def _handle_save_settings(self, data):
        user = self._require_admin()
        if not user:
            return
        cur = load_settings()
        if 'features' in data:
            fr = data.get('features')
            if not isinstance(fr, dict):
                return self._send_error_json(400, '功能开关格式不正确')
            for key in FEATURE_KEYS:
                if key in fr:
                    if not isinstance(fr[key], bool):
                        return self._send_error_json(400, '功能开关必须是布尔值')
                    cur['features'][key] = fr[key]
        if 'announcement' in data:
            ann = data.get('announcement')
            if not isinstance(ann, dict):
                return self._send_error_json(400, '公告格式不正确')
            raw_items = ann.get('items') or []
            if not isinstance(raw_items, list):
                return self._send_error_json(400, '公告条目格式不正确')
            if len(raw_items) > 12:
                return self._send_error_json(400, '公告条目最多 12 条')
            items = []
            for it in raw_items:
                if not isinstance(it, dict):
                    continue
                text = _str_field(it, 'text').strip()
                if not text:
                    continue
                if len(text) > 100:
                    return self._send_error_json(400, '单条公告不能超过 100 个字符')
                link = _str_field(it, 'link').strip()
                if link and not _valid_announcement_link(link):
                    return self._send_error_json(400, '公告链接需以 #/、http:// 或 https:// 开头')
                if len(link) > 200:
                    return self._send_error_json(400, '公告链接过长')
                items.append({'text': text, 'link': link})
            note = _str_field(ann, 'note').strip()
            if len(note) > 200:
                return self._send_error_json(400, '公告提示不能超过 200 个字符')
            cur['announcement'] = {'items': items, 'note': note}
        save_json(SETTINGS_FILE, cur)
        push_event('system', '更新了系统设置', user=user)
        self._send_json(200, cur)

    # -------- 内容管理（绕过功能开关，便于下架或清理） --------
    def _handle_admin_content(self):
        user = self._require_admin()
        if not user:
            return
        out = {}
        for kind, path in CONTENT_FILE_MAP.items():
            items = load_json(path, [])
            if not isinstance(items, list):
                items = []
            out[kind] = [x for x in items if isinstance(x, dict)]
        self._send_json(200, out)

    def _handle_admin_content_delete(self, data):
        user = self._require_admin()
        if not user:
            return
        kind = _str_field(data, 'type').strip()
        if kind not in CONTENT_FILE_MAP:
            return self._send_error_json(400, '不支持的内容类型')
        try:
            item_id = int(data.get('id'))
        except (TypeError, ValueError):
            return self._send_error_json(400, '缺少有效的条目标识')

        def remove(items):
            if not isinstance(items, list):
                raise ValueError('数据异常')
            for i, x in enumerate(items):
                if isinstance(x, dict) and x.get('id') == item_id:
                    return items.pop(i)
            raise LookupError(CONTENT_LABELS[kind] + '不存在')

        try:
            removed = update_json(CONTENT_FILE_MAP[kind], [], remove)
        except LookupError as e:
            return self._send_error_json(404, str(e))
        except ValueError as e:
            return self._send_error_json(400, str(e))
        title = removed.get('title', '') if isinstance(removed, dict) else ''
        push_event('system', f'删除了{CONTENT_LABELS[kind]}「{_one_line(title, 40)}」', user=user)
        self._send_json(200, {'message': '删除成功'})

    def _handle_admin_content_update(self, data):
        user = self._require_admin()
        if not user:
            return
        kind = _str_field(data, 'type').strip()
        if kind not in CONTENT_FILE_MAP:
            return self._send_error_json(400, '不支持的内容类型')
        try:
            item_id = int(data.get('id'))
        except (TypeError, ValueError):
            return self._send_error_json(400, '缺少有效的条目标识')

        def mutate(items):
            if not isinstance(items, list):
                raise ValueError('数据异常')
            target = next((x for x in items if isinstance(x, dict) and x.get('id') == item_id), None)
            if not target:
                raise LookupError(CONTENT_LABELS[kind] + '不存在')
            if 'pinned' in data:
                target['pinned'] = bool(data.get('pinned'))
            if 'title' in data:
                title = _str_field(data, 'title').strip()
                max_len = 80 if kind == 'trainings' else 100
                if not title:
                    raise ValueError('标题不能为空')
                if len(title) > max_len:
                    raise ValueError(f'标题不能超过 {max_len} 个字符')
                target['title'] = title
            if kind == 'trainings':
                if 'description' in data:
                    desc = _str_field(data, 'description').strip()
                    if len(desc) > 1000:
                        raise ValueError('题单简介不能超过 1000 个字符')
                    target['description'] = desc
                if 'problemIds' in data:
                    target['problemIds'] = _clean_problem_ids(data.get('problemIds'))
            elif kind == 'contests':
                if 'description' in data:
                    desc = _str_field(data, 'description').strip()
                    if len(desc) > 2000:
                        raise ValueError('比赛说明不能超过 2000 个字符')
                    target['description'] = desc
                if 'startTime' in data or 'endTime' in data:
                    start = _parse_iso(_str_field(data, 'startTime').strip())
                    end = _parse_iso(_str_field(data, 'endTime').strip())
                    if not start or not end:
                        raise ValueError('请填写正确的开始和结束时间')
                    if end <= start:
                        raise ValueError('结束时间必须晚于开始时间')
                    target['startTime'] = start.isoformat(timespec='minutes')
                    target['endTime'] = end.isoformat(timespec='minutes')
                if 'problemIds' in data:
                    target['problemIds'] = _clean_problem_ids(data.get('problemIds'))
            elif kind == 'discussions':
                if 'content' in data:
                    content = _str_field(data, 'content').strip()
                    if not content:
                        raise ValueError('正文不能为空')
                    if len(content) > 20000:
                        raise ValueError('正文不能超过 20000 个字符')
                    target['content'] = content
            elif kind == 'articles':
                if 'content' in data:
                    content = _str_field(data, 'content').strip()
                    if not content:
                        raise ValueError('正文不能为空')
                    if len(content) > 30000:
                        raise ValueError('正文不能超过 30000 个字符')
                    target['content'] = content
            target['updatedAt'] = now_iso()
            return target

        try:
            item = update_json(CONTENT_FILE_MAP[kind], [], mutate)
        except LookupError as e:
            return self._send_error_json(404, str(e))
        except ValueError as e:
            return self._send_error_json(400, str(e))
        self._send_json(200, item)

    def _handle_admin_delete_reply(self, data):
        user = self._require_admin()
        if not user:
            return
        try:
            did = int(data.get('discussionId'))
            rid = int(data.get('replyId'))
        except (TypeError, ValueError):
            return self._send_error_json(400, '缺少有效的条目标识')

        def mutate(items):
            if not isinstance(items, list):
                raise ValueError('数据异常')
            target = next((x for x in items if isinstance(x, dict) and x.get('id') == did), None)
            if not target:
                raise LookupError('讨论不存在')
            replies = target.get('replies')
            if not isinstance(replies, list):
                raise LookupError('回复不存在')
            for i, r in enumerate(replies):
                if isinstance(r, dict) and r.get('id') == rid:
                    replies.pop(i)
                    return target
            raise LookupError('回复不存在')

        try:
            update_json(DISCUSSIONS_FILE, [], mutate)
        except LookupError as e:
            return self._send_error_json(404, str(e))
        except ValueError as e:
            return self._send_error_json(400, str(e))
        push_event('system', f'删除了一条讨论回复（讨论 #{did}）', user=user)
        self._send_json(200, {'message': '回复已删除'})

    def _require_user(self):
        user = self._current_user()
        if not user:
            self._send_error_json(401, '未登录')
            return None
        if user.get('isBanned'):
            self._send_error_json(403, '账号已被封禁')
            return None
        return user

    def _require_admin(self):
        user = self._require_user()
        if not user:
            return None
        if not user.get('isAdmin'):
            self._send_error_json(403, '权限不足')
            return None
        return user

    def _require_feature(self, key):
        if feature_enabled(key):
            return True
        self._send_error_json(403, FEATURE_LABELS.get(key, '该功能') + '功能已关闭')
        return False

    # -------- 签到 --------
    def _handle_checkin_get(self):
        user = self._require_user()
        if not user:
            return
        if not self._require_feature('checkin'):
            return
        self._send_json(200, _checkin_status(user['id']))

    def _handle_checkin_post(self):
        user = self._require_user()
        if not user:
            return
        if not self._require_feature('checkin'):
            return
        today_s = datetime.date.today().isoformat()
        key = str(user['id'])

        def mutate(data):
            if not isinstance(data, dict):
                raise ValueError('签到数据异常')
            raw = data.get(key, [])
            dates = {str(d) for d in raw if isinstance(d, str)} if isinstance(raw, list) else set()
            if today_s in dates:
                raise ValueError('今天已经签到过了')
            dates.add(today_s)
            data[key] = sorted(dates)

        try:
            update_json(CHECKINS_FILE, {}, mutate)
        except ValueError as e:
            return self._send_error_json(400, str(e))
        self._send_json(200, _checkin_status(user['id']))

    # -------- 训练题单 --------
    def _handle_trainings(self):
        self._current_user()
        if not self._require_feature('trainings'):
            return
        items = load_json(TRAININGS_FILE, [])
        if not isinstance(items, list):
            items = []
        items = [x for x in items if isinstance(x, dict)]
        items.sort(key=lambda x: x.get('createdAt', ''), reverse=True)
        items.sort(key=lambda x: 1 if x.get('pinned') else 0, reverse=True)
        self._send_json(200, items)

    def _handle_training_detail(self, tid):
        if not self._require_feature('trainings'):
            return
        items = load_json(TRAININGS_FILE, [])
        item = next((x for x in items if isinstance(x, dict) and x.get('id') == tid), None) \
            if isinstance(items, list) else None
        if not item:
            return self._send_error_json(404, '题单不存在')
        self._send_json(200, item)

    def _handle_create_training(self, data):
        user = self._require_user()
        if not user:
            return
        if not self._require_feature('trainings'):
            return
        title = _str_field(data, 'title').strip()
        description = _str_field(data, 'description').strip()
        if not title:
            return self._send_error_json(400, '题单标题不能为空')
        if len(title) > 80:
            return self._send_error_json(400, '题单标题不能超过 80 个字符')
        if len(description) > 1000:
            return self._send_error_json(400, '题单简介不能超过 1000 个字符')
        try:
            problem_ids = _clean_problem_ids(data.get('problemIds'))
        except ValueError as e:
            return self._send_error_json(400, str(e))

        def add(items):
            if not isinstance(items, list):
                raise ValueError('题单数据异常')
            item = {
                'id': _next_id(items),
                'title': title,
                'description': description,
                'problemIds': problem_ids,
                'createdBy': user['id'],
                'createdByName': user['username'],
                'createdAt': now_iso(),
            }
            items.append(item)
            return item

        try:
            item = update_json(TRAININGS_FILE, [], add)
        except ValueError as e:
            return self._send_error_json(400, str(e))
        self._send_json(200, item)

    # -------- 比赛 --------
    def _handle_contests(self):
        self._current_user()
        if not self._require_feature('contests'):
            return
        items = load_json(CONTESTS_FILE, [])
        if not isinstance(items, list):
            items = []
        items = [x for x in items if isinstance(x, dict)]
        items.sort(key=lambda x: x.get('startTime', ''), reverse=True)
        items.sort(key=lambda x: 1 if x.get('pinned') else 0, reverse=True)
        self._send_json(200, items)

    def _handle_contest_detail(self, cid):
        if not self._require_feature('contests'):
            return
        items = load_json(CONTESTS_FILE, [])
        item = next((x for x in items if isinstance(x, dict) and x.get('id') == cid), None) \
            if isinstance(items, list) else None
        if not item:
            return self._send_error_json(404, '比赛不存在')
        self._send_json(200, item)

    def _handle_create_contest(self, data):
        user = self._require_admin()
        if not user:
            return
        if not self._require_feature('contests'):
            return
        title = _str_field(data, 'title').strip()
        description = _str_field(data, 'description').strip()
        if not title:
            return self._send_error_json(400, '比赛标题不能为空')
        if len(title) > 100:
            return self._send_error_json(400, '比赛标题不能超过 100 个字符')
        if len(description) > 2000:
            return self._send_error_json(400, '比赛说明不能超过 2000 个字符')
        start = _parse_iso(_str_field(data, 'startTime').strip())
        end = _parse_iso(_str_field(data, 'endTime').strip())
        if not start or not end:
            return self._send_error_json(400, '请填写正确的开始和结束时间')
        if end <= start:
            return self._send_error_json(400, '结束时间必须晚于开始时间')
        try:
            problem_ids = _clean_problem_ids(data.get('problemIds'))
        except ValueError as e:
            return self._send_error_json(400, str(e))

        def add(items):
            if not isinstance(items, list):
                raise ValueError('比赛数据异常')
            item = {
                'id': _next_id(items),
                'title': title,
                'description': description,
                'startTime': start.isoformat(timespec='minutes'),
                'endTime': end.isoformat(timespec='minutes'),
                'problemIds': problem_ids,
                'createdBy': user['id'],
                'createdByName': user['username'],
                'createdAt': now_iso(),
            }
            items.append(item)
            return item

        try:
            item = update_json(CONTESTS_FILE, [], add)
        except ValueError as e:
            return self._send_error_json(400, str(e))
        push_event('system', f'发布了比赛「{title}」', user=user)
        self._send_json(200, item)

    # -------- 讨论区 --------
    def _handle_discussions(self):
        self._current_user()
        if not self._require_feature('discussions'):
            return
        items = load_json(DISCUSSIONS_FILE, [])
        if not isinstance(items, list):
            items = []
        out = []
        for d in items:
            if not isinstance(d, dict):
                continue
            replies = d.get('replies', [])
            replies = replies if isinstance(replies, list) else []
            last_ts = d.get('createdAt', '')
            if replies:
                last_ts = max(last_ts, str(replies[-1].get('createdAt', '')))
            out.append({
                'id': d.get('id'),
                'title': d.get('title', ''),
                'authorId': d.get('authorId'),
                'authorName': d.get('authorName', ''),
                'createdAt': d.get('createdAt', ''),
                'replyCount': len(replies),
                'lastActivityAt': last_ts,
                'pinned': bool(d.get('pinned')),
            })
        out.sort(key=lambda x: x.get('lastActivityAt', ''), reverse=True)
        out.sort(key=lambda x: 1 if x.get('pinned') else 0, reverse=True)
        self._send_json(200, out)

    def _handle_discussion_detail(self, did):
        if not self._require_feature('discussions'):
            return
        items = load_json(DISCUSSIONS_FILE, [])
        item = next((x for x in items if isinstance(x, dict) and x.get('id') == did), None) \
            if isinstance(items, list) else None
        if not item:
            return self._send_error_json(404, '讨论不存在')
        item = dict(item)
        if not isinstance(item.get('replies'), list):
            item['replies'] = []
        self._send_json(200, item)

    def _handle_create_discussion(self, data):
        user = self._require_user()
        if not user:
            return
        if not self._require_feature('discussions'):
            return
        title = _str_field(data, 'title').strip()
        content = _str_field(data, 'content').strip()
        if not title:
            return self._send_error_json(400, '标题不能为空')
        if len(title) > 100:
            return self._send_error_json(400, '标题不能超过 100 个字符')
        if not content:
            return self._send_error_json(400, '正文不能为空')
        if len(content) > 20000:
            return self._send_error_json(400, '正文不能超过 20000 个字符')

        def add(items):
            if not isinstance(items, list):
                raise ValueError('讨论数据异常')
            item = {
                'id': _next_id(items),
                'title': title,
                'content': content,
                'authorId': user['id'],
                'authorName': user['username'],
                'createdAt': now_iso(),
                'replies': [],
            }
            items.append(item)
            return item

        try:
            item = update_json(DISCUSSIONS_FILE, [], add)
        except ValueError as e:
            return self._send_error_json(400, str(e))
        self._send_json(200, item)

    def _handle_reply_discussion(self, did, data):
        user = self._require_user()
        if not user:
            return
        if not self._require_feature('discussions'):
            return
        content = _str_field(data, 'content').strip()
        if not content:
            return self._send_error_json(400, '回复内容不能为空')
        if len(content) > 5000:
            return self._send_error_json(400, '回复内容不能超过 5000 个字符')

        def mutate(items):
            if not isinstance(items, list):
                raise ValueError('讨论数据异常')
            target = next((x for x in items if isinstance(x, dict) and x.get('id') == did), None)
            if not target:
                raise LookupError('讨论不存在')
            replies = target.get('replies')
            if not isinstance(replies, list):
                replies = []
                target['replies'] = replies
            reply = {
                'id': _next_id(replies),
                'content': content,
                'authorId': user['id'],
                'authorName': user['username'],
                'createdAt': now_iso(),
            }
            replies.append(reply)
            return reply

        try:
            reply = update_json(DISCUSSIONS_FILE, [], mutate)
        except LookupError as e:
            return self._send_error_json(404, str(e))
        except ValueError as e:
            return self._send_error_json(400, str(e))
        self._send_json(200, reply)

    # -------- 文章广场 --------
    def _handle_articles(self):
        self._current_user()
        if not self._require_feature('articles'):
            return
        items = load_json(ARTICLES_FILE, [])
        if not isinstance(items, list):
            items = []
        out = []
        for a in items:
            if not isinstance(a, dict):
                continue
            content = str(a.get('content', ''))
            preview = ' '.join(content.split())[:140]
            out.append({
                'id': a.get('id'),
                'title': a.get('title', ''),
                'authorId': a.get('authorId'),
                'authorName': a.get('authorName', ''),
                'createdAt': a.get('createdAt', ''),
                'preview': preview,
                'pinned': bool(a.get('pinned')),
            })
        out.sort(key=lambda x: x.get('createdAt', ''), reverse=True)
        out.sort(key=lambda x: 1 if x.get('pinned') else 0, reverse=True)
        self._send_json(200, out)

    def _handle_article_detail(self, aid):
        if not self._require_feature('articles'):
            return
        items = load_json(ARTICLES_FILE, [])
        item = next((x for x in items if isinstance(x, dict) and x.get('id') == aid), None) \
            if isinstance(items, list) else None
        if not item:
            return self._send_error_json(404, '文章不存在')
        self._send_json(200, item)

    def _handle_create_article(self, data):
        user = self._require_user()
        if not user:
            return
        if not self._require_feature('articles'):
            return
        title = _str_field(data, 'title').strip()
        content = _str_field(data, 'content').strip()
        if not title:
            return self._send_error_json(400, '文章标题不能为空')
        if len(title) > 100:
            return self._send_error_json(400, '文章标题不能超过 100 个字符')
        if not content:
            return self._send_error_json(400, '文章正文不能为空')
        if len(content) > 30000:
            return self._send_error_json(400, '文章正文不能超过 30000 个字符')

        def add(items):
            if not isinstance(items, list):
                raise ValueError('文章数据异常')
            item = {
                'id': _next_id(items),
                'title': title,
                'content': content,
                'authorId': user['id'],
                'authorName': user['username'],
                'createdAt': now_iso(),
            }
            items.append(item)
            return item

        try:
            item = update_json(ARTICLES_FILE, [], add)
        except ValueError as e:
            return self._send_error_json(400, str(e))
        self._send_json(200, item)

    def _handle_login(self, data):
        ip = self.client_address[0] if self.client_address else 'unknown'
        if not _rate_limit(f'login-ip:{ip}', 30, 300):
            return self._send_error_json(429, '请求过于频繁，请稍后再试')

        username = _str_field(data, 'username').strip()
        password = _str_field(data, 'password')

        now = datetime.datetime.now()
        if username in LOGIN_FAILS:
            fails, last_time = LOGIN_FAILS[username]
            if fails >= 5 and (now - last_time).total_seconds() < 300:
                return self._send_error_json(403, '密码错误次数过多，请 5 分钟后再试')
            if (now - last_time).total_seconds() >= 300:
                del LOGIN_FAILS[username]

        users = load_json(USERS_FILE, [])
        if not isinstance(users, list):
            users = []
        user = next((u for u in users
                     if isinstance(u, dict) and u.get('username') == username), None)

        stored = user.get('password', '') if user else _get_dummy_hash()
        ok, needs_migrate = verify_password(password, stored)

        if not user or not ok:
            fails = LOGIN_FAILS.get(username, (0, now))[0]
            if len(LOGIN_FAILS) > 10000:
                oldest = min(LOGIN_FAILS, key=lambda k: LOGIN_FAILS[k][1])
                LOGIN_FAILS.pop(oldest, None)
            LOGIN_FAILS[username] = (fails + 1, now)
            return self._send_error_json(401, '用户名或密码错误')

        if user.get('isBanned'):
            return self._send_error_json(403, '账号已被封禁')

        if username in LOGIN_FAILS:
            del LOGIN_FAILS[username]

        if needs_migrate:
            def migrate(users_data):
                for u in users_data:
                    if isinstance(u, dict) and u.get('id') == user.get('id'):
                        u['password'] = hash_password(password)

            update_json(USERS_FILE, [], migrate)

        token = create_token(user['id'])
        touch_presence(user, page='登录', ip=ip)
        push_event('login', f"登录了系统（{ip or '本机'}）", user=user)
        safe = {k: v for k, v in user.items() if k != 'password'}
        self._send_json(
            200, safe,
            set_cookie=self._set_cookie_header(token, COOKIE_TTL_SECONDS),
        )

    def _handle_logout(self):
        token = self._read_cookie_token()
        if token:
            entry = load_json(TOKENS_FILE, {}).get(token)
            if isinstance(entry, dict):
                clear_presence(entry.get('userId'))
        revoke_token(token)
        self._send_json(
            200,
            {'message': '已登出'},
            set_cookie=self._set_cookie_header('', 0),
        )

    def _handle_register(self, data):
        ip = self.client_address[0] if self.client_address else 'unknown'
        if not _rate_limit(f'register:{ip}', 5, 600):
            return self._send_error_json(429, '注册过于频繁，请稍后再试')

        username = _str_field(data, 'username').strip()
        password = _str_field(data, 'password')
        email = _str_field(data, 'email').strip()

        if len(username) < 2 or len(username) > 32:
            return self._send_error_json(400, '用户名长度应为 2-32 个字符')
        if len(password) < 6 or len(password) > 128:
            return self._send_error_json(400, '密码长度应为 6-128 个字符')
        if len(email) > 128 or not _valid_email(email):
            return self._send_error_json(400, '邮箱格式不正确')

        def add_user(users):
            if any(isinstance(u, dict) and u.get('username') == username
                   for u in users):
                raise ValueError('用户名已存在')
            users.append({
                'id': max((u.get('id', 0) for u in users
                           if isinstance(u, dict)), default=0) + 1,
                'username': username,
                'password': hash_password(password),
                'email': email,
                'isAdmin': False,
                'isBanned': False,
                'createdAt': now_iso(),
            })

        try:
            update_json(USERS_FILE, [], add_user)
        except ValueError as e:
            return self._send_error_json(400, str(e))

        push_event('register', f'注册了新账号 {username}', user=username)
        self._send_json(200, {'message': '注册成功'})

    def _handle_submit(self, data):
        user = self._current_user()
        if not user:
            return self._send_error_json(401, '未登录')
        if user.get('isBanned'):
            return self._send_error_json(403, '账号已被封禁')

        if not _rate_limit(f'submit:{user["id"]}', 12, 60):
            return self._send_error_json(429, '提交过于频繁，请稍后再试')

        code = _str_field(data, 'code')
        language = _str_field(data, 'language', 'cpp').strip().lower()
        problem_id = data.get('problemId')

        if language not in ('cpp', 'c++', 'python', 'py'):
            return self._send_error_json(400, '不支持的语言')
        if not code.strip():
            return self._send_error_json(400, '代码为空')
        if len(code) > 50000:
            return self._send_error_json(400, '代码过长，请精简后提交（最大 50KB）')

        problem_dir = find_problem_dir(problem_id)
        if not problem_dir:
            return self._send_error_json(404, '题目不存在')

        meta = load_json(os.path.join(problem_dir, 'meta.json'), {})
        if not isinstance(meta, dict):
            meta = {}
        time_limit = clamp_time_limit(meta.get('timeLimit', 2000))

        lang_label = 'Python' if language in ('python', 'py') else 'C++'
        problem_title = meta.get('title', '')
        push_event(
            'submit',
            f"提交 #{problem_id} {problem_title}（{lang_label}）",
            user=user,
        )

        # 判题限并发；等待与判题期间都让出 HTTP 并发槽位，
        # 避免排队请求占满线程池、把其他接口一起堵住。
        server = self.server
        release_slot = getattr(server, 'release_request_slot', None)
        acquire_slot = getattr(server, 'acquire_request_slot', None)
        if release_slot:
            release_slot()
        try:
            job_id = JUDGE_QUEUE.enter({
                'userId': user['id'],
                'username': user.get('username', ''),
                'problemId': problem_id,
                'problemTitle': problem_title,
                'lang': language,
            })
            try:
                status, detail = judge_submission(
                    code, language, problem_dir, time_limit
                )
            finally:
                JUDGE_QUEUE.leave(job_id)
        finally:
            if acquire_slot:
                acquire_slot()

        log_judge(user['id'], user.get('username', ''), problem_id,
                  language, status, detail)
        push_event(
            JUDGE_STATUS_EVENTS.get(status, 'system'),
            f"提交 #{problem_id} {problem_title}，评测结果 {status}",
            user=user,
        )

        try:
            stored_pid = int(problem_id)
        except (TypeError, ValueError):
            stored_pid = problem_id

        def add_sub(subs):
            subs.append({
                'id': max((s.get('id', 0) for s in subs
                           if isinstance(s, dict)), default=0) + 1,
                'userId': user['id'],
                'problemId': stored_pid,
                'problemTitle': meta.get('title', ''),
                'code': code,
                'language': language,
                'status': status,
                'detail': detail,
                'createdAt': now_iso(),
            })

        update_json(SUBMISSIONS_FILE, [], add_sub)
        invalidate_submission_stats()
        self._send_json(200, {'status': status, 'detail': detail})

    def _handle_create_user(self, data):
        user = self._current_user()
        if not user or not user.get('isAdmin') or user.get('isBanned'):
            return self._send_error_json(403, '权限不足')

        username = _str_field(data, 'username').strip()
        password = _str_field(data, 'password')
        email = _str_field(data, 'email').strip()

        if not username or not password:
            return self._send_error_json(400, '用户名和密码不能为空')
        if len(username) < 2 or len(username) > 32:
            return self._send_error_json(400, '用户名长度应为 2-32 个字符')
        if len(password) < 6 or len(password) > 128:
            return self._send_error_json(400, '密码长度应为 6-128 个字符')
        if len(email) > 128 or not _valid_email(email):
            return self._send_error_json(400, '邮箱格式不正确')

        new_holder = {}

        def add_user(users):
            if any(isinstance(u, dict) and u.get('username') == username
                   for u in users):
                raise ValueError('用户名已存在')
            new_user = {
                'id': max((u.get('id', 0) for u in users
                           if isinstance(u, dict)), default=0) + 1,
                'username': username,
                'password': hash_password(password),
                'email': email,
                'isAdmin': False,
                'isBanned': False,
                'createdAt': now_iso(),
            }
            users.append(new_user)
            new_holder.update(new_user)

        try:
            update_json(USERS_FILE, [], add_user)
        except ValueError as e:
            return self._send_error_json(400, str(e))

        push_event('system', f'创建了用户 {username}', user=user)
        safe = {k: v for k, v in new_holder.items() if k != 'password'}
        self._send_json(200, safe)

    def _handle_toggle_ban(self, data):
        user = self._current_user()
        if not user or not user.get('isAdmin') or user.get('isBanned'):
            return self._send_error_json(403, '权限不足')

        target_id = data.get('userId')
        try:
            target_id = int(target_id)
        except (TypeError, ValueError):
            pass
        result = {}

        def toggle(users):
            target = next((u for u in users
                           if isinstance(u, dict) and u.get('id') == target_id), None)
            if not target:
                raise LookupError('用户不存在')
            if target.get('isAdmin'):
                raise PermissionError('不能操作管理员')
            target['isBanned'] = not target.get('isBanned', False)
            result['isBanned'] = target['isBanned']
            result['username'] = target.get('username', '')

        try:
            update_json(USERS_FILE, [], toggle)
        except LookupError as e:
            return self._send_error_json(404, str(e))
        except PermissionError as e:
            return self._send_error_json(403, str(e))

        target_name = result.get('username') or str(target_id)
        push_event(
            'ban',
            ('封禁了用户 ' if result['isBanned'] else '解封了用户 ') + target_name,
            user=user,
        )
        self._send_json(200, {'message': '操作成功', 'isBanned': result['isBanned']})

    def _handle_add_problem(self, data):
        user = self._require_admin()
        if not user:
            return

        title = _str_field(data, 'title').strip()
        if not title:
            return self._send_error_json(400, '题目标题不能为空')
        if len(title) > 120:
            return self._send_error_json(400, '题目标题不能超过 120 个字符')

        tags = data.get('tags') or []
        if not isinstance(tags, list):
            tags = []
        tags = [t.strip() for t in tags if isinstance(t, str) and t.strip()][:100]

        try:
            samples = _clean_samples(data.get('samples'))
        except ValueError as e:
            return self._send_error_json(400, str(e))
        if not samples:
            ex_in = _str_field(data, 'exampleInput')
            ex_out = _str_field(data, 'exampleOutput')
            if ex_in or ex_out:
                samples = [{'input': ex_in, 'output': ex_out}]

        testcases = data.get('testCases') or []
        if not isinstance(testcases, list):
            testcases = []
        if not testcases and samples:
            testcases = [{'input': samples[0]['input'], 'output': samples[0]['output']}]
        try:
            testcases = _clean_testcases(testcases)
        except ValueError as e:
            return self._send_error_json(400, str(e))

        first = samples[0] if samples else {'input': '', 'output': ''}
        description = _str_field(data, 'description')
        if not description.strip():
            return self._send_error_json(400, '题目描述不能为空')

        with DATA_LOCK:
            existing = set()
            if os.path.isdir(PROBLEMS_DIR):
                for name in os.listdir(PROBLEMS_DIR):
                    num = parse_problem_dir_name(name)
                    if num is not None:
                        existing.add(num)
            new_id = max(existing, default=0) + 1
            dir_name = f"Q{new_id:04d}"
            pdir = os.path.join(PROBLEMS_DIR, dir_name)

            try:
                os.makedirs(os.path.join(pdir, 'testcases'), exist_ok=True)

                meta = {
                    'title': title,
                    'difficulty': _str_field(data, 'difficulty', '入门').strip() or '入门',
                    'category': _str_field(data, 'category', '未分类').strip() or '未分类',
                    'background': _str_field(data, 'background'),
                    'description': description,
                    'inputFormat': _str_field(data, 'inputFormat'),
                    'outputFormat': _str_field(data, 'outputFormat'),
                    'hint': _str_field(data, 'hint'),
                    'samples': samples,
                    'exampleInput': first['input'],
                    'exampleOutput': first['output'],
                    'tags': tags,
                    'timeLimit': clamp_time_limit(data.get('timeLimit', 2000)),
                }
                save_json(os.path.join(pdir, 'meta.json'), meta)

                for i, tc in enumerate(testcases, 1):
                    with open(os.path.join(pdir, 'testcases', f'{i}.in'), 'w',
                              encoding='utf-8') as f:
                        f.write(tc['input'])
                    with open(os.path.join(pdir, 'testcases', f'{i}.out'), 'w',
                              encoding='utf-8') as f:
                        f.write(tc['output'])
            except Exception as e:
                shutil.rmtree(pdir, ignore_errors=True)
                return self._send_error_json(500, f'创建失败: {e}')

        push_event('system', f'添加了题目 #{new_id} {title}', user=user)
        self._send_json(200, {'id': new_id, 'message': '题目创建成功'})

    def _handle_admin_problem_detail(self, pid):
        user = self._require_admin()
        if not user:
            return
        pdir = find_problem_dir(pid)
        if not pdir:
            return self._send_error_json(404, '题目不存在')
        meta = load_json(os.path.join(pdir, 'meta.json'), {})
        if not isinstance(meta, dict):
            meta = {}
        tags = meta.get('tags')
        if not isinstance(tags, list):
            tags = []
        self._send_json(200, {
            'id': pid,
            'title': meta.get('title', '') if isinstance(meta.get('title', ''), str) else '',
            'difficulty': meta.get('difficulty', '入门') if isinstance(meta.get('difficulty', ''), str) else '入门',
            'category': meta.get('category', '未分类') if isinstance(meta.get('category', ''), str) else '未分类',
            'background': meta.get('background', '') if isinstance(meta.get('background', ''), str) else '',
            'description': meta.get('description', '') if isinstance(meta.get('description', ''), str) else '',
            'inputFormat': meta.get('inputFormat', '') if isinstance(meta.get('inputFormat', ''), str) else '',
            'outputFormat': meta.get('outputFormat', '') if isinstance(meta.get('outputFormat', ''), str) else '',
            'hint': meta.get('hint', '') if isinstance(meta.get('hint', ''), str) else '',
            'samples': _normalize_samples(meta),
            'tags': [t for t in tags if isinstance(t, str)],
            'timeLimit': clamp_time_limit(meta.get('timeLimit', 2000)),
            'testCases': _read_testcases(pdir),
        })

    def _handle_update_problem(self, data):
        user = self._require_admin()
        if not user:
            return
        pid = data.get('problemId')
        pdir = find_problem_dir(pid)
        if not pdir:
            return self._send_error_json(404, '题目不存在')
        meta_path = os.path.join(pdir, 'meta.json')
        old_meta = load_json(meta_path, {})
        if not isinstance(old_meta, dict):
            old_meta = {}
        meta = copy.deepcopy(old_meta)

        if 'title' in data:
            title = _str_field(data, 'title').strip()
            if not title:
                return self._send_error_json(400, '题目标题不能为空')
            if len(title) > 120:
                return self._send_error_json(400, '题目标题不能超过 120 个字符')
            meta['title'] = title
        if 'description' in data:
            desc = _str_field(data, 'description')
            if not desc.strip():
                return self._send_error_json(400, '题目描述不能为空')
            meta['description'] = desc
        for key in ('background', 'inputFormat', 'outputFormat', 'hint'):
            if key in data:
                meta[key] = _str_field(data, key)
        for key in ('difficulty', 'category'):
            if key in data:
                val = _str_field(data, key).strip()
                if val:
                    meta[key] = val
        if 'tags' in data:
            tags = data.get('tags') or []
            if not isinstance(tags, list):
                tags = []
            meta['tags'] = [t.strip() for t in tags if isinstance(t, str) and t.strip()][:100]
        if 'timeLimit' in data:
            meta['timeLimit'] = clamp_time_limit(data.get('timeLimit', 2000))
        if 'samples' in data:
            try:
                samples = _clean_samples(data.get('samples'))
            except ValueError as e:
                return self._send_error_json(400, str(e))
            meta['samples'] = samples
        else:
            samples = _normalize_samples(meta)
            meta['samples'] = samples
        first = samples[0] if samples else {'input': '', 'output': ''}
        meta['exampleInput'] = first['input']
        meta['exampleOutput'] = first['output']

        testcases = None
        if 'testCases' in data:
            try:
                testcases = _clean_testcases(data.get('testCases'))
            except ValueError as e:
                return self._send_error_json(400, str(e))

        if testcases is not None:
            tc_dir = os.path.join(pdir, 'testcases')
            tmp_dir = os.path.join(pdir, 'testcases.new-' + secrets.token_hex(4))
            old_dir = None
            try:
                os.makedirs(tmp_dir, exist_ok=True)
                for i, tc in enumerate(testcases, 1):
                    with open(os.path.join(tmp_dir, f'{i}.in'), 'w', encoding='utf-8') as f:
                        f.write(tc['input'])
                    with open(os.path.join(tmp_dir, f'{i}.out'), 'w', encoding='utf-8') as f:
                        f.write(tc['output'])
                if os.path.isdir(tc_dir):
                    old_dir = tc_dir + '.old-' + secrets.token_hex(4)
                    os.replace(tc_dir, old_dir)
                os.replace(tmp_dir, tc_dir)
            except Exception as e:
                shutil.rmtree(tmp_dir, ignore_errors=True)
                if old_dir and os.path.isdir(old_dir) and not os.path.isdir(tc_dir):
                    try:
                        os.replace(old_dir, tc_dir)
                    except OSError:
                        pass
                return self._send_error_json(500, f'保存测试数据失败: {e}')
            if old_dir:
                shutil.rmtree(old_dir, ignore_errors=True)

        try:
            save_json(meta_path, meta)
        except Exception as e:
            return self._send_error_json(500, f'保存失败: {e}')

        push_event('system', f'编辑了题目 #{pid} {meta.get("title", "")}', user=user)
        self._send_json(200, {'id': pid, 'message': '题目保存成功'})

    def _handle_delete_problem(self, data):
        user = self._current_user()
        if not user or not user.get('isAdmin') or user.get('isBanned'):
            return self._send_error_json(403, '权限不足')

        problem_id = data.get('problemId')
        pdir = find_problem_dir(problem_id)
        if not pdir:
            return self._send_error_json(404, '题目不存在')

        try:
            pid_num = int(problem_id)
        except (TypeError, ValueError):
            pid_num = problem_id

        trash = pdir + '.deleting-' + secrets.token_hex(4)
        try:
            os.replace(pdir, trash)
        except OSError as e:
            return self._send_error_json(500, f'删除失败: {e}')

        try:
            def remove_subs(subs):
                subs[:] = [
                    s for s in subs
                    if not isinstance(s, dict)
                    or str(s.get('problemId')) != str(pid_num)
                ]

            update_json(SUBMISSIONS_FILE, [], remove_subs)
            invalidate_submission_stats()
        except Exception as e:
            try:
                os.replace(trash, pdir)
            except OSError:
                pass
            return self._send_error_json(500, f'删除失败: {e}')

        try:
            shutil.rmtree(trash)
        except OSError as e:
            return self._send_error_json(500, f'题目已移除，但临时目录清理失败: {e}')

        push_event('system', f'删除了题目 #{pid_num}', user=user)
        self._send_json(200, {'message': '删除成功'})

    def _handle_add_tag(self, data):
        user = self._current_user()
        if not user or not user.get('isAdmin') or user.get('isBanned'):
            return self._send_error_json(403, '权限不足')

        tag = _str_field(data, 'tag').strip()
        if not tag:
            return self._send_error_json(400, '标签名不能为空')
        if len(tag) > 32:
            return self._send_error_json(400, '标签名过长')

        def add(tags):
            if tag in tags:
                raise ValueError('标签已存在')
            tags.append(tag)

        try:
            update_json(TAGS_FILE, [], add)
        except ValueError as e:
            return self._send_error_json(400, str(e))

        push_event('system', f'添加了标签「{tag}」', user=user)
        self._send_json(200, {'message': '添加成功'})

    def _handle_delete_tag(self, data):
        user = self._current_user()
        if not user or not user.get('isAdmin') or user.get('isBanned'):
            return self._send_error_json(403, '权限不足')

        tag = _str_field(data, 'tag').strip()
        if not tag:
            return self._send_error_json(400, '标签名不能为空')

        def remove(tags):
            if tag not in tags:
                raise ValueError('标签不存在')
            tags.remove(tag)

        try:
            update_json(TAGS_FILE, [], remove)
        except ValueError as e:
            return self._send_error_json(400, str(e))

        changed = {}
        original = {}
        try:
            if os.path.isdir(PROBLEMS_DIR):
                for name in os.listdir(PROBLEMS_DIR):
                    pdir = os.path.join(PROBLEMS_DIR, name)
                    if not os.path.isdir(pdir):
                        continue
                    meta_path = os.path.join(pdir, 'meta.json')
                    if not os.path.isfile(meta_path):
                        continue
                    meta = load_json(meta_path, {})
                    if not isinstance(meta, dict):
                        continue
                    tags = meta.get('tags') or []
                    if isinstance(tags, list) and tag in tags:
                        original[meta_path] = copy.deepcopy(meta)
                        meta['tags'] = [t for t in tags if t != tag]
                        changed[meta_path] = meta

            for path, meta in changed.items():
                save_json(path, meta)
        except Exception as e:
            for path, meta in original.items():
                try:
                    save_json(path, meta)
                except Exception:
                    pass
            # 题目回滚之后再把标签补回，避免 tags.json 与题目引用不一致
            try:
                def restore(tags):
                    if tag not in tags:
                        tags.append(tag)
                update_json(TAGS_FILE, [], restore)
            except Exception:
                pass
            return self._send_error_json(500, f'标签清理失败: {e}')

        push_event('system', f'删除了标签「{tag}」', user=user)
        self._send_json(200, {
            'message': '删除成功',
            'affectedProblems': len(changed),
        })


# ============================================================
# 10. 入口
# ============================================================
def print_gpu_debug():
    """命令行诊断：python judge_server.py --gpu-debug"""
    print('系统:', platform.platform())
    print('Python:', sys.version.split()[0], '|', platform.architecture()[0])
    print('powershell:', _powershell_exe() or '未找到')
    if os.name != 'nt':
        print('提示: GPU 自动采集仅针对 Windows；当前系统尝试 nvidia-smi / sysfs')
        print('结果:', json.dumps(_query_gpus(), ensure_ascii=False))
        return

    reg = _enum_windows_gpu_registry()
    print('\n[1] 注册表枚举到的显示适配器 (%d):' % len(reg))
    for a in reg:
        print('   -', a['name'], '| VRAM:', round((a['vram'] or 0) / 1048576.0, 1), 'MB')

    t0 = time.time()
    text, err = _run_powershell(_WIN_GPU_PS, timeout=15)
    elapsed = round(time.time() - t0, 2)
    print('\n[2] PowerShell + CIM 查询耗时: %ss' % elapsed)
    if err:
        print('    错误:', err)
    if text:
        print('    原始输出长度:', len(text))
        try:
            info = json.loads(text)
            print('    adapters:', len(_as_list(info.get('adapters'))),
                  '| engines:', len(_as_list(info.get('engines'))),
                  '| memory:', len(_as_list(info.get('memory'))),
                  '| regs:', len(_as_list(info.get('regs'))))
        except Exception as e:
            print('    JSON 解析失败:', e)
            print('    输出片段:', text[:500])

    gpus = _parse_windows_gpu(
        json.loads(text) if text else {}, reg_adapters=reg)
    print('\n[3] 最终返回:')
    print(json.dumps(gpus, ensure_ascii=False, indent=2))

    # 直接展示 Win32_VideoController 的原始信息，方便排查驱动异常
    raw, raw_err = _run_powershell(
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
        "Get-CimInstance Win32_VideoController | "
        "Select-Object Name,AdapterRAM,DriverVersion,Status | ConvertTo-Json -Compress -Depth 3",
        timeout=10,
    )
    print('\n[4] Win32_VideoController:')
    print('   ', raw if raw else ('失败: ' + raw_err))


def main():
    global config, GPP_PATH, PYTHON_PATH

    if '--gpu-debug' in sys.argv:
        print_gpu_debug()
        return

    config = load_config()
    GPP_PATH = config.get('gpp')
    PYTHON_PATH = config.get('python')

    if GPP_PATH and not os.path.exists(GPP_PATH):
        GPP_PATH = None
    if PYTHON_PATH and not os.path.exists(PYTHON_PATH):
        PYTHON_PATH = None

    # 老配置可能还指向 MinGW 4.8.1 之类的旧编译器，自动切到本机支持 C++14 的新版
    if not GPP_PATH:
        GPP_PATH = find_gpp()
    elif not _gpp_supports_std(GPP_PATH, '-std=c++14'):
        better = find_gpp()
        if better and better != GPP_PATH and _gpp_supports_std(better, '-std=c++14'):
            print(f"[init] 配置的 g++ 版本过旧，已自动切换为: {better}")
            GPP_PATH = better

    if not GPP_PATH and not PYTHON_PATH:
        print()
        print("[错误] 未找到可用的 g++ 或 Python。")
        print("       请删除 config.json 后重新运行本脚本，按向导重新配置。")
        input("按回车退出...")
        sys.exit(1)

    print()
    print("=" * 52)
    print("  WeCode Online Judge")
    print("=" * 52)
    print(f"  g++    : {GPP_PATH or '（未配置，C++ 判题不可用）'}")
    print(f"  Python : {PYTHON_PATH or '（未配置，Python 判题不可用）'}")
    print(f"  Data   : {DATA_DIR}")
    print(f"  Problems: {PROBLEMS_DIR}")
    print()

    if os.path.exists(USERS_FILE):
        users = load_json(USERS_FILE, [])
        if not isinstance(users, list):
            users = []
        need_save = False
        for u in users:
            if not isinstance(u, dict):
                continue
            pwd = u.get('password')
            if pwd and not pwd.startswith('pbkdf2_sha256$'):
                u['password'] = hash_password(pwd)
                need_save = True
        if need_save:
            save_json(USERS_FILE, users)
            print("[init] 已自动将明文密码升级为 PBKDF2 哈希存储")

    init_data()

    port = config.get('port', 8000)
    try:
        port = int(port)
    except (TypeError, ValueError):
        port = 8000
    if not (1 <= port <= 65535):
        port = 8000

    host = '0.0.0.0'

    push_event('system', f'judge_server 启动，监听 :{port}')

    server = LimitedThreadingHTTPServer((host, port), Handler)
    print(f"  服务已启动: http://127.0.0.1:{port}")
    print(f"  局域网访问: http://{_lan_ip()}:{port}")
    print()
    print("  按 Ctrl+C 停止服务")
    print("=" * 52)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在停止服务...")
        server.shutdown()
    finally:
        server.server_close()


if __name__ == '__main__':
    main()