import { useState, useEffect, useRef } from 'react';

export default function ChatPanel({ socket, roomId, username }) {
    // ---------- CHAT STATE ----------
    const [messages, setMessages] = useState([]);
    const [message, setMessage] = useState('');
    const [typingUser, setTypingUser] = useState('');
    const typingTimeoutRef = useRef(null);
    const messagesEndRef = useRef(null);

    // ---------- CALL STATE ----------
    const [inCall, setInCall] = useState(false);
    const [isMuted, setIsMuted] = useState(false);
    const [invitation, setInvitation] = useState(null);
    const [participantCount, setParticipantCount] = useState(0);
    const [users, setUsers] = useState([]);
    const [debugLog, setDebugLog] = useState('Ready');

    // ---------- WEBRTC REFS ----------
    const peerConnections = useRef(new Map());
    const remoteAudios = useRef(new Map());
    const localStream = useRef(null);
    const connecting = useRef(new Set());
    const autoJoined = useRef(false);
    const isEnding = useRef(false);
    const lastFalseEvent = useRef(0);
    const audioUnlocked = useRef(false);   // <-- NEW

    const addLog = (msg) => {
        console.log('[Call]', msg);
        setDebugLog(msg);
        setTimeout(() => setDebugLog('Ready'), 3000);
    };

    // ---------- CHAT HANDLERS ----------
    useEffect(() => {
        if (!socket) return;
        const handleMessage = (msg) => setMessages(prev => [...prev, { ...msg, id: Date.now() + Math.random() }]);
        const handleTyping = ({ username: user }) => { if (user !== username) setTypingUser(user); };
        const handleStopTyping = () => setTypingUser('');
        const handleUserJoined = (user) => {
            setMessages(prev => [...prev, {
                user: 'System',
                text: `${user} joined the room`,
                time: new Date().toLocaleTimeString(),
                isSystem: true,
                id: Date.now() + Math.random()
            }]);
        };
        const handleUserLeft = (user) => {
            setMessages(prev => [...prev, {
                user: 'System',
                text: `${user} left the room`,
                time: new Date().toLocaleTimeString(),
                isSystem: true,
                id: Date.now() + Math.random()
            }]);
        };
        socket.on('chat-message', handleMessage);
        socket.on('typing', handleTyping);
        socket.on('stop-typing', handleStopTyping);
        socket.on('user-joined', handleUserJoined);
        socket.on('user-left', handleUserLeft);
        return () => {
            socket.off('chat-message', handleMessage);
            socket.off('typing', handleTyping);
            socket.off('stop-typing', handleStopTyping);
            socket.off('user-joined', handleUserJoined);
            socket.off('user-left', handleUserLeft);
        };
    }, [socket, username]);

    // ---------- CALL SIGNALING ----------
    useEffect(() => {
        if (!socket) return;

        socket.on('user-list-full', (userList) => {
            const otherUsers = userList.filter(u => u.username !== username);
            setUsers(otherUsers);
        });
        socket.emit('get-room-users', { roomId });

        socket.on('conference:active', ({ active }) => {
            if (!active) {
                const now = Date.now();
                if (now - lastFalseEvent.current < 1000) return;
                lastFalseEvent.current = now;
                if (inCall) endCall();
                return;
            }
            if (!inCall && !localStream.current && !autoJoined.current) {
                addLog('Auto-joining active conference');
                autoJoined.current = true;
                setTimeout(() => joinConference(), 500);
            }
        });
        socket.emit('conference:check', { roomId });

        socket.on('conference:invite', ({ fromUsername }) => {
            if (!inCall && !autoJoined.current) setInvitation({ fromUsername });
        });
        socket.on('conference:join', ({ fromSocketId, fromUsername }) => {
            if (inCall && localStream.current && !peerConnections.current.has(fromSocketId)) {
                createPeerConnection(fromSocketId, true);
            }
        });
        socket.on('conference:end', () => endCall());
        socket.on('conference:participant-left', ({ socketId }) => {
            removePeerConnection(socketId);
            setParticipantCount(peerConnections.current.size);
        });

        socket.on('webrtc:offer', async ({ fromSocketId, offer }) => handleOffer(fromSocketId, offer));
        socket.on('webrtc:answer', async ({ fromSocketId, answer }) => {
            const pc = peerConnections.current.get(fromSocketId);
            if (pc && pc.signalingState !== 'closed') {
                await pc.setRemoteDescription(new RTCSessionDescription(answer));
            }
        });
        socket.on('webrtc:candidate', async ({ fromSocketId, candidate }) => {
            const pc = peerConnections.current.get(fromSocketId);
            if (pc && pc.remoteDescription) {
                await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(console.error);
            }
        });

        return () => {
            socket.off('user-list-full');
            socket.off('conference:active');
            socket.off('conference:invite');
            socket.off('conference:join');
            socket.off('conference:end');
            socket.off('conference:participant-left');
            socket.off('webrtc:offer');
            socket.off('webrtc:answer');
            socket.off('webrtc:candidate');
            if (inCall) endCall();
        };
    }, [socket, roomId, username, inCall]);

    // ---------- WEBRTC HELPERS ----------
    const removePeerConnection = (socketId) => {
        const pc = peerConnections.current.get(socketId);
        if (pc) {
            pc.close();
            peerConnections.current.delete(socketId);
        }
        const audio = remoteAudios.current.get(socketId);
        if (audio) {
            audio.pause();
            audio.srcObject = null;
            remoteAudios.current.delete(socketId);
        }
        connecting.current.delete(socketId);
    };

    const createPeerConnection = async (targetSocketId, isInitiator) => {
        if (!localStream.current || peerConnections.current.has(targetSocketId) || connecting.current.has(targetSocketId)) return null;
        connecting.current.add(targetSocketId);
        addLog(`Creating PC to ${targetSocketId}, initiator=${isInitiator}`);

        const pc = new RTCPeerConnection({
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
                { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' }
            ]
        });

        localStream.current.getTracks().forEach(track => pc.addTrack(track, localStream.current));

        const audioEl = new Audio();
        audioEl.autoplay = true;
        remoteAudios.current.set(targetSocketId, audioEl);

        pc.ontrack = (event) => {
            addLog(`Receiving audio from ${targetSocketId}`);
            audioEl.srcObject = event.streams[0];
            // FIX: attempt to play with global unlock if blocked
            audioEl.play().catch(e => {
                addLog(`Audio play blocked: ${e.message} – click anywhere to enable`);
                if (!audioUnlocked.current) {
                    audioUnlocked.current = true;
                    const unlock = () => {
                        for (let [_, a] of remoteAudios.current) a.play().catch(console.error);
                        document.removeEventListener('click', unlock);
                    };
                    document.addEventListener('click', unlock);
                }
            });
        };

        pc.onicecandidate = (event) => {
            if (event.candidate) socket.emit('webrtc:candidate', { targetSocketId, candidate: event.candidate });
        };
        pc.oniceconnectionstatechange = () => {
            addLog(`ICE for ${targetSocketId}: ${pc.iceConnectionState}`);
            // If ICE fails, we could retry, but for now just log
        };
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') {
                connecting.current.delete(targetSocketId);
                setParticipantCount(peerConnections.current.size);
            } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
                removePeerConnection(targetSocketId);
                setParticipantCount(peerConnections.current.size);
            }
        };

        peerConnections.current.set(targetSocketId, pc);
        if (isInitiator) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit('webrtc:offer', { targetSocketId, offer });
        }
        return pc;
    };

    const handleOffer = async (fromSocketId, offer) => {
        if (!localStream.current) return;
        let pc = peerConnections.current.get(fromSocketId);
        if (!pc && !connecting.current.has(fromSocketId)) {
            connecting.current.add(fromSocketId);
            pc = new RTCPeerConnection({
                iceServers: [
                    { urls: 'stun:stun.l.google.com:19302' },
                    { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' }
                ]
            });
            localStream.current.getTracks().forEach(t => pc.addTrack(t, localStream.current));
            const audioEl = new Audio();
            audioEl.autoplay = true;
            remoteAudios.current.set(fromSocketId, audioEl);
            pc.ontrack = (event) => {
                audioEl.srcObject = event.streams[0];
                audioEl.play().catch(e => {
                    if (!audioUnlocked.current) {
                        audioUnlocked.current = true;
                        const unlock = () => {
                            for (let [_, a] of remoteAudios.current) a.play().catch(console.error);
                            document.removeEventListener('click', unlock);
                        };
                        document.addEventListener('click', unlock);
                    }
                });
            };
            pc.onicecandidate = (event) => {
                if (event.candidate) socket.emit('webrtc:candidate', { targetSocketId: fromSocketId, candidate: event.candidate });
            };
            pc.onconnectionstatechange = () => {
                if (pc.connectionState === 'connected') {
                    connecting.current.delete(fromSocketId);
                    setParticipantCount(peerConnections.current.size);
                } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
                    removePeerConnection(fromSocketId);
                    setParticipantCount(peerConnections.current.size);
                }
            };
            peerConnections.current.set(fromSocketId, pc);
        }
        if (pc) {
            await pc.setRemoteDescription(new RTCSessionDescription(offer));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit('webrtc:answer', { targetSocketId: fromSocketId, answer });
        }
    };

    const startLocalStream = async () => {
        if (localStream.current) return localStream.current;
        try {
            addLog('Requesting microphone...');
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            localStream.current = stream;
            const track = stream.getAudioTracks()[0];
            track.enabled = true;
            setIsMuted(false);
            addLog('Microphone ready');
            return stream;
        } catch (err) {
            addLog(`Microphone error: ${err.message}`);
            alert('Cannot access microphone');
            throw err;
        }
    };

    // ---------- CALL ACTIONS ----------
    const startConference = async () => {
        if (inCall || isEnding.current) return;
        try {
            await startLocalStream();
            for (const user of users) await createPeerConnection(user.socketId, true);
            setInCall(true);
            setParticipantCount(peerConnections.current.size);
            socket.emit('conference:invite', { roomId, fromUsername: username });
            addLog('Conference started');
        } catch (err) { console.error(err); }
    };

    const joinConference = async () => {
        if (inCall || isEnding.current) return;
        try {
            await startLocalStream();
            addLog('Fetching current users...');
            const userList = await new Promise(resolve => {
                socket.emit('get-room-users', { roomId });
                socket.once('room-users-list', resolve);
            });
            const otherUsers = userList.filter(u => u.username !== username);
            addLog(`Found ${otherUsers.length} other users to connect to`);
            setUsers(otherUsers);
            for (const user of otherUsers) {
                if (!peerConnections.current.has(user.socketId)) {
                    await createPeerConnection(user.socketId, false);
                }
            }
            socket.emit('conference:join', { roomId, fromSocketId: socket.id, fromUsername: username });
            setInCall(true);
            setInvitation(null);
            setParticipantCount(peerConnections.current.size);
            addLog(`Joined conference, connected to ${peerConnections.current.size} peers`);
        } catch (err) {
            console.error(err);
            addLog(`Join failed: ${err.message}`);
            autoJoined.current = false;
        }
    };

    const rejectInvitation = () => setInvitation(null);
    const leaveCall = () => {
        socket.emit('conference:leave', { roomId });
        endCall();
    };

    const endCall = () => {
        if (isEnding.current) return;
        isEnding.current = true;
        for (const [_, pc] of peerConnections.current) pc.close();
        peerConnections.current.clear();
        for (const [_, audio] of remoteAudios.current) {
            audio.pause();
            audio.srcObject = null;
        }
        remoteAudios.current.clear();
        connecting.current.clear();
        if (localStream.current) {
            localStream.current.getTracks().forEach(t => t.stop());
            localStream.current = null;
        }
        setInCall(false);
        setIsMuted(false);
        setParticipantCount(0);
        socket.emit('conference:end', { roomId });
        autoJoined.current = false;
        isEnding.current = false;
        addLog('Call ended');
    };

    const toggleMute = () => {
        if (localStream.current) {
            const track = localStream.current.getAudioTracks()[0];
            if (track) {
                const newMuted = !isMuted;
                track.enabled = !newMuted;
                setIsMuted(newMuted);
                addLog(newMuted ? 'Muted' : 'Unmuted');
            }
        }
    };

    // ---------- CHAT SEND & UI ----------
    const sendMessage = () => {
        if (!message.trim()) return;
        socket.emit('chat-message', { roomId, user: username, text: message, time: new Date().toLocaleTimeString() });
        setMessage('');
        socket.emit('stop-typing', { roomId, username });
    };
    const handleTypingChange = (e) => {
        setMessage(e.target.value);
        socket.emit('typing', { roomId, username });
        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => socket.emit('stop-typing', { roomId, username }), 1000);
    };
    useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

    // ---------- RENDER ----------
    return (
        <div className="flex flex-col h-full border-l bg-white relative">
            <div className="absolute top-0 left-0 right-0 bg-black text-green-400 text-xs px-2 py-0.5 text-center z-20">
                {debugLog}
            </div>
            {invitation && !inCall && (
                <div className="absolute bottom-20 left-2 right-2 bg-white border rounded shadow-lg p-2 z-10">
                    <p className="text-sm font-bold">📢 {invitation.fromUsername} is calling</p>
                    <div className="flex gap-2 mt-1">
                        <button onClick={joinConference} className="bg-green-500 text-white px-2 py-1 rounded text-xs">Join</button>
                        <button onClick={rejectInvitation} className="bg-red-500 text-white px-2 py-1 rounded text-xs">Decline</button>
                    </div>
                </div>
            )}
            <div className="flex-1 overflow-auto p-3 space-y-2 mt-5">
                {messages.map((msg) => (
                    <div key={msg.id} className={msg.isSystem ? 'text-center' : ''}>
                        {msg.isSystem ? (
                            <div className="text-xs text-gray-500 italic">{msg.text}</div>
                        ) : (
                            <div className={`flex flex-col ${msg.user === username ? 'items-end' : 'items-start'}`}>
                                <div className={`max-w-[80%] rounded-lg p-2 ${msg.user === username ? 'bg-blue-500 text-white' : 'bg-gray-200 text-gray-800'}`}>
                                    {msg.user !== username && <div className="text-xs font-bold mb-1">{msg.user}</div>}
                                    <div className="text-sm">{msg.text}</div>
                                    <div className={`text-xs mt-1 ${msg.user === username ? 'text-blue-100' : 'text-gray-500'}`}>{msg.time}</div>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
                {typingUser && <div className="text-sm text-gray-500 italic">{typingUser} is typing...</div>}
                <div ref={messagesEndRef} />
            </div>
            <div className="p-3 border-t">
                {inCall && (
                    <div className="flex justify-between items-center mb-2 text-sm bg-green-100 p-1 rounded">
                        <span>🎙️ In call ({participantCount} participant{participantCount !== 1 ? 's' : ''})</span>
                        <div>
                            <button onClick={toggleMute} className="mr-2 px-2 py-1 bg-gray-500 text-white rounded text-xs">
                                {isMuted ? 'Unmute' : 'Mute'}
                            </button>
                            <button onClick={leaveCall} className="px-2 py-1 bg-red-500 text-white rounded text-xs">Leave</button>
                        </div>
                    </div>
                )}
                <div className="flex gap-2">
                    <input
                        value={message}
                        onChange={handleTypingChange}
                        onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
                        className="flex-1 border rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        placeholder="Type a message..."
                    />
                    {!inCall ? (
                        <button onClick={startConference} className="bg-blue-500 text-white px-3 py-2 rounded-lg hover:bg-blue-600" title="Start conference call">📞</button>
                    ) : (
                        <button onClick={toggleMute} className={`px-3 py-2 rounded-lg ${isMuted ? 'bg-yellow-500' : 'bg-gray-500'} text-white`} title={isMuted ? 'Unmute' : 'Mute'}>
                            {isMuted ? '🔇' : '🎤'}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}