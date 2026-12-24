/**
 * @name MonoContrastVisualizer
 * @author Ⅱ
 * @description Аудио-визуализатор с перетаскиванием, формами, поворотом и авто-адаптацией под цвета и режимы 8.x темы MonoContrast ISL
 * @version 1.0.1
 */

const PLUGIN_NAME = "MonoContrastVisualizer";
const THEME_NAME = "MonoContrast ISL";

const DEFAULT_SETTINGS = {
  source: "desktop",
  layer: "auto",
  shape: "circle",
  colorMode: "auto",
  customColor1: "#ff6ac1",
  customColor2: "#00e5ff",
  posX: 50,
  posY: 50,
  angle: 0,
  spinSpeed: 0.1,
  radius: 90,
  barCount: 72,
  maxBarHeight: 65,
  barWidth: 3.5,
  sensitivity: 1.3,
  smoothing: 0.78,
  opacity: 0.65,
  glow: 0,
  emblem: "outline",
  emblemText: "Ⅱ",
  emblemImage: "",
  mirrorMode: "half",
  circleMode: "outward",
  idleMode: "hide",
  syncSettings: true,
  fftSize: 256
};

module.exports = class MonoContrastVisualizer {
  constructor() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS);
    this.canvas = null;
    this.ctx = null;
    this.hostEl = null;
    this._emblemImg = null;
    this._emblemImgSrc = "";
    this.audioCtx = null;
    this.analyser = null;
    this.stream = null;
    this.dataArray = null;
    this.rafId = null;
    this.mountTimer = null;
    this.resizeObserver = null;
    this.rotation = 0;
    this.running = false;
    this.dragMode = false;
    this.dragging = false;
    this.lastThemeCheck = 0;
    this.detectedInfo = { theme: false, modeLabel: "По умолчанию", colors: null, isRainbow: false };
    this._onResize = () => this.resizeCanvas();
    this._onPointerDown = e => this.handlePointerDown(e);
    this._onPointerMove = e => this.handlePointerMove(e);
    this._onPointerUp = () => this.handlePointerUp();
    this._onKeyDown = e => {
      if (e.key === "Escape" && this.dragMode) {
        this.setDragMode(false);
        BdApi.UI.showToast("Режим перетаскивания выключен", { type: "info", timeout: 2000 });
      }
    };
    this._onContextMenu = e => {
      if (this.dragMode) {
        e.preventDefault();
        this.setDragMode(false);
        BdApi.UI.showToast("Режим перетаскивания выключен", { type: "info", timeout: 2000 });
      }
    };
  }

  start() {
    const saved = BdApi.Data.load(PLUGIN_NAME, "settings") || {};
    delete saved.dragMode;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    BdApi.Data.save(PLUGIN_NAME, "settings", this.settings);
    this.dragMode = false;
    this.running = true;
    this.applyStyles();
    this.mountCanvas();
    this.detectThemeAndEffects(true);
    this.initAudio();

    this._lastFrameAt = 0;
    this._lastActiveAt = performance.now();
    this._clearedOnIdle = false;
    const refreshCachedTheme = () => {
      const cs = getComputedStyle(document.documentElement);
      this._cachedAccent = cs.getPropertyValue("--hc-accent").trim() || "#ffffff";
      this._cachedFont = cs.getPropertyValue("--fx-8-10-font").trim() || cs.getPropertyValue("--hc-font-display").trim() || '"Times New Roman", Georgia, serif';
    };
    refreshCachedTheme();

    this.mountTimer = setInterval(() => {
      if (!this.running || document.hidden) return;
      if (!this.canvas || !document.body.contains(this.canvas) || this.resolveTarget().host !== this.hostEl) {
        this.mountCanvas();
      }
      refreshCachedTheme();
      this.detectThemeAndEffects(true);
    }, 2500);
  }

  stop() {
    this.running = false;
    this.dragMode = false;
    this.dragging = false;
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("contextmenu", this._onContextMenu);
    if (this.mountTimer !== null) {
      clearInterval(this.mountTimer);
      this.mountTimer = null;
    }
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
      this._idleTimer = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.cleanupAudio();
    this.removeCanvas();
    BdApi.DOM.removeStyle(PLUGIN_NAME);
    window.removeEventListener("resize", this._onResize);
    window.removeEventListener("pointermove", this._onPointerMove);
    window.removeEventListener("pointerup", this._onPointerUp);
  }

  isMonoContrastActive() {
    try {
      if (BdApi.Themes && typeof BdApi.Themes.isEnabled === "function") {
        if (BdApi.Themes.isEnabled(THEME_NAME)) return true;
      }
    } catch (_) {}
    const val = getComputedStyle(document.documentElement).getPropertyValue("--hc-accent").trim();
    return Boolean(val);
  }

  extractColorsFromString(str) {
    if (!str || typeof str !== "string") return [];
    const matches = str.match(/rgba?\([^)]+\)|#[0-9a-fA-F]{3,8}/g);
    if (!matches) return [];
    return matches.filter(c => {
      const low = c.replace(/\s+/g, "").toLowerCase();
      if (low === "transparent" || low === "rgba(0,0,0,0)") return false;
      return true;
    });
  }

  detectThemeAndEffects(force = false) {
    const now = Date.now();
    if (!force && now - this.lastThemeCheck < 2000) return this.detectedInfo;
    if (!force && this.settings.colorMode !== "auto" && this.detectedInfo) return this.detectedInfo;
    this.lastThemeCheck = now;

    const themeActive = this.isMonoContrastActive();
    const rootStyle = getComputedStyle(document.documentElement);
    const pluginCfg = (this.settings.syncSettings && typeof BdApi !== "undefined" && BdApi.Data)
      ? (BdApi.Data.load("MonoContrastSettings", "settings") || null)
      : null;
    const pluginVars = (pluginCfg && pluginCfg.vars) ? pluginCfg.vars : {};
    const pluginEnabled = (pluginCfg && pluginCfg.effects) ? pluginCfg.effects : {};
    const pluginPresets = (pluginCfg && pluginCfg.presets) ? pluginCfg.presets : {};
    const isEffectAllowed = name => {
      if (!name.startsWith("--fx-")) return true;
      if (name.startsWith("--fx-8-10-")) return Boolean(pluginEnabled["8.10"] || document.getElementById("mc-settings-fx-8-10"));
      if (name.startsWith("--fx-rainbow-")) return Boolean(pluginEnabled["8.4"] || document.getElementById("mc-settings-fx-8-4"));
      if (name.startsWith("--fx-grad-shimmer")) return Boolean(pluginEnabled["8.3a"] || pluginEnabled["8.3b"]);
      if (name.startsWith("--fx-grad-static")) return Boolean(pluginEnabled["8.2a"] || pluginEnabled["8.2b"]);
      if (name.startsWith("--fx-neon-") || name.startsWith("--fx-console-") || name.startsWith("--fx-input-")) return Boolean(pluginEnabled["8.5"] || document.getElementById("mc-settings-fx-8-5"));
      if (name.startsWith("--fx-hover-")) return Boolean(pluginEnabled["8.7"] || document.getElementById("mc-settings-fx-8-7"));
      if (name.startsWith("--fx-bg-")) return Boolean(pluginEnabled["8.6"] || document.getElementById("mc-settings-fx-8-6"));
      return false;
    };
    const getVar = name => {
      const live = rootStyle.getPropertyValue(name).trim();
      if (live) return live;
      if (!isEffectAllowed(name)) return "";
      return pluginVars[name] ? String(pluginVars[name]).trim() : "";
    };
    const accent = getVar("--hc-accent") || "#ffffff";
    const borderVar = getVar("--border-color") || accent;
    const coreVer = getVar("--mc-core-version").replace(/^["']|["']$/g, "");

    const sampleEl =
      (this.hostEl && this.hostEl !== document.body ? this.hostEl : null) ||
      document.querySelector('div[class*="sidebarList_"]') ||
      document.querySelector('main[class*="chatContent_"]');
    this._sampleEl = sampleEl;

    let colors = [borderVar, accent];
    let modeLabel = themeActive
      ? `MonoContrast ISL${coreVer ? " (" + coreVer + ")" : ""}`
      : "Стандарт Discord";
    let isRainbow = false;
    let isPixelated = false;
    let animType = "none";
    let animSpeed = 0;
    let animDir = 1;
    const parseSec = (val, fallback) => {
      const m = String(val || "").match(/([\d.]+)\s*(ms|s)?/i);
      if (!m) return fallback;
      const n = parseFloat(m[1]);
      if (!Number.isFinite(n) || n <= 0) return fallback;
      return m[2] && m[2].toLowerCase() === "ms" ? n / 1000 : n;
    };

    if (sampleEl) {
      const cs = getComputedStyle(sampleEl);
      const anim = cs.animationName || "";
      const bgImg = cs.backgroundImage || "";

      if (anim.includes("mc-rainbow-border")) {
        animType = "rainbow";
        animSpeed = parseSec(getVar("--fx-rainbow-speed") || cs.animationDuration, 8);
        animDir = (getVar("--fx-rainbow-direction") || cs.animationDirection || "").includes("reverse") ? -1 : 1;
        const customStops = [1, 2, 3, 4, 5, 6]
          .map(i => getVar(`--fx-rainbow-c${i}`))
          .filter(Boolean);
        if (customStops.length >= 2) {
          colors = customStops;
          isRainbow = false;
          modeLabel = "Режим 8.4 (свои цвета --fx-rainbow-c*)";
        } else {
          isRainbow = true;
          modeLabel = "Режим 8.4 (стандартный RGB)";
        }
      } else if (anim.includes("mc-shimmer-global") || anim.includes("mc-shimmer-local")) {
        animType = "shimmer";
        animSpeed = parseSec(getVar("--fx-shimmer-speed") || cs.animationDuration, anim.includes("mc-shimmer-global") ? 8 : 6);
        animDir = (getVar("--fx-shimmer-direction") || cs.animationDirection || "").includes("reverse") ? -1 : 1;
        const varGrad = getVar("--fx-grad-shimmer");
        const extracted = this.extractColorsFromString(varGrad || bgImg);
        if (extracted.length >= 2) colors = varGrad ? extracted : extracted.slice(-5);
        modeLabel = anim.includes("mc-shimmer-global")
          ? "Режим 8.3b (общая волна)"
          : "Режим 8.3a (перелив панелей)";
      } else if (bgImg.includes("linear-gradient") && bgImg.split("linear-gradient").length >= 3) {
        const varGrad = getVar("--fx-grad-static");
        const extracted = this.extractColorsFromString(varGrad || bgImg);
        if (extracted.length >= 2) colors = varGrad ? extracted : extracted.slice(-4);
        modeLabel = cs.backgroundAttachment && cs.backgroundAttachment.includes("fixed")
          ? "Режим 8.2b (единый градиент)"
          : "Режим 8.2a (градиент панелей)";
      } else {
        const appBefore = getComputedStyle(document.querySelector("#app-mount") || document.documentElement, "::before");
        const neonC1 = getVar("--fx-neon-color-1");
        const neonC2 = getVar("--fx-neon-color-2");
        const consolePrompt = getVar("--fx-console-prompt");
        const inputColor = getVar("--fx-input-color");
        const inputFocus = getVar("--fx-neon-focus-border");
        const inputBg = getVar("--fx-input-bg");
        const hoverPreset = pluginPresets["8.7"] || "base";
        const hoverBorder = hoverPreset === "neon" ? (getVar("--fx-hover-border") || "#00e5ff") : "";
        const fx810BorderColor = getVar("--fx-8-10-border-color");
        const fx810ShadowColor = getVar("--fx-8-10-shadow-color");
        const fx810Border = fx810BorderColor || getVar("--fx-8-10-border");
        const fx810Font = getVar("--fx-8-10-font");
        const fx810Render = getVar("--fx-8-10-img-render");
        const fx810Focus = getVar("--fx-8-10-input-focus");
        const fx810Active = Boolean(pluginEnabled["8.10"] || document.getElementById("mc-settings-fx-8-10"));
        const preset810 = pluginPresets["8.10"] || "";
        const preset85 = pluginPresets["8.5"] || "";

        if (fx810Active && (preset810 === "8bit" || fx810Render === "pixelated" || fx810Font.includes("Press Start 2P"))) {
          colors = [fx810BorderColor || borderVar, (fx810ShadowColor && fx810ShadowColor !== "#000000") ? fx810ShadowColor : accent];
          isPixelated = true;
          modeLabel = "Режим 8.10 (8-bit / NES)";
        } else if (fx810Active && (preset810 === "16bit" || fx810Border.includes("d8d8ff") || fx810Border.includes("216, 216, 255") || fx810Font.includes("Pixelify"))) {
          colors = [fx810BorderColor || "#d8d8ff", fx810ShadowColor || "#6e6eff"];
          modeLabel = "Режим 8.10 (16-bit / SNES)";
        } else if (fx810Active && (preset810 === "32bit" || fx810Border.includes("7da1c4") || fx810Border.includes("125, 161, 196") || fx810Font.includes("Tektur"))) {
          colors = [fx810BorderColor || "#7da1c4", fx810ShadowColor || "#cfe4ff"];
          modeLabel = "Режим 8.10 (32-bit / PS1)";
        } else if (fx810Active && (preset810 === "console" || fx810Focus === "#39ff7a" || fx810Border.includes("57, 255, 122") || fx810Font.includes("JetBrains Mono"))) {
          colors = [fx810Focus || fx810BorderColor || "#39ff7a", fx810ShadowColor || "#00d26a"];
          modeLabel = "Режим 8.10 (Консоль / терминал)";
        } else if (fx810Active && (preset810 === "code" || fx810Focus === "#7aa2f7" || fx810Border.includes("122, 162, 247") || fx810Font.includes("Fira Code"))) {
          colors = [fx810Focus || fx810BorderColor || "#7aa2f7", fx810ShadowColor || "#bb9af7"];
          modeLabel = "Режим 8.10 (Редактор кода / IDE)";
        } else if ((pluginEnabled["8.5"] && preset85 === "console") || (consolePrompt && consolePrompt !== "none")) {
          colors = [inputColor || "#39ff7a", inputFocus || "#00d26a"];
          modeLabel = "Режим 8.5 (Консоль / терминал)";
        } else if ((pluginEnabled["8.5"] && preset85 === "code") || inputBg === "#0f111a" || getVar("--fx-input-border-left").includes("#7aa2f7")) {
          colors = [inputFocus || "#7aa2f7", inputColor || "#c0caf5"];
          modeLabel = "Режим 8.5 (Редактор кода / IDE)";
        } else if ((appBefore.animationName || "").includes("mc-bg-shift")) {
          animType = "bg";
          animSpeed = parseSec(getVar("--fx-bg-speed") || appBefore.animationDuration, 22);
          const varGrad = getVar("--fx-bg-grad");
          const extracted = this.extractColorsFromString(varGrad || appBefore.backgroundImage);
          if (extracted.length >= 2) colors = extracted;
          modeLabel = "Режим 8.6 (живой фон)";
        } else if (neonC1 && neonC2) {
          colors = [neonC1, neonC2];
          modeLabel = "Режим 8.5 (кастомный неон)";
        } else if (hoverBorder) {
          colors = [hoverBorder, accent];
          modeLabel = "Режим 8.7 (неон ховер)";
        } else if (fx810Active) {
          if (fx810BorderColor) colors = [fx810BorderColor, accent];
          modeLabel = "Режим 8.10 (CRT)";
        } else if (document.documentElement.classList.contains("custom-theme-background")) {
          const nitroGrad = getVar("--custom-theme-background")
            || getComputedStyle(document.querySelector('div[class*="bg_"]') || document.documentElement).backgroundImage
            || "";
          const extracted = this.extractColorsFromString(nitroGrad);
          if (extracted.length >= 2) {
            colors = extracted.slice(0, 4);
            animType = "bg";
            animSpeed = 0;
          } else {
            colors = [getVar("--border-color") || accent, accent];
          }
          modeLabel = "Nitro тема (адаптация)";
        } else if (cs.borderTopColor && cs.borderTopColor !== borderVar && cs.borderTopColor !== "rgba(0, 0, 0, 0)") {
          colors = [cs.borderTopColor, accent];
          if (themeActive) modeLabel = "Режим 8.1 (цвет рамки зоны)";
        }
      }
    }

    if (colors.length > 2 && /^rgba?\(\s*5\s*,\s*5\s*,\s*5/i.test(colors[0])) {
      colors = colors.slice(2);
    }

    this.detectedInfo = { theme: themeActive, modeLabel, colors, isRainbow, isPixelated, animType, animSpeed, animDir };
    return this.detectedInfo;
  }

  resolveLayerMode() {
    if (this.settings.layer === "auto") {
      return this.isMonoContrastActive() ? "sidebar" : "overlay";
    }
    return this.settings.layer;
  }

  resolveTarget() {
    const mode = this.resolveLayerMode();
    const selectors = {
      guilds: ['nav[class*="guilds_"]'],
      sidebar: [
        'div[class*="sidebarList_"]',
        'div[class*="sidebar_"] > div[class*="container_"]',
        'div[class*="sidebar_"] > nav',
        'div[class*="sidebar_"]'
      ],
      panels: ['section[class*="panels_"]'],
      header: [
        'div[class*="subtitleContainer_"]',
        'div[class*="page_"] > main > section[role="navigation"]',
        'div[class*="homeWrapper_"] > section[role="navigation"]',
        'div[class*="page_"] > div[class*="container_"] > section[class*="headerBar_"]'
      ],
      chat: ['main[class*="chatContent_"]'],
      members: ['aside[class*="membersWrap_"]', 'aside[class*="aside_"]']
    };
    const list = selectors[mode];
    if (list) {
      for (const sel of list) {
        const el = document.querySelector(sel);
        if (el) return { mode, host: el, scoped: true };
      }
    }
    return { mode, host: document.body, scoped: false };
  }

  applyStyles() {
    BdApi.DOM.removeStyle(PLUGIN_NAME);
    BdApi.DOM.addStyle(
      PLUGIN_NAME,
      `
      .mc-viz-host { position: relative !important; isolation: isolate !important; }
      .mc-viz-host > .mc-viz-fg { position: relative; z-index: 1; }
      .mc-viz-host > :not(#mc-audio-visualizer) { z-index: 1; }
      #mc-audio-visualizer { pointer-events: none !important; transition: outline 0.15s ease; }
      #mc-audio-visualizer.mc-viz-drag {
        pointer-events: auto !important; cursor: grab !important; z-index: 10000 !important;
        outline: 1.5px dashed rgba(255, 255, 255, 0.45) !important; background: rgba(0, 0, 0, 0.12) !important;
      }
      #mc-audio-visualizer.mc-viz-drag:active { cursor: grabbing !important; }
      `
    );
  }

  removeCanvas() {
    if (this.canvas) this.canvas.removeEventListener("pointerdown", this._onPointerDown);
    if (this._dragBanner && this._dragBanner.parentNode) this._dragBanner.parentNode.removeChild(this._dragBanner);
    this._dragBanner = null;
    if (this.hostEl) {
      this.hostEl.classList.remove("mc-viz-host");
      this.hostEl.querySelectorAll(":scope > .mc-viz-fg").forEach(el => el.classList.remove("mc-viz-fg"));
    }
    if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    this.canvas = null;
    this.ctx = null;
    this.hostEl = null;
  }

  mountCanvas() {
    const { mode, host, scoped } = this.resolveTarget();
    if (!host) return;
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.removeCanvas();
    const canvas = document.createElement("canvas");
    canvas.id = "mc-audio-visualizer";
    canvas.style.opacity = String(this.settings.opacity);
    if (this.dragMode) canvas.classList.add("mc-viz-drag");
    if (scoped) {
      host.classList.add("mc-viz-host");
      canvas.style.position = "absolute";
      canvas.style.top = "0";
      canvas.style.left = "0";
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.pointerEvents = "none";
      canvas.style.zIndex = "0";
      Array.from(host.children).forEach(child => {
        if (child.id === "mc-audio-visualizer") return;
        const pos = getComputedStyle(child).position;
        if (pos === "static") child.classList.add("mc-viz-fg");
      });
      host.insertBefore(canvas, host.firstChild);
    } else {
      canvas.style.position = "fixed";
      canvas.style.inset = "0";
      canvas.style.width = "100vw";
      canvas.style.height = "100vh";
      canvas.style.zIndex = mode === "background" ? "0" : "9998";
      document.body.appendChild(canvas);
    }
    canvas.addEventListener("pointerdown", this._onPointerDown);
    window.addEventListener("pointermove", this._onPointerMove);
    window.addEventListener("pointerup", this._onPointerUp);
    window.addEventListener("resize", this._onResize);
    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("contextmenu", this._onContextMenu);
    this.hostEl = host;
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: true });
    this.resizeCanvas();
    if (scoped && typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
      this.resizeObserver.observe(host);
    }
  }

  handlePointerDown(e) {
    if (!this.dragMode || !this.canvas) return;
    this.dragging = true;
    this.updatePositionFromEvent(e);
    e.preventDefault();
  }

  handlePointerMove(e) {
    if (!this.dragging || !this.canvas) return;
    this.updatePositionFromEvent(e);
  }

  handlePointerUp() {
    if (!this.dragging) return;
    this.dragging = false;
    BdApi.Data.save(PLUGIN_NAME, "settings", this.settings);
  }

  updatePositionFromEvent(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    this.settings.posX = Math.round(Math.max(0, Math.min(100, x)) * 10) / 10;
    this.settings.posY = Math.round(Math.max(0, Math.min(100, y)) * 10) / 10;
  }

  resizeCanvas() {
    if (!this.canvas || !this.ctx || !this.hostEl) return;
    const rect = this.hostEl === document.body
      ? { width: window.innerWidth, height: window.innerHeight }
      : this.hostEl.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this._width = w;
    this._height = h;
  }

  cleanupAudio() {
    if (this.stream) {
      this.stream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} });
      this.stream = null;
    }
    if (this.audioCtx) {
      try { this.audioCtx.close(); } catch (_) {}
      this.audioCtx = null;
    }
    this.analyser = null;
    this.dataArray = null;
  }

  async initAudio() {
    this.cleanupAudio();
    if (!this.running) return;
    let stream = null;
    try {
      if (this.settings.source === "desktop") {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { mandatory: { chromeMediaSource: "desktop" } },
          video: { mandatory: { chromeMediaSource: "desktop", minWidth: 1, maxWidth: 1, minHeight: 1, maxHeight: 1, maxFrameRate: 1 } }
        });
        stream.getVideoTracks().forEach(track => track.stop());
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          video: false
        });
      }
    } catch (_) {
      BdApi.UI.showToast(
        this.settings.source === "desktop"
          ? "Не удалось захватить системный звук. Переключи на «Микрофон / Stereo Mix»."
          : "Нет доступа к микрофону/аудиоустройству.",
        { type: "warning", timeout: 5000 }
      );
      return;
    }
    if (!this.running || !stream.getAudioTracks().length) {
      stream.getTracks().forEach(t => t.stop());
      return;
    }
    this.stream = stream;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    const sourceNode = this.audioCtx.createMediaStreamSource(stream);
    this.analyser = this.audioCtx.createAnalyser();
    const targetFft = [256, 512, 1024].includes(Number(this.settings.fftSize)) ? Number(this.settings.fftSize) : 256;
    this.analyser.fftSize = targetFft;
    this.analyser.smoothingTimeConstant = this.settings.smoothing;
    sourceNode.connect(this.analyser);
    this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Uint8Array(this.analyser.fftSize);
    this.renderLoop();
  }

  getColorAt(t, ctx, gradientSpan) {
    const mode = this.settings.colorMode;
    const info = this.detectThemeAndEffects(false);
    if (mode === "rainbow" || (mode === "auto" && info.isRainbow)) {
      return `hsl(${(t * 360) % 360}, 100%, 55%)`;
    }
    if (mode === "theme") {
      return this._cachedAccent || (document.documentElement.classList.contains("theme-light") ? "#111111" : "#ffffff");
    }
    if (mode === "custom") {
      const grad = ctx.createLinearGradient(-gradientSpan, 0, gradientSpan, 0);
      grad.addColorStop(0, this.settings.customColor1);
      grad.addColorStop(1, this.settings.customColor2);
      return grad;
    }
    const palette = info.colors && info.colors.length ? info.colors : ["#ffffff"];
    if (palette.length === 1) return palette[0];
    if (info.animSpeed > 0) {
      const phase = ((Date.now() / 1000) / info.animSpeed) * (info.animDir || 1);
      if (info.animType === "rainbow") {
        const n = palette.length;
        const wrapped = ((phase % 1) + 1) % 1;
        if (info.isRainbow) return `hsl(${Math.round(wrapped * 360) % 360}, 100%, 55%)`;
        return palette[Math.floor(wrapped * n) % n];
      }
      const ang = phase * Math.PI * 2;
      const gx = Math.cos(ang) * gradientSpan;
      const gy = Math.sin(ang) * gradientSpan;
      const grad = ctx.createLinearGradient(-gx, -gy, gx, gy);
      palette.forEach((c, idx) => grad.addColorStop(idx / Math.max(1, palette.length - 1), c));
      return grad;
    }
    const grad = ctx.createLinearGradient(-gradientSpan, -gradientSpan * 0.5, gradientSpan, gradientSpan * 0.5);
    palette.forEach((c, idx) => grad.addColorStop(idx / Math.max(1, palette.length - 1), c));
    return grad;
  }

  renderLoop() {
    if (!this.running) return;
    if (document.hidden) {
      this._idleTimer = setTimeout(() => this.renderLoop(), 250);
      return;
    }
    const now = performance.now();
    if (now - (this._lastFrameAt || 0) < 33) {
      this.rafId = requestAnimationFrame(() => this.renderLoop());
      return;
    }
    this._lastFrameAt = now;
    if (!this.ctx || !this.analyser || !this.dataArray) {
      this.rafId = requestAnimationFrame(() => this.renderLoop());
      return;
    }
    this.analyser.getByteFrequencyData(this.dataArray);
    if ((this.settings.idleMode || "hide") === "hide") {
      let peak = 0;
      for (let i = 0; i < this.dataArray.length; i++) if (this.dataArray[i] > peak) peak = this.dataArray[i];
      if (peak > 1) {
        this._lastActiveAt = now;
        this._clearedOnIdle = false;
      } else if (now - (this._lastActiveAt || 0) > 800) {
        if (!this._clearedOnIdle) {
          this.ctx.clearRect(0, 0, this._width || window.innerWidth, this._height || window.innerHeight);
          this._clearedOnIdle = true;
        }
        this._idleTimer = setTimeout(() => this.renderLoop(), 120);
        return;
      }
    } else {
      this._clearedOnIdle = false;
    }
    this.rafId = requestAnimationFrame(() => this.renderLoop());

    const ctx = this.ctx;
    const w = this._width || window.innerWidth;
    const h = this._height || window.innerHeight;
    ctx.clearRect(0, 0, w, h);

    const cx = w * (Math.max(0, Math.min(100, Number(this.settings.posX) ?? 50)) / 100);
    const cy = h * (Math.max(0, Math.min(100, Number(this.settings.posY) ?? 50)) / 100);
    const radius = Number(this.settings.radius) || 90;
    const barCount = Math.max(16, Math.min(160, Number(this.settings.barCount) || 72));
    const maxBarHeight = Number(this.settings.maxBarHeight) || 65;
    const barWidth = Number(this.settings.barWidth) || 3.5;
    const sens = Number(this.settings.sensitivity) || 1.3;
    const glow = Number(this.settings.glow) || 0;
    const shape = this.settings.shape || "circle";
    const baseAngleRad = ((Number(this.settings.angle) || 0) * Math.PI) / 180;
    this.rotation += (Number(this.settings.spinSpeed) || 0) * 0.01;
    const mirrorMode = this.settings.mirrorMode || "half";
    const circleMode = this.settings.circleMode || "outward";
    const usableBins = Math.min(this.dataArray.length, 160);
    const info = this.detectThemeAndEffects(false);
    const softScale = (raw, power = 1.25) => {
      const x = Math.pow(raw, power) * sens;
      return x / (1 + x * 0.25);
    };
    const getBinIndex = (i, count) => {
      const denom = Math.max(1, count - 1);
      if (mirrorMode === "full" || mirrorMode === "reflected") return Math.floor((i / denom) * (usableBins - 1));
      if (mirrorMode === "reverse") return Math.floor(((count - 1 - i) / denom) * (usableBins - 1));
      if (mirrorMode === "dual" || mirrorMode === "quad" || mirrorMode === "kaleidoscope") {
        const sectors = mirrorMode === "dual" ? 2 : (mirrorMode === "quad" ? 4 : 6);
        const sectorSize = Math.max(1, count / sectors);
        const pos = i % sectorSize;
        const folded = pos <= sectorSize / 2 ? pos : sectorSize - pos;
        return Math.floor((folded / Math.max(1, sectorSize / 2)) * (usableBins - 1));
      }
      const half = Math.floor(count / 2);
      if (mirrorMode === "double") {
        const dist = Math.abs(i - (count - 1) / 2);
        return Math.floor((dist / Math.max(1, (count - 1) / 2)) * (usableBins - 1));
      }
      const mirroredIndex = i < half ? i : count - 1 - i;
      return Math.floor((mirroredIndex / Math.max(1, half)) * (usableBins - 1));
    };

    if (this.canvas) {
      const targetRender = info.isPixelated ? "pixelated" : "auto";
      if (this.canvas.style.imageRendering !== targetRender) this.canvas.style.imageRendering = targetRender;
    }
    ctx.imageSmoothingEnabled = !info.isPixelated;
    this._rgbFrameShift = (info.animType === "rainbow" && info.animSpeed > 0)
      ? (((((Date.now() / 1000) / info.animSpeed) * (info.animDir || 1)) % 1 + 1) % 1) * 360
      : 0;
    const perBarRainbow = this.settings.colorMode === "rainbow" || (this.settings.colorMode === "auto" && info.isRainbow);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(baseAngleRad + ((shape === "circle" || shape === "kaleido-ring") ? this.rotation : 0));
    ctx.lineCap = info.isPixelated ? "butt" : "round";
    ctx.lineWidth = barWidth;
    ctx.shadowBlur = glow > 0 ? glow : 0;
    ctx.shadowColor = this.settings.colorMode === "custom" ? this.settings.customColor1 : "#ffffff";

    const sharedStroke = perBarRainbow ? null : this.getColorAt(0, ctx, radius + maxBarHeight);

    if (shape === "circle") {
      if (!perBarRainbow) { ctx.strokeStyle = sharedStroke; ctx.beginPath(); }
      for (let i = 0; i < barCount; i++) {
        const value = softScale(this.dataArray[getBinIndex(i, barCount)] / 255, 1.25);
        const barLen = Math.max(3, value * maxBarHeight);
        const a = (i / barCount) * Math.PI * 2 - Math.PI / 2;
        const cos = Math.cos(a), sin = Math.sin(a);
        if (perBarRainbow) {
          ctx.strokeStyle = `hsl(${(((i / barCount) * 360) + (this._rgbFrameShift || 0)) % 360}, 100%, 55%)`;
          ctx.beginPath();
        }
        if (circleMode === "inward") {
          ctx.moveTo(cos * radius, sin * radius);
          ctx.lineTo(cos * Math.max(8, radius - barLen * 0.7), sin * Math.max(8, radius - barLen * 0.7));
        } else {
          ctx.moveTo(cos * radius, sin * radius);
          ctx.lineTo(cos * (radius + barLen), sin * (radius + barLen));
        }
        if (perBarRainbow) ctx.stroke();
      }
      if (!perBarRainbow) ctx.stroke();
    } else {
      const totalWidth = radius * 2.4;
      const step = totalWidth / barCount;
      const startX = -totalWidth / 2 + step / 2;
      const baseY = maxBarHeight * 0.5;
      if (!perBarRainbow) { ctx.strokeStyle = sharedStroke; ctx.beginPath(); }
      for (let i = 0; i < barCount; i++) {
        const value = softScale(this.dataArray[getBinIndex(i, barCount)] / 255, 1.25);
        const barLen = Math.max(3, value * maxBarHeight);
        const x = startX + i * step;
        if (perBarRainbow) {
          ctx.strokeStyle = `hsl(${(((i / barCount) * 360) + (this._rgbFrameShift || 0)) % 360}, 100%, 55%)`;
          ctx.beginPath();
        }
        ctx.moveTo(x, baseY);
        ctx.lineTo(x, baseY - barLen);
        if (perBarRainbow) ctx.stroke();
      }
      if (!perBarRainbow) ctx.stroke();
    }
    ctx.restore();
  }

  setDragMode(enabled) {
    this.dragMode = Boolean(enabled);
    this.dragging = false;
    if (this.canvas) this.canvas.classList.toggle("mc-viz-drag", this.dragMode);
    if (this._syncDragBtn) this._syncDragBtn();
  }

  saveSettings(remount = false) {
    BdApi.Data.save(PLUGIN_NAME, "settings", this.settings);
    if (this.analyser) this.analyser.smoothingTimeConstant = this.settings.smoothing;
    if (remount) this.mountCanvas();
    else if (this.canvas) this.canvas.style.opacity = String(this.settings.opacity);
  }

  getSettingsPanel() {
    const info = this.detectThemeAndEffects(true);
    const panel = document.createElement("div");
    panel.style.cssText = "display:flex;flex-direction:column;gap:10px;padding:12px;color:#fff;font-size:14px;";
    const status = document.createElement("div");
    status.textContent = `Обнаружено: ${info.modeLabel}`;
    panel.appendChild(status);
    return panel;
  }
};
