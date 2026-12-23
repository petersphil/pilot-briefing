
/**
 * SYNTHETIC "date-first" roster fixture (fake people, fake registrations) mimicking the RAIDO report
 * layout exported for January 2027: the date column ("FRI 01JAN") leads each day, the code column
 * follows the Des. column, and the times are interleaved with the airports (CI Dep STD Arr STA CO).
 * Contains no real crew data.
 */
import type { Cell } from "./synthetic-roster-pdf";

const C = { date: 30, des: 77, code: 93, stc: 130, ci: 174, dep: 194, std: 217, arr: 239, sta: 262, co: 285, ac: 307, rank: 381, blk: 404, duty: 432, reg: 460 };

interface RowOpts { date?: string; des?: string; code: string; stc?: string; ci: string; dep: string; std: string; arr: string; sta: string; co?: string; ac?: string; blk?: string; duty?: string; reg?: string }

function row(o: RowOpts): Cell[] {
  const c: Cell[] = [];
  if (o.date) {
    const [wd, dm] = o.date.split(" ");
    c.push([C.date, wd], [C.date + 16, dm]);
  }
  if (o.des) c.push([C.des, o.des]);
  c.push([C.code, o.code]);
  if (o.stc) c.push([C.stc, o.stc]);
  c.push([C.ci, o.ci], [C.dep, o.dep], [C.std, o.std], [C.arr, o.arr], [C.sta, o.sta]);
  if (o.co) c.push([C.co, o.co]);
  if (o.ac) c.push([C.ac, o.ac]);
  c.push([C.rank, "CA"]);
  if (o.blk) c.push([C.blk, o.blk]);
  if (o.duty) c.push([C.duty, o.duty]);
  if (o.reg) c.push([C.reg, o.reg]);
  return c;
}

const crew = (s: string): Cell[] => [[C.code, "Crew: " + s]];
const header: Cell[][] = [
  [[280, "Roster"]],
  [[272, "(01JAN27 - 31JAN27)"]],
  [[30, "TimeMode Local time"], [533, "1 / 2"]],
  [[29, "Name"], [131, "EmpNo"], [233, "Shortcode"], [335, "EMail"], [488, "BRQ"]],
  [[30, "Testpilot, Alice"], [132, "90001"], [489, "YEG"], [508, "CA/737"], [536, "FO/737"]],
  [[30, "Date"], [78, "Des."], [100, "Code"], [128, "STC"], [139, "Req"], [160, "LE"], [177, "CI"], [194, "Dep"], [217, "STD"], [239, "Arr"], [262, "STA"], [285, "CO"], [307, "AC"], [460, "ACReg"]],
];

export function syntheticDateFirstRows(): Cell[][] {
  return [
    ...header,
    row({ date: "FRI 01JAN", code: "F8823", stc: "J", ci: "0725", dep: "YEG", std: "0825", arr: "YVR", sta: "0920", ac: "73H", blk: "01:55", duty: "04:00", reg: "C-FTST1" }),
    crew("CA: Testpilot, Alice, FO: Sample, Bob, FA: Fake, Dan"),
    row({ code: "F8822", stc: "J", ci: "0000", dep: "YVR", std: "1005", arr: "YEG", sta: "1240", co: "1255", ac: "73H", blk: "01:35", reg: "C-FTST1" }),
    crew("CA: Testpilot, Alice, FO: Sample, Bob, FA: Fake, Dan"),
    row({ date: "SAT 02JAN", code: "GDO", ci: "0000", dep: "YEG", std: "0001", arr: "YEG", sta: "0000" }),
    row({ date: "SUN 03JAN", des: "I", code: "CRM", ci: "0900", dep: "YEG", std: "0900", arr: "YEG", sta: "1700", co: "1700" }),
    row({ date: "MON 04JAN", code: "F8701", stc: "J", ci: "0630", dep: "YEG", std: "0730", arr: "YXX", sta: "0815", ac: "73H", blk: "01:45", duty: "04:00", reg: "C-FTST2" }),
    crew("CA: Testpilot, Alice, FO: Placeholder, Finn, FA: Mock, Erin"),
    row({ code: "F8700", stc: "J", ci: "0000", dep: "YXX", std: "0900", arr: "YEG", sta: "1130", co: "1145", ac: "73H", blk: "01:30", reg: "C-FTST2" }),
    crew("CA: Testpilot, Alice, FO: Placeholder, Finn, FA: Mock, Erin"),
    row({ date: "TUE 26JAN", des: "DHD", code: "FLYXX", ci: "1220", dep: "YEG", std: "1320", arr: "YYZ", sta: "1811", co: "1811", duty: "04:00" }),
    row({ des: "T", code: "HTL", ci: "0000", dep: "YYZ", std: "1811", arr: "YYZ", sta: "1300" }),
    row({ date: "WED 27JAN", des: "T", code: "SIM", ci: "1300", dep: "YYZ", std: "1300", arr: "YYZ", sta: "1915", co: "1915" }),
    [[35, "25.3.4.3"], [487, "23DEC26"], [522, "04:42"], [543, "90001"]],
    // Page 2 continues 27 Jan without a date, then 28 Jan (training day) and the positioning flight home.
    ...header,
    row({ des: "T", code: "HTL", ci: "0000", dep: "YYZ", std: "1915", arr: "YYZ", sta: "0930" }),
    row({ date: "THU 28JAN", des: "T", code: "SIM", ci: "0930", dep: "YYZ", std: "0930", arr: "YYZ", sta: "1530", duty: "07:00" }),
    row({ des: "BKD", code: "GT", ci: "0000", dep: "YYZ", std: "1545", arr: "YYZ", sta: "1615" }),
    row({ des: "DHD", code: "FLYXX", ci: "0000", dep: "YYZ", std: "1900", arr: "YEG", sta: "2230", co: "2230" }),
    row({ date: "FRI 29JAN", code: "GDO", ci: "0000", dep: "YEG", std: "0001", arr: "YEG", sta: "0000" }),
    [[35, "Roster Designators"]],
    [[35, "BKD - Booked | CIT - Captain in Training | DHD - Deadhead | E - Evaluation"]],
  ];
}

/** Same rows as pdf.js stream (drawing) order prints them: code first, then "WD DDMMM", Dep Arr CI STD STA. */
export function syntheticDateFirstStreamLines(): string[] {
  return [
    "Roster",
    "(01JAN27 - 31JAN27)",
    "25.3.4.3 23DEC26 04:42 90001",
    "90001 Testpilot, Alice YEG CA/737 FO/737",
    "Code STD Dep Arr STA ACReg LE Date CI CO Des. Req",
    "F8823 FRI 01JAN YEG YVR 0725 0825 0920 01:55 04:00 C-FTST1 J CA",
    "Crew: CA: Testpilot, Alice, FO: Sample, Bob, FA: Fake, Dan",
    "73H",
    "F8822 YVR YEG 0000 1005 1240 1255 01:35 C-FTST1 J CA",
    "Crew: CA: Testpilot, Alice, FO: Sample, Bob, FA: Fake, Dan",
    "73H",
    "GDO SAT 02JAN YEG YEG 0000 0001 0000 CA",
    "CRM SUN 03JAN I YEG YEG 0900 0900 1700 1700 CA",
    "F8701 MON 04JAN YEG YXX 0630 0730 0815 01:45 04:00 C-FTST2 J CA",
    "Crew: CA: Testpilot, Alice, FO: Placeholder, Finn, FA: Mock, Erin",
    "73H",
    "F8700 YXX YEG 0000 0900 1130 1145 01:30 C-FTST2 J CA",
    "Crew: CA: Testpilot, Alice, FO: Placeholder, Finn, FA: Mock, Erin",
    "73H",
    "FLYXX TUE 26JAN DHD YEG YYZ 1220 1320 1811 1811 04:00 CA",
    "HTL T YYZ YYZ 0000 1811 1300 CA",
    "SIM WED 27JAN T YYZ YYZ 1300 1300 1915 1915 CA",
    "HTL T YYZ YYZ 0000 1915 0930 CA",
    "SIM THU 28JAN T YYZ YYZ 0930 0930 1530 07:00 CA",
    "GT BKD YYZ YYZ 0000 1545 1615 CA",
    "FLYXX DHD YYZ YEG 0000 1900 2230 2230 CA",
    "GDO FRI 29JAN YEG YEG 0000 0001 0000 CA",
  ];
}
