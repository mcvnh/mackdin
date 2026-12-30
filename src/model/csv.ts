/**
 * A name or a value as one cell of a CSV file. Quoted where it has to be, also for a spreadsheet that splits at semicolons or tabs. A spreadsheet reads a cell that
 * starts like a formula as one, and a circuit from someone else could hold such a name: an apostrophe in
 * front keeps it text. "+5V" and "-12" start like that too, but do nothing.
 */
export function csvText(s: string): string {
  const t = /^\s*([=@]|[+-][\s\S]*[(|!])/.test(s) ? `'${s}` : s;
  return /[",;\t\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}
