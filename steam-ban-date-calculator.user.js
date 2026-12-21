// ==UserScript==
// @name         Steam - Ban Date Calculator
// @namespace    https://github.com/EndzE
// @version      2.1.0
// @description  Hover over "day(s) since last ban" on Steam profiles to see the estimated ban date across all 30 Steam languages.
// @author       EndzE
// @license      MIT
// @icon         data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="a" x1="0" x2="0" y1="0" y2="1"><stop offset="0%25" stop-color="%231e2d3f"/><stop offset="100%25" stop-color="%230f1722"/></linearGradient><linearGradient id="b" x1="0" x2="0" y1="0" y2="1"><stop offset="0%25" stop-color="%23f44343"/><stop offset="100%25" stop-color="%23b91c1c"/></linearGradient><linearGradient id="c" x1="0" x2="0" y1="0" y2="1"><stop offset="0%25" stop-color="%23e2e8f0"/><stop offset="100%25" stop-color="%237c8ea3"/></linearGradient><linearGradient id="e" x1="0" x2="0" y1="0" y2="1"><stop offset="0%25" stop-color="%23ff646e"/><stop offset="100%25" stop-color="%23dc2626"/></linearGradient><radialGradient id="d" cx="50%25" cy="50%25" r="50%25"><stop offset="0%25" stop-color="%23ef4444" stop-opacity=".4"/><stop offset="100%25" stop-color="%23ef4444" stop-opacity="0"/></radialGradient></defs><rect width="54" height="50" x="5" y="9" fill="url(%23a)" rx="10"/><path fill="url(%23b)" d="M5 19A10 10 0 0 1 15 9h34a10 10 0 0 1 10 10v4H5Z"/><path fill="none" stroke="%2334506e" stroke-width="1.5" d="M5.75 23v26A9.25 9.25 0 0 0 15 58.25h34A9.25 9.25 0 0 0 58.25 49V23"/><path stroke="%23080c12" stroke-opacity=".6" stroke-width="1.2" d="M5 23.3h54"/><circle cx="19" cy="15.5" r="3.3" fill="%236e1015"/><circle cx="45" cy="15.5" r="3.3" fill="%236e1015"/><rect width="4.6" height="12.5" x="16.7" y="4" fill="url(%23c)" stroke="%23334155" stroke-width=".8" rx="2.3"/><rect width="4.6" height="12.5" x="42.7" y="4" fill="url(%23c)" stroke="%23334155" stroke-width=".8" rx="2.3"/><g fill="%232d445e" opacity=".58"><rect width="4.5" height="3.2" x="9.5" y="29" rx="1"/><rect width="4.5" height="3.2" x="50" y="29" rx="1"/><rect width="4.5" height="3.2" x="9.5" y="36" rx="1"/><rect width="4.5" height="3.2" x="50" y="36" rx="1"/><rect width="4.5" height="3.2" x="9.5" y="43" rx="1"/><rect width="4.5" height="3.2" x="50" y="43" rx="1"/></g><ellipse cx="32" cy="40.5" fill="url(%23d)" rx="19" ry="15.5"/><path fill="%2324374d" d="m32 26.2 14 4v9.3c0 7.9-6.2 12.8-14 15.5-7.8-2.7-14-7.6-14-15.5v-9.3Z"/><path fill="%230c131d" fill-opacity=".48" d="m32 26.2 14 4v9.3c0 7.9-6.2 12.8-14 15.5Z"/><path fill="none" stroke="url(%23e)" stroke-linejoin="round" stroke-width="2.2" d="m32 26.2 14 4v9.3c0 7.9-6.2 12.8-14 15.5-7.8-2.7-14-7.6-14-15.5v-9.3Z"/><path fill="none" stroke="%23f8fafc" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="m22.5 36.1 2.4 7.2 2.4-7.2m2.1 7.2 2.6-7.2 2.6 7.2m-4.4-1.9h3.6m7.5-3.9a2.85 3.45 0 1 0 0 4.4"/></svg>
// @homepageURL  https://github.com/EndzE/userscripts
// @supportURL   https://github.com/EndzE/userscripts/issues
// @match        https://steamcommunity.com/profiles/*
// @match        https://steamcommunity.com/id/*
// @exclude      https://steamcommunity.com/id/*/inventory*
// @exclude      https://steamcommunity.com/profiles/*/inventory*
// @exclude      https://steamcommunity.com/id/*/gamecards*
// @exclude      https://steamcommunity.com/profiles/*/gamecards*
// @exclude      https://steamcommunity.com/id/*/badges*
// @exclude      https://steamcommunity.com/profiles/*/badges*
// @exclude      https://steamcommunity.com/id/*/friends*
// @exclude      https://steamcommunity.com/profiles/*/friends*
// @exclude      https://steamcommunity.com/id/*/games*
// @exclude      https://steamcommunity.com/profiles/*/games*
// @exclude      https://steamcommunity.com/id/*/screenshots*
// @exclude      https://steamcommunity.com/profiles/*/screenshots*
// @exclude      https://steamcommunity.com/id/*/recommended*
// @exclude      https://steamcommunity.com/profiles/*/recommended*
// @exclude      https://steamcommunity.com/id/*/myworkshopfiles*
// @exclude      https://steamcommunity.com/profiles/*/myworkshopfiles*
// @exclude      https://steamcommunity.com/id/*/edit*
// @exclude      https://steamcommunity.com/profiles/*/edit*
// @exclude      https://steamcommunity.com/id/*/home*
// @exclude      https://steamcommunity.com/profiles/*/home*
// @exclude      https://steamcommunity.com/id/*/groups*
// @exclude      https://steamcommunity.com/profiles/*/groups*
// @exclude      https://steamcommunity.com/id/*/wishlist*
// @exclude      https://steamcommunity.com/profiles/*/wishlist*
// @exclude      https://steamcommunity.com/id/*/followedgames*
// @exclude      https://steamcommunity.com/profiles/*/followedgames*
// @exclude      https://steamcommunity.com/id/*/videos*
// @exclude      https://steamcommunity.com/profiles/*/videos*
// @exclude      https://steamcommunity.com/id/*/images*
// @exclude      https://steamcommunity.com/profiles/*/images*
// @exclude      https://steamcommunity.com/id/*/reviews*
// @exclude      https://steamcommunity.com/profiles/*/reviews*
// @exclude      https://steamcommunity.com/id/*/tradeoffers*
// @exclude      https://steamcommunity.com/profiles/*/tradeoffers*
// @exclude      https://steamcommunity.com/id/*/allcomments*
// @exclude      https://steamcommunity.com/profiles/*/allcomments*
// @grant        none
// @noframes
// @run-at       document-end
// @downloadURL  https://raw.githubusercontent.com/EndzE/userscripts/main/steam-ban-date-calculator.user.js
// @updateURL    https://raw.githubusercontent.com/EndzE/userscripts/main/steam-ban-date-calculator.user.js
// ==/UserScript==

(function () {
    'use strict';

    function run() {
        const statusDiv = document.getElementsByClassName('profile_ban_status')[0];
        if (!statusDiv || statusDiv.dataset.banProcessed) return;

        // "103" is the placeholder day count in each language's phrase.
        const TEMPLATES = {
            english: '103 day(s) since last ban',
            schinese: '上次封禁于 103 天前',
            tchinese: '距離上次封鎖共 103 天',
            japanese: '最後の接続禁止から 103 日',
            koreana: '마지막 차단 이후 103일 경과',
            thai: '103 วัน นับตั้งแต่วันที่ถูกแบนครั้งล่าสุด',
            indonesian: '103 hari setelah ban sebelumnya',
            malay: '103 hari sejak larangan terakhir',
            bulgarian: '103 ден(дни) от последна забрана',
            czech: 'Poslední ban byl uvalen před 103 dny',
            danish: '103 dag(e) siden sidste udelukkelse.',
            german: '103 Tag(e) seit dem letzten Ausschluss',
            spanish: '103 día(s) desde su último bloqueo',
            greek: '103 μέρες από τον τελευταίο αποκλεισμό',
            french: '103 jour(s) depuis le dernier bannissement',
            italian: "103 giorno/i dall'ultimo ban",
            hungarian: '103 nap az utolsó kitiltás óta',
            dutch: '103 dag(en) sinds vorige ban',
            norwegian: '103 dag(er) siden siste utestengelse',
            polish: 'Dni od ostatniej blokady: 103',
            portuguese: '103 dia(s) desde o último ban',
            brazilian: '103 dia(s) desde o último banimento',
            romanian: 'Zile de la ultima interdicție: 103',
            russian: 'Дней с последней блокировки: 103',
            finnish: '103 päivä(ä) viime kiellosta',
            swedish: '103 dag(ar) sedan senaste avstängning',
            turkish: 'En son 103 gün önce yasaklandı',
            vietnamese: '103 ngày từ lần cấm cuối',
            ukrainian: 'Днів з моменту останнього блокування: 103'
        };

        const HTML_LANG_MAP = {
            en: 'english', 'zh-cn': 'schinese', 'zh-tw': 'tchinese', ja: 'japanese',
            ko: 'koreana', th: 'thai', id: 'indonesian', ms: 'malay', bg: 'bulgarian',
            cs: 'czech', da: 'danish', de: 'german', es: 'spanish', 'es-419': 'spanish',
            el: 'greek', fr: 'french', it: 'italian', hu: 'hungarian', nl: 'dutch',
            no: 'norwegian', pl: 'polish', pt: 'portuguese', 'pt-br': 'brazilian',
            ro: 'romanian', ru: 'russian', fi: 'finnish', sv: 'swedish', tr: 'turkish',
            vi: 'vietnamese', uk: 'ukrainian'
        };

        const compile = tpl => new RegExp(
            tpl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('103', '(\\d+(?:[.,\\s\\u00A0\\u202F]\\d{3})*)'),
            'i'
        );

        let primaryLang = typeof window.g_strLanguage === 'string' ? window.g_strLanguage : '';
        if (primaryLang === 'latam') primaryLang = 'spanish';
        if (!TEMPLATES[primaryLang]) {
            primaryLang = HTML_LANG_MAP[(document.documentElement.lang || '').toLowerCase()] || '';
        }

        const primaryRegex = primaryLang ? compile(TEMPLATES[primaryLang]) : null;

        function matchText(text) {
            if (primaryRegex) {
                const m = text.match(primaryRegex);
                if (m) return m;
            }
            for (const lang in TEMPLATES) {
                if (lang === primaryLang) continue;
                const m = text.match(compile(TEMPLATES[lang]));
                if (m) return m;
            }
            return null;
        }

        function applyMatch(node, match) {
            const rawDays = match[1];
            const daysAgo = rawDays.length > 3 ? parseInt(rawDays.replace(/\D+/g, ''), 10) : +rawDays;
            const date = new Date();
            date.setDate(date.getDate() - daysAgo);

            const span = document.createElement('span');
            span.className = 'ban-date-hint';
            span.style.cssText = 'cursor:help;border-bottom:1px dotted #888';
            span.textContent = match[0];
            span.title = `Estimated ban date: ${date.toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'long',
                day: 'numeric'
            })}`;

            const matched = node.splitText(match.index);
            matched.splitText(match[0].length);
            matched.replaceWith(span);
            statusDiv.dataset.banProcessed = '1';
        }

        // Fast path: Steam renders "N day(s) since last ban" as a direct trailing text node of .profile_ban_status.
        for (let node = statusDiv.lastChild; node; node = node.previousSibling) {
            if (node.nodeType !== 3) continue;
            const text = node.nodeValue;
            if (!text || !/\d/.test(text)) continue;
            const match = matchText(text);
            if (match) {
                applyMatch(node, match);
                return;
            }
        }

        // Fallback if Steam ever wraps the ban-days text in a nested element.
        const walker = document.createTreeWalker(statusDiv, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            const text = node.nodeValue;
            if (!text || !/\d/.test(text)) continue;
            const match = matchText(text);
            if (match) {
                applyMatch(node, match);
                return;
            }
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run, { once: true });
    } else {
        run();
    }
})();
