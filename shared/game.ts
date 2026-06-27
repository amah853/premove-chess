import { applyMove, cloneBoard, createInitialPosition, otherColor } from "./chess";
import type { Board, Color, MoveEvent, MoveInput, PrivatePlayerState } from "./types";

export const INITIAL_CLOCK_MS = 120_000;
export const INCREMENT_MS = 1_000;

export interface RoomState {
  roomCode: string;
  realPosition: ReturnType<typeof createInitialPosition>;
  visibleBoards: Record<Color, Board>;
  players: Partial<Record<Color, string>>;
  hiddenFor: Record<Color, MoveEvent | null>;
  lastReveal: Record<Color, MoveEvent | null>;
  moveLog: MoveEvent[];
  clocksMs: Record<Color, number>;
  activeClockStartedAt: number | null;
  winner: Color | null;
  endReason: PrivatePlayerState["endReason"];
}

let eventCounter = 0;

export function createRoomState(roomCode: string, whiteSocketId: string): RoomState {
  const initial = createInitialPosition();
  return {
    roomCode,
    realPosition: initial,
    visibleBoards: {
      white: cloneBoard(initial.board),
      black: cloneBoard(initial.board)
    },
    players: { white: whiteSocketId },
    hiddenFor: { white: null, black: null },
    lastReveal: { white: null, black: null },
    moveLog: [],
    clocksMs: { white: INITIAL_CLOCK_MS, black: INITIAL_CLOCK_MS },
    activeClockStartedAt: null,
    winner: null,
    endReason: null
  };
}

export function makePrivateState(room: RoomState, color: Color, cheatsEnabled = false, now = Date.now()): PrivatePlayerState {
  const hidden = room.hiddenFor[color];
  return {
    roomCode: room.roomCode,
    playerColor: color,
    board: cloneBoard(cheatsEnabled ? room.realPosition.board : room.visibleBoards[color]),
    turn: room.realPosition.turn,
    moveLog: cheatsEnabled ? [...room.moveLog] : room.moveLog.filter((event) => event.id !== hidden?.id),
    captured: {
      white: room.realPosition.captured.white.map((piece) => ({ ...piece })),
      black: room.realPosition.captured.black.map((piece) => ({ ...piece }))
    },
    clocksMs: {
      white: currentClockMs(room, "white", now),
      black: currentClockMs(room, "black", now)
    },
    hiddenEventPending: cheatsEnabled ? false : Boolean(hidden),
    lastReveal: cheatsEnabled ? hidden ?? room.lastReveal[color] : room.lastReveal[color],
    cheatsEnabled,
    players: {
      white: Boolean(room.players.white),
      black: Boolean(room.players.black)
    },
    winner: room.winner,
    endReason: room.endReason
  };
}

export function submitHiddenMove(room: RoomState, color: Color, move: MoveInput, now = Date.now()): { ok: boolean; error?: string; event?: MoveEvent } {
  checkTimeout(room, now);
  if (room.winner) return { ok: false, error: "The game is already over." };
  if (room.realPosition.turn !== color) return { ok: false, error: "It is not your turn." };
  if (!commitClockForTurn(room, color, now)) return { ok: false, error: "Time expired." };

  revealFor(room, color);

  const result = applyMove(room.realPosition, move, color, nextEventId());
  const opponent = otherColor(color);

  if (!result.ok || !result.event) {
    const event: MoveEvent = {
      id: nextEventId(),
      color,
      status: "forfeit",
      move,
      notation: `${move.from}-${move.to}`,
      reason: result.reason ?? "That move is no longer legal."
    };
    room.moveLog.push(event);
    room.hiddenFor[opponent] = event;
    room.visibleBoards[color] = cloneBoard(room.realPosition.board);
    room.clocksMs[color] += INCREMENT_MS;
    room.realPosition.turn = opponent;
    room.activeClockStartedAt = bothPlayersPresent(room) ? now : null;
    return { ok: true, event };
  }

  room.realPosition = result.position;
  room.moveLog.push(result.event);
  room.hiddenFor[opponent] = result.event;
  room.visibleBoards[color] = cloneBoard(room.realPosition.board);
  room.clocksMs[color] += INCREMENT_MS;

  if (result.event.captured?.kind === "king") {
    room.winner = color;
    room.endReason = "king-captured";
  } else {
    room.activeClockStartedAt = bothPlayersPresent(room) ? now : null;
  }

  return { ok: true, event: result.event };
}

export function startClockIfReady(room: RoomState, now = Date.now()): void {
  if (!room.winner && bothPlayersPresent(room) && room.activeClockStartedAt === null) {
    room.activeClockStartedAt = now;
  }
}

export function currentClockMs(room: RoomState, color: Color, now = Date.now()): number {
  if (room.winner || room.activeClockStartedAt === null || room.realPosition.turn !== color) return room.clocksMs[color];
  return Math.max(0, room.clocksMs[color] - (now - room.activeClockStartedAt));
}

export function checkTimeout(room: RoomState, now = Date.now()): boolean {
  if (room.winner || room.activeClockStartedAt === null) return false;
  const color = room.realPosition.turn;
  const remaining = currentClockMs(room, color, now);
  if (remaining > 0) return false;

  room.clocksMs[color] = 0;
  room.winner = otherColor(color);
  room.endReason = "timeout";
  room.activeClockStartedAt = null;
  return true;
}

export function revealFor(room: RoomState, color: Color): MoveEvent | null {
  const hidden = room.hiddenFor[color];
  if (!hidden) {
    room.lastReveal[color] = null;
    return null;
  }

  room.visibleBoards[color] = cloneBoard(room.realPosition.board);
  room.lastReveal[color] = hidden;
  room.hiddenFor[color] = null;
  return hidden;
}

export function resign(room: RoomState, color: Color): void {
  if (room.winner) return;
  room.winner = otherColor(color);
  room.endReason = "resign";
  room.activeClockStartedAt = null;
}

export function disconnectLose(room: RoomState, color: Color): void {
  if (room.winner) return;
  room.winner = otherColor(color);
  room.endReason = "disconnect";
  room.activeClockStartedAt = null;
}

function commitClockForTurn(room: RoomState, color: Color, now: number): boolean {
  if (room.activeClockStartedAt === null) return true;
  const remaining = currentClockMs(room, color, now);
  if (remaining <= 0) {
    checkTimeout(room, now);
    return false;
  }
  room.clocksMs[color] = remaining;
  return true;
}

function bothPlayersPresent(room: RoomState): boolean {
  return Boolean(room.players.white && room.players.black);
}

function nextEventId(): string {
  eventCounter += 1;
  return `m${eventCounter}`;
}
