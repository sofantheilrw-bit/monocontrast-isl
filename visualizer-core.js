/**
 * @name MonoContrastVisualizer
 * @author Ⅱ
 * @description Аудио-визуализатор с перетаскиванием, формами, поворотом и авто-адаптацией под цвета и режимы 8.x темы MonoContrast ISL
 * @version 1.0.2
 */

const PLUGIN_NAME = "MonoContrastVisualizer";
const THEME_NAME = "MonoContrast ISL";

const DEFAULT_SETTINGS = {
  source: "desktop",      // "desktop" | "mic"
  layer: "auto",          // "auto" | "sidebar" | "chat" | "background" | "overlay"
  shape: "circle",        // "circle" | "bars" | "mirror" | "wave"
  colorMode: "auto",      // "auto" | "rainbow" | "theme" | "custom"
  customColor1: "#ff6ac1",
  customColor2: "#00e5ff",
  posX: 50,               // позиция по X в % (0..100)
  posY: 50,               // позиция по Y в % (0..100)
  angle: 0,               // статичный угол поворота (0..360°)
  spinSpeed: 0.1,         // авто-вращение для круга (0 = выкл)
  radius: 90,             // радиус круга / половина ширины линии (px)
  barCount: 72,           // количество полос
  maxBarHeight: 65,       // макс. высота полосы / амплитуда (px)
  barWidth: 3.5,          // толщина полосы / линии (px)
  sensitivity: 1.3,       // чувствительность
  smoothing: 0.78,        // плавность
  opacity: 0.65,          // прозрачность
  glow: 0,                // свечение (px, 0 = макс. FPS)
  emblem: "outline",      // "outline" | "fill" | "text" | "image" | "off"
  emblemText: "Ⅱ",        // свой текст для эмблемы
  emblemImage: "",        // dataURL круглого изображения (обрезается автоматически)
  mirrorMode: "half",     // "half" | "full" | "double" | "reverse" | "dual" | "quad" | "kaleidoscope" | "reflected"
  circleMode: "outward",  // "outward" | "inward" | "both" | "dual" | "solid"
  idleMode: "hide",       // "hide" (исчезать в тишине) | "stay" (оставаться всегда)
  syncSettings: true,     // полная синхронизация с MonoContrastSettings
  fftSize: 256            // 256 (эконом) | 512 (баланс) | 1024 (детальный)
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
    this.mountTimer = setInterval(() => {
      if (!this.running || document.hidden) return;
      if (!this.canvas || !document.body.contains(this.canvas) || this.resolveTarget().host !== this.hostEl) {
        this.mountCanvas();
      }
      if (!this._clearedOnIdle) {
        this.detectThemeAndEffects(false);
      }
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
    // Фильтруем чисто прозрачный или почти чёрный фон панели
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
    let pluginCfg = null;
    if (this.settings.syncSettings && typeof BdApi !== "undefined" && BdApi.Data) {
      if (force || !this._lastPluginLoadAt || now - this._lastPluginLoadAt > 5000) {
        this._cachedPluginCfg = BdApi.Data.load("MonoContrastSettings", "settings") || null;
        this._lastPluginLoadAt = now;
      }
      pluginCfg = this._cachedPluginCfg;
    }
    const pluginVars = (pluginCfg && pluginCfg.vars) ? pluginCfg.vars : {};
    const pluginEnabled = (pluginCfg && (pluginCfg.effects || pluginCfg.enabled)) ? (pluginCfg.effects || pluginCfg.enabled) : {};
    const isEffectAllowed = name => {
      if (!name.startsWith("--fx-")) return true;
      if (name.startsWith("--fx-8-10-")) return Boolean(pluginEnabled["8.10"] || document.getElementById("mc-settings-fx-8-10"));
      if (name.startsWith("--fx-rainbow-")) return Boolean(pluginEnabled["8.4"] || document.getElementById("mc-settings-fx-8-4"));
      if (name.startsWith("--fx-grad-shimmer") || name.startsWith("--fx-shimmer-")) return Boolean(pluginEnabled["8.3a"] || pluginEnabled["8.3b"] || document.getElementById("mc-settings-fx-8-3a") || document.getElementById("mc-settings-fx-8-3b"));
      if (name.startsWith("--fx-grad-static")) return Boolean(pluginEnabled["8.2a"] || pluginEnabled["8.2b"] || document.getElementById("mc-settings-fx-8-2a") || document.getElementById("mc-settings-fx-8-2b"));
      if (name.startsWith("--fx-neon-") || name.startsWith("--fx-console-") || name.startsWith("--fx-input-")) return Boolean(pluginEnabled["8.5"] || document.getElementById("mc-settings-fx-8-5"));
      if (name.startsWith("--fx-hover-")) return Boolean(pluginEnabled["8.7"] || document.getElementById("mc-settings-fx-8-7"));
      if (name.startsWith("--fx-bg-")) return Boolean(pluginEnabled["8.6"] || document.getElementById("mc-settings-fx-8-6"));
      return false;
    };
    const getVar = name => {
      if (!isEffectAllowed(name)) return "";
      const live = rootStyle.getPropertyValue(name).trim();
      if (live) return live;
      return pluginVars[name] ? String(pluginVars[name]).trim() : "";
    };
    const accent = getVar("--hc-accent") || "#ffffff";
    const borderVar = getVar("--border-color") || accent;
    const coreVer = getVar("--mc-core-version").replace(/^["']|["']$/g, "");
    this._cachedAccent = accent;
    this._cachedFont = getVar("--fx-8-10-font") || getVar("--hc-font-display") || '"Times New Roman", Georgia, serif';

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
        const rawRbSpeed = rootStyle.getPropertyValue("--fx-rainbow-speed").trim() || pluginVars["--fx-rainbow-speed"] || cs.animationDuration;
        const rawRbDir = rootStyle.getPropertyValue("--fx-rainbow-direction").trim() || pluginVars["--fx-rainbow-direction"] || cs.animationDirection || "";
        animSpeed = parseSec(rawRbSpeed, 8);
        animDir = String(rawRbDir).includes("reverse") ? -1 : 1;
        // v0.9.1: читаем кастомные цвета RGB-обводки 8.4 прямо с клиента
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
        const rawShSpeed = rootStyle.getPropertyValue("--fx-shimmer-speed").trim() || pluginVars["--fx-shimmer-speed"] || cs.animationDuration;
        const rawShDir = rootStyle.getPropertyValue("--fx-shimmer-direction").trim() || pluginVars["--fx-shimmer-direction"] || cs.animationDirection || "";
        animSpeed = parseSec(rawShSpeed, anim.includes("mc-shimmer-global") ? 8 : 6);
        animDir = String(rawShDir).includes("reverse") ? -1 : 1;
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
        const hoverBorder = getVar("--fx-hover-border");
        const fx810BorderColor = getVar("--fx-8-10-border-color");
        const fx810ShadowColor = getVar("--fx-8-10-shadow-color");
        const fx810Border = fx810BorderColor || getVar("--fx-8-10-border");
        const fx810Font = getVar("--fx-8-10-font");
        const fx810Render = getVar("--fx-8-10-img-render");
        const fx810Focus = getVar("--fx-8-10-input-focus");
        const fx810Active = Boolean(pluginEnabled["8.10"] || document.getElementById("mc-settings-fx-8-10"));

        if (fx810Active && (fx810Render === "pixelated" || fx810Font.includes("Press Start 2P"))) {
          colors = [fx810BorderColor || borderVar, (fx810ShadowColor && fx810ShadowColor !== "#000000") ? fx810ShadowColor : accent];
          isPixelated = true;
          modeLabel = "Режим 8.10 (8-bit / NES)";
        } else if (fx810Active && (fx810Border.includes("d8d8ff") || fx810Border.includes("216, 216, 255") || fx810Font.includes("Pixelify"))) {
          colors = [fx810BorderColor || "#d8d8ff", fx810ShadowColor || "#6e6eff"];
          modeLabel = "Режим 8.10 (16-bit / SNES)";
        } else if (fx810Active && (fx810Border.includes("7da1c4") || fx810Border.includes("125, 161, 196") || fx810Font.includes("Tektur"))) {
          colors = [fx810BorderColor || "#7da1c4", fx810ShadowColor || "#cfe4ff"];
          modeLabel = "Режим 8.10 (32-bit / PS1)";
        } else if (fx810Active && (fx810Focus === "#39ff7a" || fx810Border.includes("57, 255, 122") || fx810Font.includes("JetBrains Mono"))) {
          colors = [fx810Focus || fx810BorderColor || "#39ff7a", fx810ShadowColor || "#00d26a"];
          modeLabel = "Режим 8.10 (Консоль / терминал)";
        } else if (fx810Active && (fx810Focus === "#7aa2f7" || fx810Border.includes("122, 162, 247") || fx810Font.includes("Fira Code"))) {
          colors = [fx810Focus || fx810BorderColor || "#7aa2f7", fx810ShadowColor || "#bb9af7"];
          modeLabel = "Режим 8.10 (Редактор кода / IDE)";
        } else if (consolePrompt && consolePrompt !== "none") {
          colors = [inputColor || "#39ff7a", inputFocus || "#00d26a"];
          modeLabel = "Режим 8.5 (Консоль / терминал)";
        } else if (inputBg === "#0f111a" || getVar("--fx-input-border-left").includes("#7aa2f7")) {
          colors = [inputFocus || "#7aa2f7", inputColor || "#c0caf5"];
          modeLabel = "Режим 8.5 (Редактор кода / IDE)";
        } else if ((appBefore.animationName || "").includes("mc-bg-shift")) {
          animType = "bg";
          animSpeed = parseSec(rootStyle.getPropertyValue("--fx-bg-speed").trim() || pluginVars["--fx-bg-speed"] || appBefore.animationDuration, 22);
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

    // Убираем дубликат фона из первого linear-gradient(var(--panel-bg), var(--panel-bg))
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
      .mc-viz-host {
        position: relative !important;
        isolation: isolate !important;
      }
      .mc-viz-host > .mc-viz-fg {
        position: relative;
        z-index: 1;
      }
      .mc-viz-host > :not(#mc-audio-visualizer) {
        z-index: 1;
      }
      #mc-audio-visualizer {
        pointer-events: none !important;
        transition: outline 0.15s ease;
      }
      #mc-audio-visualizer.mc-viz-drag {
        pointer-events: auto !important;
        cursor: grab !important;
        z-index: 10000 !important;
        outline: 1.5px dashed rgba(255, 255, 255, 0.45) !important;
        background: rgba(0, 0, 0, 0.12) !important;
      }
      #mc-audio-visualizer.mc-viz-drag:active {
        cursor: grabbing !important;
      }
      `
    );
  }

  removeCanvas() {
    if (this.canvas) {
      this.canvas.removeEventListener("pointerdown", this._onPointerDown);
    }
    if (this._dragBanner && this._dragBanner.parentNode) {
      this._dragBanner.parentNode.removeChild(this._dragBanner);
    }
    this._dragBanner = null;
    if (this.hostEl) {
      this.hostEl.classList.remove("mc-viz-host");
      this.hostEl.querySelectorAll(":scope > .mc-viz-fg").forEach(el => el.classList.remove("mc-viz-fg"));
    }
    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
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
    const dpr = 1;
    const rect =
      this.hostEl === document.body
        ? { width: window.innerWidth, height: window.innerHeight }
        : this.hostEl.getBoundingClientRect();

    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));

    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._width = w;
    this._height = h;
  }

  cleanupAudio() {
    if (this.stream) {
      this.stream.getTracks().forEach(t => {
        try { t.stop(); } catch (_) {}
      });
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
          video: {
            mandatory: {
              chromeMediaSource: "desktop",
              minWidth: 1,
              maxWidth: 1,
              minHeight: 1,
              maxHeight: 1,
              maxFrameRate: 1
            }
          }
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

    if (!this.running) {
      stream.getTracks().forEach(t => t.stop());
      return;
    }

    if (!stream.getAudioTracks().length) {
      BdApi.UI.showToast("Аудиодорожка не найдена.", { type: "error" });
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

  _parseColorToRgb(str) {
    if (!str) return null;
    if (!this._rgbCache) this._rgbCache = new Map();
    const key = String(str).trim();
    if (this._rgbCache.has(key)) return this._rgbCache.get(key);
    let out = null;
    const hex = key.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      out = [r, g, b, a];
    } else {
      const rgb = key.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
      if (rgb) {
        out = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] !== undefined ? Number(rgb[4]) : 1];
      }
    }
    this._rgbCache.set(key, out);
    return out;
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
    // auto (полная синхронизация палитр, градиентов и скорости анимаций 8.1-8.10)
    const palette = info.colors && info.colors.length ? info.colors : ["#ffffff"];
    if (palette.length === 1) return palette[0];
    if (info.animSpeed > 0) {
      const nowMs = performance.now();
      const dt = Math.min(0.2, Math.max(0, (nowMs - (this._lastPhaseAt || nowMs)) / 1000));
      this._lastPhaseAt = nowMs;
      this._animPhase = (this._animPhase || 0) + (dt / info.animSpeed) * (info.animDir || 1);
      const phase = this._animPhase;
      if (info.animType === "rainbow") {
        // Плавная интерполяция RGB-палитры 8.4 без getComputedStyle в renderLoop (синхронно с mc-rainbow-border)
        const n = palette.length;
        const pos = (((phase % 1) + 1) % 1) * n;
        const i0 = Math.floor(pos) % n;
        const i1 = (i0 + 1) % n;
        const frac = pos - Math.floor(pos);
        const c0 = this._parseColorToRgb(palette[i0]);
        const c1 = this._parseColorToRgb(palette[i1]);
        if (c0 && c1) {
          const r = Math.round(c0[0] + (c1[0] - c0[0]) * frac);
          const g = Math.round(c0[1] + (c1[1] - c0[1]) * frac);
          const b = Math.round(c0[2] + (c1[2] - c0[2]) * frac);
          const a = c0[3] + (c1[3] - c0[3]) * frac;
          return a < 0.999 ? `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})` : `rgb(${r}, ${g}, ${b})`;
        }
        return palette[i0];
      }
      // Вращаем градиент в такт с переливом 8.3a/8.3b или живым фоном 8.6
      const ang = phase * Math.PI * 2;
      const gx = Math.cos(ang) * gradientSpan;
      const gy = Math.sin(ang) * gradientSpan;
      const grad = ctx.createLinearGradient(-gx, -gy, gx, gy);
      palette.forEach((c, idx) => {
        grad.addColorStop(idx / Math.max(1, palette.length - 1), c);
      });
      return grad;
    }
    const grad = ctx.createLinearGradient(-gradientSpan, -gradientSpan * 0.5, gradientSpan, gradientSpan * 0.5);
    palette.forEach((c, idx) => {
      grad.addColorStop(idx / Math.max(1, palette.length - 1), c);
    });
    return grad;
  }

  renderLoop() {
    if (!this.running) return;

    // Пауза при свёрнутом окне / скрытой вкладке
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

    // Автопауза в тишине (только если выбрано "hide")
    if ((this.settings.idleMode || "hide") === "hide") {
      let peak = 0;
      for (let i = 0; i < this.dataArray.length; i++) {
        if (this.dataArray[i] > peak) peak = this.dataArray[i];
      }
      if (peak > 1) {
        this._lastActiveAt = now;
        this._clearedOnIdle = false;
      } else if (now - (this._lastActiveAt || 0) > 800) {
        if (!this._clearedOnIdle) {
          const w0 = this._width || window.innerWidth;
          const h0 = this._height || window.innerHeight;
          this.ctx.clearRect(0, 0, w0, h0);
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
    const barCount = Math.max(16, Math.min(200, Number(this.settings.barCount) || 72));
    const maxBarHeight = Number(this.settings.maxBarHeight) || 65;
    const barWidth = Number(this.settings.barWidth) || 3.5;
    const sens = Number(this.settings.sensitivity) || 1.3;
    const glow = Number(this.settings.glow) || 0;
    const shape = this.settings.shape || "circle";

    const baseAngleRad = ((Number(this.settings.angle) || 0) * Math.PI) / 180;
    this.rotation += (Number(this.settings.spinSpeed) || 0) * 0.01;
    const mirrorMode = this.settings.mirrorMode || "half";
    const circleMode = this.settings.circleMode || "outward";
    const softScale = (raw, power = 1.25) => {
      const x = Math.pow(raw, power) * sens;
      return x / (1 + x * 0.25);
    };
    const isReflectedFloor = mirrorMode === "reflected";
    const getBinIndex = (i, count) => {
      const denom = Math.max(1, count - 1);
      if (mirrorMode === "full" || mirrorMode === "reflected") {
        return Math.floor((i / denom) * (usableBins - 1));
      }
      if (mirrorMode === "reverse") {
        return Math.floor(((count - 1 - i) / denom) * (usableBins - 1));
      }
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
      // "half": первая половина → зеркально дублируется во вторую
      const mirroredIndex = i < half ? i : count - 1 - i;
      return Math.floor((mirroredIndex / Math.max(1, half)) * (usableBins - 1));
    };

    const usableBins = Math.min(this.dataArray.length, 160);
    const info = this.detectThemeAndEffects(false);
    if (this.canvas) {
      const targetRender = info.isPixelated ? "pixelated" : "auto";
      if (this.canvas.style.imageRendering !== targetRender) {
        this.canvas.style.imageRendering = targetRender;
      }
    }
    ctx.imageSmoothingEnabled = !info.isPixelated;
    const perBarRainbow =
      this.settings.colorMode === "rainbow" || (this.settings.colorMode === "auto" && info.isRainbow);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(baseAngleRad + ((shape === "circle" || shape === "kaleido-ring") ? this.rotation : 0));
    ctx.lineCap = info.isPixelated ? "butt" : "round";
    ctx.lineWidth = barWidth;

    if (glow > 0) {
      ctx.shadowBlur = glow;
      ctx.shadowColor = this.settings.colorMode === "custom" ? this.settings.customColor1 : "#ffffff";
    } else {
      ctx.shadowBlur = 0;
    }

    const sharedStroke = perBarRainbow ? null : this.getColorAt(0, ctx, radius + maxBarHeight);

    if (shape === "circle") {
      if (circleMode === "solid") {
        const stroke = perBarRainbow ? `hsl(${(this.rotation * 120) % 360}, 100%, 55%)` : sharedStroke;
        ctx.beginPath();
        for (let i = 0; i <= barCount; i++) {
          const idx = i % barCount;
          const binIndex = getBinIndex(idx, barCount);
          const raw = this.dataArray[binIndex] / 255;
          const value = softScale(raw, 1.25);
          const r = radius + Math.max(2, value * maxBarHeight);
          const a = (idx / barCount) * Math.PI * 2 - Math.PI / 2;
          const x = Math.cos(a) * r;
          const y = Math.sin(a) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.globalAlpha = 0.2;
        ctx.fillStyle = stroke;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = stroke;
        ctx.stroke();
      } else {
        if (!perBarRainbow) {
          ctx.strokeStyle = sharedStroke;
          ctx.beginPath();
        }
        for (let i = 0; i < barCount; i++) {
          const binIndex = getBinIndex(i, barCount);
          const raw = this.dataArray[binIndex] / 255;
          const value = softScale(raw, 1.25);
          const barLen = Math.max(3, value * maxBarHeight);

          const a = (i / barCount) * Math.PI * 2 - Math.PI / 2;
          const cos = Math.cos(a);
          const sin = Math.sin(a);

          if (perBarRainbow) {
            ctx.strokeStyle = `hsl(${((i / barCount) * 360) % 360}, 100%, 55%)`;
            ctx.beginPath();
          }
          if (circleMode === "inward") {
            const innerR = Math.max(8, radius - barLen * 0.7);
            ctx.moveTo(cos * radius, sin * radius);
            ctx.lineTo(cos * innerR, sin * innerR);
          } else if (circleMode === "both") {
            const innerR = Math.max(6, radius - barLen * 0.45);
            ctx.moveTo(cos * innerR, sin * innerR);
            ctx.lineTo(cos * (radius + barLen * 0.75), sin * (radius + barLen * 0.75));
          } else if (circleMode === "dual") {
            ctx.moveTo(cos * radius, sin * radius);
            ctx.lineTo(cos * (radius + barLen), sin * (radius + barLen));
            const a2 = a + Math.PI / barCount;
            const cos2 = Math.cos(a2);
            const sin2 = Math.sin(a2);
            const innerR = Math.max(6, radius * 0.88 - barLen * 0.35);
            ctx.moveTo(cos2 * (radius * 0.88), sin2 * (radius * 0.88));
            ctx.lineTo(cos2 * innerR, sin2 * innerR);
          } else {
            ctx.moveTo(cos * radius, sin * radius);
            ctx.lineTo(cos * (radius + barLen), sin * (radius + barLen));
          }
          if (perBarRainbow) ctx.stroke();
        }
        if (!perBarRainbow) ctx.stroke();
      }

      // Эмблема внутри кругового эквалайзера (Ⅱ / свой текст / авто-круглое изображение)
      if (this.settings.emblem && this.settings.emblem !== "off" && radius >= 30) {
        ctx.save();
        ctx.rotate(-(baseAngleRad + this.rotation)); // держим ровно, не переворачивая
        const emblemStroke = perBarRainbow ? "#ffffff" : (sharedStroke || "#ffffff");
        const ringR = radius * 0.78;

        if (this.settings.emblem === "image" && this.settings.emblemImage) {
          if (this._emblemImgSrc !== this.settings.emblemImage) {
            this._emblemImgSrc = this.settings.emblemImage;
            const img = new Image();
            img.onload = () => { this._emblemImg = img; };
            img.src = this.settings.emblemImage;
          }
          if (this._emblemImg && this._emblemImg.complete && this._emblemImg.naturalWidth > 0) {
            const img = this._emblemImg;
            ctx.save();
            ctx.beginPath();
            ctx.arc(0, 0, ringR, 0, Math.PI * 2);
            ctx.clip();
            // Автоматический center-crop (cover) в идеальный круг
            const scale = Math.max((ringR * 2) / img.naturalWidth, (ringR * 2) / img.naturalHeight);
            const dw = img.naturalWidth * scale;
            const dh = img.naturalHeight * scale;
            ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
            ctx.restore();
          }
        }

        ctx.lineWidth = Math.max(1.2, Math.min(3, radius * 0.02));
        ctx.strokeStyle = emblemStroke;
        ctx.fillStyle = emblemStroke;
        ctx.beginPath();
        ctx.arc(0, 0, ringR, 0, Math.PI * 2);
        ctx.stroke();

        if (this.settings.emblem === "outline" || this.settings.emblem === "fill" || this.settings.emblem === "text") {
          const label = this.settings.emblem === "text" ? (String(this.settings.emblemText || "").trim() || "Ⅱ") : "Ⅱ";
          const charScale = label.length > 2 ? Math.max(0.32, 0.72 / (label.length * 0.5)) : 0.72;
          const fontSize = Math.round(radius * charScale);
          const syncedFont = (this.settings.syncSettings && this._cachedFont) || '"Times New Roman", Georgia, serif';
          ctx.font = `600 ${fontSize}px ${syncedFont}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          if (this.settings.emblem === "outline") {
            ctx.lineWidth = Math.max(1.2, Math.min(2.6, radius * 0.018));
            ctx.strokeText(label, 0, fontSize * 0.04);
          } else {
            ctx.fillText(label, 0, fontSize * 0.04);
          }
        }
        ctx.restore();
      }
    } else if (shape === "bars" || shape === "mirror") {
      const totalWidth = radius * 2.4;
      const step = totalWidth / barCount;
      const startX = -totalWidth / 2 + step / 2;
      const baseY = maxBarHeight * 0.5;
      if (!perBarRainbow) {
        ctx.strokeStyle = sharedStroke;
        ctx.beginPath();
      }
      for (let i = 0; i < barCount; i++) {
        const binIndex = getBinIndex(i, barCount);
        const raw = this.dataArray[binIndex] / 255;
        const value = softScale(raw, 1.25);
        const barLen = Math.max(3, value * maxBarHeight);
        const x = startX + i * step;

        if (perBarRainbow) {
          ctx.strokeStyle = `hsl(${((i / barCount) * 360) % 360}, 100%, 55%)`;
          ctx.beginPath();
        }
        if (shape === "bars") {
          ctx.moveTo(x, baseY);
          ctx.lineTo(x, baseY - barLen);
          if (isReflectedFloor && perBarRainbow) {
            ctx.stroke();
            ctx.globalAlpha = 0.35;
            ctx.beginPath();
            ctx.moveTo(x, baseY + 2);
            ctx.lineTo(x, baseY + 2 + barLen * 0.55);
            ctx.stroke();
            ctx.globalAlpha = 1;
            continue;
          }
        } else {
          ctx.moveTo(x, -barLen * 0.5);
          ctx.lineTo(x, barLen * 0.5);
        }
        if (perBarRainbow) ctx.stroke();
      }
      if (!perBarRainbow) {
        ctx.stroke();
        if (shape === "bars" && isReflectedFloor) {
          ctx.globalAlpha = 0.35;
          ctx.beginPath();
          for (let i = 0; i < barCount; i++) {
            const binIndex = getBinIndex(i, barCount);
            const raw = this.dataArray[binIndex] / 255;
            const barLen = Math.max(3, softScale(raw, 1.25) * maxBarHeight);
            const x = startX + i * step;
            ctx.moveTo(x, baseY + 2);
            ctx.lineTo(x, baseY + 2 + barLen * 0.55);
          }
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
    } else if (shape === "peak-bars") {
      if (!this._peaks || this._peaks.length !== barCount) {
        this._peaks = new Float32Array(barCount);
      }
      const totalWidth = radius * 2.4;
      const step = totalWidth / barCount;
      const startX = -totalWidth / 2 + step / 2;
      const baseY = maxBarHeight * 0.5;
      const capHalf = Math.max(1.5, Math.min(step * 0.38, barWidth * 0.7));
      for (let i = 0; i < barCount; i++) {
        const binIndex = getBinIndex(i, barCount);
        const raw = this.dataArray[binIndex] / 255;
        const value = softScale(raw, 1.25);
        const barLen = Math.max(3, value * maxBarHeight);
        if (barLen >= this._peaks[i]) {
          this._peaks[i] = barLen;
        } else {
          this._peaks[i] = Math.max(3, this._peaks[i] - maxBarHeight * 0.045);
        }
        const x = startX + i * step;
        const color = perBarRainbow ? `hsl(${((i / barCount) * 360) % 360}, 100%, 55%)` : sharedStroke;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(x, baseY);
        ctx.lineTo(x, baseY - barLen);
        ctx.stroke();
        // «Плавающая» верхушка пика (Peak Hold)
        const py = baseY - this._peaks[i] - Math.max(3, barWidth);
        ctx.beginPath();
        ctx.moveTo(x - capHalf, py);
        ctx.lineTo(x + capHalf, py);
        ctx.stroke();
      }
    } else if (shape === "led") {
      const totalWidth = radius * 2.4;
      const step = totalWidth / barCount;
      const startX = -totalWidth / 2 + step / 2;
      const segH = Math.max(3, Math.floor(barWidth * 1.2));
      const segGap = Math.max(2, Math.floor(segH * 0.55));
      const segPitch = segH + segGap;
      const maxSegs = Math.max(4, Math.floor(maxBarHeight / segPitch));
      const segW = Math.max(2, Math.min(step * 0.78, barWidth * 2.6));
      const baseY = maxBarHeight * 0.5;
      for (let i = 0; i < barCount; i++) {
        const binIndex = getBinIndex(i, barCount);
        const raw = this.dataArray[binIndex] / 255;
        const value = softScale(raw, 1.25);
        const activeSegs = Math.max(1, Math.round(value * maxSegs));
        const x = startX + i * step - segW / 2;
        ctx.fillStyle = perBarRainbow ? `hsl(${((i / barCount) * 360) % 360}, 100%, 55%)` : sharedStroke;
        for (let s = 0; s < activeSegs; s++) {
          ctx.fillRect(x, baseY - (s + 1) * segPitch + segGap, segW, segH);
        }
      }
    } else if (shape === "wave") {
      const totalWidth = radius * 2.4;
      const step = totalWidth / Math.max(1, barCount - 1);
      const startX = -totalWidth / 2;
      ctx.strokeStyle = perBarRainbow ? `hsl(${(this.rotation * 120) % 360}, 100%, 55%)` : sharedStroke;
      ctx.beginPath();
      for (let i = 0; i < barCount; i++) {
        const binIndex = getBinIndex(i, barCount);
        const raw = this.dataArray[binIndex] / 255;
        const value = softScale(raw, 1.2);
        const dir = i % 2 === 0 ? -1 : 1;
        const x = startX + i * step;
        const y = dir * value * maxBarHeight * 0.6;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else if (shape === "oscilloscope") {
      if (!this.timeData || this.timeData.length !== this.analyser.fftSize) {
        this.timeData = new Uint8Array(this.analyser.fftSize);
      }
      this.analyser.getByteTimeDomainData(this.timeData);
      const totalWidth = radius * 2.4;
      const len = this.timeData.length;
      const step = totalWidth / Math.max(1, len - 1);
      const startX = -totalWidth / 2;
      ctx.strokeStyle = perBarRainbow ? `hsl(${(this.rotation * 120) % 360}, 100%, 55%)` : sharedStroke;
      ctx.beginPath();
      for (let i = 0; i < len; i++) {
        const norm = (this.timeData[i] - 128) / 128;
        const ampX = norm * sens * 1.35; const amp = ampX / (1 + Math.abs(ampX) * 0.3);
        const x = startX + i * step;
        const y = amp * maxBarHeight * 0.65;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else if (shape === "barcode") {
      const totalWidth = radius * 2.4;
      const step = totalWidth / barCount;
      const startX = -totalWidth / 2 + step / 2;
      const h = maxBarHeight * 0.9;
      for (let i = 0; i < barCount; i++) {
        const binIndex = getBinIndex(i, barCount);
        const raw = this.dataArray[binIndex] / 255;
        const value = Math.tanh(Math.pow(raw, 1.2) * sens * 1.25);
        const x = startX + i * step;
        ctx.strokeStyle = perBarRainbow ? `hsl(${((i / barCount) * 360) % 360}, 100%, 55%)` : sharedStroke;
        ctx.lineWidth = Math.max(0.8, step * (0.12 + value * 0.72));
        ctx.globalAlpha = 0.2 + value * 0.8;
        ctx.beginPath();
        ctx.moveTo(x, -h / 2);
        ctx.lineTo(x, h / 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.lineWidth = barWidth;
    } else if (shape === "spectrum") {
      const totalWidth = radius * 2.4;
      const step = totalWidth / Math.max(1, barCount - 1);
      const startX = -totalWidth / 2;
      const baseY = maxBarHeight * 0.5;
      const stroke = perBarRainbow ? `hsl(${(this.rotation * 120) % 360}, 100%, 55%)` : sharedStroke;
      ctx.beginPath();
      ctx.moveTo(startX, baseY);
      for (let i = 0; i < barCount; i++) {
        const binIndex = getBinIndex(i, barCount);
        const raw = this.dataArray[binIndex] / 255;
        const value = softScale(raw, 1.25);
        const x = startX + i * step;
        const y = baseY - Math.max(2, value * maxBarHeight);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(startX + totalWidth, baseY);
      ctx.closePath();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = stroke;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = stroke;
      ctx.beginPath();
      for (let i = 0; i < barCount; i++) {
        const binIndex = getBinIndex(i, barCount);
        const raw = this.dataArray[binIndex] / 255;
        const value = softScale(raw, 1.25);
        const x = startX + i * step;
        const y = baseY - Math.max(2, value * maxBarHeight);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else if (shape === "ring-pulse") {
      const bandAvg = (from, to) => {
        let sum = 0;
        const end = Math.min(usableBins, to);
        const n = Math.max(1, end - from);
        for (let i = from; i < end; i++) sum += this.dataArray[i];
        return softScale(sum / n / 255, 1.0);
      };
      const bass = bandAvg(0, Math.floor(usableBins * 0.14));
      const mid = bandAvg(Math.floor(usableBins * 0.14), Math.floor(usableBins * 0.45));
      const high = bandAvg(Math.floor(usableBins * 0.45), usableBins);
      const bands = [
        { r: radius * 0.45 + bass * maxBarHeight * 0.9, w: barWidth * 1.35, a: 0.95 },
        { r: radius * 0.72 + mid * maxBarHeight * 0.7, w: barWidth, a: 0.7 },
        { r: radius + high * maxBarHeight * 0.55, w: Math.max(1.2, barWidth * 0.7), a: 0.45 }
      ];
      const stroke = perBarRainbow ? `hsl(${(this.rotation * 120) % 360}, 100%, 55%)` : sharedStroke;
      bands.forEach((b, idx) => {
        ctx.strokeStyle = perBarRainbow ? `hsl(${(this.rotation * 120 + idx * 90) % 360}, 100%, 55%)` : stroke;
        ctx.lineWidth = b.w;
        ctx.globalAlpha = b.a;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(4, b.r), 0, Math.PI * 2);
        ctx.stroke();
      });
      ctx.globalAlpha = 1;
    } else if (shape === "kaleido-ring") {
      const folds = mirrorMode === "dual" ? 2 : (mirrorMode === "quad" ? 4 : (mirrorMode === "kaleidoscope" ? 6 : 8));
      const count = Math.max(8, Math.floor(barCount / folds));
      const stroke = perBarRainbow ? `hsl(${(this.rotation * 120) % 360}, 100%, 55%)` : sharedStroke;
      if (!perBarRainbow) {
        ctx.strokeStyle = stroke;
        ctx.beginPath();
      }
      for (let f = 0; f < folds; f++) {
        const baseA = (f / folds) * Math.PI * 2;
        const sector = (Math.PI * 2) / folds;
        for (let i = 0; i < count; i++) {
          const binIndex = Math.floor((i / Math.max(1, count - 1)) * (usableBins - 1));
          const raw = this.dataArray[binIndex] / 255;
          const value = softScale(raw, 1.25);
          const barLen = Math.max(4, value * maxBarHeight);
          const offset = (i / Math.max(1, count)) * (sector * 0.45);
          if (perBarRainbow) {
            ctx.strokeStyle = `hsl(${((f * 360) / folds + i * 6) % 360}, 100%, 55%)`;
            ctx.beginPath();
          }
          for (const dir of [-1, 1]) {
            const a = baseA + dir * offset;
            const c = Math.cos(a);
            const s = Math.sin(a);
            ctx.moveTo(c * radius * 0.55, s * radius * 0.55);
            ctx.lineTo(c * (radius * 0.55 + barLen), s * (radius * 0.55 + barLen));
          }
          if (perBarRainbow) ctx.stroke();
        }
      }
      if (!perBarRainbow) ctx.stroke();
    }

    ctx.restore();
  }

  setDragMode(enabled) {
    this.dragMode = Boolean(enabled);
    this.dragging = false;
    if (this.canvas) {
      this.canvas.classList.toggle("mc-viz-drag", this.dragMode);
    }
    if (this._dragBanner && this._dragBanner.parentNode) {
      this._dragBanner.parentNode.removeChild(this._dragBanner);
      this._dragBanner = null;
    }
    if (this.dragMode) {
      const banner = document.createElement("div");
      banner.style.cssText = "position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:10001;display:flex;align-items:center;gap:10px;padding:8px 14px;border-radius:999px;background:rgba(10,10,10,0.92);border:1.5px solid #39ff7a;color:#fff;font-size:13px;font-family:sans-serif;box-shadow:0 4px 18px rgba(0,0,0,0.5);";
      const txt = document.createElement("span");
      txt.textContent = "Перетащи визуализатор (Esc / ПКМ — выход)";
      const done = document.createElement("button");
      done.textContent = "Готово";
      done.style.cssText = "padding:4px 10px;border-radius:999px;border:none;background:#39ff7a;color:#000;font-weight:600;cursor:pointer;";
      done.onclick = () => this.setDragMode(false);
      banner.appendChild(txt);
      banner.appendChild(done);
      document.body.appendChild(banner);
      this._dragBanner = banner;
    }
    if (this._syncDragBtn) this._syncDragBtn();
  }

  saveSettings(remount = false) {
    BdApi.Data.save(PLUGIN_NAME, "settings", this.settings);
    if (this.analyser) {
      this.analyser.smoothingTimeConstant = this.settings.smoothing;
    }
    if (remount) {
      this.mountCanvas();
    } else if (this.canvas) {
      this.canvas.style.opacity = String(this.settings.opacity);
      this.canvas.classList.toggle("mc-viz-drag", Boolean(this.dragMode));
    }
  }

  getSettingsPanel() {
    const info = this.detectThemeAndEffects(true);
    const panel = document.createElement("div");
    panel.style.cssText = "display:flex;flex-direction:column;gap:12px;padding:12px;color:#fff;font-size:14px;";

    const status = document.createElement("div");
    status.style.cssText = "padding:8px 10px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);font-size:12px;color:#d4d4d4;";
    status.textContent = `Обнаружено: ${info.modeLabel}`;
    panel.appendChild(status);

    const makeRow = (labelText, controlEl) => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;";
      const label = document.createElement("label");
      label.textContent = labelText;
      label.style.cssText = "flex:1;color:#d4d4d4;";
      row.appendChild(label);
      row.appendChild(controlEl);
      return row;
    };

    const makeSelect = (key, options, { reinit = false, remount = false } = {}) => {
      const sel = document.createElement("select");
      sel.style.cssText = "background:#101010;color:#fff;border:1px solid rgba(255,255,255,0.25);border-radius:6px;padding:4px 8px;";
      for (const [val, text] of options) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = text;
        if (this.settings[key] === val) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.onchange = () => {
        this.settings[key] = sel.value;
        this.saveSettings(remount);
        if (reinit) this.initAudio();
      };
      return sel;
    };

    const makeRange = (key, min, max, step) => {
      const wrap = document.createElement("div");
      wrap.style.cssText = "display:flex;align-items:center;gap:8px;";

      const slider = document.createElement("input");
      slider.type = "range";
      slider.min = min;
      slider.max = max;
      slider.step = step;
      slider.value = this.settings[key];

      const numInput = document.createElement("input");
      numInput.type = "number";
      numInput.min = min;
      numInput.max = max;
      numInput.step = step;
      numInput.value = this.settings[key];
      numInput.style.cssText = "width:62px;padding:3px 6px;border-radius:6px;border:1px solid rgba(255,255,255,0.25);background:#101010;color:#fff;font-family:monospace;font-size:13px;text-align:right;";

      const applyVal = (raw, clamp = false) => {
        let v = parseFloat(String(raw).replace(",", "."));
        if (Number.isNaN(v)) return;
        if (clamp) {
          v = Math.max(min, Math.min(max, v));
          numInput.value = String(v);
        }
        this.settings[key] = v;
        slider.value = String(Math.max(min, Math.min(max, v)));
        this.saveSettings(false);
      };

      slider.oninput = () => {
        const v = Number(slider.value);
        this.settings[key] = v;
        numInput.value = String(v);
        this.saveSettings(false);
      };

      numInput.oninput = () => applyVal(numInput.value, false);
      numInput.onchange = () => applyVal(numInput.value, true);
      numInput.onkeydown = e => {
        if (e.key === "Enter") {
          applyVal(numInput.value, true);
          numInput.blur();
        }
      };

      wrap.appendChild(slider);
      wrap.appendChild(numInput);
      return wrap;
    };

    const makeColor = key => {
      const input = document.createElement("input");
      input.type = "color";
      input.value = this.settings[key];
      input.style.cssText = "width:42px;height:26px;background:none;border:none;cursor:pointer;";
      input.oninput = () => {
        this.settings[key] = input.value;
        this.saveSettings(false);
      };
      return input;
    };

    const dragBtn = document.createElement("button");
    this._syncDragBtn = () => {
      dragBtn.textContent = this.dragMode ? "Выключить перетаскивание" : "Включить перетаскивание мышкой";
      dragBtn.style.cssText = this.dragMode
        ? "padding:6px 12px;border-radius:6px;border:1px solid #39ff7a;background:rgba(57,255,122,0.18);color:#fff;cursor:pointer;"
        : "padding:6px 12px;border-radius:6px;border:1px solid rgba(255,255,255,0.28);background:#181818;color:#fff;cursor:pointer;";
    };
    this._syncDragBtn();
    dragBtn.onclick = () => this.setDragMode(!this.dragMode);
    panel.appendChild(makeRow("Перемещение по экрану", dragBtn));

    panel.appendChild(makeRow("Источник звука", makeSelect("source", [
      ["desktop", "Системный звук (Windows)"],
      ["mic", "Микрофон / Stereo Mix / VB-Cable"]
    ], { reinit: true })));

    panel.appendChild(makeRow("В тишине", makeSelect("idleMode", [
      ["hide", "Исчезать при отсутствии музыки"],
      ["stay", "Оставаться всегда (больше нагрузка)"]
    ])));

    panel.appendChild(makeRow("Детализация частот (FFT)", makeSelect("fftSize", [
      ["256", "256 (эконом CPU)"],
      ["512", "512 (баланс)"],
      ["1024", "1024 (макс. детализация)"]
    ], { reinit: true })));

    const syncToggle = document.createElement("input");
    syncToggle.type = "checkbox";
    syncToggle.checked = this.settings.syncSettings !== false;
    syncToggle.onchange = () => {
      this.settings.syncSettings = syncToggle.checked;
      this.saveSettings(false);
      this.detectThemeAndEffects(true);
    };
    panel.appendChild(makeRow("Синхронизация с MonoContrastSettings", syncToggle));

    panel.appendChild(makeRow("Слой размещения", makeSelect("layer", [
      ["auto", "Авто (панель каналов с MonoContrast ISL)"],
      ["guilds", "Фон панели серверов"],
      ["sidebar", "Фон панели каналов / ЛС"],
      ["panels", "Фон панели управления"],
      ["header", "Фон шапки канала / страницы"],
      ["chat", "Фон чата"],
      ["members", "Фон панели участников / профиля"],
      ["background", "За всеми островами"],
      ["overlay", "Поверх всего окна"]
    ], { remount: true })));

    panel.appendChild(makeRow("Форма", makeSelect("shape", [
      ["circle", "Круговой (эквалайзер)"],
      ["bars", "Столбики (линия)"],
      ["mirror", "Зеркальные полосы"],
      ["peak-bars", "Столбики с пиками (Peak Hold)"],
      ["led", "Сегментные столбики (LED)"],
      ["barcode", "Штрих-код (Barcode)"],
      ["wave", "Волна (линия)"],
      ["oscilloscope", "Осциллограф"],
      ["spectrum", "Спектр (с заливкой)"],
      ["ring-pulse", "Пульсирующие кольца (бас/средние/высокие)"],
      ["kaleido-ring", "Калейдоскоп (лучи)"]
    ])));

    panel.appendChild(makeRow("Режим круга", makeSelect("circleMode", [
      ["outward", "Наружу (стандартный)"],
      ["inward", "Внутрь (к центру)"],
      ["both", "В обе стороны (внутрь + наружу)"],
      ["dual", "Двойное кольцо"],
      ["solid", "Сплошное кольцо (заливка)"]
    ])));

    panel.appendChild(makeRow("Зеркальность (полосы/круг)", makeSelect("mirrorMode", [
      ["half", "Горизонтальная (половина → зеркало)"],
      ["full", "Без зеркала (полный спектр)"],
      ["double", "От центра к краям (басы в центре)"],
      ["reverse", "Обратный порядок"],
      ["dual", "Двойной (2 зеркальных сектора)"],
      ["quad", "Квадро (4 зеркальных сектора)"],
      ["kaleidoscope", "Калейдоскоп (6 секторов)"],
      ["reflected", "Отражение пола (вверх + вниз)"]
    ])));

    const emblemSelect = makeSelect("emblem", [
      ["outline", "Обводка (контур)"],
      ["fill", "Заливка"],
      ["text", "Свой текст"],
      ["image", "Своё изображение (круглое)"],
      ["off", "Выключена"]
    ]);
    panel.appendChild(makeRow("Эмблема (в круге)", emblemSelect));

    const emblemTextInput = document.createElement("input");
    emblemTextInput.type = "text";
    emblemTextInput.maxLength = 12;
    emblemTextInput.placeholder = "Например: Ⅱ или ник";
    emblemTextInput.value = this.settings.emblemText || "Ⅱ";
    emblemTextInput.style.cssText = "width:160px;background:#101010;color:#fff;border:1px solid rgba(255,255,255,0.25);border-radius:6px;padding:4px 8px;";
    emblemTextInput.oninput = () => {
      this.settings.emblemText = emblemTextInput.value;
      this.saveSettings(false);
    };
    const emblemTextRow = makeRow("Текст эмблемы", emblemTextInput);
    panel.appendChild(emblemTextRow);

    const imgWrap = document.createElement("div");
    imgWrap.style.cssText = "display:flex;align-items:center;gap:6px;flex-wrap:wrap;";
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    fileInput.style.cssText = "max-width:190px;color:#d4d4d4;font-size:11px;";
    fileInput.onchange = () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = ev => {
        const tmp = new Image();
        tmp.onload = () => {
          // Ужимаем до 256x256, чтобы не раздувать конфиг BetterDiscord
          const maxSide = 256;
          const s = Math.min(1, maxSide / Math.max(tmp.naturalWidth, tmp.naturalHeight));
          const cw = Math.max(1, Math.round(tmp.naturalWidth * s));
          const ch = Math.max(1, Math.round(tmp.naturalHeight * s));
          const off = document.createElement("canvas");
          off.width = cw;
          off.height = ch;
          off.getContext("2d").drawImage(tmp, 0, 0, cw, ch);
          this.settings.emblemImage = off.toDataURL("image/png");
          this._emblemImg = null;
          this._emblemImgSrc = "";
          this.saveSettings(false);
          BdApi.UI.showToast("Изображение загружено (обрежется в круг автоматически)", { type: "success", timeout: 2500 });
        };
        tmp.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    };
    const clearImgBtn = document.createElement("button");
    clearImgBtn.textContent = "Убрать";
    clearImgBtn.style.cssText = "padding:4px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.25);background:#1b1b1b;color:#fff;cursor:pointer;font-size:11px;";
    clearImgBtn.onclick = () => {
      this.settings.emblemImage = "";
      this._emblemImg = null;
      this._emblemImgSrc = "";
      fileInput.value = "";
      this.saveSettings(false);
    };
    imgWrap.appendChild(fileInput);
    imgWrap.appendChild(clearImgBtn);
    const emblemImgRow = makeRow("Изображение (авто-круг)", imgWrap);
    panel.appendChild(emblemImgRow);

    const syncEmblemRows = () => {
      emblemTextRow.style.display = this.settings.emblem === "text" ? "flex" : "none";
      emblemImgRow.style.display = this.settings.emblem === "image" ? "flex" : "none";
    };
    syncEmblemRows();
    const prevEmblemChange = emblemSelect.onchange;
    emblemSelect.onchange = e => {
      if (prevEmblemChange) prevEmblemChange(e);
      syncEmblemRows();
    };

    panel.appendChild(makeRow("Палитра", makeSelect("colorMode", [
      ["auto", "Авто (под тему и режимы 8.x)"],
      ["rainbow", "Радуга"],
      ["theme", "Акцент темы (--hc-accent)"],
      ["custom", "Свой градиент (ниже)"]
    ])));

    panel.appendChild(makeRow("Свой цвет 1", makeColor("customColor1")));
    panel.appendChild(makeRow("Свой цвет 2", makeColor("customColor2")));

    panel.appendChild(makeRow("Позиция X (%)", makeRange("posX", 0, 100, 0.5)));
    panel.appendChild(makeRow("Позиция Y (%)", makeRange("posY", 0, 100, 0.5)));
    panel.appendChild(makeRow("Угол поворота (°)", makeRange("angle", 0, 360, 1)));
    panel.appendChild(makeRow("Авто-вращение (круг)", makeRange("spinSpeed", -1, 1, 0.05)));
    panel.appendChild(makeRow("Размер / радиус (px)", makeRange("radius", 25, 600, 5)));
    panel.appendChild(makeRow("Количество полос", makeRange("barCount", 16, 200, 4)));
    panel.appendChild(makeRow("Высота полос (px)", makeRange("maxBarHeight", 20, 300, 5)));
    panel.appendChild(makeRow("Толщина (px)", makeRange("barWidth", 1.5, 8, 0.5)));
    panel.appendChild(makeRow("Чувствительность", makeRange("sensitivity", 0.5, 5.0, 0.05)));
    panel.appendChild(makeRow("Плавность", makeRange("smoothing", 0.1, 0.95, 0.02)));
    panel.appendChild(makeRow("Прозрачность", makeRange("opacity", 0.1, 1.0, 0.05)));
    panel.appendChild(makeRow("Свечение (px, 0 = макс. FPS)", makeRange("glow", 0, 24, 1)));

    return panel;
  }
};
