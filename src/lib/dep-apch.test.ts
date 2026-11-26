import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { depApchReasons, depApchSpans, isDepApch } from "./dep-apch";
import { classifyNotam, groupNotams, isRunwayClosure, shouldExcludeNotam } from "./notams";

// Real Nav Canada CFPS NOTAMs captured 2026-11-26 (incl. Phil's three examples).
const F: Record<string, string> = JSON.parse(
  readFileSync(join(__dirname, "__fixtures__", "dep-apch-cfps.json"), "utf8")
);

const spansOf = (t: string) => depApchSpans(t).map((s) => t.slice(s.start, s.end).replace(/\s+/g, " "));

test("Phil: CYEG RNAV (GNSS) Z RWY 12/30 LPV minima (DUE CONST, QPICH)", () => {
  const t = F["C5791/26"];
  assert.equal(classifyNotam(t), "dep_apch");
  assert.ok(depApchReasons(t).includes("minima"));
  const s = spansOf(t);
  assert.ok(s.includes("RNAV (GNSS) Z RWY 12 APCH"), s.join(" | "));
  assert.ok(s.includes("LPV MINIMA TO READ: 2573 (250) 1 RVR 50"), s.join(" | "));
});

test("Phil: CYEG DUE CRANE RNP 0.15 minima (QPMCH) is not dropped as a crane", () => {
  const t = F["C4633/26"];
  assert.ok(shouldExcludeNotam(t), "mentions CRANE");
  assert.equal(classifyNotam(t), "dep_apch");
  const s = spansOf(t);
  assert.ok(s.includes("RNAV (RNP) Y RWY 30 APCH"));
  assert.ok(s.includes("RNP 0.15 MINIMA TO READ: 2710 (338) 1 RVR 50"));
  // groupNotams keeps it in the brief (excluded flag is cleared for procedure NOTAMs upstream)
  const g = groupNotams([{ id: "1", icao: "CYEG", raw: t, text: t, group: classifyNotam(t), excluded: false }]);
  assert.equal(g.dep_apch.length, 1);
});

test("Phil: CYXC approach + SID + DEP PROC climb gradients (I5940/26)", () => {
  const t = F["I5940/26"];
  assert.equal(classifyNotam(t), "dep_apch");
  const r = depApchReasons(t);
  for (const k of ["qcode-procedure", "minima", "climb-gradient", "departure-procedure", "approach-procedure"]) {
    assert.ok(r.includes(k as never), `${k} in ${r}`);
  }
  const s = spansOf(t);
  for (const want of [
    "SEGMENT MIN ALT BTN MEKNI AND XOMDI TO READ 4260",
    "LNAV MINIMA: CAT C:",
    "RNAV (GNSS) X RWY 34 APCH",
    "BONOX ONE DEP",
    "MIN CLIMB GRADIENT OF 420 FT/NM TO 7000",
    "DEP PROC",
    "MIN CLIMB GRADIENT OF 420 FT/NM TO 7400",
  ]) {
    assert.ok(s.some((x) => x.includes(want)), `highlight "${want}" in ${s.join(" | ")}`);
  }
});

test("other real procedure NOTAMs", () => {
  assert.ok(depApchReasons(F["D4378/26"]).includes("climb-gradient"), "CYYZ RWY 23 SID 230 FT/NM");
  assert.equal(classifyNotam(F["C5042/26"]), "dep_apch", "CYYJ ALL DEP PROC NOT AUTH");
  assert.equal(classifyNotam(F["C4205/26"]), "dep_apch", "CYVR RWY 13/31 ALL INSTR APCH PROC NOT AUTH");
  assert.equal(classifyNotam(F["C4691/26"]), "dep_apch", "ILS RWY 13 U/S");
  assert.equal(classifyNotam(F["C5562/26"]), "dep_apch", "ILS GP RWY 31R U/S");
  assert.ok(isDepApch(F["E7232/26"]), "MINIMUM TKOF RVR");
  assert.ok(isDepApch(F["I6687/26"]), "CYQF DUE CRANES NDB/DME + circling minima + DEP PROC");
  assert.equal(classifyNotam("ILS RWY 28 U/S"), "dep_apch");
});

test("not Departure / Approach", () => {
  assert.ok(!isDepApch(F["C5246/26"]), "CYYC crane with height only");
  assert.ok(!isDepApch(F["H6671/26"]), "NEW YORK OCA (oceanic control area) is not OCA minima");
  assert.ok(!isDepApch(F["C5694/26"]), "CYVR RWY 13/31 CLSD, HEL TKOF AND LDG AUTH");
  assert.ok(!isDepApch(F["L5301/26"]), "VOR UNMONITORED BY ATS");
  assert.ok(!isDepApch("Q) CZEG/QOBCE/IV/M/AE/000/037/5106N11400W005\nA) CYYC B) 2610141611 C) 2701132359\nE) CRANE 510915N 1135955W APRX 2040FT BFR THR 17L. 53FT AGL 3642FT AMSL. NOT LGTD"));
  assert.ok(!isDepApch("A) CZEG B) 2611261900 C) 2611282100\nE) OBST LGT U/S TOWER 561647N 1210228W 200FT AGL"));
  assert.ok(!isDepApch("Q) CZEG/QNBAS/IV/BO/AE/000/999/5300N11300W025\nA) CZEG B) 2611261900 C) 2611282100\nE) XYZ NDB U/S"), "FIR-wide navaid stays in FIR navaids");
});

test("procedure name variants highlighted", () => {
  const t = "Q) CZVR/QPIAU/I/NBO/A/000/999/4912N12311W005\nA) CYVR B) 2610301801 C) 2611272359EST\nE) ILS CAT II AND III APCH RWY 26L NOT AUTH DUE TO MAINT WARNING";
  assert.ok(spansOf(t).includes("ILS CAT II AND III APCH RWY 26L"), spansOf(t).join(" | "));
  const star = "Q) CZWG/QPMCH/IV/NBO/A/000/999/5026N10440W005\nA) CYQR B) 2610290901 C) PERM\nE) AMEND PUBLICATIONS:\nANTOS SEVEN ARR: PLAN VIEW: DELETE ALT RESTRICTION";
  assert.equal(classifyNotam(star), "dep_apch");
  assert.ok(spansOf(star).includes("ANTOS SEVEN ARR"));
});

test("STARs / arrivals count (QPA and text)", () => {
  const t = F["D4749/26"]; // STAR PETTE TWO ARR: NOT AUTH (QPAAU)
  assert.equal(classifyNotam(t), "dep_apch");
  assert.ok(depApchReasons(t).includes("qcode-procedure"));
  assert.ok(spansOf(t).some((x) => x.includes("PETTE TWO ARR")));
  assert.ok(depApchReasons(F["J7544/26"]).includes("arrival-procedure"), "ANTOS SEVEN ARR");
  assert.ok(isDepApch("A) KSEA B) 2611261900 C) 2611282100\nE) STAR HAWKZ SEVEN NOT AUTH"), "text-only STAR");
});

test("navaid outages only with a named approach/procedure", () => {
  assert.ok(!isDepApch(F["F6540/26"]), "CRANBROOK VOR YXC U/S alone");
  assert.ok(!isDepApch(F["C4692/26"]), "VANCOUVER DME IMK U/S alone");
  assert.ok(isDepApch("Q) CZVR/QNVAS/IV/BO/AE/000/999/4933N11605W025\nA) CYXC B) 2611261800 C) 2612042359\nE) CRANBROOK VOR YXC U/S. VOR RWY 16 APCH NOT AUTH"), "VOR U/S naming VOR RWY 16 APCH");
  assert.ok(isDepApch(F["C4691/26"]) && isDepApch(F["C5562/26"]), "ILS / GP U/S still qualify");
});

test("runway closures come first; procedure NOTAMs that mention a closure stay in Departure / Approach", () => {
  assert.equal(classifyNotam(F["C5694/26"]), "rwy_closure", "CYVR RWY 13/31 CLSD (QMRLC)");
  assert.equal(classifyNotam(F["C4205/26"]), "dep_apch", "CYVR RWY 13/31 all procedures NOT AUTH (QPIAU)");
  assert.equal(classifyNotam(F["E5799/26"]), "dep_apch", "CYMX DUE RWY 11/29 CLSD: procedures NOT AUTH");
  assert.equal(classifyNotam("RSC 02 6/6/6 DRY"), "runway");
  const crane = "A) CYYC B) 2611261900 C) 2611282100\nE) RWY 17L/35R CLSD DUE CRANE";
  assert.ok(isRunwayClosure(crane) && shouldExcludeNotam(crane), "closure mentioning a crane is still a closure");
});
