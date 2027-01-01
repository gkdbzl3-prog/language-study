import { describe, expect, it } from "vitest";
import {
  closedWeekForRun,
  getRestView,
  getWeekAttendance,
  isMemberResting,
  planRestRollover,
  scheduleRestChange,
  shiftWeekKey,
  weekKeyForKstInstant,
} from "./studyRules";

describe("KST week rules", () => {
  it("keeps Thursday 23:59:59 in the ending Friday-keyed week", () => {
    expect(weekKeyForKstInstant(new Date("2026-09-03T14:59:59.999Z"))).toBe("2026-08-28");
  });

  it("moves Friday 00:00 to the new week", () => {
    expect(weekKeyForKstInstant(new Date("2026-09-03T15:00:00.000Z"))).toBe("2026-09-04");
  });

  it("selects the just-closed week at Friday 00:10", () => {
    expect(closedWeekForRun(new Date("2026-09-03T15:10:00.000Z"))).toEqual({
      weekKey: "2026-08-28",
      newWeekKey: "2026-09-04",
      startMs: Date.parse("2026-08-27T15:00:00.000Z"),
      endMs: Date.parse("2026-09-03T14:59:59.999Z"),
    });
  });

  it("shifts Friday week keys without depending on the machine timezone", () => {
    expect(shiftWeekKey("2026-12-25", 1)).toBe("2027-01-01");
  });
});

describe("rest scheduling", () => {
  it("shows a pending rest without changing the active state", () => {
    const next = scheduleRestChange({ restActive: false }, true, "2026-09-04");
    expect(next).toEqual({ restActive: false, pendingRestActive: true, pendingEffectiveWeek: "2026-09-04" });
    expect(getRestView(next)).toBe("pending-rest");
  });

  it("shows a pending return without changing the active state", () => {
    const next = scheduleRestChange({ restActive: true }, false, "2026-09-04");
    expect(next).toEqual({ restActive: true, pendingRestActive: false, pendingEffectiveWeek: "2026-09-04" });
    expect(getRestView(next)).toBe("pending-return");
  });

  it("cancels a pending change while preserving the confirmed state", () => {
    expect(scheduleRestChange({ restActive: true, pendingRestActive: false, pendingEffectiveWeek: "2026-09-04" }, null, null)).toEqual({ restActive: true });
  });

  it("keeps the prize exclusion flag when a rest reservation is scheduled or cancelled", () => {
    const scheduled = scheduleRestChange({ restActive: false, excludeReward: true }, true, "2026-09-04");
    expect(scheduled).toEqual({ restActive: false, excludeReward: true, pendingRestActive: true, pendingEffectiveWeek: "2026-09-04" });
    expect(scheduleRestChange(scheduled, null, null)).toEqual({ restActive: false, excludeReward: true });
  });

  it("keeps the prize exclusion flag when a reserved rest is confirmed by rollover", () => {
    const updates = planRestRollover({
      members: ["날", "비모", "시안"],
      memberSettings: { 날: { restActive: false, excludeReward: false, pendingRestActive: true, pendingEffectiveWeek: "2026-12-18" } },
      lastAppliedWeek: "2026-12-11",
      currentWeek: "2026-12-18",
    });
    expect(updates["memberSettings/날"]).toEqual({ restActive: true, excludeReward: false });
    expect(updates["weekRest/2026-12-18/날"]).toBe(true);
  });

  it("uses the immutable weekly snapshot for historical rest state", () => {
    expect(isMemberResting({ "2026-08-28": { 날: true } }, "2026-08-28", "날")).toBe(true);
    expect(isMemberResting({ "2026-08-28": { 날: true } }, "2026-09-04", "날")).toBe(false);
  });
});

describe("weekly attendance toggle", () => {
  it("treats a rest week as 미참여 whatever count is stored", () => {
    expect(getWeekAttendance({ resting: true, count: 0 })).toBe("absent");
    expect(getWeekAttendance({ resting: true, count: null })).toBe("absent");
  });

  it("treats a zero-count active week as 미인증", () => {
    expect(getWeekAttendance({ resting: false, count: 0 })).toBe("unverified");
  });

  it("separates an unentered week from a week with posts", () => {
    expect(getWeekAttendance({ resting: false, count: null })).toBe("empty");
    expect(getWeekAttendance({ resting: false, count: 2 })).toBe("counted");
  });
});

describe("rest rollover without BAND sync", () => {
  const members = ["날", "비모", "시안"];

  it("does nothing once the current week is already applied", () => {
    expect(planRestRollover({ members, memberSettings: { 날: { restActive: true } }, lastAppliedWeek: "2026-12-18", currentWeek: "2026-12-18" })).toBeNull();
  });

  it("applies only the current week on the first run, including an overdue reservation", () => {
    const updates = planRestRollover({
      members,
      memberSettings: {
        날: { restActive: true },
        비모: { restActive: false, pendingRestActive: true, pendingEffectiveWeek: "2026-09-11" },
        시안: { restActive: false, pendingRestActive: true, pendingEffectiveWeek: "2026-12-25" },
      },
      lastAppliedWeek: undefined,
      currentWeek: "2026-12-18",
    });
    expect(updates).toEqual({
      "weekRest/2026-12-18/날": true,
      "weekRest/2026-12-18/비모": true,
      "memberSettings/비모": { restActive: true },
      "restMeta/lastAppliedWeek": "2026-12-18",
    });
  });

  it("backfills weeks nobody opened, switching rest on and off at each reserved week", () => {
    const updates = planRestRollover({
      members,
      memberSettings: {
        날: { restActive: true, pendingRestActive: false, pendingEffectiveWeek: "2026-12-11" },
        비모: { restActive: false, pendingRestActive: true, pendingEffectiveWeek: "2026-12-11" },
      },
      lastAppliedWeek: "2026-11-27",
      currentWeek: "2026-12-18",
    });
    expect(updates).toEqual({
      "weekRest/2026-12-04/날": true,
      "weekRest/2026-12-11/비모": true,
      "weekRest/2026-12-18/비모": true,
      "memberSettings/날": { restActive: false },
      "memberSettings/비모": { restActive: true },
      "restMeta/lastAppliedWeek": "2026-12-18",
    });
  });

  it("never writes 미인증 back over a week, so a toggle made after the rollover stays", () => {
    const updates = planRestRollover({ members, memberSettings: {}, lastAppliedWeek: "2026-12-11", currentWeek: "2026-12-18" });
    expect(updates).toEqual({ "restMeta/lastAppliedWeek": "2026-12-18" });
  });

  it("caps a long gap to the most recent weeks", () => {
    const updates = planRestRollover({ members: ["날"], memberSettings: { 날: { restActive: true } }, lastAppliedWeek: "2025-01-03", currentWeek: "2026-12-18", maxWeeks: 2 });
    expect(Object.keys(updates).sort()).toEqual(["restMeta/lastAppliedWeek", "weekRest/2026-12-11/날", "weekRest/2026-12-18/날"]);
  });
});
