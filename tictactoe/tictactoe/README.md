# Adaptive Tic-Tac-Toe

A simple, responsive Tic-Tac-Toe game for the browser with three play modes:

- **Player vs Player** - two players on the same device
- **Player vs Bot** - easy, adaptive, or unbeatable difficulty
- **Play with a Friend** - real-time rooms using a 5-character code

## Run locally

Requirements: Node.js 18 or newer.

```powershell
cd C:\Users\racha\Downloads\tictactoe\tictactoe
npm install
npm start
```

Open **http://localhost:3000** in your browser.

## Features

- Light and dark themes
- Keyboard support with arrow keys and number keys 1-9
- Persistent adaptive bot memory
- Online rooms with reconnection support
- Responsive layout for desktop and mobile

## How to play

Choose a game mode, then take turns placing X or O. The first player to connect three marks in a row, column, or diagonal wins.

For an online game:

1. Select **Play with a Friend**
2. Choose **Create Room**
3. Share the room code or link
4. Use **Join Room** in a second browser

Localhost links work only on the computer running the app. For play on another device over Wi-Fi, open `http://<your-LAN-IP>:3000` and share that link instead.
