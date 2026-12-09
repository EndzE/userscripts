// ==UserScript==
// @name         YouTube - Default To Live Chat
// @namespace    https://github.com/EndzE
// @version      2.0.0
// @description  Automatically loads YouTube Live Chat instead of Top Chat on the first request, with zero polling and near-zero CPU overhead.
// @author       EndzE
// @license      MIT
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @homepageURL  https://github.com/EndzE/userscripts
// @supportURL   https://github.com/EndzE/userscripts/issues
// @match        https://*.youtube.com/*
// @grant        none
// @noframes
// @run-at       document-start
// @downloadURL  https://raw.githubusercontent.com/EndzE/userscripts/main/youtube-default-to-live-chat.user.js
// @updateURL    https://raw.githubusercontent.com/EndzE/userscripts/main/youtube-default-to-live-chat.user.js
// ==/UserScript==

(function () {
    'use strict';

    const LIVE_OUTER_FIELD = 119693434;
    const REPLAY_OUTER_FIELD = 156074452;
    const LIVE_FILTER_SUBFIELD = 16;
    const REPLAY_FILTER_SUBFIELD = 14;
    const FILTER_MODE_ALL = 1;
    const FILTER_MODE_TOP = 4;
    const FALLBACK_TIMEOUT_MS = 10000;

    function readVarint(buf, i) {
        let val = 0;
        let shift = 0;
        while (i < buf.length && shift <= 49) {
            const b = buf[i++];
            val += (b & 0x7f) * (shift < 28 ? (1 << shift) : Math.pow(2, shift));
            if ((b & 0x80) === 0) return [val, i];
            shift += 7;
        }
        return [val, buf.length];
    }

    function skipField(buf, i, wire) {
        if (wire === 0) return readVarint(buf, i)[1];
        if (wire === 1) return i + 8;
        if (wire === 2) {
            const [len, next] = readVarint(buf, i);
            return next + len;
        }
        if (wire === 5) return i + 4;
        return buf.length;
    }

    // Flips the 1-byte protobuf filter mode (4 = Top Chat -> 1 = Live Chat)
    // inside YouTube's reloadContinuationData token before the chat iframe loads.
    function patchContinuation(tok) {
        if (typeof tok !== 'string' || !tok) return { status: 'unknown' };
        try {
            const unquoted = decodeURIComponent(tok);
            const wasEncoded = unquoted !== tok;
            const hadPad = unquoted.endsWith('=');
            const b64 = unquoted.replace(/-/g, '+').replace(/_/g, '/');
            const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
            const bin = atob(b64 + pad);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

            let status = 'unknown';
            let i = 0;
            while (i < bytes.length && status === 'unknown') {
                const [tag, ni] = readVarint(bytes, i);
                const field = Math.floor(tag / 8);
                const wire = tag & 7;
                i = ni;
                if (wire === 2 && (field === LIVE_OUTER_FIELD || field === REPLAY_OUTER_FIELD)) {
                    const [len, si] = readVarint(bytes, i);
                    const end = si + len;
                    if (end > bytes.length) break;
                    const targetSub = field === LIVE_OUTER_FIELD ? LIVE_FILTER_SUBFIELD : REPLAY_FILTER_SUBFIELD;
                    let j = si;
                    while (j < end && status === 'unknown') {
                        const [stag, nj] = readVarint(bytes, j);
                        const sfield = Math.floor(stag / 8);
                        const swire = stag & 7;
                        j = nj;
                        if (swire === 2 && sfield === targetSub) {
                            const [slen, sj] = readVarint(bytes, j);
                            const send = sj + slen;
                            if (send > end) break;
                            let k = sj;
                            while (k < send) {
                                const [ktag, nk] = readVarint(bytes, k);
                                const kfield = Math.floor(ktag / 8);
                                const kwire = ktag & 7;
                                k = nk;
                                if (kwire === 0 && kfield === 1) {
                                    const pos = k;
                                    const [val, nk2] = readVarint(bytes, k);
                                    if (val === FILTER_MODE_TOP && nk2 === pos + 1) {
                                        bytes[pos] = FILTER_MODE_ALL;
                                        status = 'patched';
                                    } else if (val === FILTER_MODE_ALL) {
                                        status = 'already_live';
                                    }
                                    break;
                                }
                                k = skipField(bytes, k, kwire);
                            }
                            j = send;
                        } else {
                            j = skipField(bytes, j, swire);
                        }
                    }
                    i = end;
                } else {
                    i = skipField(bytes, i, wire);
                }
            }

            if (status !== 'patched') return { status };

            let out = '';
            for (let x = 0; x < bytes.length; x++) out += String.fromCharCode(bytes[x]);
            let outB64 = btoa(out).replace(/\+/g, '-').replace(/\//g, '_');
            if (!hadPad && b64.length % 4 !== 0) outB64 = outB64.replace(/=+$/, '');
            return {
                status: 'patched',
                token: wasEncoded ? encodeURIComponent(outB64) : outB64
            };
        } catch {
            return { status: 'unknown' };
        }
    }

    function isLiveChatSelected(anchor) {
        return (
            anchor.classList.contains('iron-selected') ||
            anchor.getAttribute('aria-selected') === 'true'
        );
    }

    function clickLiveChatInDoc(doc) {
        const subMenu = doc?.getElementById('live-chat-view-selector-sub-menu');
        if (!subMenu) return false;
        const items = subMenu.querySelectorAll('tp-yt-paper-listbox > a.yt-simple-endpoint');
        if (items.length < 2) return false;
        const liveChatAnchor = items[1];
        if (!isLiveChatSelected(liveChatAnchor)) {
            (liveChatAnchor.querySelector('tp-yt-paper-item') || liveChatAnchor).click();
        }
        return true;
    }

    function observeChatDoc(doc) {
        if (!doc || clickLiveChatInDoc(doc)) return;
        const root = doc.body || doc.documentElement;
        if (!root) return;
        const obs = new MutationObserver(() => {
            if (clickLiveChatInDoc(doc)) {
                obs.disconnect();
                clearTimeout(timer);
            }
        });
        obs.observe(root, { childList: true, subtree: true });
        const timer = setTimeout(() => obs.disconnect(), FALLBACK_TIMEOUT_MS);
    }

    // Popout chat (top-level /live_chat or /live_chat_replay window)
    if (window.location.pathname.startsWith('/live_chat')) {
        let needsPopoutSwitch = false;

        function preparePopoutData(val) {
            const lcr = val?.contents?.liveChatRenderer || val?.continuationContents?.liveChatContinuation;
            const items = lcr?.header?.liveChatHeaderRenderer?.viewSelector?.sortFilterSubMenuRenderer?.subMenuItems;
            if (items?.length >= 2 && !items[1].selected) {
                // Drop initial Top Chat messages so Polymer skips rendering DOM nodes that will be discarded
                if (Array.isArray(lcr.actions)) lcr.actions = [];
                needsPopoutSwitch = true;
            }
        }

        if (window.ytInitialData) preparePopoutData(window.ytInitialData);
        try {
            let _ytInitialData = window.ytInitialData;
            Object.defineProperty(window, 'ytInitialData', {
                configurable: true,
                enumerable: true,
                get() { return _ytInitialData; },
                set(val) {
                    preparePopoutData(val);
                    _ytInitialData = val;
                }
            });
        } catch {
            // Non-configurable; already inspected above
        }

        const runPopoutSwitch = () => {
            if (needsPopoutSwitch) observeChatDoc(document);
        };
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', runPopoutSwitch, { once: true });
        } else {
            runPopoutSwitch();
        }
        return;
    }

    // Self-healing fallback: only activates if YouTube ever changes the continuation protobuf schema.
    let fallbackActive = false;
    function enableFallback() {
        if (fallbackActive) return;
        fallbackActive = true;

        const hookIframe = () => {
            const iframe = document.querySelector('iframe#chatframe');
            if (!iframe) return false;
            if (!iframe.__defaultLiveChatHooked) {
                iframe.__defaultLiveChatHooked = true;
                iframe.addEventListener('load', () => {
                    try {
                        const doc = iframe.contentDocument;
                        if (doc && doc.location?.href && doc.location.href !== 'about:blank') {
                            observeChatDoc(doc);
                        }
                    } catch {
                        // Cross-origin guard
                    }
                });
            }
            try {
                const doc = iframe.contentDocument;
                if (doc && doc.readyState !== 'loading' && doc.location?.href && doc.location.href !== 'about:blank') {
                    observeChatDoc(doc);
                }
            } catch {
                // Cross-origin guard
            }
            return true;
        };

        const run = () => {
            if (hookIframe()) return;
            const root = document.body || document.documentElement;
            if (!root) return;
            const obs = new MutationObserver(() => {
                if (hookIframe()) {
                    obs.disconnect();
                    clearTimeout(timer);
                }
            });
            obs.observe(root, { childList: true, subtree: true });
            const timer = setTimeout(() => obs.disconnect(), FALLBACK_TIMEOUT_MS);
        };

        window.addEventListener('yt-page-data-updated', run);
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', run, { once: true });
        } else {
            run();
        }
    }

    function patchPageData(data) {
        const contents = data?.contents;
        if (!contents) return;
        const lcr =
            contents.twoColumnWatchNextResults?.conversationBar?.liveChatRenderer ||
            contents.singleColumnWatchNextResults?.conversationBar?.liveChatRenderer;
        if (!lcr) return;

        const rcd = lcr.continuations?.[0]?.reloadContinuationData;
        if (!rcd?.continuation) return;

        const res = patchContinuation(rcd.continuation);
        if (res.status === 'patched') {
            rcd.continuation = res.token;
        } else if (res.status === 'unknown') {
            enableFallback();
        }
    }

    // 1. Cold page loads: intercept ytInitialData before Polymer reads it
    if (window.ytInitialData) patchPageData(window.ytInitialData);
    try {
        let _ytInitialData = window.ytInitialData;
        Object.defineProperty(window, 'ytInitialData', {
            configurable: true,
            enumerable: true,
            get() { return _ytInitialData; },
            set(val) {
                patchPageData(val);
                _ytInitialData = val;
            }
        });
    } catch {
        // Already defined as non-configurable; handled above
    }

    // 2. SPA navigations: capture phase runs before ytd-app updates ytd-live-chat-frame
    window.addEventListener(
        'yt-page-data-fetched',
        (e) => patchPageData(e.detail?.pageData?.response),
        true
    );
})();