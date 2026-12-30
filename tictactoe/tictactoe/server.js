/*
 * ============================================================================
 *  Adaptive Tic-Tac-Toe  -  README
 * ============================================================================
 *  FILES      package.json, server.js, index.html
 *
 *  RUN        1. Install Node.js 18 or newer
 *             2. npm install && npm start
 *             3. Open http://localhost:3000
 *
 *  FRIEND     "localhost" links only work on your own computer.
 *             - Same Wi-Fi: open http://<your-LAN-IP>:3000 and create the room
 *               there, so the copied link contains that IP.
 *             - Over the internet: deploy (below) and use the PUBLIC URL.
 *               The room link is built from the address in your browser bar.
 *
 *  RENDER     Push this folder to GitHub > New > Web Service > pick the repo.
 *             Runtime: Node. Build: npm install. Start: npm start.
 *
 *  RAILWAY    New Project > Deploy from GitHub repo (start command is
 *             detected) > Settings > Networking > Generate Domain.
 *
 *  NOTES      Both hosts set PORT for you, and WebSockets use wss:// on https.
 *             Rooms live in memory: run ONE instance. A restart clears rooms.
 * ============================================================================
 */

'use strict';

const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');

// ---------------------------------------------------------------- Config
const PORT = process.env.PORT || 3000;
const GRACE_MS = 30_000;            // reconnect window after a disconnect
const MAX_ROOMS = 2000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{5}$`);
const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];

// ---------------------------------------------------------------- HTTP
const app = express();
app.disable('x-powered-by');
// Serve only the page, never the whole folder (keeps server.js private).
app.get(['/', '/index.html'], (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));
const server = http.createServer(app);

// ---------------------------------------------------------------- Rooms
// code -> { code, board, turn, starter, winner, line, scores, seats:{X,O} }
// seat  -> { token, ws|null, timer|null, deadline, rematch }
const rooms = new Map();

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 5 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function resetBoard(room, starter) {
  Object.assign(room, { board: Array(9).fill(''), starter, turn: starter, winner: null, line: null });
  for (const seat of Object.values(room.seats)) if (seat) seat.rematch = false;
}

function createRoom() {
  const room = { code: makeCode(), seats: { X: null, O: null }, scores: { X: 0, O: 0, draws: 0 } };
  resetBoard(room, 'X');
  rooms.set(room.code, room);
  return room;
}

function send(ws, msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(room) {
  const info = seat => seat && {
    online: !!seat.ws,
    rematch: seat.rematch,
    graceMs: seat.ws ? 0 : Math.max(0, seat.deadline - Date.now()),
  };
  const msg = {
    type: 'state', code: room.code, board: room.board, turn: room.turn,
    winner: room.winner, line: room.line, scores: room.scores,
    players: { X: info(room.seats.X), O: info(room.seats.O) },
  };
  for (const seat of Object.values(room.seats)) if (seat) send(seat.ws, msg);
}

function attach(ws, room, mark) {
  const seat = room.seats[mark];
  clearTimeout(seat.timer);
  if (seat.ws && seat.ws !== ws) {           // same player opened elsewhere
    seat.ws.room = null;
    send(seat.ws, { type: 'replaced' });
    seat.ws.close();
  }
  seat.timer = null;
  seat.ws = ws;
  ws.room = room;
  ws.mark = mark;
  send(ws, { type: 'joined', code: room.code, mark, token: seat.token });
  broadcast(room);
}

function takeSeat(ws, room, mark) {
  room.seats[mark] = {
    token: crypto.randomBytes(16).toString('hex'),
    ws: null, timer: null, deadline: 0, rematch: false,
  };
  attach(ws, room, mark);
}

// Free a seat for good; delete the room once nobody is left.
function freeSeat(room, mark) {
  const seat = room.seats[mark];
  if (!seat) return;
  clearTimeout(seat.timer);
  room.seats[mark] = null;
  const other = room.seats[mark === 'X' ? 'O' : 'X'];
  if (!other) { rooms.delete(room.code); return; }
  room.scores = { X: 0, O: 0, draws: 0 };   // next opponent starts fresh
  resetBoard(room, 'X');
  send(other.ws, { type: 'opponent-left' });
  broadcast(room);
}

function leave(ws) {                         // deliberate exit, no grace period
  const { room, mark } = ws;
  ws.room = null;
  if (room && room.seats[mark]?.ws === ws) freeSeat(room, mark);
}

function disconnected(ws) {                  // dropped connection, hold the seat
  const { room, mark } = ws;
  const seat = room?.seats[mark];
  if (!seat || seat.ws !== ws) return;
  seat.ws = null;
  seat.rematch = false;
  seat.deadline = Date.now() + GRACE_MS;
  seat.timer = setTimeout(() => freeSeat(room, mark), GRACE_MS);
  broadcast(room);
}

// ---------------------------------------------------------------- Game rules
function findWin(board) {
  for (const line of LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return line;
  }
  return null;
}

function applyMove(room, mark, index) {
  room.board[index] = mark;
  const line = findWin(room.board);
  if (line) {
    room.winner = mark;
    room.line = line;
    room.scores[mark]++;
  } else if (room.board.every(Boolean)) {
    room.winner = 'draw';
    room.scores.draws++;
  } else {
    room.turn = mark === 'X' ? 'O' : 'X';
  }
}

// ---------------------------------------------------------------- Messages
// Every field from the client is checked before use.
const fail = (ws, reason, message) => send(ws, { type: 'error', reason, message });

const handlers = {
  create(ws) {
    if (rooms.size >= MAX_ROOMS) return fail(ws, 'busy', 'Server is full. Try again later.');
    leave(ws);
    takeSeat(ws, createRoom(), 'X');
  },

  join(ws, msg) {
    const code = typeof msg.code === 'string' ? msg.code.toUpperCase() : '';
    const room = CODE_RE.test(code) ? rooms.get(code) : null;
    if (!room) {
      if (++ws.badJoins > 10) ws.close();    // slow down code guessing
      return fail(ws, 'not-found', 'Room not found. Check the code.');
    }
    // Returning player? "takeover" lets the same tab replace its own stale socket.
    if (typeof msg.token === 'string') {
      for (const mark of ['X', 'O']) {
        const seat = room.seats[mark];
        if (seat && seat.token === msg.token && (!seat.ws || seat.ws === ws || msg.takeover === true)) {
          if (ws.room !== room) leave(ws);
          return attach(ws, room, mark);
        }
      }
    }
    if (ws.room === room) return broadcast(room);
    const mark = !room.seats.X ? 'X' : !room.seats.O ? 'O' : null;
    if (!mark) return fail(ws, 'full', 'That room already has two players.');
    leave(ws);
    takeSeat(ws, room, mark);
  },

  move(ws, msg) {
    const { room, mark } = ws;
    if (!room) return fail(ws, 'no-room', 'You are not in a room.');
    const i = msg.index;
    if (!room.seats.X?.ws || !room.seats.O?.ws) return fail(ws, 'waiting', 'Waiting for your opponent.');
    if (room.winner) return fail(ws, 'over', 'This game is over.');
    if (room.turn !== mark) return fail(ws, 'turn', 'It is not your turn.');
    if (!Number.isInteger(i) || i < 0 || i > 8 || room.board[i]) return fail(ws, 'move', 'Illegal move.');
    applyMove(room, mark, i);
    broadcast(room);
  },

  rematch(ws) {
    const { room, mark } = ws;
    if (!room || !room.winner) return;
    room.seats[mark].rematch = true;
    if (room.seats.X?.rematch && room.seats.O?.rematch) {
      resetBoard(room, room.starter === 'X' ? 'O' : 'X'); // alternate who starts
    }
    broadcast(room);
  },

  leave,
};

// ---------------------------------------------------------------- WebSocket
const wss = new WebSocketServer({ server, maxPayload: 1024 });

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.badJoins = 0;
  let count = 0, windowStart = Date.now();

  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});                  // 'close' follows and cleans up
  ws.on('close', () => disconnected(ws));

  ws.on('message', data => {
    const now = Date.now();
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    if (++count > 20) return;                // simple flood protection
    let msg;
    try { msg = JSON.parse(data); } catch { return fail(ws, 'bad', 'Invalid message.'); }
    if (msg && typeof msg.type === 'string' && Object.hasOwn(handlers, msg.type)) {
      handlers[msg.type](ws, msg);
    } else {
      fail(ws, 'bad', 'Unknown message.');
    }
  });
});

// Detect dead connections (phone asleep, Wi-Fi lost).
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 10_000);

server.listen(PORT, () => console.log(`Tic-Tac-Toe running at http://localhost:${PORT}`));
