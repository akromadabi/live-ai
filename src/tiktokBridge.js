import { TikTokLiveConnection, WebcastEvent, ControlEvent, RoomIdRouteConfig } from 'tiktok-live-connector';

// Nonaktifkan fallback Euler berbayar agar tidak memicu HTTP 401 saat lookup publik
RoomIdRouteConfig.skipFetchRoomIdFromEulerRoute = true;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Extract clean TikTok uniqueId or explicit "room:123456" / numeric roomId.
 */
export function normalizeTikTokInput(input) {
  let raw = String(input || '').trim();
  if (!raw) return { username: '', explicitRoomId: '' };

  if (/^room:\s*(\d{8,})$/i.test(raw)) {
    return { username: 'live', explicitRoomId: raw.replace(/^room:\s*/i, '').trim() };
  }
  if (/^\d{10,}$/.test(raw)) {
    return { username: 'live', explicitRoomId: raw };
  }

  const urlMatch = raw.match(/tiktok\.com\/@([A-Za-z0-9_.]+)/i);
  if (urlMatch) {
    raw = urlMatch[1];
  }
  const username = raw.replace(/^@+/, '').replace(/\/.*$/, '').trim();
  return { username, explicitRoomId: '' };
}

/**
 * Resolve TikTok roomId & room metadata via native fetch with standard Chrome headers,
 * bypassing tiktok-live-connector's got fingerprint / SIGI_STATE / 401 Euler issue.
 */
async function resolveRoomInfoViaFetch(username) {
  // 1. Primary: TikTok api-live JSON endpoint
  try {
    const apiUrl = `https://www.tiktok.com/api-live/user/room/?aid=1988&uniqueId=${encodeURIComponent(username)}&sourceType=54`;
    const res = await fetch(apiUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
        Referer: `https://www.tiktok.com/@${username}/live`,
      },
    });
    if (res.ok) {
      const json = await res.json();
      const user = json?.data?.user || {};
      const liveRoom = json?.data?.liveRoom || {};
      const roomId = String(user.roomId || liveRoom.roomId || '').trim();
      const roomStatus = Number(liveRoom.status ?? user.status ?? 0);
      const viewerCount = Number(liveRoom?.liveRoomStats?.userCount || 0);
      const title = String(liveRoom.title || '').trim();
      if (roomId) {
        return { roomId, roomStatus, viewerCount, title, source: 'api-live' };
      }
    }
  } catch {
    // lanjut ke HTML fallback
  }

  // 2. Fallback: parse live HTML page
  try {
    const pageRes = await fetch(`https://www.tiktok.com/@${encodeURIComponent(username)}/live`, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      },
    });
    if (pageRes.ok) {
      const html = await pageRes.text();
      const roomMatch = html.match(/"roomId"\s*:\s*"(\d{8,})"/);
      if (roomMatch) {
        const statusMatch =
          html.match(/"liveRoom"[\s\S]{0,1200}"status"\s*:\s*(\d+)/) ||
          html.match(/"roomStatus"\s*:\s*(\d+)/);
        return {
          roomId: roomMatch[1],
          roomStatus: statusMatch ? Number(statusMatch[1]) : 2,
          viewerCount: 0,
          title: '',
          source: 'html',
        };
      }
    }
  } catch {
    // gagal fallback HTML
  }

  return null;
}

function extractUserMeta(data) {
  const user = data?.user || {};
  const viewerName = String(user.displayId || user.uniqueId || user.nickname || 'Penonton').trim().slice(0, 40);
  const avatarUrls =
    user.avatarThumb?.urlList ||
    user.avatarMedium?.urlList ||
    user.avatarLarge?.urlList ||
    user.profilePicture?.url ||
    [];
  const avatarUrl = Array.isArray(avatarUrls) && avatarUrls.length > 0 ? String(avatarUrls[0]) : '';
  return { viewerName, avatarUrl };
}

export class TikTokLiveBridge {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.connection = null;
    this.manualDisconnect = false;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.lastConnectInput = '';
    this.status = {
      status: 'disconnected', // 'disconnected' | 'connecting' | 'reconnecting' | 'connected' | 'error'
      username: '',
      roomId: '',
      roomStatus: 0,
      title: '',
      viewerCount: 0,
      lastError: '',
    };
  }

  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  scheduleAutoReconnect() {
    if (this.manualDisconnect || !this.lastConnectInput) return;
    if (this.reconnectAttempts >= 6) {
      this.handlers.onLog?.({ level: 'warn', text: `Auto-reconnect @${this.status.username || this.lastConnectInput} berhenti setelah 6 percobaan.` });
      return;
    }
    this.clearReconnectTimer();
    this.reconnectAttempts += 1;
    const delays = [3000, 5000, 8000, 12000, 20000, 30000];
    const delayMs = delays[Math.min(this.reconnectAttempts - 1, delays.length - 1)];
    this.status = {
      ...this.status,
      status: 'reconnecting',
      viewerCount: 0,
      lastError: `Koneksi terputus, mencoba hubung ulang (${this.reconnectAttempts}/6)...`,
    };
    this.#emitStatus();
    this.handlers.onLog?.({
      level: 'info',
      text: `Mencoba menghubungkan ulang TikTok Live @${this.status.username || this.lastConnectInput} dalam ${Math.round(delayMs / 1000)} detik...`,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect) return;
      this.connect(this.lastConnectInput, { preserveAttempts: true }).catch(() => {});
    }, delayMs);
  }

  getStatus() {
    return { ...this.status };
  }

  #emitStatus() {
    this.handlers.onStatusChange?.(this.getStatus());
  }

  async connect(rawInput, { preserveAttempts = false } = {}) {
    const { username, explicitRoomId } = normalizeTikTokInput(rawInput);
    if (!username && !explicitRoomId) {
      throw new Error('Username TikTok tidak boleh kosong.');
    }

    this.clearReconnectTimer();
    this.manualDisconnect = false;
    this.lastConnectInput = String(rawInput).trim();
    if (!preserveAttempts) {
      this.reconnectAttempts = 0;
    }

    await this.disconnect({ silent: true, keepIntent: true });

    this.status = {
      status: 'connecting',
      username: username || explicitRoomId,
      roomId: explicitRoomId || '',
      roomStatus: 0,
      title: '',
      viewerCount: 0,
      lastError: '',
    };
    this.#emitStatus();
    this.handlers.onLog?.({
      level: 'info',
      text: explicitRoomId
        ? `Menghubungkan ke Room ID ${explicitRoomId}...`
        : `Mencari room TikTok Live @${username}...`,
    });

    let targetRoomId = explicitRoomId;
    let resolvedMeta = null;

    if (!targetRoomId) {
      resolvedMeta = await resolveRoomInfoViaFetch(username);
      if (resolvedMeta?.roomStatus === 4) {
        const offlineMsg = `Akun @${username} tercatat belum live / siaran sebelumnya sudah selesai (status 4). Pastikan tombol Go Live sudah aktif lalu coba hubungkan lagi.`;
        this.status = {
          status: 'error',
          username,
          roomId: '',
          roomStatus: 4,
          title: resolvedMeta?.title || '',
          viewerCount: 0,
          lastError: offlineMsg,
        };
        this.handlers.onLog?.({ level: 'warn', text: offlineMsg });
        this.#emitStatus();
        throw new Error(offlineMsg);
      }
      if (resolvedMeta?.roomId) {
        targetRoomId = resolvedMeta.roomId;
      }
    }

    const options = {
      processInitialData: false,
      fetchRoomInfoOnConnect: false,
      enableExtendedGiftInfo: false,
    };
    const eulerKey = (process.env.TIKTOK_EULER_API_KEY || '').trim();
    if (eulerKey) {
      options.apiKey = eulerKey;
    }

    const conn = new TikTokLiveConnection(username || 'live', options);
    this.connection = conn;

    conn.on(WebcastEvent.CHAT, (data) => {
      if (this.connection !== conn) return;
      const { viewerName, avatarUrl } = extractUserMeta(data);
      const comment = String(data?.content ?? data?.comment ?? '').trim();
      if (!comment) return;
      this.handlers.onChat?.({ viewerName, avatarUrl, comment });
    });

    conn.on(WebcastEvent.MEMBER, (data) => {
      if (this.connection !== conn) return;
      const { viewerName, avatarUrl } = extractUserMeta(data);
      this.handlers.onJoin?.({ viewerName, avatarUrl });
    });

    conn.on(WebcastEvent.ROOM_USER, (data) => {
      if (this.connection !== conn) return;
      const count = Number(data?.total ?? data?.viewerCount ?? 0);
      if (Number.isFinite(count) && count !== this.status.viewerCount) {
        this.status.viewerCount = count;
        this.#emitStatus();
      }
      const ranks = Array.isArray(data?.ranks)
        ? data.ranks
        : (Array.isArray(data?.ranksList) ? data.ranksList : []);
      const activeNames = ranks
        .map((r) => String(r?.user?.displayId || r?.user?.uniqueId || r?.user?.nickname || '').trim())
        .filter(Boolean);
      const isCompleteList = count === 0 || (activeNames.length > 0 && count > 0 && count <= activeNames.length);
      this.handlers.onPresenceHeartbeat?.({
        viewerCount: count,
        activeNames,
        isCompleteList,
      });
    });

    conn.on(WebcastEvent.FOLLOW, (data) => {
      if (this.connection !== conn) return;
      const { viewerName, avatarUrl } = extractUserMeta(data);
      this.handlers.onTouchViewer?.({ viewerName, avatarUrl });
      this.handlers.onFollow?.({ viewerName, avatarUrl });
      this.handlers.onLog?.({ level: 'info', text: `@${viewerName} baru saja follow akun ini!` });
    });

    conn.on(WebcastEvent.GIFT, (data) => {
      if (this.connection !== conn) return;
      const { viewerName, avatarUrl } = extractUserMeta(data);
      const giftName = String(data?.giftName || data?.gift?.name || data?.extendedGiftInfo?.name || 'Gift').trim();
      const repeatCount = Math.max(1, Number(data?.repeatCount || data?.comboCount || 1) || 1);
      const diamondCount = Number(data?.diamondCount || data?.gift?.diamondCount || 0) || 0;
      this.handlers.onTouchViewer?.({ viewerName, avatarUrl });
      this.handlers.onGift?.({ viewerName, avatarUrl, giftName, repeatCount, diamondCount });
    });

    conn.on(WebcastEvent.LIKE, (data) => {
      if (this.connection !== conn) return;
      const { viewerName, avatarUrl } = extractUserMeta(data);
      const likeCount = Math.max(1, Number(data?.likeCount || 1) || 1);
      const totalLikeCount = Number(data?.totalLikeCount || 0) || 0;
      this.handlers.onTouchViewer?.({ viewerName, avatarUrl });
      this.handlers.onLike?.({ viewerName, avatarUrl, likeCount, totalLikeCount });
    });

    conn.on(WebcastEvent.STREAM_END, () => {
      if (this.connection !== conn) return;
      this.connection = null;
      this.clearReconnectTimer();
      this.status = {
        ...this.status,
        status: 'disconnected',
        viewerCount: 0,
        lastError: 'Siaran TikTok Live telah berakhir.',
      };
      this.handlers.onLog?.({ level: 'warn', text: `Live @${this.status.username} telah berakhir.` });
      this.handlers.onStreamEnd?.();
      this.#emitStatus();
    });

    conn.on(ControlEvent.DISCONNECTED, () => {
      if (this.connection !== conn) return;
      this.connection = null;
      if (!this.manualDisconnect && this.lastConnectInput) {
        this.scheduleAutoReconnect();
        return;
      }
      if (this.status.status !== 'error') {
        this.status = {
          ...this.status,
          status: 'disconnected',
          viewerCount: 0,
        };
        this.handlers.onLog?.({ level: 'warn', text: `Koneksi TikTok Live @${this.status.username} terputus.` });
        this.#emitStatus();
      }
    });

    conn.on(ControlEvent.ERROR, (err) => {
      if (this.connection !== conn) return;
      const errMsg = String(err?.info || err?.message || err || 'Error koneksi TikTok Live');
      this.handlers.onLog?.({ level: 'warn', text: `TikTok Live (${this.status.username}): ${errMsg}` });
    });

    try {
      const state = targetRoomId ? await conn.connect(targetRoomId) : await conn.connect();
      if (this.connection !== conn) {
        await conn.disconnect().catch(() => {});
        return this.getStatus();
      }

      const roomStatus = Number(resolvedMeta?.roomStatus || 0);
      const offlineWarning =
        roomStatus === 4
          ? 'Room ditemukan, namun status siaran tercatat belum aktif/baru selesai (status 4). Pastikan tombol Go Live sudah dimulai.'
          : '';

      this.reconnectAttempts = 0;
      this.status = {
        status: 'connected',
        username: username || explicitRoomId,
        roomId: String(state?.roomId || targetRoomId || ''),
        roomStatus,
        title: resolvedMeta?.title || '',
        viewerCount: Number(resolvedMeta?.viewerCount || 0),
        lastError: offlineWarning,
      };
      this.handlers.onLog?.({
        level: roomStatus === 4 ? 'warn' : 'info',
        text: roomStatus === 4
          ? `Terhubung ke Room ${this.status.roomId} (@${this.status.username}), namun status room = 4 (offline/selesai). Jika sedang Go Live, klik Hubungkan Ulang.`
          : `Berhasil terhubung ke TikTok Live @${this.status.username} (Room ${this.status.roomId})!`,
      });
      this.#emitStatus();
      return this.getStatus();
    } catch (err) {
      if (this.connection === conn) {
        this.connection = null;
      }
      const message = String(err?.message || err || 'Gagal terhubung');
      const friendly =
        !targetRoomId && /UserOffline|not currently live|LIVE_NOT_FOUND|offline|Room ID/i.test(message)
          ? `Room @${username} tidak ditemukan atau akun sedang tidak live.`
          : message;
      this.status = {
        status: 'error',
        username: username || explicitRoomId,
        roomId: '',
        roomStatus: 0,
        title: '',
        viewerCount: 0,
        lastError: friendly,
      };
      this.handlers.onLog?.({ level: 'error', text: friendly });
      if (!this.manualDisconnect && this.reconnectAttempts > 0 && this.reconnectAttempts < 6) {
        this.scheduleAutoReconnect();
        throw new Error(friendly);
      }
      this.#emitStatus();
      throw new Error(friendly);
    }
  }

  async disconnect({ silent = false, keepIntent = false } = {}) {
    if (!keepIntent) {
      this.manualDisconnect = true;
      this.clearReconnectTimer();
      this.reconnectAttempts = 0;
    }
    const conn = this.connection;
    this.connection = null;
    const prevUser = this.status.username;
    if (conn) {
      try {
        await conn.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    this.status = {
      status: 'disconnected',
      username: prevUser,
      roomId: '',
      roomStatus: 0,
      title: '',
      viewerCount: 0,
      lastError: '',
    };
    if (!silent) {
      this.handlers.onLog?.({ level: 'info', text: 'Koneksi TikTok Live diputuskan.' });
      this.#emitStatus();
    }
    return this.getStatus();
  }
}
