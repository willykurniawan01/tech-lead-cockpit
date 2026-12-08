/**
 * The change report as an A4 PDF for developers: a summary, one section per task (AI explanation
 * of the flow change and the concrete changes in plain words, never raw Markdown lines) and the
 * general part. {@link changeReportDoc} only
 * builds the pdfmake definition (pure, testable); {@link changeReportPdf} loads pdfmake on demand.
 */

import type { Content, Style, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { STATUS_LABEL, type ChangeExplanation, type ChangePart, type ChangeReport, type ChangeReportMeta, type TaskChange, type TaskChangeStatus } from './change-report';

const C = {
  text: '#1f2937',
  muted: '#6b7280',
  border: '#e5e7eb',
  head: '#f3f4f6',
  accent: '#4f46e5',
  note: '#f5f7ff',
};

/** Roboto has no arrow glyphs; AI text and TAD lines may contain them. */
const pdfText = (s: string) => s.replace(/[→⇒➜➔⟶]/g, '->').replace(/[←⇐⟵]/g, '<-');

/** pdfkit's default ligatures turn "fl"/"fi" into one glyph that is lost when text is copied from the PDF. */
const NO_LIGATURES = { liga: false } as unknown as NonNullable<Style['fontFeatures']>;

const SHORT_STATUS: Record<TaskChangeStatus, string> = { berubah: 'Berubah', baru: 'Task baru', dihapus: 'Dihapus' };

const STATUS_COLOR: Record<TaskChangeStatus, string> = { berubah: '#b45309', baru: '#15803d', dihapus: '#b91c1c' };

/** Tasks in report order: changed, then new, then removed (the numbering used everywhere in the PDF). */
export function orderedTasks(r: ChangeReport): TaskChange[] {
  const order: TaskChangeStatus[] = ['berubah', 'baru', 'dihapus'];
  return order.flatMap((s) => r.tasks.filter((t) => t.status === s));
}

function longDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

const thin = {
  hLineWidth: () => 0.5,
  vLineWidth: () => 0.5,
  hLineColor: () => C.border,
  vLineColor: () => C.border,
  paddingLeft: () => 6,
  paddingRight: () => 6,
  paddingTop: () => 4,
  paddingBottom: () => 4,
};

/** "Model, Acceptance Criteria" — where in the TAD the task changed, without the lines themselves. */
function partsLine(parts: ChangePart[]): Content | null {
  if (!parts.length) return null;
  return { text: [{ text: 'Bagian TAD yang berubah: ', bold: true }, parts.map((p) => pdfText(p.name)).join(', ')], fontSize: 8.5, color: C.muted, margin: [0, 6, 0, 0] };
}

type Explained = { summary: string; flow: string[]; details: string[]; action?: string };

/** The explanation as one boxed table, a row per block, so a long one breaks between blocks. */
function explanationBox(e: Explained): Content {
  const label = (t: string) => ({ text: t, bold: true, fontSize: 9, color: C.accent, margin: [0, 0, 0, 2] }) as Content;
  const rows: Content[] = [{ stack: [label('Penjelasan'), { text: pdfText(e.summary), fontSize: 9.5 }] }];
  if (e.flow.length) rows.push({ stack: [label('Perubahan alur'), { ul: e.flow.map(pdfText), fontSize: 9.5 }] });
  if (e.details.length) rows.push({ stack: [label('Rincian perubahan'), { ul: e.details.map(pdfText), fontSize: 9.5 }] });
  if (e.action) rows.push({ stack: [label('Yang perlu dilakukan'), { text: pdfText(e.action), fontSize: 9.5 }] });
  return {
    table: { widths: ['*'], dontBreakRows: true, body: rows.map((r) => [{ ...(r as object), fillColor: C.note } as TableCell]) },
    layout: { ...thin, hLineWidth: (i: number, node: { table: { body: unknown[] } }) => (i === 0 || i === node.table.body.length ? 0.5 : 0), paddingTop: () => 6, paddingBottom: () => 6, paddingLeft: () => 9, paddingRight: () => 9 },
    margin: [0, 6, 0, 0],
  };
}

function taskSection(t: TaskChange, no: number, e?: ChangeExplanation): Content[] {
  const ex = e?.tasks[t.title];
  const note =
    t.status === 'baru'
      ? ex
        ? ''
        : 'Task baru: baca Detail Task lengkap di TAD.'
      : t.status === 'dihapus'
        ? ex
          ? ''
          : 'Task ini tidak ada lagi di TAD. Hentikan pengerjaan dan konfirmasi ke Tech Lead.'
        : ex
          ? ''
          : 'Penjelasan AI tidak tersedia untuk task ini. Lihat Detail Task di TAD.';
  const parts = t.status === 'berubah' ? partsLine(t.parts) : null;
  return [
    {
      stack: [
        { text: `${no}. ${t.title}`, bold: true, fontSize: 11 },
        {
          text: [{ text: STATUS_LABEL[t.status], color: STATUS_COLOR[t.status], bold: true }, ...(t.jiraKeys.length ? [{ text: `   ·   Jira: ${t.jiraKeys.join(', ')}`, color: C.muted }] : [])],
          fontSize: 9,
          margin: [0, 2, 0, 0],
        },
        { canvas: [{ type: 'line', x1: 0, y1: 4, x2: 515, y2: 4, lineWidth: 0.5, lineColor: C.border }] },
      ],
      unbreakable: true,
      headlineLevel: 1,
      margin: [0, 16, 0, 0],
    },
    ...(ex ? [explanationBox(ex)] : []),
    ...(note ? [{ text: note, fontSize: 9, color: C.muted, italics: true, margin: [0, 6, 0, 0] } as Content] : []),
    ...(parts ? [parts] : []),
  ];
}

export function changeReportDoc(r: ChangeReport, meta: ChangeReportMeta, e?: ChangeExplanation): TDocumentDefinitions {
  const tasks = orderedTasks(r);
  const count = (s: TaskChangeStatus) => r.tasks.filter((t) => t.status === s).length;
  const stat = (n: number, label: string, color: string): TableCell => ({
    stack: [
      { text: String(n), fontSize: 16, bold: true, color },
      { text: label, fontSize: 8.5, color: C.muted },
    ],
    alignment: 'center',
  });
  const subtitle = [`Dibanding Confluence${meta.baseVersion ? ` v${meta.baseVersion}` : ''} dengan draft terbaru`, longDate(meta.date)].filter(Boolean).join('   ·   ');

  const content: Content[] = [
    { text: 'Laporan Perubahan TAD', fontSize: 18, bold: true },
    { text: meta.title, fontSize: 12, margin: [0, 2, 0, 0] },
    { text: subtitle, fontSize: 9, color: C.muted, margin: [0, 4, 0, 0] },
    ...(meta.pageUrl ? [{ text: meta.pageUrl, link: meta.pageUrl, fontSize: 8.5, color: C.accent, margin: [0, 2, 0, 0] } as Content] : []),
    {
      table: { widths: ['*', '*', '*', '*'], body: [[stat(count('berubah'), 'task berubah', STATUS_COLOR.berubah), stat(count('baru'), 'task baru', STATUS_COLOR.baru), stat(count('dihapus'), 'task dihapus', STATUS_COLOR.dihapus), stat(r.general.length, 'bagian umum', C.accent)]] },
      layout: { ...thin, paddingTop: () => 8, paddingBottom: () => 8 },
      margin: [0, 14, 0, 0],
    },
  ];

  if (!tasks.length && !r.general.length) {
    content.push({ text: 'Tidak ada perubahan isi dibanding versi Confluence.', fontSize: 10, color: C.muted, margin: [0, 16, 0, 0] });
  }

  if (tasks.length) {
    content.push(
      { text: 'Daftar task', fontSize: 12, bold: true, margin: [0, 16, 0, 6] },
      {
        table: {
          headerRows: 1,
          widths: [18, '*', 70, 56],
          body: [
            ['No', 'Task', 'Jira', 'Status'].map((h) => ({ text: h, bold: true, fontSize: 8.5, fillColor: C.head })),
            ...tasks.map((t, i) => [
              { text: String(i + 1), fontSize: 8.5 },
              { text: t.title, fontSize: 8.5 },
              { text: t.jiraKeys.join(', ') || '-', fontSize: 8.5 },
              { text: SHORT_STATUS[t.status], fontSize: 8.5, color: STATUS_COLOR[t.status], bold: true },
            ]),
          ],
        },
        layout: thin,
      },
      { text: 'Detail per task', fontSize: 12, bold: true, margin: [0, 22, 0, 0], headlineLevel: 1 },
      ...tasks.flatMap((t, i) => taskSection(t, i + 1, e)),
    );
  }

  if (r.general.length) {
    const parts = partsLine(r.general);
    content.push(
      {
        stack: [
          { text: 'Bagian umum', fontSize: 12, bold: true },
          { text: 'Perubahan di luar Detail Task. Berlaku untuk semua developer.', fontSize: 9, color: C.muted, margin: [0, 2, 0, 0] },
        ],
        unbreakable: true,
        headlineLevel: 1,
        margin: [0, 22, 0, 0],
      },
      ...(e?.general || e?.generalDetails?.length ? [explanationBox({ summary: e.general ?? 'Lihat rincian di bawah.', flow: [], details: e.generalDetails ?? [] })] : []),
      ...(parts ? [parts] : []),
    );
  }

  return {
    pageSize: 'A4',
    pageMargins: [40, 44, 40, 48],
    info: { title: `Laporan Perubahan - ${meta.title}` },
    // A heading that would end a page with nothing under it moves to the next page.
    pageBreakBefore: (node, q) => node.headlineLevel === 1 && q.getFollowingNodesOnPage().length === 0,
    defaultStyle: { font: 'Roboto', fontSize: 10, color: C.text, lineHeight: 1.2, fontFeatures: NO_LIGATURES },
    footer: (page, pages) => ({
      columns: [
        { text: meta.title, fontSize: 7.5, color: C.muted },
        { text: `Halaman ${page} dari ${pages}`, fontSize: 7.5, color: C.muted, alignment: 'right' },
      ],
      margin: [40, 16, 40, 0],
    }),
    content,
  };
}

/** Builds the PDF in the browser. pdfmake and its fonts (~2 MB) are loaded only now. */
export async function changeReportPdf(r: ChangeReport, meta: ChangeReportMeta, e?: ChangeExplanation): Promise<Blob> {
  const [{ default: pdfMake }, { default: vfs }] = await Promise.all([import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts')]);
  pdfMake.addVirtualFileSystem(vfs);
  return pdfMake.createPdf(changeReportDoc(r, meta, e)).getBlob();
}
