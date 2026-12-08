// @vitest-environment node
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import type { ChangeExplanation, ChangeReport } from './change-report';
import { changeReportDoc, orderedTasks } from './change-report-pdf';

const report: ChangeReport = {
  tasks: [
    { title: 'Task Dihapus', status: 'dihapus', jiraKeys: ['ORD-3'], parts: [] },
    { title: 'Task Baru', status: 'baru', jiraKeys: [], parts: [] },
    {
      title: 'Task Berubah',
      status: 'berubah',
      jiraKeys: ['ORD-1'],
      parts: [{ name: 'Model', added: 1, removed: 1, samples: [], lines: [{ type: 'del', text: 'id · bigint' }, { type: 'add', text: 'id · uuid → v4' }] }],
    },
  ],
  general: [{ name: 'Development Analysis › Architecture', added: 1, removed: 0, samples: [], lines: [{ type: 'add', text: 'Pakai queue.' }] }],
};
const explanation: ChangeExplanation = {
  tasks: { 'Task Berubah': { summary: 'ID jadi UUID.', flow: ['Sebelumnya auto-increment → sekarang dibuat service.'], details: ['Tipe kolom id: bigint → uuid.'], action: 'Ubah migration.' } },
  general: 'Gateway lewat queue.',
  generalDetails: ['Pemanggilan gateway kini asinkron.'],
};
const meta = { title: 'TAD - Order', baseVersion: 7, pageUrl: 'https://example.invalid/p/1', date: '2026-12-08' };

/** Every string in a pdfmake definition, in order. */
function texts(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(texts);
  if (node && typeof node === 'object') return Object.entries(node).flatMap(([k, v]) => (['text', 'stack', 'ul', 'table', 'body', 'content'].includes(k) || Array.isArray(v) ? texts(v) : []));
  return [];
}

describe('changeReportDoc', () => {
  it('orders tasks changed, new, removed and numbers them the same in the list and the sections', () => {
    expect(orderedTasks(report).map((t) => t.title)).toEqual(['Task Berubah', 'Task Baru', 'Task Dihapus']);
    const all = texts(changeReportDoc(report, meta, explanation).content).join('\n');
    expect(all).toContain('1. Task Berubah');
    expect(all).toContain('2. Task Baru');
    expect(all).toContain('3. Task Dihapus');
    expect(all.indexOf('Daftar task')).toBeLessThan(all.indexOf('1. Task Berubah'));
  });

  it('shows the explanation and concrete changes in words, never the raw changed lines', () => {
    const all = texts(changeReportDoc(report, meta, explanation).content).join('\n');
    expect(all).toContain('ID jadi UUID.');
    expect(all).toContain('Sebelumnya auto-increment -> sekarang dibuat service.');
    expect(all).toContain('Rincian perubahan');
    expect(all).toContain('Tipe kolom id: bigint -> uuid.');
    expect(all).toContain('Ubah migration.');
    expect(all).toContain('Bagian TAD yang berubah: ');
    expect(all).toContain('Model');
    expect(all).not.toContain('id · bigint');
    expect(all).not.toContain('Pakai queue.');
    expect(all).not.toContain('→');
    expect(all).toContain('Gateway lewat queue.');
    expect(all).toContain('Pemanggilan gateway kini asinkron.');
    expect(all).toContain('Dibanding Confluence v7 dengan draft terbaru');
  });

  it('works without an explanation and says when nothing changed', () => {
    const plain = texts(changeReportDoc(report, meta).content).join('\n');
    expect(plain).not.toContain('Rincian perubahan');
    expect(plain).not.toMatch(/^Penjelasan$/m);
    expect(plain).toContain('Penjelasan AI tidak tersedia untuk task ini');
    expect(plain).not.toContain('id · bigint');
    expect(texts(changeReportDoc({ tasks: [], general: [] }, meta).content).join('\n')).toContain('Tidak ada perubahan isi');
  });

  it('renders to a PDF with the bundled Roboto font', async () => {
    const pdfmake = createRequire(import.meta.url)('pdfmake');
    const dir = 'node_modules/pdfmake/build/fonts/Roboto/';
    pdfmake.setFonts({ Roboto: { normal: `${dir}Roboto-Regular.ttf`, bold: `${dir}Roboto-Medium.ttf`, italics: `${dir}Roboto-Italic.ttf`, bolditalics: `${dir}Roboto-MediumItalic.ttf` } });
    const buf: Buffer = await pdfmake.createPdf(changeReportDoc(report, meta, explanation)).getBuffer();
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
