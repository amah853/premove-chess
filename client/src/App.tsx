import { useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { applyMove, cloneBoard, createInitialPosition, FILES, legalDestinations, RANKS, otherColor, pieceLabel, premoveDestinations } from "@shared/chess";
import type { Board, Color, CreateRoomResponse, JoinRoomResponse, MoveEvent, MoveInput, Piece, PrivatePlayerState, Square } from "@shared/types";

const pieceAssetCode: Record<Color, Record<Piece["kind"], string>> = {
  white: { king: "klt", queen: "qlt", rook: "rlt", bishop: "blt", knight: "nlt", pawn: "plt" },
  black: { king: "kdt", queen: "qdt", rook: "rdt", bishop: "bdt", knight: "ndt", pawn: "pdt" }
};

const pieceValues: Record<Piece["kind"], number> = {
  king: 0,
  queen: 9,
  rook: 5,
  bishop: 3,
  knight: 3,
  pawn: 1
};

interface HistorySnapshot {
  board: Board;
  event: MoveEvent | null;
  label: string;
  lastMove: MoveInput | null;
}

export function App() {
  const cheatsRequested = useMemo(() => new URLSearchParams(window.location.search).get("cheats") === "on", []);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [state, setState] = useState<PrivatePlayerState | null>(null);
  const [roomInput, setRoomInput] = useState(() => new URLSearchParams(window.location.search).get("room") ?? "");
  const [selected, setSelected] = useState<Square | null>(null);
  const [lastMove, setLastMove] = useState<MoveInput | null>(null);
  const [historyCursor, setHistoryCursor] = useState<number | null>(null);
  const [message, setMessage] = useState("Create a room or join a code to start.");
  const lastEventId = useRef<string | null>(null);
  const lastPositionKey = useRef<string | null>(null);

  useEffect(() => {
    const nextSocket = io({ auth: { cheats: cheatsRequested ? "on" : "off" } });
    nextSocket.on("game:state", (payload: PrivatePlayerState) => {
      const positionKey = stateIdentityKey(payload);
      if (lastPositionKey.current !== null && lastPositionKey.current !== positionKey) {
        setSelected(null);
      }
      lastPositionKey.current = positionKey;
      setState(payload);
      const latestEvent = payload.lastReveal ?? payload.moveLog.at(-1) ?? null;
      if (latestEvent?.id && latestEvent.id !== lastEventId.current) {
        lastEventId.current = latestEvent.id;
        setLastMove(latestEvent.move ?? null);
      }
      if (payload.lastReveal) setMessage(revealMessage(payload.lastReveal));
    });
    nextSocket.on("game:error", ({ message }: { message: string }) => setMessage(message));
    nextSocket.on("game:ended", ({ winner, reason }: { winner: Color; reason: string }) => {
      setMessage(`${winner === "white" ? "White" : "Black"} wins by ${reason.replace("-", " ")}.`);
    });
    setSocket(nextSocket);
    return () => {
      nextSocket.disconnect();
    };
  }, [cheatsRequested]);

  const history = useMemo(() => buildVisibleHistory(state?.moveLog ?? []), [state?.moveLog]);
  const isReviewing = historyCursor !== null;
  const reviewSnapshot = isReviewing ? history[Math.min(historyCursor, history.length - 1)] : null;
  const displayedBoard = reviewSnapshot?.board ?? state?.board ?? {};
  const displayedLastMove = reviewSnapshot ? reviewSnapshot.lastMove : lastMove;
  const canMove = Boolean(state && state.turn === state.playerColor && !state.winner && !isReviewing);
  const opponentColor = state ? otherColor(state.playerColor) : "black";
  const selectedDestinations = useMemo(() => {
    if (!selected || !state) return [];
    return state.cheatsEnabled ? legalDestinations(displayedBoard, selected) : premoveDestinations(displayedBoard, selected);
  }, [selected, state, displayedBoard]);
  const premoveDestinationSet = useMemo(() => new Set<Square>(selectedDestinations), [selectedDestinations]);

  useEffect(() => {
    setHistoryCursor((cursor) => (cursor === null ? null : Math.min(cursor, history.length - 1)));
  }, [history.length]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (isEditableTarget(event.target)) return;
      if (!state || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;

      event.preventDefault();
      setSelected(null);
      setHistoryCursor((cursor) => {
        if (event.key === "ArrowLeft") {
          return Math.max(0, (cursor ?? history.length - 1) - 1);
        }

        if (cursor === null) return null;
        const next = cursor + 1;
        return next >= history.length - 1 ? null : next;
      });
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [history.length, state]);

  async function createRoom() {
    if (!socket) return;
    const response = (await socket.emitWithAck("room:create")) as CreateRoomResponse;
    setState(response.gameState);
    setHistoryCursor(null);
    setRoomInput(response.roomCode);
    updateRoomUrl(response.roomCode, cheatsRequested);
    setMessage("Room created. Share the code with your opponent.");
  }

  async function joinRoom() {
    if (!socket || !roomInput.trim()) return;
    const response = (await socket.emitWithAck("room:join", { roomCode: roomInput })) as JoinRoomResponse | { error: string };
    if ("error" in response) {
      setMessage(response.error);
      return;
    }
    setState(response.gameState);
    setHistoryCursor(null);
    updateRoomUrl(response.roomCode, cheatsRequested);
    setMessage("Joined room. Moves stay hidden until each player submits.");
  }

  async function submitMove(move: MoveInput) {
    if (!socket || !state) return;
    setHistoryCursor(null);
    setLastMove(move);
    const response = (await socket.emitWithAck("move:submit", { roomCode: state.roomCode, ...move })) as { ok?: boolean; error?: string };
    if (response.error) setMessage(response.error);
  }

  function resignGame() {
    if (!socket || !state) return;
    socket.emit("game:resign", { roomCode: state.roomCode });
  }

  async function shareRoom() {
    if (!state) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${state.roomCode}`;
    await navigator.clipboard?.writeText(url);
    setMessage("Room link copied.");
  }

  function chooseSquare(square: Square) {
    if (!state) return;
    if (isReviewing) {
      setMessage("Use Right Arrow to return to live play before moving.");
      return;
    }
    if (!canMove) {
      setMessage("It is not your turn yet. Your board will update after you move.");
      return;
    }
    const piece = state.board[square];
    if (!selected) {
      if (piece?.color === state.playerColor) setSelected(square);
      return;
    }
    if (selected === square) {
      setSelected(null);
      return;
    }
    if (piece?.color === state.playerColor) {
      setSelected(square);
      return;
    }
    if (premoveDestinationSet.has(square)) {
      void submitMove({ from: selected, to: square });
      setSelected(null);
      return;
    }
    setMessage("That square is not a possible premove for this piece.");
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">P</div>
          <div>
            <h1>Premove Chess</h1>
            <p>Take the king. No checkmate rules.</p>
          </div>
        </div>
        <div className="room-tools">
          <input value={roomInput} onChange={(event) => setRoomInput(event.target.value.toUpperCase())} placeholder="Room code" maxLength={4} />
          <button onClick={joinRoom}>Join</button>
          <button className="primary" onClick={createRoom}>New room</button>
        </div>
      </header>

      <section className="game-layout">
        <div className={`board-area ${canMove ? "is-my-turn" : "is-waiting-turn"}`}>
          <div className="player-strip">
            <PlayerBadge color={opponentColor} active={state?.turn === opponentColor} connected={state?.players[opponentColor] ?? false} clockMs={state?.clocksMs[opponentColor]} />
            <div className={`status-pill ${canMove ? "my-turn" : "waiting-turn"}`}>{state ? turnCopy(state) : "Waiting for room"}</div>
          </div>
          <div className={`history-strip ${isReviewing ? "reviewing" : ""}`}>
            <span>{reviewSnapshot ? `Viewing ${reviewSnapshot.label}` : "Live position"}</span>
            <strong>← / → move history</strong>
          </div>
          <ChessBoard
            board={displayedBoard}
            perspective={state?.playerColor ?? "white"}
            selected={selected}
            premoveDestinations={isReviewing ? new Set<Square>() : premoveDestinationSet}
            lastMove={displayedLastMove}
            onChoose={chooseSquare}
          />
          <div className="player-strip bottom">
            <PlayerBadge color={state?.playerColor ?? "white"} active={Boolean(state && state.turn === state.playerColor)} connected={Boolean(state)} clockMs={state ? state.clocksMs[state.playerColor] : undefined} />
            <div className="move-preview">{isReviewing ? "Right Arrow returns to live" : canMove ? "Pick a piece, then click a premove dot" : "Waiting for opponent"}</div>
          </div>
        </div>

        <aside className="control-panel">
          <section className="panel-section room-card">
            <div>
              <span className="section-label">Room</span>
              <strong>{state ? `Room ${state.roomCode}` : "No room"}</strong>
            </div>
            <button onClick={shareRoom} disabled={!state}>Share room</button>
          </section>

          <section className={`panel-section alert ${state?.hiddenEventPending ? "is-hot" : ""} ${canMove ? "my-turn-alert" : "waiting-turn-alert"}`}>
            <span className="section-label">Turn state</span>
            <h2>{state ? turnCopy(state) : "Create or join a game"}</h2>
            <p>{state?.cheatsEnabled ? "Future vision is on for this browser. Your opponent still plays blind." : state?.hiddenEventPending ? "Opponent move hidden. Dots show possible premoves, even if the visible board blocks them right now." : "Dots show possible premoves. The server validates after reveal."}</p>
            <p className="warning">Invalid move forfeits turn</p>
          </section>

          <section className="action-grid">
            <div className={`auto-move-card ${canMove ? "ready" : ""}`}>
              <strong>{canMove ? "Move by clicking a dot" : "Opponent turn"}</strong>
              <span>{canMove ? "Some dots may forfeit if not legal after reveal" : "Their hidden move appears after you move"}</span>
            </div>
            <button className="danger" onClick={resignGame} disabled={!state || Boolean(state.winner)}>Resign</button>
          </section>

          <section className="panel-section">
            <div className="captured-heading">
              <span className="section-label">Captured</span>
              <MaterialBadge captured={state?.captured ?? { white: [], black: [] }} />
            </div>
            <CapturedRow label="White captures" pieces={state?.captured.white ?? []} />
            <CapturedRow label="Black captures" pieces={state?.captured.black ?? []} />
          </section>

          <section className="panel-section log-section">
            <div className="log-heading">
              <span className="section-label">Move log</span>
              <span>{state?.moveLog.length ?? 0}</span>
            </div>
            <MoveLog events={state?.moveLog ?? []} hiddenPending={state?.hiddenEventPending ?? false} />
          </section>

          <p className="message-line">{message}</p>
        </aside>
      </section>
    </main>
  );
}

function ChessBoard({
  board,
  perspective,
  selected,
  premoveDestinations: premoveDestinationSet,
  lastMove,
  onChoose
}: {
  board: Board;
  perspective: Color;
  selected: Square | null;
  premoveDestinations: Set<Square>;
  lastMove: MoveInput | null;
  onChoose: (square: Square) => void;
}) {
  const squares = useMemo(() => {
    const ranks = perspective === "white" ? [...RANKS].reverse() : [...RANKS];
    const files = perspective === "white" ? [...FILES] : [...FILES].reverse();
    return ranks.flatMap((rank) => files.map((file) => `${file}${rank}` as Square));
  }, [perspective]);

  return (
    <div className="board-frame">
      <div className="chess-board" aria-label="Chess board">
        {squares.map((square) => {
          const fileIndex = FILES.indexOf(square[0] as (typeof FILES)[number]);
          const rankIndex = RANKS.indexOf(square[1] as (typeof RANKS)[number]);
          const dark = (fileIndex + rankIndex) % 2 === 1;
          const piece = board[square];
          const showRank = perspective === "white" ? square[0] === "a" : square[0] === "h";
          const showFile = perspective === "white" ? square[1] === "1" : square[1] === "8";
          const isPremove = premoveDestinationSet.has(square);
          const isOccupiedPremove = isPremove && Boolean(piece);
          const isLastFrom = lastMove?.from === square;
          const isLastTo = lastMove?.to === square;
          return (
            <button
              key={square}
              className={`square ${dark ? "dark" : "light"} ${selected === square ? "selected" : ""} ${isPremove ? "legal" : ""} ${isOccupiedPremove ? "occupied-premove" : ""} ${isLastFrom ? "last-from" : ""} ${isLastTo ? "last-to" : ""}`}
              onClick={() => onChoose(square)}
              aria-label={`${square}${piece ? ` ${pieceLabel(piece)}` : ""}`}
            >
              {showFile && <span className="coord file-coord">{square[0]}</span>}
              {showRank && <span className="coord rank-coord">{square[1]}</span>}
              {piece && <PieceImage piece={piece} className="piece" />}
              {isPremove && <span className={`move-marker ${isOccupiedPremove ? "occupied" : ""}`} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PieceImage({ piece, className }: { piece: Piece; className: string }) {
  const code = pieceAssetCode[piece.color][piece.kind];
  return <img className={`${className} piece-${piece.color}`} src={`/pieces/cburnett/${code}.svg`} alt={pieceLabel(piece)} draggable={false} />;
}

function PlayerBadge({ color, active, connected, clockMs }: { color: Color; active: boolean; connected: boolean; clockMs?: number }) {
  return (
    <div className={`player-badge ${active ? "active" : ""}`}>
      <div className="player-meta">
        <span className={`dot ${connected ? "online" : ""}`} />
        <strong>{color === "white" ? "White" : "Black"}</strong>
        <span>{active ? "to move" : connected ? "connected" : "waiting"}</span>
      </div>
      <time className={`clock ${active ? "active" : ""} ${(clockMs ?? 120_000) <= 10_000 ? "low" : ""}`}>{formatClock(clockMs)}</time>
    </div>
  );
}

function CapturedRow({ label, pieces }: { label: string; pieces: Piece[] }) {
  const points = materialPoints(pieces);
  return (
    <div className="captured-row">
      <span>{label}</span>
      <div className="captured-pieces">
        {pieces.length ? pieces.map((piece, index) => <PieceImage key={`${piece.color}-${piece.kind}-${index}`} piece={piece} className="captured-piece" />) : <em>None</em>}
        {points > 0 && <strong className="captured-points">{points}</strong>}
      </div>
    </div>
  );
}

function MaterialBadge({ captured }: { captured: PrivatePlayerState["captured"] }) {
  const whitePoints = materialPoints(captured.white);
  const blackPoints = materialPoints(captured.black);
  const diff = whitePoints - blackPoints;
  const label = diff === 0 ? "Even" : diff > 0 ? `White +${diff}` : `Black +${Math.abs(diff)}`;
  return <strong className="material-badge">{label}</strong>;
}

function MoveLog({ events, hiddenPending }: { events: MoveEvent[]; hiddenPending: boolean }) {
  if (!events.length && !hiddenPending) return <p className="empty-log">No moves yet.</p>;
  const rows = moveLogRows(events);
  return (
    <div className="move-table">
      <div className="move-table-head">
        <span>#</span>
        <strong>White</strong>
        <strong>Black</strong>
      </div>
      {rows.map((row, index) => (
        <div key={index} className="move-table-row">
          <span>{index + 1}</span>
          <MoveCell event={row.white} />
          <MoveCell event={row.black} />
        </div>
      ))}
      {hiddenPending && (
        <div className="move-table-row hidden-row">
          <span>?</span>
          <strong>Opponent move hidden</strong>
          <small>reveals after submit</small>
        </div>
      )}
    </div>
  );
}

function MoveCell({ event }: { event: MoveEvent | null }) {
  if (!event) return <span className="move-cell empty">...</span>;
  return (
    <span className={`move-cell ${event.status}`}>
      <strong>{event.status === "forfeit" ? "Forfeit" : event.notation}</strong>
      <small>{event.reason ?? (event.captured ? `x ${event.captured.kind}` : "")}</small>
    </span>
  );
}

function turnCopy(state: PrivatePlayerState) {
  if (state.winner) return `${state.winner === "white" ? "White" : "Black"} wins`;
  if (state.turn === state.playerColor) return `${state.playerColor === "white" ? "White" : "Black"} to move`;
  return `${otherColor(state.playerColor) === "white" ? "White" : "Black"} to move`;
}

function revealMessage(event: MoveEvent) {
  if (event.status === "forfeit") return `${event.color === "white" ? "White" : "Black"} forfeited: ${event.reason}`;
  return `Revealed ${event.color === "white" ? "White" : "Black"} move ${event.notation}.`;
}

function buildVisibleHistory(events: MoveEvent[]): HistorySnapshot[] {
  let position = createInitialPosition();
  const snapshots: HistorySnapshot[] = [
    {
      board: cloneBoard(position.board),
      event: null,
      label: "start",
      lastMove: null
    }
  ];

  for (const [index, event] of events.entries()) {
    if (event.status === "move" && event.move) {
      const result = applyMove(position, event.move, event.color, event.id);
      if (result.ok) position = result.position;
    } else if (event.status === "forfeit") {
      position = { ...position, turn: otherColor(event.color) };
    }

    snapshots.push({
      board: cloneBoard(position.board),
      event,
      label: `${index + 1}. ${event.status === "forfeit" ? "Forfeit" : event.notation}`,
      lastMove: event.move ?? null
    });
  }

  return snapshots;
}

function moveLogRows(events: MoveEvent[]): Array<{ white: MoveEvent | null; black: MoveEvent | null }> {
  const rows: Array<{ white: MoveEvent | null; black: MoveEvent | null }> = [];
  for (const event of events) {
    if (event.color === "white" || rows.length === 0) {
      rows.push({ white: event.color === "white" ? event : null, black: event.color === "black" ? event : null });
    } else {
      rows[rows.length - 1].black = event;
    }
  }
  return rows;
}

function materialPoints(pieces: Piece[]): number {
  return pieces.reduce((total, piece) => total + pieceValues[piece.kind], 0);
}

function formatClock(clockMs?: number): string {
  const totalMs = Math.max(0, clockMs ?? 120_000);
  const minutes = Math.floor(totalMs / 60_000);
  const seconds = Math.floor((totalMs % 60_000) / 1_000);
  const tenths = Math.floor((totalMs % 1_000) / 100);
  if (totalMs < 10_000) return `${minutes}:${seconds.toString().padStart(2, "0")}.${tenths}`;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function updateRoomUrl(roomCode: string, cheatsRequested: boolean): void {
  const params = new URLSearchParams();
  params.set("room", roomCode);
  if (cheatsRequested) params.set("cheats", "on");
  window.history.replaceState(null, "", `?${params.toString()}`);
}

function stateIdentityKey(state: PrivatePlayerState): string {
  return [
    state.turn,
    state.winner ?? "",
    state.endReason ?? "",
    state.hiddenEventPending ? "hidden" : "clear",
    state.lastReveal?.id ?? "",
    state.moveLog.map((event) => event.id).join(","),
    boardKey(state.board)
  ].join("|");
}

function boardKey(board: Board): string {
  return Object.entries(board)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([square, piece]) => `${square}:${piece?.color[0] ?? ""}${piece?.kind[0] ?? ""}`)
    .join(",");
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable;
}
