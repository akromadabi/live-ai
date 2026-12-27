const DEFAULT_KONTEN_API_URL = 'https://konten.siapp.in/api.php?action=list';
const DEFAULT_KONTEN_BASE_URL = 'https://konten.siapp.in';
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;

export class KontenPromoManager {
  constructor({
    apiUrl = DEFAULT_KONTEN_API_URL,
    baseUrl = DEFAULT_KONTEN_BASE_URL,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  } = {}) {
    this.apiUrl = String(apiUrl || DEFAULT_KONTEN_API_URL).trim();
    this.baseUrl = String(baseUrl || DEFAULT_KONTEN_BASE_URL).trim().replace(/\/+$/, '');
    this.cacheTtlMs = cacheTtlMs;
    this.items = [];
    this.lastSyncedAt = 0;
    this.lastError = '';
    this.isSyncing = false;
    this._syncPromise = null;
  }

  resolveMediaUrl(src) {
    const raw = String(src || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('/')) return `${this.baseUrl}${raw}`;
    return `${this.baseUrl}/media.php?src=${encodeURIComponent(raw)}`;
  }

  #normalizeItem(raw) {
    if (!raw || raw.product !== 'undangan') return null;
    const v1 = raw.video_src ? this.resolveMediaUrl(raw.video_src) : '';
    const v2 = raw.video2_src ? this.resolveMediaUrl(raw.video2_src) : '';
    if (!v1 && !v2) return null;

    const variants = [];
    if (v1) variants.push({ key: 'v1', label: 'Video 1', src: raw.video_src, videoUrl: v1 });
    if (v2) variants.push({ key: 'v2', label: 'Video 2', src: raw.video2_src, videoUrl: v2 });

    return {
      id: String(raw.id || ''),
      section: String(raw.section || 'katalog'),
      category: String(raw.category || 'Undangan Digital'),
      title: String(raw.title || raw.slug || 'Promo Undangan'),
      slug: String(raw.slug || ''),
      hook: String(raw.hook || '').trim(),
      status: String(raw.status || ''),
      variants,
      // Untuk katalog, v2 (editorial) atau v1 (promo) sama-sama bagus; default v1 lalu boleh bergantian
      videoUrl: v1 || v2,
    };
  }

  async ensureSynced({ force = false } = {}) {
    const isFresh = this.items.length > 0 && Date.now() - this.lastSyncedAt < this.cacheTtlMs;
    if (isFresh && !force) {
      return { ok: true, count: this.items.length, cached: true };
    }
    if (this._syncPromise) {
      return this._syncPromise;
    }

    this.isSyncing = true;
    this._syncPromise = (async () => {
      try {
        const res = await fetch(this.apiUrl, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} dari konten.siapp.in`);
        }
        const json = await res.json();
        const rawItems = Array.isArray(json?.data?.items) ? json.data.items : [];
        const normalized = rawItems.map((item) => this.#normalizeItem(item)).filter(Boolean);

        this.items = normalized;
        this.lastSyncedAt = Date.now();
        this.lastError = '';
        return { ok: true, count: this.items.length, cached: false };
      } catch (err) {
        this.lastError = err.message || 'Gagal sinkronisasi konten.siapp.in';
        return { ok: false, count: this.items.length, error: this.lastError };
      } finally {
        this.isSyncing = false;
        this._syncPromise = null;
      }
    })();

    return this._syncPromise;
  }

  getItems({ section = 'all' } = {}) {
    if (!section || section === 'all') return this.items;
    if (section === 'mixed') {
      return this.items.filter((i) => i.section === 'konten' || i.section === 'katalog');
    }
    return this.items.filter((i) => i.section === section);
  }

  getItemById(id, variantKey = null) {
    const item = this.items.find((i) => i.id === id) || null;
    if (!item) return null;
    if (variantKey) {
      const foundVar = item.variants.find((v) => v.key === variantKey);
      if (foundVar) {
        return { ...item, videoUrl: foundVar.videoUrl, activeVariant: foundVar.key };
      }
    }
    return item;
  }

  pickNextPromo({ pool = 'mixed', lastId = '' } = {}) {
    const list = this.getItems({ section: pool === 'all' ? 'all' : pool });
    const fallback = list.length > 0 ? list : this.items;
    if (fallback.length === 0) return null;

    const candidates = fallback.length > 1 ? fallback.filter((i) => i.id !== lastId) : fallback;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    if (!chosen) return null;

    // Jika ada 2 varian video (misal v1 katalog & v2 editorial), acak salah satu agar bervariasi
    const chosenVariant =
      chosen.variants.length > 1
        ? chosen.variants[Math.floor(Math.random() * chosen.variants.length)]
        : chosen.variants[0];

    return {
      ...chosen,
      videoUrl: chosenVariant?.videoUrl || chosen.videoUrl,
      activeVariant: chosenVariant?.key || 'v1',
    };
  }

  getSummary() {
    const sections = { konten: 0, katalog: 0, tutorial: 0 };
    for (const item of this.items) {
      if (sections[item.section] !== undefined) sections[item.section] += 1;
    }
    return {
      count: this.items.length,
      sections,
      lastSyncedAt: this.lastSyncedAt || null,
      lastError: this.lastError || null,
      isSyncing: this.isSyncing,
    };
  }
}
