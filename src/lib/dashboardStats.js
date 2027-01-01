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

// 한 달 정산: 상금 제외 멤버가 번 누적액(rawBonus)은 본인에게 지급하지 않고,
// 상금을 받는 다른 멤버들에게 누적액 비율대로 100원 단위로 나눠 준다.
// 벌금(fine)과 게시글 수는 건드리지 않는다.
export function settleMonthlyPrizes(memberStats, memberSettings = {}) {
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
    byMember[row.member] = {
      member: row.member,
      excluded: row.excluded,
      rawBonus: row.rawBonus,
      received,
      given: row.excluded ? row.rawBonus : 0,
      bonus: row.excluded ? 0 : row.rawBonus + received,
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
  };
}
