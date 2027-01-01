export const FINE_BY_COUNT = { 0: 1000, 1: 700, 2: 400 };
const BASE_BONUS = 800;

// 상금은 100원 단위로 나누고, 상금 제외는 기본적으로 날만 해당한다.
// 멤버 탭에서 memberSettings[member].excludeReward 로 멤버별로 끄고 켤 수 있다.
export const PRIZE_UNIT = 100;
export const DEFAULT_PRIZE_EXCLUDED_MEMBERS = ["날"];

export function buildMemberStats({ members, weeks, weekData, weekRest }) {
  return members.map((member) => {
    let fine = 0;
    let bonus = 0;
    let completedWeeks = 0;
    let totalCount = 0;
    const details = [];

    for (const week of weeks) {
      if (weekRest?.[week]?.[member] === true) continue;
      const count = weekData?.[week]?.[member];
      if (count === null || count === undefined) continue;
      const weekFine = FINE_BY_COUNT[count] || 0;
      const weekBonus = count >= 3 ? BASE_BONUS + (count - 3) * 100 : 0;
      fine += weekFine;
      bonus += weekBonus;
      totalCount += count;
      if (count >= 3) completedWeeks += 1;
      details.push({ week, count, fine: weekFine, bonus: weekBonus });
    }

    return { member, fine, bonus, completedWeeks, totalCount, details };
  });
}

// 저장된 설정에 excludeReward가 없으면 날만 상금에서 제외한다.
export function isPrizeExcluded(member, memberSettings = {}) {
  const flag = memberSettings?.[member]?.excludeReward;
  if (typeof flag === "boolean") return flag;
  return DEFAULT_PRIZE_EXCLUDED_MEMBERS.includes(member);
}

// pool(원)을 recipients의 weight 비율대로 100원 단위로 나눈다.
// 각자의 정확한 몫을 100원 단위로 내림한 뒤 남는 100원 단위는 나머지가 큰 순서대로
// (나머지가 같으면 weight가 큰 순서대로) 100원씩 더해, 합계가 pool과 정확히 같아진다.
export function allocatePrizePool({ recipients = [], pool = 0 } = {}) {
  const shares = {};
  recipients.forEach(({ member }) => { shares[member] = 0; });

  const eligible = recipients.filter((recipient) => recipient.weight > 0);
  const totalWeight = eligible.reduce((sum, recipient) => sum + recipient.weight, 0);
  const poolUnits = Math.floor(Math.max(pool, 0) / PRIZE_UNIT);
  if (!totalWeight || poolUnits <= 0) return shares;

  const parts = eligible.map((recipient, index) => {
    const numerator = poolUnits * recipient.weight;
    const whole = Math.floor(numerator / totalWeight);
    return {
      member: recipient.member,
      weight: recipient.weight,
      index,
      whole,
      remainder: numerator % totalWeight,
    };
  });

  let leftover = poolUnits - parts.reduce((sum, part) => sum + part.whole, 0);
  const order = [...parts].sort((a, b) =>
    (b.remainder - a.remainder) || (b.weight - a.weight) || (a.index - b.index));
  for (let i = 0; i < order.length && leftover > 0; i += 1, leftover -= 1) {
    order[i].whole += 1;
  }

  parts.forEach((part) => { shares[part.member] = part.whole * PRIZE_UNIT; });
  return shares;
}

// 2027-01부터: 매월 게시글 수 상위 3명(상금 제외 멤버·0개 멤버 제외)에게 순위 보너스를 더한다.
// 보너스는 벌금·상금 재분배와 별개로 위에 얹어 지급한다.
export const RANK_BONUS_START_MONTH = "2027-01";
export const RANK_BONUSES = [1000, 900, 800];
export const RANK_BONUS_LABELS = ["🥇 1위 보너스", "🥈 2위 보너스", "🥉 3위 보너스"];

export function isRankBonusMonth(monthKey) {
  return typeof monthKey === "string" && monthKey >= RANK_BONUS_START_MONTH;
}

// monthKey가 2027-01 이상일 때만 순위 보너스를 계산한다.
// 대상: 상금 제외가 아닌 멤버 중 그 달 게시글(totalCount) > 0.
// 순위: 게시글 수 내림차순 → 보너스 전 누적액(rawBonus) 내림차순 → 이름 오름차순(결정적).
export function calculateRankBonuses(memberStats = [], memberSettings = {}, monthKey = null) {
  const byMember = {};
  memberStats.forEach(({ member }) => { byMember[member] = 0; });
  const applied = isRankBonusMonth(monthKey);
  if (!applied) return { applied, byMember, entries: [], total: 0 };

  const ranked = memberStats
    .map((stats) => ({
      member: stats.member,
      posts: Number(stats.totalCount) || 0,
      reward: Number(stats.bonus) || 0,
    }))
    .filter((row) => row.posts > 0 && !isPrizeExcluded(row.member, memberSettings))
    .sort((a, b) =>
      (b.posts - a.posts)
      || (b.reward - a.reward)
      || (a.member < b.member ? -1 : a.member > b.member ? 1 : 0));

  const entries = ranked.slice(0, RANK_BONUSES.length).map((row, index) => ({
    member: row.member,
    rank: index + 1,
    posts: row.posts,
    reward: row.reward,
    amount: RANK_BONUSES[index],
    label: RANK_BONUS_LABELS[index],
  }));
  entries.forEach((entry) => { byMember[entry.member] = entry.amount; });

  return {
    applied,
    byMember,
    entries,
    total: entries.reduce((sum, entry) => sum + entry.amount, 0),
  };
}

// 한 달 정산: 상금 제외 멤버가 번 누적액(rawBonus)은 본인에게 지급하지 않고,
// 상금을 받는 다른 멤버들에게 누적액 비율대로 100원 단위로 나눠 준다.
// 2027-01 이상(monthKey)이면 순위 보너스를 위에 더한다: bonus = rawBonus + received + rankBonus.
// 벌금(fine)과 게시글 수는 건드리지 않는다.
export function settleMonthlyPrizes(memberStats, memberSettings = {}, monthKey = null) {
  const rankBonus = calculateRankBonuses(memberStats, memberSettings, monthKey);
  const rows = memberStats.map(({ member, bonus }) => ({
    member,
    rawBonus: bonus,
    excluded: isPrizeExcluded(member, memberSettings),
  }));

  const excludedRows = rows.filter((row) => row.excluded && row.rawBonus > 0);
  const pool = excludedRows.reduce((sum, row) => sum + row.rawBonus, 0);
  const recipients = rows.filter((row) => !row.excluded && row.rawBonus > 0);
  const shares = allocatePrizePool({
    recipients: recipients.map(({ member, rawBonus }) => ({ member, weight: rawBonus })),
    pool,
  });

  const byMember = {};
  rows.forEach((row) => {
    const received = shares[row.member] || 0;
    const rankAmount = row.excluded ? 0 : (rankBonus.byMember[row.member] || 0);
    const rankEntry = rankBonus.entries.find((entry) => entry.member === row.member) || null;
    byMember[row.member] = {
      member: row.member,
      excluded: row.excluded,
      rawBonus: row.rawBonus,
      received,
      given: row.excluded ? row.rawBonus : 0,
      rank: rankEntry ? rankEntry.rank : null,
      rankBonus: rankAmount,
      bonus: row.excluded ? 0 : row.rawBonus + received + rankAmount,
    };
  });

  const receipts = recipients
    .map(({ member }) => ({ member, amount: shares[member] || 0 }))
    .filter((receipt) => receipt.amount > 0);
  const distributed = receipts.reduce((sum, receipt) => sum + receipt.amount, 0);

  return {
    byMember,
    pool,
    distributed,
    undistributed: pool - distributed,
    excluded: excludedRows.map(({ member, rawBonus }) => ({ member, amount: rawBonus })),
    receipts,
    rankBonus,
    rankBonusTotal: rankBonus.total,
    totalPayout: Object.values(byMember).reduce((sum, row) => sum + row.bonus, 0),
  };
}
