import type { ExportBundle } from '@/lib/types';

/**
 * One CSV field.
 *
 * Two separate jobs. The quoting is ordinary RFC 4180. The leading apostrophe
 * is not: a note that starts with =, +, - or @ is read as a FORMULA by Excel,
 * Sheets and Numbers, so "=1+1" in a journal entry becomes 2 on open and
 * something like =HYPERLINK(...) becomes a live link in the reader's sheet.
 * Their own note is not a threat to them, but it is still their note being
 * silently rewritten, and an export that changes the data is a broken export.
 */
function csvField(value: unknown): string {
  if (value == null) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const COLUMNS: { header: string; pick: (row: ExportBundle['attendance'][number]) => unknown }[] = [
  { header: 'date',            pick: (r) => r.attendance_date },
  { header: 'time',            pick: (r) => new Date(r.checked_in_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) },
  { header: 'checked_in_at',   pick: (r) => r.checked_in_at },
  { header: 'place',           pick: (r) => r.gym_name },
  { header: 'mood',            pick: (r) => r.mood },
  { header: 'note',            pick: (r) => r.note },
  { header: 'distance_meters', pick: (r) => r.distance_meters },
  { header: 'accuracy_meters', pick: (r) => r.accuracy_meters },
  { header: 'latitude',        pick: (r) => r.latitude },
  { header: 'longitude',       pick: (r) => r.longitude },
];

/** The attendance log as a spreadsheet, one row per visit. */
export function attendanceCsv(bundle: ExportBundle): string {
  const lines = [COLUMNS.map((c) => csvField(c.header)).join(',')];
  for (const row of bundle.attendance) {
    lines.push(COLUMNS.map((c) => csvField(c.pick(row))).join(','));
  }
  // CRLF and a UTF-8 BOM, both for Excel: without the BOM it reads the file as
  // the local codepage and mangles every accented place name.
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** Hand a string to the browser as a file. */
export function download(filename: string, contents: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking immediately can cancel the download in Safari; a tick is enough.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** `radius-2026-09-12` — sortable, and obvious a year later. */
export function exportName(suffix: string) {
  return `radius-${new Date().toLocaleDateString('en-CA')}.${suffix}`;
}
