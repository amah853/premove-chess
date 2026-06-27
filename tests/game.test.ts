import { describe, expect, it } from "vitest";
import { checkTimeout, createRoomState, INITIAL_CLOCK_MS, INCREMENT_MS, makePrivateState, startClockIfReady, submitHiddenMove } from "../shared/game";

describe("hidden premove room flow", () => {
  it("hides a submitted move from the opponent until they submit", () => {
    const room = createRoomState("ABCD", "white-socket");
    room.players.black = "black-socket";

    submitHiddenMove(room, "white", { from: "e2", to: "e4" });
    const blackState = makePrivateState(room, "black");
    expect(blackState.board.e2?.kind).toBe("pawn");
    expect(blackState.board.e4).toBeUndefined();
    expect(blackState.hiddenEventPending).toBe(true);

    submitHiddenMove(room, "black", { from: "e7", to: "e5" });
    const blackAfter = makePrivateState(room, "black");
    expect(blackAfter.board.e4?.color).toBe("white");
    expect(blackAfter.board.e5?.color).toBe("black");
    expect(blackAfter.lastReveal?.notation).toBe("e2-e4");
  });

  it("lets a cheating player see the real board and hidden move log without revealing it for the opponent", () => {
    const room = createRoomState("CHEA", "white-socket");
    room.players.black = "black-socket";

    submitHiddenMove(room, "white", { from: "e2", to: "e4" });

    const normalBlack = makePrivateState(room, "black");
    expect(normalBlack.board.e4).toBeUndefined();
    expect(normalBlack.moveLog).toHaveLength(0);
    expect(normalBlack.hiddenEventPending).toBe(true);

    const cheatingBlack = makePrivateState(room, "black", true);
    expect(cheatingBlack.board.e4?.color).toBe("white");
    expect(cheatingBlack.moveLog.at(-1)?.notation).toBe("e2-e4");
    expect(cheatingBlack.hiddenEventPending).toBe(false);
    expect(cheatingBlack.cheatsEnabled).toBe(true);
  });

  it("forfeits the turn when a stale hidden-board move is invalid", () => {
    const room = createRoomState("WXYZ", "white-socket");
    room.players.black = "black-socket";

    submitHiddenMove(room, "white", { from: "e2", to: "e4" });
    submitHiddenMove(room, "black", { from: "e2", to: "e4" });

    expect(room.realPosition.turn).toBe("white");
    expect(room.moveLog.at(-1)?.status).toBe("forfeit");
    expect(room.hiddenFor.white?.status).toBe("forfeit");
  });

  it("ends when a king is captured", () => {
    const room = createRoomState("KING", "white-socket");
    room.players.black = "black-socket";
    room.realPosition.board = {
      e1: { color: "white", kind: "king" },
      e8: { color: "black", kind: "king" },
      e7: { color: "white", kind: "queen" }
    };
    room.visibleBoards.white = { ...room.realPosition.board };
    room.visibleBoards.black = { ...room.realPosition.board };

    submitHiddenMove(room, "white", { from: "e7", to: "e8" });
    expect(room.winner).toBe("white");
    expect(room.endReason).toBe("king-captured");
  });

  it("runs 2+1 clocks after both players join", () => {
    const room = createRoomState("TIME", "white-socket");
    room.players.black = "black-socket";
    startClockIfReady(room, 1_000);

    expect(makePrivateState(room, "white", false, 1_500).clocksMs.white).toBe(INITIAL_CLOCK_MS - 500);

    submitHiddenMove(room, "white", { from: "e2", to: "e4" }, 3_000);
    expect(room.clocksMs.white).toBe(INITIAL_CLOCK_MS - 2_000 + INCREMENT_MS);
    expect(room.realPosition.turn).toBe("black");
    expect(makePrivateState(room, "black", false, 3_500).clocksMs.black).toBe(INITIAL_CLOCK_MS - 500);
  });

  it("ends on timeout", () => {
    const room = createRoomState("FLAG", "white-socket");
    room.players.black = "black-socket";
    room.clocksMs.white = 250;
    startClockIfReady(room, 10_000);

    expect(checkTimeout(room, 10_251)).toBe(true);
    expect(room.winner).toBe("black");
    expect(room.endReason).toBe("timeout");
    expect(makePrivateState(room, "white", false, 10_251).clocksMs.white).toBe(0);
  });
});
