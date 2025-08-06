// المتغيرات العامة
let socket;
let localStream;
let peerConnections = {};
let currentRoom = '';
let currentUser = '';
let isMicMuted = true;
let recognition;
let isVoiceCommandActive = false;

// عناصر DOM
const welcomeScreen = document.getElementById('welcomeScreen');
const roomScreen = document.getElementById('roomScreen');
const roomNameInput = document.getElementById('roomName');
const userNameInput = document.getElementById('userName');
const joinButton = document.getElementById('joinButton');
const micButton = document.getElementById('micButton');
const leaveButton = document.getElementById('leaveButton');
const backButton = document.getElementById('backButton');
const roomNameDisplay = document.getElementById('roomNameDisplay');
const membersCount = document.getElementById('membersCount');
const voiceCommandBtn = document.getElementById('voiceCommandBtn');
const voiceCommandAlert = document.getElementById('voiceCommandAlert');
const speakersList = document.getElementById('speakersList');
const listenersList = document.getElementById('listenersList');

// تهيئة التطبيق
async function init() {
    // استعداد الأزرار
    joinButton.addEventListener('click', joinRoom);
    micButton.addEventListener('click', toggleMic);
    leaveButton.addEventListener('click', leaveRoom);
    backButton.addEventListener('click', leaveRoom);
    voiceCommandBtn.addEventListener('click', toggleVoiceCommands);

    // إنشاء اسم مستخدم عشوائي إذا لم يتم إدخاله
    currentUser = `مستخدم_${Math.floor(Math.random() * 1000)}`;

    // محاولة الحصول على إذن الميكروفون مسبقًا
    try {
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const audioTracks = localStream.getAudioTracks();
        audioTracks[0].enabled = false; // كتم الميكروفون ابتداءً
        updateMicButton();
    } catch (error) {
        console.error('Error accessing microphone:', error);
        showError('تعذر الوصول إلى الميكروفون. يرجى التأكد من منح الإذن.');
    }
}

// الانضمام إلى الغرفة
async function joinRoom() {
    const roomName = roomNameInput.value.trim();
    if (!roomName) {
        showError('الرجاء إدخال اسم الغرفة');
        return;
    }

    if (userNameInput.value.trim()) {
        currentUser = userNameInput.value.trim();
    }

    currentRoom = roomName;
    roomNameDisplay.textContent = roomName;

    // الاتصال بخادم Socket.IO
    socket = io();

    socket.on('connect', () => {
        console.log('Connected to server with ID:', socket.id);

        // إرسال طلب الانضمام إلى الغرفة
        socket.emit('joinRoom', { 
            room: roomName,
            user: currentUser
        });
    });

    // استقبال الأحداث المختلفة
    socket.on('roomJoined', (data) => {
        console.log('Joined room:', data.room);
        welcomeScreen.style.display = 'none';
        roomScreen.style.display = 'flex';
        updateRoomMembers(data.participants);
    });

    socket.on('newParticipant', (participant) => {
        console.log('New participant:', participant);
        addParticipant(participant);
        createPeerConnection(participant.id);
    });

    socket.on('participantLeft', (participantId) => {
        console.log('Participant left:', participantId);
        removeParticipant(participantId);
        if (peerConnections[participantId]) {
            peerConnections[participantId].close();
            delete peerConnections[participantId];
        }
    });

    socket.on('offer', async (data) => {
        console.log('Received offer from:', data.from);
        const pc = new RTCPeerConnection();
        peerConnections[data.from] = pc;

        pc.onicecandidate = (event) => {
            if (event.candidate) {
                socket.emit('iceCandidate', {
                    to: data.from,
                    candidate: event.candidate
                });
            }
        };

        pc.ontrack = (event) => {
            console.log('Received track from:', data.from);
            updateParticipantStatus(data.from, true);
        };

        // إضافة مسار الصوت المحلي إذا كان متاحًا
        if (localStream) {
            localStream.getTracks().forEach(track => {
                pc.addTrack(track, localStream);
            });
        }

        await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        socket.emit('answer', {
            to: data.from,
            answer: answer
        });
    });

    socket.on('answer', async (data) => {
        console.log('Received answer from:', data.from);
        const pc = peerConnections[data.from];
        if (pc) {
            await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
        }
    });

    socket.on('iceCandidate', async (data) => {
        console.log('Received ICE candidate from:', data.from);
        const pc = peerConnections[data.from];
        if (pc) {
            try {
                await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
            } catch (error) {
                console.error('Error adding ICE candidate:', error);
            }
        }
    });

    socket.on('participantSpeaking', (data) => {
        updateSpeakingStatus(data.userId, data.isSpeaking);
    });

    socket.on('error', (error) => {
        showError(error.message);
    });
}

// إنشاء اتصال WebRTC مع مستخدم جديد
function createPeerConnection(participantId) {
    const pc = new RTCPeerConnection();
    peerConnections[participantId] = pc;

    pc.onicecandidate = (event) => {
        if (event.candidate) {
            socket.emit('iceCandidate', {
                to: participantId,
                candidate: event.candidate
            });
        }
    };

    pc.ontrack = (event) => {
        console.log('Received track from:', participantId);
        updateParticipantStatus(participantId, true);
    };

    // إضافة مسار الصوت المحلي إذا كان متاحًا
    if (localStream) {
        localStream.getTracks().forEach(track => {
            pc.addTrack(track, localStream);
        });
    }

    // إنشاء عرض وإرساله
    pc.createOffer()
        .then(offer => pc.setLocalDescription(offer))
        .then(() => {
            socket.emit('offer', {
                to: participantId,
                offer: pc.localDescription
            });
        })
        .catch(error => console.error('Error creating offer:', error));
}

// تبديل حالة الميكروفون
function toggleMic() {
    if (!localStream) return;

    const audioTracks = localStream.getAudioTracks();
    if (audioTracks.length > 0) {
        isMicMuted = !audioTracks[0].enabled;
        audioTracks[0].enabled = !isMicMuted;
        updateMicButton();

        // إرسال حالة الميكروفون للخادم
        if (socket) {
            socket.emit('micStatus', {
                isMuted: isMicMuted,
                room: currentRoom
            });
        }

        // اكتشاف الكلام إذا كان الميكروفون نشطًا
        if (!isMicMuted) {
            detectSpeaking();
        }
    }
}

// تحديث زر الميكروفون
function updateMicButton() {
    if (isMicMuted) {
        micButton.classList.remove('active');
        micButton.classList.add('muted');
        micButton.innerHTML = '<i class="fas fa-microphone-slash"></i><span>تفعيل المايك</span>';
    } else {
        micButton.classList.add('active');
        micButton.classList.remove('muted');
        micButton.innerHTML = '<i class="fas fa-microphone"></i><span>إيقاف المايك</span>';
    }
}

// مغادرة الغرفة
function leaveRoom() {
    if (socket) {
        socket.emit('leaveRoom', { room: currentRoom });
        socket.disconnect();
    }

    // إيقاف جميع مسارات الصوت
    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
    }

    // إغلاق جميع اتصالات WebRTC
    Object.values(peerConnections).forEach(pc => pc.close());

    // إعادة تعيين المتغيرات
    peerConnections = {};
    currentRoom = '';

    // العودة إلى شاشة الترحيب
    welcomeScreen.style.display = 'flex';
    roomScreen.style.display = 'none';
}

// تحديث قائمة أعضاء الغرفة
function updateRoomMembers(participants) {
    speakersList.innerHTML = '';
    listenersList.innerHTML = '';

    participants.forEach(participant => {
        addParticipant(participant);
    });

    membersCount.textContent = participants.length;
}

function addParticipant(participant) {
    const participantElement = document.createElement('div');
    participantElement.className = 'user-card';
    participantElement.id = `participant-${participant.id}`;

    // إنشاء الصورة الرمزية بناءً على الاسم
    const avatarText = participant.name.charAt(0).toUpperCase();
    const randomColor = getRandomColor();

    participantElement.innerHTML = `
        <div class="user-avatar" style="background-color: ${randomColor}">${avatarText}</div>
        <span class="user-name">${participant.name}</span>
        <div class="user-status"></div>
    `;

    if (participant.isSpeaker) {
        speakersList.appendChild(participantElement);
    } else {
        listenersList.appendChild(participantElement);
    }
}

function removeParticipant(participantId) {
    const element = document.getElementById(`participant-${participantId}`);
    if (element) {
        element.remove();
    }

    // تحديث عدد الأعضاء
    const members = document.querySelectorAll('.user-card');
    membersCount.textContent = members.length;
}

function updateParticipantStatus(participantId, isSpeaking) {
    const element = document.getElementById(`participant-${participantId}`);
    if (element) {
        if (isSpeaking) {
            element.classList.add('speaking');
        } else {
            element.classList.remove('speaking');
        }
    }
}

// اكتشاف الكلام
function detectSpeaking() {
    if (!localStream || isMicMuted) return;

    const audioContext = new AudioContext();
    const analyser = audioContext.createAnalyser();
    const microphone = audioContext.createMediaStreamSource(localStream);
    microphone.connect(analyser);

    analyser.fftSize = 512;
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    let isCurrentlySpeaking = false;
    let silenceStart = 0;

    function checkSpeaking() {
        analyser.getByteFrequencyData(dataArray);

        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
            sum += dataArray[i];
        }

        const average = sum / bufferLength;
        const SPEAKING_THRESHOLD = 30;
        const SILENCE_DURATION = 1000; // 1 second

        if (average > SPEAKING_THRESHOLD) {
            if (!isCurrentlySpeaking) {
                isCurrentlySpeaking = true;
                if (socket) {
                    socket.emit('speakingStatus', {
                        isSpeaking: true,
                        room: currentRoom
                    });
                }
            }
            silenceStart = 0;
        } else {
            if (isCurrentlySpeaking) {
                if (silenceStart === 0) {
                    silenceStart = Date.now();
                } else if (Date.now() - silenceStart > SILENCE_DURATION) {
                    isCurrentlySpeaking = false;
                    if (socket) {
                        socket.emit('speakingStatus', {
                            isSpeaking: false,
                            room: currentRoom
                        });
                    }
                }
            }
        }

        if (!isMicMuted) {
            requestAnimationFrame(checkSpeaking);
        }
    }

    checkSpeaking();
}

// الأوامر الصوتية
function toggleVoiceCommands() {
    if (isVoiceCommandActive) {
        stopVoiceCommands();
        voiceCommandAlert.style.display = 'none';
        voiceCommandBtn.innerHTML = '<i class="fas fa-microphone"></i><span>الأوامر الصوتية</span>';
    } else {
        startVoiceCommands();
        voiceCommandAlert.style.display = 'flex';
        voiceCommandBtn.innerHTML = '<i class="fas fa-microphone-slash"></i><span>إيقاف الأوامر</span>';
    }
    isVoiceCommandActive = !isVoiceCommandActive;
}

function startVoiceCommands() {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
        showError('المتصفح لا يدعم التعرف على الصوت');
        return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    recognition = new SpeechRecognition();
    recognition.lang = 'ar-SA';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
        console.log('Voice recognition started');
    };

    recognition.onresult = (event) => {
        const command = event.results[0][0].transcript.toLowerCase();
        console.log('Command:', command);

        if (command.includes('شغل المايك') || command.includes('افتح المايك')) {
            if (isMicMuted) toggleMic();
        } else if (command.includes('اكتم المايك') || command.includes('اسكر المايك')) {
            if (!isMicMuted) toggleMic();
        } else if (command.includes('اطلع من الغرفة') || command.includes('اخرج من الغرفة')) {
            leaveRoom();
        } else if (command.includes('افتح الصوت')) {
            // تنفيذ فتح صوت الآخرين
            document.querySelectorAll('audio').forEach(audio => {
                audio.volume = 1.0;
            });
        } else if (command.includes('كتم الصوت')) {
            // تنفيذ كتم صوت الآخرين
            document.querySelectorAll('audio').forEach(audio => {
                audio.volume = 0.0;
            });
        }
    };

    recognition.onerror = (event) => {
        console.error('Voice recognition error:', event.error);
    };

    recognition.onend = () => {
        if (isVoiceCommandActive) {
            recognition.start();
        }
    };

    recognition.start();
}

function stopVoiceCommands() {
    if (recognition) {
        recognition.stop();
    }
}

// وظائف مساعدة
function getRandomColor() {
    const colors = ['#6c5ce7', '#00b894', '#0984e3', '#e17055', '#d63031', '#fdcb6e'];
    return colors[Math.floor(Math.random() * colors.length)];
}

function showError(message) {
    alert(message);
}

// تهيئة التطبيق عند تحميل الصفحة
window.onload = init;