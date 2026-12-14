/**
 * SYNTHETIC roster fixture (fake people, fake registrations) that mimics the layout of a RAIDO
 * crew-roster PDF. Used by tests and the live smoke test. Contains no real crew data.
 * Rows are [x, text] cells; "wrap" lines are separate full-width text lines.
 */
export type Cell = [number, string];

const COLS = { code: 30, date: 78, desig: 118, dep: 150, arr: 180, ci: 212, std: 244, sta: 276, act: 308, blk: 340, duty: 372, reg: 404, le: 450, func: 480 };

function legRow(fn: string, date: string, desig: string, dep: string, arr: string, t: string[], durs: string[], reg: string): Cell[] {
  const cells: Cell[] = [[COLS.code, fn]];
  if (date) cells.push([COLS.date, date]);
  if (desig) cells.push([COLS.desig, desig]);
  cells.push([COLS.dep, dep], [COLS.arr, arr]);
  const tx = [COLS.ci, COLS.std, COLS.sta, COLS.act];
  t.forEach((v, i) => cells.push([tx[i], v]));
  durs.forEach((v, i) => cells.push([i ? COLS.duty : COLS.blk, v]));
  cells.push([COLS.reg, reg], [COLS.le, "J"], [COLS.func, "CA"]);
  return cells;
}

/** Page 1 lines, top to bottom. Each entry is the cells of one text line. */
export function syntheticRosterRows(): Cell[][] {
  return [
    [[30, "Crew Roster - 90001"]],
    [[30, "(01DEC26 - 31DEC26)"]],
    [[30, "25.3.4.3 14DEC26 02:59 90001"]],
    [[30, "90001 Testpilot, Alice YEG CA/737 FO/737"]],
    [[30, "TimeMode Local time"]],
    [[30, "Code"], [78, "Date"], [118, "Des."], [150, "Dep"], [180, "Arr"], [212, "CI"], [244, "STD"], [276, "STA"]],
    legRow("F8636", "14 Mon", "Y,X", "YYZ", "CUN", ["0840", "0940", "1355", "1402"], ["04:15", "05:00"], "C-FTST1"),
    [[30, "Crew: CA(Y,X): Testpilot, Alice, FO: Sample, Bob, IFD: Demo, Carol-Ann , FA: Fake, Dan, FA: Mock, Erin,"]],
    [[30, "FA: Extra, Gina"]],
    [[30, "7M8"]],
    legRow("F8637", "", "", "CUN", "YYZ", ["0000", "1545", "2000", "2000"], ["04:15"], "C-FTST1"),
    [[30, "Crew: CA: Testpilot, Alice, FO: Sample, Bob, IFD: Demo, Carol-Ann, FA: Fake, Dan, FA: Mock, Erin, FA: Extra, Gina"]],
    [[30, "7M8"]],
    [[30, "HTL YYZ YYZ 0000 0650 0718 CA"]],
    legRow("F8700", "15 Tue", "", "YYZ", "YVR", ["0700", "0800", "1015", "1015"], ["05:15", "05:45"], "C-FTST2"),
    [[30, "Crew: CA: Testpilot, Alice, FO: Sample, Bob, FA: Fake, Dan"]],
    [[30, "73H"]],
    [[30, "GDO 17 Thu YEG YEG 0000 0001 0000 CA"]],
    legRow("F8824", "16 Wed", "BKD", "YVR", "YEG", ["0545", "0645", "0920", "0920"], ["04:00"], "C-FTST3"),
    [[30, "Crew: CA: Other, Eve, FO: Placeholder, Finn, FA: Mock, Erin, CA(BKD,DHD,P): Testpilot, Alice, FO"]],
    [[30, "(BKD,DHD,P): Sample, Bob"]],
    [[30, "7M8"]],
    legRow("F8710", "18 Fri", "", "YEG", "YYZ", ["2310", "2350", "0525", "0530"], ["03:35", "04:15"], "C-FTST4"),
    [[30, "Crew: CA: Testpilot, Alice, FO: Sample, Bob"]],
    [[30, "73H"]],
    legRow("F8711", "20 Sun", "", "YYZ", "YEG", ["2100", "2200", "2335", "2340"], ["04:35"], "C-FTST4"),
    [[30, "Crew: CA: Testpilot, Alice, FO: Sample, Bob"]],
    // Same day, no date: departs after midnight local -> next day.
    legRow("F8712", "", "", "YEG", "YVR", ["0000", "0100", "0200", "0200"], ["01:30"], "C-FTST4"),
    [[30, "Crew: CA: Testpilot, Alice, FO: Sample, Bob"]],
    [[30, "Hotel"]],
    [[30, "YYZ Fake Inn Toronto, ON 14DEC26 - 15DEC26 416-555-0100"]],
    [[30, "Notes"]],
    [[30, "PNR ABC123 Testpilot, Alice"]],
  ];
}

/** Lines as the parser sees them (pdf.js text grouped by y): join each row's cells with spaces. */
export function syntheticRosterLines(): string[] {
  return syntheticRosterRows().map((r) => r.map((c) => c[1]).join(" "));
}

/** Build a one-page PDF (Helvetica, absolute-positioned text) from rows. */
export function buildSyntheticPdf(rows: Cell[][] = syntheticRosterRows()): Uint8Array {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  let y = 800;
  const ops: string[] = ["BT", "/F1 7 Tf"];
  for (const row of rows) {
    for (const [x, text] of row) ops.push("1 0 0 1 " + x + " " + y + " Tm (" + esc(text) + ") Tj");
    y -= 14;
  }
  ops.push("ET");
  const stream = ops.join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(pdf.length);
    pdf += i + 1 + " 0 obj\n" + o + "\nendobj\n";
  });
  const xref = pdf.length;
  pdf += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n";
  for (const o of offs) pdf += String(o).padStart(10, "0") + " 00000 n \n";
  pdf += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  const out = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) out[i] = pdf.charCodeAt(i) & 0xff;
  return out;
}
