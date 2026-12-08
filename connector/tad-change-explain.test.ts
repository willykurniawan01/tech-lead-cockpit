import { describe, expect, it } from 'vitest';
import type { ExplainRequestBody } from '../src/lib/tad/change-report.ts';
import { buildExplainPrompt, EXPLAIN_SYSTEM_PROMPT, explainTadChanges, parseExplanation } from './tad-change-explain.ts';
import type { startProviderRun } from './ai-providers.ts';

const body: ExplainRequestBody = {
  title: 'TAD - Order',
  tasks: [
    { title: '[BACKEND][CORE-API][ORDER] - API Create Order', status: 'berubah', changes: '[Acceptance Criteria]\n- Order tersimpan.\n+ Order tersimpan dengan status PENDING.', before: 'Membuat order.', after: 'Membuat order dengan status PENDING.' },
    { title: '[WEB-FE][CMS][ORDER] - Slicing Halaman Order', status: 'baru', changes: '', after: 'Halaman list order.' },
  ],
  general: '[Architecture]\n+ Service memanggil gateway lewat queue.',
};

describe('buildExplainPrompt', () => {
  it('numbers the tasks and includes their changes and Detail Task in both versions', () => {
    const p = buildExplainPrompt(body);
    expect(p).toContain('### TASK 1: [BACKEND][CORE-API][ORDER] - API Create Order');
    expect(p).toContain('+ Order tersimpan dengan status PENDING.');
    expect(p).toContain('Detail Task versi Confluence:\nMembuat order.');
    expect(p).toContain('Detail Task versi baru:\nMembuat order dengan status PENDING.');
    expect(p).toContain('### TASK 2: [WEB-FE][CMS][ORDER] - Slicing Halaman Order\n\nStatus: task baru');
    expect(p).not.toContain('TASK 2: [WEB-FE][CMS][ORDER] - Slicing Halaman Order\n\nStatus: task baru (belum ada di Confluence)\n\nBaris yang berubah');
    expect(p).toContain('### PERUBAHAN DI LUAR DETAIL TASK');
  });

  it('asks for the flow, in JSON only', () => {
    expect(EXPLAIN_SYSTEM_PROMPT).toContain('ALUR');
    expect(EXPLAIN_SYSTEM_PROMPT).toContain('"alur"');
    expect(EXPLAIN_SYSTEM_PROMPT).toContain('HANYA satu objek JSON');
    expect(EXPLAIN_SYSTEM_PROMPT).toContain('"rincian"');
    expect(EXPLAIN_SYSTEM_PROMPT).toContain('JANGAN menyalin baris Markdown');
  });
});

describe('parseExplanation', () => {
  it('maps answers to tasks by number, tolerating a code fence', () => {
    const reply = '```json\n{"tasks":[{"no":2,"ringkasan":"Halaman baru.","alur":["Buka menu Order"]},{"no":1,"ringkasan":"Status awal **PENDING**.","alur":["Sebelumnya tanpa status, sekarang PENDING.", ""],"rincian":["- Kolom `status` diisi PENDING saat insert."],"tindakan":"Set status saat insert."},{"no":9,"ringkasan":"tidak ada"}],"umum":"Pakai queue.","umumRincian":["Gateway dipanggil lewat queue."]}\n```';
    expect(parseExplanation(reply, body)).toEqual({
      tasks: {
        [body.tasks[0].title]: { summary: 'Status awal PENDING.', flow: ['Sebelumnya tanpa status, sekarang PENDING.'], details: ['Kolom status diisi PENDING saat insert.'], action: 'Set status saat insert.' },
        [body.tasks[1].title]: { summary: 'Halaman baru.', flow: ['Buka menu Order'], details: [] },
      },
      general: 'Pakai queue.',
      generalDetails: ['Gateway dipanggil lewat queue.'],
    });
  });

  it('fails clearly on a reply without JSON', () => {
    expect(() => parseExplanation('Maaf, saya tidak bisa.', body)).toThrow(/format JSON/);
    expect(() => parseExplanation('{"tasks": [}', body)).toThrow(/JSON rusak/);
  });
});

describe('explainTadChanges', () => {
  it('runs the AI as a text run with the system prompt and parses the reply', async () => {
    const calls: { purpose: string; systemPrompt?: string }[] = [];
    const run = ((_ai, purpose, _prompt, opts) => {
      calls.push({ purpose, systemPrompt: opts.systemPrompt });
      return { done: Promise.resolve({ reply: '{"tasks":[{"no":1,"ringkasan":"Ok."}],"umum":""}' }) };
    }) as typeof startProviderRun;
    const out = await explainTadChanges(body, run);
    expect(out).toEqual({ tasks: { [body.tasks[0].title]: { summary: 'Ok.', flow: [], details: [] } } });
    expect(calls).toEqual([{ purpose: 'text', systemPrompt: EXPLAIN_SYSTEM_PROMPT }]);
  });

  it('passes on the AI error and rejects a malformed request', async () => {
    const failing = (() => ({ done: Promise.resolve({ reply: '', error: 'Claude CLI tidak terpasang.' }) })) as unknown as typeof startProviderRun;
    await expect(explainTadChanges(body, failing)).rejects.toThrow('Claude CLI tidak terpasang.');
    await expect(explainTadChanges({ title: 'x', tasks: [{ title: 'a', status: 'aneh' }], general: '' } as never, failing)).rejects.toThrow(/tidak valid/);
  });

  it('does not call the AI when nothing changed', async () => {
    const never = (() => {
      throw new Error('AI tidak boleh dipanggil');
    }) as unknown as typeof startProviderRun;
    expect(await explainTadChanges({ title: 'x', tasks: [], general: '' }, never)).toEqual({ tasks: {} });
  });
});
