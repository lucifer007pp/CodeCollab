import { useState, useEffect, useRef } from 'react';

export default function VoiceCall({ socket, roomId, username }) {
    const [users, setUsers] = useState([]);
    const [inConference, setInConference] = useState(false);
    const [isMuted, setIsMuted] = useState(false);
    const [debug, setDebug] = useState('Ready');
    const [invitation, setInvitation] = useState(null);

    const peerConnections = useRef(new Map());   // socketId -> RTCPeerConnection
    const remoteAudios = useRef(new Map());      // socketId -> Audio element
    const localStreamRef = useRef(null);
    const connectingRef = useRef(new Set());

    const log = (msg) => {
        console.log('[VoiceCall]', msg);
        setDebug(msg);
        setTimeout(() => setDebug('Ready'), 3000);
    };

    useEffect(() => {
        if (!socket) return;

        socket.on('user-list-full', (userList) => {
            const otherUsers = userList.filter(u => u.username !== username);
            setUsers(otherUsers);
        });
        socket.emit('get-room-users', { roomId });

        socket.on('conference:invite', ({ fromUsername }) => {
            log(`📢 Conference invite from ${fromUsername}`);
            setInvitation({ fromUsername });
        });

        socket.on('conference:join', ({ fromSocketId, fromUsername }) => {
            log(`👤 ${fromUsername} joined conference`);
            if (inConference && localStreamRef.current && !peerConnections.current.has(fromSocketId)) {
                createPeerConnection(fromSocketId, true);
            }
        });

        socket.on('conference:end', () => {
            log('🔴 Conference ended by host');
            endConference();
        });

        socket.on('conference:participant-left', ({ socketId }) => {
            log(`🚪 Participant left: ${socketId}`);
            removePeerConnection(socketId);
        });

        socket.on('webrtc:offer', async ({ fromSocketId, offer }) => {
            await handleOffer(fromSocketId, offer);
        });

        socket.on('webrtc:answer', async ({ fromSocketId, answer }) => {
            const pc = peerConnections.current.get(fromSocketId);
            if (pc && pc.signalingState !== 'closed') {
                await pc.setRemoteDescription(new RTCSessionDescription(answer));
            }
        });

        socket.on('webrtc:candidate', async ({ fromSocketId, candidate }) => {
            const pc = peerConnections.current.get(fromSocketId);
            if (pc && pc.remoteDescription) {
                try {
                    await pc.addIceCandidate(new RTCIceCandidate(candidate));
                } catch (err) {
                    console.error('ICE candidate error:', err);
                }
            }
        });

        return () => {
            socket.off('user-list-full');
            socket.off('conference:invite');
            socket.off('conference:join');
            socket.off('conference:end');
            socket.off('conference:participant-left');
            socket.off('webrtc:offer');
            socket.off('webrtc:answer');
            socket.off('webrtc:candidate');
            if (inConference) endConference();
        };
    }, [socket, roomId, username]);

    const removePeerConnection = (socketId) => {
        const pc = peerConnections.current.get(socketId);
        if (pc) {
            pc.close();
            peerConnections.current.delete(socketId);
        }
        const audioEl = remoteAudios.current.get(socketId);
        if (audioEl) {
            audioEl.pause();
            audioEl.srcObject = null;
            remoteAudios.current.delete(socketId);
        }
        connectingRef.current.delete(socketId);
    };

    const createPeerConnection = async (targetSocketId, isInitiator) => {
        if (!localStreamRef.current) return null;
        if (peerConnections.current.has(targetSocketId)) return peerConnections.current.get(targetSocketId);
        if (connectingRef.current.has(targetSocketId)) return null;
        connectingRef.current.add(targetSocketId);

        const pc = new RTCPeerConnection({
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                {
                    urls: 'turn:openrelay.metered.ca:80',
                    username: 'openrelayproject',
                    credential: 'openrelayproject'
                },
                {
                    urls: 'turn:openrelay.metered.ca:443',
                    username: 'openrelayproject',
                    credential: 'openrelayproject'
                }
            ]
        });

        // Add local audio track (this will be the live stream)
        localStreamRef.current.getTracks().forEach(track => {
            pc.addTrack(track, localStreamRef.current);
        });

        const audioEl = new Audio();
        audioEl.autoplay = true;
        remoteAudios.current.set(targetSocketId, audioEl);

        pc.ontrack = (event) => {
            log(`📡 Receiving audio from ${targetSocketId}`);
            audioEl.srcObject = event.streams[0];
        };

        pc.onicecandidate = (event) => {
            if (event.candidate) {
                socket.emit('webrtc:candidate', {
                    targetSocketId,
                    candidate: event.candidate,
                });
            }
        };

        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') {
                log(`✅ Connected to peer ${targetSocketId}`);
                connectingRef.current.delete(targetSocketId);
            } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
                log(`❌ Connection lost with peer ${targetSocketId}`);
                removePeerConnection(targetSocketId);
            }
        };

        peerConnections.current.set(targetSocketId, pc);

        if (isInitiator) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit('webrtc:offer', {
                targetSocketId,
                offer,
            });
        }

        return pc;
    };

    const handleOffer = async (fromSocketId, offer) => {
        if (!localStreamRef.current) return;

        let pc = peerConnections.current.get(fromSocketId);
        if (!pc && !connectingRef.current.has(fromSocketId)) {
            connectingRef.current.add(fromSocketId);
            pc = new RTCPeerConnection({
                iceServers: [
                    { urls: 'stun:stun.l.google.com:19302' },
                    { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' }
                ]
            });
            localStreamRef.current.getTracks().forEach(track => {
                pc.addTrack(track, localStreamRef.current);
            });

            const audioEl = new Audio();
            audioEl.autoplay = true;
            remoteAudios.current.set(fromSocketId, audioEl);

            pc.ontrack = (event) => {
                audioEl.srcObject = event.streams[0];
            };
            pc.onicecandidate = (event) => {
                if (event.candidate) {
                    socket.emit('webrtc:candidate', {
                        targetSocketId: fromSocketId,
                        candidate: event.candidate,
                    });
                }
            };
            pc.onconnectionstatechange = () => {
                if (pc.connectionState === 'connected') {
                    connectingRef.current.delete(fromSocketId);
                } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
                    removePeerConnection(fromSocketId);
                }
            };
            peerConnections.current.set(fromSocketId, pc);
        }

        if (pc) {
            await pc.setRemoteDescription(new RTCSessionDescription(offer));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit('webrtc:answer', {
                targetSocketId: fromSocketId,
                answer,
            });
        }
    };

    const startConference = async () => {
        try {
            log('🎤 Starting conference...');
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                },
            });
            localStreamRef.current = stream;

            // Connect to all existing users
            for (const user of users) {
                await createPeerConnection(user.socketId, true);
            }

            setInConference(true);
            socket.emit('conference:invite', { roomId, fromUsername: username });
            log('📢 Conference started – inviting everyone');
        } catch (err) {
            log(`❌ Error starting conference: ${err.message}`);
        }
    };

    const joinConference = async () => {
        if (inConference) return;
        try {
            log('🎤 Joining conference...');
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                },
            });
            localStreamRef.current = stream;

            // Notify everyone we joined
            socket.emit('conference:join', {
                roomId,
                fromSocketId: socket.id,
                fromUsername: username,
            });

            // Connect to all existing participants
            setTimeout(async () => {
                const otherUsers = users.filter(u => u.username !== username);
                for (const user of otherUsers) {
                    if (!peerConnections.current.has(user.socketId)) {
                        await createPeerConnection(user.socketId, false);
                    }
                }
            }, 500);

            setInConference(true);
            setInvitation(null);
            log('✅ Joined conference');
        } catch (err) {
            log(`❌ Error joining: ${err.message}`);
        }
    };

    const rejectInvitation = () => {
        setInvitation(null);
        log('❌ Declined conference invite');
    };

    const leaveConference = () => {
        log('🚪 Leaving conference');
        socket.emit('conference:leave', { roomId });
        endConference();
    };

    const endConference = () => {
        for (const [socketId, pc] of peerConnections.current.entries()) {
            pc.close();
            const audioEl = remoteAudios.current.get(socketId);
            if (audioEl) {
                audioEl.pause();
                audioEl.srcObject = null;
            }
        }
        peerConnections.current.clear();
        remoteAudios.current.clear();
        connectingRef.current.clear();

        if (localStreamRef.current) {
            localStreamRef.current.getTracks().forEach(track => track.stop());
            localStreamRef.current = null;
        }
        setInConference(false);
        setIsMuted(false);
        socket.emit('conference:end', { roomId });
    };

    // FIXED: Mute/unmute only affects local outgoing audio
    const toggleMute = () => {
        if (localStreamRef.current) {
            const audioTrack = localStreamRef.current.getAudioTracks()[0];
            if (audioTrack) {
                const newMutedState = !isMuted;
                // enabled = false means muted (no audio sent)
                audioTrack.enabled = !newMutedState;
                setIsMuted(newMutedState);
                log(newMutedState ? '🔇 You are muted (others cannot hear you)' : '🎤 You are unmuted');
            } else {
                log('No audio track found');
            }
        } else {
            log('No microphone stream');
        }
    };

    return (
        <div className="fixed bottom-4 right-4 z-50">
            <div className="bg-black text-green-400 text-xs px-2 py-1 rounded mb-2 font-mono max-w-[200px] text-center">
                {debug}
            </div>

            {invitation && !inConference && (
                <div className="bg-white rounded-lg shadow-xl p-4 mb-2 border-2 border-blue-500">
                    <p className="font-bold text-lg">📢 Conference Invitation</p>
                    <p className="text-gray-600">{invitation.fromUsername} is starting a conference call</p>
                    <div className="flex gap-2 mt-3">
                        <button onClick={joinConference} className="bg-green-500 hover:bg-green-600 text-white px-4 py-2 rounded font-semibold">
                            Join
                        </button>
                        <button onClick={rejectInvitation} className="bg-red-500 hover:bg-red-600 text-white px-4 py-2 rounded font-semibold">
                            Decline
                        </button>
                    </div>
                </div>
            )}

            {!inConference ? (
                <button onClick={startConference} className="bg-blue-500 hover:bg-blue-600 text-white px-4 py-2 rounded-full shadow-lg text-sm font-semibold">
                    🎙️ Start Conference Call
                </button>
            ) : (
                <div className="bg-green-500 text-white rounded-lg shadow-xl p-3 min-w-[200px]">
                    <p className="text-sm font-semibold text-center">🎙️ Conference Active</p>
                    <p className="text-xs text-center mt-1">{peerConnections.current.size} participant(s)</p>
                    <div className="flex gap-2 mt-2">
                        <button
                            onClick={toggleMute}
                            className={`flex-1 ${isMuted ? 'bg-yellow-500' : 'bg-gray-600'} hover:opacity-80 text-white text-xs px-3 py-1 rounded transition`}
                        >
                            {isMuted ? '🔇 Unmute' : '🎤 Mute'}
                        </button>
                        <button onClick={leaveConference} className="flex-1 bg-red-600 hover:bg-red-700 text-white text-xs px-3 py-1 rounded transition">
                            🚪 Leave
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}