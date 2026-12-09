// ==UserScript==
// @name         YouTube - Livechat GoToChannel
// @namespace    https://github.com/EndzE
// @version      1.0.14
// @description  Restores the "Go to channel" option in YouTube live chat with instant context menus, hover prefetching, and debounce bypass.
// @author       EndzE
// @license      MIT
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @homepageURL  https://github.com/EndzE/userscripts
// @supportURL   https://github.com/EndzE/userscripts/issues
// @match        https://www.youtube.com/live_chat*
// @match        https://www.youtube.com/live_chat_replay*
// @grant        none
// @run-at       document-start
// @downloadURL  https://raw.githubusercontent.com/EndzE/userscripts/main/youtube-livechat-gotochannel.user.js
// @updateURL    https://raw.githubusercontent.com/EndzE/userscripts/main/youtube-livechat-gotochannel.user.js
// ==/UserScript==

(function () {
    'use strict';

    const ORIGIN = 'https://www.youtube.com';
    const MAX_PREFETCH_CACHE = 100;
    const HOVER_INTENT_MS = 80;
    const AUTH_CACHE_TTL_MS = 60000;
    const CHANNEL_ID_REGEX = /UC[\w-]{22}/g;

    const TARGET_TAGS = new Set([
        'yt-live-chat-text-message-renderer',
        'yt-live-chat-paid-message-renderer',
        'yt-live-chat-membership-item-renderer',
        'yt-live-chat-paid-sticker-renderer',
        'yt-live-chat-auto-mod-message-renderer',
        'yt-live-chat-donation-announcement-renderer'
    ]);

    const MESSAGE_SELECTOR =
        'yt-live-chat-text-message-renderer,yt-live-chat-paid-message-renderer,yt-live-chat-membership-item-renderer,yt-live-chat-paid-sticker-renderer,yt-live-chat-auto-mod-message-renderer,yt-live-chat-donation-announcement-renderer';

    const prefetchCache = new Map();
    const textEncoder = new TextEncoder();

    let cachedAuthHeader = '';
    let cachedAuthAt = 0;
    let cachedContextRef = null;
    let cachedContextBody = '';
    let menuRequestSeq = 0;

    const returnFalse = () => false;
    const returnNull = () => null;

    function cachePrefetchEntry(params, menuRenderer) {
        if (!params || !menuRenderer) return;
        if (!prefetchCache.has(params) && prefetchCache.size >= MAX_PREFETCH_CACHE) {
            const oldestKey = prefetchCache.keys().next().value;
            prefetchCache.delete(oldestKey);
        }
        prefetchCache.set(params, menuRenderer);
    }

    function safeB64Decode(str) {
        if (!str) return '';
        try {
            const clean = decodeURIComponent(str).replace(/-/g, '+').replace(/_/g, '/');
            const unpadded = clean.replace(/=+$/, '');
            const padded = unpadded.padEnd(unpadded.length + ((4 - (unpadded.length % 4)) % 4), '=');
            return atob(padded);
        } catch {
            return '';
        }
    }

    function decodeChannelIdFromParams(params) {
        if (!params) return null;
        try {
            const outer = safeB64Decode(params);
            const proto = safeB64Decode(outer);
            const matches = proto.match(CHANNEL_ID_REGEX) ?? outer.match(CHANNEL_ID_REGEX);
            return matches ? matches[matches.length - 1] : null;
        } catch {
            return null;
        }
    }

    function generateMenuLinkItem(url, text, icon) {
        return {
            menuNavigationItemRenderer: {
                text: { runs: [{ text }] },
                icon: { iconType: icon },
                navigationEndpoint: {
                    commandMetadata: {
                        webCommandMetadata: {
                            url,
                            webPageType: 'WEB_PAGE_TYPE_CHANNEL',
                            rootVe: 83769
                        }
                    },
                    urlEndpoint: {
                        url,
                        target: 'TARGET_NEW_WINDOW'
                    }
                }
            }
        };
    }

    function resolveChannelIdFromData(data) {
        if (!data) return null;
        if (data.authorExternalChannelId) return data.authorExternalChannelId;
        const params = data.contextMenuEndpoint?.liveChatItemContextMenuEndpoint?.params;
        return params ? decodeChannelIdFromParams(params) : null;
    }

    function injectChannelMenuItem(menuRenderer, data) {
        if (!menuRenderer || menuRenderer._ytGoToChannelInjected) return;
        menuRenderer._ytGoToChannelInjected = true;

        const channelId = resolveChannelIdFromData(data);
        if (!channelId) return;

        if (!Array.isArray(menuRenderer.items)) {
            menuRenderer.items = [];
        }

        const items = menuRenderer.items;
        for (let i = 0; i < items.length; i++) {
            const nav = items[i]?.menuNavigationItemRenderer;
            if (
                nav?.icon?.iconType === 'ACCOUNT_CIRCLE' ||
                nav?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.webPageType === 'WEB_PAGE_TYPE_CHANNEL'
            ) {
                return;
            }
        }

        items.unshift(generateMenuLinkItem(`/channel/${channelId}`, 'Go to channel', 'ACCOUNT_CIRCLE'));
    }

    function getCookie(doc, name) {
        const cookie = doc.cookie;
        if (!cookie) return null;
        const prefix = name + '=';
        let idx = cookie.indexOf(prefix);
        while (idx !== -1) {
            if (idx === 0 || (cookie.charCodeAt(idx - 1) === 32 && cookie.charCodeAt(idx - 2) === 59)) {
                const start = idx + prefix.length;
                const end = cookie.indexOf(';', start);
                return end === -1 ? cookie.slice(start) : cookie.slice(start, end);
            }
            idx = cookie.indexOf(prefix, idx + 1);
        }
        return null;
    }

    async function sha1Hex(win, input) {
        const buf = await win.crypto.subtle.digest('SHA-1', textEncoder.encode(input));
        const bytes = new Uint8Array(buf);
        let hex = '';
        for (let i = 0; i < bytes.length; i++) {
            hex += bytes[i].toString(16).padStart(2, '0');
        }
        return hex;
    }

    async function getSapisidAuthHeader(win) {
        const now = Date.now();
        if (cachedAuthHeader && now - cachedAuthAt < AUTH_CACHE_TTL_MS) {
            return cachedAuthHeader;
        }

        const doc = win.document;
        if (!doc || !win.crypto?.subtle) return '';

        const sapisid3p = getCookie(doc, '__Secure-3PAPISID');
        const sapisid = getCookie(doc, 'SAPISID') || sapisid3p;
        const sapisid1p = getCookie(doc, '__Secure-1PAPISID');
        if (!sapisid && !sapisid1p && !sapisid3p) return '';

        const ts = Math.floor(now / 1000);
        const parts = [];
        try {
            if (sapisid) {
                parts.push(`SAPISIDHASH ${ts}_${await sha1Hex(win, `${ts} ${sapisid} ${ORIGIN}`)}`);
            }
            if (sapisid1p) {
                parts.push(`SAPISID1PHASH ${ts}_${await sha1Hex(win, `${ts} ${sapisid1p} ${ORIGIN}`)}`);
            }
            if (sapisid3p) {
                parts.push(`SAPISID3PHASH ${ts}_${await sha1Hex(win, `${ts} ${sapisid3p} ${ORIGIN}`)}`);
            }
        } catch {
            return '';
        }

        cachedAuthHeader = parts.join(' ');
        cachedAuthAt = now;
        return cachedAuthHeader;
    }

    function getSerializedContextBody(win) {
        const ctx = win.ytcfg?.get?.('INNERTUBE_CONTEXT') || win.yt?.config_?.INNERTUBE_CONTEXT;
        if (!ctx) return '';
        if (ctx !== cachedContextRef) {
            cachedContextRef = ctx;
            cachedContextBody = JSON.stringify({ context: ctx });
        }
        return cachedContextBody;
    }

    async function getAuthHeaders(win) {
        const cfg = win.ytcfg;
        const ytCfg = win.yt?.config_;
        const headers = {
            'Content-Type': 'application/json',
            'X-Goog-Visitor-Id': cfg?.get?.('VISITOR_DATA') || ytCfg?.VISITOR_DATA || '',
            'X-YouTube-Client-Name': '1',
            'X-YouTube-Client-Version': cfg?.get?.('INNERTUBE_CLIENT_VERSION') || ytCfg?.INNERTUBE_CLIENT_VERSION || '2.20261105.05.01',
            'X-Origin': ORIGIN
        };

        const auth = await getSapisidAuthHeader(win);
        if (auth) headers['Authorization'] = auth;

        const idToken = cfg?.get?.('ID_TOKEN') || ytCfg?.ID_TOKEN;
        if (idToken) headers['X-YouTube-Identity-Token'] = idToken;

        return headers;
    }

    function prefetchContextMenu(params, data, win) {
        if (!params || prefetchCache.has(params)) return prefetchCache.get(params);

        const body = getSerializedContextBody(win);
        if (!body) return null;

        const url = `${ORIGIN}/youtubei/v1/live_chat/get_item_context_menu?params=${encodeURIComponent(params)}&pbj=1&prettyPrint=false`;

        const fetchPromise = getAuthHeaders(win).then((headers) =>
            win.fetch(url, {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body
            })
        ).then((response) => {
            if (!response.ok) return null;
            return response.json();
        }).then((parsed) => {
            if (!parsed) {
                prefetchCache.delete(params);
                return null;
            }
            const root = parsed.response ?? parsed;
            const menuRenderer = root?.liveChatItemContextMenuSupportedRenderers?.menuRenderer;
            if (!menuRenderer || !Array.isArray(menuRenderer.items) || menuRenderer.items.length === 0) {
                prefetchCache.delete(params);
                return null;
            }

            injectChannelMenuItem(menuRenderer, data);
            cachePrefetchEntry(params, menuRenderer);
            return menuRenderer;
        }).catch(() => {
            prefetchCache.delete(params);
            return null;
        });

        prefetchCache.set(params, fetchPromise);
        return fetchPromise;
    }

    function isMenuTriggerEvent(e) {
        const target = e.target;
        if (target && typeof target.closest === 'function' && target.closest('#menu-button, #menu')) {
            return true;
        }
        if (typeof e.composedPath === 'function') {
            const path = e.composedPath();
            for (let i = 0; i < path.length; i++) {
                const id = path[i].id;
                if (id === 'menu-button' || id === 'menu') return true;
            }
        }
        return false;
    }

    function patchControllerProto(pc) {
        if (!pc) return false;
        const proto = Object.getPrototypeOf(pc);
        if (!proto) return false;
        if (proto._ytChatPatched) return true;
        proto._ytChatPatched = true;

        if (typeof proto.shouldSupportWholeItemClick === 'function') {
            proto.shouldSupportWholeItemClick = returnFalse;
        }

        if (typeof proto.computeWholeMessageClickable === 'function') {
            proto.computeWholeMessageClickable = returnNull;
        }

        if (typeof proto.showContextMenu_ === 'function') {
            const origShowMenu_ = proto.showContextMenu_;
            proto.showContextMenu_ = function (menuRenderer) {
                if (menuRenderer) {
                    injectChannelMenuItem(menuRenderer, this.data);
                    const params = this.data?.contextMenuEndpoint?.liveChatItemContextMenuEndpoint?.params;
                    if (params && !prefetchCache.has(params) && Array.isArray(menuRenderer.items) && menuRenderer.items.length > 0) {
                        cachePrefetchEntry(params, menuRenderer);
                    }
                }
                return origShowMenu_.call(this, menuRenderer);
            };
        }

        if (typeof proto.showContextMenu === 'function') {
            const origShow = proto.showContextMenu;
            proto.showContextMenu = function (e) {
                const data = this.data;
                const endpoint = data?.contextMenuEndpoint;
                if (!endpoint) return;

                if (e && e.target) {
                    if (!isMenuTriggerEvent(e)) return;
                    e.stopPropagation();
                }

                const reqSeq = ++menuRequestSeq;
                const params = endpoint.liveChatItemContextMenuEndpoint?.params;
                if (params) {
                    const cached = prefetchCache.get(params);
                    if (cached) {
                        if (cached instanceof Promise) {
                            const self = this;
                            cached.then((menuRenderer) => {
                                if (reqSeq !== menuRequestSeq) return;
                                if (menuRenderer) {
                                    self.showContextMenu_(menuRenderer);
                                } else if (typeof self.fetchContextMenu === 'function') {
                                    self.fetchContextMenu();
                                } else {
                                    origShow.call(self);
                                }
                            });
                            return;
                        }
                        this.showContextMenu_(cached);
                        return;
                    }
                }

                // Direct fetchContextMenu() completely bypasses YouTube's 1000ms debounce without touching ytcfg
                if (typeof this.fetchContextMenu === 'function') {
                    this.fetchContextMenu();
                } else {
                    origShow.call(this);
                }
            };
        }

        return true;
    }

    function wrapConnectedOnce(ctor) {
        const elProto = ctor?.prototype;
        if (!elProto || elProto._ytChatConnectedWrapped) return;
        elProto._ytChatConnectedWrapped = true;

        const origConnected = elProto.connectedCallback;
        elProto.connectedCallback = function () {
            const pcBefore = this.inst || this.polymerController;
            if (pcBefore && patchControllerProto(pcBefore)) {
                elProto.connectedCallback = origConnected;
                return origConnected?.apply(this, arguments);
            }
            const res = origConnected?.apply(this, arguments);
            const pcAfter = this.inst || this.polymerController;
            if (pcAfter && patchControllerProto(pcAfter)) {
                elProto.connectedCallback = origConnected;
            }
            return res;
        };
    }

    function initControllerPatching(win) {
        function injectCursorStyles() {
            const doc = win.document;
            if (!doc || doc.getElementById('yt-chat-cursor-fix')) return;
            const parent = doc.head || doc.documentElement;
            if (!parent) return;
            const style = doc.createElement('style');
            style.id = 'yt-chat-cursor-fix';
            style.textContent =
                'yt-live-chat-text-message-renderer[whole-message-clickable],' +
                'yt-live-chat-paid-message-renderer[whole-message-clickable],' +
                'yt-live-chat-membership-item-renderer[whole-message-clickable],' +
                'yt-live-chat-paid-sticker-renderer[whole-message-clickable]{cursor:default!important}' +
                'yt-live-chat-text-message-renderer #message,' +
                'yt-live-chat-paid-message-renderer #message{cursor:text}' +
                'yt-live-chat-text-message-renderer #message a,' +
                'yt-live-chat-paid-message-renderer #message a,' +
                'yt-live-chat-text-message-renderer #menu-button,' +
                'yt-live-chat-paid-message-renderer #menu-button{cursor:pointer!important}';
            parent.appendChild(style);
        }

        if (win.customElements && typeof win.customElements.define === 'function') {
            const origDefine = win.customElements.define;
            win.customElements.define = function (name, constructor) {
                if (typeof name === 'string' && TARGET_TAGS.has(name)) {
                    wrapConnectedOnce(constructor);
                }
                return origDefine.apply(this, arguments);
            };
        }

        const patchExisting = () => {
            injectCursorStyles();
            const doc = win.document;
            if (!doc) return;
            for (const tag of TARGET_TAGS) {
                const el = doc.querySelector(tag);
                if (el) {
                    const pc = el.inst || el.polymerController;
                    if (pc && patchControllerProto(pc)) continue;
                }
                const ctor = win.customElements?.get(tag);
                if (ctor) wrapConnectedOnce(ctor);
            }
        };

        if (win.document?.readyState === 'loading') {
            win.document.addEventListener('DOMContentLoaded', patchExisting, { once: true });
        } else {
            patchExisting();
        }
        injectCursorStyles();
    }

    function initHoverPrefetch(win) {
        if (win._ytChatHoverPrefetchAttached) return;
        win._ytChatHoverPrefetchAttached = true;

        const doc = win.document;
        if (!doc) return;

        let lastHoveredItem = null;
        let lastHoveredPrefetched = false;
        let hoverTimer = 0;

        const clearHoverTimer = () => {
            if (hoverTimer) {
                win.clearTimeout(hoverTimer);
                hoverTimer = 0;
            }
        };

        const getItemParams = (item) => {
            const data = item.data ?? item.__data?.data;
            const params = data?.contextMenuEndpoint?.liveChatItemContextMenuEndpoint?.params;
            return params ? { params, data } : null;
        };

        const onPointerOver = (e) => {
            const target = e.target;
            if (!target || target.nodeType !== 1) return;

            if (lastHoveredItem && lastHoveredItem.isConnected && lastHoveredItem.contains(target)) {
                if (lastHoveredPrefetched) return;
                if (target.closest('#menu-button, #menu')) {
                    clearHoverTimer();
                    const info = getItemParams(lastHoveredItem);
                    lastHoveredPrefetched = true;
                    if (info && !prefetchCache.has(info.params)) {
                        prefetchContextMenu(info.params, info.data, win);
                    }
                }
                return;
            }

            clearHoverTimer();
            const item = target.closest(MESSAGE_SELECTOR);
            lastHoveredItem = item;
            lastHoveredPrefetched = false;
            if (!item) return;

            const info = getItemParams(item);
            if (!info || prefetchCache.has(info.params)) {
                lastHoveredPrefetched = true;
                return;
            }

            if (target.closest('#menu-button, #menu')) {
                lastHoveredPrefetched = true;
                prefetchContextMenu(info.params, info.data, win);
                return;
            }

            hoverTimer = win.setTimeout(() => {
                hoverTimer = 0;
                if (lastHoveredItem === item && item.isConnected) {
                    lastHoveredPrefetched = true;
                    if (!prefetchCache.has(info.params)) {
                        prefetchContextMenu(info.params, info.data, win);
                    }
                }
            }, HOVER_INTENT_MS);
        };

        const onPointerDown = (e) => {
            const target = e.target;
            if (!target || target.nodeType !== 1 || !target.closest('#menu-button, #menu')) return;
            clearHoverTimer();

            const item = (lastHoveredItem && lastHoveredItem.isConnected && lastHoveredItem.contains(target))
                ? lastHoveredItem
                : target.closest(MESSAGE_SELECTOR);
            if (!item) return;

            const info = getItemParams(item);
            if (info && !prefetchCache.has(info.params)) {
                lastHoveredPrefetched = true;
                prefetchContextMenu(info.params, info.data, win);
            }
        };

        const onPointerLeave = () => {
            clearHoverTimer();
            lastHoveredItem = null;
            lastHoveredPrefetched = false;
        };

        doc.addEventListener('pointerover', onPointerOver, { passive: true, capture: true });
        doc.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
        doc.addEventListener('pointerleave', onPointerLeave, { passive: true });
    }

    function initWindow(win) {
        if (!win || win._ytChatGoToChannelInitialized) return;
        win._ytChatGoToChannelInitialized = true;

        initControllerPatching(win);
        initHoverPrefetch(win);
    }

    const targetWin = window.wrappedJSObject || window;
    const pathname = targetWin.location.pathname;
    if (pathname === '/live_chat' || pathname === '/live_chat_replay') {
        initWindow(targetWin);
    }
})();
