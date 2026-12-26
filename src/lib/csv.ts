/**
 * One CSV cell, safe to open in Excel / Google Sheets.
 *
 * Location names, addresses, descriptions and notes are typed by employees.
 * A value starting with = + - @ (or a tab / carriage return) is executed as a
 * formula by spreadsheet apps — e.g. a GPS stop named
 * `=HYPERLINK("http://evil","Click")`. Such text is prefixed with an
 * apostrophe so it is shown as text. Plain numbers (including negatives) are
 * left alone so totals stay numeric.
 */
export function csvCell(v: unknown): string {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
