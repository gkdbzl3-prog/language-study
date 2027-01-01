import { describe, expect, it } from "vitest";
import {
  RANK_BONUS_START_MONTH,
  RANK_BONUSES,
  allocatePrizePool,
  buildMemberStats,
  calculateRankBonuses,
  isRankBonusMonth,
  isPrizeExcluded,
  settleMonthlyPrizes,
} from "./dashboardStats";

it("excludes a rest week from count, fine, bonus and completed weeks", () => {
  const stats = buildMemberStats({
    members: ["날"],
    weeks: ["2026-08-28", "2026-09-04"],
    weekData: { "2026-08-28": { 날: 1 }, "2026-09-04": { 날: 4 } },
    weekRest: { "2026-08-28": { 날: true } },
  });
  expect(stats[0]).toMatchObject({ member: "날", fine: 0, bonus: 900, completedWeeks: 1, totalCount: 4 });
  expect(stats[0].details).toEqual([{ week: "2026-09-04", count: 4, fine: 0, bonus: 900 }]);
});

it("keeps existing fine and bonus rules for active weeks", () => {
  const [stats] = buildMemberStats({
    members: ["비모"],
    weeks: ["w0", "w1", "w2", "w3", "w5"],
    weekData: { w0: { 비모: 0 }, w1: { 비모: 1 }, w2: { 비모: 2 }, w3: { 비모: 3 }, w5: { 비모: 5 } },
    weekRest: {},
  });
  expect(stats).toMatchObject({ fine: 2100, bonus: 1800, completedWeeks: 2, totalCount: 11 });
});

it("does not charge for a missing active-week count", () => {
  const [stats] = buildMemberStats({ members: ["날"], weeks: ["2026-08-28"], weekData: {}, weekRest: {} });
  expect(stats).toMatchObject({ fine: 0, bonus: 0, completedWeeks: 0, totalCount: 0, details: [] });
});

it("drops the fine once a zero-count week is switched to 미참여 (rest)", () => {
  const input = { members: ["날"], weeks: ["2026-12-18"], weekData: { "2026-12-18": { 날: 0 } } };
  expect(buildMemberStats({ ...input, weekRest: {} })[0].fine).toBe(1000);
  expect(buildMemberStats({ ...input, weekRest: { "2026-12-18": { 날: true } } })[0]).toMatchObject({ fine: 0, bonus: 0, details: [] });
});

describe("prize exclusion", () => {
  it("excludes 날 by default even when no setting is stored", () => {
    expect(isPrizeExcluded("날", {})).toBe(true);
    expect(isPrizeExcluded("날", { 날: { restActive: false } })).toBe(true);
    expect(isPrizeExcluded("모모루", {})).toBe(false);
  });

  it("follows an explicit per-member excludeReward setting", () => {
    expect(isPrizeExcluded("날", { 날: { excludeReward: false } })).toBe(false);
    expect(isPrizeExcluded("모모루", { 모모루: { excludeReward: true } })).toBe(true);
  });
});

describe("allocatePrizePool", () => {
  it("splits the pool in 100-won units and keeps the exact sum", () => {
    const shares = allocatePrizePool({
      recipients: [
        { member: "모모루", weight: 4200 },
        { member: "하루끝", weight: 2600 },
        { member: "dazero", weight: 1800 },
      ],
      pool: 900,
    });
    expect(shares).toEqual({ 모모루: 400, 하루끝: 300, dazero: 200 });
    expect(Object.values(shares).reduce((sum, v) => sum + v, 0)).toBe(900);
  });

  it("gives the leftover 100-won units to the largest remainders, then the largest weight", () => {
    // 200원을 300:100 비율로: 정확히는 150원/50원. 100원 단위 내림하면 100/0, 남는 100원은 나머지가 같은 두 명 중 weight가 큰 쪽에.
    const tie = allocatePrizePool({ recipients: [{ member: "A", weight: 300 }, { member: "B", weight: 100 }], pool: 200 });
    expect(tie).toEqual({ A: 200, B: 0 });

    // 100원을 같은 weight 둘에게: 나머지가 같으면 앞선 멤버에게.
    const even = allocatePrizePool({ recipients: [{ member: "A", weight: 500 }, { member: "B", weight: 500 }], pool: 100 });
    expect(even).toEqual({ A: 100, B: 0 });

    // 300원을 셋에게 고르게: 100원씩.
    const three = allocatePrizePool({ recipients: [{ member: "A", weight: 100 }, { member: "B", weight: 100 }, { member: "C", weight: 100 }], pool: 300 });
    expect(three).toEqual({ A: 100, B: 100, C: 100 });
  });

  it("returns zero shares when there is no pool or no recipient with weight", () => {
    expect(allocatePrizePool({ recipients: [{ member: "A", weight: 1000 }], pool: 0 })).toEqual({ A: 0 });
    expect(allocatePrizePool({ recipients: [], pool: 900 })).toEqual({});
    expect(allocatePrizePool({ recipients: [{ member: "A", weight: 0 }], pool: 900 })).toEqual({ A: 0 });
  });
});

describe("settleMonthlyPrizes — 2026년 12월", () => {
  const weeks = ["2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"];
  const weekData = {
    "2026-12-04": { 모모루: 4, 하루끝: 3, dazero: 0, 날: 2, 시안: 0, 햅복: 0 },
    "2026-12-11": { 모모루: 5, 하루끝: 3, dazero: 0, 날: 1, 시안: 1, 햅복: 0 },
    "2026-12-18": { 모모루: 6, 하루끝: 0, dazero: 4, 날: 2, 시안: 0, 햅복: 0 },
    "2026-12-25": { 모모루: 7, 하루끝: 5, dazero: 4, 날: 4, 시안: 0, 햅복: 0 },
  };
  const members = ["날", "dazero", "햅복", "시안", "모모루", "하루끝"];
  const weekRest = {
    "2026-12-04": { dazero: true },
    "2026-12-11": { dazero: true },
  };

  it("excludes 날's 900원 and redistributes +400 / +300 / +200", () => {
    const stats = buildMemberStats({ members, weeks, weekData, weekRest });
    const raw = Object.fromEntries(stats.map((s) => [s.member, s.bonus]));
    expect(raw).toEqual({ 날: 900, dazero: 1800, 햅복: 0, 시안: 0, 모모루: 4200, 하루끝: 2600 });

    const settlement = settleMonthlyPrizes(stats, {});
    expect(settlement.pool).toBe(900);
    expect(settlement.undistributed).toBe(0);
    expect(settlement.excluded).toEqual([{ member: "날", amount: 900 }]);
    expect(settlement.receipts).toEqual([
      { member: "dazero", amount: 200 },
      { member: "모모루", amount: 400 },
      { member: "하루끝", amount: 300 },
    ]);
    expect(settlement.byMember.모모루).toMatchObject({ rawBonus: 4200, received: 400, bonus: 4600, excluded: false });
    expect(settlement.byMember.하루끝).toMatchObject({ rawBonus: 2600, received: 300, bonus: 2900 });
    expect(settlement.byMember.dazero).toMatchObject({ rawBonus: 1800, received: 200, bonus: 2000 });
    expect(settlement.byMember.날).toMatchObject({ rawBonus: 900, received: 0, given: 900, bonus: 0, excluded: true });
    expect(settlement.byMember.시안).toMatchObject({ rawBonus: 0, received: 0, bonus: 0 });
    expect(settlement.byMember.햅복).toMatchObject({ rawBonus: 0, received: 0, bonus: 0 });

    // 지급 합계는 그대로 9,500원, 벌금은 건드리지 않는다
    const paid = Object.values(settlement.byMember).reduce((sum, m) => sum + m.bonus, 0);
    expect(paid).toBe(9500);
    const fine = stats.reduce((sum, s) => sum + s.fine, 0);
    expect(fine).toBe(10200);
    expect(stats.find((s) => s.member === "날")).toMatchObject({ fine: 1500, totalCount: 9, completedWeeks: 1 });
  });

  it("pays 날 normally when the exclusion is switched off", () => {
    const stats = buildMemberStats({ members, weeks, weekData, weekRest });
    const settlement = settleMonthlyPrizes(stats, { 날: { excludeReward: false } });
    expect(settlement.pool).toBe(0);
    expect(settlement.byMember.날.bonus).toBe(900);
    expect(settlement.byMember.모모루.bonus).toBe(4200);
  });

  it("keeps redistributing when another member is excluded too", () => {
    const stats = buildMemberStats({ members, weeks, weekData, weekRest });
    const settlement = settleMonthlyPrizes(stats, { 하루끝: { excludeReward: true } });
    expect(settlement.pool).toBe(900 + 2600);
    expect(settlement.byMember.날.bonus).toBe(0);
    expect(settlement.byMember.하루끝.bonus).toBe(0);
    const paid = Object.values(settlement.byMember).reduce((sum, m) => sum + m.bonus, 0);
    expect(paid).toBe(9500);
    expect(settlement.undistributed).toBe(0);
  });

  it("does not divide by zero when no other member earned a prize", () => {
    const stats = [
      { member: "날", fine: 0, bonus: 900 },
      { member: "시안", fine: 1000, bonus: 0 },
    ];
    const settlement = settleMonthlyPrizes(stats, {});
    expect(settlement.pool).toBe(900);
    expect(settlement.distributed).toBe(0);
    expect(settlement.undistributed).toBe(900);
    expect(settlement.receipts).toEqual([]);
    expect(settlement.byMember.날).toMatchObject({ bonus: 0, given: 900, excluded: true });
    expect(settlement.byMember.시안).toMatchObject({ bonus: 0, received: 0, excluded: false });
    expect(stats.find((s) => s.member === "시안").fine).toBe(1000);
  });
});

describe("rank bonus — 2027-01부터 1~3위 보너스", () => {
  const members = ["날", "모모루", "하루끝", "dazero", "시안"];
  const weeks = ["2027-01-01", "2027-01-08", "2027-01-15", "2027-01-22"];
  const weekData = Object.fromEntries(weeks.map((week) => [week, {
    날: 7, 모모루: 4, 하루끝: 3, dazero: 1, 시안: 0,
  }]));
  const stats = buildMemberStats({ members, weeks, weekData, weekRest: {} });

  it("starts exactly at 2027-01", () => {
    expect(RANK_BONUS_START_MONTH).toBe("2027-01");
    expect(RANK_BONUSES).toEqual([1000, 900, 800]);
    expect(isRankBonusMonth("2026-12")).toBe(false);
    expect(isRankBonusMonth("2027-01")).toBe(true);
    expect(isRankBonusMonth("2027-02")).toBe(true);
  });

  it("leaves 2026-12 completely unchanged (no rank bonus)", () => {
    const weeks12 = ["2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"];
    const data12 = {
      "2026-12-04": { 모모루: 4, 하루끝: 3, dazero: 0, 날: 2, 시안: 0, 햅복: 0 },
      "2026-12-11": { 모모루: 5, 하루끝: 3, dazero: 0, 날: 1, 시안: 1, 햅복: 0 },
      "2026-12-18": { 모모루: 6, 하루끝: 0, dazero: 4, 날: 2, 시안: 0, 햅복: 0 },
      "2026-12-25": { 모모루: 7, 하루끝: 5, dazero: 4, 날: 4, 시안: 0, 햅복: 0 },
    };
    const rest12 = { "2026-12-04": { dazero: true }, "2026-12-11": { dazero: true } };
    const stats12 = buildMemberStats({ members: ["날", "dazero", "햅복", "시안", "모모루", "하루끝"], weeks: weeks12, weekData: data12, weekRest: rest12 });
    const before = settleMonthlyPrizes(stats12, {});
    const december = settleMonthlyPrizes(stats12, {}, "2026-12");

    expect(december.rankBonus.applied).toBe(false);
    expect(december.rankBonus.entries).toEqual([]);
    expect(december.rankBonusTotal).toBe(0);
    expect(december.totalPayout).toBe(9500);
    expect(december.byMember.모모루).toMatchObject({ rawBonus: 4200, received: 400, rankBonus: 0, bonus: 4600 });
    expect(december.byMember.하루끝).toMatchObject({ rawBonus: 2600, received: 300, rankBonus: 0, bonus: 2900 });
    expect(december.byMember.dazero).toMatchObject({ rawBonus: 1800, received: 200, rankBonus: 0, bonus: 2000 });
    expect(december.byMember.날).toMatchObject({ excluded: true, rankBonus: 0, bonus: 0, given: 900 });
    expect(Object.values(december.byMember).map((r) => r.bonus)).toEqual(Object.values(before.byMember).map((r) => r.bonus));
    expect(stats12.reduce((sum, s) => sum + s.fine, 0)).toBe(10200);
  });

  it("assigns +1,000 / +900 / +800 to the top 3 eligible members by monthly posts in 2027-01", () => {
    const settlement = settleMonthlyPrizes(stats, {}, "2027-01");
    expect(settlement.rankBonus.applied).toBe(true);
    expect(settlement.rankBonusTotal).toBe(2700);
    expect(settlement.rankBonus.entries.map(({ member, rank, posts, amount }) => ({ member, rank, posts, amount }))).toEqual([
      { member: "모모루", rank: 1, posts: 16, amount: 1000 },
      { member: "하루끝", rank: 2, posts: 12, amount: 900 },
      { member: "dazero", rank: 3, posts: 4, amount: 800 },
    ]);
    expect(settlement.byMember.모모루).toMatchObject({ rawBonus: 3600, received: 2500, rank: 1, rankBonus: 1000, bonus: 7100 });
    expect(settlement.byMember.하루끝).toMatchObject({ rawBonus: 3200, received: 2300, rank: 2, rankBonus: 900, bonus: 6400 });
    expect(settlement.byMember.dazero).toMatchObject({ rawBonus: 0, received: 0, rank: 3, rankBonus: 800, bonus: 800 });
  });

  it("does not give a rank bonus to an excluded member even with the highest post count", () => {
    const settlement = settleMonthlyPrizes(stats, {}, "2027-01");
    expect(stats.find((s) => s.member === "날").totalCount).toBe(28);
    expect(settlement.rankBonus.entries.some((entry) => entry.member === "날")).toBe(false);
    expect(settlement.byMember.날).toMatchObject({ excluded: true, rank: null, rankBonus: 0, bonus: 0 });
    // 날이 빠지면서 다음 멤버가 3위 보너스를 받는다
    expect(settlement.byMember.dazero.rankBonus).toBe(800);
    expect(settlement.rankBonusTotal).toBe(2700);
  });

  it("does not give a rank bonus to a member with 0 posts, even when fewer than 3 members posted", () => {
    const settlement = settleMonthlyPrizes(stats, {}, "2027-01");
    expect(stats.find((s) => s.member === "시안").totalCount).toBe(0);
    expect(settlement.byMember.시안).toMatchObject({ rank: null, rankBonus: 0, bonus: 0 });

    const sparse = buildMemberStats({
      members: ["날", "모모루", "시안"],
      weeks: ["2027-01-01"],
      weekData: { "2027-01-01": { 날: 0, 모모루: 2, 시안: 0 } },
      weekRest: {},
    });
    const sparseSettlement = settleMonthlyPrizes(sparse, {}, "2027-01");
    expect(sparseSettlement.rankBonus.entries).toEqual([
      expect.objectContaining({ member: "모모루", rank: 1, amount: 1000 }),
    ]);
    expect(sparseSettlement.byMember.모모루.rankBonus).toBe(1000);
    expect(sparseSettlement.byMember.시안.rankBonus).toBe(0);
    expect(sparseSettlement.byMember.날.rankBonus).toBe(0);
    expect(sparseSettlement.rankBonusTotal).toBe(1000);
  });

  it("tie-breaks by higher earned reward before bonus, then deterministic name order", () => {
    const tied = [
      { member: "가나", fine: 0, bonus: 0, totalCount: 10 },
      { member: "다라", fine: 0, bonus: 900, totalCount: 10 },
      { member: "마바", fine: 0, bonus: 900, totalCount: 10 },
      { member: "사아", fine: 0, bonus: 1800, totalCount: 10 },
    ];
    const rank = calculateRankBonuses(tied, {}, "2027-01");
    expect(rank.entries.map(({ member, rank: r, amount }) => ({ member, rank: r, amount }))).toEqual([
      { member: "사아", rank: 1, amount: 1000 },
      { member: "다라", rank: 2, amount: 900 },
      { member: "마바", rank: 3, amount: 800 },
    ]);
    expect(rank.byMember).toMatchObject({ 사아: 1000, 다라: 900, 마바: 800, 가나: 0 });

    // 이름 순서도 인자 순서와 무관하게 결정적이다
    const reversed = calculateRankBonuses([...tied].reverse(), {}, "2027-01");
    expect(reversed.entries.map((e) => e.member)).toEqual(["사아", "다라", "마바"]);
  });

  it("adds rank bonuses on top of payouts while fines stay unchanged", () => {
    const fineBefore = stats.reduce((sum, s) => sum + s.fine, 0);
    const before = settleMonthlyPrizes(stats, {});
    const after = settleMonthlyPrizes(stats, {}, "2027-01");

    // 벌금과 게시글 수는 그대로
    expect(stats.reduce((sum, s) => sum + s.fine, 0)).toBe(fineBefore);
    expect(stats.find((s) => s.member === "dazero")).toMatchObject({ fine: 2800, totalCount: 4 });
    expect(before.totalPayout).toBe(11600);
    expect(after.totalPayout).toBe(11600 + 2700);
    expect(Object.values(after.byMember).reduce((sum, row) => sum + row.bonus, 0)).toBe(14300);
    // 상금 재분배 풀은 순위 보너스와 별개로 그대로다
    expect(after.pool).toBe(4800);
    expect(after.receipts).toEqual([
      { member: "모모루", amount: 2500 },
      { member: "하루끝", amount: 2300 },
    ]);
  });
});
