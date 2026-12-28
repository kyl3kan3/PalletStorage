export const money = (cents: number | null | undefined) =>
  cents === null || cents === undefined ? "No price" : (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** "$1,234.5" to 123450. Null when it is not a plain amount with at most two decimals. */
export function parseMoney(input: string): number | null {
  // Validate the original punctuation before removing any currency formatting.
  const match = /^(-\$?|\$-?)?(\d{1,8}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match?.[2]) return null;
  const [, prefix, whole, fraction = ""] = match;
  const dollars = whole.replaceAll(",", "");
  if (dollars.length > 8) return null;
  const cents = Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
  return prefix?.includes("-") ? -cents : cents;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function csv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? "" : String(v);
    // Spreadsheets run text cells that begin with these; customers can type into several of these fields.
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const src = text.replace(/^\ufeff/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}
