import type { Board, CapturedPieces, Color, MoveEvent, MoveInput, Piece, PieceKind, Square } from "./types";

export const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
export const RANKS = ["1", "2", "3", "4", "5", "6", "7", "8"] as const;

export interface CastlingRights {
  kingSide: boolean;
  queenSide: boolean;
}

export interface VariantPosition {
  board: Board;
  turn: Color;
  castling: Record<Color, CastlingRights>;
  enPassantTarget: Square | null;
  captured: CapturedPieces;
}

export interface ApplyMoveResult {
  ok: boolean;
  position: VariantPosition;
  event?: MoveEvent;
  reason?: string;
}

export function otherColor(color: Color): Color {
  return color === "white" ? "black" : "white";
}

export function cloneBoard(board: Board): Board {
  const next: Board = {};
  for (const [square, piece] of Object.entries(board)) {
    if (piece) next[square as Square] = { ...piece };
  }
  return next;
}

export function clonePosition(position: VariantPosition): VariantPosition {
  return {
    board: cloneBoard(position.board),
    turn: position.turn,
    castling: {
      white: { ...position.castling.white },
      black: { ...position.castling.black }
    },
    enPassantTarget: position.enPassantTarget,
    captured: {
      white: position.captured.white.map((piece) => ({ ...piece })),
      black: position.captured.black.map((piece) => ({ ...piece }))
    }
  };
}

export function createInitialPosition(): VariantPosition {
  const board: Board = {};

  for (const file of FILES) {
    board[`${file}2` as Square] = { color: "white", kind: "pawn" };
    board[`${file}7` as Square] = { color: "black", kind: "pawn" };
  }

  const backRank: PieceKind[] = ["rook", "knight", "bishop", "queen", "king", "bishop", "knight", "rook"];
  for (const [index, kind] of backRank.entries()) {
    board[`${FILES[index]}1` as Square] = { color: "white", kind };
    board[`${FILES[index]}8` as Square] = { color: "black", kind };
  }

  return {
    board,
    turn: "white",
    castling: {
      white: { kingSide: true, queenSide: true },
      black: { kingSide: true, queenSide: true }
    },
    enPassantTarget: null,
    captured: { white: [], black: [] }
  };
}

export function squareToCoords(square: Square): { file: number; rank: number } {
  return {
    file: FILES.indexOf(square[0] as (typeof FILES)[number]),
    rank: RANKS.indexOf(square[1] as (typeof RANKS)[number])
  };
}

export function coordsToSquare(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${FILES[file]}${RANKS[rank]}` as Square;
}

export function isSquare(value: string): value is Square {
  return /^[a-h][1-8]$/.test(value);
}

export function pieceLabel(piece: Piece): string {
  const color = piece.color === "white" ? "White" : "Black";
  const kind = piece.kind[0].toUpperCase() + piece.kind.slice(1);
  return `${color} ${kind}`;
}

export function legalDestinations(board: Board, from: Square): Square[] {
  const piece = board[from];
  if (!piece) return [];

  const previewPosition: VariantPosition = {
    board: cloneBoard(board),
    turn: piece.color,
    castling: {
      white: { kingSide: false, queenSide: false },
      black: { kingSide: false, queenSide: false }
    },
    enPassantTarget: null,
    captured: { white: [], black: [] }
  };

  return RANKS.flatMap((rank) => FILES.map((file) => `${file}${rank}` as Square)).filter((to) => {
    if (to === from) return false;
    return applyMove(previewPosition, { from, to }, piece.color, "preview").ok;
  });
}

export function premoveDestinations(board: Board, from: Square): Square[] {
  const piece = board[from];
  if (!piece) return [];

  const origin = squareToCoords(from);
  const destinations = new Set<Square>();
  const add = (file: number, rank: number) => {
    const square = coordsToSquare(file, rank);
    if (!square || square === from) return;
    const target = board[square];
    if (target?.color !== piece.color) destinations.add(square);
  };
  const addRay = (fileStep: number, rankStep: number) => {
    for (let file = origin.file + fileStep, rank = origin.rank + rankStep; ; file += fileStep, rank += rankStep) {
      const square = coordsToSquare(file, rank);
      if (!square) break;
      destinations.add(square);
      if (board[square]) break;
    }
  };

  switch (piece.kind) {
    case "pawn": {
      const direction = piece.color === "white" ? 1 : -1;
      add(origin.file, origin.rank + direction);
      add(origin.file, origin.rank + direction * 2);
      add(origin.file - 1, origin.rank + direction);
      add(origin.file + 1, origin.rank + direction);
      break;
    }
    case "knight":
      for (const [fileStep, rankStep] of [
        [1, 2],
        [2, 1],
        [2, -1],
        [1, -2],
        [-1, -2],
        [-2, -1],
        [-2, 1],
        [-1, 2]
      ]) {
        add(origin.file + fileStep, origin.rank + rankStep);
      }
      break;
    case "bishop":
      addRay(1, 1);
      addRay(1, -1);
      addRay(-1, 1);
      addRay(-1, -1);
      break;
    case "rook":
      addRay(1, 0);
      addRay(-1, 0);
      addRay(0, 1);
      addRay(0, -1);
      break;
    case "queen":
      addRay(1, 0);
      addRay(-1, 0);
      addRay(0, 1);
      addRay(0, -1);
      addRay(1, 1);
      addRay(1, -1);
      addRay(-1, 1);
      addRay(-1, -1);
      break;
    case "king":
      for (const fileStep of [-1, 0, 1]) {
        for (const rankStep of [-1, 0, 1]) {
          if (fileStep !== 0 || rankStep !== 0) add(origin.file + fileStep, origin.rank + rankStep);
        }
      }
      add(origin.file + 2, origin.rank);
      add(origin.file - 2, origin.rank);
      break;
  }

  return [...destinations];
}

export function applyMove(position: VariantPosition, input: MoveInput, color: Color, id = cryptoSafeId()): ApplyMoveResult {
  const next = clonePosition(position);
  const movingPiece = next.board[input.from];
  const targetPiece = next.board[input.to];

  if (next.turn !== color) return fail(next, "It is not your turn.");
  if (!movingPiece) return fail(next, "The source square is empty.");
  if (movingPiece.color !== color) return fail(next, "That is not your piece.");
  if (targetPiece?.color === color) return fail(next, "You cannot capture your own piece.");

  const legal = isPseudoLegal(next, input, movingPiece);
  if (!legal.ok) return fail(next, legal.reason);

  const captured = movePiece(next, input, movingPiece, legal.enPassantCapture);
  updateCastlingRights(next, input, movingPiece, captured);
  updateEnPassantTarget(next, input, movingPiece);

  const promotion = promoteIfNeeded(next, input, movingPiece);
  if (captured) {
    next.captured[color].push(captured);
  }

  const event: MoveEvent = {
    id,
    color,
    status: "move",
    move: input,
    captured,
    promotion,
    notation: describeMove(input, movingPiece, captured, promotion)
  };

  next.turn = otherColor(color);
  return { ok: true, position: next, event };
}

function fail(position: VariantPosition, reason: string): ApplyMoveResult {
  return { ok: false, position, reason };
}

function isPseudoLegal(
  position: VariantPosition,
  input: MoveInput,
  piece: Piece
): { ok: true; enPassantCapture?: Square } | { ok: false; reason: string } {
  if (input.from === input.to) return { ok: false, reason: "Choose a different target square." };

  const from = squareToCoords(input.from);
  const to = squareToCoords(input.to);
  const dx = to.file - from.file;
  const dy = to.rank - from.rank;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  switch (piece.kind) {
    case "pawn":
      return isLegalPawnMove(position, input, piece, dx, dy);
    case "knight":
      return absDx * absDy === 2 ? { ok: true } : { ok: false, reason: "Knights move in an L shape." };
    case "bishop":
      return absDx === absDy && isPathClear(position.board, input.from, input.to)
        ? { ok: true }
        : { ok: false, reason: "Bishops move diagonally through clear squares." };
    case "rook":
      return (dx === 0 || dy === 0) && isPathClear(position.board, input.from, input.to)
        ? { ok: true }
        : { ok: false, reason: "Rooks move straight through clear squares." };
    case "queen":
      return (dx === 0 || dy === 0 || absDx === absDy) && isPathClear(position.board, input.from, input.to)
        ? { ok: true }
        : { ok: false, reason: "Queens move straight or diagonally through clear squares." };
    case "king":
      if (absDx <= 1 && absDy <= 1) return { ok: true };
      return isLegalCastle(position, input, piece, dx, dy);
  }
}

function isLegalPawnMove(
  position: VariantPosition,
  input: MoveInput,
  piece: Piece,
  dx: number,
  dy: number
): { ok: true; enPassantCapture?: Square } | { ok: false; reason: string } {
  const direction = piece.color === "white" ? 1 : -1;
  const from = squareToCoords(input.from);
  const target = position.board[input.to];

  if (dx === 0 && dy === direction && !target) return { ok: true };

  const startingRank = piece.color === "white" ? 1 : 6;
  const between = coordsToSquare(from.file, from.rank + direction);
  if (dx === 0 && dy === direction * 2 && from.rank === startingRank && between && !position.board[between] && !target) {
    return { ok: true };
  }

  if (Math.abs(dx) === 1 && dy === direction && target && target.color !== piece.color) return { ok: true };

  if (Math.abs(dx) === 1 && dy === direction && input.to === position.enPassantTarget) {
    const capturedSquare = coordsToSquare(squareToCoords(input.to).file, squareToCoords(input.to).rank - direction);
    const capturedPawn = capturedSquare ? position.board[capturedSquare] : null;
    if (capturedSquare && capturedPawn?.kind === "pawn" && capturedPawn.color !== piece.color) {
      return { ok: true, enPassantCapture: capturedSquare };
    }
  }

  return { ok: false, reason: "That pawn move is not available." };
}

function isLegalCastle(
  position: VariantPosition,
  input: MoveInput,
  piece: Piece,
  dx: number,
  dy: number
): { ok: true } | { ok: false; reason: string } {
  if (dy !== 0 || Math.abs(dx) !== 2) return { ok: false, reason: "Kings move one square, except castling." };

  const homeRank = piece.color === "white" ? "1" : "8";
  if (input.from !== (`e${homeRank}` as Square)) return { ok: false, reason: "Castling must start from the king home square." };

  const kingSide = dx > 0;
  const rights = position.castling[piece.color];
  if (kingSide && !rights.kingSide) return { ok: false, reason: "Kingside castling is no longer available." };
  if (!kingSide && !rights.queenSide) return { ok: false, reason: "Queenside castling is no longer available." };

  const rookSquare = `${kingSide ? "h" : "a"}${homeRank}` as Square;
  const rook = position.board[rookSquare];
  if (rook?.kind !== "rook" || rook.color !== piece.color) return { ok: false, reason: "Castling rook is missing." };

  const clearSquares = kingSide ? [`f${homeRank}`, `g${homeRank}`] : [`b${homeRank}`, `c${homeRank}`, `d${homeRank}`];
  if (clearSquares.some((square) => position.board[square as Square])) {
    return { ok: false, reason: "Castling path is blocked." };
  }

  return { ok: true };
}

function isPathClear(board: Board, fromSquare: Square, toSquare: Square): boolean {
  const from = squareToCoords(fromSquare);
  const to = squareToCoords(toSquare);
  const stepFile = Math.sign(to.file - from.file);
  const stepRank = Math.sign(to.rank - from.rank);
  let file = from.file + stepFile;
  let rank = from.rank + stepRank;

  while (file !== to.file || rank !== to.rank) {
    const square = coordsToSquare(file, rank);
    if (!square || board[square]) return false;
    file += stepFile;
    rank += stepRank;
  }

  return true;
}

function movePiece(position: VariantPosition, input: MoveInput, movingPiece: Piece, enPassantCapture?: Square): Piece | undefined {
  const captured = enPassantCapture ? position.board[enPassantCapture] : position.board[input.to];
  delete position.board[input.from];
  if (enPassantCapture) delete position.board[enPassantCapture];

  position.board[input.to] = { ...movingPiece };

  if (movingPiece.kind === "king" && Math.abs(squareToCoords(input.to).file - squareToCoords(input.from).file) === 2) {
    const homeRank = movingPiece.color === "white" ? "1" : "8";
    const kingSide = input.to[0] === "g";
    const rookFrom = `${kingSide ? "h" : "a"}${homeRank}` as Square;
    const rookTo = `${kingSide ? "f" : "d"}${homeRank}` as Square;
    const rook = position.board[rookFrom];
    delete position.board[rookFrom];
    if (rook) position.board[rookTo] = rook;
  }

  return captured ? { ...captured } : undefined;
}

function updateCastlingRights(position: VariantPosition, input: MoveInput, movingPiece: Piece, captured?: Piece): void {
  if (movingPiece.kind === "king") {
    position.castling[movingPiece.color] = { kingSide: false, queenSide: false };
  }

  disableRookRight(position, movingPiece.color, input.from);
  if (captured) disableRookRight(position, captured.color, input.to);
}

function disableRookRight(position: VariantPosition, color: Color, square: Square): void {
  if (square === "a1") position.castling.white.queenSide = false;
  if (square === "h1") position.castling.white.kingSide = false;
  if (square === "a8") position.castling.black.queenSide = false;
  if (square === "h8") position.castling.black.kingSide = false;
}

function updateEnPassantTarget(position: VariantPosition, input: MoveInput, movingPiece: Piece): void {
  position.enPassantTarget = null;
  if (movingPiece.kind !== "pawn") return;

  const from = squareToCoords(input.from);
  const to = squareToCoords(input.to);
  if (Math.abs(to.rank - from.rank) === 2) {
    position.enPassantTarget = coordsToSquare(from.file, (from.rank + to.rank) / 2);
  }
}

function promoteIfNeeded(position: VariantPosition, input: MoveInput, movingPiece: Piece): PieceKind | undefined {
  if (movingPiece.kind !== "pawn") return undefined;
  const targetRank = squareToCoords(input.to).rank;
  const shouldPromote = (movingPiece.color === "white" && targetRank === 7) || (movingPiece.color === "black" && targetRank === 0);
  if (!shouldPromote) return undefined;

  const promotion = input.promotion ?? "queen";
  position.board[input.to] = { color: movingPiece.color, kind: promotion };
  return promotion;
}

function describeMove(input: MoveInput, movingPiece: Piece, captured?: Piece, promotion?: PieceKind): string {
  const piece = movingPiece.kind === "pawn" ? "" : movingPiece.kind[0].toUpperCase();
  const capture = captured ? "x" : "-";
  const promo = promotion ? `=${promotion[0].toUpperCase()}` : "";
  return `${piece}${input.from}${capture}${input.to}${promo}`;
}

function cryptoSafeId(): string {
  return Math.random().toString(36).slice(2, 10);
}
