const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function formatDateKey(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function weekKeyForKstInstant(date) {
  const kstDate = new Date(date.getTime() + KST_OFFSET_MS);
  const daysBack = (kstDate.getUTCDay() + 2) % 7;
  kstDate.setUTCDate(kstDate.getUTCDate() - daysBack);
  return formatDateKey(kstDate);
}

export function shiftWeekKey(weekKey, delta) {
  const date = new Date(`${weekKey}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid week key: ${weekKey}`);
  date.setUTCDate(date.getUTCDate() + delta * 7);
  return formatDateKey(date);
}

export function closedWeekForRun(date) {
  const newWeekKey = weekKeyForKstInstant(date);
  const weekKey = shiftWeekKey(newWeekKey, -1);
  const startMs = Date.parse(`${weekKey}T00:00:00.000+09:00`);
  return { weekKey, newWeekKey, startMs, endMs: startMs + WEEK_MS - 1 };
}

export function getRestView(settings = {}) {
  const active = settings.restActive === true;
  if (typeof settings.pendingRestActive === "boolean") {
    return settings.pendingRestActive ? "pending-rest" : "pending-return";
  }
  return active ? "resting" : "active";
}

export function scheduleRestChange(settings = {}, desired, effectiveWeek) {
  // 휴식 예약을 바꿔도 상금 제외 같은 다른 멤버 설정은 그대로 둔다.
  const { pendingRestActive, pendingEffectiveWeek, ...rest } = settings;
  const confirmed = { ...rest, restActive: settings.restActive === true };
  if (typeof desired !== "boolean") return confirmed;
  return {
    ...confirmed,
    pendingRestActive: desired,
    pendingEffectiveWeek: effectiveWeek,
  };
}

export function isMemberResting(weekRest, weekKey, member) {
  return weekRest?.[weekKey]?.[member] === true;
}

// 주차입력 토글이 다루는 상태. 미참여(휴식)는 그 주 벌금·적립에서 빠지고, 미인증은 게시글 0개로 벌금이 붙는다.
export function getWeekAttendance({ resting, count }) {
  if (resting) return "absent";
  if (count === null || count === undefined) return "empty";
  return count === 0 ? "unverified" : "counted";
}

// BAND 자동 집계 없이 대시보드가 열릴 때 휴식 예약을 적용한다.
// 마지막으로 적용한 주차 다음 주부터 이번 주까지 순서대로, 적용 시점이 된 예약을 확정하고
// 휴식 중인 멤버를 그 주 휴식 기록(weekRest)에 남긴다. 처음 실행이면 이번 주만 처리한다.
// 휴식이 아닌 멤버의 기록은 건드리지 않아 주차입력 토글로 바꾼 값은 유지된다.
export function planRestRollover({ members, memberSettings = {}, lastAppliedWeek, currentWeek, maxWeeks = 52 }) {
  if (lastAppliedWeek && lastAppliedWeek >= currentWeek) return null;
  const earliest = shiftWeekKey(currentWeek, -(maxWeeks - 1));
  let week = lastAppliedWeek ? shiftWeekKey(lastAppliedWeek, 1) : currentWeek;
  if (week < earliest) week = earliest;

  const settings = Object.fromEntries(members.map((member) => [member, memberSettings[member] || {}]));
  const changed = new Set();
  const updates = {};
  for (; week <= currentWeek; week = shiftWeekKey(week, 1)) {
    for (const member of members) {
      const current = settings[member];
      if (typeof current.pendingRestActive === "boolean" && current.pendingEffectiveWeek && current.pendingEffectiveWeek <= week) {
        // 예약을 확정하면서 예약 필드만 지우고 상금 제외 같은 다른 설정은 남긴다.
        const { pendingRestActive: _pending, pendingEffectiveWeek: _week, ...rest } = current;
        settings[member] = { ...rest, restActive: current.pendingRestActive };
        changed.add(member);
      }
      if (settings[member].restActive === true) updates[`weekRest/${week}/${member}`] = true;
    }
  }
  for (const member of changed) updates[`memberSettings/${member}`] = settings[member];
  updates["restMeta/lastAppliedWeek"] = currentWeek;
  return updates;
}
