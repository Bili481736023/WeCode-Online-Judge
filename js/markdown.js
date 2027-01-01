/*
 * WeCode OJ · 轻量 Markdown 渲染器
 * 同时供学生端题目详情与管理端题面预览使用。
 * 所有输入先做 HTML 转义，再解析有限的 Markdown 语法，避免注入。
 */
(function (global) {
    'use strict';

    function escapeHtml(str) {
        return String(str == null ? '' : str).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function renderInline(text) {
        var s = text;
        s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
        s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
        s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
        s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
        s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
        s = s.replace(/\$([^$\n]+)\$/g, '<span class="md-math">$1</span>');
        return s;
    }

    function renderLinks(html) {
        html = html.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
            if (!/^(https?:|data:image\/)/.test(url)) return m;
            return '<img alt="' + alt + '" src="' + url + '">';
        });
        return html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, url) {
            if (!/^(https?:|#|\/|\.)/.test(url)) return m;
            if (/^https?:/.test(url)) {
                return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
            }
            return '<a href="' + url + '">' + label + '</a>';
        });
    }

    function renderLine(line) {
        return renderLinks(renderInline(line));
    }

    function splitTableRow(row) {
        var r = row.trim();
        if (r.charAt(0) === '|') r = r.slice(1);
        if (r.charAt(r.length - 1) === '|') r = r.slice(0, -1);
        return r.split('|').map(function (c) { return c.trim(); });
    }

    function renderMarkdown(src) {
        var escaped = escapeHtml(String(src == null ? '' : src).replace(/\r\n?/g, '\n'));
        var codeBlocks = [];
        var text = escaped.replace(/```([^\n`]*)\n([\s\S]*?)```/g, function (m, lang, code) {
            var cleanLang = lang.trim().replace(/[^a-zA-Z0-9_-]/g, '');
            var cls = cleanLang ? ' class="lang-' + cleanLang + '"' : '';
            codeBlocks.push('<pre class="md-code"><code' + cls + '>' + code.replace(/\n$/, '') + '</code></pre>');
            return '\n@@CODEBLOCK' + (codeBlocks.length - 1) + '@@\n';
        });

        var lines = text.split('\n');
        var html = '';
        var para = [];
        var listType = null;

        function flushPara() {
            if (!para.length) return;
            html += '<p>' + para.map(renderLine).join('<br>') + '</p>';
            para = [];
        }
        function flushList() {
            if (!listType) return;
            html += listType === 'ul' ? '</ul>' : '</ol>';
            listType = null;
        }

        for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            var trimmed = line.trim();

            if (!trimmed) {
                flushPara();
                flushList();
                continue;
            }

            var cb = trimmed.match(/^@@CODEBLOCK(\d+)@@$/);
            if (cb) {
                flushPara();
                flushList();
                html += codeBlocks[Number(cb[1])] || '';
                continue;
            }

            var heading = line.match(/^(#{1,6})\s+(.*)$/);
            if (heading) {
                flushPara();
                flushList();
                var level = Math.min(6, heading[1].length);
                html += '<h' + level + '>' + renderLine(heading[2]) + '</h' + level + '>';
                continue;
            }

            var quote = line.match(/^>\s?(.*)$/);
            if (quote) {
                flushPara();
                flushList();
                html += '<blockquote>' + renderLine(quote[1]) + '</blockquote>';
                continue;
            }

            if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
                flushPara();
                flushList();
                html += '<hr>';
                continue;
            }

            if (line.indexOf('|') >= 0 && i + 1 < lines.length &&
                /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
                flushPara();
                flushList();
                var headers = splitTableRow(line);
                i += 1;
                var rows = [];
                while (i + 1 < lines.length && lines[i + 1].indexOf('|') >= 0 && lines[i + 1].trim()) {
                    i += 1;
                    rows.push(splitTableRow(lines[i]));
                }
                html += '<table class="md-table"><thead><tr>' +
                    headers.map(function (h) { return '<th>' + renderLine(h) + '</th>'; }).join('') +
                    '</tr></thead><tbody>' +
                    rows.map(function (r) {
                        return '<tr>' + headers.map(function (h, idx) {
                            return '<td>' + renderLine(r[idx] || '') + '</td>';
                        }).join('') + '</tr>';
                    }).join('') +
                    '</tbody></table>';
                continue;
            }

            var ul = line.match(/^\s*[-*+]\s+(.*)$/);
            if (ul) {
                flushPara();
                if (listType !== 'ul') {
                    flushList();
                    html += '<ul>';
                    listType = 'ul';
                }
                html += '<li>' + renderLine(ul[1]) + '</li>';
                continue;
            }

            var ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
            if (ol) {
                flushPara();
                if (listType !== 'ol') {
                    flushList();
                    html += '<ol>';
                    listType = 'ol';
                }
                html += '<li>' + renderLine(ol[1]) + '</li>';
                continue;
            }

            flushList();
            para.push(line);
        }

        flushPara();
        flushList();
        return html;
    }

    global.WOJMarkdown = {
        render: renderMarkdown,
        escapeHtml: escapeHtml
    };
})(window);
