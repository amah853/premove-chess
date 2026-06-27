import { describe, expect, it } from "vitest";
import { applyMove, createInitialPosition, legalDestinations, premoveDestinations } from "../shared/chess";
import type { Board, MoveInput } from "../shared/types";

function play(moves: Array<[MoveInput, "white" | "black"]>) {
  let position = createInitialPosition();
  for (const [move, color] of moves) {
    const result = applyMove(position, move, color);
    expect(result.ok, `${color} ${move.from}-${move.to}: ${result.reason}`).toBe(true);
    position = result.position;
  }
  return position;
}

describe("variant chess movement", () => {
  it("allows normal pawn moves and blocks impossible pawn moves", () => {
    const position = createInitialPosition();
    expect(applyMove(position, { from: "e2", to: "e4" }, "white").ok).toBe(true);
    expect(applyMove(position, { from: "e2", to: "e5" }, "white").ok).toBe(false);
  });

  it("allows knight movement over blockers", () => {
    const position = createInitialPosition();
    expect(applyMove(position, { from: "g1", to: "f3" }, "white").ok).toBe(true);
  });

  it("requires clear paths for bishops, rooks, and queens", () => {
    const position = createInitialPosition();
    expect(applyMove(position, { from: "c1", to: "g5" }, "white").ok).toBe(false);
    const opened = play([[{ from: "d2", to: "d4" }, "white"]]);
    opened.turn = "white";
    expect(applyMove(opened, { from: "c1", to: "g5" }, "white").ok).toBe(true);
    opened.turn = "white";
    expect(applyMove(opened, { from: "a1", to: "a4" }, "white").ok).toBe(false);
  });

  it("allows kings to move into attacked squares because check is ignored", () => {
    const position = createInitialPosition();
    position.board = {
      e1: { color: "white", kind: "king" },
      e8: { color: "black", kind: "rook" },
      h8: { color: "black", kind: "king" }
    } as Board;
    position.turn = "white";
    expect(applyMove(position, { from: "e1", to: "e2" }, "white").ok).toBe(true);
  });

  it("allows capturing the king", () => {
    const position = createInitialPosition();
    position.board = {
      e1: { color: "white", kind: "king" },
      e8: { color: "black", kind: "king" },
      e7: { color: "white", kind: "queen" }
    } as Board;
    position.turn = "white";
    const result = applyMove(position, { from: "e7", to: "e8" }, "white");
    expect(result.ok).toBe(true);
    expect(result.event?.captured?.kind).toBe("king");
  });

  it("supports castling when the path is clear without attack checks", () => {
    const position = createInitialPosition();
    position.board.f1 = undefined;
    position.board.g1 = undefined;
    const result = applyMove(position, { from: "e1", to: "g1" }, "white");
    expect(result.ok).toBe(true);
    expect(result.position.board.g1?.kind).toBe("king");
    expect(result.position.board.f1?.kind).toBe("rook");
  });

  it("supports en passant", () => {
    let position = play([
      [{ from: "e2", to: "e4" }, "white"],
      [{ from: "a7", to: "a6" }, "black"],
      [{ from: "e4", to: "e5" }, "white"],
      [{ from: "d7", to: "d5" }, "black"]
    ]);
    const result = applyMove(position, { from: "e5", to: "d6" }, "white");
    expect(result.ok).toBe(true);
    expect(result.position.board.d5).toBeUndefined();
    expect(result.event?.captured?.kind).toBe("pawn");
  });

  it("lists visible legal destinations for move dots without check filtering", () => {
    const position = createInitialPosition();
    position.board = {
      e1: { color: "white", kind: "king" },
      e8: { color: "black", kind: "rook" },
      h8: { color: "black", kind: "king" }
    } as Board;

    expect(legalDestinations(position.board, "e1")).toContain("e2");
    expect(legalDestinations(createInitialPosition().board, "g1").sort()).toEqual(["f3", "h3"]);
  });

  it("lists premove destinations that may become legal after a hidden opponent move", () => {
    const initial = createInitialPosition();
    expect(premoveDestinations(initial.board, "e2").sort()).toEqual(["d3", "e3", "e4", "f3"]);
    expect(premoveDestinations(initial.board, "c1").sort()).toEqual(["b2", "d2"]);
    expect(premoveDestinations(initial.board, "a1").sort()).toEqual(["a2", "b1"]);
    expect(premoveDestinations(initial.board, "g1").sort()).toEqual(["f3", "h3"]);
  });
});
