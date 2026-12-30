/**
 * A name or a value as one cell of a CSV file. Quoted where it has to be. A spreadsheet reads a cell that
 * starts like a formula as one, and a circuit from someone else could hold such a name: an apostrophe in
 * front keeps it text. "+5V" and "-12" start like that too, but do nothing.
 */
export function csvText(s: string): string {
  const t = /^\s*([=@]|[+-].*[(|!])/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}
