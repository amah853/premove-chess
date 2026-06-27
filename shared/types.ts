export type Color = "white" | "black";
export type PieceKind = "king" | "queen" | "rook" | "bishop" | "knight" | "pawn";
export type FileName = "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h";
export type RankName = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8";
export type Square = `${FileName}${RankName}`;

export interface Piece {
  color: Color;
  kind: PieceKind;
}

export type Board = Partial<Record<Square, Piece>>;

export interface MoveInput {
  from: Square;
  to: Square;
  promotion?: Exclude<PieceKind, "king" | "pawn">;
}

export type MoveEventStatus = "move" | "forfeit";

export interface MoveEvent {
  id: string;
  color: Color;
  status: MoveEventStatus;
  move?: MoveInput;
  captured?: Piece;
  promotion?: PieceKind;
  notation: string;
  reason?: string;
}

export interface CapturedPieces {
  white: Piece[];
  black: Piece[];
}

export interface PrivatePlayerState {
  roomCode: string;
  playerColor: Color;
  board: Board;
  turn: Color;
  moveLog: MoveEvent[];
  captured: CapturedPieces;
  clocksMs: Record<Color, number>;
  hiddenEventPending: boolean;
  lastReveal: MoveEvent | null;
  cheatsEnabled: boolean;
  players: Record<Color, boolean>;
  winner: Color | null;
  endReason: "king-captured" | "resign" | "disconnect" | "timeout" | null;
}

export interface CreateRoomResponse {
  roomCode: string;
  playerColor: Color;
  gameState: PrivatePlayerState;
}

export interface JoinRoomResponse {
  roomCode: string;
  playerColor: Color;
  gameState: PrivatePlayerState;
}

export interface SocketErrorPayload {
  message: string;
}
