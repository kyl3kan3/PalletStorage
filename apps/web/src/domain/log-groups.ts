/** Group already-scoped log rows in first-seen order and bound the excursion window. */
export function groupLogReadings<T extends { reading: { roomId: string; takenAt: Date } }>(rows: readonly T[]) {
  const byRoom = new Map<string, T[]>();
  let lo = Infinity, hi = -Infinity;
  for (const row of rows) {
    const { roomId, takenAt } = row.reading;
    const group = byRoom.get(roomId);
    if (group) group.push(row);
    else byRoom.set(roomId, [row]);
    const at = takenAt.getTime();
    lo = Math.min(lo, at);
    hi = Math.max(hi, at);
  }
  return { byRoom, lo, hi };
}
