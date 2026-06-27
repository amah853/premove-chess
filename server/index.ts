import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { checkTimeout, disconnectLose, createRoomState, makePrivateState, resign, startClockIfReady, submitHiddenMove, type RoomState } from "../shared/game";
import type { Color, MoveInput } from "../shared/types";

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: ["http://localhost:5173", "http://127.0.0.1:5173"]
  }
});

const rooms = new Map<string, RoomState>();
const socketAssignments = new Map<string, { roomCode: string; color: Color; cheats: boolean }>();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(__dirname, "../dist/client");
app.use(express.static(clientDist));
app.get("/health", (_req, res) => res.json({ ok: true }));
app.get("*", (_req, res) => res.sendFile(path.join(clientDist, "index.html")));

io.on("connection", (socket) => {
  const cheats = socket.handshake.auth?.cheats === "on" || socket.handshake.query.cheats === "on";

  socket.on("room:create", (ack?: (payload: unknown) => void) => {
    const roomCode = makeRoomCode();
    const room = createRoomState(roomCode, socket.id);
    rooms.set(roomCode, room);
    socketAssignments.set(socket.id, { roomCode, color: "white", cheats });
    socket.join(roomCode);
    ack?.({ roomCode, playerColor: "white", gameState: makePrivateState(room, "white", cheats) });
    emitRoomStates(room);
  });

  socket.on("room:join", ({ roomCode }: { roomCode: string }, ack?: (payload: unknown) => void) => {
    const normalized = roomCode.trim().toUpperCase();
    const room = rooms.get(normalized);
    if (!room) return ack?.({ error: "Room not found." });
    if (room.players.black && room.players.black !== socket.id) return ack?.({ error: "Room is full." });

    room.players.black = socket.id;
    socketAssignments.set(socket.id, { roomCode: normalized, color: "black", cheats });
    socket.join(normalized);
    startClockIfReady(room);
    ack?.({ roomCode: normalized, playerColor: "black", gameState: makePrivateState(room, "black", cheats) });
    emitRoomStates(room);
  });

  socket.on("move:submit", ({ roomCode, from, to, promotion }: { roomCode: string } & MoveInput, ack?: (payload: unknown) => void) => {
    const assignment = socketAssignments.get(socket.id);
    const room = rooms.get(roomCode);
    if (!assignment || assignment.roomCode !== roomCode || !room) return socket.emit("game:error", { message: "You are not in that room." });

    const result = submitHiddenMove(room, assignment.color, { from, to, promotion });
    if (!result.ok) {
      socket.emit("game:error", { message: result.error ?? "Move rejected." });
      return ack?.({ error: result.error ?? "Move rejected." });
    }

    ack?.({ ok: true, event: result.event });
    emitRoomStates(room);
    emitGameEndedIfNeeded(room);
  });

  socket.on("game:resign", ({ roomCode }: { roomCode: string }) => {
    const assignment = socketAssignments.get(socket.id);
    const room = rooms.get(roomCode);
    if (!assignment || assignment.roomCode !== roomCode || !room) return;
    resign(room, assignment.color);
    emitRoomStates(room);
    emitGameEndedIfNeeded(room);
  });

  socket.on("disconnect", () => {
    const assignment = socketAssignments.get(socket.id);
    if (!assignment) return;

    const room = rooms.get(assignment.roomCode);
    socketAssignments.delete(socket.id);
    if (!room) return;

    delete room.players[assignment.color];
    if (room.players.white || room.players.black) {
      disconnectLose(room, assignment.color);
      emitRoomStates(room);
      emitGameEndedIfNeeded(room);
    } else {
      rooms.delete(assignment.roomCode);
    }
  });
});

function emitRoomStates(room: RoomState): void {
  for (const color of ["white", "black"] as const) {
    const socketId = room.players[color];
    if (socketId) io.to(socketId).emit("game:state", makePrivateState(room, color, socketAssignments.get(socketId)?.cheats ?? false));
  }
}

function emitGameEndedIfNeeded(room: RoomState): void {
  if (!room.winner || !room.endReason) return;
  io.to(room.roomCode).emit("game:ended", { winner: room.winner, reason: room.endReason });
}

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const timedOut = checkTimeout(room, now);
    emitRoomStates(room);
    if (timedOut) emitGameEndedIfNeeded(room);
  }
}, 500);

function makeRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  do {
    code = Array.from({ length: 4 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
  } while (rooms.has(code));
  return code;
}

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => {
  console.log(`Premove Chess server listening on http://localhost:${port}`);
});
