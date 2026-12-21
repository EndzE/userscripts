// ==UserScript==
// @name         Twitch - AutoUnfollower
// @namespace    https://github.com/EndzE
// @version      1.6.1
// @description  Automates unfollowing Twitch channels on the following directory with per-card exception buttons, native Twitch styling, and reliable pagination detection.
// @author       EndzE
// @license      MIT
// @icon         data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="60" height="60" x="2" y="2" fill="%230e0e10" stroke="%239147ff" stroke-width="2.5" rx="14"/><path fill="%239147ff" d="M30 21c-3-6-11-8-16.5-4-5 3.5-5 11.5-.5 16.5L29.5 51l-3-12 5-6-5-6Z"/><path fill="%23bf94ff" d="m35 22-3.5 6 5 6-5 6L34 51.5l17.5-17c4.5-5 4.5-13-.5-16.5-5.5-4-13-2-16 4"/></svg>
// @homepageURL  https://github.com/EndzE/userscripts
// @supportURL   https://github.com/EndzE/userscripts/issues
// @match        https://www.twitch.tv/*
// @grant        GM_getValue
// @grant        GM_setValue
// @noframes
// @run-at       document-end
// @downloadURL  https://raw.githubusercontent.com/EndzE/userscripts/main/twitch-autounfollower.user.js
// @updateURL    https://raw.githubusercontent.com/EndzE/userscripts/main/twitch-autounfollower.user.js
// ==/UserScript==

(function () {
    'use strict';

    const TARGET_PATH = '/directory/following/channels';
    const STORAGE_KEY = 'unfollow_exceptions';
    const CARD_SELECTOR = '.channel-follow-listing--card, div[data-target="directory-channel-card"]';
    const SCROLLER_SELECTOR = '[data-a-target="root-scroller"]';
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const SHIELD_PLUS_D = 'M12 2 4 5.5v6c0 5.05 3.41 9.76 8 11 4.59-1.24 8-5.95 8-11v-6zm-1 5.5h2v3h3v2h-3v3h-2v-3H8v-2h3z';
    const SHIELD_CHECK_D = 'M12 2 4 5.5v6c0 5.05 3.41 9.76 8 11 4.59-1.24 8-5.95 8-11v-6zm4.7 7.2-6 6L7.5 12l1.4-1.4 1.8 1.8 4.6-4.6z';
    const LABEL_ADD = 'Add to exceptions';
    const LABEL_REMOVE = 'In exceptions (click to remove)';

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    // In-memory exception cache (zero GM_getValue calls on hot paths)
    let exceptionsList = [];
    let exceptionsSet = new Set();

    // Cached channel keys per card element (auto-GC'd when React unmounts cards)
    const cardKeysCache = new WeakMap();

    // Runtime & lifecycle state
    let isOnTargetPage = false;
    let isRunning = false;
    let consecutiveEmptyScans = 0;

    // Scoped observers & delegated interaction state
    let bootstrapObserver = null;
    let towerObserver = null;
    let sectionObserver = null;
    let observedTower = null;
    let overflowResizeObserver = null;
    let overflowKickTimer = 0;
    let overflowKickCount = 0;
    let lastKickedCardCount = -1;
    let delegationActive = false;
    let activeHoverCard = null;

    // Pre-built button prototypes (built once, cloned or reused with zero DOM construction cost)
    let hoverBtn = null;
    let pinnedTemplate = null;

    function loadExceptionsFromStorage() {
        const raw = GM_getValue(STORAGE_KEY, []);
        const normalized = [];
        const seen = new Set();
        if (Array.isArray(raw)) {
            for (let i = 0; i < raw.length; i++) {
                const v = typeof raw[i] === 'string' ? raw[i].trim().toLowerCase() : '';
                if (v && !seen.has(v)) {
                    seen.add(v);
                    normalized.push(v);
                }
            }
        }
        exceptionsList = normalized;
        exceptionsSet = seen;
    }

    function saveExceptions(list) {
        const normalized = [];
        const seen = new Set();
        for (let i = 0; i < list.length; i++) {
            const v = list[i].trim().toLowerCase();
            if (v && !seen.has(v)) {
                seen.add(v);
                normalized.push(v);
            }
        }
        exceptionsList = normalized;
        exceptionsSet = seen;
        GM_setValue(STORAGE_KEY, normalized);
    }

    function getCardChannelKeys(card) {
        const cached = cardKeysCache.get(card);
        if (cached) return cached;

        const nameEl = card.querySelector('strong, [data-a-target="user-card-username"]');
        const displayName = nameEl ? nameEl.textContent.trim().toLowerCase() : '';
        const link = card.querySelector('a[href^="/"]');
        let login = '';
        if (link) {
            const href = link.getAttribute('href');
            if (href) {
                const start = href.charCodeAt(0) === 47 ? 1 : 0;
                const slash = href.indexOf('/', start);
                login = (slash === -1 ? href.slice(start) : href.slice(start, slash)).trim().toLowerCase();
            }
        }
        const primary = displayName || login;
        const keys = { displayName, login, primary };
        if (primary) cardKeysCache.set(card, keys);
        return keys;
    }

    function isCardExcepted(keys) {
        return exceptionsSet.size > 0 && Boolean(
            (keys.displayName && exceptionsSet.has(keys.displayName)) ||
            (keys.login && exceptionsSet.has(keys.login))
        );
    }

    function buildButtonElement(isExcepted) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = isExcepted ? 'um-card-exc-btn is-excepted' : 'um-card-exc-btn';
        const label = isExcepted ? LABEL_REMOVE : LABEL_ADD;
        btn.setAttribute('aria-pressed', isExcepted ? 'true' : 'false');
        btn.setAttribute('aria-label', label);
        btn.setAttribute('data-tooltip', label);

        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', '20');
        svg.setAttribute('height', '20');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');

        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('fill', 'currentColor');
        path.setAttribute('fill-rule', 'evenodd');
        path.setAttribute('clip-rule', 'evenodd');
        path.setAttribute('d', isExcepted ? SHIELD_CHECK_D : SHIELD_PLUS_D);

        svg.appendChild(path);
        btn.appendChild(svg);
        return btn;
    }

    function ensureButtonTemplates() {
        if (!hoverBtn) hoverBtn = buildButtonElement(false);
        if (!pinnedTemplate) pinnedTemplate = buildButtonElement(true);
    }

    function detachHoverBtn() {
        if (hoverBtn && hoverBtn.parentNode) {
            hoverBtn.remove();
        }
        activeHoverCard = null;
    }

    function mountHoverBtn(userCard) {
        ensureButtonTemplates();
        if (userCard.dataset.umExc === '1') {
            if (activeHoverCard === userCard) detachHoverBtn();
            return;
        }
        if (activeHoverCard === userCard && hoverBtn.parentNode === userCard) return;
        activeHoverCard = userCard;
        userCard.appendChild(hoverBtn);
    }

    // Dirty-checked sync for a single card: zero DOM writes unless pinned state changed
    function syncCardPinnedState(card) {
        const keys = getCardChannelKeys(card);
        if (!keys.primary) return;

        const userCard = card.querySelector('.user-card') || card;
        const shouldPin = isCardExcepted(keys);
        const isPinned = userCard.dataset.umExc === '1';

        if (shouldPin === isPinned) return;

        if (shouldPin) {
            if (activeHoverCard === userCard) detachHoverBtn();
            ensureButtonTemplates();
            userCard.dataset.umExc = '1';
            userCard.appendChild(pinnedTemplate.cloneNode(true));
        } else {
            delete userCard.dataset.umExc;
            const pinned = userCard.querySelector(':scope > .um-card-exc-btn.is-excepted');
            if (pinned) pinned.remove();
        }
    }

    function syncAllPinnedCards() {
        const root = observedTower && observedTower.isConnected ? observedTower : document;
        if (root === observedTower) {
            const children = observedTower.children;
            for (let i = 0; i < children.length; i++) {
                const el = children[i];
                if (el.classList.contains('channel-follow-listing--card') || el.getAttribute('data-target') === 'directory-channel-card') {
                    syncCardPinnedState(el);
                }
            }
        } else {
            const cards = document.querySelectorAll(CARD_SELECTOR);
            for (let i = 0; i < cards.length; i++) {
                syncCardPinnedState(cards[i]);
            }
        }
    }

    function toggleCardException(card, userCard) {
        const keys = getCardChannelKeys(card);
        if (!keys.primary) return;

        const wasExcepted = isCardExcepted(keys);
        if (wasExcepted) {
            saveExceptions(exceptionsList.filter(x => x !== keys.displayName && x !== keys.login));
        } else {
            saveExceptions([...exceptionsList, keys.primary]);
        }

        renderExceptions();
        syncCardPinnedState(card);

        // If just un-excepted while pointer is still on the card, immediately keep hover button visible
        if (wasExcepted && userCard && userCard.isConnected && userCard.matches(':hover')) {
            mountHoverBtn(userCard);
        }
    }

    // Delegated pointer/focus/click handlers (0 per-card closures, 0 idle overhead)
    function onPointerOver(e) {
        const target = e.target;
        if (!(target instanceof Element)) return;
        const userCard = target.closest('.user-card');
        if (!userCard) return;
        if (userCard === activeHoverCard) return;
        if (!userCard.closest(CARD_SELECTOR)) return;
        mountHoverBtn(userCard);
    }

    function onPointerOut(e) {
        if (!activeHoverCard) return;
        const related = e.relatedTarget;
        if (related instanceof Node && activeHoverCard.contains(related)) return;
        if (document.activeElement === hoverBtn) return;
        detachHoverBtn();
    }

    function onFocusIn(e) {
        const target = e.target;
        if (!(target instanceof Element)) return;
        const userCard = target.closest('.user-card');
        if (!userCard || !userCard.closest(CARD_SELECTOR)) return;
        mountHoverBtn(userCard);
    }

    function onFocusOut(e) {
        if (!activeHoverCard) return;
        const related = e.relatedTarget;
        if (related instanceof Node && activeHoverCard.contains(related)) return;
        if (activeHoverCard.matches(':hover')) return;
        detachHoverBtn();
    }

    function onDelegatedClick(e) {
        const target = e.target;
        if (!(target instanceof Element)) return;
        const btn = target.closest('.um-card-exc-btn');
        if (!btn) return;
        const card = btn.closest(CARD_SELECTOR);
        if (!card) return;
        const userCard = btn.parentElement;
        e.preventDefault();
        e.stopPropagation();
        toggleCardException(card, userCard);
    }

    function attachDelegation() {
        if (delegationActive) return;
        delegationActive = true;
        document.addEventListener('pointerover', onPointerOver, { passive: true });
        document.addEventListener('pointerout', onPointerOut, { passive: true });
        document.addEventListener('focusin', onFocusIn, { passive: true });
        document.addEventListener('focusout', onFocusOut, { passive: true });
        document.addEventListener('click', onDelegatedClick, true);
    }

    function detachDelegation() {
        if (!delegationActive) return;
        delegationActive = false;
        document.removeEventListener('pointerover', onPointerOver);
        document.removeEventListener('pointerout', onPointerOut);
        document.removeEventListener('focusin', onFocusIn);
        document.removeEventListener('focusout', onFocusOut);
        document.removeEventListener('click', onDelegatedClick, true);
        detachHoverBtn();
    }

    // Direct-refresh unsticker: Twitch's ScrollableProvider can miss its mount visibility check
    // (or lose it after an adblocked directory ad slot collapses), trapping the grid at 15 cards
    // with scrollHeight === clientHeight (no scrollbar). Uses ResizeObserver (zero reflow, zero polling)
    // and auto-disconnects once scrollable or confirmed complete.
    function stopOverflowUnsticker() {
        if (overflowResizeObserver) {
            overflowResizeObserver.disconnect();
            overflowResizeObserver = null;
        }
        if (overflowKickTimer) {
            clearTimeout(overflowKickTimer);
            overflowKickTimer = 0;
        }
    }

    function resolveCurrentFiber(fiber) {
        if (!fiber || !fiber.alternate) return fiber;
        let r = fiber;
        let hops = 0;
        while (r.return && hops < 300) {
            r = r.return;
            hops++;
        }
        if (r.tag === 3 && r.stateNode && r.stateNode.current) {
            return r === r.stateNode.current ? fiber : fiber.alternate;
        }
        return fiber;
    }

    // Reads Twitch's own React/Apollo pagination state directly from .tw-tower's live committed fiber tree
    // (server-authoritative pageInfo.hasNextPage, in-flight loading/hasPendingRequest, error, and loadMore).
    // Returns null safely if Twitch's internals change or sandbox hides expando properties.
    function getTwitchPaginationState() {
        const tower = (observedTower && observedTower.isConnected)
            ? observedTower
            : document.querySelector('.tw-tower');
        if (!tower) return null;

        let fiber = null;
        const keys = Object.keys(tower);
        for (let i = 0; i < keys.length; i++) {
            if (keys[i].startsWith('__reactFiber$')) {
                fiber = resolveCurrentFiber(tower[keys[i]]);
                break;
            }
        }
        if (!fiber) return null;

        let f = fiber;
        for (let i = 0; i < 15 && f; i++) {
            const p = f.memoizedProps;
            if (p && typeof p.hasNextPage === 'boolean' && typeof p.loadMore === 'function') {
                const infInst = f.child && f.child.sibling && f.child.sibling.child
                    ? f.child.sibling.child.stateNode
                    : null;
                return {
                    hasNextPage: p.hasNextPage,
                    loading: Boolean(p.loading),
                    error: Boolean(p.error),
                    hasPendingRequest: infInst ? Boolean(infInst.hasPendingRequest) : false,
                    infLoadedMore: infInst && infInst.state ? Boolean(infInst.state.loadedMore) : true,
                    loadMore: p.loadMore,
                    followEdgeLen: Array.isArray(p.followEdge) ? p.followEdge.length : null,
                };
            }
            f = f.return;
        }
        return null;
    }

    function checkAndKickStuckLoader(tower) {
        if (!isOnTargetPage || !tower || !tower.isConnected) {
            stopOverflowUnsticker();
            return;
        }
        const pg = getTwitchPaginationState();
        if (pg && !pg.hasNextPage) {
            stopOverflowUnsticker();
            return;
        }
        const scroller = document.querySelector(SCROLLER_SELECTOR);
        if (!scroller) return;

        // Already overflowing/scrollable -> Twitch's native scroll pagination works normally
        if (scroller.scrollHeight > scroller.clientHeight + 2) {
            stopOverflowUnsticker();
            return;
        }

        const trigger = document.querySelector('.scrollable-trigger__wrapper');
        if (!trigger) return;

        const cardCount = tower.querySelectorAll(CARD_SELECTOR).length;
        if (cardCount === 0) return;

        if (overflowKickCount >= 3 || cardCount === lastKickedCardCount) {
            return;
        }

        if (overflowKickTimer) clearTimeout(overflowKickTimer);
        overflowKickTimer = setTimeout(() => {
            overflowKickTimer = 0;
            if (!isOnTargetPage || !tower.isConnected) {
                stopOverflowUnsticker();
                return;
            }
            const curPg = getTwitchPaginationState();
            if (curPg && !curPg.hasNextPage) {
                stopOverflowUnsticker();
                return;
            }
            const curScroller = document.querySelector(SCROLLER_SELECTOR);
            if (!curScroller || curScroller.scrollHeight > curScroller.clientHeight + 2) {
                stopOverflowUnsticker();
                return;
            }
            const curCount = tower.querySelectorAll(CARD_SELECTOR).length;
            if (curCount === 0 || curCount === lastKickedCardCount || overflowKickCount >= 3) {
                stopOverflowUnsticker();
                return;
            }
            lastKickedCardCount = curCount;
            overflowKickCount++;
            if (curPg && !curPg.infLoadedMore && !curPg.loading && !curPg.hasPendingRequest) {
                try { Promise.resolve(curPg.loadMore()).catch(() => {}); } catch {}
            } else {
                curScroller.dispatchEvent(new Event('scroll'));
            }

            // If channel count still didn't grow (user genuinely follows <=15 channels), stop observing
            overflowKickTimer = setTimeout(() => {
                overflowKickTimer = 0;
                if (!tower.isConnected) {
                    stopOverflowUnsticker();
                    return;
                }
                const afterCount = tower.querySelectorAll(CARD_SELECTOR).length;
                if (afterCount <= curCount) {
                    stopOverflowUnsticker();
                } else {
                    checkAndKickStuckLoader(tower);
                }
            }, 1200);
        }, 180);
    }

    function startOverflowUnsticker(tower) {
        stopOverflowUnsticker();
        overflowKickCount = 0;
        lastKickedCardCount = -1;

        if (typeof ResizeObserver === 'function') {
            overflowResizeObserver = new ResizeObserver(() => {
                checkAndKickStuckLoader(tower);
            });
            overflowResizeObserver.observe(tower);
        }
        checkAndKickStuckLoader(tower);
    }

    // Two-stage zero-noise observer:
    // Stage 1 waits only until a real channel card mounts (ignoring loading skeleton towers), then disconnects.
    // Stage 2 observes ONLY direct children of the real .tw-tower (subtree: false) -> zero noise from sidebar/hover/tooltips/modals,
    // plus a subtree:false guard on #following-page-main-content in case React replaces the tower.
    function stopObservers() {
        if (bootstrapObserver) {
            bootstrapObserver.disconnect();
            bootstrapObserver = null;
        }
        if (towerObserver) {
            towerObserver.disconnect();
            towerObserver = null;
        }
        if (sectionObserver) {
            sectionObserver.disconnect();
            sectionObserver = null;
        }
        observedTower = null;
        stopOverflowUnsticker();
    }

    function findRealTower() {
        const firstCard = document.querySelector(CARD_SELECTOR);
        return firstCard ? firstCard.parentElement : null;
    }

    function bindToTower(tower) {
        if (!tower || (observedTower === tower && towerObserver)) return;
        stopObservers();
        observedTower = tower;

        if (exceptionsSet.size > 0) {
            syncAllPinnedCards();
        }

        towerObserver = new MutationObserver((mutations) => {
            if (exceptionsSet.size > 0) {
                for (let i = 0; i < mutations.length; i++) {
                    const added = mutations[i].addedNodes;
                    for (let j = 0; j < added.length; j++) {
                        const node = added[j];
                        if (node.nodeType === 1 && (
                            node.classList.contains('channel-follow-listing--card') ||
                            node.getAttribute('data-target') === 'directory-channel-card'
                        )) {
                            syncCardPinnedState(node);
                        }
                    }
                }
            }
            if (overflowResizeObserver) {
                checkAndKickStuckLoader(tower);
            }
        });
        towerObserver.observe(tower, { childList: true, subtree: false });

        // Guard against React swapping the tower container (subtree: false on ~4 children = zero noise)
        const parentSection = tower.parentElement;
        if (parentSection) {
            sectionObserver = new MutationObserver(() => {
                if (!observedTower || !observedTower.isConnected) {
                    startTowerTracking();
                }
            });
            sectionObserver.observe(parentSection, { childList: true, subtree: false });
        }

        startOverflowUnsticker(tower);
    }

    function startTowerTracking() {
        const realTower = findRealTower();
        if (realTower) {
            bindToTower(realTower);
            return;
        }
        if (bootstrapObserver || !document.body) return;
        const scope = document.querySelector('main.twilight-main') || document.body;
        bootstrapObserver = new MutationObserver((mutations) => {
            let hasElement = false;
            for (let i = 0; i < mutations.length; i++) {
                const added = mutations[i].addedNodes;
                for (let j = 0; j < added.length; j++) {
                    if (added[j].nodeType === 1) {
                        hasElement = true;
                        break;
                    }
                }
                if (hasElement) break;
            }
            if (!hasElement) return;
            const tower = findRealTower();
            if (tower) {
                bindToTower(tower);
            }
        });
        bootstrapObserver.observe(scope, { childList: true, subtree: true });
    }

    function updateStatus(text, color = '#adadb8') {
        const statusEl = document.getElementById('um-status');
        if (statusEl) {
            statusEl.textContent = `Status: ${text}`;
            statusEl.style.color = color;
        }
    }

    function updateToggleButton(running) {
        const toggleBtn = document.getElementById('um-toggle-btn');
        if (toggleBtn) {
            toggleBtn.textContent = running ? 'Stop' : 'Start';
            toggleBtn.style.backgroundColor = running ? '#eb0400' : '#9147ff';
            toggleBtn.classList.toggle('is-running', running);
        }
    }

    async function clickConfirmBtn() {
        const startTime = Date.now();
        while (Date.now() - startTime < 4000) {
            if (!isRunning) return false;
            const confirmBtn = document.querySelector('button[data-a-target="modal-unfollow-button"]');
            if (confirmBtn) {
                confirmBtn.click();
                return true;
            }
            await sleep(200);
        }
        return false;
    }

    function scrollChannelListToBottom() {
        const scroller = document.querySelector(SCROLLER_SELECTOR);
        if (scroller) {
            scroller.scrollTop = scroller.scrollHeight;
            scroller.dispatchEvent(new Event('scroll'));
        } else {
            window.scrollTo(0, document.body.scrollHeight);
        }
    }

    function hasVisibleLoadingSpinner() {
        const main = document.getElementById('following-page-main-content');
        return Boolean(main && main.querySelector('.tw-loading-spinner, [data-a-target*="loading"], [role="progressbar"]'));
    }

    // Wait for Twitch to finish an in-flight GraphQL page fetch or load the next page.
    // Returns: 'loaded' (more cards or state changed), 'done' (server confirmed hasNextPage=false),
    //          'error' (network failure / timeout while hasNextPage=true), or 'stopped' (user stopped/navigated).
    async function waitForMoreChannels(currentCardCount) {
        const REQUEST_TIMEOUT_MS = 30000;
        const MAX_LOAD_RETRIES = 3;
        let failedAttempts = 0;

        while (isRunning) {
            if (window.location.pathname.replace(/\/+$/, '') !== TARGET_PATH) {
                return 'stopped';
            }

            if (!navigator.onLine) {
                updateStatus('Offline — waiting for connection...', '#ffaa00');
                await sleep(1000);
                continue;
            }

            const pg = getTwitchPaginationState();

            if (pg) {
                // 1. Server confirmed zero more pages and no request is in flight
                if (!pg.hasNextPage && !pg.loading && !pg.hasPendingRequest) {
                    // Wait briefly if Apollo already has edges React hasn't committed yet
                    if (pg.followEdgeLen !== null && pg.followEdgeLen > currentCardCount) {
                        await sleep(250);
                        if (document.querySelectorAll(CARD_SELECTOR).length > currentCardCount) {
                            return 'loaded';
                        }
                    }
                    return 'done';
                }

                // 2. Request is already in flight (handles slow/laggy internet cleanly without counting retries)
                if (pg.loading || pg.hasPendingRequest) {
                    updateStatus('Loading more channels...', '#ffaa00');
                    const waitStart = Date.now();
                    while (isRunning && Date.now() - waitStart < REQUEST_TIMEOUT_MS) {
                        if (window.location.pathname.replace(/\/+$/, '') !== TARGET_PATH) return 'stopped';
                        const cur = getTwitchPaginationState();
                        if (!cur || (!cur.loading && !cur.hasPendingRequest)) break;
                        await sleep(300);
                    }
                    const afterInFlight = getTwitchPaginationState();
                    if (afterInFlight && (afterInFlight.loading || afterInFlight.hasPendingRequest)) {
                        return 'error';
                    }
                    if (document.querySelectorAll(CARD_SELECTOR).length > currentCardCount) {
                        return 'loaded';
                    }
                    continue;
                }

                // 3. Server says hasNextPage=true and nothing is in flight -> trigger next page fetch
                failedAttempts++;
                if (failedAttempts > MAX_LOAD_RETRIES) {
                    return 'error';
                }

                updateStatus(
                    failedAttempts > 1 ? `Loading more channels (retry ${failedAttempts}/${MAX_LOAD_RETRIES})...` : 'Loading more channels...',
                    '#ffaa00'
                );

                const prevCount = document.querySelectorAll(CARD_SELECTOR).length;
                scrollChannelListToBottom();
                await sleep(300);

                // If scrolling didn't start a fetch (e.g. Twitch's ScrollableTrigger had loadedMore=false), invoke loadMore directly
                const afterScrollPg = getTwitchPaginationState();
                if (afterScrollPg && afterScrollPg.hasNextPage && !afterScrollPg.loading && !afterScrollPg.hasPendingRequest) {
                    try {
                        await Promise.race([
                            Promise.resolve(afterScrollPg.loadMore()),
                            sleep(REQUEST_TIMEOUT_MS),
                        ]);
                    } catch {
                        // Handled by retry / error check below
                    }
                } else {
                    // Wait for scroll-triggered fetch to settle
                    const waitStart = Date.now();
                    while (isRunning && Date.now() - waitStart < REQUEST_TIMEOUT_MS) {
                        if (window.location.pathname.replace(/\/+$/, '') !== TARGET_PATH) return 'stopped';
                        const cur = getTwitchPaginationState();
                        if (!cur || (!cur.loading && !cur.hasPendingRequest)) break;
                        await sleep(300);
                    }
                }

                // Give React a frame to commit newly fetched cards
                await sleep(250);
                if (document.querySelectorAll(CARD_SELECTOR).length > prevCount) {
                    return 'loaded';
                }

                const settledPg = getTwitchPaginationState();
                if (settledPg && !settledPg.hasNextPage && !settledPg.loading && !settledPg.hasPendingRequest) {
                    return 'done';
                }
                if (settledPg && settledPg.error) {
                    await sleep(1500 * failedAttempts);
                } else {
                    await sleep(1000);
                }
                continue;
            }

            // Fallback (only if Twitch changes React internals so fiber state is unavailable):
            // Never count frames while a loading spinner is visible.
            if (hasVisibleLoadingSpinner()) {
                updateStatus('Loading more channels...', '#ffaa00');
                await sleep(500);
                continue;
            }

            consecutiveEmptyScans++;
            if (consecutiveEmptyScans >= 3) {
                return 'done';
            }
            updateStatus('Loading more channels...', '#ffaa00');
            scrollChannelListToBottom();
            await sleep(3000);
            if (document.querySelectorAll(CARD_SELECTOR).length > currentCardCount) {
                return 'loaded';
            }
        }
        return 'stopped';
    }

    async function runAutoUnfollow() {
        if (isRunning) return;
        isRunning = true;
        consecutiveEmptyScans = 0;

        updateToggleButton(true);
        updateStatus('Running...', '#00ff00');

        while (isRunning) {
            if (window.location.pathname.replace(/\/+$/, '') !== TARGET_PATH) {
                stopUnfollow('Stopped (Navigated away)', '#adadb8');
                break;
            }

            const cards = document.querySelectorAll(CARD_SELECTOR);
            let targetCard = null;

            for (let i = 0; i < cards.length; i++) {
                const card = cards[i];
                if (card.classList.contains('um-skipped')) continue;

                const unfollowBtn = card.querySelector('button[data-a-target="unfollow-button"]');
                if (!unfollowBtn) continue;

                const keys = getCardChannelKeys(card);
                if (!keys.primary) continue;

                if (!isCardExcepted(keys)) {
                    targetCard = card;
                    break;
                }
            }

            if (!targetCard) {
                const outcome = await waitForMoreChannels(cards.length);
                if (outcome === 'loaded') {
                    consecutiveEmptyScans = 0;
                    continue;
                }
                if (outcome === 'done') {
                    const skippedCount = document.querySelectorAll('.um-skipped').length;
                    if (skippedCount > 0) {
                        stopUnfollow(`Done (${skippedCount} skipped)`, '#ffaa00');
                    } else {
                        stopUnfollow('Done', '#00db84');
                    }
                    break;
                }
                if (outcome === 'error') {
                    stopUnfollow('Stopped (network/load error)', '#eb0400');
                    break;
                }
                // 'stopped' (user clicked Stop or navigated away)
                if (isRunning) {
                    stopUnfollow('Stopped (Navigated away)', '#adadb8');
                }
                break;
            }

            consecutiveEmptyScans = 0;
            const streamerNameEl = targetCard.querySelector('strong, [data-a-target="user-card-username"]');
            const streamerName = streamerNameEl?.textContent.trim() || 'Unknown';
            updateStatus(`Unfollowing: ${streamerName}`, '#9147ff');

            const unfollowBtn = targetCard.querySelector('button[data-a-target="unfollow-button"]');
            unfollowBtn.scrollIntoView({ block: 'center', behavior: 'smooth' });
            await sleep(400);
            unfollowBtn.click();

            const confirmed = await clickConfirmBtn();
            if (confirmed) {
                await sleep(2000 + Math.random() * 500);
            } else {
                targetCard.classList.add('um-skipped');
                updateStatus(`Skipped (dialog failed): ${streamerName}`, '#ff0000');
                await sleep(800);
            }
        }
    }

    function stopUnfollow(statusText = 'Idle', statusColor = '#adadb8') {
        isRunning = false;
        updateToggleButton(false);
        updateStatus(statusText, statusColor);
        document.querySelectorAll('.um-skipped').forEach(el => el.classList.remove('um-skipped'));
    }

    function renderExceptions() {
        const listEl = document.getElementById('um-list');
        if (!listEl) return;

        if (exceptionsList.length === 0) {
            listEl.innerHTML = '<span style="color: #53535f; font-style: italic;">No exceptions added</span>';
            return;
        }

        const frag = document.createDocumentFragment();
        for (let i = 0; i < exceptionsList.length; i++) {
            const item = exceptionsList[i];
            const row = document.createElement('div');
            row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:4px; padding:4px 6px; background:#1f1f23; border-radius:4px; border:1px solid #2a2a2e;';

            const span = document.createElement('span');
            span.textContent = item;
            span.style.cssText = 'color:#efeff1; font-weight:bold;';

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.textContent = '✕';
            delBtn.dataset.umDel = item;
            delBtn.style.cssText = 'background:none; border:none; color:#eb0400; cursor:pointer; font-size:12px; padding:0 2px;';

            row.appendChild(span);
            row.appendChild(delBtn);
            frag.appendChild(row);
        }
        listEl.replaceChildren(frag);
    }

    function ensureStyles() {
        if (document.getElementById('um-style')) return;
        const style = document.createElement('style');
        style.id = 'um-style';
        style.textContent = `
            #unfollow-manager-ui button:hover { opacity: 0.9; }
            #um-toggle-btn:not(.is-running):hover { background-color: #772ce8 !important; }
            #um-add-btn:hover { background-color: #3f3f46 !important; }

            .um-card-exc-btn {
                position: absolute;
                right: 8px;
                bottom: 8px;
                z-index: 2;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 48px;
                height: var(--button-size-default, 32px);
                padding: 0;
                border: 0;
                border-radius: var(--button-border-radius-default, 9000px);
                background-color: var(--color-background-button-primary-default, #9147ff);
                color: var(--color-text-button-primary, #ffffff);
                cursor: pointer;
                user-select: none;
                contain: style;
                opacity: 1;
                transition: background-color 150ms ease, transform 80ms ease, box-shadow 150ms ease;
            }
            .um-card-exc-btn:hover {
                background-color: var(--color-background-button-primary-hover, #772ce8);
            }
            .um-card-exc-btn:active {
                background-color: var(--color-background-button-primary-active, #5c16c5);
                transform: scale(0.96);
            }
            .um-card-exc-btn:focus-visible {
                outline: none;
                box-shadow: var(--shadow-button-focus, 0 0 6px 0 #772ce8);
            }
            .um-card-exc-btn.is-excepted {
                background-color: #00a865;
                color: #ffffff;
            }
            .um-card-exc-btn.is-excepted:hover {
                background-color: #008f55;
            }
            .um-card-exc-btn.is-excepted:active {
                background-color: #007546;
            }
            .um-card-exc-btn.is-excepted:focus-visible {
                box-shadow: 0 0 6px 0 #00db84;
            }
            .um-card-exc-btn::before,
            .um-card-exc-btn::after {
                position: absolute;
                pointer-events: none;
                opacity: 0;
                transition: opacity 120ms ease, transform 120ms ease;
            }
            .um-card-exc-btn::before {
                content: '';
                right: 20px;
                bottom: calc(100% + 2px);
                width: 8px;
                height: 8px;
                background: var(--color-background-tooltip, #ffffff);
                transform: rotate(45deg) translate(1px, 1px);
                z-index: 10;
            }
            .um-card-exc-btn::after {
                content: attr(data-tooltip);
                right: 0;
                bottom: calc(100% + 6px);
                padding: 3px 6px;
                border-radius: var(--border-radius-medium, 4px);
                background: var(--color-background-tooltip, #ffffff);
                color: var(--color-text-tooltip, #0e0e10);
                font-family: var(--font-base, Inter, sans-serif);
                font-size: 13px;
                font-weight: 600;
                line-height: 1.2;
                white-space: nowrap;
                box-shadow: var(--shadow-elevation-2, 0 4px 8px rgba(0, 0, 0, 0.6));
                transform: translateY(2px);
                z-index: 11;
            }
            .um-card-exc-btn:hover::before,
            .um-card-exc-btn:focus-visible::before {
                opacity: 1;
                transform: rotate(45deg);
            }
            .um-card-exc-btn:hover::after,
            .um-card-exc-btn:focus-visible::after {
                opacity: 1;
                transform: translateY(0);
            }
        `;
        document.head.appendChild(style);
    }

    function createUI() {
        ensureStyles();
        if (document.getElementById('unfollow-manager-ui')) return;

        const container = document.createElement('div');
        container.id = 'unfollow-manager-ui';
        container.style.cssText = 'position:fixed; bottom:20px; right:20px; z-index:9999; background:#18181b; border:1px solid #303036; border-radius:8px; padding:15px; color:#adadb8; font-family:Inter, sans-serif; width:280px; box-shadow:0 4px 16px rgba(0,0,0,0.6);';

        container.innerHTML = `
            <h3 style="margin: 0 0 10px 0; font-size: 14px; display: flex; justify-content: space-between; align-items: center; color: #efeff1; font-weight: bold;">
                <span>Auto-Unfollower</span>
                <button id="um-minimize-btn" type="button" style="background:none; border:none; color:#adadb8; cursor:pointer; font-size: 14px; padding:0 5px;">−</button>
            </h3>
            <div id="um-content">
                <div id="um-status" style="font-size: 12px; margin-bottom: 12px; color: #adadb8;">Status: Idle</div>
                <button id="um-toggle-btn" type="button" style="width: 100%; background: #9147ff; color: white; border: none; border-radius: 4px; padding: 8px 12px; cursor: pointer; font-weight: bold; margin-bottom: 12px; transition: background 0.2s;">Start</button>
                <hr style="border: 0; border-top: 1px solid #303036; margin: 12px 0;">
                <div style="font-size: 12px; margin-bottom: 6px; color: #efeff1; font-weight: 600;">Exceptions:</div>
                <div style="display: flex; gap: 6px; margin-bottom: 10px;">
                    <input id="um-input" type="text" placeholder="Username" style="flex: 1; background: #0e0e10; border: 1px solid #303036; color: #efeff1; padding: 6px; border-radius: 4px; font-size: 12px; outline: none;">
                    <button id="um-add-btn" type="button" style="background: #2f2f35; color: #efeff1; border: none; border-radius: 4px; padding: 6px 10px; cursor: pointer; font-size: 12px; font-weight: bold; transition: background 0.2s;">Add</button>
                </div>
                <div id="um-list" style="max-height: 150px; overflow-y: auto; background: #0e0e10; border: 1px solid #303036; border-radius: 4px; padding: 6px; font-size: 12px;"></div>
            </div>
        `;

        document.body.appendChild(container);

        document.getElementById('um-toggle-btn').addEventListener('click', () => {
            if (isRunning) stopUnfollow();
            else runAutoUnfollow();
        });

        // Single delegated delete handler on the exception list (zero per-row closures)
        document.getElementById('um-list').addEventListener('click', (e) => {
            const btn = e.target instanceof Element ? e.target.closest('button[data-um-del]') : null;
            if (!btn) return;
            const item = btn.dataset.umDel;
            saveExceptions(exceptionsList.filter(x => x !== item));
            renderExceptions();
            syncAllPinnedCards();
        });

        const inputField = document.getElementById('um-input');
        const handleAdd = () => {
            const val = inputField.value.trim().toLowerCase();
            if (!val) return;
            if (!exceptionsSet.has(val)) {
                saveExceptions([...exceptionsList, val]);
                renderExceptions();
                syncAllPinnedCards();
            }
            inputField.value = '';
        };

        document.getElementById('um-add-btn').addEventListener('click', handleAdd);
        inputField.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') handleAdd();
        });

        const minBtn = document.getElementById('um-minimize-btn');
        const contentDiv = document.getElementById('um-content');
        let isMinimized = false;
        minBtn.addEventListener('click', () => {
            contentDiv.style.display = isMinimized ? 'block' : 'none';
            minBtn.textContent = isMinimized ? '−' : '+';
            isMinimized = !isMinimized;
        });

        renderExceptions();
    }

    function activateTargetPage() {
        if (!document.body) {
            document.addEventListener('DOMContentLoaded', handleLocationCheck, { once: true });
            return;
        }
        loadExceptionsFromStorage();
        const uiEl = document.getElementById('unfollow-manager-ui');
        if (!uiEl) {
            createUI();
        } else {
            uiEl.style.display = 'block';
            renderExceptions();
        }
        attachDelegation();
        startTowerTracking();
    }

    function deactivateTargetPage() {
        stopObservers();
        detachDelegation();
        const uiEl = document.getElementById('unfollow-manager-ui');
        if (uiEl) uiEl.style.display = 'none';
        if (isRunning) stopUnfollow();
    }

    // Idempotent, deduplicated SPA route checker (zero polling)
    function handleLocationCheck() {
        const nowTarget = window.location.pathname.replace(/\/+$/, '') === TARGET_PATH;
        if (nowTarget === isOnTargetPage) {
            // Even if already on target page, re-bind if React replaced .tw-tower
            if (nowTarget && (!observedTower || !observedTower.isConnected)) {
                startTowerTracking();
            }
            return;
        }
        isOnTargetPage = nowTarget;
        if (nowTarget) {
            activateTargetPage();
        } else {
            deactivateTargetPage();
        }
    }

    if (typeof window.navigation === 'object' && typeof window.navigation.addEventListener === 'function') {
        window.navigation.addEventListener('currententrychange', handleLocationCheck);
    } else {
        const originalPushState = history.pushState;
        history.pushState = function (...args) {
            originalPushState.apply(this, args);
            handleLocationCheck();
        };

        const originalReplaceState = history.replaceState;
        history.replaceState = function (...args) {
            originalReplaceState.apply(this, args);
            handleLocationCheck();
        };
        window.addEventListener('popstate', handleLocationCheck);
    }

    handleLocationCheck();
})();
