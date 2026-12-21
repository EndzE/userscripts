// ==UserScript==
// @name         AIStudio - Stop Exposing Email
// @namespace    https://github.com/EndzE
// @version      1.3.2
// @description  Hides the email before first paint and strips it from the aria-label and hover tooltip.
// @author       EndzE
// @license      MIT
// @icon         data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="b" x1="0" x2="0" y1="0" y2="1"><stop offset="0%25" stop-color="%2324324a"/><stop offset="100%25" stop-color="%23141d2e"/></linearGradient><linearGradient id="c" x1="0" x2="1" y1="0" y2="1"><stop offset="0%25" stop-color="%2360a5fa"/><stop offset="100%25" stop-color="%233186ff"/></linearGradient><linearGradient id="d" x1="0" x2="1" y1="0" y2="0"><stop offset="0%25" stop-color="%23fb5734"/><stop offset="100%25" stop-color="%23f44643"/></linearGradient><linearGradient id="e" x1=".1" x2=".88" y1=".65" y2=".2"><stop offset="0%25" stop-color="%2300b95c"/><stop offset="32%25" stop-color="%2305b36e"/><stop offset="68%25" stop-color="%233186ff"/><stop offset="100%25" stop-color="%233186ff"/></linearGradient><linearGradient id="f" x1=".18" x2=".82" y1=".78" y2=".18"><stop offset="0%25" stop-color="%233186ff"/><stop offset="38%25" stop-color="%233186ff"/><stop offset="76%25" stop-color="%23f5b30f"/><stop offset="100%25" stop-color="%23f5b30f"/></linearGradient><radialGradient id="g" cx="82%25" cy="80%25" r="58%25"><stop offset="0%25" stop-color="%23f44643"/><stop offset="45%25" stop-color="%23fb5734" stop-opacity=".85"/><stop offset="100%25" stop-color="%23f44643" stop-opacity="0"/></radialGradient><mask id="a"><path fill="%23fff" d="M0 0h64v64H0z"/><rect width="58" height="9.6" x="-2" y="32.2" rx="4.8" transform="rotate(45 27 37)"/><path stroke="%23000" stroke-linejoin="round" stroke-width="3.51" d="M40.57 4.05h16.47a3.24 3.24 0 0 1 1.5 6.11L43.95 17.8a7.29 7.29 0 1 1-3.38-13.75Zm12.42 26.46H36.52a3.24 3.24 0 0 1-1.5-6.11l14.59-7.64a7.29 7.29 0 1 1 3.38 13.75Z"/></mask></defs><g mask="url(%23a)"><rect width="48" height="32" x="3" y="21" fill="url(%23b)" stroke="url(%23c)" stroke-width="3.2" rx="6"/><path fill="none" stroke="%2360a5fa" stroke-linecap="round" stroke-opacity=".35" stroke-width="2.2" d="m7 49.5 11-10m29 10-11-10"/><path fill="none" stroke="%2393c5fd" stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="m6.5 24.5 20.5 15 20.5-15"/></g><rect width="53" height="5.2" x=".5" y="34.4" fill="url(%23d)" rx="2.6" transform="rotate(45 27 37)"/><path fill="url(%23e)" d="M20.5 7.5H51a6 6 0 0 1 2.78 11.32L26.76 32.96A13.5 13.5 0 1 1 20.5 7.5" transform="translate(29.5)scale(.54)"/><path fill="url(%23f)" d="M43.5 56.5H13a6 6 0 0 1-2.78-11.32l27.02-14.14A13.5 13.5 0 1 1 43.5 56.5" transform="translate(29.5)scale(.54)"/><path fill="url(%23g)" d="M43.5 56.5H13a6 6 0 0 1-2.78-11.32l27.02-14.14A13.5 13.5 0 1 1 43.5 56.5" transform="translate(29.5)scale(.54)"/></svg>
// @homepageURL  https://github.com/EndzE/userscripts
// @supportURL   https://github.com/EndzE/userscripts/issues
// @match        https://aistudio.google.com/*
// @grant        none
// @noframes
// @run-at       document-start
// @downloadURL  https://raw.githubusercontent.com/EndzE/userscripts/main/aistudio-stop-exposing-email.user.js
// @updateURL    https://raw.githubusercontent.com/EndzE/userscripts/main/aistudio-stop-exposing-email.user.js
// ==/UserScript==

(function () {
    'use strict';

    // 1. Instantly hide the text before the browser paints the first frame
    const guardStyle = document.createElement('style');
    guardStyle.textContent = '.account-switcher-button .account-switcher-text{visibility:hidden!important}';
    (document.head || document.documentElement).appendChild(guardStyle);

    const scrubEmail = (text, email) => text.replace(`(${email})`, '').replace(email, '').trim();

    const setupTooltipGuard = (accountBtn, email) => {
        // Reuse the single <style> element for tooltips, disabled at rest so unrelated tooltips
        // render natively and zero MutationObservers stay active during chat streaming.
        guardStyle.textContent = '.mat-mdc-tooltip-surface{visibility:hidden!important}';
        guardStyle.disabled = true;

        let overlayContainer = null;
        let surfacesLive = null;
        let bodyWatcher = null;
        let armed = false;
        let active = false;

        const scrubSurfaces = () => {
            if (!surfacesLive) return false;
            let hasAny = false;
            for (let i = 0; i < surfacesLive.length; i++) {
                hasAny = true;
                const surface = surfacesLive[i];
                const text = surface.textContent;
                if (!text || !text.trim()) continue;
                if (text.includes(email)) {
                    const cleaned = scrubEmail(text, email);
                    if (surface.childNodes.length === 1 && surface.firstChild.nodeType === 3) {
                        surface.firstChild.data = cleaned;
                    } else {
                        surface.textContent = cleaned;
                    }
                }
                if (surface.style.visibility !== 'visible') {
                    surface.style.setProperty('visibility', 'visible', 'important');
                }
            }
            return hasAny;
        };

        const disarm = () => {
            if (!armed) return;
            armed = false;
            guardStyle.disabled = true;
            overlayObserver.disconnect();
            if (bodyWatcher) {
                bodyWatcher.disconnect();
                bodyWatcher = null;
            }
        };

        const overlayObserver = new MutationObserver(() => {
            const hasAny = scrubSurfaces();
            if (!active && !hasAny) disarm();
        });

        const attachToOverlay = (container) => {
            overlayContainer = container;
            surfacesLive = container.getElementsByClassName('mat-mdc-tooltip-surface');
            overlayObserver.observe(container, {
                childList: true,
                characterData: true,
                subtree: true,
            });
            scrubSurfaces();
        };

        const arm = () => {
            active = true;
            if (armed) {
                scrubSurfaces();
                return;
            }
            armed = true;
            guardStyle.disabled = false;

            if (!overlayContainer?.isConnected) {
                overlayContainer = document.querySelector('.cdk-overlay-container');
            }
            if (overlayContainer) {
                attachToOverlay(overlayContainer);
            } else if (document.body) {
                bodyWatcher = new MutationObserver(() => {
                    const container = document.querySelector('.cdk-overlay-container');
                    if (container) {
                        bodyWatcher.disconnect();
                        bodyWatcher = null;
                        if (armed) attachToOverlay(container);
                    }
                });
                bodyWatcher.observe(document.body, { childList: true });
            }
        };

        const maybeDisarm = (e) => {
            const stillHovered = e?.type === 'mouseleave' ? false : accountBtn.matches(':hover');
            const stillFocused = e?.type === 'focusout' ? false : document.activeElement === accountBtn;
            active = stillHovered || stillFocused;
            if (!active && (!surfacesLive || surfacesLive.length === 0)) disarm();
        };

        // Capture on parent so arming runs BEFORE Angular Material's target listeners on accountBtn
        const host = accountBtn.parentElement || document;
        const onEnter = (e) => {
            if (e.target === accountBtn || accountBtn.contains(e.target)) arm();
        };
        host.addEventListener('pointerenter', onEnter, { capture: true, passive: true });
        host.addEventListener('mouseenter', onEnter, { capture: true, passive: true });
        host.addEventListener('focusin', onEnter, { capture: true, passive: true });
        host.addEventListener('touchstart', onEnter, { capture: true, passive: true });

        accountBtn.addEventListener('mouseleave', maybeDisarm, { passive: true });
        accountBtn.addEventListener('focusout', maybeDisarm, { passive: true });
        accountBtn.addEventListener('touchend', maybeDisarm, { passive: true });
        accountBtn.addEventListener('touchcancel', maybeDisarm, { passive: true });

        // Handle cursor/focus already on the button during page load
        if (
            accountBtn.matches(':hover') ||
            document.activeElement === accountBtn ||
            document.querySelector('.cdk-overlay-container .mat-mdc-tooltip-surface')
        ) {
            arm();
            maybeDisarm();
        }
    };

    // 2. Wait for the account switcher button via a live HTMLCollection (avoids full-DOM querySelector per mutation),
    // then narrow observation to the button subtree until both avatar alt and email text are populated.
    const accountBtns = document.getElementsByClassName('account-switcher-button');
    let narrowedTo = null;

    const tryInitialize = () => {
        const accountBtn = accountBtns[0];
        if (!accountBtn) return false;

        const avatarImg = accountBtn.querySelector('img.avatar');
        const textSpan = accountBtn.querySelector('.account-switcher-text');
        const name = avatarImg?.alt?.trim();
        const email = textSpan?.textContent?.trim();

        if (!name || !email) {
            const scope = accountBtn.parentElement || accountBtn;
            if (narrowedTo !== scope) {
                narrowedTo = scope;
                bootObserver.disconnect();
                bootObserver.observe(scope, {
                    childList: true,
                    characterData: true,
                    subtree: true,
                    attributes: true,
                    attributeFilter: ['alt', 'aria-label'],
                });
            }
            return false;
        }

        // Replace the email with the account name
        textSpan.textContent = ` ${name} `;

        // Strip the email from the button's aria-label (feeds the a11y name)
        const scrubAria = () => {
            const label = accountBtn.getAttribute('aria-label');
            if (!label) return false;
            if (label.includes(email)) {
                accountBtn.setAttribute('aria-label', scrubEmail(label, email));
            }
            return true;
        };
        if (!scrubAria()) {
            new MutationObserver((_, obs) => {
                if (scrubAria()) obs.disconnect();
            }).observe(accountBtn, { attributes: true, attributeFilter: ['aria-label'] });
        }

        // 3. Switch the guard style to on-demand tooltip protection (also unhides textSpan)
        setupTooltipGuard(accountBtn, email);
        bootObserver.disconnect();
        return true;
    };

    const bootObserver = new MutationObserver(() => {
        tryInitialize();
    });

    if (!tryInitialize()) {
        bootObserver.observe(document.documentElement, {
            childList: true,
            subtree: true,
        });
    }
})();
