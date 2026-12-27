import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  SESSION_COOKIE_NAME,
  buildClearCookieHeader,
  buildSessionCookieHeader,
  computeEnvDigest,
  createLoginRateLimiter,
  createSessionToken,
  getPrimaryUsername,
  hashPassword,
  isHttpsRequest,
  parseCookies,
  verifyAdminCredentials,
  verifySessionToken,
} from './auth.js';
import { LiveHostAI } from './ai.js';
import { DefaultVoiceManager } from './defaultVoices.js';
import { loadFaqCards } from './faqCards.js';
import {
  buildDynamicWelcomeHook,
  buildVisitorJoinGreeting,
  formatSpokenViewerName,
} from './greetings.js';
import { sanitizeCommentForStage, sanitizeReplyForTikTokLive } from './safety.js';
import { TikTokLiveBridge } from './tiktokBridge.js';
import { KontenPromoManager } from './kontenSync.js';
import { buildThemePitch, buildBattleMatchupPitch } from './themePitch.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const AUDIO_DIR = path.join(PUBLIC_DIR, 'audio');
const WALLPAPERS_DIR = path.join(PUBLIC_DIR, 'wallpapers');
const BGM_DIR = path.join(PUBLIC_DIR, 'bgm');
const DEFAULT_AUDIO_DIR = path.join(AUDIO_DIR, 'defaults');
const CATALOG_PATH = path.join(ROOT_DIR, 'catalog.json');
const FAQ_MD_PATH = path.join(ROOT_DIR, 'faq-popups.md');
const RUNTIME_STATE_PATH = path.join(ROOT_DIR, 'runtime-state.json');

const PORT = Number(process.env.PORT || 3456);
const DEMO_COOLDOWN_MS = Number(process.env.DEMO_COOLDOWN_SECONDS || 10) * 1000;
const USE_GEMINI_TTS = String(process.env.USE_GEMINI_TTS || 'false').toLowerCase() === 'true';
const ALLOW_BROWSER_TTS = String(process.env.ALLOW_BROWSER_TTS || 'false').toLowerCase() === 'true';
const TOKEN_SAVER_MODE = String(process.env.TOKEN_SAVER_MODE || 'true').toLowerCase() !== 'false';
const PERSONAL_GREET_TTS = String(process.env.PERSONAL_GREET_TTS || 'false').toLowerCase() === 'true';
const IDLE_SPEECH_INTERVAL_SECONDS = Math.max(6, Math.min(60, Number(process.env.IDLE_SPEECH_INTERVAL_SECONDS || 10)));
const DEMO_BASE_URL = (process.env.DEMO_BASE_URL || '').trim().replace(/\/+$/, '');
const DEMO_UPSTREAMS = Array.from(
  new Set([
    DEMO_BASE_URL,
    'https://app.siapp.in',
    'http://app.siapp.in.test',
  ].filter(Boolean)),
);
const SELLING_CHANNEL = (process.env.SELLING_CHANNEL || 'bio').trim().toLowerCase();
const TIKTOK_SAFE_MODE = String(process.env.TIKTOK_SAFE_MODE || 'true').toLowerCase() !== 'false';
const TIKTOK_USERNAME = (process.env.TIKTOK_USERNAME || '').trim();
const TIKTOK_JOIN_GREET_COOLDOWN_MS = 9000;
const TIKTOK_VIEWER_TIMEOUT_MS = 45000;
const SIM_VIEWER_TIMEOUT_MS = 90000;

function appendMuteParams(rawUrl, { relativePath = false } = {}) {
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    if (!parsed.searchParams.has('mute')) parsed.searchParams.set('mute', '1');
    if (!parsed.searchParams.has('muted')) parsed.searchParams.set('muted', '1');
    if (!parsed.searchParams.has('autoplay')) parsed.searchParams.set('autoplay', '0');
    return relativePath ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString();
  } catch {
    return rawUrl;
  }
}

function resolveDemoTheme(theme) {
  if (!theme) return theme;
  if (DEMO_UPSTREAMS.length > 0) {
    return {
      ...theme,
      demo_url: appendMuteParams(theme.demo_url, { relativePath: true }),
    };
  }
  return {
    ...theme,
    demo_url: appendMuteParams(theme.demo_url),
  };
}

function getResolvedCatalog() {
  return ai.getCatalog().map(resolveDemoTheme);
}

const ai = new LiveHostAI({
  apiKey: (process.env.GEMINI_API_KEY || '').trim(),
  textModel: process.env.GEMINI_TEXT_MODEL || 'gemini-3.1-flash-lite',
  ttsModel: process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
  ttsVoice: process.env.GEMINI_TTS_VOICE || 'Kore',
  brandName: process.env.BRAND_NAME || 'Siapp.in Undangan Digital',
  sellingChannel: SELLING_CHANNEL,
  safeMode: TIKTOK_SAFE_MODE,
  orderCta: process.env.ORDER_CTA || (SELLING_CHANNEL === 'tiktok_shop'
    ? 'Langsung checkout lewat keranjang kuning di bawah ya kak.'
    : 'Cek tautan di profil akun kami ya kak.'),
  audioDir: AUDIO_DIR,
  catalogPath: CATALOG_PATH,
  faqMdPath: FAQ_MD_PATH,
});

const defaultVoices = new DefaultVoiceManager({
  defaultsDir: DEFAULT_AUDIO_DIR,
  sellingChannel: SELLING_CHANNEL,
  safeMode: TIKTOK_SAFE_MODE,
  ttsVoice: ai.ttsVoice,
});

const kontenSync = new KontenPromoManager({
  apiUrl: process.env.KONTEN_API_URL || 'https://konten.siapp.in/api.php?action=list',
  baseUrl: process.env.KONTEN_BASE_URL || 'https://konten.siapp.in',
});

const SERVER_BOOT_ID = Date.now().toString(36);
const ADMIN_AUTH_ENABLED = String(process.env.ADMIN_AUTH_ENABLED || 'true').toLowerCase() !== 'false';
const ADMIN_ENV_USERNAME = (process.env.ADMIN_USERNAME || 'akromadabi@gmail.com,akromadabi').trim() || 'akromadabi@gmail.com,akromadabi';
const ADMIN_ENV_PASSWORD = (process.env.ADMIN_PASSWORD || 'akromadabi').trim() || 'akromadabi';
const loginRateLimiter = createLoginRateLimiter({ maxAttempts: 5, blockMs: 60_000 });
let runtimeSessionSecret = (process.env.ADMIN_SESSION_SECRET || '').trim();
let adminAuthOverride = null;

function getEffectiveAdminUsername() {
  const envDigest = computeEnvDigest(ADMIN_ENV_USERNAME, ADMIN_ENV_PASSWORD);
  if (adminAuthOverride && adminAuthOverride.envDigest === envDigest && adminAuthOverride.username) {
    return getPrimaryUsername(adminAuthOverride.username);
  }
  return getPrimaryUsername(ADMIN_ENV_USERNAME);
}

function getAdminSession(req) {
  if (!ADMIN_AUTH_ENABLED) {
    return { username: getEffectiveAdminUsername(), bypass: true };
  }
  const cookies = parseCookies(req.headers?.cookie || '');
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token || !runtimeSessionSecret) return null;
  return verifySessionToken(token, runtimeSessionSecret);
}

function requireAdminApi(req, res, next) {
  if (!ADMIN_AUTH_ENABLED) return next();
  if (
    req.path === '/auth/login' ||
    req.path === '/auth/logout' ||
    req.path === '/auth/me' ||
    (req.path === '/welcome-hook' && req.method === 'GET')
  ) {
    return next();
  }
  if (getAdminSession(req)) {
    return next();
  }
  return res.status(401).json({
    error: 'Sesi admin berakhir atau belum login.',
    code: 'UNAUTHORIZED',
  });
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));
app.get(['/admin.html', '/login.html'], (req, res) => {
  return res.redirect(req.path === '/login.html' ? '/login' : '/admin');
});
app.use('/api', requireAdminApi);
app.use(
  express.static(PUBLIC_DIR, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
    },
  }),
);
// Serve local Three.js build so OBS Browser Source doesn't depend on external CDNs
app.use('/vendor/three', express.static(path.join(ROOT_DIR, 'node_modules', 'three', 'build')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const INITIAL_AVATARS = [
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#38bdf8"/><circle cx="32" cy="24" r="11" fill="#fff"/><path d="M14 54c3-11 12-16 18-16s15 5 18 16" fill="#fff"/></svg>'),
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#f472b6"/><circle cx="32" cy="24" r="11" fill="#fff"/><path d="M14 54c3-11 12-16 18-16s15 5 18 16" fill="#fff"/></svg>'),
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#f59e0b"/><circle cx="32" cy="24" r="11" fill="#fff"/><path d="M14 54c3-11 12-16 18-16s15 5 18 16" fill="#fff"/></svg>'),
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#34d399"/><circle cx="32" cy="24" r="11" fill="#fff"/><path d="M14 54c3-11 12-16 18-16s15 5 18 16" fill="#fff"/></svg>'),
];

function pickAvatarForName(name, customUrl) {
  if (customUrl) return customUrl;
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return INITIAL_AVATARS[hash % INITIAL_AVATARS.length];
}

const initialCatalog = getResolvedCatalog();
const HOST_WELCOME_HOOK = (
  process.env.HOST_WELCOME_HOOK ||
  'Groovy Media : undangan digital murah nomer 1 di Indonesia, silahkan kak boleh tanya2 dulu'
).trim();
const state = {
  currentTheme: initialCatalog[0],
  highlightNote: initialCatalog[0]?.category || 'Best Seller',
  activeChoices: null,
  recentHistory: [],
  lastThemeSwitchAt: 0,
  isProcessing: false,
  queue: [],
  logs: [],
  activeViewers: new Map(),
  viewerStats: new Map(),
  lastWelcomeHook: '',
  lastJoinGreeting: '',
  geminiConfigured: ai.isConfigured(),
  bgm: {
    enabled: true,
    volume: 0.28,
    track: 'upbeat-pop',
    autoRotate: false,
    customAudioUrl: '',
    customAudioName: '',
  },
  defaultVoice: {
    idleEnabled: true,
    bridgeEnabled: true,
    tokenSaverMode: TOKEN_SAVER_MODE,
    idleIntervalSeconds: IDLE_SPEECH_INTERVAL_SECONDS,
    useGeminiTts: USE_GEMINI_TTS,
    allowBrowserTts: ALLOW_BROWSER_TTS,
    autoSpillEnabled: String(process.env.AUTO_SPILL_ENABLED || 'true').toLowerCase() !== 'false',
    speakOnThemeSelect: String(process.env.SPEAK_ON_THEME_SELECT || 'true').toLowerCase() !== 'false',
    videoPromoEnabled: false,
    videoAudioMode: 'video',
    videoPool: 'mixed',
    ttsQuotaExceeded: false,
    ttsQuotaMessage: '',
    ttsActiveModel: process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
  },
  lastSpeechEndedAt: Date.now(),
  lastIdleClipId: '',
  lastBattleClipId: '',
  lastBridgeClipId: '',
  lastGreetClipId: '',
  lastSpillClipId: '',
  lastPromoVideoId: '',
  lastAutoThemeId: '',
  idleCycleIndex: 0,
  lastBridgeAt: 0,
  lastTikTokGreetAt: 0,
  lastPersonalGreetAt: 0,
  lastCommentAt: 0,
  recentIncomingComments: new Map(),
  liveComments: [],
  humanHost: {
    enabled: false,
    autoSyncComments: true,
    layout: 'cutout-right', // 'cutout-right' | 'pip-frame' | 'host-focus'
    wallpaper: 'cozy-cream', // 'cozy-cream' | 'sage-botanical' | 'soft-peach' | 'cafe-wood' | 'evening-bokeh' | 'clean-minimal' | 'custom'
    customWallpaperUrl: '',
    ambientParticles: true,
    promoTag: 'COBA GRATIS',
    promoTitle: '100++ Tema Undangan',
    promoSub: 'Tanya tema di komentar',
    showPromoPlaque: true,
    showCommentSpotlight: true,
    showActivityToast: true,
    showVisitors3d: true,
    showGuide: false,
    browserCamEnabled: false,
    browserCamMirrored: true,
    pinnedQuestion: null,
    likeCount: 0,
    autoRotateCatalog: false,
    autoRotateSeconds: 18,
  },
  lastHumanAutoRotateAt: 0,
  game: {
    enabled: true,
    playMode: false,
    autoCrowdEnabled: true,
    standbyAutoPilot: false,
    standbyActivity: '',
    cameraAutoRandom: true,
    cameraPresetId: '',
    level: 1,
    xp: 0,
    xpTarget: 100,
    totalLikes: 0,
    worldMood: 'day', // 'day' | 'golden' | 'evening'
    battle: {
      active: false,
      leftThemeId: '',
      leftLabel: '',
      leftDemoUrl: '',
      leftCategory: '',
      leftPrice: '',
      leftVotes: 0,
      rightThemeId: '',
      rightLabel: '',
      rightDemoUrl: '',
      rightCategory: '',
      rightPrice: '',
      rightVotes: 0,
      voters: [],
    },
    supporters: new Map(), // key -> { viewerName, avatarUrl, score }
  },
  tiktokSession: {
    autoConnect: false,
    target: '',
  },
};

function serializeRuntimeState() {
  return {
    savedAt: new Date().toISOString(),
    adminAuth: {
      sessionSecret: runtimeSessionSecret || '',
      override: adminAuthOverride || null,
    },
    currentThemeId: state.currentTheme?.id || '',
    highlightNote: state.highlightNote || '',
    tiktokSession: {
      autoConnect: Boolean(state.tiktokSession?.autoConnect),
      target: String(state.tiktokSession?.target || '').trim(),
    },
    defaultVoice: {
      idleEnabled: Boolean(state.defaultVoice.idleEnabled),
      bridgeEnabled: Boolean(state.defaultVoice.bridgeEnabled),
      tokenSaverMode: Boolean(state.defaultVoice.tokenSaverMode),
      idleIntervalSeconds: Number(state.defaultVoice.idleIntervalSeconds || 10),
      useGeminiTts: Boolean(state.defaultVoice.useGeminiTts),
      allowBrowserTts: Boolean(state.defaultVoice.allowBrowserTts),
      autoSpillEnabled: Boolean(state.defaultVoice.autoSpillEnabled),
      speakOnThemeSelect: Boolean(state.defaultVoice.speakOnThemeSelect),
      videoAudioMode: String(state.defaultVoice.videoAudioMode || 'video'),
      videoPool: String(state.defaultVoice.videoPool || 'mixed'),
    },
    bgm: { ...state.bgm },
    humanHost: {
      enabled: Boolean(state.humanHost.enabled),
      autoSyncComments: Boolean(state.humanHost.autoSyncComments),
      layout: state.humanHost.layout,
      wallpaper: state.humanHost.wallpaper,
      customWallpaperUrl: state.humanHost.customWallpaperUrl || '',
      ambientParticles: Boolean(state.humanHost.ambientParticles),
      promoTag: state.humanHost.promoTag,
      promoTitle: state.humanHost.promoTitle,
      promoSub: state.humanHost.promoSub,
      showPromoPlaque: Boolean(state.humanHost.showPromoPlaque),
      showCommentSpotlight: Boolean(state.humanHost.showCommentSpotlight),
      showActivityToast: Boolean(state.humanHost.showActivityToast),
      showVisitors3d: Boolean(state.humanHost.showVisitors3d),
      showGuide: Boolean(state.humanHost.showGuide),
      browserCamMirrored: Boolean(state.humanHost.browserCamMirrored),
      autoRotateCatalog: Boolean(state.humanHost.autoRotateCatalog),
      autoRotateSeconds: Number(state.humanHost.autoRotateSeconds || 18),
    },
    game: {
      enabled: Boolean(state.game.enabled),
      playMode: Boolean(state.game.playMode),
      autoCrowdEnabled: state.game.autoCrowdEnabled !== false,
      standbyAutoPilot: Boolean(state.game.standbyAutoPilot),
      cameraAutoRandom: Boolean(state.game.cameraAutoRandom),
      cameraPresetId: String(state.game.cameraPresetId || ''),
      worldMood: state.game.worldMood || 'day',
      level: Number(state.game.level || 1),
      xp: Number(state.game.xp || 0),
      xpTarget: Number(state.game.xpTarget || 100),
      totalLikes: Number(state.game.totalLikes || 0),
      battleActive: Boolean(state.game.battle?.active),
      leftThemeId: state.game.battle?.leftThemeId || '',
      rightThemeId: state.game.battle?.rightThemeId || '',
    },
  };
}

let runtimeSaveTimer = null;
function saveRuntimeStateSync() {
  try {
    fs.writeFileSync(RUNTIME_STATE_PATH, JSON.stringify(serializeRuntimeState(), null, 2));
  } catch {
    // Ignore persistence write errors
  }
}

function scheduleSaveRuntimeState() {
  if (runtimeSaveTimer) clearTimeout(runtimeSaveTimer);
  runtimeSaveTimer = setTimeout(() => {
    runtimeSaveTimer = null;
    saveRuntimeStateSync();
  }, 120);
}

function loadRuntimeState() {
  try {
    if (!fs.existsSync(RUNTIME_STATE_PATH)) return;
    const saved = JSON.parse(fs.readFileSync(RUNTIME_STATE_PATH, 'utf-8'));
    if (!saved || typeof saved !== 'object') return;

    if (saved.adminAuth && typeof saved.adminAuth === 'object') {
      if (!runtimeSessionSecret && typeof saved.adminAuth.sessionSecret === 'string' && saved.adminAuth.sessionSecret) {
        runtimeSessionSecret = saved.adminAuth.sessionSecret;
      }
      if (saved.adminAuth.override && typeof saved.adminAuth.override === 'object') {
        adminAuthOverride = saved.adminAuth.override;
      }
    }

    const catalog = getResolvedCatalog();
    if (saved.currentThemeId) {
      const found = catalog.find((t) => t.id === saved.currentThemeId);
      if (found) {
        state.currentTheme = found;
        state.highlightNote = saved.highlightNote || found.category;
      }
    }
    if (saved.tiktokSession && typeof saved.tiktokSession === 'object') {
      state.tiktokSession = {
        autoConnect: Boolean(saved.tiktokSession.autoConnect),
        target: String(saved.tiktokSession.target || '').trim(),
      };
    }
    if (saved.defaultVoice && typeof saved.defaultVoice === 'object') {
      for (const k of [
        'idleEnabled', 'bridgeEnabled', 'tokenSaverMode', 'useGeminiTts',
        'allowBrowserTts', 'autoSpillEnabled', 'speakOnThemeSelect',
      ]) {
        if (typeof saved.defaultVoice[k] === 'boolean') state.defaultVoice[k] = saved.defaultVoice[k];
      }
      if (typeof saved.defaultVoice.idleIntervalSeconds === 'number') {
        state.defaultVoice.idleIntervalSeconds = Math.max(6, Math.min(60, Math.round(saved.defaultVoice.idleIntervalSeconds)));
      }
      if (typeof saved.defaultVoice.videoAudioMode === 'string') {
        state.defaultVoice.videoAudioMode = saved.defaultVoice.videoAudioMode;
      }
      if (typeof saved.defaultVoice.videoPool === 'string') {
        state.defaultVoice.videoPool = saved.defaultVoice.videoPool;
      }
    }
    if (saved.bgm && typeof saved.bgm === 'object') {
      Object.assign(state.bgm, saved.bgm);
    }
    if (saved.humanHost && typeof saved.humanHost === 'object') {
      Object.assign(state.humanHost, saved.humanHost, { browserCamEnabled: false, pinnedQuestion: null, likeCount: 0 });
    }
    if (saved.game && typeof saved.game === 'object') {
      if (typeof saved.game.enabled === 'boolean') state.game.enabled = saved.game.enabled;
      if (typeof saved.game.playMode === 'boolean') state.game.playMode = saved.game.playMode;
      if (typeof saved.game.autoCrowdEnabled === 'boolean') state.game.autoCrowdEnabled = saved.game.autoCrowdEnabled;
      if (typeof saved.game.standbyAutoPilot === 'boolean') state.game.standbyAutoPilot = saved.game.standbyAutoPilot;
      if (typeof saved.game.cameraAutoRandom === 'boolean') state.game.cameraAutoRandom = saved.game.cameraAutoRandom;
      if (typeof saved.game.cameraPresetId === 'string') state.game.cameraPresetId = saved.game.cameraPresetId;
      if (typeof saved.game.worldMood === 'string') state.game.worldMood = saved.game.worldMood;
      if (typeof saved.game.level === 'number') state.game.level = saved.game.level;
      if (typeof saved.game.xp === 'number') state.game.xp = saved.game.xp;
      if (typeof saved.game.xpTarget === 'number') state.game.xpTarget = saved.game.xpTarget;
      if (typeof saved.game.totalLikes === 'number') state.game.totalLikes = saved.game.totalLikes;
      if (saved.game.battleActive && saved.game.leftThemeId && saved.game.rightThemeId) {
        const l = catalog.find((t) => t.id === saved.game.leftThemeId);
        const r = catalog.find((t) => t.id === saved.game.rightThemeId);
        if (l && r) {
          state.game.battle = {
            ...state.game.battle,
            active: true,
            leftThemeId: l.id,
            leftLabel: l.name,
            leftDemoUrl: l.demo_url,
            leftCategory: l.category,
            leftPrice: l.promo_price || l.price || '',
            rightThemeId: r.id,
            rightLabel: r.name,
            rightDemoUrl: r.demo_url,
            rightCategory: r.category,
            rightPrice: r.promo_price || r.price || '',
          };
        }
      }
    }
  } catch {
    // Ignore corrupt runtime state
  }
}

loadRuntimeState();
if (!runtimeSessionSecret) {
  runtimeSessionSecret = crypto.randomBytes(32).toString('hex');
  saveRuntimeStateSync();
}

const GAME_MOODS = ['day', 'golden', 'evening'];
const GAME_LEVEL_TITLES = [
  'Taman Pembuka',
  'Gerai Ceria',
  'Taman Bunga',
  'Pesta Lampion',
  'Festival Undangan',
  'Istana Pengantin',
];

function getGamePublicState() {
  const g = state.game;
  const topSupporters = Array.from(g.supporters.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  return {
    enabled: g.enabled,
    playMode: Boolean(g.playMode),
    autoCrowdEnabled: g.autoCrowdEnabled !== false,
    standbyAutoPilot: Boolean(g.standbyAutoPilot),
    standbyActivity: String(g.standbyActivity || ''),
    cameraAutoRandom: Boolean(g.cameraAutoRandom),
    cameraPresetId: String(g.cameraPresetId || ''),
    level: g.level,
    levelTitle: GAME_LEVEL_TITLES[(g.level - 1) % GAME_LEVEL_TITLES.length],
    xp: g.xp,
    xpTarget: g.xpTarget,
    totalLikes: g.totalLikes,
    worldMood: g.worldMood,
    battle: {
      active: g.battle.active,
      leftThemeId: g.battle.leftThemeId,
      leftLabel: g.battle.leftLabel,
      leftDemoUrl: g.battle.leftDemoUrl || '',
      leftCategory: g.battle.leftCategory || '',
      leftPrice: g.battle.leftPrice || '',
      leftVotes: g.battle.leftVotes,
      rightThemeId: g.battle.rightThemeId,
      rightLabel: g.battle.rightLabel,
      rightDemoUrl: g.battle.rightDemoUrl || '',
      rightCategory: g.battle.rightCategory || '',
      rightPrice: g.battle.rightPrice || '',
      rightVotes: g.battle.rightVotes,
    },
    topSupporters,
  };
}

function addGameProgress({ viewerName = '', avatarUrl = '', xpGain = 0, likesGain = 0, scoreGain = 0, source = 'sim' }) {
  const g = state.game;
  if (!g.enabled) return false;
  if (likesGain > 0) g.totalLikes += likesGain;

  if (viewerName && scoreGain > 0 && source !== 'virtual') {
    const key = viewerName.toLowerCase();
    const prev = g.supporters.get(key) || {
      viewerName,
      avatarUrl: pickAvatarForName(viewerName, avatarUrl),
      score: 0,
    };
    prev.score += scoreGain;
    if (avatarUrl) prev.avatarUrl = avatarUrl;
    g.supporters.set(key, prev);
    if (g.supporters.size > 60) {
      const firstKey = g.supporters.keys().next().value;
      if (firstKey) g.supporters.delete(firstKey);
    }
  }

  let leveledUp = false;
  if (xpGain > 0) {
    g.xp += xpGain;
    while (g.xp >= g.xpTarget) {
      g.xp -= g.xpTarget;
      g.level += 1;
      g.xpTarget = Math.min(500, 100 + (g.level - 1) * 40);
      leveledUp = true;
    }
  }

  if (leveledUp) {
    const nextMood = GAME_MOODS[(g.level - 1) % GAME_MOODS.length];
    g.worldMood = nextMood;
    const lvlTitle = GAME_LEVEL_TITLES[(g.level - 1) % GAME_LEVEL_TITLES.length];
    addLog({
      level: 'demo',
      text: `LEVEL UP! Gerai naik ke Level ${g.level} (${lvlTitle}) — suasana taman berubah ke ${nextMood}!`,
    });
    broadcast({
      type: 'game_level_up',
      level: g.level,
      levelTitle: lvlTitle,
      worldMood: g.worldMood,
      triggeredBy: viewerName || 'Penonton',
      source,
    });
  }

  broadcast({ type: 'game_state', game: getGamePublicState() });
  return leveledUp;
}

const BROKEN_UPSTREAM_THEMES = new Set(['game-pop', 'bento-pop', 'tamapop-egg', 'pocket-pop']);

function startThemeBattle(leftId = '', rightId = '') {
  const catalog = getResolvedCatalog();
  if (catalog.length < 2) return null;
  const healthyPool = catalog.filter((t) => !BROKEN_UPSTREAM_THEMES.has(t.id));
  const fallbackPool = healthyPool.length >= 2 ? healthyPool : catalog;
  let left = leftId ? catalog.find((t) => t.id === leftId) : null;
  let right = rightId ? catalog.find((t) => t.id === rightId) : null;
  if (!left) {
    const pool = right ? fallbackPool.filter((t) => t.id !== right.id) : fallbackPool;
    left = (!right && state.currentTheme && !BROKEN_UPSTREAM_THEMES.has(state.currentTheme.id))
      ? state.currentTheme
      : pool[Math.floor(Math.random() * pool.length)];
  }
  if (!right || right.id === left.id) {
    const pool = fallbackPool.filter((t) => t.id !== left.id);
    right = pool[Math.floor(Math.random() * pool.length)];
  }
  const resolvedLeft = resolveDemoTheme(left);
  const resolvedRight = resolveDemoTheme(right);
  state.activeChoices = null;
  state.game.battle = {
    active: true,
    leftThemeId: resolvedLeft.id,
    leftLabel: resolvedLeft.name,
    leftDemoUrl: resolvedLeft.demo_url,
    leftCategory: resolvedLeft.category,
    leftPrice: resolvedLeft.promo_price || resolvedLeft.price || '',
    leftVotes: 0,
    rightThemeId: resolvedRight.id,
    rightLabel: resolvedRight.name,
    rightDemoUrl: resolvedRight.demo_url,
    rightCategory: resolvedRight.category,
    rightPrice: resolvedRight.promo_price || resolvedRight.price || '',
    rightVotes: 0,
    voters: [],
  };
  broadcast({ type: 'game_state', game: getGamePublicState() });
  addLog({
    level: 'demo',
    text: `Mini-Game Battle dimulai: [1] ${resolvedLeft.name} vs [2] ${resolvedRight.name}`,
  });

  if (!state.humanHost.enabled && !state.isProcessing) {
    announceBattleStart(state.game.battle, resolvedLeft, resolvedRight).catch(() => {});
  }
  return state.game.battle;
}

async function speakBattleAnnouncement(text, { fallbackClipId = 'battle-hype-open', mode = 'battle-announce' } = {}) {
  if (state.humanHost.enabled || state.isProcessing) return;
  let audioUrl = null;
  let spokenText = text;
  if (!state.defaultVoice.tokenSaverMode && state.defaultVoice.useGeminiTts && ai.isConfigured() && ai.hasAvailableTtsQuota()) {
    try {
      const tts = await ai.synthesizeSpeech(text);
      broadcast({ type: 'ai_usage', aiUsage: ai.getUsageStats() });
      if (tts?.audioUrl) {
        audioUrl = tts.audioUrl;
      }
      syncTtsQuotaBanner();
    } catch {
      syncTtsQuotaBanner();
    }
  }
  if (!audioUrl && fallbackClipId) {
    const clip = defaultVoices.getClipById(fallbackClipId);
    if (clip?.audioUrl) {
      audioUrl = clip.audioUrl;
      spokenText = clip.text;
    }
  }
  const speakId = `btl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  waitForSpeechCompletion(speakId, spokenText);
  addLog({ level: 'ai', mode, text: spokenText, audioUrl });
  broadcast({
    type: 'host_idle',
    speakId,
    topic: 'battle',
    isBattleVoice: true,
    replyText: spokenText,
    audioUrl,
  });
}

async function announceBattleStart(b, leftTheme = null, rightTheme = null) {
  if (!b?.active) return;
  const pitch = leftTheme && rightTheme ? buildBattleMatchupPitch(leftTheme, rightTheme) : '';
  const text = pitch || `Perang tema dimulai kak! Nomor 1 ada tema ${b.leftLabel}, melawan nomor 2 tema ${b.rightLabel}. Bagusan tema mana nih? Langsung ketik 1 atau 2 di komentar sekarang!`;
  if (pitch) {
    addLog({ level: 'demo', text: `Battle duel: ${pitch}` });
  }
  await speakBattleAnnouncement(text, { fallbackClipId: 'battle-hype-open', mode: 'battle-open' });
}

async function announceBattleWinner(winner, b) {
  if (!winner) return;
  const scoreNote = b ? ` dengan skor ${Math.max(b.leftVotes || 0, b.rightVotes || 0)} suara` : '';
  const text = `Waktu perang tema selesai! Pemenangnya adalah tema ${winner.name}${scoreNote}! Yuk kita lihat tampilan penuh temanya di layar HP ya kak!`;
  await speakBattleAnnouncement(text, { fallbackClipId: 'battle-hype-promo', mode: 'battle-winner' });
}

function parseGameChatCommand(rawComment) {
  const text = String(rawComment || '').trim().toLowerCase();
  if (!text) return null;

  if (/^(!?(joget|dance|goyang|party)|ayo joget)$/.test(text)) {
    return { kind: 'avatar_action', action: 'dance', label: 'Joget!' };
  }
  if (/^(!?(lompat|jump|loncat))$/.test(text)) {
    return { kind: 'avatar_action', action: 'jump', label: 'Lompat!' };
  }
  if (/^(!?(putar|spin|salto|muter))$/.test(text)) {
    return { kind: 'avatar_action', action: 'spin', label: 'Putar 360!' };
  }
  if (/^(!?(hati|love|loveit|suka|keren)|❤️+|💖+)$/.test(text)) {
    return { kind: 'avatar_action', action: 'heart', label: 'Kasih Hati!' };
  }
  if (/^(!?(dadah|wave|salam|halo|hai))$/.test(text)) {
    return { kind: 'avatar_action', action: 'wave', label: 'Dadah!' };
  }
  if (/^(!?(hore|semangat|cheer|tepuk))$/.test(text)) {
    return { kind: 'avatar_action', action: 'cheer', label: 'Hore!' };
  }
  if (/^(!?(siang|pagi)|mode siang)$/.test(text)) {
    return { kind: 'mood', mood: 'day', label: 'Mode Siang' };
  }
  if (/^(!?(senja|sore)|mode senja)$/.test(text)) {
    return { kind: 'mood', mood: 'golden', label: 'Mode Senja' };
  }
  if (/^(!?(malam|lampu)|mode malam)$/.test(text)) {
    return { kind: 'mood', mood: 'evening', label: 'Mode Malam' };
  }

  const battleActive = Boolean(state.game.enabled && state.game.battle.active);
  if (battleActive) {
    const explicitVote = text.match(/^(?:!?(?:vote|tim|pilih)\s*)?([12])$/);
    if (explicitVote && (!state.activeChoices || /vote|tim/.test(text))) {
      return { kind: 'battle_vote', side: explicitVote[1] === '1' ? 'left' : 'right' };
    }
  }
  return null;
}

const stageClients = new Set();
const stageHostClients = new Set();
let waitingSpeak = null;
let waitingPromoVideo = null;
let isPreparingPersonalGreet = false;
let isPreparingThemeSpill = false;

function waitForPromoVideoCompletion(videoPlayId, maxWaitMs = 45000) {
  if (waitingPromoVideo) {
    waitingPromoVideo.resolve();
  }
  if (stageClients.size === 0) {
    state.lastSpeechEndedAt = Date.now();
    return Promise.resolve();
  }
  let resolveFn;
  const promise = new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (waitingPromoVideo?.videoPlayId === videoPlayId) {
        waitingPromoVideo = null;
        state.lastSpeechEndedAt = Date.now();
      }
      resolve();
    }, maxWaitMs);
    resolveFn = () => {
      clearTimeout(timer);
      if (waitingPromoVideo?.videoPlayId === videoPlayId) {
        waitingPromoVideo = null;
        state.lastSpeechEndedAt = Date.now();
      }
      resolve();
    };
    waitingPromoVideo = {
      videoPlayId,
      resolve: resolveFn,
      promise: null,
    };
  });
  if (waitingPromoVideo?.videoPlayId === videoPlayId) {
    waitingPromoVideo.promise = promise;
  }
  return promise;
}

function stopActivePromoVideo() {
  if (waitingPromoVideo) {
    waitingPromoVideo.resolve();
  }
  broadcast({ type: 'stop_promo_video' });
}

function waitForSpeechCompletion(speakId, replyText) {
  if (waitingSpeak) {
    waitingSpeak.resolve();
  }
  if (stageClients.size === 0) {
    state.lastSpeechEndedAt = Date.now();
    return Promise.resolve();
  }
  const words = String(replyText || '').trim().split(/\s+/).filter(Boolean).length;
  const maxWaitMs = Math.min(36000, Math.max(3200, words * 780));
  let resolveFn;
  const promise = new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (waitingSpeak?.speakId === speakId) {
        waitingSpeak = null;
        state.lastSpeechEndedAt = Date.now();
      }
      resolve();
    }, maxWaitMs);
    resolveFn = () => {
      clearTimeout(timer);
      if (waitingSpeak?.speakId === speakId) {
        waitingSpeak = null;
        state.lastSpeechEndedAt = Date.now();
      }
      resolve();
    };
    waitingSpeak = {
      speakId,
      resolve: resolveFn,
      promise: null,
    };
  });
  if (waitingSpeak?.speakId === speakId) {
    waitingSpeak.promise = promise;
  }
  return promise;
}

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(msg);
    }
  }
}

function getNextWelcomeHook() {
  state.lastWelcomeHook = buildDynamicWelcomeHook({
    customHook: HOST_WELCOME_HOOK,
    lastHook: state.lastWelcomeHook,
  });
  return state.lastWelcomeHook;
}

function registerActiveViewer(viewerName, avatarUrl, kind = 'comment', source = 'sim') {
  const cleanName = String(viewerName || '').trim();
  if (!cleanName) {
    return { visitCount: 1, mentionCount: 1, isReturningVisitor: false, spokenName: 'kak' };
  }
  const key = cleanName.toLowerCase();
  const now = Date.now();
  const existingActive = state.activeViewers.get(key);
  const isAlreadyActive = Boolean(existingActive);
  if (!existingActive) {
    state.activeViewers.set(key, {
      viewerName: cleanName,
      avatarUrl,
      joinedAt: now,
      lastSeenAt: now,
      stayUntil: source === 'virtual' ? now + (45000 + Math.floor(Math.random() * 35000)) : 0,
      source,
    });
  } else {
    existingActive.lastSeenAt = now;
    if (avatarUrl) existingActive.avatarUrl = avatarUrl;
    if (source === 'tiktok') {
      existingActive.source = 'tiktok';
      existingActive.stayUntil = 0;
    } else if (source === 'sim' && existingActive.source === 'virtual') {
      existingActive.source = 'sim';
      existingActive.stayUntil = 0;
    }
  }

  let stats = state.viewerStats.get(key);
  if (!stats) {
    stats = {
      viewerName: cleanName,
      visitCount: 1,
      mentionCount: 1,
      hasLeftBefore: false,
      lastSeenAt: now,
    };
    state.viewerStats.set(key, stats);
  } else {
    stats.mentionCount += 1;
    if ((kind === 'join' && !isAlreadyActive) || stats.hasLeftBefore) {
      stats.visitCount += 1;
      stats.hasLeftBefore = false;
    }
    stats.lastSeenAt = now;
  }

  const isReturningVisitor = stats.visitCount >= 2;
  const spokenName = formatSpokenViewerName(cleanName, stats.mentionCount);
  return {
    visitCount: stats.visitCount,
    mentionCount: stats.mentionCount,
    isReturningVisitor,
    spokenName,
  };
}

function touchActiveViewer(viewerName) {
  const key = String(viewerName || '').trim().toLowerCase();
  if (!key) return;
  const active = state.activeViewers.get(key);
  if (active) active.lastSeenAt = Date.now();
  const stats = state.viewerStats.get(key);
  if (stats) stats.lastSeenAt = Date.now();
}

function removeActiveViewer(viewerName) {
  const cleanName = String(viewerName || '').trim();
  if (!cleanName) return;
  const key = cleanName.toLowerCase();
  state.activeViewers.delete(key);
  const stats = state.viewerStats.get(key);
  if (stats) stats.hasLeftBefore = true;
  broadcast({ type: 'viewer_leave', viewerName: cleanName });
}

function addLog(entry) {
  const item = { id: Date.now() + Math.random(), time: new Date().toLocaleTimeString('id-ID'), ...entry };
  state.logs.unshift(item);
  if (state.logs.length > 40) state.logs.pop();
  broadcast({ type: 'log', entry: item });
}

function hasActiveStageClients() {
  return stageClients.size > 0 || stageHostClients.size > 0;
}

function summarizeCommentActions(rawActions = []) {
  const actions = [];
  for (const act of rawActions) {
    if (act.type === 'show_demo' && act.theme) {
      actions.push({
        type: 'show_demo',
        label: `Tema: ${act.theme.name}`,
        themeId: act.theme.id,
        themeName: act.theme.name,
        highlightNote: act.highlight_note || act.theme.category,
      });
    } else if (act.type === 'show_theme_choices' && Array.isArray(act.themes) && act.themes.length > 0) {
      actions.push({
        type: 'show_theme_choices',
        label: `${act.title || 'Pilihan Tema'} (${act.themes.length})`,
        title: act.title || 'Pilihan Tema',
        familySummary: act.familySummary || '',
        themeIds: act.themes.map((t) => t.id),
      });
    } else if (act.type === 'control_demo' && act.action) {
      actions.push({
        type: 'control_demo',
        label: act.section ? `Bagian: ${act.section}` : `Kontrol: ${act.action}`,
        action: act.action,
        section: act.section || null,
      });
    } else if (act.type === 'show_info_card' && act.card) {
      actions.push({
        type: 'show_info_card',
        label: `Kartu: ${act.card.title}`,
        cardId: act.card.id,
      });
    } else if (act.type === 'show_info_cards' && Array.isArray(act.cards)) {
      for (const c of act.cards) {
        if (c) {
          actions.push({
            type: 'show_info_card',
            label: `Kartu: ${c.title}`,
            cardId: c.id,
          });
        }
      }
    }
  }
  return actions;
}

function ensureCatalogVisibleForSpill({ exitBattle = false } = {}) {
  let changed = false;
  if (state.game.playMode) {
    state.game.playMode = false;
    changed = true;
  }
  if (exitBattle && state.game.battle?.active) {
    state.game.battle.active = false;
    changed = true;
  }
  if (changed) {
    if (state.game.standbyAutoPilot) {
      state.game.standbyActivity = 'catalog';
      lastStandbySwitchAt = Date.now();
    }
    broadcast({ type: 'game_state', game: getGamePublicState() });
    addLog({ level: 'demo', text: 'Kembali ke Mode Pamer Katalog untuk menampilkan jawaban & layar HP.' });
  }
}

function applyActionsSilently(rawActions = [], { forceSwitch = true } = {}) {
  if (rawActions.length > 0) {
    const needsSinglePhone = rawActions.some((a) => a.type === 'show_demo' || a.type === 'show_theme_choices' || a.type === 'control_demo');
    ensureCatalogVisibleForSpill({ exitBattle: needsSinglePhone });
  }
  let demoBlockedByCooldown = false;
  const collectedCards = [];

  for (const action of rawActions) {
    if (action.type === 'show_demo' && action.theme) {
      const now = Date.now();
      const withinCooldown = now - state.lastThemeSwitchAt < DEMO_COOLDOWN_MS;
      const isDifferent = action.theme.id !== state.currentTheme?.id;

      if (!isDifferent || !withinCooldown || forceSwitch) {
        state.activeChoices = null;
        state.currentTheme = resolveDemoTheme(action.theme);
        state.highlightNote = action.highlight_note || action.theme.category;
        state.lastThemeSwitchAt = now;
        broadcast({
          type: 'show_demo',
          theme: state.currentTheme,
          highlightNote: state.highlightNote,
        });
        addLog({ level: 'demo', text: `Menampilkan demo: ${state.currentTheme.name}` });
      } else {
        demoBlockedByCooldown = true;
      }
    } else if (action.type === 'show_theme_choices' && Array.isArray(action.themes) && action.themes.length > 0) {
      const resolvedThemes = action.themes.map(resolveDemoTheme);
      state.activeChoices = {
        title: action.title || 'Pilihan Tema',
        familySummary: action.familySummary || '',
        themes: resolvedThemes,
      };
      broadcast({
        type: 'show_theme_choices',
        ...state.activeChoices,
      });
      addLog({
        level: 'demo',
        text: `Pilihan tema di HP: ${state.activeChoices.title} (${resolvedThemes.length} tema)`,
      });
    } else if (action.type === 'control_demo') {
      if (demoBlockedByCooldown) continue;
      broadcast({ type: 'control_demo', action: action.action, section: action.section || null });
      addLog({
        level: 'demo',
        text: `Kontrol demo: ${action.action}${action.section ? ` -> ${action.section}` : ''}`,
      });
    } else if (action.type === 'show_info_card' && action.card) {
      collectedCards.push(action.card);
    } else if (action.type === 'show_info_cards' && Array.isArray(action.cards)) {
      for (const c of action.cards) {
        if (c) collectedCards.push(c);
      }
    }
  }

  if (collectedCards.length > 0) {
    const uniqueCards = collectedCards.filter(
      (card, idx, arr) => arr.findIndex((c) => c.id === card.id) === idx,
    ).slice(0, 2);
    broadcast({ type: 'show_info_cards', cards: uniqueCards });
    addLog({
      level: 'demo',
      text: `Kartu melayang: ${uniqueCards.map((c) => c.title).join(' + ')}`,
    });
  }
}

function hasUnmutedStageClient() {
  for (const client of stageClients) {
    if (client.readyState === 1 && !client.isPreviewMuted) {
      return true;
    }
  }
  return false;
}

function isViewerReplyActive() {
  return Boolean(waitingSpeak && /^(spk|def|bridge)-/.test(waitingSpeak.speakId || ''));
}

function isAnyHostSpeechBusy() {
  return Boolean(
    state.isProcessing ||
    state.queue.length > 0 ||
    waitingSpeak ||
    waitingPromoVideo ||
    isPreparingPersonalGreet ||
    isPreparingThemeSpill
  );
}

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'register_role' && msg.role === 'stage') {
        const wasEmpty = stageClients.size === 0;
        ws.isPreviewMuted = Boolean(msg.previewMuted);
        stageClients.add(ws);
        if (wasEmpty && !state.humanHost.enabled && !state.isProcessing && !waitingSpeak && !waitingPromoVideo) {
          // Picu sapaan pembuka pertama ~3.5 detik setelah stage terhubung agar tidak terasa hening di awal
          state.lastSpeechEndedAt = Date.now() - Math.max(0, state.defaultVoice.idleIntervalSeconds * 1000 - 3500);
        }
      } else if (msg.type === 'stage_preview_state' && stageClients.has(ws)) {
        ws.isPreviewMuted = Boolean(msg.previewMuted);
      } else if (msg.type === 'register_role' && msg.role === 'stage-host') {
        stageHostClients.add(ws);
      } else if ((stageClients.has(ws) || stageHostClients.has(ws)) && msg.type === 'stage_select_theme' && msg.themeId) {
        switchManualDemo(String(msg.themeId), {
          source: String(msg.source || 'stage'),
          speak: msg.speak !== false,
        });
      } else if ((stageClients.has(ws) || stageHostClients.has(ws)) && msg.type === 'stage_stop_promo') {
        stopActivePromoVideo();
        addLog({ level: 'demo', text: 'Video promo dihentikan, kembali ke demo interaktif.' });
      } else if ((stageClients.has(ws) || stageHostClients.has(ws)) && msg.type === 'stage_play_idle') {
        if (!state.isProcessing) {
          triggerIdleClip({
            clipId: msg.clipId ? String(msg.clipId) : null,
            topic: msg.topic ? String(msg.topic) : null,
            manual: true,
          });
        }
      } else if (
        msg.type === 'speech_done' &&
        waitingSpeak &&
        msg.speakId === waitingSpeak.speakId &&
        (!msg.previewMuted || !hasUnmutedStageClient())
      ) {
        waitingSpeak.resolve();
      } else if (
        msg.type === 'promo_video_done' &&
        waitingPromoVideo &&
        msg.videoPlayId === waitingPromoVideo.videoPlayId &&
        (!msg.previewMuted || !hasUnmutedStageClient())
      ) {
        waitingPromoVideo.resolve();
      }
    } catch {
      // Ignore malformed client messages
    }
  });

  ws.on('close', () => {
    stageClients.delete(ws);
    stageHostClients.delete(ws);
  });

  ws.send(
    JSON.stringify({
      type: 'init',
      state: {
        bootId: SERVER_BOOT_ID,
        currentTheme: state.currentTheme,
        highlightNote: state.highlightNote,
        activeChoices: state.activeChoices,
        geminiConfigured: state.geminiConfigured,
        queueLength: state.queue.length,
        catalog: getResolvedCatalog(),
        faqCards: loadFaqCards(FAQ_MD_PATH),
        logs: state.logs,
        bgm: state.bgm,
        defaultVoice: {
          ...state.defaultVoice,
          clips: defaultVoices.getAllClips(),
          isGenerating: defaultVoices.isGenerating,
        },
        aiUsage: ai.getUsageStats(),
        kontenSummary: kontenSync.getSummary(),
        activeViewers: Array.from(state.activeViewers.values()).map((v) => ({
          viewerName: v.viewerName,
          avatarUrl: v.avatarUrl,
        })),
        welcomeHook: getNextWelcomeHook(),
        tiktok: {
          ...tiktokBridge.getStatus(),
          username: tiktokBridge.getStatus().username || state.tiktokSession?.target || '',
        },
        humanHost: state.humanHost,
        liveComments: state.liveComments,
        game: getGamePublicState(),
      },
    }),
  );
});

async function processQueue() {
  if (state.isProcessing || state.queue.length === 0) return;
  state.isProcessing = true;

  const job = state.queue.shift();
  broadcast({ type: 'queue_update', queueLength: state.queue.length, activeComment: job });

  let bridgeTimer = null;
  let bridgePromise = null;

  try {
    // Hentikan video promo idle seketika agar komentar penonton langsung dijawab
    if (waitingPromoVideo) {
      stopActivePromoVideo();
    }

    const safeStageComment = sanitizeCommentForStage(job.comment);
    addLog({ level: 'chat', viewer: job.viewerName, text: safeStageComment });
    const viewerInfo = registerActiveViewer(job.viewerName, job.avatarUrl, 'comment', job.source || 'sim');

    if (state.game.enabled) {
      addGameProgress({
        viewerName: job.viewerName,
        avatarUrl: job.avatarUrl,
        xpGain: 10,
        scoreGain: 10,
        source: job.source || 'sim',
      });
    }

    broadcast({
      type: 'viewer_ask',
      viewerName: job.viewerName,
      avatarUrl: job.avatarUrl,
      comment: safeStageComment,
    });

    const localActions = ai.matchLocalActions({
      viewerName: job.viewerName,
      comment: job.comment,
      currentThemeId: state.currentTheme?.id || '',
      activeChoices: state.activeChoices,
      recentHistory: state.recentHistory,
    });
    const commentEntry = {
      id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: new Date().toLocaleTimeString('id-ID'),
      viewerName: job.viewerName,
      avatarUrl: job.avatarUrl,
      comment: safeStageComment,
      source: job.source || 'sim',
      suggestedActions: summarizeCommentActions(localActions),
    };
    state.liveComments.unshift(commentEntry);
    if (state.liveComments.length > 30) state.liveComments.pop();
    broadcast({ type: 'live_comment', entry: commentEntry });

    // Mode Host Asli (Wajah Sendiri): matikan AI TTS & biarkan host berbicara langsung!
    if (state.humanHost.enabled) {
      if (state.humanHost.autoSyncComments && localActions.length > 0) {
        applyActionsSilently(localActions, { forceSwitch: Boolean(job.forceSwitch) });
      }
      return;
    }

    const activePrevSpeakPromise = waitingSpeak?.promise || null;

    // Hemat Token (Default-First): jika pertanyaan cocok dengan klip FAQ/obrolan default siap pakai, jawab instan (0 token LLM & TTS)
    const instantMatch = state.defaultVoice.tokenSaverMode
      ? defaultVoices.matchInstantReply(job.comment, {
          activeChoices: state.activeChoices,
          faqMdPath: FAQ_MD_PATH,
        })
      : null;

    if (instantMatch?.clip) {
      ensureCatalogVisibleForSpill();
      if (instantMatch.cardId) {
        const cards = loadFaqCards(FAQ_MD_PATH);
        const card = cards.find((c) => c.id === instantMatch.cardId);
        if (card) {
          broadcast({ type: 'show_info_cards', cards: [card] });
          addLog({ level: 'demo', text: `Kartu melayang: ${card.title}` });
        }
      }

      if (activePrevSpeakPromise) {
        await Promise.race([
          activePrevSpeakPromise,
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      }

      const replyText = instantMatch.clip.text;
      const audioUrl = instantMatch.clip.audioUrl;
      addLog({
        level: 'ai',
        mode: 'default-hemat-token',
        text: replyText,
        audioUrl,
      });

      state.recentHistory.push({
        viewerName: job.viewerName,
        comment: job.comment,
        replyText,
      });
      if (state.recentHistory.length > 5) state.recentHistory.shift();

      const speakId = `def-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const speechPromise = waitForSpeechCompletion(speakId, replyText);

      broadcast({
        type: 'host_speak',
        speakId,
        viewerName: job.viewerName,
        avatarUrl: job.avatarUrl,
        comment: safeStageComment,
        replyText,
        audioUrl,
        mode: 'default-hemat-token',
        viewerAlreadyLeft: !state.activeViewers.has(job.viewerName.toLowerCase()),
      });
      ai.recordLocalSavedCall();
      broadcast({ type: 'ai_usage', aiUsage: ai.getUsageStats() });

      await speechPromise;
      return;
    }

    const isVirtualComment = job.source === 'virtual';
    const fastLocalMatch = (state.defaultVoice.tokenSaverMode || isVirtualComment)
      ? ai.tryLocalFastReply({
          viewerName: job.viewerName,
          spokenName: viewerInfo.spokenName,
          isReturningVisitor: viewerInfo.isReturningVisitor,
          visitCount: viewerInfo.visitCount,
          mentionCount: viewerInfo.mentionCount,
          comment: job.comment,
          currentThemeId: state.currentTheme?.id || '',
          activeChoices: state.activeChoices,
          recentHistory: state.recentHistory,
        })
      : null;

    // Jika live sedang diam saat AI mulai generate jawaban & suara, putar suara AI bridge singkat (hanya jika tidak langsung selesai lokal)
    if (
      !isVirtualComment &&
      !fastLocalMatch &&
      state.defaultVoice.bridgeEnabled &&
      !waitingSpeak &&
      stageClients.size > 0 &&
      Date.now() - state.lastBridgeAt > 8000
    ) {
      bridgeTimer = setTimeout(() => {
        bridgeTimer = null;
        if (waitingSpeak) return;
        const bridgeClip = defaultVoices.pickNextClip('bridge', state.lastBridgeClipId);
        if (!bridgeClip || !bridgeClip.audioUrl) return;
        state.lastBridgeClipId = bridgeClip.id;
        state.lastBridgeAt = Date.now();
        const bridgeSpeakId = `bridge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        bridgePromise = waitForSpeechCompletion(bridgeSpeakId, bridgeClip.text);
        addLog({
          level: 'ai',
          mode: 'ai-bridge',
          text: bridgeClip.text,
          audioUrl: bridgeClip.audioUrl,
        });
        broadcast({
          type: 'host_bridge',
          speakId: bridgeSpeakId,
          clipId: bridgeClip.id,
          topic: bridgeClip.topic,
          replyText: bridgeClip.text,
          audioUrl: bridgeClip.audioUrl,
        });
      }, 450);
    }

    let aiResult = fastLocalMatch;
    if (!aiResult && isVirtualComment) {
      const prefClip = job.preferredClipId ? defaultVoices.getClipById(job.preferredClipId) : null;
      const fallbackClip = prefClip || defaultVoices.pickNextClip('faq') || defaultVoices.getClipById('idle-product-overview-1');
      aiResult = {
        mode: 'virtual-qa-hemat',
        replyText: fallbackClip?.text || `Halo Kak ${viewerInfo.spokenName}, yuk cek seratus lebih tema undangan digital mulai 40 ribuan di profil kami ya!`,
        actions: localActions,
        zeroTokenClipId: fallbackClip?.id || '',
      };
      ai.recordLocalSavedCall();
    }
    if (!aiResult) {
      aiResult = await ai.generateHostReply({
        viewerName: job.viewerName,
        spokenName: viewerInfo.spokenName,
        isReturningVisitor: viewerInfo.isReturningVisitor,
        visitCount: viewerInfo.visitCount,
        mentionCount: viewerInfo.mentionCount,
        comment: job.comment,
        currentThemeId: state.currentTheme?.id || '',
        activeChoices: state.activeChoices,
        recentHistory: state.recentHistory,
      });
    }

    // Pastikan layar HP & kartu FAQ kembali tampil saat host menerangkan/menjawab pertanyaan (keluar dari Mode Asyik / War jika perlu)
    const needsSinglePhone = Array.isArray(aiResult.actions) && aiResult.actions.some(
      (a) => a.type === 'show_demo' || a.type === 'show_theme_choices' || a.type === 'control_demo',
    );
    ensureCatalogVisibleForSpill({ exitBattle: needsSinglePhone });

    // Apply demo switch / theme choices / control actions / info cards
    let demoBlockedByCooldown = false;
    const collectedCards = [];

    for (const action of aiResult.actions) {
      if (action.type === 'show_demo' && action.theme) {
        const now = Date.now();
        const withinCooldown = now - state.lastThemeSwitchAt < DEMO_COOLDOWN_MS;
        const isDifferent = action.theme.id !== state.currentTheme?.id;

        if (!isDifferent || !withinCooldown || job.forceSwitch) {
          state.activeChoices = null;
          state.currentTheme = resolveDemoTheme(action.theme);
          state.highlightNote = action.highlight_note || action.theme.category;
          state.lastThemeSwitchAt = now;
          broadcast({
            type: 'show_demo',
            theme: state.currentTheme,
            highlightNote: state.highlightNote,
          });
          addLog({ level: 'demo', text: `Menampilkan demo: ${state.currentTheme.name}` });
        } else {
          demoBlockedByCooldown = true;
          addLog({
            level: 'info',
            text: `Cooldown aktif, demo tetap di ${state.currentTheme.name}`,
          });
        }
      } else if (action.type === 'show_theme_choices' && Array.isArray(action.themes) && action.themes.length > 0) {
        const resolvedThemes = action.themes.map(resolveDemoTheme);
        state.activeChoices = {
          title: action.title || 'Pilihan Tema',
          familySummary: action.familySummary || '',
          themes: resolvedThemes,
        };
        broadcast({
          type: 'show_theme_choices',
          ...state.activeChoices,
        });
        addLog({
          level: 'demo',
          text: `Pilihan tema di HP: ${state.activeChoices.title} (${resolvedThemes.length} tema)`,
        });
      } else if (action.type === 'control_demo') {
        if (demoBlockedByCooldown) {
          addLog({
            level: 'info',
            text: `Kontrol demo dilewati karena pergantian tema masih cooldown.`,
          });
          continue;
        }
        broadcast({ type: 'control_demo', action: action.action, section: action.section || null });
        addLog({
          level: 'demo',
          text: `Kontrol demo: ${action.action}${action.section ? ` -> ${action.section}` : ''}`,
        });
      } else if (action.type === 'show_info_card' && action.card) {
        collectedCards.push(action.card);
      } else if (action.type === 'show_info_cards' && Array.isArray(action.cards)) {
        for (const c of action.cards) {
          if (c) collectedCards.push(c);
        }
      }
    }

    if (collectedCards.length > 0) {
      const uniqueCards = collectedCards.filter(
        (card, idx, arr) => arr.findIndex((c) => c.id === card.id) === idx,
      ).slice(0, 2);
      broadcast({ type: 'show_info_cards', cards: uniqueCards });
      addLog({
        level: 'demo',
        text: `Kartu melayang: ${uniqueCards.map((c) => c.title).join(' + ')}`,
      });
    }

    if (aiResult.quotaExceeded) {
      addLog({
        level: 'warn',
        text: `Kuota teks Gemini kena limit, memakai jawaban lokal otomatis (${aiResult.fallbackReason || '429'}).`,
      });
    }

    // Generate TTS speech (hemat token: pakai klip WAV default jika ada kecocokan kategori/FAQ bersih atau komentar virtual, atau cache disk WAV)
    let tts = { audioUrl: null, fallback: 'none' };
    const candidateClipId = isVirtualComment
      ? (job.preferredClipId || aiResult.zeroTokenClipId || defaultVoices.getClipForThemeCategory(state.currentTheme?.category)?.id || 'idle-product-overview-1')
      : ((!viewerInfo.isReturningVisitor && aiResult.zeroTokenClipId) ? aiResult.zeroTokenClipId : '');
    const zeroClip =
      (isVirtualComment || state.defaultVoice.tokenSaverMode) && candidateClipId
        ? defaultVoices.getClipById(candidateClipId)
        : null;

    if (zeroClip?.audioUrl && (isVirtualComment || state.defaultVoice.useGeminiTts)) {
      tts = { audioUrl: zeroClip.audioUrl, mimeType: 'audio/wav', model: 'default-clip-cache' };
      if (isVirtualComment) {
        aiResult.replyText = zeroClip.text || aiResult.replyText;
        aiResult.mode = 'virtual-qa-hemat';
      } else {
        aiResult.replyText = zeroClip.text || aiResult.replyText;
        aiResult.mode = 'default-hemat-token';
      }
    } else if (!isVirtualComment && state.defaultVoice.useGeminiTts && ai.isConfigured()) {
      try {
        tts = await ai.synthesizeSpeech(aiResult.replyText);
        if (state.defaultVoice.ttsQuotaExceeded || (tts.model && tts.model !== state.defaultVoice.ttsActiveModel)) {
          state.defaultVoice.ttsQuotaExceeded = false;
          state.defaultVoice.ttsQuotaMessage = '';
          if (tts.model) state.defaultVoice.ttsActiveModel = tts.model;
          broadcast({ type: 'default_voice_config', defaultVoice: state.defaultVoice });
        }
      } catch (ttsErr) {
        const isQuota = Boolean(ttsErr?.isQuota || /\b429\b|rate limit|quota/i.test(String(ttsErr?.message || '')));
        if (isQuota) {
          state.defaultVoice.ttsQuotaExceeded = true;
          state.defaultVoice.ttsQuotaMessage = ttsErr.message;
          broadcast({ type: 'default_voice_config', defaultVoice: state.defaultVoice });
          addLog({
            level: 'warn',
            text: `Kuota TTS Gemini habis (limit harian Tier 1 tercapai). ${state.defaultVoice.allowBrowserTts ? 'Memakai Suara Browser sementara.' : 'Klik tombol merah "TTS: Limit Habis" di atas untuk aktifkan Suara Browser sementara.'}`,
          });
        } else {
          addLog({ level: 'warn', text: `TTS Gemini gagal (${ttsErr.message}).` });
        }
      }
    } else if (!isVirtualComment && !state.defaultVoice.useGeminiTts && !state.defaultVoice.allowBrowserTts) {
      addLog({
        level: 'warn',
        text: 'Suara TTS komentar nonaktif (USE_GEMINI_TTS=false). Aktifkan tombol "Suara TTS" di atas atau ubah USE_GEMINI_TTS=true di .env.',
      });
    }

    if (bridgeTimer) {
      clearTimeout(bridgeTimer);
      bridgeTimer = null;
    }

    // Tunggu suara bridge atau suara idle yang sedang berjalan selesai secara natural (maks 3.5 detik)
    if (bridgePromise) {
      await bridgePromise;
    } else if (activePrevSpeakPromise) {
      await Promise.race([
        activePrevSpeakPromise,
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);
    }

    addLog({
      level: 'ai',
      mode: aiResult.mode,
      text: aiResult.replyText,
      audioUrl: tts.audioUrl,
    });

    state.recentHistory.push({
      viewerName: job.viewerName,
      comment: job.comment,
      replyText: aiResult.replyText,
    });
    if (state.recentHistory.length > 5) state.recentHistory.shift();

    const speakId = `spk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const speechPromise = waitForSpeechCompletion(speakId, aiResult.replyText);

    broadcast({
      type: 'host_speak',
      speakId,
      viewerName: job.viewerName,
      avatarUrl: job.avatarUrl,
      comment: sanitizeCommentForStage(job.comment),
      replyText: aiResult.replyText,
      audioUrl: tts.audioUrl,
      mode: aiResult.mode,
      viewerAlreadyLeft: !state.activeViewers.has(job.viewerName.toLowerCase()),
    });
    broadcast({ type: 'ai_usage', aiUsage: ai.getUsageStats() });

    await speechPromise;
  } catch (err) {
    if (bridgeTimer) {
      clearTimeout(bridgeTimer);
      bridgeTimer = null;
    }
    addLog({ level: 'error', text: `Gagal memproses komentar: ${err.message}` });
  } finally {
    state.isProcessing = false;
    broadcast({ type: 'queue_update', queueLength: state.queue.length, activeComment: null });
    if (state.queue.length > 0) {
      setTimeout(processQueue, 400);
    }
  }
}

// Auth Endpoints for Admin Studio
app.get('/api/auth/me', (req, res) => {
  const session = getAdminSession(req);
  return res.json({
    ok: true,
    authEnabled: ADMIN_AUTH_ENABLED,
    authenticated: Boolean(session),
    username: session ? session.username : null,
  });
});

app.post('/api/auth/login', (req, res) => {
  if (!ADMIN_AUTH_ENABLED) {
    return res.json({ ok: true, username: getEffectiveAdminUsername() });
  }
  const rate = loginRateLimiter.check(req);
  if (rate.blocked) {
    return res.status(429).json({
      error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${rate.retryAfterSec} detik.`,
    });
  }

  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const remember = req.body?.remember !== false;

  const valid = verifyAdminCredentials({
    inputUsername: username,
    inputPassword: password,
    envUsername: ADMIN_ENV_USERNAME,
    envPassword: ADMIN_ENV_PASSWORD,
    overrideAuth: adminAuthOverride,
  });

  if (!valid) {
    const blockedSec = loginRateLimiter.recordFailure(req);
    return res.status(401).json({
      error: blockedSec
        ? `Username atau password salah. Tunggu ${blockedSec} detik sebelum mencoba lagi.`
        : 'Username atau password salah.',
    });
  }

  loginRateLimiter.reset(req);
  const effectiveUser = getEffectiveAdminUsername();
  const { token, maxAgeSec } = createSessionToken({
    username: effectiveUser,
    secret: runtimeSessionSecret,
    remember,
  });
  res.setHeader(
    'Set-Cookie',
    buildSessionCookieHeader({
      token,
      maxAgeSec,
      secure: isHttpsRequest(req),
    }),
  );
  addLog({ level: 'info', text: `Admin "${effectiveUser}" berhasil login ke Studio Kontrol.` });
  return res.json({ ok: true, username: effectiveUser });
});

app.post('/api/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', buildClearCookieHeader({ secure: isHttpsRequest(req) }));
  return res.json({ ok: true });
});

app.post('/api/auth/change-password', (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  const effectiveUser = getEffectiveAdminUsername();

  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
  }

  const validCurrent = verifyAdminCredentials({
    inputUsername: effectiveUser,
    inputPassword: currentPassword,
    envUsername: ADMIN_ENV_USERNAME,
    envPassword: ADMIN_ENV_PASSWORD,
    overrideAuth: adminAuthOverride,
  });
  if (!validCurrent) {
    return res.status(400).json({ error: 'Password lama tidak sesuai.' });
  }

  const { salt, hash } = hashPassword(newPassword);
  adminAuthOverride = {
    username: effectiveUser,
    salt,
    hash,
    envDigest: computeEnvDigest(ADMIN_ENV_USERNAME, ADMIN_ENV_PASSWORD),
    updatedAt: new Date().toISOString(),
  };
  saveRuntimeStateSync();

  const { token, maxAgeSec } = createSessionToken({
    username: effectiveUser,
    secret: runtimeSessionSecret,
    remember: true,
  });
  res.setHeader(
    'Set-Cookie',
    buildSessionCookieHeader({
      token,
      maxAgeSec,
      secure: isHttpsRequest(req),
    }),
  );
  addLog({ level: 'info', text: `Password login admin "${effectiveUser}" diperbarui.` });
  return res.json({ ok: true, username: effectiveUser });
});

// REST Endpoints for Admin Simulator & Manual Testing
app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: ai.isConfigured(),
    currentTheme: state.currentTheme,
    queueLength: state.queue.length,
    catalog: getResolvedCatalog(),
    tiktok: tiktokBridge.getStatus(),
    defaultVoice: state.defaultVoice,
    aiUsage: ai.getUsageStats(),
  });
});

app.get('/api/tiktok/status', (_req, res) => {
  res.json({ ok: true, tiktok: tiktokBridge.getStatus() });
});

app.post('/api/tiktok/connect', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  try {
    const tiktok = await tiktokBridge.connect(username);
    state.tiktokSession = { autoConnect: true, target: tiktok.username || username };
    saveRuntimeStateSync();
    return res.json({ ok: true, tiktok });
  } catch (err) {
    state.tiktokSession = { autoConnect: false, target: username || state.tiktokSession?.target || '' };
    scheduleSaveRuntimeState();
    return res.status(400).json({ error: err.message, tiktok: tiktokBridge.getStatus() });
  }
});

app.post('/api/tiktok/disconnect', async (_req, res) => {
  state.tiktokSession = {
    autoConnect: false,
    target: tiktokBridge.getStatus().username || state.tiktokSession?.target || '',
  };
  scheduleSaveRuntimeState();
  const tiktok = await tiktokBridge.disconnect();
  return res.json({ ok: true, tiktok });
});

app.get('/api/welcome-hook', (_req, res) => {
  res.json({ ok: true, welcomeHook: getNextWelcomeHook() });
});

async function handleViewerJoin({ viewerName, avatarUrl, source = 'sim' }) {
  const cleanName = String(viewerName || 'Tamu').trim().slice(0, 40);
  const resolvedAvatar = pickAvatarForName(cleanName, avatarUrl ? String(avatarUrl).trim() : '');
  const viewerInfo = registerActiveViewer(cleanName, resolvedAvatar, 'join', source);
  broadcast({
    type: 'viewer_join',
    viewerName: cleanName,
    avatarUrl: resolvedAvatar,
    visitCount: viewerInfo.visitCount,
    isReturningVisitor: viewerInfo.isReturningVisitor,
  });

  const greetText = buildVisitorJoinGreeting({
    viewerName: cleanName,
    spokenName: viewerInfo.spokenName,
    visitCount: viewerInfo.visitCount,
    lastGreeting: state.lastJoinGreeting,
    currentThemeName: state.currentTheme?.name || '',
  });
  state.lastJoinGreeting = greetText;

  addLog({
    level: 'info',
    text: viewerInfo.isReturningVisitor
      ? `@${cleanName} (panggil "${viewerInfo.spokenName}") masuk lagi ke gerai (kunjungan ke-${viewerInfo.visitCount}).`
      : `@${cleanName} (panggil "${viewerInfo.spokenName}") masuk ke gerai melalui pintu.`,
  });

  const isVirtual = source === 'virtual';
  const tiktokViewerCount = Number(tiktokBridge.getStatus().viewerCount || 0);
  const activeSpeakId = waitingSpeak?.speakId || '';
  const isIdleOrBattleSpeak = Boolean(waitingSpeak && /^(idle|btl|battle)-/.test(activeSpeakId));
  const isBusyReplyOrGreet = Boolean(waitingSpeak && !isIdleOrBattleSpeak);
  const lastQaAt = Math.max(state.lastCommentAt || 0, lastVirtualQuestionAt || 0);
  const isQuietRoom =
    state.activeViewers.size <= 5 &&
    tiktokViewerCount <= 8 &&
    state.queue.length === 0 &&
    !state.isProcessing &&
    !isPreparingPersonalGreet &&
    !isPreparingThemeSpill &&
    (source === 'sim' || isVirtual || Date.now() - state.lastCommentAt >= 5000);

  const canGreetAudio =
    isQuietRoom &&
    !state.humanHost.enabled &&
    !isBusyReplyOrGreet &&
    Date.now() - state.lastSpeechEndedAt >= 2500 &&
    Date.now() - lastQaAt >= 12000 &&
    (!isVirtual || (!waitingSpeak && Math.random() < 0.35 && Date.now() - state.lastTikTokGreetAt >= 24000)) &&
    (source !== 'tiktok' || Date.now() - state.lastTikTokGreetAt >= TIKTOK_JOIN_GREET_COOLDOWN_MS);

  if (canGreetAudio) {
    if (source === 'tiktok' || isVirtual) state.lastTikTokGreetAt = Date.now();
    if (waitingPromoVideo) {
      stopActivePromoVideo();
    }
    let spokenText = greetText;
    let audioUrl = null;
    let greetMode = viewerInfo.isReturningVisitor ? 'sapa-kembali' : 'sapa-masuk';

    const hasPronounceableName =
      Boolean(viewerInfo.spokenName) &&
      !/^(kak|tamu|penonton|\d+)$/i.test(viewerInfo.spokenName) &&
      /[a-zA-Z]{2,}/.test(viewerInfo.spokenName);

    // Dalam mode Hemat Token atau tamu virtual, sapaan masuk selalu pakai klip audio AI gratis (0 token TTS)
    const allowPersonalGreetTts = !isVirtual && (!state.defaultVoice.tokenSaverMode || PERSONAL_GREET_TTS);

    const canPersonalNameTts =
      allowPersonalGreetTts &&
      state.defaultVoice.useGeminiTts &&
      ai.isConfigured() &&
      ai.hasAvailableTtsQuota() &&
      hasPronounceableName &&
      (source === 'sim' || state.activeViewers.size <= 1 || Date.now() - state.lastPersonalGreetAt >= 12000);

    if (canPersonalNameTts) {
      isPreparingPersonalGreet = true;
      try {
        const tts = await ai.synthesizeSpeech(greetText);
        broadcast({ type: 'ai_usage', aiUsage: ai.getUsageStats() });
        // Anti-skip komentar: jika saat generate TTS tiba-tiba ada komentar masuk, batalkan sapaan agar komentar langsung dijawab
        const busyAfterTts = Boolean(waitingSpeak && !/^(idle|btl|battle)-/.test(waitingSpeak.speakId || ''));
        if (state.isProcessing || state.queue.length > 0 || busyAfterTts) {
          return {
            ok: true,
            viewerName: cleanName,
            spokenName: viewerInfo.spokenName,
            visitCount: viewerInfo.visitCount,
            isReturningVisitor: viewerInfo.isReturningVisitor,
            greetText,
            avatarUrl: resolvedAvatar,
            activeCount: state.activeViewers.size,
            skippedForComment: true,
          };
        }
        audioUrl = tts.audioUrl;
        state.lastPersonalGreetAt = Date.now();
        greetMode = viewerInfo.isReturningVisitor ? 'sapa-nama-kembali' : 'sapa-nama-sepi';
      } catch {
        // Fallback ke sapaan teks/klip jika TTS gagal
      } finally {
        isPreparingPersonalGreet = false;
      }
    }

    if (!audioUrl) {
      const cachedGreet = defaultVoices.pickNextClip('greet', state.lastGreetClipId);
      if (cachedGreet?.audioUrl) {
        state.lastGreetClipId = cachedGreet.id;
        spokenText = viewerInfo.isReturningVisitor ? greetText : cachedGreet.text;
        audioUrl = cachedGreet.audioUrl;
        greetMode = 'sapa-default-hemat';
      }
    }

    const speakId = `greet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    waitForSpeechCompletion(speakId, spokenText);
    addLog({ level: 'ai', mode: audioUrl ? greetMode : `${greetMode}-teks`, text: spokenText, audioUrl });
    broadcast({
      type: 'host_greet',
      speakId,
      viewerName: cleanName,
      spokenName: viewerInfo.spokenName,
      visitCount: viewerInfo.visitCount,
      isReturningVisitor: viewerInfo.isReturningVisitor,
      replyText: spokenText,
      audioUrl,
    });
  }

  return {
    ok: true,
    viewerName: cleanName,
    spokenName: viewerInfo.spokenName,
    visitCount: viewerInfo.visitCount,
    isReturningVisitor: viewerInfo.isReturningVisitor,
    greetText,
    avatarUrl: resolvedAvatar,
    activeCount: state.activeViewers.size,
  };
}

function handleViewerComment({ viewerName, avatarUrl, comment, forceSwitch = false, source = 'sim', preferredClipId = '' }) {
  const cleanName = String(viewerName || 'Penonton').trim().slice(0, 40);
  const resolvedAvatar = pickAvatarForName(cleanName, avatarUrl ? String(avatarUrl).trim() : '');
  const cleanComment = String(comment || '').trim().slice(0, 300);

  if (!cleanComment) {
    return { status: 400, error: 'Komentar tidak boleh kosong.' };
  }

  const gameCmd = state.game.enabled ? parseGameChatCommand(cleanComment) : null;
  const dedupeKey = `${cleanName.toLowerCase()}::${cleanComment.toLowerCase()}`;
  const now = Date.now();
  const prevAt = state.recentIncomingComments.get(dedupeKey) || 0;
  const dedupeWindowMs = gameCmd && source === 'sim' ? 450 : 5000;
  if (now - prevAt < dedupeWindowMs) {
    return { status: 200, ok: true, deduped: true, queued: state.queue.length };
  }
  state.recentIncomingComments.set(dedupeKey, now);
  if (!gameCmd && source !== 'virtual') {
    state.lastCommentAt = now;
  }
  if (state.recentIncomingComments.size > 100) {
    const oldestKey = state.recentIncomingComments.keys().next().value;
    state.recentIncomingComments.delete(oldestKey);
  }

  // Jalankan perintah Game (0ms tanpa antre AI) agar langsung responsif meski AI Host sedang berbicara
  if (gameCmd) {
    const safeStageComment = sanitizeCommentForStage(cleanComment);
    registerActiveViewer(cleanName, resolvedAvatar, 'comment', source);
    addLog({ level: 'demo', text: `[Game] @${cleanName}: ${safeStageComment}` });
    if (gameCmd.kind === 'avatar_action') {
      broadcast({
        type: 'game_avatar_action',
        viewerName: cleanName,
        avatarUrl: resolvedAvatar,
        action: gameCmd.action,
        label: gameCmd.label,
      });
      addGameProgress({ viewerName: cleanName, avatarUrl: resolvedAvatar, xpGain: 8, scoreGain: 10, source });
    } else if (gameCmd.kind === 'mood') {
      state.game.worldMood = gameCmd.mood;
      broadcast({
        type: 'game_avatar_action',
        viewerName: cleanName,
        avatarUrl: resolvedAvatar,
        action: 'heart',
        label: gameCmd.label,
      });
      addGameProgress({ viewerName: cleanName, avatarUrl: resolvedAvatar, xpGain: 10, scoreGain: 12, source });
    } else if (gameCmd.kind === 'battle_vote') {
      const b = state.game.battle;
      const voterKey = cleanName.toLowerCase();
      if (!b.voters.includes(voterKey)) {
        b.voters.push(voterKey);
        if (gameCmd.side === 'left') b.leftVotes += 1;
        else b.rightVotes += 1;
      }
      broadcast({
        type: 'game_avatar_action',
        viewerName: cleanName,
        avatarUrl: resolvedAvatar,
        action: 'jump',
        label: `Vote #${gameCmd.side === 'left' ? '1' : '2'}!`,
      });
      broadcast({
        type: 'game_battle_vote_fx',
        viewerName: cleanName,
        side: gameCmd.side,
        themeLabel: gameCmd.side === 'left' ? b.leftLabel : b.rightLabel,
      });
      addGameProgress({ viewerName: cleanName, avatarUrl: resolvedAvatar, xpGain: 12, scoreGain: 15, source });
    }
    return { status: 200, ok: true, instantGameCommand: true, queued: state.queue.length };
  }

  const maxQueue = source === 'tiktok' ? 8 : 5;
  if (state.queue.length >= maxQueue) {
    return { status: 429, error: `Antrean komentar penuh (maksimal ${maxQueue}).` };
  }

  state.queue.push({ viewerName: cleanName, avatarUrl: resolvedAvatar, comment: cleanComment, forceSwitch, source, preferredClipId });
  broadcast({ type: 'queue_update', queueLength: state.queue.length });
  processQueue();
  return { status: 200, ok: true, queued: state.queue.length };
}

const tiktokBridge = new TikTokLiveBridge({
  onStatusChange: (tiktokStatus) => {
    if (tiktokStatus.status === 'disconnected' || tiktokStatus.status === 'error') {
      for (const entry of Array.from(state.activeViewers.values())) {
        if (entry.source === 'tiktok') {
          removeActiveViewer(entry.viewerName);
        }
      }
    }
    broadcast({ type: 'tiktok_status', tiktok: tiktokStatus });
  },
  onStreamEnd: () => {
    state.tiktokSession = {
      autoConnect: false,
      target: state.tiktokSession?.target || '',
    };
    scheduleSaveRuntimeState();
  },
  onLog: (entry) => addLog(entry),
  onJoin: ({ viewerName, avatarUrl }) => {
    handleViewerJoin({ viewerName, avatarUrl, source: 'tiktok' }).catch(() => {});
  },
  onChat: ({ viewerName, avatarUrl, comment }) => {
    const result = handleViewerComment({ viewerName, avatarUrl, comment, forceSwitch: true, source: 'tiktok' });
    if (result?.status !== 200 && result?.error) {
      addLog({ level: 'warn', text: `Komentar @${viewerName} tidak diproses: ${result.error}` });
    }
  },
  onTouchViewer: ({ viewerName }) => touchActiveViewer(viewerName),
  onFollow: ({ viewerName, avatarUrl }) => {
    broadcast({ type: 'tiktok_follow', viewerName, avatarUrl });
    addGameProgress({
      viewerName,
      avatarUrl,
      xpGain: 20,
      scoreGain: 25,
      source: 'tiktok',
    });
  },
  onGift: ({ viewerName, avatarUrl, giftName, repeatCount, diamondCount }) => {
    addLog({
      level: 'info',
      text: `@${viewerName} mengirim ${repeatCount}x ${giftName}!`,
    });
    broadcast({
      type: 'tiktok_gift',
      viewerName,
      avatarUrl,
      giftName,
      repeatCount,
      diamondCount,
    });
    const valueWeight = Math.max(1, Number(diamondCount || 1) * Math.max(1, Number(repeatCount || 1)));
    addGameProgress({
      viewerName,
      avatarUrl,
      xpGain: Math.min(180, 25 + valueWeight * 15),
      scoreGain: 30 + valueWeight * 20,
      source: 'tiktok',
    });
  },
  onLike: ({ viewerName, avatarUrl, likeCount, totalLikeCount }) => {
    state.humanHost.likeCount = totalLikeCount > 0
      ? Math.max(state.humanHost.likeCount, totalLikeCount)
      : state.humanHost.likeCount + likeCount;
    broadcast({
      type: 'tiktok_like',
      viewerName,
      avatarUrl,
      likeCount,
      totalLikeCount: state.humanHost.likeCount,
    });
    const gain = Math.max(1, Math.min(30, Number(likeCount || 1)));
    addGameProgress({
      viewerName,
      avatarUrl,
      xpGain: gain * 2,
      likesGain: gain,
      scoreGain: gain,
      source: 'tiktok',
    });
  },
  onPresenceHeartbeat: ({ viewerCount, activeNames, isCompleteList }) => {
    const activeSet = new Set();
    for (const name of activeNames || []) {
      touchActiveViewer(name);
      activeSet.add(name.toLowerCase());
    }
    if (isCompleteList) {
      const now = Date.now();
      for (const [key, entry] of state.activeViewers.entries()) {
        if (entry.source !== 'tiktok') continue;
        // Beri jeda 18 detik untuk tamu yang baru masuk sebelum memakai daftar room lengkap
        if (now - entry.joinedAt < 18000) continue;
        if (viewerCount === 0 || !activeSet.has(key)) {
          removeActiveViewer(entry.viewerName);
          addLog({ level: 'info', text: `@${entry.viewerName} keluar dari gerai (meninggalkan room live).` });
        }
      }
    }
  },
});

// Keluarkan tamu TikTok maupun simulator yang sudah lama tidak aktif
setInterval(() => {
  const now = Date.now();
  for (const [, entry] of state.activeViewers.entries()) {
    if (entry.source === 'virtual') continue;
    const timeoutMs = entry.source === 'tiktok' ? TIKTOK_VIEWER_TIMEOUT_MS : SIM_VIEWER_TIMEOUT_MS;
    if (now - entry.lastSeenAt > timeoutMs) {
      removeActiveViewer(entry.viewerName);
      if (entry.source === 'tiktok') {
        addLog({ level: 'info', text: `@${entry.viewerName} keluar dari gerai (tidak lagi di room live).` });
      }
    }
  }
}, 10000);

// Auto-Crowd: 30 username TikTok realistis yang masuk bergantian & aktif bertanya (Rp 0 token LLM/TTS)
const VIRTUAL_CROWD_POOL = [
  'nadia.putri21', 'dimas_pratama99', 'salsabila.id_', 'fajar.wijaya07', 'putri_ayuningtyas',
  'rizky.saputra88', 'raras_craft', 'bagas.aditya98', 'tania_novita23', 'ilham.hidayat_',
  'citra.lestari04', 'aldi_maulana95', 'vina.oktaviani_', 'yoga.setiawan12', 'tiara_kusuma9',
  'hendra.kurnia_', 'sinta.maharani27', 'farhan_ramadhan8', 'wulan.sari11', 'dika_permana02',
  'ayu.puspita_', 'kevin.alamsyah19', 'larasati_dw', 'bayu.santoso05', 'mei_linawati8',
  'rama.pradipta_', 'novi_anggraini14', 'arif.budiman96', 'maya_kartika03', 'fikri.hakim24',
];
const VIRTUAL_QUESTION_POOL = [
  { text: 'Kak harga paket undangannya mulai berapa ya?', clipId: 'faq-harga-paket' },
  { text: 'Cara ordernya gimana kak?', clipId: 'faq-cara-order' },
  { text: 'Bisa coba gratis dulu nggak sebelum bayar?', clipId: 'faq-coba-gratis' },
  { text: 'Bayarnya lewat QRIS atau transfer bank bisa kak?', clipId: 'faq-pembayaran' },
  { text: 'Kalau tanggal acara mundur masih bisa diedit lagi?', clipId: 'faq-revisi-edit' },
  { text: 'Ada mode tanpa foto buat konsep syari nggak kak?', clipId: 'faq-privasi-syari' },
  { text: 'Selain nikah bisa buat acara ultah atau aqiqah?', clipId: 'faq-acara-lain' },
  { text: 'Bisa import tamu Excel sama ada amplop digitalnya?', clipId: 'faq-tamu-amplop' },
  { text: 'Katalog temanya total ada berapa banyak kak?', clipId: 'faq-katalog-tema' },
  { text: 'Ini jualan undangan digital ya kak? Mulai berapa?', clipId: 'casual-jualan' },
  { text: 'Bisa pakai lagu favorit sendiri nggak kak?', clipId: 'idle-product-music-guest-1' },
  { text: 'Ada fitur QR Check-in buat di gedung nggak?', clipId: 'idle-rsvp-checkin-1' },
  { text: 'Tamu undangan harus download aplikasi dulu kak?', clipId: 'idle-product-overview-1' },
  { text: 'Bisa pakai custom link nama sendiri nggak?', clipId: 'idle-custom-link-1' },
  { text: 'Spil tema adat Jawa dong kak!', clipId: 'spill-traditional' },
  { text: 'Ada tema Diorama 3D kayak Roblox nggak kak?', clipId: 'spill-diorama-3d' },
  { text: 'Mau lihat tema Interactive Room Bali atau Jogja kak', clipId: 'spill-interactive-room' },
  { text: 'Spil tema Wedflix Netflix atau Spotify dong!', clipId: 'spill-social-platform' },
  { text: 'Ada tema model IG Story nggak kak?', clipId: 'spill-ig-story' },
  { text: 'Lihat tema mewah Royal Classic atau buku dong', clipId: 'spill-royal-classic' },
  { text: 'Spil tema minimalis Lux Series yang 40rb kak', clipId: 'spill-lux-series' },
  { text: 'Ada tema sinematik Story Canvas kayak Makkah?', clipId: 'spill-story-canvas' },
  { text: 'Spil tema Vintage kaset Vinyl dong kak!', clipId: 'spill-vintage-retro' },
  { text: 'Ada tema Wayang atau Adat Sunda nggak?', clipId: 'spill-traditional' },
  { text: 'Spil tema bagian galeri foto & RSVP dong kak', clipId: 'idle-product-features-2' },
  { text: 'Ada tema Islami Mihrab tanpa foto nggak kak?', clipId: 'spill-ig-story' },
  { text: 'Spil tema game atau bola kak buat cowok', clipId: 'spill-game-sport' },
  { text: 'Ada tema sketsa tangan Sketch Journey nggak?', clipId: 'spill-sketch-journey' },
  { text: 'Lihat tema Pocket Pop retro gemas dong kak', clipId: 'spill-pocket-pop' },
  { text: 'Spil tema Playful yang ceria warna-warni kak', clipId: 'spill-playful' },
];
const VIRTUAL_CROWD_ACTIONS = [
  { action: 'dance', label: '!joget' },
  { action: 'jump', label: '!lompat' },
  { action: 'spin', label: '!putar' },
  { action: 'heart', label: '!hati' },
  { action: 'wave', label: '!dadah' },
  { action: 'cheer', label: '!hore' },
];
let lastVirtualJoinAt = 0;
let lastVirtualActionAt = 0;
let lastVirtualQuestionAt = 0;
let lastVirtualNameIdx = -1;
const recentVirtualQuestionIndices = [];

function pickNextVirtualQuestion() {
  const recentSet = new Set(recentVirtualQuestionIndices.slice(-12));
  const candidates = [];
  for (let i = 0; i < VIRTUAL_QUESTION_POOL.length; i++) {
    if (!recentSet.has(i)) candidates.push(i);
  }
  const pool = candidates.length > 0 ? candidates : VIRTUAL_QUESTION_POOL.map((_, i) => i);
  const chosenIdx = pool[Math.floor(Math.random() * pool.length)] ?? 0;
  recentVirtualQuestionIndices.push(chosenIdx);
  if (recentVirtualQuestionIndices.length > 16) recentVirtualQuestionIndices.shift();
  return VIRTUAL_QUESTION_POOL[chosenIdx];
}

function runAutoCrowdTick() {
  if (!hasActiveStageClients()) return;
  const now = Date.now();
  const entries = Array.from(state.activeViewers.values());
  const virtualEntries = entries.filter((e) => e.source === 'virtual');
  const realEntries = entries.filter((e) => e.source !== 'virtual');
  const tiktokViewerCount = Number(tiktokBridge.getStatus().viewerCount || 0);

  if (!state.game.autoCrowdEnabled) {
    for (const v of virtualEntries) {
      removeActiveViewer(v.viewerName);
    }
    return;
  }

  // Jika penonton asli sudah >= 5, hentikan tamu virtual & keluarkan bertahap memberi ruang
  if (realEntries.length >= 5 || tiktokViewerCount >= 5) {
    if (virtualEntries.length > 0) {
      removeActiveViewer(virtualEntries[0].viewerName);
    }
    return;
  }

  // Keluarkan tamu virtual yang masa mampirnya habis atau jika total melebihi 4
  const expired = virtualEntries
    .filter((v) => v.stayUntil > 0 && now >= v.stayUntil)
    .sort((a, b) => a.joinedAt - b.joinedAt);
  if (expired.length > 0) {
    removeActiveViewer(expired[0].viewerName);
    addLog({ level: 'info', text: `@${expired[0].viewerName} selesai mampir & keluar dari gerai.` });
    return;
  }
  if (state.activeViewers.size >= 5 && virtualEntries.length > 0) {
    virtualEntries.sort((a, b) => a.joinedAt - b.joinedAt);
    removeActiveViewer(virtualEntries[0].viewerName);
    return;
  }

  // Masukkan 1 tamu virtual bergantian bila penonton aktif < 4 (aman di bawah batas 5)
  if (state.activeViewers.size < 4 && now - lastVirtualJoinAt >= 10000) {
    lastVirtualJoinAt = now;
    const activeKeys = new Set(Array.from(state.activeViewers.keys()));
    let pickedName = '';
    for (let step = 0; step < VIRTUAL_CROWD_POOL.length; step++) {
      const idx = (lastVirtualNameIdx + 1 + Math.floor(Math.random() * 5) + step) % VIRTUAL_CROWD_POOL.length;
      const candidate = VIRTUAL_CROWD_POOL[idx];
      if (!activeKeys.has(candidate.toLowerCase())) {
        lastVirtualNameIdx = idx;
        pickedName = candidate;
        break;
      }
    }
    if (pickedName) {
      handleViewerJoin({ viewerName: pickedName, source: 'virtual' }).catch(() => {});
      return;
    }
  }

  // Tamu virtual aktif bertanya / vote / main di panggung secara bergantian (0 token Gemini)
  const questionCooldownMs = 26000;
  if (
    virtualEntries.length > 0 &&
    !state.humanHost.enabled &&
    !state.isProcessing &&
    state.queue.length === 0 &&
    !waitingSpeak &&
    !waitingPromoVideo &&
    now - state.lastCommentAt >= 16000 &&
    now - lastVirtualQuestionAt >= questionCooldownMs
  ) {
    lastVirtualQuestionAt = now;
    const asker = virtualEntries[Math.floor(Math.random() * virtualEntries.length)];
    if (state.game.enabled && state.game.battle?.active) {
      const voteCmd = Math.random() < 0.5 ? '1' : '2';
      handleViewerComment({
        viewerName: asker.viewerName,
        avatarUrl: asker.avatarUrl,
        comment: voteCmd,
        source: 'virtual',
      });
      return;
    }
    if (state.game.enabled && state.game.playMode) {
      const playCmds = ['!joget', '!lompat', '!putar', '!hati', '!hore'];
      const chosenCmd = playCmds[Math.floor(Math.random() * playCmds.length)];
      handleViewerComment({
        viewerName: asker.viewerName,
        avatarUrl: asker.avatarUrl,
        comment: chosenCmd,
        source: 'virtual',
      });
      return;
    }
    const qItem = pickNextVirtualQuestion();
    handleViewerComment({
      viewerName: asker.viewerName,
      avatarUrl: asker.avatarUrl,
      comment: qItem.text,
      preferredClipId: qItem.clipId,
      forceSwitch: true,
      source: 'virtual',
    });
    return;
  }

  // Sesekali gerakkan avatar tamu virtual (joget / lompat / hati) biar panggung terasa hidup
  const emoteCooldown = state.game.playMode ? 7500 : 14000;
  if (virtualEntries.length > 0 && !state.isProcessing && now - lastVirtualActionAt >= emoteCooldown) {
    lastVirtualActionAt = now;
    const actor = virtualEntries[Math.floor(Math.random() * virtualEntries.length)];
    const act = VIRTUAL_CROWD_ACTIONS[Math.floor(Math.random() * VIRTUAL_CROWD_ACTIONS.length)];
    broadcast({
      type: 'game_avatar_action',
      viewerName: actor.viewerName,
      avatarUrl: actor.avatarUrl,
      action: act.action,
      label: act.label,
    });
  }
}
setInterval(runAutoCrowdTick, 6500);

// Mode Standby Auto-Pilot: acak aktivitas saat live ditinggal (War Katalog <-> Mode Asyik <-> Pamer Katalog)
let lastStandbySwitchAt = 0;
let standbyNextDelayMs = 42000;
const STANDBY_ACTIVITIES = ['war', 'play', 'catalog'];

async function executeStandbyActivity(forcedActivity = '') {
  const g = state.game;
  if (!g.enabled || !g.standbyAutoPilot || state.humanHost.enabled) return null;
  if (!forcedActivity && (isAnyHostSpeechBusy() || idleTickBusy)) return null;
  const pool = STANDBY_ACTIVITIES.filter((m) => m !== g.standbyActivity);
  const chosen = forcedActivity || pool[Math.floor(Math.random() * pool.length)] || 'catalog';

  g.standbyActivity = chosen;
  lastStandbySwitchAt = Date.now();
  standbyNextDelayMs = 38000 + Math.floor(Math.random() * 18000);
  if (waitingPromoVideo) stopActivePromoVideo();

  if (chosen === 'war') {
    g.playMode = false;
    const battle = startThemeBattle();
    addLog({
      level: 'demo',
      text: `[Standby Acak] War Katalog: [1] ${battle?.leftLabel || 'Tema 1'} vs [2] ${battle?.rightLabel || 'Tema 2'}`,
    });
    if (g.cameraAutoRandom) broadcast({ type: 'game_camera_angle', random: true });
    return chosen;
  }

  if (chosen === 'play') {
    g.battle.active = false;
    g.playMode = true;
    state.activeChoices = null;
    broadcast({ type: 'game_state', game: getGamePublicState() });
    if (g.cameraAutoRandom) broadcast({ type: 'game_camera_angle', random: true });
    broadcast({ type: 'game_party', triggeredBy: 'Standby' });
    addLog({ level: 'demo', text: '[Standby Acak] Mode Asyik — fokus arena taman 3D & joget bersama!' });

    const activeList = Array.from(state.activeViewers.values()).slice(0, 3);
    activeList.forEach((v, idx) => {
      setTimeout(() => {
        if (!state.game.playMode || state.isProcessing || isViewerReplyActive()) return;
        const act = VIRTUAL_CROWD_ACTIONS[Math.floor(Math.random() * VIRTUAL_CROWD_ACTIONS.length)];
        broadcast({
          type: 'game_avatar_action',
          viewerName: v.viewerName,
          avatarUrl: v.avatarUrl,
          action: act.action,
          label: act.label,
        });
      }, 600 + idx * 700);
    });

    if (state.defaultVoice.idleEnabled && !waitingSpeak && !state.isProcessing && state.queue.length === 0) {
      const playIds = ['idle-game-commands-1', 'idle-game-levelup-1', 'idle-tap-like-2']
        .filter((id) => defaultVoices.getClipById(id)?.audioUrl);
      const cid = playIds.length > 0 ? playIds[Math.floor(Math.random() * playIds.length)] : null;
      triggerIdleClip({ clipId: cid, manual: false });
    }
    return chosen;
  }

  // chosen === 'catalog'
  g.battle.active = false;
  g.playMode = false;
  broadcast({ type: 'game_state', game: getGamePublicState() });
  if (g.cameraAutoRandom) broadcast({ type: 'game_camera_angle', random: true });
  addLog({ level: 'demo', text: '[Standby Acak] Mode Pamer Katalog — sepil tema & fitur undangan.' });
  await triggerAutoSpillDemo();
  return chosen;
}

setInterval(() => {
  const g = state.game;
  if (!g.enabled || !g.standbyAutoPilot || state.humanHost.enabled) return;
  if (!hasActiveStageClients()) return;
  if (idleTickBusy || isAnyHostSpeechBusy()) return;
  const now = Date.now();
  const lastQaAt = Math.max(state.lastCommentAt || 0, lastVirtualQuestionAt || 0);
  if (now - lastQaAt < 25000) return;
  if (now - state.lastSpeechEndedAt < 12000) return;
  if (now - lastStandbySwitchAt < standbyNextDelayMs) return;

  executeStandbyActivity().catch(() => {});
}, 5000);

app.post('/api/simulate-join', async (req, res) => {
  const result = await handleViewerJoin({
    viewerName: req.body?.viewerName || 'Tamu',
    avatarUrl: req.body?.avatarUrl || '',
    source: 'sim',
  });
  return res.json(result);
});

app.post('/api/simulate-leave', (req, res) => {
  let viewerName = String(req.body?.viewerName || '').trim().slice(0, 40);
  if (viewerName) {
    removeActiveViewer(viewerName);
  } else if (state.activeViewers.size > 0) {
    const entries = Array.from(state.activeViewers.values());
    const chosen = entries[0];
    viewerName = chosen.viewerName;
    removeActiveViewer(viewerName);
  }
  addLog({
    level: 'info',
    text: viewerName
      ? `@${viewerName} keluar dari live & berjalan keluar gerai.`
      : 'Mengeluarkan 1 tamu terlama dari gerai.',
  });
  return res.json({ ok: true, viewerName: viewerName || null, activeCount: state.activeViewers.size });
});

app.post('/api/simulate-comment', (req, res) => {
  const result = handleViewerComment({
    viewerName: req.body?.viewerName || 'Penonton',
    avatarUrl: req.body?.avatarUrl || '',
    comment: req.body?.comment || '',
    forceSwitch: Boolean(req.body?.forceSwitch),
    source: 'sim',
  });
  if (result.status !== 200) {
    return res.status(result.status).json({ error: result.error });
  }
  return res.json({
    ok: true,
    queued: result.queued,
    instantGameCommand: Boolean(result.instantGameCommand),
    deduped: Boolean(result.deduped),
  });
});

function switchManualDemo(themeId, { source = 'manual', speak = true } = {}) {
  const catalog = getResolvedCatalog();
  const theme = catalog.find((t) => t.id === themeId);
  if (!theme) return null;

  ensureCatalogVisibleForSpill({ exitBattle: true });
  state.activeChoices = null;
  stopActivePromoVideo();
  state.currentTheme = theme;
  state.highlightNote = theme.promo_price ? `${theme.category} • ${theme.promo_price}` : theme.category;
  state.lastThemeSwitchAt = Date.now();
  broadcast({
    type: 'show_demo',
    theme: state.currentTheme,
    highlightNote: state.highlightNote,
  });
  addLog({
    level: 'demo',
    text: source === 'phone-picker'
      ? `Dipilih dari layar HP: ${theme.name} (${theme.category})`
      : source === 'stage-auto-recover'
        ? `Auto-pulih dari tema terkendala ke: ${theme.name}`
        : `Manual switch ke: ${theme.name}`,
  });
  scheduleSaveRuntimeState();

  if (speak !== false) {
    speakThemePitch(theme, {
      source: source === 'phone-picker' ? 'phone-picker' : 'manual-katalog',
      isAutoSpill: false,
    }).catch(() => {});
  }
  return theme;
}

app.post('/api/manual-demo', (req, res) => {
  const themeId = String(req.body?.themeId || '');
  const source = String(req.body?.source || 'manual');
  const theme = switchManualDemo(themeId, {
    source,
    speak: req.body?.speak !== false,
  });
  if (!theme) {
    return res.status(404).json({ error: 'Tema tidak ditemukan di catalog.json' });
  }
  return res.json({ ok: true, theme });
});

app.post('/api/control-demo', (req, res) => {
  const action = String(req.body?.action || 'open');
  const section = req.body?.section ? String(req.body.section) : null;
  broadcast({ type: 'control_demo', action, section });
  addLog({ level: 'demo', text: `Manual kontrol: ${action}${section ? ` -> ${section}` : ''}` });
  return res.json({ ok: true, action, section });
});

app.post('/api/show-card', (req, res) => {
  const cardId = String(req.body?.cardId || '');
  const cards = loadFaqCards(FAQ_MD_PATH);
  const card = cards.find((c) => c.id === cardId);
  if (!card) {
    return res.status(404).json({ error: 'Kartu FAQ tidak ditemukan di faq-popups.md' });
  }
  broadcast({ type: 'show_info_card', card });
  addLog({ level: 'demo', text: `Manual kartu melayang: ${card.title}` });
  return res.json({ ok: true, card });
});

app.post('/api/bgm-control', (req, res) => {
  const validTracks = ['upbeat-pop', 'happy-acoustic', 'electro-groove', 'cozy-lofi', 'party-arcade', 'custom'];
  if (typeof req.body?.enabled === 'boolean') {
    state.bgm.enabled = req.body.enabled;
  }
  if (typeof req.body?.volume === 'number' && Number.isFinite(req.body.volume)) {
    state.bgm.volume = Math.max(0, Math.min(1, req.body.volume));
  }
  if (typeof req.body?.track === 'string' && validTracks.includes(req.body.track)) {
    if (req.body.track === 'custom' && !state.bgm.customAudioUrl) {
      return res.status(400).json({ error: 'Belum ada file musik custom yang diupload.' });
    }
    state.bgm.track = req.body.track;
  }
  if (typeof req.body?.autoRotate === 'boolean') {
    state.bgm.autoRotate = req.body.autoRotate;
  }
  broadcast({ type: 'bgm_control', bgm: state.bgm });
  scheduleSaveRuntimeState();
  addLog({
    level: 'info',
    text: `Musik BGM: ${state.bgm.enabled ? 'Aktif' : 'Nonaktif'} | ${state.bgm.track} (${Math.round(state.bgm.volume * 100)}%)${state.bgm.autoRotate ? ' [Auto Ganti]' : ''}`,
  });
  return res.json({ ok: true, bgm: state.bgm });
});

app.post('/api/bgm-upload', (req, res) => {
  const dataUrl = String(req.body?.dataUrl || '');
  const match = dataUrl.match(/^data:audio\/(mpeg|mp3|wav|x-wav|ogg|aac|mp4|x-m4a);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    return res.status(400).json({ error: 'Format audio harus MP3, WAV, OGG, M4A, atau AAC.' });
  }
  const rawType = match[1].toLowerCase();
  const extMap = { mpeg: 'mp3', mp3: 'mp3', wav: 'wav', 'x-wav': 'wav', ogg: 'ogg', aac: 'aac', mp4: 'm4a', 'x-m4a': 'm4a' };
  const ext = extMap[rawType] || 'mp3';
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 10 * 1024 * 1024) {
    return res.status(400).json({ error: 'Ukuran audio maksimal 10 MB.' });
  }

  fs.mkdirSync(BGM_DIR, { recursive: true });
  const filename = `custom-bgm.${ext}`;
  fs.writeFileSync(path.join(BGM_DIR, filename), buf);

  const fileNameLabel = String(req.body?.fileName || 'Musik Custom').trim().slice(0, 60) || 'Musik Custom';
  state.bgm.customAudioUrl = `/bgm/${filename}?v=${Date.now()}`;
  state.bgm.customAudioName = fileNameLabel;
  state.bgm.track = 'custom';
  state.bgm.enabled = true;
  state.bgm.autoRotate = false;
  broadcast({ type: 'bgm_control', bgm: state.bgm });
  scheduleSaveRuntimeState();
  addLog({ level: 'info', text: `Musik latar custom "${fileNameLabel}" dipasang (${Math.round(state.bgm.volume * 100)}%).` });
  return res.json({ ok: true, bgm: state.bgm });
});

function triggerBattleClip({ clipId = null, manual = false } = {}) {
  const clip = clipId
    ? defaultVoices.getClipById(clipId)
    : defaultVoices.pickNextClip('battle', state.lastBattleClipId);

  if (!clip) return null;
  if (!clip.audioUrl && !manual && !state.defaultVoice.allowBrowserTts) return null;

  state.lastBattleClipId = clip.id;
  const speakId = `btl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  waitForSpeechCompletion(speakId, clip.text);

  addLog({
    level: 'ai',
    mode: manual ? 'manual-battle' : 'auto-battle',
    text: clip.text,
    audioUrl: clip.audioUrl,
  });
  broadcast({
    type: 'host_idle',
    speakId,
    clipId: clip.id,
    topic: 'battle',
    isBattleVoice: true,
    replyText: clip.text,
    audioUrl: clip.audioUrl,
  });
  return clip;
}

function triggerIdleClip({ clipId = null, topic = null, manual = false } = {}) {
  if (!manual && (state.isProcessing || state.queue.length > 0 || waitingSpeak || waitingPromoVideo)) {
    return null;
  }
  const clip = clipId
    ? defaultVoices.getClipById(clipId)
    : defaultVoices.pickNextClip('idle', state.lastIdleClipId, topic);

  if (!clip) return null;
  if (!clip.audioUrl && !manual) return null;

  state.lastIdleClipId = clip.id;
  const speakId = `idle-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  waitForSpeechCompletion(speakId, clip.text);

  addLog({
    level: 'ai',
    mode: manual ? `manual-${clip.topic}` : `auto-${clip.topic}`,
    text: clip.text,
    audioUrl: clip.audioUrl,
  });
  broadcast({
    type: 'host_idle',
    speakId,
    clipId: clip.id,
    topic: clip.topic,
    replyText: clip.text,
    audioUrl: clip.audioUrl,
  });
  return clip;
}

const FEATURED_SPILL_THEME_IDS = [
  'cozy-roblox', 'pendopo-jawa', 'serambi-masjid',
  'room-bali', 'room-jogja', 'room-japan',
  'canvas-kyoto', 'canvas-eiffel',
  'wayang', 'adat-jawa-emas',
  'story-vogue', 'story-mihrab',
  'netflix', 'spotify', 'tiktok',
  'spesial-08', 'buku', 'vogue',
  'pearl-grey-lux', 'sage-lux',
  'postage-map', 'chalkboard',
  'retro-vinyl', 'candy-land', 'real-madrid',
];
const AUTO_SPILL_SECTIONS = ['couple', 'event', 'gallery', 'rsvp', 'gift'];
const themePitchAudioCache = new Map();
let themeSpillSpeakSeq = 0;

async function speakThemePitch(theme, { source = 'manual-katalog', isAutoSpill = false } = {}) {
  if (!theme) return null;
  if (state.humanHost.enabled) return null;
  if (state.isProcessing || state.queue.length > 0) return null;
  if (waitingPromoVideo) return null;
  if (!isAutoSpill && state.defaultVoice.speakOnThemeSelect === false) return null;
  if (isAutoSpill && !state.defaultVoice.idleEnabled) return null;

  const seq = ++themeSpillSpeakSeq;
  const rawPitch = buildThemePitch({ theme, mode: 'spill', orderCta: ai.orderCta });
  const safePitch = sanitizeReplyForTikTokLive(rawPitch, {
    sellingChannel: SELLING_CHANNEL,
    safeMode: TIKTOK_SAFE_MODE,
  });

  let spokenText = safePitch;
  let audioUrl = null;
  let modeLabel = isAutoSpill ? 'auto-spill-produk' : 'manual-spill-produk';

  const cached = themePitchAudioCache.get(theme.id);
  if (cached?.audioUrl && cached.filePath && fs.existsSync(cached.filePath)) {
    spokenText = cached.text;
    audioUrl = cached.audioUrl;
    modeLabel = isAutoSpill ? 'auto-spill-cache' : 'manual-spill-cache';
  } else {
    const canSynthesizeThemeTts =
      !state.defaultVoice.tokenSaverMode &&
      state.defaultVoice.useGeminiTts &&
      ai.isConfigured() &&
      ai.hasAvailableTtsQuota();

    if (canSynthesizeThemeTts) {
      isPreparingThemeSpill = true;
      try {
        const tts = await ai.synthesizeSpeech(safePitch);
        broadcast({ type: 'ai_usage', aiUsage: ai.getUsageStats() });
        if (seq !== themeSpillSpeakSeq || state.isProcessing || state.queue.length > 0 || state.humanHost.enabled || waitingPromoVideo) {
          return null;
        }
        if (tts?.audioUrl) {
          audioUrl = tts.audioUrl;
          themePitchAudioCache.set(theme.id, {
            text: safePitch,
            audioUrl: tts.audioUrl,
            filePath: tts.filePath || '',
          });
          syncTtsQuotaBanner();
          modeLabel = isAutoSpill ? 'auto-spill-gemini' : `spill-${source}`;
        }
      } catch {
        syncTtsQuotaBanner();
      } finally {
        isPreparingThemeSpill = false;
      }
    }
  }

  if (!audioUrl) {
    const famClip = defaultVoices.getClipForThemeCategory(theme.category);
    const altIdsByCategory = {
      'Diorama 3D': ['idle-theme-3d-1', 'idle-rsvp-checkin-1', 'idle-product-tiers-1'],
      'Interactive Room': ['idle-theme-3d-1', 'idle-rsvp-checkin-1', 'idle-custom-link-1'],
      'Story Canvas': ['idle-theme-3d-1', 'idle-product-tiers-1', 'idle-edit-anytime-1'],
      Traditional: ['idle-theme-traditional-1', 'idle-edit-anytime-1', 'idle-product-music-guest-1'],
      'IG Story': ['idle-theme-igstory-1', 'idle-syari-nofoto-1', 'idle-custom-link-1'],
      'Lux Series': ['idle-syari-nofoto-1', 'idle-product-tiers-1', 'idle-instant-qris-1'],
      Playful: ['idle-nonwedding-1', 'idle-product-trial-1', 'idle-edit-anytime-1'],
    };
    const generalProductIds = [
      'idle-product-overview-1', 'idle-product-features-2', 'idle-edit-anytime-1',
      'idle-product-music-guest-1', 'idle-instant-qris-1', 'idle-custom-link-1', 'idle-product-trial-1',
    ];
    let chosenClip = famClip;
    if (famClip?.audioUrl && famClip.id === state.lastSpillClipId) {
      const altPool = [...(altIdsByCategory[theme.category] || []), ...generalProductIds]
        .map((id) => defaultVoices.getClipById(id))
        .filter((c) => c?.audioUrl && c.id !== state.lastSpillClipId);
      if (altPool.length > 0) {
        chosenClip = altPool[Math.floor(Math.random() * altPool.length)];
      }
    }
    if (chosenClip?.audioUrl) {
      audioUrl = chosenClip.audioUrl;
      spokenText = chosenClip.text;
      state.lastSpillClipId = chosenClip.id;
      modeLabel = isAutoSpill ? `auto-${chosenClip.id}` : `manual-${chosenClip.id}`;
      addLog({ level: 'demo', text: `Poin tema (${theme.name}): ${safePitch}` });
    } else if (isAutoSpill) {
      return triggerIdleClip({ topic: 'produk', manual: false }) || triggerIdleClip({ manual: false });
    } else if (!state.defaultVoice.allowBrowserTts) {
      modeLabel = `spill-${source}-teks`;
    }
  }

  if (seq !== themeSpillSpeakSeq || state.isProcessing || state.queue.length > 0 || state.humanHost.enabled || waitingPromoVideo) {
    return null;
  }

  const speakId = `spill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  waitForSpeechCompletion(speakId, spokenText);
  addLog({
    level: 'ai',
    mode: modeLabel,
    text: spokenText,
    audioUrl,
  });
  broadcast({
    type: 'host_idle',
    speakId,
    topic: 'spill-tema',
    themeId: theme.id,
    themeCategory: theme.category,
    replyText: spokenText,
    audioUrl,
  });
  return { speakId, text: spokenText, audioUrl, mode: modeLabel };
}

let autoSpillSeq = 0;

async function triggerAutoSpillDemo() {
  const catalog = getResolvedCatalog();
  if (catalog.length === 0) return null;

  const seq = ++autoSpillSeq;
  const featured = FEATURED_SPILL_THEME_IDS
    .map((id) => catalog.find((t) => t.id === id))
    .filter(Boolean);
  const pool = featured.length > 0 ? featured : catalog;
  const candidates = pool.filter(
    (t) => t.id !== state.currentTheme?.id && t.id !== state.lastAutoThemeId,
  );
  const chosen = (candidates.length > 0 ? candidates : pool)[
    Math.floor(Math.random() * (candidates.length > 0 ? candidates.length : pool.length))
  ];

  if (chosen) {
    state.lastAutoThemeId = chosen.id;
    state.activeChoices = null;
    state.currentTheme = chosen;
    state.highlightNote = chosen.promo_price ? `${chosen.category} • ${chosen.promo_price}` : chosen.category;
    state.lastThemeSwitchAt = Date.now();
    broadcast({
      type: 'show_demo',
      theme: state.currentTheme,
      highlightNote: state.highlightNote,
    });
    addLog({ level: 'demo', text: `Auto-spill undangan: ${chosen.name} (${chosen.category})` });

    const targetSection = AUTO_SPILL_SECTIONS[Math.floor(Math.random() * AUTO_SPILL_SECTIONS.length)];
    setTimeout(() => {
      if (seq !== autoSpillSeq || state.isProcessing || state.queue.length > 0 || waitingPromoVideo || isViewerReplyActive()) return;
      broadcast({ type: 'control_demo', action: 'open', section: null });
    }, 1100);
    setTimeout(() => {
      if (seq !== autoSpillSeq || state.isProcessing || state.queue.length > 0 || waitingPromoVideo || isViewerReplyActive()) return;
      broadcast({ type: 'control_demo', action: 'goto_section', section: targetSection });
    }, 2900);

    return await speakThemePitch(chosen, { source: 'auto-spill', isAutoSpill: true });
  }

  return triggerIdleClip({ topic: 'produk', manual: false }) || triggerIdleClip({ manual: false });
}

async function triggerPromoVideo({ id = null, variant = null, pool = null, manual = false } = {}) {
  if (kontenSync.getItems().length === 0) {
    await kontenSync.ensureSynced();
  }
  const item = id
    ? kontenSync.getItemById(id, variant)
    : kontenSync.pickNextPromo({
        pool: pool || state.defaultVoice.videoPool,
        lastId: state.lastPromoVideoId,
      });

  if (!item || !item.videoUrl) return null;

  state.lastPromoVideoId = item.id;
  const catalog = getResolvedCatalog();
  const matchedTheme = item.slug ? catalog.find((t) => t.id === item.slug) : null;
  if (matchedTheme) {
    state.currentTheme = matchedTheme;
    state.highlightNote = matchedTheme.category;
  }

  const videoPlayId = `vid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const subtitleText =
    item.hook ||
    `Spill ${item.title} — lebih dari 100 tema undangan digital mulai 40 ribuan, bisa coba gratis dulu!`;

  if (state.defaultVoice.videoAudioMode === 'ai-voice') {
    triggerIdleClip({ topic: 'produk', manual: false });
  } else {
    waitForPromoVideoCompletion(videoPlayId, 45000);
  }

  addLog({
    level: 'demo',
    text: `${manual ? 'Putar' : 'Auto-spill'} video promo: ${item.title} (${item.section})`,
  });
  broadcast({
    type: 'play_promo_video',
    videoPlayId,
    id: item.id,
    title: item.title,
    category: item.category,
    section: item.section,
    slug: item.slug,
    hook: subtitleText,
    videoUrl: item.videoUrl,
    audioMode: state.defaultVoice.videoAudioMode,
    theme: matchedTheme || null,
  });
  return item;
}

// Idle Loop: saat tidak ada penonton tetap di lobi pakai suara AI default (tanpa video promo/iklan random)
let idleTickBusy = false;
setInterval(async () => {
  if (idleTickBusy) return;

  // Mode Host Asli: jangan pernah memutar suara AI atau video promo menimpa suara host!
  if (state.humanHost.enabled) {
    if (
      state.humanHost.autoRotateCatalog &&
      hasActiveStageClients() &&
      !state.isProcessing &&
      Date.now() - state.lastHumanAutoRotateAt >= state.humanHost.autoRotateSeconds * 1000
    ) {
      state.lastHumanAutoRotateAt = Date.now();
      const catalog = getResolvedCatalog();
      const featured = FEATURED_SPILL_THEME_IDS.map((id) => catalog.find((t) => t.id === id)).filter(Boolean);
      const pool = featured.length > 0 ? featured : catalog;
      const candidates = pool.filter((t) => t.id !== state.currentTheme?.id && t.id !== state.lastAutoThemeId);
      const chosen = (candidates.length > 0 ? candidates : pool)[
        Math.floor(Math.random() * (candidates.length > 0 ? candidates.length : pool.length))
      ];
      if (chosen) {
        state.lastAutoThemeId = chosen.id;
        state.activeChoices = null;
        state.currentTheme = chosen;
        state.highlightNote = chosen.category;
        state.lastThemeSwitchAt = Date.now();
        broadcast({ type: 'show_demo', theme: state.currentTheme, highlightNote: state.highlightNote });
      }
    }
    return;
  }

  if (!state.defaultVoice.idleEnabled && !state.defaultVoice.autoSpillEnabled) return;
  if (stageClients.size === 0) return;
  if (state.isProcessing || state.queue.length > 0 || waitingSpeak || waitingPromoVideo || isPreparingPersonalGreet || isPreparingThemeSpill) return;
  if (Date.now() - state.lastSpeechEndedAt < state.defaultVoice.idleIntervalSeconds * 1000) return;

  idleTickBusy = true;
  try {
    // Saat mode Perang 2 Tema (Battle) aktif: putar suara khusus MC Battle & jangan auto-spill tema lain!
    if (state.game.enabled && state.game.battle.active) {
      if (state.defaultVoice.idleEnabled) {
        triggerBattleClip({ manual: false });
      }
      return;
    }

    // Saat Mode Asyik (tanpa katalog) aktif: jangan auto-spill katalog HP, fokus ajak main & tap layar!
    if (state.game.enabled && state.game.playMode) {
      if (waitingPromoVideo) {
        stopActivePromoVideo();
      }
      if (state.defaultVoice.idleEnabled) {
        const playClipIds = [
          'idle-game-commands-1',
          'idle-game-levelup-1',
          'idle-tap-like-2',
          'idle-greet-ask-1',
        ].filter((id) => defaultVoices.getClipById(id)?.audioUrl);
        const candidates = playClipIds.filter((id) => id !== state.lastIdleClipId);
        const pickList = candidates.length > 0 ? candidates : playClipIds;
        const chosenId = pickList.length > 0
          ? pickList[Math.floor(Math.random() * pickList.length)]
          : null;
        triggerIdleClip({ clipId: chosenId, manual: false });
      }
      return;
    }

    const cycle = state.idleCycleIndex;
    state.idleCycleIndex = (state.idleCycleIndex + 1) % 6;

    const tiktokStatus = tiktokBridge.getStatus();
    const hasViewers =
      state.activeViewers.size > 0 ||
      (tiktokStatus.status === 'connected' && Number(tiktokStatus.viewerCount || 0) > 0);

    // Saat tidak ada penonton, selalu tetap di lobi dan gunakan suara AI default (promosi, sapa, tap layar, dll)
    if (!hasViewers) {
      if (waitingPromoVideo) {
        stopActivePromoVideo();
      }
      if (cycle % 3 === 2 && state.defaultVoice.autoSpillEnabled) {
        const spilled = await triggerAutoSpillDemo();
        if (spilled) return;
      }
      if (state.defaultVoice.idleEnabled) {
        triggerIdleClip({ manual: false });
      }
      return;
    }

    // Cycle 0: Sapa pembuka + persilahkan tanya + tap layar
    if (cycle === 0) {
      triggerIdleClip({ manual: false });
      return;
    }

    // Cycle ganjil/genap: ganti tema demo interaktif di HP + suara AI (iklan video HANYA diputar saat klik manual)
    if (cycle % 2 === 0 && state.defaultVoice.autoSpillEnabled) {
      const spilled = await triggerAutoSpillDemo();
      if (spilled) return;
    }

    if (state.defaultVoice.idleEnabled) {
      triggerIdleClip({ manual: false });
    }
  } finally {
    idleTickBusy = false;
  }
}, 2000);

app.get('/api/konten/videos', async (req, res) => {
  if (kontenSync.getItems().length === 0) {
    await kontenSync.ensureSynced();
  }
  const section = req.query.section ? String(req.query.section) : 'all';
  res.json({
    ok: true,
    summary: kontenSync.getSummary(),
    items: kontenSync.getItems({ section }),
  });
});

app.post('/api/konten/sync', async (_req, res) => {
  const result = await kontenSync.ensureSynced({ force: true });
  const summary = kontenSync.getSummary();
  broadcast({ type: 'konten_synced', summary });
  addLog({
    level: result.ok ? 'info' : 'warn',
    text: result.ok
      ? `Sinkronisasi konten.siapp.in berhasil: ${result.count} video promosi siap.`
      : `Sinkronisasi konten.siapp.in gagal: ${result.error}`,
  });
  res.json({ ok: result.ok, result, summary });
});

app.post('/api/konten/play', async (req, res) => {
  if (state.isProcessing) {
    return res.status(409).json({ error: 'Host AI sedang memproses komentar.' });
  }
  if (waitingSpeak) waitingSpeak.resolve();
  const id = req.body?.id ? String(req.body.id) : null;
  const variant = req.body?.variant ? String(req.body.variant) : null;
  const pool = req.body?.pool ? String(req.body.pool) : null;
  const item = await triggerPromoVideo({ id, variant, pool, manual: true });
  if (!item) {
    return res.status(404).json({ error: 'Video promo dari konten.siapp.in belum tersedia.' });
  }
  return res.json({ ok: true, item });
});

app.post('/api/konten/stop', (_req, res) => {
  stopActivePromoVideo();
  addLog({ level: 'demo', text: 'Video promo dihentikan, kembali ke demo interaktif.' });
  return res.json({ ok: true });
});

app.get('/api/default-voices', (_req, res) => {
  res.json({
    ok: true,
    config: state.defaultVoice,
    isGenerating: defaultVoices.isGenerating,
    clips: defaultVoices.getAllClips(),
  });
});

app.post('/api/default-voices/config', (req, res) => {
  if (typeof req.body?.idleEnabled === 'boolean') {
    state.defaultVoice.idleEnabled = req.body.idleEnabled;
  }
  if (typeof req.body?.bridgeEnabled === 'boolean') {
    state.defaultVoice.bridgeEnabled = req.body.bridgeEnabled;
  }
  if (typeof req.body?.tokenSaverMode === 'boolean') {
    state.defaultVoice.tokenSaverMode = req.body.tokenSaverMode;
  }
  if (typeof req.body?.useGeminiTts === 'boolean') {
    state.defaultVoice.useGeminiTts = req.body.useGeminiTts;
  }
  if (typeof req.body?.allowBrowserTts === 'boolean') {
    state.defaultVoice.allowBrowserTts = req.body.allowBrowserTts;
  }
  if (typeof req.body?.autoSpillEnabled === 'boolean') {
    state.defaultVoice.autoSpillEnabled = req.body.autoSpillEnabled;
  }
  if (typeof req.body?.speakOnThemeSelect === 'boolean') {
    state.defaultVoice.speakOnThemeSelect = req.body.speakOnThemeSelect;
  }
  state.defaultVoice.videoPromoEnabled = false;
  if (typeof req.body?.videoAudioMode === 'string' && ['video', 'ai-voice'].includes(req.body.videoAudioMode)) {
    state.defaultVoice.videoAudioMode = req.body.videoAudioMode;
  }
  if (typeof req.body?.videoPool === 'string' && ['mixed', 'konten', 'katalog', 'all'].includes(req.body.videoPool)) {
    state.defaultVoice.videoPool = req.body.videoPool;
  }
  if (typeof req.body?.idleIntervalSeconds === 'number' && Number.isFinite(req.body.idleIntervalSeconds)) {
    state.defaultVoice.idleIntervalSeconds = Math.max(6, Math.min(60, Math.round(req.body.idleIntervalSeconds)));
  }

  broadcast({
    type: 'default_voice_config',
    defaultVoice: state.defaultVoice,
  });
  scheduleSaveRuntimeState();
  addLog({
    level: 'info',
    text: `Pengaturan Idle: Suara ${state.defaultVoice.idleEnabled ? `${state.defaultVoice.idleIntervalSeconds}d` : 'Off'} | Auto-Spill ${state.defaultVoice.autoSpillEnabled ? 'On' : 'Off'} | Video Promo: Manual Only | Hemat Token ${state.defaultVoice.tokenSaverMode ? 'On' : 'Off'}`,
  });
  return res.json({ ok: true, config: state.defaultVoice });
});

app.post('/api/default-voices/play', (req, res) => {
  if (state.isProcessing) {
    return res.status(409).json({ error: 'Host AI sedang memproses komentar.' });
  }
  const clipId = req.body?.clipId ? String(req.body.clipId) : null;
  const topic = req.body?.topic ? String(req.body.topic) : null;
  const clip = topic === 'battle'
    ? triggerBattleClip({ clipId, manual: true })
    : triggerIdleClip({ clipId, topic, manual: true });
  if (!clip) {
    return res.status(404).json({ error: 'Klip suara AI default tidak ditemukan.' });
  }
  return res.json({ ok: true, clip });
});

app.post('/api/default-voices/generate', async (req, res) => {
  if (!ai.isConfigured()) {
    return res.status(400).json({ error: 'GEMINI_API_KEY belum terpasang di .env.' });
  }
  const force = Boolean(req.body?.force);
  const result = await defaultVoices.ensureGenerated(ai, { force });
  const clips = defaultVoices.getAllClips();
  broadcast({
    type: 'default_voices_updated',
    clips,
    isGenerating: defaultVoices.isGenerating,
  });
  addLog({
    level: 'info',
    text: `Generate Suara AI Default selesai: ${result.generated} dibuat, ${result.skipped} dilewati${result.errors.length ? `, ${result.errors.length} gagal` : ''}.`,
  });
  return res.json({ ok: true, result, clips });
});

app.post('/api/game/config', (req, res) => {
  const b = req.body || {};
  const g = state.game;
  if (typeof b.enabled === 'boolean') g.enabled = b.enabled;
  if (typeof b.autoCrowdEnabled === 'boolean') {
    g.autoCrowdEnabled = b.autoCrowdEnabled;
    if (!g.autoCrowdEnabled) {
      for (const entry of Array.from(state.activeViewers.values())) {
        if (entry.source === 'virtual') removeActiveViewer(entry.viewerName);
      }
      addLog({ level: 'info', text: 'Tamu Virtual (<5 penonton) dimatikan.' });
    } else {
      lastVirtualJoinAt = 0;
      setTimeout(runAutoCrowdTick, 600);
      addLog({ level: 'info', text: 'Tamu Virtual otomatis (<5 penonton) diaktifkan.' });
    }
  }
  if (typeof b.standbyAutoPilot === 'boolean') {
    g.standbyAutoPilot = b.standbyAutoPilot;
    if (g.standbyAutoPilot) {
      g.enabled = true;
      lastStandbySwitchAt = 0;
      addLog({ level: 'demo', text: 'Mode Standby Acak aktif — otomatis rotasi War Katalog, Mode Asyik & Pamer Katalog!' });
      setTimeout(() => {
        if (state.game.standbyAutoPilot && !isAnyHostSpeechBusy() && !idleTickBusy) {
          executeStandbyActivity().catch(() => {});
        }
      }, 900);
    } else {
      g.standbyActivity = '';
      addLog({ level: 'info', text: 'Mode Standby Acak dimatikan.' });
    }
  }
  if (typeof b.playMode === 'boolean') {
    g.playMode = b.playMode;
    lastStandbySwitchAt = Date.now();
    if (g.playMode) {
      g.enabled = true;
      state.activeChoices = null;
      if (waitingPromoVideo) stopActivePromoVideo();
      addLog({
        level: 'demo',
        text: 'Mode Asyik (Tanpa Katalog) aktif — fokus arena taman 3D & interaksi penonton!',
      });
    } else {
      addLog({
        level: 'demo',
        text: 'Mode Katalog aktif — layar HP katalog ditampilkan kembali.',
      });
    }
  }
  if (typeof b.cameraAutoRandom === 'boolean') {
    g.cameraAutoRandom = b.cameraAutoRandom;
    if (b.cameraAutoRandom) g.cameraPresetId = '';
  }
  if (typeof b.cameraPresetId === 'string') {
    g.cameraPresetId = b.cameraPresetId.trim().slice(0, 60);
    if (g.cameraPresetId) {
      broadcast({ type: 'game_camera_angle', random: false, presetId: g.cameraPresetId });
    }
  }
  if (typeof b.worldMood === 'string' && GAME_MOODS.includes(b.worldMood)) {
    g.worldMood = b.worldMood;
  }
  if (b.resetScore) {
    g.level = 1;
    g.xp = 0;
    g.xpTarget = 100;
    g.totalLikes = 0;
    g.supporters.clear();
  }
  broadcast({ type: 'game_state', game: getGamePublicState() });
  scheduleSaveRuntimeState();
  return res.json({ ok: true, game: getGamePublicState() });
});

app.post('/api/game/action', (req, res) => {
  const action = String(req.body?.action || '');
  const g = state.game;

  if (action === 'random_camera') {
    g.cameraPresetId = '';
    broadcast({ type: 'game_camera_angle', random: true });
    broadcast({ type: 'game_state', game: getGamePublicState() });
    return res.json({ ok: true, game: getGamePublicState() });
  }
  if (action === 'set_camera') {
    const presetId = String(req.body?.presetId || '').trim().slice(0, 60);
    if (!presetId) {
      return res.status(400).json({ error: 'presetId kamera wajib diisi.' });
    }
    g.cameraPresetId = presetId;
    if (req.body?.lock !== false) {
      g.cameraAutoRandom = false;
    }
    broadcast({ type: 'game_camera_angle', random: false, presetId });
    broadcast({ type: 'game_state', game: getGamePublicState() });
    return res.json({ ok: true, game: getGamePublicState() });
  }
  if (action === 'party') {
    broadcast({ type: 'game_party', triggeredBy: 'Host' });
    return res.json({ ok: true, game: getGamePublicState() });
  }
  if (action === 'level_up') {
    const needed = Math.max(10, g.xpTarget - g.xp);
    addGameProgress({ viewerName: 'Host', xpGain: needed, likesGain: 15, scoreGain: 0, source: 'sim' });
    return res.json({ ok: true, game: getGamePublicState() });
  }
  if (action === 'start_battle') {
    lastStandbySwitchAt = Date.now();
    const battle = startThemeBattle(req.body?.leftThemeId || '', req.body?.rightThemeId || '');
    scheduleSaveRuntimeState();
    return res.json({ ok: true, battle, game: getGamePublicState() });
  }
  if (action === 'finish_battle') {
    const b = g.battle;
    let winnerThemeId = '';
    if (b.active) {
      winnerThemeId = b.rightVotes > b.leftVotes ? b.rightThemeId : b.leftThemeId;
      b.active = false;
      const catalog = getResolvedCatalog();
      const winner = catalog.find((t) => t.id === winnerThemeId);
      if (winner) {
        const snapshot = { ...b };
        state.activeChoices = null;
        state.currentTheme = winner;
        state.highlightNote = `Pemenang Battle! ${winner.category}`;
        broadcast({ type: 'show_demo', theme: winner, highlightNote: state.highlightNote });
        broadcast({ type: 'game_party', triggeredBy: winner.name });
        addLog({ level: 'demo', text: `Battle selesai! Tema pemenang "${winner.name}" ditampilkan di HP.` });
        if (!state.humanHost.enabled && !state.isProcessing) {
          announceBattleWinner(winner, snapshot).catch(() => {});
        }
      }
      broadcast({ type: 'game_state', game: getGamePublicState() });
      scheduleSaveRuntimeState();
    }
    return res.json({ ok: true, winnerThemeId, game: getGamePublicState() });
  }
  if (action === 'stop_battle') {
    lastStandbySwitchAt = Date.now();
    g.battle.active = false;
    broadcast({ type: 'game_state', game: getGamePublicState() });
    scheduleSaveRuntimeState();
    return res.json({ ok: true, game: getGamePublicState() });
  }
  return res.status(400).json({ error: 'Aksi game tidak dikenal.' });
});

app.get('/stage', (_req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(PUBLIC_DIR, 'stage.html'));
});

app.get('/stage-host', (_req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(PUBLIC_DIR, 'stage-host.html'));
});

app.post('/api/human-host/config', (req, res) => {
  const b = req.body || {};
  const h = state.humanHost;

  if (typeof b.enabled === 'boolean') {
    h.enabled = b.enabled;
    if (h.enabled) {
      if (waitingSpeak) waitingSpeak.resolve();
      if (waitingPromoVideo) stopActivePromoVideo();
    }
  }
  if (typeof b.autoSyncComments === 'boolean') h.autoSyncComments = b.autoSyncComments;
  if (typeof b.layout === 'string' && ['cutout-right', 'pip-frame', 'host-focus'].includes(b.layout)) {
    h.layout = b.layout;
  }
  const validWallpapers = ['cozy-cream', 'sage-botanical', 'soft-peach', 'cafe-wood', 'evening-bokeh', 'clean-minimal', 'custom'];
  if (typeof b.wallpaper === 'string' && validWallpapers.includes(b.wallpaper)) {
    h.wallpaper = b.wallpaper;
  }
  if (typeof b.customWallpaperUrl === 'string') {
    h.customWallpaperUrl = b.customWallpaperUrl.trim().slice(0, 300);
  }
  if (typeof b.ambientParticles === 'boolean') {
    h.ambientParticles = b.ambientParticles;
  }
  if (typeof b.promoTag === 'string') h.promoTag = b.promoTag.trim().slice(0, 28);
  if (typeof b.promoTitle === 'string') h.promoTitle = b.promoTitle.trim().slice(0, 48);
  if (typeof b.promoSub === 'string') h.promoSub = b.promoSub.trim().slice(0, 60);
  if (typeof b.showPromoPlaque === 'boolean') h.showPromoPlaque = b.showPromoPlaque;
  if (typeof b.showCommentSpotlight === 'boolean') h.showCommentSpotlight = b.showCommentSpotlight;
  if (typeof b.showActivityToast === 'boolean') h.showActivityToast = b.showActivityToast;
  if (typeof b.showVisitors3d === 'boolean') h.showVisitors3d = b.showVisitors3d;
  if (typeof b.showGuide === 'boolean') h.showGuide = b.showGuide;
  if (typeof b.browserCamEnabled === 'boolean') h.browserCamEnabled = b.browserCamEnabled;
  if (typeof b.browserCamMirrored === 'boolean') h.browserCamMirrored = b.browserCamMirrored;
  if (typeof b.autoRotateCatalog === 'boolean') {
    h.autoRotateCatalog = b.autoRotateCatalog;
    state.lastHumanAutoRotateAt = Date.now();
  }
  if (typeof b.autoRotateSeconds === 'number' && Number.isFinite(b.autoRotateSeconds)) {
    h.autoRotateSeconds = Math.max(8, Math.min(90, Math.round(b.autoRotateSeconds)));
  }

  broadcast({ type: 'human_host_config', humanHost: h });
  scheduleSaveRuntimeState();
  addLog({
    level: 'info',
    text: `Mode Host Asli: ${h.enabled ? 'Aktif (Suara AI Dimatikan)' : 'Nonaktif (Mode AI Host)'} | Layout ${h.layout} | Wallpaper ${h.wallpaper}`,
  });
  return res.json({ ok: true, humanHost: h });
});

app.post('/api/human-host/upload-wallpaper', (req, res) => {
  const dataUrl = String(req.body?.dataUrl || '');
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    return res.status(400).json({ error: 'Format gambar harus PNG, JPG, atau WebP.' });
  }
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 7 * 1024 * 1024) {
    return res.status(400).json({ error: 'Ukuran gambar maksimal 7 MB.' });
  }

  fs.mkdirSync(WALLPAPERS_DIR, { recursive: true });
  const filename = `custom-host.${ext}`;
  fs.writeFileSync(path.join(WALLPAPERS_DIR, filename), buf);

  state.humanHost.customWallpaperUrl = `/wallpapers/${filename}?v=${Date.now()}`;
  state.humanHost.wallpaper = 'custom';
  broadcast({ type: 'human_host_config', humanHost: state.humanHost });
  addLog({ level: 'info', text: 'Wallpaper custom berhasil dipasang di panggung Host Asli.' });
  return res.json({ ok: true, humanHost: state.humanHost });
});

app.post('/api/human-host/pin-comment', (req, res) => {
  const commentId = req.body?.commentId ? String(req.body.commentId) : '';
  if (req.body?.clear || (!commentId && !req.body?.comment)) {
    state.humanHost.pinnedQuestion = null;
    broadcast({ type: 'human_host_pin', pinnedQuestion: null });
    return res.json({ ok: true, pinnedQuestion: null });
  }

  let pinned = null;
  if (commentId) {
    const found = state.liveComments.find((c) => c.id === commentId);
    if (found) {
      pinned = {
        id: found.id,
        viewerName: found.viewerName,
        avatarUrl: found.avatarUrl,
        comment: found.comment,
      };
    }
  }
  if (!pinned && req.body?.comment) {
    const name = String(req.body?.viewerName || 'Penonton').trim().slice(0, 40);
    pinned = {
      id: `pin-${Date.now()}`,
      viewerName: name,
      avatarUrl: pickAvatarForName(name, req.body?.avatarUrl || ''),
      comment: sanitizeCommentForStage(String(req.body.comment)),
    };
  }
  state.humanHost.pinnedQuestion = pinned;
  broadcast({ type: 'human_host_pin', pinnedQuestion: pinned });
  if (pinned) {
    addLog({ level: 'demo', text: `Pin komentar @${pinned.viewerName} ke panggung.` });
  }
  return res.json({ ok: true, pinnedQuestion: pinned });
});

app.post('/api/human-host/effect', (req, res) => {
  const effect = String(req.body?.effect || 'like_burst');
  const viewerName = String(req.body?.viewerName || 'Penonton').trim().slice(0, 40);
  const avatarUrl = pickAvatarForName(viewerName, req.body?.avatarUrl || '');

  if (effect === 'like_burst') {
    const count = Math.max(1, Math.min(50, Number(req.body?.count || 12) || 12));
    state.humanHost.likeCount += count;
    broadcast({
      type: 'tiktok_like',
      viewerName,
      avatarUrl,
      likeCount: count,
      totalLikeCount: state.humanHost.likeCount,
    });
    addGameProgress({ viewerName, avatarUrl, xpGain: count * 2, likesGain: count, scoreGain: count, source: 'sim' });
  } else if (effect === 'follow_toast') {
    broadcast({ type: 'tiktok_follow', viewerName, avatarUrl });
    addGameProgress({ viewerName, avatarUrl, xpGain: 20, scoreGain: 25, source: 'sim' });
  } else if (effect === 'gift_burst') {
    const giftName = String(req.body?.giftName || 'Mawar').trim().slice(0, 32);
    const repeatCount = Math.max(1, Number(req.body?.repeatCount || 1) || 1);
    broadcast({ type: 'tiktok_gift', viewerName, avatarUrl, giftName, repeatCount, diamondCount: 1 });
    addGameProgress({ viewerName, avatarUrl, xpGain: 40, scoreGain: 50, source: 'sim' });
  } else if (effect === 'clear_cards') {
    broadcast({ type: 'clear_info_cards' });
  } else if (effect === 'close_picker') {
    state.activeChoices = null;
    broadcast({ type: 'close_theme_choices' });
  }
  return res.json({ ok: true, effect, likeCount: state.humanHost.likeCount });
});

app.post('/api/human-host/show-choices', (req, res) => {
  const catalog = getResolvedCatalog();
  const category = req.body?.category ? String(req.body.category) : '';
  const themeIds = Array.isArray(req.body?.themeIds) ? req.body.themeIds : [];
  let chosen = [];

  if (themeIds.length > 0) {
    chosen = themeIds.map((id) => catalog.find((t) => t.id === id)).filter(Boolean);
  } else if (category) {
    chosen = catalog.filter((t) => t.category.toLowerCase() === category.toLowerCase()).slice(0, 12);
  }

  if (chosen.length === 0) {
    return res.status(404).json({ error: 'Tidak ada tema yang cocok untuk ditampilkan.' });
  }

  state.activeChoices = {
    title: String(req.body?.title || (category ? `Koleksi ${category}` : 'Pilihan Tema')),
    familySummary: String(req.body?.familySummary || 'Tap nomor atau ketik di komentar untuk lihat demo.'),
    themes: chosen,
  };
  broadcast({ type: 'show_theme_choices', ...state.activeChoices });
  addLog({ level: 'demo', text: `Kirim pilihan ke layar HP: ${state.activeChoices.title} (${chosen.length} tema)` });
  return res.json({ ok: true, activeChoices: state.activeChoices });
});

app.post('/api/human-host/apply-comment-action', (req, res) => {
  const act = req.body?.action;
  if (!act || typeof act !== 'object') {
    return res.status(400).json({ error: 'Action tidak valid.' });
  }
  const catalog = getResolvedCatalog();
  const cards = loadFaqCards(FAQ_MD_PATH);

  if (act.type === 'show_demo' && act.themeId) {
    const theme = catalog.find((t) => t.id === act.themeId);
    if (!theme) return res.status(404).json({ error: 'Tema tidak ditemukan.' });
    applyActionsSilently([{ type: 'show_demo', theme, highlight_note: act.highlightNote || theme.category }]);
  } else if (act.type === 'show_theme_choices' && Array.isArray(act.themeIds)) {
    const themes = act.themeIds.map((id) => catalog.find((t) => t.id === id)).filter(Boolean);
    if (themes.length > 0) {
      applyActionsSilently([{ type: 'show_theme_choices', title: act.title, familySummary: act.familySummary, themes }]);
    }
  } else if (act.type === 'control_demo' && act.action) {
    applyActionsSilently([{ type: 'control_demo', action: act.action, section: act.section || null }]);
  } else if (act.type === 'show_info_card' && act.cardId) {
    const card = cards.find((c) => c.id === act.cardId);
    if (!card) return res.status(404).json({ error: 'Kartu FAQ tidak ditemukan.' });
    applyActionsSilently([{ type: 'show_info_card', card }]);
  }
  return res.json({ ok: true });
});

app.get('/login', (req, res) => {
  if (!ADMIN_AUTH_ENABLED || getAdminSession(req)) {
    return res.redirect('/admin');
  }
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  return res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

app.get('/admin', (req, res) => {
  if (!getAdminSession(req)) {
    return res.redirect('/login');
  }
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  return res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.get('/', (req, res) => {
  if (ADMIN_AUTH_ENABLED && !getAdminSession(req)) {
    return res.redirect('/login');
  }
  return res.redirect('/admin');
});

// Proxy demo lokal/upstream (DEMO_BASE_URL + fallback Laragon/Production) agar demo berjalan satu origin (same-origin)
if (DEMO_UPSTREAMS.length > 0) {
  app.use((req, res, next) => {
    const allowedPrefix = /^\/(demo|build|storage|themes|images|music|fonts|css|js|assets|audio|vendor|favicon\.ico)/i.test(req.path);
    if (!allowedPrefix || (req.method !== 'GET' && req.method !== 'HEAD')) {
      return next();
    }
    const isDemoHtmlReq = req.path.startsWith('/demo');

    const tryUpstream = (idx) => {
      if (idx >= DEMO_UPSTREAMS.length) {
        return next();
      }
      const upstreamBase = DEMO_UPSTREAMS[idx];
      const upstreamHost = new URL(upstreamBase).host;
      const targetUrl = `${upstreamBase}${req.originalUrl}`;
      const lib = targetUrl.startsWith('https:') ? https : http;
      const reqHeaders = {
        ...req.headers,
        host: upstreamHost,
        referer: `${upstreamBase}/`,
      };
      delete reqHeaders.origin;
      delete reqHeaders['x-forwarded-host'];
      delete reqHeaders['x-forwarded-proto'];
      if (isDemoHtmlReq) {
        reqHeaders['accept-encoding'] = 'identity';
      }

      const proxyReq = lib.request(
        targetUrl,
        {
          method: req.method,
          headers: reqHeaders,
          timeout: 6000,
        },
        (proxyRes) => {
          if ((proxyRes.statusCode || 500) >= 502 && idx + 1 < DEMO_UPSTREAMS.length) {
            proxyRes.resume();
            return tryUpstream(idx + 1);
          }
          const headers = { ...proxyRes.headers };
          delete headers['x-frame-options'];
          delete headers['content-security-policy'];
          const contentType = String(headers['content-type'] || '');
          if (isDemoHtmlReq && contentType.includes('text/html') && req.method === 'GET') {
            const chunks = [];
            proxyRes.on('data', (chunk) => chunks.push(chunk));
            proxyRes.on('end', () => {
              let html = Buffer.concat(chunks).toString('utf-8');
              for (const base of DEMO_UPSTREAMS) {
                const escaped = base.replace(/\//g, '\\/');
                html = html.split(base).join('');
                html = html.split(escaped).join('');
              }
              const liveStageDemoGuard = `<style id="live-ai-demo-clean">html,body{scroll-behavior:auto!important;}#js-error-visualizer{display:none!important;visibility:hidden!important;pointer-events:none!important;opacity:0!important;}</style><script>(function(){try{window.addEventListener('error',function(e){if(/ResizeObserver loop/i.test(String(e&&e.message||''))){if(typeof e.stopImmediatePropagation==='function')e.stopImmediatePropagation();if(typeof e.preventDefault==='function')e.preventDefault();return true;}},true);}catch(e){}})();</script>`;
              const muteGuardScript = (req.query.mute === '1' || req.query.muted === '1')
                ? `<script>(function(){try{var p=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){this.muted=true;this.volume=0;if(this.tagName==='AUDIO'){try{this.pause();}catch(e){}return Promise.resolve();}return p.apply(this,arguments);};var A=window.Audio;if(typeof A==='function'){window.Audio=function(){var i=new A(...arguments);i.muted=true;i.volume=0;i.play=function(){return Promise.resolve();};return i;};}var C=window.AudioContext||window.webkitAudioContext;if(typeof C==='function'){C.prototype.resume=function(){return Promise.resolve();};}}catch(e){}})();</script>`
                : '';
              if (req.query.mute === '1' || req.query.muted === '1') {
                html = html.replace(/music_autoplay(&quot;|"):\s*true/gi, 'music_autoplay$1:false');
              }
              const injectedHead = `${liveStageDemoGuard}${muteGuardScript}`;
              if (/<head[^>]*>/i.test(html)) {
                html = html.replace(/<head[^>]*>/i, (m) => `${m}${injectedHead}`);
              } else {
                html = injectedHead + html;
              }
              const outBuf = Buffer.from(html, 'utf-8');
              delete headers['content-encoding'];
              delete headers['transfer-encoding'];
              delete headers['connection'];
              headers['content-length'] = String(outBuf.length);
              res.writeHead(proxyRes.statusCode || 200, headers);
              res.end(outBuf);
            });
            return;
          }
          res.writeHead(proxyRes.statusCode || 200, headers);
          proxyRes.pipe(res);
        },
      );
      proxyReq.on('timeout', () => {
        proxyReq.destroy();
      });
      proxyReq.on('error', () => {
        if (!res.headersSent) tryUpstream(idx + 1);
      });
      proxyReq.end();
    };

    tryUpstream(0);
  });
}

server.listen(PORT, () => {
  console.log(`\n=== TikTok Live AI Host (Local Stage) ===`);
  console.log(`Admin Simulator : http://localhost:${PORT}/admin`);
  console.log(`OBS Stage 9:16  : http://localhost:${PORT}/stage`);
  console.log(
    `Gemini API Key  : ${ai.isConfigured() ? 'TERPASANG (Mode AI Aktif)' : 'BELUM DIISI (.env) -> Mode Simulasi Offline'}`,
  );
  console.log(`Model Otak AI   : ${ai.textModel}`);
  console.log(`Suara TTS       : ${USE_GEMINI_TTS ? ai.ttsModel : 'Mode Hemat (Suara Browser Nonaktif)'}`);
  console.log(`Suara AI Idle   : ${state.defaultVoice.idleEnabled ? `Aktif (setiap ${state.defaultVoice.idleIntervalSeconds}d saat diam)` : 'Nonaktif'}`);
  console.log(`=========================================\n`);

  if (ai.isConfigured()) {
    defaultVoices.ensureGenerated(ai).then((res) => {
      if (res.generated > 0 || res.errors.length > 0) {
        console.log(`[Default AI Voice] Generated: ${res.generated}, Skipped: ${res.skipped}, Errors: ${res.errors.length}`);
        broadcast({
          type: 'default_voices_updated',
          clips: defaultVoices.getAllClips(),
          isGenerating: false,
        });
      }
    }).catch((err) => {
      console.error('[Default AI Voice] Gagal generate otomatis:', err.message);
    });
  }

  kontenSync.ensureSynced().then((res) => {
    if (res.ok) {
      console.log(`[Konten Siapp.in] Sinkron ${res.count} video promosi undangan siap spill.`);
      broadcast({ type: 'konten_synced', summary: kontenSync.getSummary() });
    } else {
      console.warn(`[Konten Siapp.in] Sinkronisasi awal gagal: ${res.error}`);
    }
  }).catch(() => {});

  const startupTikTokTarget =
    (state.tiktokSession?.autoConnect && state.tiktokSession?.target) || TIKTOK_USERNAME;
  if (startupTikTokTarget) {
    setTimeout(() => {
      tiktokBridge.connect(startupTikTokTarget).catch((err) => {
        console.warn(`[TikTok Live] Auto-connect @${startupTikTokTarget} belum tersambung:`, err.message);
      });
    }, 1200);
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    saveRuntimeStateSync();
    process.exit(0);
  });
}
