import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LiveHostAI } from '../src/ai.js';
import { DefaultVoiceManager } from '../src/defaultVoices.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const AUDIO_DIR = path.join(ROOT_DIR, 'public', 'audio');
const DEFAULTS_DIR = path.join(AUDIO_DIR, 'defaults');

const force = process.argv.includes('--force');

const ai = new LiveHostAI({
  apiKey: (process.env.GEMINI_API_KEY || '').trim(),
  textModel: process.env.GEMINI_TEXT_MODEL || 'gemini-helium',
  ttsModel: process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
  ttsVoice: process.env.GEMINI_TTS_VOICE || 'Kore',
  brandName: process.env.BRAND_NAME || 'Siapp.in Undangan Digital',
  sellingChannel: (process.env.SELLING_CHANNEL || 'bio').trim().toLowerCase(),
  safeMode: String(process.env.TIKTOK_SAFE_MODE || 'true').toLowerCase() !== 'false',
  audioDir: AUDIO_DIR,
  catalogPath: path.join(ROOT_DIR, 'catalog.json'),
  faqMdPath: path.join(ROOT_DIR, 'faq-popups.md'),
});

if (!ai.isConfigured()) {
  console.error('GEMINI_API_KEY belum diisi di .env. Tidak bisa generate suara AI.');
  process.exit(1);
}

const manager = new DefaultVoiceManager({
  defaultsDir: DEFAULTS_DIR,
  sellingChannel: ai.sellingChannel,
  safeMode: ai.safeMode,
  ttsVoice: ai.ttsVoice,
});

console.log(`Generating default AI voice clips (voice=${ai.ttsVoice}, model=${ai.ttsModel}, force=${force})...`);
const result = await manager.ensureGenerated(ai, {
  force,
  onProgress: (ev) => {
    if (ev.status === 'ok') {
      console.log(`  [OK] ${ev.id}`);
    } else {
      console.error(`  [ERR] ${ev.id || 'clip'}: ${ev.error}`);
    }
  },
});

console.log(`Selesai! Generated: ${result.generated}, Skipped (sudah ada): ${result.skipped}, Errors: ${result.errors.length}`);
if (result.errors.length > 0) {
  process.exitCode = 1;
}
