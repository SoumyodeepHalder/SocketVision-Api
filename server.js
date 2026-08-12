import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import dotenv from 'dotenv';

import dns from 'node:dns/promises';
dns.setServers(['1.1.1.1', '8.8.8.8']);


dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Enable cross-origin resource sharing for the React frontend
app.use(cors({
    origin: '*',
    methods: ['GET', 'POST']
}));

app.use(express.json());

// Basic health check route
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'healthy', timestamp: new Date() });
});

const httpServer = createServer(app);

// Initialize Socket.io signaling server with CORS configurations
const io = new Server(httpServer, {
    cors: {
        origin: '*',
        methods: ['GET', 'POST']
    }
});

// Object store to track rooms and active peer connections inside them
// Structure: { roomId: [ { id: socketId }, ... ] }
const rooms = {};
// Append this directly to the bottom of your existing server.js file

io.on('connection', (socket) => {
    console.log(`Peer connected: ${socket.id}`);

    // Event: User requests to join or create a session room
    socket.on('join-room', ({ roomId }) => {
        if (!rooms[roomId]) {
            rooms[roomId] = [];
        }

        const currentRoomUsers = rooms[roomId];

        // MeetSphere is a 1-to-1 video platform based on your UI layout
        if (currentRoomUsers.length >= 2) {
            socket.emit('room-full', { message: 'This room is currently at maximum capacity.' });
            return;
        }

        // Register user to the tracking cluster
        currentRoomUsers.push(socket.id);
        socket.join(roomId);

        console.log(`User ${socket.id} joined room: ${roomId}. Current capacity: ${currentRoomUsers.length}/2`);

        // If another peer is already waiting in the room, notify them to trigger WebRTC initiation
        if (currentRoomUsers.length === 2) {
            const otherPeerId = currentRoomUsers.find(id => id !== socket.id);
            // Let the existing peer know that a new peer has joined and ready to receive an offer
            io.to(otherPeerId).emit('peer-joined', { peerId: socket.id });
        }
    });

    // Event: Relay the Session Description Protocol (SDP) Offer from initiator to target peer
    socket.on('send-offer', ({ targetPeerId, sdpOffer }) => {
        io.to(targetPeerId).emit('receive-offer', {
            senderId: socket.id,
            sdpOffer: sdpOffer
        });
    });

    // Event: Relay the SDP Answer back to the initiator peer
    socket.on('send-answer', ({ targetPeerId, sdpAnswer }) => {
        io.to(targetPeerId).emit('receive-answer', {
            senderId: socket.id,
            sdpAnswer: sdpAnswer
        });
    });

    // Event: Route Interactive Connectivity Establishment (ICE) candidates to enable direct P2P link
    socket.on('send-ice-candidate', ({ targetPeerId, candidate }) => {
        io.to(targetPeerId).emit('receive-ice-candidate', {
            senderId: socket.id,
            candidate: candidate
        });
    });

    // Event: Clean up session registration metadata upon sudden socket dropouts or close events
    socket.on('disconnect', () => {
        console.log(`Peer disconnected: ${socket.id}`);

        // Find rooms containing the disconnected client ID
        Object.keys(rooms).forEach((roomId) => {
            const index = rooms[roomId].indexOf(socket.id);
            if (index !== -1) {
                // Remove the user signature from room array memory tracking
                rooms[roomId].splice(index, 1);

                // Notify the remaining room participant to reset their WebRTC connection engine locally
                socket.to(roomId).emit('peer-left', { peerId: socket.id });

                // Clean memory allocation if room object turns empty
                if (rooms[roomId].length === 0) {
                    delete rooms[roomId];
                }
            }
        });
    });
});

// Initialize network thread interface binding
httpServer.listen(PORT, () => {
    console.log(`MeetSphere Signaling Infrastructure operational at http://localhost:${PORT}`);
});
