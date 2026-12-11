import { describe, expect, test } from "vitest";
import type { Activity, WbsNode } from "../grouping/types";
import { detectDisciplines, disciplineViewName, disciplineWordsIn } from "./disciplines";

function activity(id: string, over: Partial<Activity> = {}): Activity {
  return { activityId: id, activityName: id, ...over };
}

describe("disciplineWordsIn", () => {
  test("finds a discipline inside a longer WBS name", () => {
    expect(disciplineWordsIn("Civil Design Package")).toEqual(["Civil"]);
  });

  test("matches whole words only", () => {
    // "Civil" must not be found inside "Civilian", and a three-letter term
    // like MEP must not match inside an unrelated word.
    expect(disciplineWordsIn("Civilian Liaison")).toEqual([]);
    expect(disciplineWordsIn("Temperature")).toEqual([]);
  });

  test("ignores case, punctuation and separators", () => {
    expect(disciplineWordsIn("STRUCTURAL")).toEqual(["Structural"]);
    expect(disciplineWordsIn("civil-works")).toEqual(["Civil"]);
    expect(disciplineWordsIn("Area 01 / Drainage")).toEqual(["Drainage"]);
  });

  test("a name naming two disciplines reports both", () => {
    expect(disciplineWordsIn("Mechanical and Electrical")).toEqual(["Mechanical", "Electrical"]);
  });

  test("a multi-word discipline is not also reported as its parts", () => {
    // The reason the longer terms are listed first.
    expect(disciplineWordsIn("Public Health Works")).toEqual(["Public Health"]);
  });

  test("a name with no discipline in it yields nothing", () => {
    expect(disciplineWordsIn("Stage 4 Approval")).toEqual([]);
  });
});

describe("detectDisciplines - from activity codes", () => {
  test("a code type named Discipline is used whatever its values look like", () => {
    // The schedule has declared what this dimension is; second-guessing it
    // against a word list would drop disciplines we happen not to know.
    const activities = [
      activity("A1", { codes: { Discipline: "Bridgeworks" } }),
      activity("A2", { codes: { Discipline: "Tunnelling" } }),
    ];
    const found = detectDisciplines(activities, []);
    expect(found.map((d) => d.name).sort()).toEqual(["Bridgeworks", "Tunnelling"]);
    expect(found.every((d) => d.source === "code")).toBe(true);
  });

  test("nested code values report the parent, and filter on every leaf under it", () => {
    // An activity is assigned to the leaf, so a Civil filter has to name all
    // of Civil's leaves - naming "Civil" would match nothing.
    const activities = [
      activity("A1", {
        codes: { Discipline: "Drainage" },
        codePaths: { Discipline: ["Civil", "Drainage"] },
      }),
      activity("A2", {
        codes: { Discipline: "Earthworks" },
        codePaths: { Discipline: ["Civil", "Earthworks"] },
      }),
      activity("A3", {
        codes: { Discipline: "Steelwork" },
        codePaths: { Discipline: ["Structural", "Steelwork"] },
      }),
    ];
    const found = detectDisciplines(activities, []);
    const civil = found.find((d) => d.name === "Civil")!;
    expect(civil.activityCount).toBe(2);
    expect(civil.filters.codes).toEqual({ Discipline: ["Drainage", "Earthworks"] });
  });

  test("a code type whose values are mostly disciplines is detected by its values", () => {
    const activities = [
      activity("A1", { codes: { "Work Package": "Civil" } }),
      activity("A2", { codes: { "Work Package": "Structural" } }),
      activity("A3", { codes: { "Work Package": "Mechanical" } }),
    ];
    const found = detectDisciplines(activities, []);
    expect(found.map((d) => d.name).sort()).toEqual(["Civil", "Mechanical", "Structural"]);
    expect(found[0].codeType).toBe("Work Package");
  });

  test("an unrelated code type is not mistaken for disciplines", () => {
    // The failure this threshold exists to prevent: offering "Stage 1",
    // "Stage 2" as disciplines.
    const activities = [
      activity("A1", { codes: { "Design Stage": "Stage 1" } }),
      activity("A2", { codes: { "Design Stage": "Stage 2" } }),
      activity("A3", { codes: { "Design Stage": "Stage 3" } }),
    ];
    expect(detectDisciplines(activities, [])).toEqual([]);
  });

  test("a mostly-unrelated type with one discipline-looking value is not used", () => {
    const activities = [
      activity("A1", { codes: { Area: "Civil" } }),
      activity("A2", { codes: { Area: "Area 02" } }),
      activity("A3", { codes: { Area: "Area 03" } }),
      activity("A4", { codes: { Area: "Area 04" } }),
    ];
    expect(detectDisciplines(activities, [])).toEqual([]);
  });
});

describe("detectDisciplines - from WBS names", () => {
  const wbs: WbsNode[] = [
    { id: "root", parentId: null, name: "Programme", shortName: "P" },
    { id: "civ", parentId: "root", name: "Civil Engineering", shortName: "CIV" },
    { id: "civ-a", parentId: "civ", name: "Design Package", shortName: "DES" },
    { id: "str", parentId: "root", name: "Structural", shortName: "STR" },
    { id: "str-a", parentId: "str", name: "Delivery Package", shortName: "DEL" },
  ];

  test("finds disciplines in WBS names when there are no activity codes", () => {
    // Plenty of real exports carry no activity codes at all; reading only
    // codes would find nothing in those files.
    const activities = [
      activity("A1", { wbsId: "civ-a" }),
      activity("A2", { wbsId: "civ-a" }),
      activity("A3", { wbsId: "str-a" }),
    ];
    const found = detectDisciplines(activities, wbs);
    expect(found.map((d) => d.name)).toEqual(["Civil Engineering", "Structural"]);
    expect(found.every((d) => d.source === "wbs")).toBe(true);
  });

  test("counts activities under descendants, not just the matched node", () => {
    // Activities hang off leaf nodes, so a branch node matches nothing by
    // itself - the filter has to expand to descendants.
    const activities = [activity("A1", { wbsId: "civ-a" }), activity("A2", { wbsId: "civ-a" })];
    const civil = detectDisciplines(activities, wbs).find((d) => d.name === "Civil Engineering")!;
    expect(civil.activityCount).toBe(2);
    expect(civil.filters.wbsIds).toEqual(["civ"]);
  });

  test("a discipline whose branch holds no activities is not offered", () => {
    // A view that can only ever be empty is noise.
    const activities = [activity("A1", { wbsId: "civ-a" })];
    const found = detectDisciplines(activities, wbs);
    expect(found.map((d) => d.name)).toEqual(["Civil Engineering"]);
  });
});

describe("detectDisciplines - both sources together", () => {
  const wbs: WbsNode[] = [
    { id: "root", parentId: null, name: "Programme", shortName: "P" },
    { id: "civ", parentId: "root", name: "Civil", shortName: "CIV" },
    { id: "civ-a", parentId: "civ", name: "Package", shortName: "PKG" },
    { id: "land", parentId: "root", name: "Landscape", shortName: "LND" },
    { id: "land-a", parentId: "land", name: "Package", shortName: "PKG" },
  ];

  test("an activity code wins over a WBS name for the same discipline", () => {
    // A code is a classification somebody applied; a WBS name is free text
    // that happened to contain the word.
    const activities = [
      activity("A1", { wbsId: "civ-a", codes: { Discipline: "Civil" } }),
      activity("A2", { wbsId: "civ-a", codes: { Discipline: "Civil" } }),
    ];
    const found = detectDisciplines(activities, wbs);
    const civil = found.filter((d) => d.name === "Civil");
    expect(civil).toHaveLength(1);
    expect(civil[0].source).toBe("code");
  });

  test("a WBS-only discipline is still offered alongside coded ones", () => {
    const activities = [
      activity("A1", { wbsId: "civ-a", codes: { Discipline: "Civil" } }),
      activity("A2", { wbsId: "land-a" }),
    ];
    const found = detectDisciplines(activities, wbs);
    expect(found.map((d) => `${d.name}:${d.source}`).sort()).toEqual([
      "Civil:code",
      "Landscape:wbs",
    ]);
  });

  test("biggest disciplines come first, since the list is a set of suggestions", () => {
    const activities = [
      activity("A1", { codes: { Discipline: "Civil" } }),
      activity("A2", { codes: { Discipline: "Civil" } }),
      activity("A3", { codes: { Discipline: "Civil" } }),
      activity("A4", { codes: { Discipline: "Structural" } }),
    ];
    expect(detectDisciplines(activities, []).map((d) => d.name)).toEqual(["Civil", "Structural"]);
  });

  test("an empty schedule yields nothing rather than throwing", () => {
    expect(detectDisciplines([], [])).toEqual([]);
  });

  test("activities with no codes and no WBS yield nothing", () => {
    expect(detectDisciplines([activity("A1"), activity("A2")], [])).toEqual([]);
  });
});

describe("disciplineViewName", () => {
  test("generated views are prefixed so they cannot overwrite a hand-made one", () => {
    // Saving by name replaces in place, which is right for "save over my own
    // view" and wrong for a machine deciding to.
    expect(
      disciplineViewName({ name: "Civil", source: "code", activityCount: 1, filters: { codes: {}, wbsIds: [] } }),
    ).toBe("Discipline: Civil");
  });
});
