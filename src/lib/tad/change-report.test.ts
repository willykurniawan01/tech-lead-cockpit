import { describe, expect, it } from 'vitest';
import { SCOPE_PART, TASK_INTRO, buildChangeReport, changeReportText, detailTaskTitles, readableLine, taskChangeText } from './change-report';

const A = '[BACKEND][CORE-API][ORDER] - Develop Model order';
const B = '[BACKEND][CORE-API][ORDER] - API Create Order';
const C = '[WEB-FE][CMS][ORDER] - Slicing Halaman Order';

function tad(o: { modelA?: string; acB?: string; arch?: string; spB?: string; withC?: boolean; withB?: boolean; history?: string } = {}) {
  const withB = o.withB ?? true;
  return [
    '# TAD - Order',
    '',
    '# Document Information',
    '',
    '| Versi | Tanggal |',
    '|---|---|',
    `| ${o.history ?? '1'} | 2026-12-01 |`,
    '',
    '# Development Analysis',
    '',
    '## Architecture',
    '',
    o.arch ?? 'Service memanggil gateway.',
    '',
    '# Development Scope',
    '',
    '|   | **Service Name** | **Task Name** | **Story Point** | **Jira Task** |',
    '|---|---|---|---|---|',
    `| 1 | CORE-API | ${A} | 2 | ORD-11 |`,
    ...(withB ? [`| 2 | CORE-API | ${B} | ${o.spB ?? '3'} | ORD-12 |`] : []),
    ...(o.withC ? [`| 3 | CMS | ${C} | 5 |   |`] : []),
    '',
    '# Detail Task',
    '',
    'Aturan umum semua task.',
    '',
    `## ${A}`,
    '',
    '#### Model',
    '',
    '| **Kolom** | **Tipe** |',
    '|---|---|',
    o.modelA ?? '| `id` | bigint |',
    '',
    '```bash',
    '# bukan heading',
    '```',
    '',
    ...(withB ? [`## ${B}`, '', '#### Description', '', 'Membuat order.', '', '#### Acceptance Criteria', '', o.acB ?? '- Order tersimpan.', ''] : []),
    ...(o.withC ? [`## ${C}`, '', '#### UI Slicing', '', 'Halaman list order.', ''] : []),
  ].join('\n');
}

describe('detailTaskTitles', () => {
  it('lists the headings right under Detail Task, ignoring sub-headings and code blocks', () => {
    expect(detailTaskTitles(tad({ withC: true }))).toEqual([A, B, C]);
  });
});

describe('buildChangeReport', () => {
  it('puts each change under its task and sub-heading, with the Jira key from Development Scope', () => {
    const r = buildChangeReport(tad(), tad({ modelA: '| `id` | uuid |', acB: '- Order tersimpan dengan status PENDING.' }));
    expect(r.general).toEqual([]);
    expect(r.tasks.map((t) => [t.title, t.status, t.jiraKeys, t.parts.map((p) => [p.name, p.added, p.removed])])).toEqual([
      [A, 'berubah', ['ORD-11'], [['Model', 1, 1]]],
      [B, 'berubah', ['ORD-12'], [['Acceptance Criteria', 1, 1]]],
    ]);
    expect(r.tasks[0].parts[0].samples).toEqual([
      { type: 'del', text: 'id · bigint' },
      { type: 'add', text: 'id · uuid' },
    ]);
  });

  it('gives a scope row change (story point) to its task', () => {
    const r = buildChangeReport(tad(), tad({ spB: '5' }));
    expect(r.tasks).toHaveLength(1);
    expect(r.tasks[0].title).toBe(B);
    expect(r.tasks[0].parts.map((p) => [p.name, p.added, p.removed])).toEqual([[SCOPE_PART, 1, 1]]);
  });

  it('reports new and removed tasks', () => {
    const r = buildChangeReport(tad(), tad({ withB: false, withC: true }));
    expect(r.tasks.map((t) => [t.title, t.status])).toEqual([
      [C, 'baru'],
      [B, 'dihapus'],
    ]);
  });

  it('collects changes outside Detail Task as general, and skips Document Information', () => {
    const r = buildChangeReport(tad(), tad({ arch: 'Service memanggil gateway lewat queue.', history: '2' }));
    expect(r.tasks).toEqual([]);
    expect(r.general.map((p) => [p.name, p.added, p.removed])).toEqual([['Development Analysis › Architecture', 1, 1]]);
  });

  it('ignores format-only differences from Confluence (spacing, escapes, table padding)', () => {
    const fromConfluence = tad()
      .replace('| 1 | CORE-API |', '|1|CORE-API|')
      .replace('Membuat order.', 'Membuat  order\\.')
      .replace('|---|---|---|---|---|', '| --- | --- | --- | --- | --- |');
    expect(buildChangeReport(fromConfluence, tad())).toEqual({ tasks: [], general: [] });
  });

  it('labels lines right under a task heading', () => {
    const before = tad();
    const after = before.replace(`## ${A}\n\n`, `## ${A}\n\nCatatan baru untuk task ini.\n\n`);
    expect(buildChangeReport(before, after).tasks[0].parts.map((p) => p.name)).toEqual([TASK_INTRO]);
  });
});

describe('report text', () => {
  it('reads as one block per task, grouped by status', () => {
    const r = buildChangeReport(tad(), tad({ modelA: '| `id` | uuid |', withC: true, arch: 'Pakai queue.' }));
    const text = changeReportText(r, { title: 'TAD - Order', baseVersion: 7, date: '2026-12-08' });
    expect(text).toContain('Dibanding Confluence v7 → draft terbaru (2026-12-08)');
    expect(text).toContain(`TASK BERUBAH (1)\n\n${A} (ORD-11) — Berubah\n  - Model (+1 / −1 baris)\n      − id · bigint\n      + id · uuid`);
    expect(text).toContain(`TASK BARU (1)\n\n${C} — Task baru`);
    expect(text).toContain('BAGIAN UMUM (berlaku untuk semua developer)\n\n- Development Analysis › Architecture (+1 / −1 baris)');
    expect(text.indexOf('TASK BERUBAH')).toBeLessThan(text.indexOf('TASK BARU'));
  });

  it('says so when nothing changed', () => {
    expect(changeReportText({ tasks: [], general: [] }, { title: 'X' })).toContain('Tidak ada perubahan isi');
  });

  it('copies one task on its own', () => {
    expect(taskChangeText({ title: B, status: 'dihapus', jiraKeys: ['ORD-12'], parts: [] })).toBe(
      `${B} (ORD-12) — Dihapus dari TAD\n  Task ini tidak ada lagi di TAD; hentikan pengerjaan dan konfirmasi ke Tech Lead.`,
    );
  });

  it('turns markup into one readable line', () => {
    expect(readableLine('| **Kolom** | `id` <br> baru |')).toBe('Kolom · id baru');
    expect(readableLine('#### Acceptance Criteria')).toBe('Acceptance Criteria');
    expect(readableLine('- Order tersimpan.')).toBe('Order tersimpan.');
    expect(readableLine('2. [x] Response 201.')).toBe('Response 201.');
  });
});
