// ==UserScript==
// @name         Flashbang Defender
// @namespace    https://github.com/EndzE
// @version      2.2.0
// @description  Protects your eyes from sudden white flashbangs and bright pages on YouTube, Twitch, and Kick using a 0-frame WebGL2 shader.
// @author       EndzE
// @license      MIT
// @icon         data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="%2318181b"/><path fill="none" stroke="%2300e676" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" d="M35 8 13 36h18l-2 20 22-28H33z"/></svg>
// @homepageURL  https://github.com/EndzE/userscripts
// @supportURL   https://github.com/EndzE/userscripts/issues
// @match        https://www.youtube.com/*
// @match        https://youtube.com/*
// @match        https://www.twitch.tv/*
// @match        https://twitch.tv/*
// @match        https://clips.twitch.tv/*
// @match        https://player.twitch.tv/*
// @match        https://kick.com/*
// @match        https://www.kick.com/*
// @match        https://player.kick.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @run-at       document-idle
// @downloadURL  https://raw.githubusercontent.com/EndzE/userscripts/main/flashbang-defender.user.js
// @updateURL    https://raw.githubusercontent.com/EndzE/userscripts/main/flashbang-defender.user.js
// ==/UserScript==

(function () {
    "use strict";

    // Teardown any previous instance (including legacy v1.x YouTube-only instances) in the same execution context
    if (typeof window.__FBD_STOP__ === "function") {
        try { window.__FBD_STOP__(); } catch { }
    }
    if (typeof window.__YT_FBD_STOP__ === "function") {
        try { window.__YT_FBD_STOP__(); } catch { }
    }

    // --- Platform Detection ---
    const PLATFORM_LIST = [
        { id: "youtube", label: "YouTube" },
        { id: "twitch", label: "Twitch" },
        { id: "kick", label: "Kick" }
    ];

    function detectPlatform() {
        const host = location.hostname.toLowerCase();
        if (host === "youtube.com" || host.endsWith(".youtube.com")) return "youtube";
        if (host === "twitch.tv" || host.endsWith(".twitch.tv")) return "twitch";
        if (host === "kick.com" || host.endsWith(".kick.com")) return "kick";
        return null;
    }

    const PLATFORM = detectPlatform();
    if (!PLATFORM) return;
    const IS_YOUTUBE = PLATFORM === "youtube";
    const IS_TWITCH = PLATFORM === "twitch";
    const IS_KICK = PLATFORM === "kick";
    const IS_PLAYER_OVERLAY = IS_TWITCH || IS_KICK;

    // --- Per-Platform Persistence (always validated, strictly namespaced per platform) ---
    function siteEnabledKey(platformId) {
        return `fbd_${platformId}_site_enabled`;
    }

    const STORAGE_KEY_ENABLED = `fbd_${PLATFORM}_enabled`;
    const STORAGE_KEY_MODE = `fbd_${PLATFORM}_mode`;
    const STORAGE_KEY_MANUAL_GAIN = `fbd_${PLATFORM}_manual_gain`;
    const STORAGE_KEY_AUTO_SENSITIVITY = `fbd_${PLATFORM}_auto_sensitivity`;
    const STORAGE_KEY_PASS1_GRID = `fbd_${PLATFORM}_pass1_grid`;

    const MIN_MANUAL_GAIN = 0.10;
    const MAX_MANUAL_GAIN = 0.95;
    const DEFAULT_MANUAL_GAIN = 0.60;

    const MIN_AUTO_SENSITIVITY = 0.00;
    const MAX_AUTO_SENSITIVITY = 1.00;
    const DEFAULT_AUTO_SENSITIVITY = 0.50;

    const PASS1_GRID_OPTIONS = [2, 3, 4];
    const DEFAULT_PASS1_GRID = 3;

    function clampManualGain(val) {
        const num = typeof val === "number" ? val : parseFloat(val);
        if (!Number.isFinite(num)) return DEFAULT_MANUAL_GAIN;
        return Math.min(MAX_MANUAL_GAIN, Math.max(MIN_MANUAL_GAIN, num));
    }

    function clampAutoSensitivity(val) {
        const num = typeof val === "number" ? val : parseFloat(val);
        if (!Number.isFinite(num)) return DEFAULT_AUTO_SENSITIVITY;
        return Math.min(MAX_AUTO_SENSITIVITY, Math.max(MIN_AUTO_SENSITIVITY, num));
    }

    function clampPass1Grid(val) {
        const num = typeof val === "number" ? Math.round(val) : parseInt(val, 10);
        return PASS1_GRID_OPTIONS.includes(num) ? num : DEFAULT_PASS1_GRID;
    }

    function parseBool(val, fallback) {
        if (typeof val === "boolean") return val;
        if (val === "false" || val === 0 || val === "0") return false;
        if (val === "true" || val === 1 || val === "1") return true;
        return fallback;
    }

    function readRawSetting(key, fallback) {
        try {
            if (typeof GM_getValue === "function") {
                return GM_getValue(key, fallback);
            }
            const raw = localStorage.getItem(key);
            return raw === null ? fallback : raw;
        } catch {
            return fallback;
        }
    }

    function writeSetting(key, value) {
        try {
            if (typeof GM_setValue === "function") {
                GM_setValue(key, value);
            } else {
                localStorage.setItem(key, String(value));
            }
        } catch { }
    }

    const MISSING_SENTINEL = "__FBD_MISSING__";

    function readPlatformSetting(key, legacyYtKey, fallback) {
        const val = readRawSetting(key, MISSING_SENTINEL);
        if (val !== MISSING_SENTINEL && val !== undefined) return val;
        if (IS_YOUTUBE && legacyYtKey) {
            const legacy = readRawSetting(legacyYtKey, MISSING_SENTINEL);
            if (legacy !== MISSING_SENTINEL && legacy !== undefined) return legacy;
        }
        return fallback;
    }

    const getPlatformSiteEnabled = (platformId) => parseBool(readRawSetting(siteEnabledKey(platformId), true), true);
    const savePlatformSiteEnabled = (platformId, val) => writeSetting(siteEnabledKey(platformId), Boolean(val));

    const getSavedEnabled = () => parseBool(readPlatformSetting(STORAGE_KEY_ENABLED, "yt_flashbang_defender_enabled", true), true);
    const saveEnabled = (val) => writeSetting(STORAGE_KEY_ENABLED, Boolean(val));

    const getSavedMode = () => {
        const val = readPlatformSetting(STORAGE_KEY_MODE, "yt_flashbang_defender_mode", "auto");
        return val === "manual" ? "manual" : "auto";
    };
    const saveMode = (val) => writeSetting(STORAGE_KEY_MODE, val === "manual" ? "manual" : "auto");

    const getSavedManualGain = () => clampManualGain(readPlatformSetting(STORAGE_KEY_MANUAL_GAIN, "yt_flashbang_defender_manual_gain", DEFAULT_MANUAL_GAIN));
    const saveManualGain = (val) => writeSetting(STORAGE_KEY_MANUAL_GAIN, clampManualGain(val));

    const getSavedAutoSensitivity = () => clampAutoSensitivity(readPlatformSetting(STORAGE_KEY_AUTO_SENSITIVITY, "yt_flashbang_defender_auto_sensitivity", DEFAULT_AUTO_SENSITIVITY));
    const saveAutoSensitivity = (val) => writeSetting(STORAGE_KEY_AUTO_SENSITIVITY, clampAutoSensitivity(val));

    const getSavedPass1Grid = () => clampPass1Grid(readPlatformSetting(STORAGE_KEY_PASS1_GRID, "yt_flashbang_defender_pass1_grid", DEFAULT_PASS1_GRID));
    const savePass1Grid = (val) => writeSetting(STORAGE_KEY_PASS1_GRID, clampPass1Grid(val));

    let isEnabled = getSavedEnabled();
    let currentMode = getSavedMode(); // "auto" | "manual"
    let manualGain = getSavedManualGain(); // 0.10 - 0.95
    let autoSensitivity = getSavedAutoSensitivity(); // 0.00 - 1.00 (default 0.50)
    let pass1Grid = getSavedPass1Grid(); // 2 | 3 | 4 (stratified NxN bilinear taps per 32x18 cell)

    // --- WebGL2 Shaders (100% Core WebGL2, Zero Extensions, 1x1 RGBA32UI State) ---
    // Pass 1 VS: Pre-flips Y once per vertex
    const VERT_PASS1_SRC = `#version 300 es
precision highp float;
out highp vec2 vUv;
void main() {
    vec2 pos = vec2(
        (gl_VertexID == 1) ? 3.0 : -1.0,
        (gl_VertexID == 2) ? 3.0 : -1.0
    );
    vUv = vec2(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
    gl_Position = vec4(pos, 0.0, 1.0);
}`;

    // Pass 1 FS generator: 32x18 parallel downsample (stratified NxN bilinear taps) + previous-frame luma diff
    // Output RGBA8: (whiteness, packedActive, currLuma, lumaDiff)
    // packedActive: 0/255=none, 85/255=prevOnly, 170/255=currOnly, 255/255=both
    //   => currActive is (g >= 0.5), diffActive is (g >= 0.2)
    function buildPass1FragSrc(gridSize) {
        const n = clampPass1Grid(gridSize);
        const taps = [];
        for (let y = 0; y < n; y++) {
            const oy = ((y + 0.5) / n - 0.5).toFixed(8);
            for (let x = 0; x < n; x++) {
                const ox = ((x + 0.5) / n - 0.5).toFixed(8);
                taps.push(`texture(uVideo, vUv + vec2(${ox} / 32.0, ${oy} / 18.0)).rgb`);
            }
        }
        const inv = (1.0 / (n * n)).toFixed(8);
        return `#version 300 es
precision mediump float;
uniform mediump sampler2D uVideo;
uniform mediump sampler2D uPrevDown;
in highp vec2 vUv;
out vec4 outColor;

void main() {
    vec3 rgb = ${inv} * (
        ${taps.join(" +\n        ")}
    );
    float maxC = max(rgb.r, max(rgb.g, rgb.b));
    float currActive = step(16.0 / 255.0, maxC);
    float minC = min(rgb.r, min(rgb.g, rgb.b));
    float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
    float w = clamp(luma - 0.5 * (maxC - minC), 0.0, 1.0) * currActive;
    float currLuma = luma * currActive;

    vec4 prevS = texelFetch(uPrevDown, ivec2(gl_FragCoord.xy), 0);
    float prevActive = step(0.5, prevS.g);
    float packedActive = currActive * (170.0 / 255.0) + prevActive * (85.0 / 255.0);
    float lumaDiff = abs(currLuma - prevS.b);

    outColor = vec4(w, packedActive, currLuma, lumaDiff);
}`;
    }

    // Pass 2 VS: Varying-free fullscreen triangle for 1x1 state reduction
    const VERT_PASS2_SRC = `#version 300 es
precision highp float;
void main() {
    vec2 pos = vec2(
        (gl_VertexID == 1) ? 3.0 : -1.0,
        (gl_VertexID == 2) ? 3.0 : -1.0
    );
    gl_Position = vec4(pos, 0.0, 1.0);
}`;

    // Pass 2 FS: Single-pass 1x1 RGBA32UI branchless reduction + detector + scene-cut + strobe guard
    // Eliminates the 8x3 MRT tile pass (3x RGBA32UI textures + FBO switch/barriers per frame)
    // State uvec4:
    //   r: floatBitsToUint(gain)
    //   g: floatBitsToUint(baseline)
    //   b: packUnorm2x16(vec2(holdRemaining, strobeHeat))
    //   a: flags bitmask (bit0=hasBaseline, bit1=wasFlashing, bit2=hasPrevDown)
    const PASS2_FRAG_SRC = `#version 300 es
precision highp float;
precision highp int;

uniform mediump sampler2D uCurrDown;
uniform highp usampler2D uPrevState;
uniform float uDtMs;
uniform int uResetState;
uniform float uSensitivity;

out uvec4 outState;

const float MIN_ACTIVE_PIXELS     = 144.0;
const float MAX_WHITE_LUMA        = 140.0 / 255.0;
const float AUTO_AIM              = 0.55;
const float BASELINE_TAU_MS       = 1000.0;
const float BASELINE_DOWN_TAU_MS  = 250.0;
const float MIN_GAIN              = 0.05;

const float SCENE_CUT_DIFF        = 0.22;
const float NORMAL_RELEASE_MS     = 350.0;
const float STROBE_ONSET_BUMP     = 0.36;
const float STROBE_DECAY_MS       = 1800.0;
const float STROBE_THRESHOLD      = 0.55;
const float STROBE_HOLD_MS        = 750.0;

void consumePair(uint packed, int baseBin, int topCount, inout int taken, inout int peakSum) {
    int hi = int(packed >> 16u);
    int takeHi = min(hi, topCount - taken);
    peakSum += takeHi * (baseBin + 1);
    taken += takeHi;
    int lo = int(packed & 0xFFFFu);
    int takeLo = min(lo, topCount - taken);
    peakSum += takeLo * baseBin;
    taken += takeLo;
}

void main() {
    bool hasBaseline = false;
    bool wasFlashing = false;
    bool hasPrevDown = false;
    float baseline = 0.0;
    float currentGain = 1.0;
    float holdRemaining = 0.0;
    float strobeHeat = 0.0;

    if (uResetState == 0) {
        uvec4 prev = texelFetch(uPrevState, ivec2(0, 0), 0);
        currentGain = uintBitsToFloat(prev.r);
        baseline = uintBitsToFloat(prev.g);
        vec2 hs = unpackUnorm2x16(prev.b);
        holdRemaining = hs.x;
        strobeHeat = hs.y;
        hasBaseline = (prev.a & 1u) != 0u;
        wasFlashing = (prev.a & 2u) != 0u;
        hasPrevDown = (prev.a & 4u) != 0u;
    }

    float sens = clamp(uSensitivity, 0.0, 1.0);
    float whitePixThresh = (230.0 - 50.0 * sens) / 255.0;

    // Direct 32x18 L1-cached branchless reduction into 32 16-bit histogram bins (4x uvec4, max 576 << 65535)
    uvec4 h0 = uvec4(0u);
    uvec4 h1 = uvec4(0u);
    uvec4 h2 = uvec4(0u);
    uvec4 h3 = uvec4(0u);
    uint sumW255 = 0u;
    uint sumDiff255 = 0u;
    uint actCnt = 0u;
    uint diffCnt = 0u;
    uint whiteCnt = 0u;

    for (int y = 0; y < 18; y++) {
        for (int x = 0; x < 32; x++) {
            vec4 s = texelFetch(uCurrDown, ivec2(x, y), 0);
            uint da = uint(s.g >= 0.2);
            uint ca = uint(s.g >= 0.5);

            diffCnt += da;
            sumDiff255 += uint(s.a * 255.0 + 0.5) * da;

            actCnt += ca;
            sumW255 += uint(s.r * 255.0 + 0.5) * ca;
            whiteCnt += uint(s.r >= whitePixThresh) * ca;

            uint bin = min(uint(s.r * 31.0 + 0.5), 31u);
            uint addVal = ca << ((bin & 1u) << 4u);
            uint slot = bin >> 1u;
            uvec4 m = uvec4(equal(uvec4(slot & 3u), uvec4(0u, 1u, 2u, 3u))) * addVal;
            uint grp = slot >> 2u;
            h0 += m * uint(grp == 0u);
            h1 += m * uint(grp == 1u);
            h2 += m * uint(grp == 2u);
            h3 += m * uint(grp == 3u);
        }
    }

    float totalWhite = float(sumW255) / 255.0;
    float frameDiff = float(sumDiff255) / 255.0;
    float activePixels = float(actCnt);
    float diffActivePixels = float(diffCnt);
    float whitePixelCount = float(whiteCnt);

    float denom = max(activePixels, MIN_ACTIVE_PIXELS);
    int topCount = max(1, int(floor(denom * 0.10 + 0.5)));

    int taken = 0;
    int peakSum = 0;
    consumePair(h3.w, 30, topCount, taken, peakSum);
    consumePair(h3.z, 28, topCount, taken, peakSum);
    consumePair(h3.y, 26, topCount, taken, peakSum);
    consumePair(h3.x, 24, topCount, taken, peakSum);
    if (taken < topCount) {
        consumePair(h2.w, 22, topCount, taken, peakSum);
        consumePair(h2.z, 20, topCount, taken, peakSum);
        consumePair(h2.y, 18, topCount, taken, peakSum);
        consumePair(h2.x, 16, topCount, taken, peakSum);
    }
    if (taken < topCount) {
        consumePair(h1.w, 14, topCount, taken, peakSum);
        consumePair(h1.z, 12, topCount, taken, peakSum);
        consumePair(h1.y, 10, topCount, taken, peakSum);
        consumePair(h1.x, 8, topCount, taken, peakSum);
    }
    if (taken < topCount) {
        consumePair(h0.w, 6, topCount, taken, peakSum);
        consumePair(h0.z, 4, topCount, taken, peakSum);
        consumePair(h0.y, 2, topCount, taken, peakSum);
        consumePair(h0.x, 0, topCount, taken, peakSum);
    }

    float whiteMean = totalWhite / denom;
    float whitePeak = (taken > 0) ? (float(peakSum) / (float(taken) * 31.0)) : 0.0;
    float whiteRatio = whitePixelCount / denom;

    float diffDenom = max(diffActivePixels, MIN_ACTIVE_PIXELS);
    float meanFrameDiff = hasPrevDown ? (frameDiff / diffDenom) : 0.0;
    bool isSceneCut = hasPrevDown && (meanFrameDiff >= SCENE_CUT_DIFF);

    // Sensitivity-scaled thresholds (0.0 = strictest, 0.5 = balanced default, 1.0 = most sensitive)
    float sustainedPeak  = mix(238.0 / 255.0, 214.0 / 255.0, sens);
    float washMean       = mix(165.0 / 255.0, 115.0 / 255.0, sens);
    float sustainedRatio = mix(0.52, 0.24, sens);
    float flashPeak      = mix(225.0 / 255.0, 195.0 / 255.0, sens);
    float flashDelta     = mix(65.0 / 255.0, 25.0 / 255.0, sens);
    float flashRatio     = mix(0.38, 0.16, sens);

    bool isSustainedWhite =
        (whitePeak >= sustainedPeak) &&
        (whiteRatio >= sustainedRatio);

    float flashSignal = max(whiteMean, whitePeak * min(1.0, whiteRatio / max(0.01, flashRatio)));

    bool isSuddenFlash =
        hasBaseline &&
        (whitePeak >= flashPeak) &&
        ((flashSignal - baseline) >= flashDelta) &&
        (whiteRatio >= flashRatio);

    bool isFlashing = isSustainedWhite || isSuddenFlash;

    float nextStrobeHeat = max(0.0, strobeHeat - (uDtMs / STROBE_DECAY_MS));
    if (isFlashing && !wasFlashing) {
        nextStrobeHeat = min(1.0, nextStrobeHeat + STROBE_ONSET_BUMP);
    }

    float nextBaseline = baseline;
    bool nextHasBaseline = hasBaseline;
    float nextHold = holdRemaining;

    if (isFlashing) {
        if (nextStrobeHeat >= STROBE_THRESHOLD) {
            nextHold = 1.0;
        }
    } else {
        if (isSceneCut && (!hasBaseline || flashSignal < baseline)) {
            nextBaseline = flashSignal;
        } else {
            float tau = (hasBaseline && flashSignal < baseline) ? BASELINE_DOWN_TAU_MS : BASELINE_TAU_MS;
            float alpha = 1.0 - exp(-uDtMs / tau);
            nextBaseline = hasBaseline ? (baseline + alpha * (flashSignal - baseline)) : flashSignal;
        }
        nextHasBaseline = true;
        nextHold = max(0.0, holdRemaining - (uDtMs / STROBE_HOLD_MS));
    }

    float targetGain = 1.0;
    if (isFlashing) {
        float safePeak = max(0.004, whitePeak);
        if (isSustainedWhite) {
            targetGain = clamp(MAX_WHITE_LUMA / safePeak, MIN_GAIN, 1.0);
        }
        if (isSuddenFlash) {
            float base = hasBaseline ? baseline : (80.0 / 255.0);
            float targetLuma = whitePeak - (whitePeak - base) * AUTO_AIM;
            float flashGain = clamp(targetLuma / safePeak, MIN_GAIN, 1.0);
            targetGain = isSustainedWhite ? min(targetGain, flashGain) : flashGain;
        }
    }

    float nextGain = currentGain;
    if (targetGain < currentGain) {
        nextGain = targetGain;
    } else if (!isFlashing && nextHold <= 0.0) {
        float washFactor = max(
            smoothstep(sustainedRatio * 0.55, sustainedRatio * 0.95, whiteRatio),
            smoothstep(washMean * 1.05, washMean * 1.35, whiteMean)
        );
        float ceilingGain = clamp(MAX_WHITE_LUMA / max(0.004, whitePeak), MIN_GAIN, 1.0);
        float recoveryTarget = mix(1.0, ceilingGain, washFactor);

        if (recoveryTarget > currentGain) {
            if (isSceneCut && washFactor < 0.25) {
                nextGain = recoveryTarget;
            } else {
                float releaseStep = uDtMs / NORMAL_RELEASE_MS;
                nextGain = min(recoveryTarget, currentGain + releaseStep);
            }
        }
    }

    uint flags = (nextHasBaseline ? 1u : 0u) | (isFlashing ? 2u : 0u) | 4u;
    outState = uvec4(
        floatBitsToUint(nextGain),
        floatBitsToUint(nextBaseline),
        packUnorm2x16(vec2(nextHold, nextStrobeHeat)),
        flags
    );
}`;

    // Pass 3 VS: Fetches gain once per vertex (3x/frame instead of millions) + transforms UV
    const VERT_PASS3_SRC = `#version 300 es
precision highp float;
uniform highp usampler2D uState;
uniform vec2 uUvScale;
out highp vec2 vUv;
flat out mediump float vGain;

void main() {
    vec2 pos = vec2(
        (gl_VertexID == 1) ? 3.0 : -1.0,
        (gl_VertexID == 2) ? 3.0 : -1.0
    );
    vec2 rawUv = vec2(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
    vUv = (rawUv - 0.5) * uUvScale + 0.5;
    vGain = uintBitsToFloat(texelFetch(uState, ivec2(0, 0), 0).r);
    gl_Position = vec4(pos, 0.0, 1.0);
}`;

    // Pass 3 FS: Minimal branchless FP16 display pass (1 texture fetch + 1 multiply)
    const PASS3_FRAG_SRC = `#version 300 es
precision mediump float;
uniform mediump sampler2D uVideo;
in highp vec2 vUv;
flat in mediump float vGain;
out vec4 outColor;

void main() {
    outColor = vec4(texture(uVideo, vUv).rgb * vGain, 1.0);
}`;

    // --- WebGL2 Renderer State ---
    let glCanvas = null;
    let gl = null;
    let glVao = null;
    let progPass1 = null;
    let pass1Programs = Object.create(null);
    let initPass1Grid = DEFAULT_PASS1_GRID;
    let progPass2 = null;
    let progPass3 = null;
    let extParallelCompile = null;
    let programsReady = false;
    let pendingShaders = [];
    let compilePollRafId = null;
    let locDtMs = null;
    let locResetState = null;
    let locSensitivity = null;
    let locUvScale = null;

    let videoTex = null;
    let downTex = [null, null];
    let downFbo = [null, null];
    let downReadIdx = 0;
    let downWriteIdx = 1;

    let stateTex = [null, null];
    let stateFbo = [null, null];
    let stateReadIdx = 0;
    let stateWriteIdx = 1;

    // Cached GL uniform / viewport state
    let lastSentReset = -1;
    let lastUploadedSensitivity = NaN;
    let uvScaleX = 1.0;
    let uvScaleY = 1.0;
    let lastUploadedUvScaleX = NaN;
    let lastUploadedUvScaleY = NaN;
    let uvContain = false;
    let vpX = 0;
    let vpY = 0;
    let vpW = 1;
    let vpH = 1;

    // Cached layout state (avoids 60Hz DOM/layout reads)
    let layoutDirty = true;
    let layoutRafId = null;
    let cachedCssWStr = "";
    let cachedCssHStr = "";
    let cachedLeftStr = "";
    let cachedTopStr = "";
    let cachedTransform = "";
    let cachedObjectFit = "";
    let cachedVideoW = 0;
    let cachedVideoH = 0;
    let cachedTargetW = 0;
    let cachedTargetH = 0;
    let lastInlineW = "";
    let lastInlineH = "";
    let lastInlineL = "";
    let lastInlineT = "";
    let lastInlineTransform = "";
    let isOverlayVisible = false;

    let isContextLost = false;
    let webglFailed = false;
    let hasRenderedFrame = false;
    let needsStateReset = true;
    let lastFrameTime = 0;
    let lastPresentedFrames = -1;
    let lastVideoTime = -1;
    let lastVideoSrc = "";

    // --- Runtime / Lifecycle State ---
    let isRuntimeActive = false;
    let activeVideo = null;
    let videoSupportsVfc = false;
    let frameHandle = null;
    let isUsingVfc = false;
    let isIntersecting = true;
    let lastNavUrl = location.href;

    let navTimer = null;
    let mountRetryTimer = null;

    let videoIntersectionObserver = null;
    let videoResizeObserver = null;
    let videoStyleObserver = null;
    let videoRefObserver = null;
    let observedVideoRef = null;
    let videoRefSyncQueued = false;
    let barObserver = null;
    let observedBar = null;
    let barSyncQueued = false;

    // Cross-tab listener handles
    let valueListenerIds = [];

    // Cached UI element references
    let styleEl = null;
    let wrapperEl = null;
    let btnEl = null;
    let dotEl = null;
    let tooltipEl = null;
    let popupEl = null;
    let powerPillEl = null;
    let optAutoEl = null;
    let optManualEl = null;
    let sliderContEl = null;
    let sliderLabelEl = null;
    let sliderInputEl = null;
    let sliderValEl = null;
    let tabGeneralEl = null;
    let tabAdvancedEl = null;
    let panelGeneralEl = null;
    let panelAdvancedEl = null;
    let gridValEl = null;
    let gridBtns = [];
    let gridMetaEl = null;
    let platformPills = Object.create(null);
    let activePopupTab = "general"; // "general" | "advanced"
    let isPopupOpen = false;
    let popupAnchorRect = null;
    let lastBtnStateKey = "";

    // Disabled: desynchronized causes D3D11/DWM swapchain stall spikes on desktop displays
    const USE_DESYNCHRONIZED = false;

    // --- OffscreenCanvas + MediaStreamTrackProcessor Worker Pipeline State ---
    // Offloads WebGL2 rendering + compositor commits off the main thread (eliminates main-thread jank drops on Twitch & Kick)
    let useWorkerMode = false;
    let workerFailed = false;
    let renderWorker = null;
    let renderWorkerUrl = null;
    let workerSessionId = 0;
    let workerStreamId = 0;
    let captureStream = null;
    let captureVideoTrack = null;
    let workerStreamAttached = false;
    let lastSentWorkerLayoutKey = "";

    function canUseWorkerPipeline() {
        return (
            IS_PLAYER_OVERLAY &&
            !workerFailed &&
            typeof Worker === "function" &&
            typeof OffscreenCanvas === "function" &&
            typeof HTMLCanvasElement !== "undefined" &&
            typeof HTMLCanvasElement.prototype.transferControlToOffscreen === "function" &&
            typeof MediaStreamTrackProcessor === "function" &&
            typeof VideoFrame === "function" &&
            typeof HTMLMediaElement !== "undefined" &&
            typeof HTMLMediaElement.prototype.captureStream === "function"
        );
    }

    const WORKER_RENDERER_SRC = `"use strict";
let offscreen = null;
let gl = null;
let glVao = null;
let progPass1 = null;
let pass1Programs = Object.create(null);
let progPass2 = null;
let progPass3 = null;
let programsReady = false;
let isContextLost = false;
let webglFailed = false;

let vertPass1Src = "";
let vertPass2Src = "";
let fragPass2Src = "";
let vertPass3Src = "";
let fragPass3Src = "";
let pass1Sources = Object.create(null);
let currentPass1Grid = 3;
let autoSensitivity = 0.5;
let useDesynchronized = false;

let locDtMs = null;
let locResetState = null;
let locSensitivity = null;
let locUvScale = null;

let videoTex = null;
let downTex = [null, null];
let downFbo = [null, null];
let downReadIdx = 0;
let downWriteIdx = 1;
let stateTex = [null, null];
let stateFbo = [null, null];
let stateReadIdx = 0;
let stateWriteIdx = 1;

let lastSentReset = -1;
let lastUploadedSensitivity = NaN;
let uvScaleX = 1.0;
let uvScaleY = 1.0;
let lastUploadedUvScaleX = NaN;
let lastUploadedUvScaleY = NaN;
let uvContain = false;
let vpX = 0;
let vpY = 0;
let vpW = 1;
let vpH = 1;
let targetW = 1;
let targetH = 1;

let needsStateReset = true;
let lastFrameTime = 0;
let hasEmittedFirstFrame = false;
let currentSessionId = 0;
let currentStreamId = 0;
let activeReader = null;
let lastFrameW = 0;
let lastFrameH = 0;

function compileProgram(context, vertSrc, fragSrc) {
    const vs = context.createShader(context.VERTEX_SHADER);
    context.shaderSource(vs, vertSrc);
    context.compileShader(vs);
    const fs = context.createShader(context.FRAGMENT_SHADER);
    context.shaderSource(fs, fragSrc);
    context.compileShader(fs);
    const prog = context.createProgram();
    context.attachShader(prog, vs);
    context.attachShader(prog, fs);
    context.linkProgram(prog);
    const ok = context.getProgramParameter(prog, context.LINK_STATUS);
    const log = ok ? "" : context.getProgramInfoLog(prog);
    context.deleteShader(vs);
    context.deleteShader(fs);
    if (!ok) {
        context.deleteProgram(prog);
        throw new Error("Worker program link error: " + log);
    }
    return prog;
}

function getOrCompilePass1(grid) {
    if (pass1Programs[grid]) return pass1Programs[grid];
    const src = pass1Sources[grid] || pass1Sources[3];
    const prog = compileProgram(gl, vertPass1Src, src);
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, "uVideo"), 0);
    gl.uniform1i(gl.getUniformLocation(prog, "uPrevDown"), 1);
    gl.useProgram(null);
    pass1Programs[grid] = prog;
    return prog;
}

function createVideoTexture(context) {
    const tex = context.createTexture();
    context.bindTexture(context.TEXTURE_2D, tex);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_BASE_LEVEL, 0);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAX_LEVEL, 0);
    return tex;
}

function createImmutableTexture(context, internalFormat, w, h, filter) {
    const tex = context.createTexture();
    context.bindTexture(context.TEXTURE_2D, tex);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, filter);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, filter);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    context.texStorage2D(context.TEXTURE_2D, 1, internalFormat, w, h);
    return tex;
}

function createFbo(context, tex) {
    const fbo = context.createFramebuffer();
    context.bindFramebuffer(context.FRAMEBUFFER, fbo);
    context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, context.TEXTURE_2D, tex, 0);
    const status = context.checkFramebufferStatus(context.FRAMEBUFFER);
    context.bindFramebuffer(context.FRAMEBUFFER, null);
    if (status !== context.FRAMEBUFFER_COMPLETE) {
        context.deleteFramebuffer(fbo);
        throw new Error("Worker incomplete FBO: " + status);
    }
    return fbo;
}

function destroyResources() {
    if (gl && !gl.isContextLost()) {
        try {
            if (videoTex) gl.deleteTexture(videoTex);
            if (downTex[0]) gl.deleteTexture(downTex[0]);
            if (downTex[1]) gl.deleteTexture(downTex[1]);
            if (downFbo[0]) gl.deleteFramebuffer(downFbo[0]);
            if (downFbo[1]) gl.deleteFramebuffer(downFbo[1]);
            if (stateTex[0]) gl.deleteTexture(stateTex[0]);
            if (stateTex[1]) gl.deleteTexture(stateTex[1]);
            if (stateFbo[0]) gl.deleteFramebuffer(stateFbo[0]);
            if (stateFbo[1]) gl.deleteFramebuffer(stateFbo[1]);
            const seen = new Set();
            for (const k of Object.keys(pass1Programs)) {
                if (pass1Programs[k]) { gl.deleteProgram(pass1Programs[k]); seen.add(pass1Programs[k]); }
            }
            if (progPass1 && !seen.has(progPass1)) gl.deleteProgram(progPass1);
            if (progPass2) gl.deleteProgram(progPass2);
            if (progPass3) gl.deleteProgram(progPass3);
            if (glVao) gl.deleteVertexArray(glVao);
        } catch { }
    }
    glVao = null;
    progPass1 = progPass2 = progPass3 = null;
    pass1Programs = Object.create(null);
    programsReady = false;
    videoTex = null;
    downTex = [null, null];
    downFbo = [null, null];
    stateTex = [null, null];
    stateFbo = [null, null];
    locDtMs = locResetState = locSensitivity = locUvScale = null;
    lastSentReset = -1;
    lastUploadedSensitivity = NaN;
    lastUploadedUvScaleX = NaN;
    lastUploadedUvScaleY = NaN;
}

function initResources() {
    if (!gl) return false;
    try {
        programsReady = false;
        pass1Programs = Object.create(null);
        glVao = gl.createVertexArray();
        gl.bindVertexArray(glVao);

        progPass1 = getOrCompilePass1(currentPass1Grid);
        progPass2 = compileProgram(gl, vertPass2Src, fragPass2Src);
        progPass3 = compileProgram(gl, vertPass3Src, fragPass3Src);

        gl.useProgram(progPass2);
        gl.uniform1i(gl.getUniformLocation(progPass2, "uCurrDown"), 1);
        gl.uniform1i(gl.getUniformLocation(progPass2, "uPrevState"), 2);
        locDtMs = gl.getUniformLocation(progPass2, "uDtMs");
        locResetState = gl.getUniformLocation(progPass2, "uResetState");
        locSensitivity = gl.getUniformLocation(progPass2, "uSensitivity");
        gl.uniform1f(locSensitivity, autoSensitivity);
        lastUploadedSensitivity = autoSensitivity;

        gl.useProgram(progPass3);
        gl.uniform1i(gl.getUniformLocation(progPass3, "uVideo"), 0);
        gl.uniform1i(gl.getUniformLocation(progPass3, "uState"), 2);
        locUvScale = gl.getUniformLocation(progPass3, "uUvScale");
        gl.uniform2f(locUvScale, uvScaleX, uvScaleY);
        lastUploadedUvScaleX = uvScaleX;
        lastUploadedUvScaleY = uvScaleY;
        gl.useProgram(null);

        videoTex = createVideoTexture(gl);
        downTex[0] = createImmutableTexture(gl, gl.RGBA8, 32, 18, gl.NEAREST);
        downTex[1] = createImmutableTexture(gl, gl.RGBA8, 32, 18, gl.NEAREST);
        downFbo[0] = createFbo(gl, downTex[0]);
        downFbo[1] = createFbo(gl, downTex[1]);

        const initState = new Uint32Array([0x3F800000, 0, 0, 0]);
        stateTex[0] = createImmutableTexture(gl, gl.RGBA32UI, 1, 1, gl.NEAREST);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, initState);
        stateTex[1] = createImmutableTexture(gl, gl.RGBA32UI, 1, 1, gl.NEAREST);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, initState);
        stateFbo[0] = createFbo(gl, stateTex[0]);
        stateFbo[1] = createFbo(gl, stateTex[1]);

        downReadIdx = 0;
        downWriteIdx = 1;
        stateReadIdx = 0;
        stateWriteIdx = 1;
        needsStateReset = true;
        lastSentReset = -1;

        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, stateTex[0]);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, downTex[0]);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, videoTex);

        gl.clearColor(0.0, 0.0, 0.0, 1.0);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);

        programsReady = true;
        return true;
    } catch (err) {
        webglFailed = true;
        destroyResources();
        self.postMessage({ type: "fatalError", reason: String(err) });
        return false;
    }
}

function releaseIdleVram() {
    if (!offscreen || !gl || isContextLost) return;
    try {
        gl.activeTexture(gl.TEXTURE0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    } catch { }
    if (offscreen.width !== 1 || offscreen.height !== 1) {
        offscreen.width = 1;
        offscreen.height = 1;
    }
    targetW = 1;
    targetH = 1;
}

function renderVideoFrame(frame, allowWhenPaused, nowTs, displayOnly) {
    try {
        if (!gl || !programsReady || isContextLost || webglFailed) return;
        const fw = frame.displayWidth || frame.codedWidth || 0;
        const fh = frame.displayHeight || frame.codedHeight || 0;
        if (fw > 0 && fh > 0 && (fw !== lastFrameW || fh !== lastFrameH)) {
            lastFrameW = fw;
            lastFrameH = fh;
            self.postMessage({ type: "videoSize", w: fw, h: fh });
        }

        gl.activeTexture(gl.TEXTURE0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);

        if (!displayOnly) {
            const ts = nowTs || performance.now();
            const dtMs = (!allowWhenPaused && lastFrameTime > 0)
                ? Math.min(Math.max(ts - lastFrameTime, 0), 250)
                : 16.67;
            lastFrameTime = allowWhenPaused ? 0 : ts;

            gl.bindFramebuffer(gl.FRAMEBUFFER, downFbo[downWriteIdx]);
            gl.viewport(0, 0, 32, 18);
            gl.useProgram(progPass1);
            gl.drawArrays(gl.TRIANGLES, 0, 3);

            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, downTex[downWriteIdx]);
            gl.bindFramebuffer(gl.FRAMEBUFFER, stateFbo[stateWriteIdx]);
            gl.viewport(0, 0, 1, 1);
            gl.useProgram(progPass2);
            gl.uniform1f(locDtMs, dtMs);

            const resetInt = needsStateReset ? 1 : 0;
            if (resetInt !== lastSentReset) {
                gl.uniform1i(locResetState, resetInt);
                lastSentReset = resetInt;
            }
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            needsStateReset = false;

            const tmpDown = downReadIdx;
            downReadIdx = downWriteIdx;
            downWriteIdx = tmpDown;

            const tmpState = stateReadIdx;
            stateReadIdx = stateWriteIdx;
            stateWriteIdx = tmpState;

            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, stateTex[stateReadIdx]);
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (uvContain) gl.clear(gl.COLOR_BUFFER_BIT);
        gl.viewport(vpX, vpY, vpW, vpH);
        gl.useProgram(progPass3);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        if (!hasEmittedFirstFrame) {
            hasEmittedFirstFrame = true;
            self.postMessage({ type: "firstFrame", sessionId: currentSessionId });
        }
    } catch (err) {
        webglFailed = true;
        self.postMessage({ type: "fatalError", reason: String(err) });
    } finally {
        try { frame.close(); } catch { }
    }
}

async function cancelActiveReader() {
    const r = activeReader;
    activeReader = null;
    if (r) {
        try { await r.cancel(); } catch { }
        try { r.releaseLock(); } catch { }
    }
}

async function pumpReadable(readable, myStreamId) {
    await cancelActiveReader();
    if (myStreamId !== currentStreamId) {
        try { await readable.cancel(); } catch { }
        return;
    }
    let reader = null;
    try {
        reader = readable.getReader();
        activeReader = reader;
        while (myStreamId === currentStreamId) {
            const res = await reader.read();
            if (!res || res.done) break;
            const frame = res.value;
            if (!frame) continue;
            if (myStreamId !== currentStreamId || isContextLost || webglFailed) {
                try { frame.close(); } catch { }
                break;
            }
            renderVideoFrame(frame, false, performance.now(), false);
        }
    } catch { } finally {
        if (activeReader === reader) {
            activeReader = null;
        }
        if (reader) {
            try { await reader.cancel(); } catch { }
            try { reader.releaseLock(); } catch { }
        }
    }
}

self.onmessage = (e) => {
    const d = e.data;
    if (!d) return;

    if (d.cmd === "init") {
        offscreen = d.offscreen;
        vertPass1Src = d.vertPass1;
        vertPass2Src = d.vertPass2;
        fragPass2Src = d.fragPass2;
        vertPass3Src = d.vertPass3;
        fragPass3Src = d.fragPass3;
        pass1Sources = d.pass1Sources;
        currentPass1Grid = d.pass1Grid;
        autoSensitivity = d.autoSensitivity;
        useDesynchronized = Boolean(d.useDesynchronized);

        offscreen.addEventListener("webglcontextlost", (ev) => {
            ev.preventDefault();
            isContextLost = true;
            programsReady = false;
            currentStreamId++;
            cancelActiveReader();
            self.postMessage({ type: "contextLost" });
        }, false);

        offscreen.addEventListener("webglcontextrestored", () => {
            isContextLost = false;
            webglFailed = false;
            if (initResources()) {
                self.postMessage({ type: "contextRestored" });
            }
        }, false);

        gl = offscreen.getContext("webgl2", {
            alpha: false,
            antialias: false,
            depth: false,
            stencil: false,
            premultipliedAlpha: false,
            preserveDrawingBuffer: false,
            powerPreference: "low-power",
            desynchronized: useDesynchronized
        });

        if (!gl) {
            webglFailed = true;
            self.postMessage({ type: "fatalError", reason: "No WebGL2 in Worker" });
            return;
        }

        if (initResources()) {
            self.postMessage({ type: "ready" });
        }
        return;
    }

    if (d.cmd === "resize") {
        if (!offscreen) return;
        const w = Math.max(1, d.width | 0);
        const h = Math.max(1, d.height | 0);
        if (w !== targetW || h !== targetH || offscreen.width !== w || offscreen.height !== h) {
            offscreen.width = w;
            offscreen.height = h;
            targetW = w;
            targetH = h;
        }
        vpX = d.vpX;
        vpY = d.vpY;
        vpW = d.vpW;
        vpH = d.vpH;
        uvScaleX = d.uvScaleX;
        uvScaleY = d.uvScaleY;
        uvContain = Boolean(d.uvContain);
        if (gl && programsReady && progPass3 && (uvScaleX !== lastUploadedUvScaleX || uvScaleY !== lastUploadedUvScaleY)) {
            gl.useProgram(progPass3);
            gl.uniform2f(locUvScale, uvScaleX, uvScaleY);
            lastUploadedUvScaleX = uvScaleX;
            lastUploadedUvScaleY = uvScaleY;
        }
        return;
    }

    if (d.cmd === "attachStream") {
        currentSessionId = d.sessionId;
        currentStreamId = d.streamId;
        if (d.resetFirstFrame) hasEmittedFirstFrame = false;
        pumpReadable(d.readable, d.streamId);
        return;
    }

    if (d.cmd === "detachStream") {
        currentStreamId++;
        cancelActiveReader();
        lastFrameTime = 0;
        if (d.resetState) {
            needsStateReset = true;
            hasEmittedFirstFrame = false;
        }
        if (d.freeVram) {
            hasEmittedFirstFrame = false;
            releaseIdleVram();
        }
        return;
    }

    if (d.cmd === "singleFrame") {
        currentSessionId = d.sessionId;
        if (d.frame) {
            renderVideoFrame(d.frame, Boolean(d.allowWhenPaused), d.now, false);
        }
        return;
    }

    if (d.cmd === "redrawDisplay") {
        if (d.frame) {
            renderVideoFrame(d.frame, true, performance.now(), true);
        }
        return;
    }

    if (d.cmd === "setSensitivity") {
        autoSensitivity = d.value;
        if (gl && programsReady && !isContextLost && !webglFailed && progPass2 && locSensitivity && autoSensitivity !== lastUploadedSensitivity) {
            gl.useProgram(progPass2);
            gl.uniform1f(locSensitivity, autoSensitivity);
            gl.useProgram(null);
            lastUploadedSensitivity = autoSensitivity;
        }
        return;
    }

    if (d.cmd === "setPass1Grid") {
        currentPass1Grid = d.value;
        needsStateReset = true;
        if (gl && programsReady && !isContextLost && !webglFailed) {
            try {
                progPass1 = getOrCompilePass1(currentPass1Grid);
            } catch (err) {
                webglFailed = true;
                self.postMessage({ type: "fatalError", reason: String(err) });
            }
        }
        return;
    }

    if (d.cmd === "resetState") {
        needsStateReset = true;
        lastFrameTime = 0;
        return;
    }

    if (d.cmd === "destroy") {
        currentStreamId++;
        cancelActiveReader();
        destroyResources();
        if (gl) {
            try {
                const ext = gl.getExtension("WEBGL_lose_context");
                if (ext) ext.loseContext();
            } catch { }
            gl = null;
        }
        offscreen = null;
    }
};`;

    function stopCaptureTracks() {
        workerStreamAttached = false;
        if (captureVideoTrack) {
            try { captureVideoTrack.stop(); } catch { }
            captureVideoTrack = null;
        }
        if (captureStream) {
            try {
                const tracks = captureStream.getTracks();
                for (let i = 0; i < tracks.length; i++) {
                    try { tracks[i].stop(); } catch { }
                }
            } catch { }
            captureStream = null;
        }
    }

    function detachWorkerStream(freeVram, resetState) {
        stopCaptureTracks();
        if (renderWorker) {
            try {
                renderWorker.postMessage({
                    cmd: "detachStream",
                    freeVram: Boolean(freeVram),
                    resetState: Boolean(resetState)
                });
            } catch { }
        }
        if (freeVram) {
            cachedTargetW = 1;
            cachedTargetH = 1;
            lastSentWorkerLayoutKey = "";
            layoutDirty = true;
        }
    }

    function destroyWorker() {
        stopCaptureTracks();
        if (renderWorker) {
            try { renderWorker.postMessage({ cmd: "destroy" }); } catch { }
            try { renderWorker.terminate(); } catch { }
            renderWorker = null;
        }
        if (renderWorkerUrl) {
            try { URL.revokeObjectURL(renderWorkerUrl); } catch { }
            renderWorkerUrl = null;
        }
        useWorkerMode = false;
        lastSentWorkerLayoutKey = "";
    }

    function fallbackFromWorkerToMainThread() {
        destroyWorker();
        workerFailed = true;
        if (glCanvas) {
            try { glCanvas.remove(); } catch { }
            glCanvas = null;
        }
        if (activeVideo && activeVideo.style.opacity) {
            activeVideo.style.opacity = "";
        }
        isContextLost = false;
        webglFailed = false;
        hasRenderedFrame = false;
        isOverlayVisible = false;
        cachedTargetW = 0;
        cachedTargetH = 0;
        resetLayoutCaches();
        if (popupEl) updatePopupUI();
        if (isRuntimeActive && isEnabled && currentMode === "auto" && activeVideo && activeVideo.isConnected) {
            applyFilterState();
        }
    }

    function resetWorkerState() {
        needsStateReset = true;
        lastFrameTime = 0;
        if (useWorkerMode && renderWorker) {
            try { renderWorker.postMessage({ cmd: "resetState" }); } catch { }
        }
    }

    function sendSingleFrameToWorker(video, allowWhenPaused, displayOnly) {
        if (!useWorkerMode || !renderWorker || !video || video !== activeVideo || isContextLost || webglFailed) return false;
        if (!isRuntimeActive || !isEnabled || currentMode !== "auto" || !video.isConnected) return false;
        if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return false;
        if (layoutDirty || video.videoWidth !== cachedVideoW || video.videoHeight !== cachedVideoH) {
            if (!syncCanvasLayout()) return false;
        }
        let vf = null;
        try {
            vf = new VideoFrame(video);
            renderWorker.postMessage({
                cmd: displayOnly ? "redrawDisplay" : "singleFrame",
                frame: vf,
                allowWhenPaused: Boolean(allowWhenPaused),
                now: performance.now(),
                sessionId: workerSessionId
            }, [vf]);
            return true;
        } catch {
            if (vf) try { vf.close(); } catch { }
            return false;
        }
    }

    function attachWorkerStream(video) {
        if (
            !useWorkerMode ||
            !renderWorker ||
            !isRuntimeActive ||
            !isEnabled ||
            currentMode !== "auto" ||
            !video ||
            video !== activeVideo ||
            !video.isConnected ||
            webglFailed ||
            isContextLost ||
            document.hidden ||
            !isIntersecting ||
            video.paused ||
            video.ended
        ) {
            return false;
        }

        // DRM / EME video cannot be captured via captureStream()
        if (video.mediaKeys) {
            fallbackFromWorkerToMainThread();
            return false;
        }

        if (workerStreamAttached && captureVideoTrack && captureVideoTrack.readyState === "live") {
            return true;
        }

        if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
            return false;
        }

        if (layoutDirty || video.videoWidth !== cachedVideoW || video.videoHeight !== cachedVideoH) {
            if (!syncCanvasLayout()) return false;
        }

        stopCaptureTracks();

        try {
            const stream = video.captureStream();
            // Immediately release any audio capture tracks so browser audio stays untouched
            const audioTracks = stream.getAudioTracks();
            for (let i = 0; i < audioTracks.length; i++) {
                try { audioTracks[i].stop(); } catch { }
                try { stream.removeTrack(audioTracks[i]); } catch { }
            }

            const vTrack = stream.getVideoTracks()[0];
            if (!vTrack) {
                if (video.readyState >= 3) {
                    fallbackFromWorkerToMainThread();
                }
                return false;
            }

            const processor = new MediaStreamTrackProcessor({ track: vTrack, maxBufferSize: 1 });
            captureStream = stream;
            captureVideoTrack = vTrack;
            workerStreamAttached = true;

            vTrack.addEventListener("ended", () => {
                if (captureVideoTrack !== vTrack) return;
                workerStreamAttached = false;
                captureVideoTrack = null;
                captureStream = null;
                if (isRuntimeActive && isEnabled && currentMode === "auto" && activeVideo === video && !video.paused && !video.ended && !document.hidden && isIntersecting) {
                    setTimeout(() => {
                        if (activeVideo === video && useWorkerMode) {
                            attachWorkerStream(video);
                        }
                    }, 50);
                }
            }, { once: true });

            workerStreamId++;
            renderWorker.postMessage({
                cmd: "attachStream",
                readable: processor.readable,
                streamId: workerStreamId,
                sessionId: workerSessionId,
                resetFirstFrame: !hasRenderedFrame
            }, [processor.readable]);
            return true;
        } catch {
            fallbackFromWorkerToMainThread();
            return false;
        }
    }

    function initWorkerCanvas(canvas) {
        let offscreen = null;
        let url = null;
        let worker = null;
        try {
            offscreen = canvas.transferControlToOffscreen();
            url = URL.createObjectURL(new Blob([WORKER_RENDERER_SRC], { type: "application/javascript" }));
            worker = new Worker(url);

            worker.onerror = () => {
                fallbackFromWorkerToMainThread();
            };

            worker.onmessage = (e) => {
                const msg = e.data;
                if (!msg || worker !== renderWorker) return;

                if (msg.type === "firstFrame") {
                    if (msg.sessionId === workerSessionId && isRuntimeActive && isEnabled && currentMode === "auto" && activeVideo) {
                        hasRenderedFrame = true;
                        activateOverlayVisibility();
                    }
                    return;
                }
                if (msg.type === "videoSize") {
                    if (msg.w !== cachedVideoW || msg.h !== cachedVideoH) {
                        layoutDirty = true;
                        if (activeVideo && !activeVideo.paused) {
                            syncCanvasLayout();
                        }
                    }
                    return;
                }
                if (msg.type === "contextLost") {
                    isContextLost = true;
                    stopCaptureTracks();
                    deactivateOverlayVisibility(false);
                    return;
                }
                if (msg.type === "contextRestored") {
                    isContextLost = false;
                    webglFailed = false;
                    layoutDirty = true;
                    cachedTargetW = 0;
                    cachedTargetH = 0;
                    lastSentWorkerLayoutKey = "";
                    if (isRuntimeActive && isEnabled && currentMode === "auto" && activeVideo) {
                        syncCanvasLayout();
                        if (activeVideo.paused && activeVideo.readyState >= 2) {
                            sendSingleFrameToWorker(activeVideo, true, false);
                        } else {
                            attachWorkerStream(activeVideo);
                        }
                    }
                    return;
                }
                if (msg.type === "fatalError") {
                    fallbackFromWorkerToMainThread();
                }
            };

            const pass1Sources = Object.create(null);
            for (let i = 0; i < PASS1_GRID_OPTIONS.length; i++) {
                const g = PASS1_GRID_OPTIONS[i];
                pass1Sources[g] = buildPass1FragSrc(g);
            }

            renderWorker = worker;
            renderWorkerUrl = url;
            useWorkerMode = true;
            lastSentWorkerLayoutKey = "";

            worker.postMessage({
                cmd: "init",
                offscreen,
                vertPass1: VERT_PASS1_SRC,
                vertPass2: VERT_PASS2_SRC,
                fragPass2: PASS2_FRAG_SRC,
                vertPass3: VERT_PASS3_SRC,
                fragPass3: PASS3_FRAG_SRC,
                pass1Sources,
                pass1Grid,
                autoSensitivity,
                useDesynchronized: USE_DESYNCHRONIZED
            }, [offscreen]);

            if (popupEl) updatePopupUI();
            return true;
        } catch {
            if (worker) try { worker.terminate(); } catch { }
            if (url) try { URL.revokeObjectURL(url); } catch { }
            renderWorker = null;
            renderWorkerUrl = null;
            useWorkerMode = false;
            workerFailed = true;
            return false;
        }
    }

    // --- WebGL2 Setup & Teardown ---
    function cancelCompilePoll() {
        if (compilePollRafId !== null) {
            cancelAnimationFrame(compilePollRafId);
            compilePollRafId = null;
        }
    }

    function deletePendingShaders() {
        if (gl && !gl.isContextLost()) {
            for (let i = 0; i < pendingShaders.length; i++) {
                try { gl.deleteShader(pendingShaders[i]); } catch { }
            }
        }
        pendingShaders = [];
    }

    function startProgramLink(context, vertSrc, fragSrc) {
        const vs = context.createShader(context.VERTEX_SHADER);
        context.shaderSource(vs, vertSrc);
        context.compileShader(vs);

        const fs = context.createShader(context.FRAGMENT_SHADER);
        context.shaderSource(fs, fragSrc);
        context.compileShader(fs);

        const prog = context.createProgram();
        context.attachShader(prog, vs);
        context.attachShader(prog, fs);
        context.linkProgram(prog);
        pendingShaders.push(vs, fs);
        return prog;
    }

    function uploadSensitivityUniforms() {
        if (useWorkerMode) {
            if (!renderWorker || isContextLost || webglFailed) return;
            if (autoSensitivity === lastUploadedSensitivity) return;
            try { renderWorker.postMessage({ cmd: "setSensitivity", value: autoSensitivity }); } catch { }
            lastUploadedSensitivity = autoSensitivity;
            return;
        }
        if (!gl || !programsReady || isContextLost || webglFailed) return;
        if (autoSensitivity === lastUploadedSensitivity) return;
        if (progPass2 && locSensitivity) {
            gl.useProgram(progPass2);
            gl.uniform1f(locSensitivity, autoSensitivity);
        }
        gl.useProgram(null);
        lastUploadedSensitivity = autoSensitivity;
    }

    function compileAndBindPass1Program(gridSize) {
        if (!gl || isContextLost || webglFailed) return null;
        const n = clampPass1Grid(gridSize);
        if (pass1Programs[n]) return pass1Programs[n];

        let vs = null;
        let fs = null;
        let prog = null;
        try {
            vs = gl.createShader(gl.VERTEX_SHADER);
            gl.shaderSource(vs, VERT_PASS1_SRC);
            gl.compileShader(vs);

            fs = gl.createShader(gl.FRAGMENT_SHADER);
            gl.shaderSource(fs, buildPass1FragSrc(n));
            gl.compileShader(fs);

            prog = gl.createProgram();
            gl.attachShader(prog, vs);
            gl.attachShader(prog, fs);
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
                throw new Error("Pass 1 link error: " + gl.getProgramInfoLog(prog));
            }
            gl.deleteShader(vs);
            gl.deleteShader(fs);
            vs = fs = null;

            gl.useProgram(prog);
            gl.uniform1i(gl.getUniformLocation(prog, "uVideo"), 0);
            gl.uniform1i(gl.getUniformLocation(prog, "uPrevDown"), 1);
            gl.useProgram(null);

            pass1Programs[n] = prog;
            return prog;
        } catch {
            if (vs) try { gl.deleteShader(vs); } catch { }
            if (fs) try { gl.deleteShader(fs); } catch { }
            if (prog) try { gl.deleteProgram(prog); } catch { }
            handleFatalWebGLError();
            return null;
        }
    }

    function applyPass1Grid() {
        needsStateReset = true;
        if (useWorkerMode) {
            if (!renderWorker || isContextLost || webglFailed) return;
            try { renderWorker.postMessage({ cmd: "setPass1Grid", value: pass1Grid }); } catch { }
            if (isEnabled && currentMode === "auto" && activeVideo && activeVideo.paused && activeVideo.readyState >= 2) {
                sendSingleFrameToWorker(activeVideo, true, false);
            }
            return;
        }
        if (!gl || isContextLost || webglFailed || !programsReady) return;
        const nextProg = compileAndBindPass1Program(pass1Grid);
        if (!nextProg) return;
        progPass1 = nextProg;
        if (isEnabled && currentMode === "auto" && activeVideo && activeVideo.paused && activeVideo.readyState >= 2) {
            renderFrame(activeVideo, true, performance.now());
        }
    }

    function finalizePrograms() {
        if (!gl || !progPass1 || !progPass2 || !progPass3) return false;
        try {
            const progs = [progPass1, progPass2, progPass3];
            for (let i = 0; i < progs.length; i++) {
                if (!gl.getProgramParameter(progs[i], gl.LINK_STATUS)) {
                    throw new Error("Program link error: " + gl.getProgramInfoLog(progs[i]));
                }
            }
            deletePendingShaders();

            // Dedicated persistent texture units:
            //   Unit 0: videoTex (never rebound)
            //   Unit 1: downTex ping-pong
            //   Unit 2: stateTex ping-pong
            gl.useProgram(progPass1);
            gl.uniform1i(gl.getUniformLocation(progPass1, "uVideo"), 0);
            gl.uniform1i(gl.getUniformLocation(progPass1, "uPrevDown"), 1);
            pass1Programs[initPass1Grid] = progPass1;

            gl.useProgram(progPass2);
            gl.uniform1i(gl.getUniformLocation(progPass2, "uCurrDown"), 1);
            gl.uniform1i(gl.getUniformLocation(progPass2, "uPrevState"), 2);
            locDtMs = gl.getUniformLocation(progPass2, "uDtMs");
            locResetState = gl.getUniformLocation(progPass2, "uResetState");
            locSensitivity = gl.getUniformLocation(progPass2, "uSensitivity");
            gl.uniform1f(locSensitivity, autoSensitivity);
            lastUploadedSensitivity = autoSensitivity;

            gl.useProgram(progPass3);
            gl.uniform1i(gl.getUniformLocation(progPass3, "uVideo"), 0);
            gl.uniform1i(gl.getUniformLocation(progPass3, "uState"), 2);
            locUvScale = gl.getUniformLocation(progPass3, "uUvScale");
            gl.uniform2f(locUvScale, uvScaleX, uvScaleY);
            lastUploadedUvScaleX = uvScaleX;
            lastUploadedUvScaleY = uvScaleY;
            gl.useProgram(null);

            programsReady = true;
            if (pass1Grid !== initPass1Grid) {
                const switched = compileAndBindPass1Program(pass1Grid);
                if (!switched) return false;
                progPass1 = switched;
            }
            return true;
        } catch {
            deletePendingShaders();
            handleFatalWebGLError();
            return false;
        }
    }

    function checkProgramsReady() {
        if (programsReady) return true;
        if (!gl || isContextLost || webglFailed || !progPass1 || !progPass2 || !progPass3) {
            return false;
        }
        if (extParallelCompile) {
            const flag = extParallelCompile.COMPLETION_STATUS_KHR;
            if (
                !gl.getProgramParameter(progPass1, flag) ||
                !gl.getProgramParameter(progPass2, flag) ||
                !gl.getProgramParameter(progPass3, flag)
            ) {
                return false;
            }
        }
        return finalizePrograms();
    }

    function scheduleCompilePoll() {
        if (compilePollRafId !== null || programsReady || webglFailed || isContextLost) return;
        compilePollRafId = requestAnimationFrame(() => {
            compilePollRafId = null;
            if (!isRuntimeActive || !isEnabled || currentMode !== "auto" || !activeVideo || webglFailed || isContextLost) return;
            if (checkProgramsReady()) {
                if (activeVideo.paused && activeVideo.readyState >= 2) {
                    renderFrame(activeVideo, true, performance.now());
                } else {
                    scheduleNextFrame(activeVideo);
                }
            } else {
                scheduleCompilePoll();
            }
        });
    }

    function createVideoTexture(context) {
        const tex = context.createTexture();
        context.bindTexture(context.TEXTURE_2D, tex);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_BASE_LEVEL, 0);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAX_LEVEL, 0);
        return tex;
    }

    function createImmutableTexture(context, internalFormat, w, h, filter) {
        const tex = context.createTexture();
        context.bindTexture(context.TEXTURE_2D, tex);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, filter);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, filter);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
        context.texStorage2D(context.TEXTURE_2D, 1, internalFormat, w, h);
        return tex;
    }

    function createFbo(context, tex) {
        const fbo = context.createFramebuffer();
        context.bindFramebuffer(context.FRAMEBUFFER, fbo);
        context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, context.TEXTURE_2D, tex, 0);
        const status = context.checkFramebufferStatus(context.FRAMEBUFFER);
        context.bindFramebuffer(context.FRAMEBUFFER, null);
        if (status !== context.FRAMEBUFFER_COMPLETE) {
            context.deleteFramebuffer(fbo);
            throw new Error("Incomplete FBO: " + status);
        }
        return fbo;
    }

    function initWebGLResources() {
        if (!gl) return false;
        try {
            cancelCompilePoll();
            programsReady = false;
            extParallelCompile = gl.getExtension("KHR_parallel_shader_compile");

            glVao = gl.createVertexArray();
            gl.bindVertexArray(glVao); // Permanently bound for this private context

            // Kick off all shader compiles & links upfront (non-blocking when KHR_parallel_shader_compile is present)
            pass1Programs = Object.create(null);
            initPass1Grid = pass1Grid;
            progPass1 = startProgramLink(gl, VERT_PASS1_SRC, buildPass1FragSrc(initPass1Grid));
            progPass2 = startProgramLink(gl, VERT_PASS2_SRC, PASS2_FRAG_SRC);
            progPass3 = startProgramLink(gl, VERT_PASS3_SRC, PASS3_FRAG_SRC);

            videoTex = createVideoTexture(gl);

            downTex[0] = createImmutableTexture(gl, gl.RGBA8, 32, 18, gl.NEAREST);
            downTex[1] = createImmutableTexture(gl, gl.RGBA8, 32, 18, gl.NEAREST);
            downFbo[0] = createFbo(gl, downTex[0]);
            downFbo[1] = createFbo(gl, downTex[1]);

            // Initial 1x1 RGBA32UI state: gain=1.0f (0x3F800000), baseline=0, hold/heat=0, flags=0
            const initState = new Uint32Array([0x3F800000, 0, 0, 0]);
            stateTex[0] = createImmutableTexture(gl, gl.RGBA32UI, 1, 1, gl.NEAREST);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, initState);
            stateTex[1] = createImmutableTexture(gl, gl.RGBA32UI, 1, 1, gl.NEAREST);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, initState);
            stateFbo[0] = createFbo(gl, stateTex[0]);
            stateFbo[1] = createFbo(gl, stateTex[1]);

            downReadIdx = 0;
            downWriteIdx = 1;
            stateReadIdx = 0;
            stateWriteIdx = 1;
            needsStateReset = true;
            lastSentReset = -1;

            // Establish all persistent unit bindings AFTER all textures are created
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, stateTex[0]);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, downTex[0]);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, videoTex);

            gl.clearColor(0.0, 0.0, 0.0, 1.0);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.BLEND);

            if (!extParallelCompile) {
                return finalizePrograms();
            }
            checkProgramsReady();
            return !webglFailed;
        } catch {
            webglFailed = true;
            destroyWebGLResources();
            return false;
        }
    }

    function destroyWebGLResources() {
        cancelCompilePoll();
        deletePendingShaders();
        if (gl && !gl.isContextLost()) {
            try {
                if (videoTex) gl.deleteTexture(videoTex);
                if (downTex[0]) gl.deleteTexture(downTex[0]);
                if (downTex[1]) gl.deleteTexture(downTex[1]);
                if (downFbo[0]) gl.deleteFramebuffer(downFbo[0]);
                if (downFbo[1]) gl.deleteFramebuffer(downFbo[1]);
                if (stateTex[0]) gl.deleteTexture(stateTex[0]);
                if (stateTex[1]) gl.deleteTexture(stateTex[1]);
                if (stateFbo[0]) gl.deleteFramebuffer(stateFbo[0]);
                if (stateFbo[1]) gl.deleteFramebuffer(stateFbo[1]);
                const deletedPass1 = new Set();
                for (let i = 0; i < PASS1_GRID_OPTIONS.length; i++) {
                    const p = pass1Programs[PASS1_GRID_OPTIONS[i]];
                    if (p) {
                        gl.deleteProgram(p);
                        deletedPass1.add(p);
                    }
                }
                if (progPass1 && !deletedPass1.has(progPass1)) gl.deleteProgram(progPass1);
                if (progPass2) gl.deleteProgram(progPass2);
                if (progPass3) gl.deleteProgram(progPass3);
                if (glVao) gl.deleteVertexArray(glVao);
            } catch { }
        }
        glVao = null;
        progPass1 = progPass2 = progPass3 = null;
        pass1Programs = Object.create(null);
        extParallelCompile = null;
        programsReady = false;
        videoTex = null;
        downTex = [null, null];
        downFbo = [null, null];
        stateTex = [null, null];
        stateFbo = [null, null];
        locDtMs = locResetState = locSensitivity = locUvScale = null;
        lastSentReset = -1;
        lastUploadedSensitivity = NaN;
        lastUploadedUvScaleX = NaN;
        lastUploadedUvScaleY = NaN;
    }

    function releaseIdleVram() {
        if (!glCanvas || !gl || isContextLost) return;
        try {
            gl.activeTexture(gl.TEXTURE0);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        } catch { }
        if (glCanvas.width !== 1 || glCanvas.height !== 1) {
            glCanvas.width = 1;
            glCanvas.height = 1;
        }
        cachedTargetW = 1;
        cachedTargetH = 1;
        layoutDirty = true;
    }

    function onContextLost(e) {
        e.preventDefault();
        isContextLost = true;
        programsReady = false;
        cancelCompilePoll();
        cancelFrameLoop();
        deactivateOverlayVisibility(false);
    }

    function onContextRestored() {
        isContextLost = false;
        webglFailed = false;
        layoutDirty = true;
        cachedTargetW = 0;
        cachedTargetH = 0;
        if (isRuntimeActive && initWebGLResources() && isEnabled && currentMode === "auto" && activeVideo) {
            syncCanvasLayout();
            if (activeVideo.paused && activeVideo.readyState >= 2) {
                renderFrame(activeVideo, true, performance.now());
            } else {
                scheduleNextFrame(activeVideo);
            }
        }
    }

    // --- Styles (only the active platform's button CSS is injected) ---
    function buildPlatformCSS() {
        const fontFamily = IS_TWITCH
            ? 'var(--font-base, "Inter", "Roobert", "Helvetica Neue", Helvetica, Arial, sans-serif)'
            : IS_KICK
                ? 'Inter, "Inter Fallback", system-ui, -apple-system, sans-serif'
                : '"Roboto", "Arial", sans-serif';
        const popupBg = IS_PLAYER_OVERLAY ? "rgba(24, 24, 27, 0.98)" : "rgba(28, 28, 28, 0.98)";
        const canvasInitDim = IS_PLAYER_OVERLAY ? "width: 100%; height: 100%;" : "width: 0; height: 0;";

        const buttonCSS = IS_TWITCH ? `
#fbd-wrapper {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    margin: 0 2px 0 0;
    flex-shrink: 0;
}
#fbd-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 9999px;
    border: none;
    background-color: transparent;
    color: var(--color-text-overlay, #ffffff);
    cursor: pointer;
    padding: 0;
    margin: 0;
    box-sizing: border-box;
    transition: background-color 0.15s ease;
}
#fbd-wrapper:hover #fbd-btn {
    background-color: rgba(255, 255, 255, 0.2);
}
#fbd-btn:active {
    background-color: rgba(255, 255, 255, 0.28);
}
#fbd-btn:focus-visible {
    outline: 2px solid var(--color-accent, #9147ff);
    outline-offset: -2px;
}
#fbd-green-dot {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background-color: #00e676;
    box-shadow: 0 0 4px rgba(0, 230, 118, 0.85);
    pointer-events: none;
}
#fbd-btn[aria-pressed="false"] #fbd-green-dot {
    display: none;
}
#fbd-tooltip {
    position: absolute;
    bottom: calc(100% + 10px);
    left: 50%;
    transform: translateX(-50%);
    background-color: rgba(24, 24, 27, 0.96);
    color: #efeff1;
    font-family: ${fontFamily};
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    padding: 5px 9px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 6px;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.14s ease-in-out, visibility 0.14s;
    z-index: 99999;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.55);
}
#fbd-wrapper:hover:not([data-popup-open="true"]) #fbd-tooltip {
    opacity: 1;
    visibility: visible;
}` : IS_KICK ? `
#fbd-wrapper {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    height: 48px;
    margin: 0;
    flex-shrink: 0;
}
#fbd-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    height: 48px;
    border-radius: 8px;
    border: none;
    background-color: transparent;
    color: #ffffff;
    cursor: pointer;
    padding: 0;
    margin: 0;
    box-sizing: border-box;
    transition: background-color 0.15s ease;
}
#fbd-wrapper:hover #fbd-btn {
    background-color: rgba(255, 255, 255, 0.14);
}
#fbd-btn:active {
    background-color: rgba(255, 255, 255, 0.22);
}
#fbd-btn:focus-visible {
    outline: 2px solid #53fc18;
    outline-offset: -2px;
}
#fbd-green-dot {
    position: absolute;
    top: 10px;
    right: 10px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background-color: #00e676;
    box-shadow: 0 0 4px rgba(0, 230, 118, 0.85);
    pointer-events: none;
}
#fbd-btn[aria-pressed="false"] #fbd-green-dot {
    display: none;
}
#fbd-tooltip {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 50%;
    transform: translateX(-50%);
    background-color: rgba(24, 24, 27, 0.96);
    color: #efeff1;
    font-family: ${fontFamily};
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    padding: 5px 9px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 6px;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.14s ease-in-out, visibility 0.14s;
    z-index: 99999;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.55);
}
#fbd-wrapper:hover:not([data-popup-open="true"]) #fbd-tooltip {
    opacity: 1;
    visibility: visible;
}` : `
#fbd-wrapper {
    position: relative;
    display: inline-flex;
    align-items: center;
    margin: 0 8px;
    flex-shrink: 0;
    vertical-align: middle;
    height: 40px;
}
#fbd-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    border-radius: 20px;
    border: none;
    background-color: var(--yt-spec-badge-chip-background, var(--yt-sys-color-baseline--additive-background, rgba(0, 0, 0, 0.05)));
    color: var(--yt-spec-text-primary, var(--yt-sys-color-baseline--text-primary, #0f0f0f));
    cursor: pointer;
    padding: 0;
    margin: 0;
    box-sizing: border-box;
    transition: background-color 0.2s;
}
#fbd-wrapper:hover #fbd-btn {
    background-color: var(--yt-spec-button-chip-background-hover, var(--yt-sys-color-baseline--button-chip-background-hover, rgba(0, 0, 0, 0.1)));
}
html[dark] #fbd-btn {
    background-color: var(--yt-spec-badge-chip-background, var(--yt-sys-color-baseline--additive-background, rgba(255, 255, 255, 0.1)));
    color: var(--yt-spec-text-primary, var(--yt-sys-color-baseline--text-primary, #f1f1f1));
}
html[dark] #fbd-wrapper:hover #fbd-btn {
    background-color: var(--yt-spec-button-chip-background-hover, var(--yt-sys-color-baseline--button-chip-background-hover, rgba(255, 255, 255, 0.2)));
}
#fbd-green-dot {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background-color: #00c853;
    box-shadow: 0 0 3px rgba(0, 200, 83, 0.7);
    pointer-events: none;
}
html[dark] #fbd-green-dot {
    background-color: #00e676;
    box-shadow: 0 0 3px rgba(0, 230, 118, 0.7);
}
#fbd-btn[aria-pressed="false"] #fbd-green-dot {
    display: none;
}
#fbd-tooltip {
    position: absolute;
    bottom: calc(100% + 10px);
    left: 50%;
    transform: translateX(-50%);
    background-color: rgba(97, 97, 97, 0.95);
    color: #ffffff;
    font-family: ${fontFamily};
    font-size: 12px;
    line-height: 16px;
    font-weight: 400;
    padding: 6px 10px;
    border-radius: 4px;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.15s ease-in-out, visibility 0.15s;
    z-index: 99999;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
}
#fbd-wrapper:hover:not([data-popup-open="true"]) #fbd-tooltip {
    opacity: 1;
    visibility: visible;
}
#fbd-wrapper[data-layout="shorts"] {
    margin: 0 0 16px 0;
    width: 48px;
    height: 48px;
    justify-content: center;
}
#fbd-wrapper[data-layout="shorts"] #fbd-btn {
    width: 48px;
    height: 48px;
    border-radius: 24px;
}
#fbd-wrapper[data-layout="shorts"] #fbd-green-dot {
    top: 8px;
    right: 8px;
    width: 6px;
    height: 6px;
}
#fbd-wrapper[data-layout="shorts"] #fbd-tooltip {
    top: calc(100% + 10px);
    bottom: auto;
}`;

        return `
#fbd-webgl-canvas {
    position: absolute;
    top: 0;
    left: 0;
    ${canvasInitDim}
    pointer-events: none;
    display: none;
    margin: 0;
    padding: 0;
    border: 0;
    contain: strict;
}${buttonCSS}
#fbd-popup {
    position: fixed;
    top: 0;
    left: 0;
    width: 248px;
    background-color: ${popupBg};
    color: #efeff1;
    font-family: ${fontFamily};
    border: 1px solid rgba(255, 255, 255, 0.15);
    border-radius: 12px;
    padding: 8px 6px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.72);
    z-index: 2147483647;
    display: none;
    flex-direction: column;
    gap: 2px;
    user-select: none;
    box-sizing: border-box;
}
.fbd-popup-header {
    padding: 4px 10px 6px 10px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: rgba(239, 239, 241, 0.58);
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    margin-bottom: 4px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}
.fbd-pill-btn {
    border: none;
    border-radius: 999px;
    padding: 2px 8px;
    font-family: inherit;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.4px;
    cursor: pointer;
    background-color: rgba(255, 255, 255, 0.1);
    color: rgba(239, 239, 241, 0.68);
    transition: background-color 0.15s ease, color 0.15s ease;
}
.fbd-pill-btn:hover {
    background-color: rgba(255, 255, 255, 0.16);
}
.fbd-pill-btn[aria-pressed="true"] {
    background-color: rgba(0, 230, 118, 0.18);
    color: #00e676;
}
.fbd-pill-btn[aria-pressed="true"]:hover {
    background-color: rgba(0, 230, 118, 0.26);
}
.fbd-mode-group {
    display: flex;
    flex-direction: column;
    gap: 2px;
}
.fbd-popup-opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 8px 10px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: inherit;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease;
    box-sizing: border-box;
}
.fbd-popup-opt[data-active="true"] {
    background-color: rgba(255, 255, 255, 0.08);
}
.fbd-popup-opt:hover {
    background-color: rgba(255, 255, 255, 0.12);
}
.fbd-opt-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
}
.fbd-opt-title {
    font-size: 13px;
    font-weight: 500;
    color: #ffffff;
}
.fbd-opt-desc {
    font-size: 11px;
    color: rgba(239, 239, 241, 0.6);
}
.fbd-opt-check {
    font-size: 14px;
    font-weight: 700;
    color: #00e676;
    margin-left: 8px;
    opacity: 0;
    transition: opacity 0.15s ease;
}
.fbd-popup-opt[data-active="true"] .fbd-opt-check {
    opacity: 1;
}
#fbd-slider-container {
    margin-top: 6px;
    padding: 6px 10px 4px 10px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    flex-direction: column;
    gap: 4px;
    transition: opacity 0.2s ease;
}
#fbd-slider-container[data-disabled="true"] {
    opacity: 0.4;
    pointer-events: none;
}
.fbd-slider-header {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: rgba(239, 239, 241, 0.72);
}
#fbd-slider-val {
    font-weight: 600;
    color: #00e676;
}
#fbd-slider-input {
    width: 100%;
    margin: 4px 0 2px 0;
    accent-color: #00e676;
    cursor: pointer;
}
.fbd-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 2px;
    margin: 2px 4px 6px 4px;
    background-color: rgba(255, 255, 255, 0.06);
    border-radius: 8px;
}
.fbd-tab {
    border: none;
    border-radius: 6px;
    padding: 5px 8px;
    background: transparent;
    color: rgba(239, 239, 241, 0.65);
    font-family: inherit;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
}
.fbd-tab:hover {
    color: #ffffff;
}
.fbd-tab[aria-selected="true"] {
    background-color: rgba(255, 255, 255, 0.14);
    color: #ffffff;
}
.fbd-tab-panel[hidden] {
    display: none;
}
.fbd-adv-section {
    padding: 4px 10px 6px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.fbd-adv-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 500;
    color: #ffffff;
}
#fbd-grid-val {
    font-size: 11px;
    font-weight: 600;
    color: #00e676;
}
.fbd-adv-desc {
    font-size: 11px;
    line-height: 1.35;
    color: rgba(239, 239, 241, 0.6);
}
.fbd-grid-group {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 5px;
    margin-top: 2px;
}
.fbd-grid-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    padding: 7px 4px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background-color: rgba(255, 255, 255, 0.04);
    color: rgba(239, 239, 241, 0.85);
    font-family: inherit;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.fbd-grid-btn:hover {
    background-color: rgba(255, 255, 255, 0.1);
}
.fbd-grid-btn[aria-checked="true"] {
    background-color: rgba(0, 230, 118, 0.16);
    border-color: rgba(0, 230, 118, 0.55);
    color: #00e676;
}
.fbd-grid-btn-title {
    font-size: 12px;
    font-weight: 600;
}
.fbd-grid-btn-sub {
    font-size: 10px;
    color: rgba(239, 239, 241, 0.55);
}
.fbd-grid-btn[aria-checked="true"] .fbd-grid-btn-sub {
    color: rgba(0, 230, 118, 0.85);
}
#fbd-grid-meta {
    font-size: 10.5px;
    line-height: 1.35;
    color: rgba(239, 239, 241, 0.5);
    padding-top: 2px;
}
.fbd-platform-section {
    margin-top: 4px;
    padding: 8px 10px 4px 10px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.fbd-platform-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
}
.fbd-platform-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: rgba(239, 239, 241, 0.88);
}
.fbd-platform-name {
    display: inline-flex;
    align-items: center;
    gap: 5px;
}
.fbd-platform-badge {
    font-size: 9.5px;
    padding: 1px 5px;
    border-radius: 4px;
    background-color: rgba(255, 255, 255, 0.09);
    color: rgba(239, 239, 241, 0.6);
}
.fbd-platform-hint {
    font-size: 10px;
    line-height: 1.35;
    color: rgba(239, 239, 241, 0.48);
}`;
    }

    function ensureStyles() {
        if (styleEl && styleEl.isConnected) return;
        document.getElementById("fbd-styles")?.remove();
        styleEl = document.createElement("style");
        styleEl.id = "fbd-styles";
        styleEl.textContent = buildPlatformCSS();
        (document.head || document.documentElement).appendChild(styleEl);
    }

    function ensureWebGLCanvas() {
        if (useWorkerMode && glCanvas && renderWorker) return true;
        if (!useWorkerMode && glCanvas && gl) return true;
        if (webglFailed) return false;

        ensureStyles();

        if (canUseWorkerPipeline()) {
            const wCanvas = document.createElement("canvas");
            wCanvas.id = "fbd-webgl-canvas";
            wCanvas.setAttribute("aria-hidden", "true");
            if (initWorkerCanvas(wCanvas)) {
                glCanvas = wCanvas;
                return true;
            }
        }

        glCanvas = document.createElement("canvas");
        glCanvas.id = "fbd-webgl-canvas";
        glCanvas.setAttribute("aria-hidden", "true");

        glCanvas.addEventListener("webglcontextlost", onContextLost, false);
        glCanvas.addEventListener("webglcontextrestored", onContextRestored, false);

        gl = glCanvas.getContext("webgl2", {
            alpha: false,
            antialias: false,
            depth: false,
            stencil: false,
            premultipliedAlpha: false,
            preserveDrawingBuffer: false,
            powerPreference: "low-power",
            desynchronized: USE_DESYNCHRONIZED
        });

        if (!gl) {
            webglFailed = true;
            glCanvas = null;
            return false;
        }

        return initWebGLResources();
    }

    function destroyWebGLCanvas() {
        destroyWorker();
        destroyWebGLResources();
        if (gl) {
            try {
                const ext = gl.getExtension("WEBGL_lose_context");
                if (ext) ext.loseContext();
            } catch { }
            gl = null;
        }
        if (glCanvas) {
            glCanvas.removeEventListener("webglcontextlost", onContextLost, false);
            glCanvas.removeEventListener("webglcontextrestored", onContextRestored, false);
            try { glCanvas.remove(); } catch { }
            glCanvas = null;
        }
        isContextLost = false;
        hasRenderedFrame = false;
        isOverlayVisible = false;
    }

    function attachCanvasToVideo(video) {
        if (!video || !video.parentElement || !ensureWebGLCanvas()) return false;
        if (glCanvas.parentElement !== video.parentElement || glCanvas.previousElementSibling !== video) {
            video.after(glCanvas);
        }
        return true;
    }

    function activateOverlayVisibility() {
        if (isOverlayVisible || !glCanvas || !activeVideo) return;
        glCanvas.style.display = "block";
        // Opaque alpha:false canvas fully covers <video> on both Twitch and YouTube;
        // keeping native opacity:1 lets Chromium's Viz occlusion-cull <video> instead of alpha-blending an opacity:0.001 layer.
        isOverlayVisible = true;
    }

    function deactivateOverlayVisibility(freeVram) {
        workerSessionId++;
        if (glCanvas && isOverlayVisible) {
            glCanvas.style.display = "none";
        }
        if (activeVideo && activeVideo.style.opacity) {
            activeVideo.style.opacity = "";
        }
        isOverlayVisible = false;
        hasRenderedFrame = false;
        if (freeVram) {
            if (useWorkerMode) {
                detachWorkerStream(true, true);
            } else {
                releaseIdleVram();
            }
        }
    }

    function markLayoutDirty() {
        layoutDirty = true;
        if (
            hasRenderedFrame &&
            activeVideo &&
            activeVideo.paused &&
            isEnabled &&
            currentMode === "auto" &&
            !webglFailed &&
            !isContextLost &&
            layoutRafId === null
        ) {
            layoutRafId = requestAnimationFrame(() => {
                layoutRafId = null;
                if (layoutDirty && activeVideo && activeVideo.paused) {
                    syncCanvasLayout();
                }
            });
        }
    }

    function parsePx(val) {
        if (!val || !val.endsWith("px")) return NaN;
        const n = parseFloat(val);
        return Number.isFinite(n) ? n : NaN;
    }

    function syncCanvasLayout() {
        if (!activeVideo || !activeVideo.isConnected) return false;
        if (!isEnabled || currentMode !== "auto" || webglFailed || isContextLost) return false;
        if (!attachCanvasToVideo(activeVideo)) return false;

        const st = activeVideo.style;
        let cssW = parsePx(st.width);
        let cssH = parsePx(st.height);
        let leftPx = parsePx(st.left);
        let topPx = parsePx(st.top);

        let cssWStr;
        let cssHStr;
        let leftStr;
        let topStr;

        if (cssW > 0 && cssH > 0) {
            // Zero-reflow fast path (YouTube inline px geometry on video.style)
            cssWStr = cssW + "px";
            cssHStr = cssH + "px";
            leftStr = (Number.isNaN(leftPx) ? activeVideo.offsetLeft : leftPx) + "px";
            topStr = (Number.isNaN(topPx) ? activeVideo.offsetTop : topPx) + "px";
        } else if (IS_PLAYER_OVERLAY) {
            // Standard Twitch & Kick path: player <video> fills its relative container via CSS width:100%; height:100%
            const rect = activeVideo.getBoundingClientRect();
            cssW = rect.width;
            cssH = rect.height;
            if (cssW <= 0 || cssH <= 0) return false;
            cssWStr = "100%";
            cssHStr = "100%";
            leftStr = activeVideo.offsetLeft ? (activeVideo.offsetLeft + "px") : "0px";
            topStr = activeVideo.offsetTop ? (activeVideo.offsetTop + "px") : "0px";
        } else {
            cssW = activeVideo.offsetWidth;
            cssH = activeVideo.offsetHeight;
            if (cssW <= 0 || cssH <= 0) return false;
            cssWStr = cssW + "px";
            cssHStr = cssH + "px";
            leftStr = activeVideo.offsetLeft + "px";
            topStr = activeVideo.offsetTop + "px";
        }

        const vTransform = st.transform || "";

        if (leftStr !== cachedLeftStr) {
            glCanvas.style.left = leftStr;
            cachedLeftStr = leftStr;
        }
        if (topStr !== cachedTopStr) {
            glCanvas.style.top = topStr;
            cachedTopStr = topStr;
        }
        if (cssWStr !== cachedCssWStr) {
            glCanvas.style.width = cssWStr;
            cachedCssWStr = cssWStr;
        }
        if (cssHStr !== cachedCssHStr) {
            glCanvas.style.height = cssHStr;
            cachedCssHStr = cssHStr;
        }
        if (vTransform !== cachedTransform) {
            glCanvas.style.transform = vTransform;
            cachedTransform = vTransform;
        }

        const vw = activeVideo.videoWidth;
        const vh = activeVideo.videoHeight;
        cachedVideoW = vw;
        cachedVideoH = vh;

        // Backing resolution capped at native video resolution & DPR <= 2
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const physW = Math.max(1, Math.round(cssW * dpr));
        const physH = Math.max(1, Math.round(cssH * dpr));
        const maxScale = (vw > 0 && vh > 0)
            ? Math.min(1, Math.max(vw / physW, vh / physH))
            : 1;
        let targetW = Math.max(1, Math.round(physW * maxScale));
        let targetH = Math.max(1, Math.round(physH * maxScale));

        // Compute object-fit mapping: cover uses UV scale; contain uses sub-viewport (no black-bar shading)
        uvScaleX = 1.0;
        uvScaleY = 1.0;
        uvContain = false;
        vpX = 0;
        vpY = 0;

        if (vw > 0 && vh > 0) {
            const vidAR = vw / vh;
            const boxAR = cssW / cssH;
            if (Math.abs(vidAR - boxAR) > 0.01) {
                if (!cachedObjectFit) {
                    cachedObjectFit = getComputedStyle(activeVideo).objectFit || (IS_PLAYER_OVERLAY ? "contain" : "fill");
                }
                if (cachedObjectFit === "cover") {
                    if (vidAR > boxAR) {
                        uvScaleX = boxAR / vidAR;
                    } else {
                        uvScaleY = vidAR / boxAR;
                    }
                } else if (cachedObjectFit === "contain") {
                    uvContain = true;
                }
            } else {
                // Clamp fractional-DPR rounding overflow (e.g. 1921x1080 -> 1920x1080) for crisp 1:1 texels
                targetW = Math.min(targetW, vw);
                targetH = Math.min(targetH, vh);
            }
        }

        vpW = targetW;
        vpH = targetH;
        if (uvContain && vw > 0 && vh > 0) {
            const vidAR = vw / vh;
            const boxAR = cssW / cssH;
            if (vidAR > boxAR) {
                vpH = Math.max(1, Math.round(targetW / vidAR));
                vpY = Math.round((targetH - vpH) * 0.5);
            } else {
                vpW = Math.max(1, Math.round(targetH * vidAR));
                vpX = Math.round((targetW - vpW) * 0.5);
            }
        }

        const sizeChanged = (targetW !== cachedTargetW || targetH !== cachedTargetH);

        if (useWorkerMode) {
            const layoutKey = `${targetW}|${targetH}|${vpX}|${vpY}|${vpW}|${vpH}|${uvScaleX}|${uvScaleY}|${uvContain ? 1 : 0}`;
            if (layoutKey !== lastSentWorkerLayoutKey && renderWorker) {
                try {
                    renderWorker.postMessage({
                        cmd: "resize",
                        width: targetW,
                        height: targetH,
                        vpX,
                        vpY,
                        vpW,
                        vpH,
                        uvScaleX,
                        uvScaleY,
                        uvContain
                    });
                    lastSentWorkerLayoutKey = layoutKey;
                } catch { }
            }
            cachedTargetW = targetW;
            cachedTargetH = targetH;
            layoutDirty = false;
            if (sizeChanged && hasRenderedFrame && activeVideo.paused && activeVideo.readyState >= 2) {
                sendSingleFrameToWorker(activeVideo, true, true);
            }
            return true;
        }

        if (gl && programsReady && progPass3 && (uvScaleX !== lastUploadedUvScaleX || uvScaleY !== lastUploadedUvScaleY)) {
            gl.useProgram(progPass3);
            gl.uniform2f(locUvScale, uvScaleX, uvScaleY);
            lastUploadedUvScaleX = uvScaleX;
            lastUploadedUvScaleY = uvScaleY;
        }

        if (sizeChanged) {
            glCanvas.width = targetW;
            glCanvas.height = targetH;
            cachedTargetW = targetW;
            cachedTargetH = targetH;
        }

        layoutDirty = false;

        if (sizeChanged && hasRenderedFrame && activeVideo.paused && activeVideo.readyState >= 2) {
            redrawDisplayOnly(activeVideo);
        }
        return true;
    }

    function redrawDisplayOnly(video) {
        if (!gl || isContextLost || webglFailed || !programsReady || !progPass3 || !video || video.readyState < 2) return;
        try {
            gl.activeTexture(gl.TEXTURE0);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            if (uvContain) gl.clear(gl.COLOR_BUFFER_BIT);
            gl.viewport(vpX, vpY, vpW, vpH);
            gl.useProgram(progPass3);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        } catch {
            handleFatalWebGLError();
        }
    }

    function handleFatalWebGLError() {
        webglFailed = true;
        cancelFrameLoop();
        deactivateOverlayVisibility(false);
    }

    function renderFrame(video, allowWhenPaused, now) {
        if (!isRuntimeActive || !isEnabled || currentMode !== "auto" || video !== activeVideo || webglFailed || isContextLost) {
            return false;
        }
        if (!video.isConnected) return false;

        if (document.hidden || !isIntersecting || (!allowWhenPaused && (video.paused || video.ended))) {
            lastFrameTime = 0;
            return false; // Sleep until play/visibility/intersection wakes us
        }

        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (video.readyState < 2 || !vw || !vh) {
            return true;
        }

        if (layoutDirty || vw !== cachedVideoW || vh !== cachedVideoH) {
            if (!syncCanvasLayout()) return !webglFailed;
        }

        if (!gl || !progPass1 || !progPass2 || !progPass3) {
            return !webglFailed;
        }

        if (!checkProgramsReady()) {
            if (allowWhenPaused && !webglFailed) {
                scheduleCompilePoll();
            }
            return !webglFailed;
        }

        const ts = now || performance.now();
        const dtMs = (!allowWhenPaused && lastFrameTime > 0)
            ? Math.min(Math.max(ts - lastFrameTime, 0), 250)
            : 16.67;
        lastFrameTime = allowWhenPaused ? 0 : ts;

        try {
            // Upload live video frame onto permanently bound TEXTURE0
            gl.activeTexture(gl.TEXTURE0);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

            // --- PASS 1: 32x18 parallel downsample + luma diff ---
            // Unit 0 = videoTex, Unit 1 = downTex[downReadIdx] (already bound!)
            gl.bindFramebuffer(gl.FRAMEBUFFER, downFbo[downWriteIdx]);
            gl.viewport(0, 0, 32, 18);
            gl.useProgram(progPass1);
            gl.drawArrays(gl.TRIANGLES, 0, 3);

            // --- PASS 2: Single-pass 1x1 RGBA32UI branchless reduction + detector + scene-cut + strobe guard ---
            // Unit 1 = downTex[downWriteIdx], Unit 2 = stateTex[stateReadIdx] (already bound!)
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, downTex[downWriteIdx]);
            gl.bindFramebuffer(gl.FRAMEBUFFER, stateFbo[stateWriteIdx]);
            gl.viewport(0, 0, 1, 1);
            gl.useProgram(progPass2);
            gl.uniform1f(locDtMs, dtMs);

            const resetInt = needsStateReset ? 1 : 0;
            if (resetInt !== lastSentReset) {
                gl.uniform1i(locResetState, resetInt);
                lastSentReset = resetInt;
            }
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            needsStateReset = false;

            // Swap ping-pong indices (Unit 1 now already holds next frame's downReadIdx!)
            const tmpDown = downReadIdx;
            downReadIdx = downWriteIdx;
            downWriteIdx = tmpDown;

            const tmpState = stateReadIdx;
            stateReadIdx = stateWriteIdx;
            stateWriteIdx = tmpState;

            // --- PASS 3: 0-latency synchronous screen render ---
            // Unit 0 = videoTex, Unit 2 = stateTex[stateReadIdx] (also readied for next frame's Pass 2!)
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, stateTex[stateReadIdx]);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            if (uvContain) gl.clear(gl.COLOR_BUFFER_BIT);
            gl.viewport(vpX, vpY, vpW, vpH);
            gl.useProgram(progPass3);
            gl.drawArrays(gl.TRIANGLES, 0, 3);

            hasRenderedFrame = true;
            activateOverlayVisibility();
            return true;
        } catch {
            handleFatalWebGLError();
            return false;
        }
    }

    // --- Platform-Specific Video & Button Adapters ---
    function isVideoVisibleInDom(v) {
        return Boolean(v && v.isConnected && !v.closest("[hidden]"));
    }

    // YouTube helpers
    function isYouTubeWatchPage() {
        return location.pathname === "/watch";
    }

    function isYouTubeShortsPage() {
        return location.pathname.startsWith("/shorts/");
    }

    function findYouTubeVisibleVideoById(id) {
        const root = document.getElementById(id);
        if (!root) return null;
        const v = root.querySelector("video.html5-main-video");
        return isVideoVisibleInDom(v) ? v : null;
    }

    function getYouTubeMainVideo() {
        if (isYouTubeShortsPage()) {
            const sv = findYouTubeVisibleVideoById("shorts-player");
            if (sv) return sv;
            const activeShortV = document.querySelector("ytd-reel-video-renderer[is-active] video.html5-main-video");
            if (isVideoVisibleInDom(activeShortV)) return activeShortV;
            const mini = document.querySelector("ytd-miniplayer[active] video.html5-main-video");
            if (isVideoVisibleInDom(mini)) return mini;
            return findYouTubeVisibleVideoById("movie_player");
        }

        const mp = findYouTubeVisibleVideoById("movie_player");
        if (mp) return mp;
        if (isYouTubeWatchPage()) {
            const watchV = document.querySelector("ytd-watch-flexy:not([hidden]) #movie_player video.html5-main-video");
            if (isVideoVisibleInDom(watchV)) return watchV;
        }
        const mini = document.querySelector("ytd-miniplayer[active] video.html5-main-video");
        if (isVideoVisibleInDom(mini)) return mini;
        return findYouTubeVisibleVideoById("shorts-player");
    }

    function findYouTubeWatchAnchor() {
        const topBar = document.getElementById("top-level-buttons-computed");
        if (topBar && !topBar.closest("[hidden]")) {
            const seg = topBar.querySelector(
                "segmented-like-dislike-button-view-model, ytd-segmented-like-dislike-button-renderer"
            );
            if (seg) return seg;
        }
        return document.querySelector(
            "ytd-watch-metadata segmented-like-dislike-button-view-model, " +
            "ytd-watch-metadata ytd-segmented-like-dislike-button-renderer, " +
            "ytd-watch-flexy:not([hidden]) segmented-like-dislike-button-view-model, " +
            "ytd-watch-flexy:not([hidden]) ytd-segmented-like-dislike-button-renderer"
        );
    }

    function findYouTubeShortsAnchor() {
        const selectors = [
            "ytd-reel-video-renderer[is-active] reel-action-bar-view-model > button-view-model",
            "ytd-reel-video-renderer[is-active] #actions #comments-button",
            "ytd-shorts:not([hidden]) reel-action-bar-view-model > button-view-model",
            "ytd-shorts:not([hidden]) #actions #comments-button",
            "ytd-shorts:not([hidden]) reel-action-bar-view-model > like-button-view-model",
            "ytd-shorts:not([hidden]) #actions #like-button"
        ];
        for (let i = 0; i < selectors.length; i++) {
            const el = document.querySelector(selectors[i]);
            if (el && el.isConnected && !el.closest("[hidden]") && el.parentElement) {
                return el;
            }
        }
        return null;
    }

    // Twitch helpers
    function isTwitchPlayerVideo(v) {
        if (!isVideoVisibleInDom(v)) return false;
        return Boolean(v.closest('[data-a-target="video-ref"], .video-player__container, .video-player'));
    }

    function getTwitchMainVideo() {
        const candidates = document.querySelectorAll('[data-a-target="video-ref"] video, .video-player video');
        let best = null;
        let bestScore = -1;

        for (let i = 0; i < candidates.length; i++) {
            const v = candidates[i];
            if (!isVideoVisibleInDom(v)) continue;

            const area = v.offsetWidth * v.offsetHeight;
            let score = area;
            if (v.closest('[data-a-target="video-ref"]')) score += 1e9;
            if (!v.paused && v.readyState >= 2) score += 1e8;
            if (area > 0) score += 1e7;

            if (score > bestScore) {
                bestScore = score;
                best = v;
            }
        }
        return best;
    }

    function findTwitchRightControlsGroup() {
        // Scope to the active video's [data-a-target="video-ref"] first to avoid Twitch's hidden 0x0 duplicate control bar
        if (activeVideo && activeVideo.isConnected) {
            const ref = activeVideo.closest('[data-a-target="video-ref"]');
            if (ref) {
                const rc = ref.querySelector(".player-controls__right-control-group");
                if (rc && rc.isConnected && !rc.closest("[hidden]")) return rc;
            }
            const vp = activeVideo.closest(".video-player__container, .video-player");
            if (vp) {
                const groups = vp.querySelectorAll(".player-controls__right-control-group");
                for (let i = 0; i < groups.length; i++) {
                    const g = groups[i];
                    if (g.isConnected && !g.closest("[hidden]") && (g.offsetWidth > 0 || g.offsetHeight > 0)) {
                        return g;
                    }
                }
            }
        }

        const refGroups = document.querySelectorAll('[data-a-target="video-ref"] .player-controls__right-control-group');
        for (let i = 0; i < refGroups.length; i++) {
            const g = refGroups[i];
            if (g.isConnected && !g.closest("[hidden]")) return g;
        }

        const allGroups = document.querySelectorAll(".player-controls__right-control-group");
        for (let i = 0; i < allGroups.length; i++) {
            const g = allGroups[i];
            if (g.isConnected && !g.closest("[hidden]") && (g.offsetWidth > 0 || g.offsetHeight > 0)) {
                return g;
            }
        }
        return null;
    }

    // Kick helpers
    function isKickPlayerVideo(v) {
        if (!isVideoVisibleInDom(v)) return false;
        if (v.closest("button")) return false;
        const src = v.currentSrc || v.src || "";
        if (src.includes("/animations/")) return false;
        if (v.parentElement && v.parentElement.classList.contains("opacity-0")) return false;
        return (
            v.id === "video-player" ||
            Boolean(v.closest("#injected-embedded-channel-player-video, #injected-channel-player, [data-player-video-box], .aspect-video-responsive"))
        );
    }

    function getKickMainVideo() {
        const primary = document.getElementById("video-player");
        if (primary && primary.tagName === "VIDEO" && isKickPlayerVideo(primary)) {
            return primary;
        }

        const candidates = document.querySelectorAll(
            "#injected-embedded-channel-player-video video, #injected-channel-player video, [data-player-video-box] video, .aspect-video-responsive video"
        );
        let best = null;
        let bestScore = -1;

        for (let i = 0; i < candidates.length; i++) {
            const v = candidates[i];
            if (!isKickPlayerVideo(v)) continue;

            const area = v.offsetWidth * v.offsetHeight;
            let score = area;
            if (v.closest("#injected-embedded-channel-player-video")) score += 1e9;
            if (!v.paused && v.readyState >= 2) score += 1e8;
            if (area > 0) score += 1e7;

            if (score > bestScore) {
                bestScore = score;
                best = v;
            }
        }
        return best;
    }

    function findKickControlsBar() {
        if (activeVideo && activeVideo.isConnected) {
            const direct = activeVideo.parentElement?.querySelector('[data-controls-bar="true"]');
            if (direct && direct.isConnected && !direct.closest("[hidden]")) return direct;
            const player = activeVideo.closest("#injected-embedded-channel-player-video, #injected-channel-player");
            if (player) {
                const scoped = player.querySelector('[data-controls-bar="true"]');
                if (scoped && scoped.isConnected && !scoped.closest("[hidden]")) return scoped;
            }
        }
        const bar = document.querySelector('[data-controls-bar="true"]');
        return (bar && bar.isConnected && !bar.closest("[hidden]")) ? bar : null;
    }

    function findKickRightControlsGroup() {
        const bar = findKickControlsBar();
        if (bar) {
            const anchorBtn = bar.querySelector(
                '[data-testid="video-player-fullscreen"], [data-testid="video-player-pip"], [data-testid="video-player-theatre-mode"], [data-testid="video-player-clip"], [aria-label="Settings"]'
            );
            if (anchorBtn) {
                let grp = anchorBtn.parentElement;
                while (grp && grp.parentElement && grp.parentElement !== bar) {
                    grp = grp.parentElement;
                }
                if (grp && grp.parentElement === bar) return grp;
            }

            // Fallback: last direct child of [data-controls-bar="true"] that holds buttons
            const kids = bar.children;
            for (let i = kids.length - 1; i >= 0; i--) {
                const kid = kids[i];
                if (kid.querySelector("button")) return kid;
            }
        }

        // Embed fallback (player.kick.com)
        if (activeVideo && activeVideo.isConnected && activeVideo.parentElement) {
            const fsBtns = activeVideo.parentElement.querySelectorAll('[data-testid="video-player-fullscreen"]');
            for (let i = 0; i < fsBtns.length; i++) {
                const b = fsBtns[i];
                if (b.isConnected && !b.closest("[hidden]") && (b.offsetWidth > 0 || b.offsetHeight > 0) && b.parentElement) {
                    return b.parentElement;
                }
            }
        }
        return null;
    }

    // Unified adapter calls
    function isButtonPage() {
        return IS_PLAYER_OVERLAY ? true : (isYouTubeWatchPage() || isYouTubeShortsPage());
    }

    function getMainVideo() {
        if (IS_TWITCH) return getTwitchMainVideo();
        if (IS_KICK) return getKickMainVideo();
        return getYouTubeMainVideo();
    }

    function findButtonTarget() {
        if (IS_TWITCH) {
            const group = findTwitchRightControlsGroup();
            return group ? { parent: group, mode: "prepend", layout: "twitch" } : null;
        }
        if (IS_KICK) {
            const group = findKickRightControlsGroup();
            return group ? { parent: group, mode: "prepend", layout: "kick" } : null;
        }
        if (isYouTubeWatchPage()) {
            const seg = findYouTubeWatchAnchor();
            return (seg && seg.parentElement)
                ? { parent: seg.parentElement, anchor: seg, mode: "after", layout: "watch" }
                : null;
        }
        if (isYouTubeShortsPage()) {
            const comments = findYouTubeShortsAnchor();
            return (comments && comments.parentElement)
                ? { parent: comments.parentElement, anchor: comments, mode: "after", layout: "shorts" }
                : null;
        }
        return null;
    }

    function placeWrapperAtTarget(target) {
        if (!wrapperEl || !target || !target.parent) return;
        if (target.layout && wrapperEl.dataset.layout !== target.layout) {
            wrapperEl.dataset.layout = target.layout;
        }
        if (target.mode === "prepend") {
            // Avoid fighting extensions (e.g. 7TV) over sibling order once already inside right control group
            if (!wrapperEl.isConnected || wrapperEl.parentElement !== target.parent) {
                target.parent.prepend(wrapperEl);
            }
        } else if (target.anchor && wrapperEl.previousElementSibling !== target.anchor) {
            target.anchor.after(wrapperEl);
        }
    }

    // --- Video Binding & Event-Driven Frame Scheduling ---
    function clearVideoFilter(video) {
        if (!video) return;
        video.style.filter = "";
        video.style.transitionProperty = "";
        video.style.transitionDuration = "";
        video.style.transitionTimingFunction = "";
    }

    function cancelFrameLoop() {
        if (useWorkerMode) {
            detachWorkerStream(false, false);
        }
        if (frameHandle !== null && activeVideo) {
            if (isUsingVfc && typeof activeVideo.cancelVideoFrameCallback === "function") {
                activeVideo.cancelVideoFrameCallback(frameHandle);
            } else {
                cancelAnimationFrame(frameHandle);
            }
            frameHandle = null;
        }
    }

    // Reusable single callback (zero per-frame closure allocation)
    function onFrameCallback(now, metadata) {
        frameHandle = null;
        const video = activeVideo;
        if (!video || !isRuntimeActive) return;

        // Deduplicate identical video frames (critical for rAF fallback on 24/30fps video @ 60-240Hz)
        if (metadata) {
            if (metadata.presentedFrames === lastPresentedFrames && hasRenderedFrame && !layoutDirty) {
                scheduleNextFrame(video);
                return;
            }
            lastPresentedFrames = metadata.presentedFrames;
        } else {
            const ct = video.currentTime;
            if (ct === lastVideoTime && hasRenderedFrame && !layoutDirty) {
                if (!video.paused && !video.ended && !document.hidden && isIntersecting) {
                    scheduleNextFrame(video);
                }
                return;
            }
            lastVideoTime = ct;
        }

        const shouldContinue = renderFrame(video, false, now);
        if (shouldContinue) {
            scheduleNextFrame(video);
        }
    }

    function scheduleNextFrame(video) {
        if (
            !isRuntimeActive ||
            !isEnabled ||
            currentMode !== "auto" ||
            video !== activeVideo ||
            webglFailed ||
            isContextLost ||
            document.hidden ||
            !isIntersecting ||
            video.paused ||
            video.ended
        ) {
            return;
        }
        if (useWorkerMode || (!gl && canUseWorkerPipeline())) {
            if (ensureWebGLCanvas() && useWorkerMode) {
                attachWorkerStream(video);
                return;
            }
        }
        if (frameHandle !== null) {
            return;
        }
        if (videoSupportsVfc) {
            isUsingVfc = true;
            frameHandle = video.requestVideoFrameCallback(onFrameCallback);
        } else {
            isUsingVfc = false;
            frameHandle = requestAnimationFrame(onFrameCallback);
        }
    }

    function onVideoPlay() {
        if (isButtonPage() && (!wrapperEl || !wrapperEl.isConnected || wrapperEl.closest("[hidden]"))) {
            if (IS_KICK && activeVideo && activeVideo.isConnected && observedVideoRef) {
                insertButton();
            } else {
                ensureMountedWithRetry(6, 100);
            }
        }
        if (isEnabled && currentMode === "auto" && activeVideo && !webglFailed && !isContextLost) {
            lastFrameTime = 0;
            scheduleNextFrame(activeVideo);
        }
    }

    function onVideoPause() {
        cancelFrameLoop();
        lastFrameTime = 0;
    }

    function onVideoEmptied() {
        webglFailed = false;
        resetWorkerState();
        lastPresentedFrames = -1;
        lastVideoTime = -1;
        lastVideoSrc = "";
        cancelFrameLoop();
        deactivateOverlayVisibility(true);
    }

    function onVideoSeeked() {
        resetWorkerState();
        lastPresentedFrames = -1;
        lastVideoTime = -1;
        if (isEnabled && currentMode === "auto" && activeVideo && activeVideo.paused && activeVideo.readyState >= 2) {
            if (useWorkerMode) {
                sendSingleFrameToWorker(activeVideo, true, false);
            } else {
                renderFrame(activeVideo, true, performance.now());
            }
        }
    }

    function onVideoLoadedData() {
        if (activeVideo) {
            const curSrc = activeVideo.currentSrc || activeVideo.src || "";
            if (curSrc && curSrc !== lastVideoSrc) {
                lastVideoSrc = curSrc;
                webglFailed = false;
                resetWorkerState();
            }
        }
        if (isButtonPage() && (!wrapperEl || !wrapperEl.isConnected || wrapperEl.closest("[hidden]"))) {
            if (IS_KICK && activeVideo && activeVideo.isConnected && observedVideoRef) {
                insertButton();
            } else {
                ensureMountedWithRetry(6, 100);
            }
        }
        if (isEnabled && currentMode === "auto" && activeVideo && !webglFailed && !isContextLost) {
            layoutDirty = true;
            if (activeVideo.paused && activeVideo.readyState >= 2) {
                if (useWorkerMode || (!gl && canUseWorkerPipeline())) {
                    if (ensureWebGLCanvas() && useWorkerMode) {
                        sendSingleFrameToWorker(activeVideo, true, false);
                        return;
                    }
                }
                renderFrame(activeVideo, true, performance.now());
            } else {
                scheduleNextFrame(activeVideo);
            }
        }
    }

    function stopAutoPipeline(freeVram) {
        cancelCompilePoll();
        if (useWorkerMode) {
            detachWorkerStream(freeVram, true);
        }
        cancelFrameLoop();
        if (layoutRafId !== null) {
            cancelAnimationFrame(layoutRafId);
            layoutRafId = null;
        }
        deactivateOverlayVisibility(freeVram);
        needsStateReset = true;
        lastFrameTime = 0;
        lastPresentedFrames = -1;
        lastVideoTime = -1;
    }

    function applyFilterState() {
        if (!activeVideo) return;

        if (!isEnabled) {
            stopAutoPipeline(true);
            clearVideoFilter(activeVideo);
            return;
        }

        if (currentMode === "manual") {
            stopAutoPipeline(true);
            activeVideo.style.transitionProperty = "filter";
            activeVideo.style.transitionTimingFunction = "linear";
            activeVideo.style.transitionDuration = "150ms";
            activeVideo.style.filter = "brightness(" + manualGain.toFixed(3) + ")";
        } else {
            clearVideoFilter(activeVideo);
            if (!webglFailed && !isContextLost) {
                workerSessionId++;
                resetWorkerState();
                lastPresentedFrames = -1;
                lastVideoTime = -1;
                layoutDirty = true;
                if (useWorkerMode || (!gl && canUseWorkerPipeline())) {
                    if (ensureWebGLCanvas() && useWorkerMode) {
                        syncCanvasLayout();
                        if (activeVideo.readyState >= 2) {
                            if (activeVideo.paused) {
                                sendSingleFrameToWorker(activeVideo, true, false);
                            } else {
                                attachWorkerStream(activeVideo);
                            }
                        }
                        return;
                    }
                }
                if (activeVideo.readyState >= 2) {
                    renderFrame(activeVideo, true, performance.now());
                }
                scheduleNextFrame(activeVideo);
            }
        }
    }

    function resetLayoutCaches() {
        layoutDirty = true;
        cachedCssWStr = "";
        cachedCssHStr = "";
        cachedLeftStr = "";
        cachedTopStr = "";
        cachedTransform = "";
        cachedObjectFit = "";
        cachedVideoW = 0;
        cachedVideoH = 0;
        lastInlineW = "";
        lastInlineH = "";
        lastInlineL = "";
        lastInlineT = "";
        lastInlineTransform = "";
    }

    function disconnectVideoRefObserver() {
        videoRefSyncQueued = false;
        if (videoRefObserver) {
            try { videoRefObserver.disconnect(); } catch { }
            videoRefObserver = null;
            observedVideoRef = null;
        }
    }

    function observeVideoRef(video) {
        if (IS_TWITCH) {
            const ref = video && (video.closest('[data-a-target="video-ref"]') || video.parentElement);
            if (!ref || ref === observedVideoRef) return;
            disconnectVideoRefObserver();
            observedVideoRef = ref;
            // Shallow direct-child observer on Twitch video-ref (0 mutations during live playback & hover)
            videoRefObserver = new MutationObserver(() => {
                if (!isRuntimeActive || videoRefSyncQueued) return;
                videoRefSyncQueued = true;
                queueMicrotask(() => {
                    videoRefSyncQueued = false;
                    if (!isRuntimeActive) return;
                    if (!activeVideo || !activeVideo.isConnected || !wrapperEl || !wrapperEl.isConnected) {
                        ensureMountedWithRetry(8, 120);
                    }
                });
            });
            videoRefObserver.observe(ref, { childList: true });
            return;
        }

        if (IS_KICK) {
            if (!video || !video.parentElement) return;
            const bar = findKickControlsBar();
            const shallowHost =
                (bar && bar.parentElement) ||
                video.parentElement.querySelector(".row-start-2 .z-controls, .z-controls.inset-0");
            const ref = shallowHost || video.parentElement;
            const useSubtree = !shallowHost;
            if (!ref || ref === observedVideoRef) return;
            disconnectVideoRefObserver();
            observedVideoRef = ref;
            // Kick dynamically mounts/unmounts [data-controls-bar="true"] inside its bottom .z-controls slot on hover/idle.
            // Observing the shallow controls slot produces 0 mutations during playback and mounts our button before first paint on hover.
            videoRefObserver = new MutationObserver(() => {
                if (!isRuntimeActive || videoRefSyncQueued) return;
                videoRefSyncQueued = true;
                queueMicrotask(() => {
                    videoRefSyncQueued = false;
                    if (!isRuntimeActive) return;
                    if (!activeVideo || !activeVideo.isConnected) {
                        ensureMountedWithRetry(8, 120);
                        return;
                    }
                    if (!wrapperEl || !wrapperEl.isConnected) {
                        if (observedBar && !observedBar.isConnected) {
                            disconnectBarObserver();
                        }
                        if (insertButton() && useSubtree) {
                            observeVideoRef(activeVideo);
                        }
                    }
                });
            });
            videoRefObserver.observe(ref, useSubtree ? { childList: true, subtree: true } : { childList: true });
        }
    }

    function unbindVideo() {
        stopAutoPipeline(true);
        if (activeVideo) {
            clearVideoFilter(activeVideo);
            activeVideo.removeEventListener("play", onVideoPlay);
            activeVideo.removeEventListener("playing", onVideoPlay);
            activeVideo.removeEventListener("pause", onVideoPause);
            activeVideo.removeEventListener("ended", onVideoPause);
            activeVideo.removeEventListener("emptied", onVideoEmptied);
            activeVideo.removeEventListener("seeked", onVideoSeeked);
            activeVideo.removeEventListener("loadeddata", onVideoLoadedData);
            activeVideo.removeEventListener("resize", markLayoutDirty);
        }
        if (videoIntersectionObserver) {
            try { videoIntersectionObserver.disconnect(); } catch { }
            videoIntersectionObserver = null;
        }
        if (videoResizeObserver) {
            try { videoResizeObserver.disconnect(); } catch { }
            videoResizeObserver = null;
        }
        if (videoStyleObserver) {
            try { videoStyleObserver.disconnect(); } catch { }
            videoStyleObserver = null;
        }
        disconnectVideoRefObserver();
        activeVideo = null;
        videoSupportsVfc = false;
        webglFailed = false;
        isIntersecting = true;
        lastVideoSrc = "";
        resetLayoutCaches();
    }

    function bindVideo() {
        if (!isRuntimeActive) return;
        const video = getMainVideo();
        if (!video) {
            if (activeVideo && !isVideoVisibleInDom(activeVideo)) {
                unbindVideo();
            }
            return;
        }

        if (video === activeVideo) {
            observeVideoRef(video);
            if (isEnabled && currentMode === "manual") {
                video.style.filter = "brightness(" + manualGain.toFixed(3) + ")";
            } else if (isEnabled && currentMode === "auto" && !webglFailed && !isContextLost && (useWorkerMode ? !workerStreamAttached : frameHandle === null)) {
                scheduleNextFrame(video);
            }
            return;
        }

        unbindVideo();
        activeVideo = video;
        videoSupportsVfc = typeof video.requestVideoFrameCallback === "function";
        webglFailed = false;
        needsStateReset = true;
        lastFrameTime = 0;
        lastPresentedFrames = -1;
        lastVideoTime = -1;
        lastVideoSrc = video.currentSrc || video.src || "";

        const s = video.style;
        lastInlineW = s.width;
        lastInlineH = s.height;
        lastInlineL = s.left;
        lastInlineT = s.top;
        lastInlineTransform = s.transform;

        video.addEventListener("play", onVideoPlay);
        video.addEventListener("playing", onVideoPlay);
        video.addEventListener("pause", onVideoPause);
        video.addEventListener("ended", onVideoPause);
        video.addEventListener("emptied", onVideoEmptied);
        video.addEventListener("seeked", onVideoSeeked);
        video.addEventListener("loadeddata", onVideoLoadedData);
        video.addEventListener("resize", markLayoutDirty);

        observeVideoRef(video);

        try {
            videoIntersectionObserver = new IntersectionObserver((entries) => {
                if (!entries.length) return;
                const next = entries[entries.length - 1].isIntersecting;
                if (next === isIntersecting) return;
                isIntersecting = next;
                if (isIntersecting) {
                    lastFrameTime = 0;
                    if (isRuntimeActive && isEnabled && currentMode === "auto" && activeVideo && !webglFailed && !isContextLost) {
                        if (activeVideo.paused && layoutDirty && hasRenderedFrame) {
                            syncCanvasLayout();
                        } else {
                            scheduleNextFrame(activeVideo);
                        }
                    }
                } else {
                    cancelFrameLoop();
                    lastFrameTime = 0;
                }
            });
            videoIntersectionObserver.observe(video);
        } catch {
            isIntersecting = true;
        }

        try {
            videoResizeObserver = new ResizeObserver(markLayoutDirty);
            videoResizeObserver.observe(video);
        } catch { }

        try {
            videoStyleObserver = new MutationObserver(() => {
                if (!activeVideo) return;
                const st = activeVideo.style;
                if (
                    st.width !== lastInlineW ||
                    st.height !== lastInlineH ||
                    st.left !== lastInlineL ||
                    st.top !== lastInlineT ||
                    st.transform !== lastInlineTransform
                ) {
                    lastInlineW = st.width;
                    lastInlineH = st.height;
                    lastInlineL = st.left;
                    lastInlineT = st.top;
                    lastInlineTransform = st.transform;
                    markLayoutDirty();
                }
            });
            videoStyleObserver.observe(video, { attributes: true, attributeFilter: ["style"] });
        } catch { }

        applyFilterState();
    }

    // --- UI: Button, Tooltip & Fixed-Portal Settings Popup (Trusted Types Safe, Cached Refs) ---
    function updateButtonAppearance() {
        if (!btnEl) return;
        const key = (isEnabled ? "1" : "0") + "|" + currentMode + "|" + (isPopupOpen ? "1" : "0");
        if (key === lastBtnStateKey) return;
        lastBtnStateKey = key;

        const modeLabel = currentMode === "manual" ? "Manual" : "Auto";
        btnEl.setAttribute("aria-pressed", isEnabled ? "true" : "false");
        btnEl.setAttribute("aria-expanded", isPopupOpen ? "true" : "false");
        if (wrapperEl) wrapperEl.dataset.popupOpen = isPopupOpen ? "true" : "false";
        if (tooltipEl) {
            const stateLabel = isEnabled ? "ON" : "OFF";
            tooltipEl.textContent = `Flashbang Defender: ${stateLabel} (${modeLabel}) • Right-click for settings`;
        }
    }

    function updatePopupUI() {
        if (!popupEl) return;

        if (powerPillEl) {
            powerPillEl.textContent = isEnabled ? "ON" : "OFF";
            powerPillEl.setAttribute("aria-pressed", isEnabled ? "true" : "false");
        }

        const opts = [optAutoEl, optManualEl];
        for (let i = 0; i < opts.length; i++) {
            const opt = opts[i];
            if (!opt) continue;
            const isActive = opt.dataset.mode === currentMode;
            opt.dataset.active = isActive ? "true" : "false";
            opt.setAttribute("aria-checked", isActive ? "true" : "false");
        }

        const isAuto = currentMode === "auto";
        const pct = Math.round((isAuto ? autoSensitivity : manualGain) * 100);
        if (sliderLabelEl) {
            sliderLabelEl.textContent = isAuto ? "Auto Sensitivity" : "Manual Brightness";
        }
        if (sliderInputEl) {
            sliderInputEl.min = isAuto ? String(Math.round(MIN_AUTO_SENSITIVITY * 100)) : String(Math.round(MIN_MANUAL_GAIN * 100));
            sliderInputEl.max = isAuto ? String(Math.round(MAX_AUTO_SENSITIVITY * 100)) : String(Math.round(MAX_MANUAL_GAIN * 100));
            sliderInputEl.value = String(pct);
            sliderInputEl.setAttribute("aria-label", isAuto ? "Auto sensitivity percentage" : "Manual brightness percentage");
            sliderInputEl.setAttribute("aria-valuetext", pct + "%");
            sliderInputEl.disabled = false;
        }
        if (sliderValEl) {
            sliderValEl.textContent = pct + "%";
        }
        if (sliderContEl) {
            sliderContEl.dataset.disabled = "false";
        }

        const isAdv = activePopupTab === "advanced";
        if (tabGeneralEl) tabGeneralEl.setAttribute("aria-selected", isAdv ? "false" : "true");
        if (tabAdvancedEl) tabAdvancedEl.setAttribute("aria-selected", isAdv ? "true" : "false");
        if (panelGeneralEl) panelGeneralEl.hidden = isAdv;
        if (panelAdvancedEl) panelAdvancedEl.hidden = !isAdv;

        const taps = pass1Grid * pass1Grid;
        if (gridValEl) {
            gridValEl.textContent = `${pass1Grid}×${pass1Grid} (${taps} taps)`;
        }
        for (let i = 0; i < gridBtns.length; i++) {
            const b = gridBtns[i];
            if (!b) continue;
            const active = parseInt(b.dataset.grid, 10) === pass1Grid;
            b.setAttribute("aria-checked", active ? "true" : "false");
        }
        if (gridMetaEl) {
            const cov1080 = ((taps * 4) / 3600 * 100).toFixed(2);
            const cov4k = ((taps * 4) / 14400 * 100).toFixed(2);
            const pipeTag = useWorkerMode ? " • Worker GPU" : "";
            const suffix = isAuto ? pipeTag : " • Auto mode only";
            gridMetaEl.textContent = `Cell area: ${cov1080}% @ 1080p • ${cov4k}% @ 4K${suffix}`;
        }

        for (let i = 0; i < PLATFORM_LIST.length; i++) {
            const p = PLATFORM_LIST[i];
            const pill = platformPills[p.id];
            if (!pill) continue;
            const enabled = getPlatformSiteEnabled(p.id);
            pill.textContent = enabled ? "ON" : "OFF";
            pill.setAttribute("aria-pressed", enabled ? "true" : "false");
        }
    }

    function syncAllUI() {
        updateButtonAppearance();
        if (popupEl) updatePopupUI();
    }

    function getPopupHost() {
        return document.fullscreenElement || document.body || document.documentElement;
    }

    function createOrGetPopup() {
        const host = getPopupHost();
        if (popupEl && popupEl.isConnected) {
            if (popupEl.parentElement !== host) {
                host.appendChild(popupEl);
            }
            updatePopupUI();
            return popupEl;
        }

        ensureStyles();
        document.getElementById("fbd-popup")?.remove();

        const popup = document.createElement("div");
        popup.id = "fbd-popup";
        popup.setAttribute("role", "dialog");
        popup.setAttribute("aria-label", "Flashbang Defender Settings");

        // Keep clicks/double-clicks inside popup from bubbling to player overlay (pause/fullscreen)
        popup.addEventListener("click", (e) => e.stopPropagation());
        popup.addEventListener("dblclick", (e) => e.stopPropagation());
        popup.addEventListener("mousedown", (e) => e.stopPropagation());
        popup.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            e.stopPropagation();
        });

        const header = document.createElement("div");
        header.className = "fbd-popup-header";

        const headerTitle = document.createElement("span");
        headerTitle.textContent = "Flashbang Defender";

        powerPillEl = document.createElement("button");
        powerPillEl.id = "fbd-power-pill";
        powerPillEl.className = "fbd-pill-btn";
        powerPillEl.type = "button";
        powerPillEl.setAttribute("aria-label", "Toggle Flashbang Defender");
        powerPillEl.addEventListener("click", () => {
            isEnabled = !isEnabled;
            webglFailed = false;
            saveEnabled(isEnabled);
            applyFilterState();
            syncAllUI();
        });

        header.append(headerTitle, powerPillEl);
        popup.appendChild(header);

        const tabBar = document.createElement("div");
        tabBar.className = "fbd-tabs";
        tabBar.setAttribute("role", "tablist");

        function switchPopupTab(nextTab) {
            if (activePopupTab === nextTab) return;
            activePopupTab = nextTab;
            updatePopupUI();
            if (isPopupOpen && popupEl) {
                positionPopup(popupEl, btnEl);
            }
        }

        tabGeneralEl = document.createElement("button");
        tabGeneralEl.type = "button";
        tabGeneralEl.className = "fbd-tab";
        tabGeneralEl.setAttribute("role", "tab");
        tabGeneralEl.textContent = "General";
        tabGeneralEl.addEventListener("click", () => switchPopupTab("general"));

        tabAdvancedEl = document.createElement("button");
        tabAdvancedEl.type = "button";
        tabAdvancedEl.className = "fbd-tab";
        tabAdvancedEl.setAttribute("role", "tab");
        tabAdvancedEl.textContent = "Advanced";
        tabAdvancedEl.addEventListener("click", () => switchPopupTab("advanced"));

        tabBar.append(tabGeneralEl, tabAdvancedEl);
        popup.appendChild(tabBar);

        panelGeneralEl = document.createElement("div");
        panelGeneralEl.className = "fbd-tab-panel";
        panelGeneralEl.setAttribute("role", "tabpanel");

        const modeGroup = document.createElement("div");
        modeGroup.className = "fbd-mode-group";
        modeGroup.setAttribute("role", "menu");

        function createOption(modeKey, titleText, descText) {
            const item = document.createElement("button");
            item.type = "button";
            item.className = "fbd-popup-opt";
            item.dataset.mode = modeKey;
            item.setAttribute("role", "menuitemradio");

            const textCol = document.createElement("span");
            textCol.className = "fbd-opt-text";

            const title = document.createElement("span");
            title.className = "fbd-opt-title";
            title.textContent = titleText;

            const desc = document.createElement("span");
            desc.className = "fbd-opt-desc";
            desc.textContent = descText;

            textCol.append(title, desc);
            item.appendChild(textCol);

            const check = document.createElement("span");
            check.className = "fbd-opt-check";
            check.setAttribute("aria-hidden", "true");
            check.textContent = "✓";
            item.appendChild(check);

            item.addEventListener("click", () => {
                currentMode = modeKey;
                saveMode(currentMode);
                if (!isEnabled) {
                    isEnabled = true;
                    saveEnabled(true);
                }
                webglFailed = false;
                applyFilterState();
                syncAllUI();
            });

            return item;
        }

        optAutoEl = createOption("auto", "Automatic", "0-frame GPU shader + scene-cut");
        optManualEl = createOption("manual", "Manual", "Static brightness filter");
        modeGroup.append(optAutoEl, optManualEl);
        panelGeneralEl.appendChild(modeGroup);

        sliderContEl = document.createElement("div");
        sliderContEl.id = "fbd-slider-container";

        const sliderHeader = document.createElement("div");
        sliderHeader.className = "fbd-slider-header";

        sliderLabelEl = document.createElement("label");
        sliderLabelEl.htmlFor = "fbd-slider-input";
        sliderLabelEl.textContent = "Auto Sensitivity";

        sliderValEl = document.createElement("span");
        sliderValEl.id = "fbd-slider-val";

        sliderHeader.append(sliderLabelEl, sliderValEl);
        sliderContEl.appendChild(sliderHeader);

        sliderInputEl = document.createElement("input");
        sliderInputEl.id = "fbd-slider-input";
        sliderInputEl.type = "range";
        sliderInputEl.min = "0";
        sliderInputEl.max = "100";
        sliderInputEl.step = "5";
        sliderInputEl.setAttribute("aria-label", "Auto sensitivity percentage");

        sliderInputEl.addEventListener("input", (e) => {
            const pct = parseInt(e.target.value, 10);
            if (!isEnabled) {
                isEnabled = true;
                saveEnabled(true);
                syncAllUI();
            }

            if (currentMode === "manual") {
                manualGain = clampManualGain(pct / 100);
                const rounded = Math.round(manualGain * 100);
                sliderValEl.textContent = rounded + "%";
                sliderInputEl.setAttribute("aria-valuetext", rounded + "%");
                if (activeVideo) {
                    activeVideo.style.transitionProperty = "filter";
                    activeVideo.style.transitionDuration = "0ms";
                    activeVideo.style.filter = "brightness(" + manualGain.toFixed(3) + ")";
                }
            } else {
                autoSensitivity = clampAutoSensitivity(pct / 100);
                const rounded = Math.round(autoSensitivity * 100);
                sliderValEl.textContent = rounded + "%";
                sliderInputEl.setAttribute("aria-valuetext", rounded + "%");
                uploadSensitivityUniforms();
                resetWorkerState();
                if (activeVideo && activeVideo.paused && activeVideo.readyState >= 2) {
                    if (useWorkerMode) {
                        sendSingleFrameToWorker(activeVideo, true, false);
                    } else {
                        renderFrame(activeVideo, true, performance.now());
                    }
                }
            }
        });

        sliderInputEl.addEventListener("change", () => {
            if (currentMode === "manual") {
                saveManualGain(manualGain);
            } else {
                saveAutoSensitivity(autoSensitivity);
            }
        });

        sliderContEl.appendChild(sliderInputEl);
        panelGeneralEl.appendChild(sliderContEl);
        popup.appendChild(panelGeneralEl);

        panelAdvancedEl = document.createElement("div");
        panelAdvancedEl.className = "fbd-tab-panel";
        panelAdvancedEl.setAttribute("role", "tabpanel");
        panelAdvancedEl.hidden = true;

        const advSection = document.createElement("div");
        advSection.className = "fbd-adv-section";

        const advHeader = document.createElement("div");
        advHeader.className = "fbd-adv-header";

        const advTitle = document.createElement("span");
        advTitle.textContent = "Pass 1 Grid";

        gridValEl = document.createElement("span");
        gridValEl.id = "fbd-grid-val";

        advHeader.append(advTitle, gridValEl);

        const advDesc = document.createElement("div");
        advDesc.className = "fbd-adv-desc";
        advDesc.textContent = "Stratified bilinear taps per 32×18 cell. Higher grids reduce jitter on scrolling text, thin white panels, and HUDs.";

        const gridGroup = document.createElement("div");
        gridGroup.className = "fbd-grid-group";
        gridGroup.setAttribute("role", "radiogroup");
        gridGroup.setAttribute("aria-label", "Pass 1 sampling grid");

        const gridPresets = [
            { grid: 2, title: "2×2", sub: "Fast" },
            { grid: 3, title: "3×3", sub: "Balanced" },
            { grid: 4, title: "4×4", sub: "Sharp" }
        ];
        gridBtns = [];

        for (let i = 0; i < gridPresets.length; i++) {
            const preset = gridPresets[i];
            const gBtn = document.createElement("button");
            gBtn.type = "button";
            gBtn.className = "fbd-grid-btn";
            gBtn.dataset.grid = String(preset.grid);
            gBtn.setAttribute("role", "radio");

            const gTitle = document.createElement("span");
            gTitle.className = "fbd-grid-btn-title";
            gTitle.textContent = preset.title;

            const gSub = document.createElement("span");
            gSub.className = "fbd-grid-btn-sub";
            gSub.textContent = preset.sub;

            gBtn.append(gTitle, gSub);
            gBtn.addEventListener("click", () => {
                if (pass1Grid === preset.grid) return;
                pass1Grid = preset.grid;
                savePass1Grid(pass1Grid);
                applyPass1Grid();
                updatePopupUI();
            });
            gridBtns.push(gBtn);
            gridGroup.appendChild(gBtn);
        }

        gridMetaEl = document.createElement("div");
        gridMetaEl.id = "fbd-grid-meta";

        advSection.append(advHeader, advDesc, gridGroup, gridMetaEl);
        panelAdvancedEl.appendChild(advSection);

        // Per-platform master enable/disable toggles
        const platformSection = document.createElement("div");
        platformSection.className = "fbd-platform-section";

        const platformHeader = document.createElement("div");
        platformHeader.className = "fbd-adv-header";
        const platformHeaderTitle = document.createElement("span");
        platformHeaderTitle.textContent = "Platforms";
        platformHeader.appendChild(platformHeaderTitle);

        const platformList = document.createElement("div");
        platformList.className = "fbd-platform-list";
        platformPills = Object.create(null);

        for (let i = 0; i < PLATFORM_LIST.length; i++) {
            const p = PLATFORM_LIST[i];
            const row = document.createElement("div");
            row.className = "fbd-platform-row";

            const nameSpan = document.createElement("span");
            nameSpan.className = "fbd-platform-name";
            const nameText = document.createElement("span");
            nameText.textContent = p.label;
            nameSpan.appendChild(nameText);

            if (p.id === PLATFORM) {
                const badge = document.createElement("span");
                badge.className = "fbd-platform-badge";
                badge.textContent = "current";
                nameSpan.appendChild(badge);
            }

            const pill = document.createElement("button");
            pill.type = "button";
            pill.className = "fbd-pill-btn";
            pill.dataset.platform = p.id;
            pill.setAttribute("aria-label", `Enable Flashbang Defender on ${p.label}`);
            pill.addEventListener("click", () => {
                setPlatformSiteEnabled(p.id, !getPlatformSiteEnabled(p.id));
            });

            platformPills[p.id] = pill;
            row.append(nameSpan, pill);
            platformList.appendChild(row);
        }

        const platformHint = document.createElement("div");
        platformHint.className = "fbd-platform-hint";
        platformHint.textContent = "Disabled platforms unload completely. Re-enable anytime from another active platform.";

        platformSection.append(platformHeader, platformList, platformHint);
        panelAdvancedEl.appendChild(platformSection);

        popup.appendChild(panelAdvancedEl);

        host.appendChild(popup);
        popupEl = popup;
        updatePopupUI();
        return popup;
    }

    function positionPopup(popup, btn) {
        const margin = IS_PLAYER_OVERLAY ? 10 : 8;
        let rect = null;
        if (btn && btn.isConnected) {
            const live = btn.getBoundingClientRect();
            if (live.width > 0 || live.height > 0) {
                rect = { top: live.top, bottom: live.bottom, left: live.left, width: live.width };
                popupAnchorRect = rect;
            }
        }
        if (!rect) rect = popupAnchorRect;
        if (!rect) return;

        popup.style.visibility = "hidden";
        popup.style.display = "flex";

        const popupW = popup.offsetWidth || 248;
        const popupH = popup.offsetHeight || 190;

        let top;
        if (IS_PLAYER_OVERLAY) {
            // Open upward above the Twitch/Kick player control bar when space allows
            top = rect.top - popupH - margin;
            if (top < margin && rect.bottom + margin + popupH <= window.innerHeight - margin) {
                top = rect.bottom + margin;
            }
        } else {
            // Open below the YouTube action bar button when space allows, flip above if near bottom
            top = rect.bottom + margin;
            if (top + popupH > window.innerHeight - margin && rect.top - popupH - margin >= margin) {
                top = rect.top - popupH - margin;
            }
        }
        top = Math.max(margin, Math.min(window.innerHeight - popupH - margin, top));

        let left = rect.left + (rect.width - popupW) / 2;
        left = Math.max(margin, Math.min(window.innerWidth - popupW - margin, left));

        popup.style.top = Math.round(top) + "px";
        popup.style.left = Math.round(left) + "px";
        popup.style.visibility = "visible";
    }

    function onDocPointerDown(e) {
        const inWrapper = wrapperEl && wrapperEl.contains(e.target);
        const inPopup = popupEl && popupEl.contains(e.target);
        if (!inWrapper && !inPopup) {
            closePopup(false);
        }
    }

    function onDocKeyDown(e) {
        if (e.key === "Escape") {
            e.preventDefault();
            closePopup(true);
        }
    }

    function onPopupScroll(e) {
        if (popupEl && popupEl.contains(e.target)) return;
        // Ignore unrelated scrollable panes (Twitch chat / YouTube live chat); only dismiss if the button's scroll ancestor moved
        const target = e.target;
        if (target !== document && target !== window && !(btnEl && target instanceof Node && target.contains(btnEl))) {
            return;
        }
        closePopup(false);
    }

    function attachPopupDismissListeners() {
        document.addEventListener("pointerdown", onDocPointerDown, true);
        document.addEventListener("keydown", onDocKeyDown);
        window.addEventListener("scroll", onPopupScroll, { capture: true, passive: true });
    }

    function detachPopupDismissListeners() {
        document.removeEventListener("pointerdown", onDocPointerDown, true);
        document.removeEventListener("keydown", onDocKeyDown);
        window.removeEventListener("scroll", onPopupScroll, { capture: true });
    }

    function openPopup() {
        if (!btnEl || !isRuntimeActive) return;
        const popup = createOrGetPopup();
        positionPopup(popup, btnEl);
        isPopupOpen = true;
        updateButtonAppearance();
        attachPopupDismissListeners();
    }

    function closePopup(restoreFocus) {
        if (popupEl) {
            popupEl.style.display = "none";
        }
        popupAnchorRect = null;
        if (isPopupOpen) {
            isPopupOpen = false;
            detachPopupDismissListeners();
            updateButtonAppearance();
        }
        if (btnEl && restoreFocus && btnEl.isConnected) {
            btnEl.focus();
        }
    }

    function togglePopup() {
        if (isPopupOpen) {
            closePopup(false);
        } else {
            openPopup();
        }
    }

    function onWindowResize() {
        markLayoutDirty();
        if (isPopupOpen) closePopup(false);
    }

    // --- Button Mounting & Shallow Bar Observer ---
    function disconnectBarObserver() {
        barSyncQueued = false;
        if (barObserver) {
            try { barObserver.disconnect(); } catch { }
            barObserver = null;
            observedBar = null;
        }
    }

    function observeBar(parent) {
        if (!parent || parent === observedBar) return;
        disconnectBarObserver();
        observedBar = parent;
        barObserver = new MutationObserver(() => {
            if (!isRuntimeActive || !isButtonPage()) {
                disconnectBarObserver();
                return;
            }
            if (barSyncQueued) return;
            barSyncQueued = true;
            queueMicrotask(() => {
                barSyncQueued = false;
                if (!isRuntimeActive || !isButtonPage()) {
                    disconnectBarObserver();
                    return;
                }
                if (!wrapperEl || !wrapperEl.isConnected || wrapperEl.parentElement !== observedBar) {
                    insertButton();
                } else if (IS_YOUTUBE) {
                    const target = findButtonTarget();
                    if (target) {
                        placeWrapperAtTarget(target);
                    }
                }
            });
        });
        barObserver.observe(parent, { childList: true });
    }

    function insertButton() {
        if (!isRuntimeActive || !isButtonPage()) return false;

        const target = findButtonTarget();
        if (!target) return false;

        ensureStyles();
        observeBar(target.parent);

        if (wrapperEl && wrapperEl.isConnected) {
            placeWrapperAtTarget(target);
            syncAllUI();
            return true;
        }

        if (wrapperEl) {
            placeWrapperAtTarget(target);
            syncAllUI();
            return true;
        }

        document.getElementById("fbd-wrapper")?.remove();

        wrapperEl = document.createElement("div");
        wrapperEl.id = "fbd-wrapper";
        if (target.layout) wrapperEl.dataset.layout = target.layout;

        btnEl = document.createElement("button");
        btnEl.id = "fbd-btn";
        btnEl.type = "button";
        btnEl.setAttribute("aria-label", "Flashbang Defender");
        btnEl.setAttribute("aria-haspopup", "dialog");
        btnEl.setAttribute("aria-expanded", "false");

        const iconSize = IS_TWITCH ? "18" : IS_KICK ? "20" : "22";
        const svgNS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(svgNS, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("width", iconSize);
        svg.setAttribute("height", iconSize);
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        svg.style.pointerEvents = "none";

        const polygon = document.createElementNS(svgNS, "polygon");
        polygon.setAttribute("points", "13 2 3 14 12 14 11 22 21 10 12 10 13 2");
        svg.appendChild(polygon);
        btnEl.appendChild(svg);

        dotEl = document.createElement("span");
        dotEl.id = "fbd-green-dot";
        dotEl.setAttribute("aria-hidden", "true");
        btnEl.appendChild(dotEl);

        tooltipEl = document.createElement("div");
        tooltipEl.id = "fbd-tooltip";
        tooltipEl.setAttribute("role", "tooltip");

        wrapperEl.append(btnEl, tooltipEl);

        if (IS_PLAYER_OVERLAY) {
            btnEl.addEventListener("dblclick", (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
            btnEl.addEventListener("mousedown", (e) => {
                e.stopPropagation();
            });
            if (IS_KICK) {
                btnEl.addEventListener("pointerdown", (e) => {
                    e.stopPropagation();
                });
            }
        }

        btnEl.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            closePopup(false);
            isEnabled = !isEnabled;
            webglFailed = false;
            saveEnabled(isEnabled);
            applyFilterState();
            syncAllUI();
        });

        btnEl.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            e.stopPropagation();
            togglePopup();
        });

        lastBtnStateKey = "";
        updateButtonAppearance();
        placeWrapperAtTarget(target);
        return true;
    }

    function ensureMountedWithRetry(attemptsLeft, delayMs) {
        clearTimeout(mountRetryTimer);
        mountRetryTimer = null;
        if (!isRuntimeActive) return;

        bindVideo();
        const needsButton = isButtonPage();
        const buttonReady = !needsButton || insertButton();
        const videoReady = Boolean(activeVideo);
        // Kick unmounts [data-controls-bar="true"] until user hover; once activeVideo + controls-slot observer are ready, stop retrying
        const controlsReady = buttonReady || (IS_KICK && videoReady && Boolean(observedVideoRef));

        if (!needsButton && !videoReady) {
            // Non-video pages (YouTube Home/Search/etc.) only need a short retry in case miniplayer mounts
            if (attemptsLeft > 2) attemptsLeft = 2;
        }

        if ((!controlsReady || !videoReady) && attemptsLeft > 0) {
            const nextDelay = Math.min(1000, Math.round(delayMs * 1.25));
            mountRetryTimer = setTimeout(() => {
                ensureMountedWithRetry(attemptsLeft - 1, nextDelay);
            }, delayMs);
        }
    }

    // Capture-phase media hook (Twitch & Kick): zero-CPU detection whenever a player <video> mounts, loads, or restarts
    function onCaptureMediaEvent(e) {
        if (!isRuntimeActive || !IS_PLAYER_OVERLAY) return;
        const target = e.target;
        if (!target || target.tagName !== "VIDEO") return;
        if (IS_TWITCH ? !isTwitchPlayerVideo(target) : !isKickPlayerVideo(target)) return;

        if (target !== activeVideo) {
            ensureMountedWithRetry(10, 120);
        } else if (!wrapperEl || !wrapperEl.isConnected) {
            if (IS_KICK && observedVideoRef) {
                insertButton();
            } else {
                ensureMountedWithRetry(10, 120);
            }
        }
    }

    function onNavigate() {
        if (!isRuntimeActive) return;
        const href = location.href;
        const urlChanged = href !== lastNavUrl;
        lastNavUrl = href;

        if (!urlChanged) {
            if (isVideoVisibleInDom(activeVideo) && (!isButtonPage() || (wrapperEl && wrapperEl.isConnected && !wrapperEl.closest("[hidden]")))) {
                return;
            }
        } else {
            closePopup(false);
            if (!isButtonPage()) {
                disconnectBarObserver();
            }
            webglFailed = false;
            resetWorkerState();
            lastPresentedFrames = -1;
            lastVideoTime = -1;
        }

        clearTimeout(navTimer);
        navTimer = setTimeout(() => {
            navTimer = null;
            ensureMountedWithRetry(16, 150);
        }, 150);
    }

    function onVisibilityChange() {
        if (!isRuntimeActive) return;
        if (document.hidden) {
            cancelFrameLoop();
            lastFrameTime = 0;
            return;
        }
        if (isButtonPage() && (!wrapperEl || !wrapperEl.isConnected || wrapperEl.closest("[hidden]"))) {
            if (IS_KICK && activeVideo && activeVideo.isConnected && observedVideoRef) {
                insertButton();
            } else {
                ensureMountedWithRetry(8, 200);
            }
        } else if (IS_PLAYER_OVERLAY && (!activeVideo || !activeVideo.isConnected)) {
            ensureMountedWithRetry(8, 200);
        }
        if (isEnabled && currentMode === "auto" && activeVideo && !webglFailed && !isContextLost) {
            if (activeVideo.paused && layoutDirty && hasRenderedFrame) {
                syncCanvasLayout();
            } else {
                scheduleNextFrame(activeVideo);
            }
        }
    }

    function onFullscreenChange() {
        if (!isRuntimeActive) return;
        if (isPopupOpen) closePopup(false);
        cachedObjectFit = "";
        markLayoutDirty();
    }

    // --- Platform Runtime Start / Stop (0 footprint when platform is disabled) ---
    function startRuntime() {
        if (isRuntimeActive) return;
        isRuntimeActive = true;
        lastNavUrl = location.href;
        webglFailed = false;
        needsStateReset = true;

        // Re-read current platform's saved settings in case they changed while disabled
        isEnabled = getSavedEnabled();
        currentMode = getSavedMode();
        manualGain = getSavedManualGain();
        autoSensitivity = getSavedAutoSensitivity();
        pass1Grid = getSavedPass1Grid();

        document.addEventListener("visibilitychange", onVisibilityChange);
        document.addEventListener("fullscreenchange", onFullscreenChange);
        window.addEventListener("resize", onWindowResize, { passive: true });

        if (IS_YOUTUBE) {
            window.addEventListener("yt-navigate-finish", onNavigate);
            window.addEventListener("yt-page-data-updated", onNavigate);
            window.addEventListener("yt-player-updated", onNavigate);
        } else if (IS_PLAYER_OVERLAY) {
            document.addEventListener("play", onCaptureMediaEvent, true);
            document.addEventListener("loadeddata", onCaptureMediaEvent, true);
            window.addEventListener("popstate", onNavigate);
            if (window.navigation && typeof window.navigation.addEventListener === "function") {
                window.navigation.addEventListener("navigatesuccess", onNavigate);
            }
        }

        // Defensively remove any leftover DOM elements
        document.getElementById("fbd-wrapper")?.remove();
        document.getElementById("fbd-popup")?.remove();
        document.getElementById("fbd-webgl-canvas")?.remove();
        document.getElementById("fbd-styles")?.remove();

        ensureMountedWithRetry(16, 150);
    }

    function stopRuntime() {
        if (!isRuntimeActive) return;
        isRuntimeActive = false;

        unbindVideo();
        destroyWebGLCanvas();
        closePopup(false);

        if (popupEl) {
            try { popupEl.remove(); } catch { }
            popupEl = null;
        }
        powerPillEl = optAutoEl = optManualEl = sliderContEl = sliderLabelEl = sliderInputEl = sliderValEl = null;
        tabGeneralEl = tabAdvancedEl = panelGeneralEl = panelAdvancedEl = gridValEl = gridMetaEl = null;
        gridBtns = [];
        platformPills = Object.create(null);
        activePopupTab = "general";

        if (wrapperEl) {
            try { wrapperEl.remove(); } catch { }
            wrapperEl = null;
        }
        btnEl = dotEl = tooltipEl = null;
        lastBtnStateKey = "";

        if (styleEl) {
            try { styleEl.remove(); } catch { }
            styleEl = null;
        }

        document.getElementById("fbd-wrapper")?.remove();
        document.getElementById("fbd-popup")?.remove();
        document.getElementById("fbd-webgl-canvas")?.remove();
        document.getElementById("fbd-styles")?.remove();

        disconnectBarObserver();
        disconnectVideoRefObserver();

        clearTimeout(navTimer);
        clearTimeout(mountRetryTimer);
        navTimer = mountRetryTimer = null;

        document.removeEventListener("visibilitychange", onVisibilityChange);
        document.removeEventListener("fullscreenchange", onFullscreenChange);
        window.removeEventListener("resize", onWindowResize);

        if (IS_YOUTUBE) {
            window.removeEventListener("yt-navigate-finish", onNavigate);
            window.removeEventListener("yt-page-data-updated", onNavigate);
            window.removeEventListener("yt-player-updated", onNavigate);
        } else if (IS_PLAYER_OVERLAY) {
            document.removeEventListener("play", onCaptureMediaEvent, true);
            document.removeEventListener("loadeddata", onCaptureMediaEvent, true);
            window.removeEventListener("popstate", onNavigate);
            if (window.navigation && typeof window.navigation.removeEventListener === "function") {
                window.navigation.removeEventListener("navigatesuccess", onNavigate);
            }
        }
    }

    // --- Per-Platform Master Toggle (Popup + Cross-Tab Live Sync) ---
    function applyPlatformSiteState(platformId, enabled) {
        if (platformId === PLATFORM) {
            if (enabled) {
                startRuntime();
            } else {
                stopRuntime();
            }
        }
        if (popupEl) updatePopupUI();
    }

    function setPlatformSiteEnabled(platformId, enabled) {
        const next = Boolean(enabled);
        savePlatformSiteEnabled(platformId, next);
        applyPlatformSiteState(platformId, next);
    }

    function attachValueChangeListeners() {
        if (typeof GM_addValueChangeListener !== "function") return;
        for (let i = 0; i < PLATFORM_LIST.length; i++) {
            const p = PLATFORM_LIST[i];
            try {
                const lid = GM_addValueChangeListener(siteEnabledKey(p.id), (_name, _oldVal, newVal) => {
                    applyPlatformSiteState(p.id, parseBool(newVal, true));
                });
                if (lid !== undefined && lid !== null) {
                    valueListenerIds.push(lid);
                }
            } catch { }
        }
    }

    function detachValueChangeListeners() {
        if (typeof GM_removeValueChangeListener === "function") {
            for (let i = 0; i < valueListenerIds.length; i++) {
                try { GM_removeValueChangeListener(valueListenerIds[i]); } catch { }
            }
        }
        valueListenerIds = [];
    }

    function stopAll() {
        stopRuntime();
        detachValueChangeListeners();
    }

    window.__FBD_STOP__ = stopAll;

    attachValueChangeListeners();

    if (getPlatformSiteEnabled(PLATFORM)) {
        startRuntime();
    }
})();
