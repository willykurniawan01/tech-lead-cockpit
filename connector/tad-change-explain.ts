import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_AI_SELECTION, isAiSelection, type AiSelection } from '../src/lib/ai/types.ts';
import type { ChangeExplanation, ExplainRequestBody, TaskExplanation } from '../src/lib/tad/change-report.ts';
import { startProviderRun } from './ai-providers.ts';

/**
 * Explains a TAD change report for developers: per task what changed and how its flow changed,
 * from the changed lines and the task's Detail Task in the Confluence version and the draft.
 * Text only: the AI gets no tools and no workspace.
 */

const TIMEOUT_MS = 240_000;
export const MAX_EXPLAIN_REQUEST_BYTES = 1024 * 1024;

export const EXPLAIN_SYSTEM_PROMPT = [
  'Kamu membantu Tech Lead menjelaskan perubahan Technical Architecture Document (TAD) kepada developer yang mengerjakan tiap task.',
  'Bandingkan versi Confluence (yang sudah dibaca developer) dengan versi baru. Fokus pada perubahan ALUR: urutan langkah, service/endpoint yang dipanggil, payload/response, status, validasi, kondisi error, dan perubahan tabel/kolom yang memengaruhi alur.',
  'Tulis dalam Bahasa Indonesia teknis yang singkat dan jelas. Jangan mengarang: jelaskan hanya yang terlihat dari data. Bila perubahan hanya redaksional, katakan begitu.',
  'Teks dibaca developer di PDF, jadi JANGAN menyalin baris Markdown/diff (tanpa tanda |, `, **, #, atau awalan +/-). Tulis sebagai kalimat biasa, mis. "Tipe kolom id berubah dari bigint menjadi uuid", "Story point naik dari 3 menjadi 5".',
  'Keluarkan HANYA satu objek JSON tanpa teks lain dan tanpa code fence, dengan bentuk:',
  '{"tasks":[{"no":1,"ringkasan":"1-2 kalimat inti perubahan","alur":["Sebelumnya …, sekarang …"],"rincian":["perubahan konkret: kolom/field/endpoint/nilai lama dan baru"],"tindakan":"yang perlu dilakukan/dicek developer"}],"umum":"1-3 kalimat untuk perubahan di luar Detail Task, atau string kosong","umumRincian":["perubahan konkret di luar Detail Task"]}',
  'Satu item per task, "no" sesuai nomor task di input. "alur" berisi 0-6 poin; kosongkan bila alur tidak berubah. "rincian" berisi 1-8 poin yang mencakup semua perubahan penting di baris yang berubah (bagian Model, Payload, Response, Acceptance Criteria, Development Scope, dll.). Untuk task baru, "ringkasan" menjelaskan isi task, "alur" langkah utamanya, dan "rincian" poin pentingnya. Untuk task dihapus, cukup "ringkasan" dan "tindakan".',
].join('\n');

const STATUS_TEXT = { berubah: 'berubah', baru: 'task baru (belum ada di Confluence)', dihapus: 'dihapus (hanya ada di Confluence)' } as const;

export function buildExplainPrompt(body: ExplainRequestBody): string {
  const tasks = body.tasks.map((t, i) =>
    [
      `### TASK ${i + 1}: ${t.title}`,
      `Status: ${STATUS_TEXT[t.status]}`,
      t.changes.trim() ? `Baris yang berubah ([bagian], - versi Confluence, + versi baru):\n${t.changes}` : '',
      t.before ? `Detail Task versi Confluence:\n${t.before}` : '',
      t.after ? `Detail Task versi baru:\n${t.after}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  return [
    `Dokumen: "${body.title}"`,
    ...tasks,
    body.general.trim() ? `### PERUBAHAN DI LUAR DETAIL TASK\n${body.general}` : '',
    'Jelaskan perubahan di atas sesuai format JSON yang diminta.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Plain text for the PDF: Markdown marks the AI may still use are dropped. */
const str = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/\*\*|__|`/g, '')
        .replace(/^\s*(?:[-*+]\s+|#{1,6}\s+)/, '')
        .replace(/\s+/g, ' ')
        .trim()
    : '';
const list = (v: unknown, max: number) => (Array.isArray(v) ? v : []).map(str).filter(Boolean).slice(0, max);

/** Reads the AI's JSON (tolerating text or a code fence around it) into explanations keyed by task title. */
export function parseExplanation(reply: string, body: ExplainRequestBody): ChangeExplanation {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI tidak mengembalikan penjelasan dalam format JSON.');
  let raw: unknown;
  try {
    raw = JSON.parse(reply.slice(start, end + 1));
  } catch {
    throw new Error('Penjelasan dari AI tidak bisa dibaca (JSON rusak). Coba lagi.');
  }
  const obj = raw as { tasks?: unknown; umum?: unknown; umumRincian?: unknown };
  const tasks: Record<string, TaskExplanation> = {};
  for (const item of Array.isArray(obj.tasks) ? obj.tasks : []) {
    const it = item as Record<string, unknown>;
    const task = body.tasks[Number(it.no) - 1];
    const summary = str(it.ringkasan);
    if (!task || !summary) continue;
    const action = str(it.tindakan);
    tasks[task.title] = { summary, flow: list(it.alur, 8), details: list(it.rincian, 12), ...(action ? { action } : {}) };
  }
  const general = str(obj.umum);
  const generalDetails = list(obj.umumRincian, 12);
  return { tasks, ...(general ? { general } : {}), ...(generalDetails.length ? { generalDetails } : {}) };
}

function isExplainBody(v: unknown): v is ExplainRequestBody {
  const b = v as ExplainRequestBody;
  return Boolean(
    b &&
      typeof b.title === 'string' &&
      typeof b.general === 'string' &&
      Array.isArray(b.tasks) &&
      b.tasks.every((t) => t && typeof t.title === 'string' && typeof t.changes === 'string' && ['baru', 'berubah', 'dihapus'].includes(t.status)),
  );
}

export async function explainTadChanges(input: ExplainRequestBody & { ai?: AiSelection }, run = startProviderRun): Promise<ChangeExplanation> {
  if (!isExplainBody(input)) throw new Error('Data laporan perubahan tidak valid.');
  if (!input.tasks.length && !input.general.trim()) return { tasks: {} };
  const cwd = await mkdtemp(join(tmpdir(), 'tlc-change-explain-'));
  const ai = isAiSelection(input.ai) ? input.ai : DEFAULT_AI_SELECTION;
  try {
    const { reply, error } = await run(ai, 'text', buildExplainPrompt(input), { cwd, timeoutMs: TIMEOUT_MS, systemPrompt: EXPLAIN_SYSTEM_PROMPT }).done;
    if (error) throw new Error(error);
    if (!reply) throw new Error('AI tidak mengembalikan penjelasan.');
    return parseExplanation(reply, input);
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}
