import { formatINR } from '@pg/shared';
import PDFDocument from 'pdfkit';

/** The PDF base fonts have no ₹ glyph. */
export const rs = (paise: number) => formatINR(paise, 'Rs. ');

export interface DocTable {
  heading?: string;
  columns: { label: string; width?: number; align?: 'left' | 'right' }[];
  rows: (string | number)[][];
}

export interface DocSpec {
  title: string;
  subtitle?: string;
  headerLines?: string[];
  sections?: { heading?: string; rows: [string, string][] }[];
  tables?: DocTable[];
  highlight?: { label: string; value: string };
  footer?: string;
  landscape?: boolean;
}

const INK = '#17302c';
const MUTED = '#5f6f6b';
const LINE = '#d9e0dd';
const ACCENT = '#0f6b5c';

export function renderPdf(spec: DocSpec): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, layout: spec.landscape ? 'landscape' : 'portrait', bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (d: Buffer) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = () => doc.page.height - doc.page.margins.bottom - 24;

    doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(18).text(spec.title, left, doc.y);
    if (spec.subtitle) doc.fillColor(MUTED).font('Helvetica').fontSize(10).text(spec.subtitle);
    for (const line of spec.headerLines ?? []) doc.fillColor(INK).font('Helvetica').fontSize(10).text(line);
    doc.moveDown(0.6);
    doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor(LINE).stroke();
    doc.moveDown(0.8);

    for (const section of spec.sections ?? []) {
      if (section.heading) {
        doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(11).text(section.heading, left);
        doc.moveDown(0.3);
      }
      for (const [label, value] of section.rows) {
        if (doc.y > bottom()) doc.addPage();
        const y = doc.y;
        doc.fillColor(MUTED).font('Helvetica').fontSize(10).text(label, left, y, { width: width * 0.42 });
        const afterLabel = doc.y;
        doc.fillColor(INK).font('Helvetica').fontSize(10).text(value, left + width * 0.42, y, { width: width * 0.58 });
        doc.y = Math.max(afterLabel, doc.y) + 3;
      }
      doc.moveDown(0.8);
    }

    for (const table of spec.tables ?? []) {
      if (table.heading) {
        if (doc.y > bottom() - 40) doc.addPage();
        doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(11).text(table.heading, left);
        doc.moveDown(0.3);
      }
      const totalWeight = table.columns.reduce((sum, col) => sum + (col.width ?? 1), 0);
      const widths = table.columns.map((col) => ((col.width ?? 1) / totalWeight) * width);
      const drawRow = (cells: (string | number)[], bold = false) => {
        const heights = cells.map((cell, i) => {
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
          return doc.heightOfString(String(cell ?? ''), { width: widths[i] - 6 });
        });
        const height = Math.max(12, ...heights) + 6;
        if (doc.y + height > bottom()) {
          doc.addPage();
        }
        const y = doc.y;
        let x = left;
        cells.forEach((cell, i) => {
          doc.fillColor(bold ? ACCENT : INK).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9)
            .text(String(cell ?? ''), x + 3, y + 3, { width: widths[i] - 6, align: table.columns[i].align ?? 'left' });
          x += widths[i];
        });
        doc.moveTo(left, y + height).lineTo(left + width, y + height).strokeColor(LINE).stroke();
        doc.x = left;
        doc.y = y + height;
      };
      drawRow(table.columns.map((col) => col.label), true);
      if (!table.rows.length) drawRow(table.columns.map((_, i) => (i === 0 ? 'No records' : '')));
      for (const row of table.rows) drawRow(row);
      doc.moveDown(1);
    }

    if (spec.highlight) {
      if (doc.y > bottom() - 50) doc.addPage();
      const y = doc.y;
      doc.roundedRect(left, y, width, 36, 4).fillColor('#e7f2ef').fill();
      doc.fillColor(INK).font('Helvetica').fontSize(11).text(spec.highlight.label, left + 12, y + 12);
      doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(13).text(spec.highlight.value, left + 12, y + 11, { width: width - 24, align: 'right' });
      doc.x = left;
      doc.y = y + 48;
    }
    if (spec.footer) doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(spec.footer, left, doc.y, { width });

    doc.end();
  });
}

export function pdfResponse(buffer: Buffer, filename: string) {
  return new Response(new Uint8Array(buffer), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` },
  });
}

export interface ExportTable {
  title: string;
  columns: { label: string; key: string; money?: boolean }[];
  rows: Record<string, unknown>[];
}

/** Stops spreadsheet apps executing a student-supplied value such as `=HYPERLINK(...)`. */
function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s) && typeof value !== 'number') s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const cellValue = (row: Record<string, unknown>, col: ExportTable['columns'][number]) => {
  const value = row[col.key];
  return col.money && typeof value === 'number' ? value / 100 : value;
};

export async function exportResponse(format: string, table: ExportTable): Promise<Response> {
  const slug = table.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (format === 'csv') {
    const lines = [table.columns.map((col) => csvCell(col.label)).join(',')];
    for (const row of table.rows) lines.push(table.columns.map((col) => csvCell(cellValue(row, col))).join(','));
    return new Response(`﻿${lines.join('\r\n')}`, {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${slug}.csv"` },
    });
  }
  if (format === 'xlsx') {
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet(table.title.slice(0, 31).replace(/[\\/*?:[\]]/g, ' '));
    sheet.addRow(table.columns.map((col) => col.label)).font = { bold: true };
    for (const row of table.rows) {
      // Strings are written as plain text values, so ExcelJS never treats them as formulas.
      sheet.addRow(table.columns.map((col) => cellValue(row, col) ?? ''));
    }
    table.columns.forEach((col, i) => {
      const column = sheet.getColumn(i + 1);
      column.width = Math.max(12, col.label.length + 2);
      if (col.money) column.numFmt = '#,##0.00';
    });
    const buffer = await book.xlsx.writeBuffer();
    return new Response(new Uint8Array(buffer as ArrayBuffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${slug}.xlsx"`,
      },
    });
  }
  const pdf = await renderPdf({
    title: table.title,
    landscape: table.columns.length > 5,
    tables: [
      {
        columns: table.columns.map((col) => ({ label: col.label, align: col.money ? 'right' : 'left' })),
        rows: table.rows.map((row) =>
          table.columns.map((col) => {
            const value = row[col.key];
            return col.money && typeof value === 'number' ? rs(value) : String(value ?? '');
          }),
        ),
      },
    ],
  });
  return pdfResponse(pdf, `${slug}.pdf`);
}
