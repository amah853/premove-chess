import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import http from "node:http";
import { AddressInfo } from "node:net";
import { Server } from "socket.io";
import { io as Client, Socket as ClientSocket } from "socket.io-client";
import { createRoomState, makePrivateState, resign, submitHiddenMove, type RoomState } from "../shared/game";
import type { Color, MoveInput } from "../shared/types";

describe("socket room contract", () => {
  let httpServer: http.Server;
  let io: Server;
  let url: string;
  let clients: ClientSocket[] = [];

  beforeEach(async () => {
    const app = express();
    httpServer = http.createServer(app);
    io = new Server(httpServer);
    installHandlers(io);
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const address = httpServer.address() as AddressInfo;
    url = `http://localhost:${address.port}`;
  });

  afterEach(async () => {
    clients.forEach((client) => client.disconnect());
    clients = [];
    io.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  it("creates and joins a two-player room", async () => {
    const white = connect(url);
    const black = connect(url);
    const created = await white.emitWithAck("room:create");
    expect(created.playerColor).toBe("white");
    const joined = await black.emitWithAck("room:join", { roomCode: created.roomCode });
    expect(joined.playerColor).toBe("black");
  });

  it("rejects a third player", async () => {
    const white = connect(url);
    const black = connect(url);
    const third = connect(url);
    const created = await white.emitWithAck("room:create");
    await black.emitWithAck("room:join", { roomCode: created.roomCode });
    const rejected = await third.emitWithAck("room:join", { roomCode: created.roomCode });
    expect(rejected.error).toBe("Room is full.");
  });

  it("enforces turns and supports resign", async () => {
    const white = connect(url);
    const black = connect(url);
    const created = await white.emitWithAck("room:create");
    await black.emitWithAck("room:join", { roomCode: created.roomCode });
    const wrongTurn = await black.emitWithAck("move:submit", { roomCode: created.roomCode, from: "e7", to: "e5" });
    expect(wrongTurn.error).toBe("It is not your turn.");

    const ended = new Promise((resolve) => black.on("game:ended", resolve));
    white.emit("game:resign", { roomCode: created.roomCode });
    expect(await ended).toEqual({ winner: "black", reason: "resign" });
  });

  function connect(target: string) {
    const socket = Client(target);
    clients.push(socket);
    return socket;
  }
});

function installHandlers(io: Server) {
  const rooms = new Map<string, RoomState>();
  const assignments = new Map<string, { roomCode: string; color: Color }>();

  io.on("connection", (socket) => {
    socket.on("room:create", (ack) => {
      const room = createRoomState("TST1", socket.id);
      rooms.set(room.roomCode, room);
      assignments.set(socket.id, { roomCode: room.roomCode, color: "white" });
      socket.join(room.roomCode);
      ack({ roomCode: room.roomCode, playerColor: "white", gameState: makePrivateState(room, "white") });
    });

    socket.on("room:join", ({ roomCode }, ack) => {
      const room = rooms.get(roomCode);
      if (!room) return ack({ error: "Room not found." });
      if (room.players.black) return ack({ error: "Room is full." });
      room.players.black = socket.id;
      assignments.set(socket.id, { roomCode, color: "black" });
      socket.join(roomCode);
      ack({ roomCode, playerColor: "black", gameState: makePrivateState(room, "black") });
      emitStates(io, room);
    });

    socket.on("move:submit", ({ roomCode, from, to, promotion }: { roomCode: string } & MoveInput, ack) => {
      const assignment = assignments.get(socket.id);
      const room = rooms.get(roomCode);
      if (!assignment || !room) return ack({ error: "You are not in that room." });
      const result = submitHiddenMove(room, assignment.color, { from, to, promotion });
      if (!result.ok) return ack({ error: result.error });
      ack({ ok: true });
      emitStates(io, room);
    });

    socket.on("game:resign", ({ roomCode }) => {
      const assignment = assignments.get(socket.id);
      const room = rooms.get(roomCode);
      if (!assignment || !room) return;
      resign(room, assignment.color);
      emitStates(io, room);
      io.to(roomCode).emit("game:ended", { winner: room.winner, reason: room.endReason });
    });
  });
}

function emitStates(io: Server, room: RoomState) {
  for (const color of ["white", "black"] as const) {
    const socketId = room.players[color];
    if (socketId) io.to(socketId).emit("game:state", makePrivateState(room, color));
  }
}
