// ==UserScript==
// @name         AIStudio - Stop Exposing Email
// @namespace    https://github.com/EndzE
// @version      1.3.0
// @description  Hides the email before first paint and strips it from the aria-label and hover tooltip.
// @author       EndzE
// @license      MIT
// @icon         https://www.google.com/s2/favicons?sz=64&domain=aistudio.google.com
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
