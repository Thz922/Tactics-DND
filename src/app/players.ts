/** 从协议内部 seatId（如 seat-1）解析玩家序号；UI 统一显示为 player#N。 */
export function playerNumberFromSeatId(seatId: string | null | undefined): string {
  if (!seatId) {
    return '?';
  }
  const matched = /(\d+)$/.exec(seatId);
  return matched ? (matched[1] ?? '?') : '?';
}

export function playerTag(seatId: string | null | undefined): string {
  return `player#${playerNumberFromSeatId(seatId)}`;
}
