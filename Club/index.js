const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const rooms = {};

app.use(express.static('public'));

app.get('/', (req, res) => {
    res.sendFile(__dirname + '/public/index.html');
});

io.on('connection', (socket) => {
    console.log('New user connected:', socket.id);

    socket.on('joinRoom', (data) => {
        const roomName = data.room;
        const userName = data.user || `User_${socket.id.substring(0, 5)}`;

        socket.join(roomName);

        if (!rooms[roomName]) {
            rooms[roomName] = {
                participants: [],
                speakers: []
            };
        }

        // إضافة المستخدم إلى الغرفة
        const participant = {
            id: socket.id,
            name: userName,
            isSpeaker: false,
            isMuted: true
        };

        rooms[roomName].participants.push(participant);

        // إعلام المستخدم بالانضمام الناجح
        socket.emit('roomJoined', {
            room: roomName,
            participants: rooms[roomName].participants
        });

        // إعلام الآخرين بمستخدم جديد
        socket.to(roomName).emit('newParticipant', participant);

        // تحديث عدد الأعضاء للجميع
        updateRoomMembers(roomName);
    });

    socket.on('offer', (data) => {
        io.to(data.to).emit('offer', {
            from: socket.id,
            offer: data.offer
        });
    });

    socket.on('answer', (data) => {
        io.to(data.to).emit('answer', {
            from: socket.id,
            answer: data.answer
        });
    });

    socket.on('iceCandidate', (data) => {
        io.to(data.to).emit('iceCandidate', {
            from: socket.id,
            candidate: data.candidate
        });
    });

    socket.on('micStatus', (data) => {
        const room = rooms[data.room];
        if (room) {
            const participant = room.participants.find(p => p.id === socket.id);
            if (participant) {
                participant.isMuted = data.isMuted;
                participant.isSpeaker = !data.isMuted;

                // إرسال تحديث الحالة للجميع
                io.to(data.room).emit('participantUpdated', participant);
            }
        }
    });

    socket.on('speakingStatus', (data) => {
        io.to(data.room).emit('participantSpeaking', {
            userId: socket.id,
            isSpeaking: data.isSpeaking
        });
    });

    socket.on('leaveRoom', (data) => {
        const roomName = data.room;
        leaveRoom(socket, roomName);
    });

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);

        // البحث عن الغرفة التي كان فيها المستخدم وإزالته
        for (const roomName in rooms) {
            const participantIndex = rooms[roomName].participants.findIndex(p => p.id === socket.id);
            if (participantIndex !== -1) {
                leaveRoom(socket, roomName);
                break;
            }
        }
    });

    socket.on('error', (error) => {
        console.error('Socket error:', error);
    });
});

function leaveRoom(socket, roomName) {
    if (rooms[roomName]) {
        // إزالة المستخدم من الغرفة
        rooms[roomName].participants = rooms[roomName].participants.filter(p => p.id !== socket.id);

        if (rooms[roomName].participants.length === 0) {
            // حذف الغرفة إذا أصبحت فارغة
            delete rooms[roomName];
        } else {
            // إعلام الآخرين بمغادرة المستخدم
            io.to(roomName).emit('participantLeft', socket.id);
            updateRoomMembers(roomName);
        }

        socket.leave(roomName);
    }
}

function updateRoomMembers(roomName) {
    io.to(roomName).emit('roomMembersUpdated', {
        participants: rooms[roomName].participants,
        count: rooms[roomName].participants.length
    });
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});