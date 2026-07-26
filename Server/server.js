import express from 'express';
import http from 'http';
import { Server } from "socket.io";
import cors from 'cors';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);

const io = new Server(server, {
    cors: {
        origin: "http://localhost:5173",
        methods: ["GET", "POST"],
        credentials: true
    },
    allowEIO3: true,
    transports: ['polling', 'websocket']
});

// Data structures
const roomUsers = {};
const socketUserMap = {};
const activeConferences = new Map();       // roomId -> boolean
const endingConferences = new Set();       // prevent duplicate end events

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        rooms: Object.keys(roomUsers).length,
        users: Object.keys(socketUserMap).length
    });
});

// Language mapping for Piston API
const languageMapping = {
    'javascript': { language: 'javascript', version: '18.15.0' },
    'python': { language: 'python', version: '3.10.0' },
    'c': { language: 'c', version: '10.2.0' },
    'cpp': { language: 'cpp', version: '10.2.0' }
};

// Execute code using Piston API
app.post('/run', async (req, res) => {
    const { code, language = 'javascript' } = req.body;
    if (!code) return res.json({ output: "No code provided" });

    const langConfig = languageMapping[language];
    if (!langConfig) return res.json({ output: `Language ${language} not supported` });

    try {
        const response = await fetch('https://emkc.org/api/v2/piston/execute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                language: langConfig.language,
                version: langConfig.version,
                files: [{ content: code }],
                stdin: ""
            })
        });
        const result = await response.json();
        let output = "";
        if (result.run) output = result.run.stdout || result.run.stderr || "Code executed successfully (no output)";
        else if (result.message) output = result.message;
        else output = "Execution completed";
        res.json({ output });
    } catch (err) {
        console.error("Piston API error:", err);
        res.json({ output: `Execution error: ${err.message}. Please try again.` });
    }
});

// Socket.IO events
io.on('connection', (socket) => {
    console.log("✅ Client connected:", socket.id);

    // ---------- ROOM MANAGEMENT ----------
    socket.on('join-room', ({ roomId, username }) => {
        if (!roomId || !username) return;

        socket.join(roomId);
        socketUserMap[socket.id] = { roomId, username };

        if (!roomUsers[roomId]) roomUsers[roomId] = [];
        const userExists = roomUsers[roomId].some(u => u.username === username);
        if (!userExists) roomUsers[roomId].push({ username, socketId: socket.id });

        const usersWithSockets = roomUsers[roomId].map(user => ({
            username: user.username,
            socketId: user.socketId
        }));
        io.in(roomId).emit('user-list-full', usersWithSockets);
        io.in(roomId).emit('user-list', roomUsers[roomId].map(u => u.username));
        socket.to(roomId).emit('user-joined', username);

        // If a conference is active in this room, notify the new user
        if (activeConferences.has(roomId)) {
            socket.emit('conference:active', { active: true });
        }
        console.log(`${username} joined ${roomId}`);
    });

    socket.on('get-room-users', ({ roomId }) => {
        if (roomUsers[roomId]) {
            const usersWithSockets = roomUsers[roomId].map(user => ({
                username: user.username,
                socketId: user.socketId
            }));
            socket.emit('room-users-list', usersWithSockets);
        } else {
            socket.emit('room-users-list', []);
        }
    });

    socket.on('leave-room', ({ roomId, username }) => {
        if (roomUsers[roomId]) {
            roomUsers[roomId] = roomUsers[roomId].filter(u => u.username !== username);
            const usersWithSockets = roomUsers[roomId].map(user => ({
                username: user.username,
                socketId: user.socketId
            }));
            io.in(roomId).emit('user-list-full', usersWithSockets);
            io.in(roomId).emit('user-list', roomUsers[roomId].map(u => u.username));
            socket.to(roomId).emit('user-left', username);
        }
        socket.leave(roomId);
        delete socketUserMap[socket.id];
    });

    // ---------- CODE EDITOR SYNC ----------
    socket.on('code-change', ({ roomId, code }) => {
        if (!roomId || !socketUserMap[socket.id]) return;
        socket.to(roomId).emit('code-change', code);
    });
    socket.on('language-change', ({ roomId, language }) => {
        if (!roomId || !socketUserMap[socket.id]) return;
        socket.to(roomId).emit('language-change', language);
    });

    // ---------- CHAT ----------
    socket.on('chat-message', ({ roomId, user, text, time }) => {
        io.in(roomId).emit('chat-message', { user, text, time });
    });
    socket.on('typing', ({ roomId, username }) => {
        socket.to(roomId).emit('typing', { username });
    });
    socket.on('stop-typing', ({ roomId, username }) => {
        socket.to(roomId).emit('stop-typing', { username });
    });

    // ---------- 1:1 CALL (legacy, optional) ----------
    socket.on('call:invite', ({ roomId, targetUsername, callerUsername, callerSocketId }) => {
        const targetUser = roomUsers[roomId]?.find(u => u.username === targetUsername);
        if (targetUser) {
            io.to(targetUser.socketId).emit('call:incoming', { fromUsername: callerUsername, fromSocketId: socket.id, roomId });
        } else {
            socket.emit('call:error', { message: 'User not found' });
        }
    });
    socket.on('call:accept', ({ roomId, targetSocketId, callerUsername }) => {
        io.to(targetSocketId).emit('call:accepted', { fromSocketId: socket.id, fromUsername: callerUsername });
    });
    socket.on('call:reject', ({ roomId, targetSocketId }) => {
        io.to(targetSocketId).emit('call:rejected', { fromSocketId: socket.id });
    });
    socket.on('call:hangup', ({ roomId, targetSocketId }) => {
        io.to(targetSocketId).emit('call:ended', { fromSocketId: socket.id });
    });

    // ---------- GROUP CONFERENCE ----------
    socket.on('conference:check', ({ roomId }) => {
        const active = activeConferences.has(roomId);
        socket.emit('conference:active', { active });
    });

    socket.on('conference:invite', ({ roomId, fromUsername }) => {
        if (!activeConferences.has(roomId)) {
            activeConferences.set(roomId, true);
            io.in(roomId).emit('conference:active', { active: true });
        }
        socket.to(roomId).emit('conference:invite', { fromUsername });
        console.log(`📢 Conference invite from ${fromUsername} in room ${roomId}`);
    });

    socket.on('conference:join', ({ roomId, fromSocketId, fromUsername }) => {
        socket.to(roomId).emit('conference:join', { fromSocketId, fromUsername });
        console.log(`👤 ${fromUsername} joined conference`);
    });

    socket.on('conference:end', ({ roomId }) => {
        if (endingConferences.has(roomId)) return;
        endingConferences.add(roomId);
        activeConferences.delete(roomId);
        socket.to(roomId).emit('conference:end');
        io.in(roomId).emit('conference:active', { active: false });
        setTimeout(() => endingConferences.delete(roomId), 1000);
        console.log(`🔴 Conference ended in room ${roomId}`);
    });

    socket.on('conference:leave', ({ roomId }) => {
        socket.to(roomId).emit('conference:participant-left', { socketId: socket.id });
        console.log(`🚪 Participant ${socket.id} left conference`);
    });

    // ---------- WEBRTC SIGNALING ----------
    socket.on('webrtc:offer', ({ targetSocketId, offer }) => {
        io.to(targetSocketId).emit('webrtc:offer', { fromSocketId: socket.id, offer });
    });
    socket.on('webrtc:answer', ({ targetSocketId, answer }) => {
        io.to(targetSocketId).emit('webrtc:answer', { fromSocketId: socket.id, answer });
    });
    socket.on('webrtc:candidate', ({ targetSocketId, candidate }) => {
        io.to(targetSocketId).emit('webrtc:candidate', { fromSocketId: socket.id, candidate });
    });

    // ---------- DISCONNECT ----------
    socket.on('disconnect', () => {
        const user = socketUserMap[socket.id];
        if (user) {
            const { roomId, username } = user;
            if (roomUsers[roomId]) {
                roomUsers[roomId] = roomUsers[roomId].filter(u => u.socketId !== socket.id);
                const usersWithSockets = roomUsers[roomId].map(user => ({
                    username: user.username,
                    socketId: user.socketId
                }));
                io.in(roomId).emit('user-list-full', usersWithSockets);
                io.in(roomId).emit('user-list', roomUsers[roomId].map(u => u.username));
                socket.to(roomId).emit('user-left', username);
            }
            // Notify conference participants
            socket.to(roomId).emit('conference:participant-left', { socketId: socket.id });
        }
        delete socketUserMap[socket.id];
        console.log("❌ Client disconnected:", socket.id);
    });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, 'localhost', () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📍 Health check: http://localhost:${PORT}/health`);
});