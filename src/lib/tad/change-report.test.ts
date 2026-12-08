import { describe, expect, it } from 'vitest';
import { SCOPE_PART, TASK_INTRO, buildChangeReport, changeReportText, detailTaskTitles, explainRequest, readableLine, taskChangeText } from './change-report';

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

describe('explainRequest', () => {
  it('sends each task with its changed lines and its Detail Task from both versions', () => {
    const before = tad();
    const after = tad({ modelA: '| `id` | uuid |', withB: false, withC: true });
    const req = explainRequest(buildChangeReport(before, after), before, after, 'TAD - Order');
    expect(req.title).toBe('TAD - Order');
    expect(req.tasks.map((t) => [t.title, t.status, Boolean(t.before), Boolean(t.after)])).toEqual([
      [A, 'berubah', true, true],
      [C, 'baru', false, true],
      [B, 'dihapus', true, false],
    ]);
    expect(req.tasks[0].changes).toBe('[Model]\n- id · bigint\n+ id · uuid');
    expect(req.tasks[0].before).toContain('| `id` | bigint |');
    expect(req.tasks[0].after).toContain('| `id` | uuid |');
    expect(req.general).toBe('');
  });

  it('keeps all changed lines, not only the samples', () => {
    const before = tad();
    const many = Array.from({ length: 10 }, (_, i) => `| \`c${i}\` | int |`).join('\n');
    const r = buildChangeReport(before, tad({ modelA: many }));
    expect(r.tasks[0].parts[0].samples).toHaveLength(4);
    expect(r.tasks[0].parts[0].lines).toHaveLength(11);
  });
});

describe('report text', () => {
  it('with an AI explanation, says what changed in words and names the parts instead of copying lines', () => {
    const r = buildChangeReport(tad(), tad({ modelA: '| `id` | uuid |' }));
    const text = taskChangeText(r.tasks[0], { summary: 'ID jadi UUID.', flow: ['Sebelumnya auto-increment, sekarang dibuat service.'], details: ['Tipe kolom id berubah dari bigint menjadi uuid.'], action: 'Ubah migration.' });
    expect(text).toBe(
      [
        `${A} (ORD-11) — Berubah`,
        '  ID jadi UUID.',
        '  Perubahan alur:',
        '    • Sebelumnya auto-increment, sekarang dibuat service.',
        '  Rincian perubahan:',
        '    • Tipe kolom id berubah dari bigint menjadi uuid.',
        '  Yang perlu dilakukan: Ubah migration.',
        '  Bagian TAD yang berubah: Model',
      ].join('\n'),
    );
    expect(text).not.toContain('bigint |');
  });

  it('explains the general part in words too', () => {
    const r = buildChangeReport(tad(), tad({ arch: 'Pakai queue.' }));
    const text = changeReportText(r, { title: 'X' }, { tasks: {}, general: 'Gateway lewat queue.', generalDetails: ['Pemanggilan gateway kini asinkron.'] });
    expect(text).toContain('BAGIAN UMUM (berlaku untuk semua developer)\n\nGateway lewat queue.\nRincian perubahan:\n  • Pemanggilan gateway kini asinkron.\nBagian TAD yang berubah: Development Analysis › Architecture');
    expect(text).not.toContain('Service memanggil gateway.');
  });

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
