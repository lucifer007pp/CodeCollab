import { useState, useEffect, useRef } from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import Editor from '@monaco-editor/react';

import LanguageDropdown from '../components/LanguageDropdown';
import UserList from '../components/UserList';
import ChatPanel from '../components/ChatPanel';
import TerminalPanel from '../components/TerminalPanel';
import OutputPanel from '../components/OutputPanel';

export default function EditorPage() {
    const { roomId } = useParams();
    const { state } = useLocation();
    const navigate = useNavigate();

    const socketRef = useRef(null);
    const isRemoteChange = useRef(false);

    const [users, setUsers] = useState([]);
    const [code, setCode] = useState('// Welcome to collaborative editor\n// Start coding here...\n\nconsole.log("Hello World!");');
    const [language, setLanguage] = useState('javascript');
    const [output, setOutput] = useState('');
    const [isConnected, setIsConnected] = useState(false);

    // SOCKET SETUP
    useEffect(() => {
        if (!state?.username) {
            navigate('/');
            return;
        }

        socketRef.current = io('http://localhost:5000', {
            transports: ['websocket', 'polling']
        });
        const socket = socketRef.current;

        socket.on('connect', () => {
            console.log('Socket connected');
            setIsConnected(true);
            socket.emit('join-room', {
                roomId,
                username: state.username
            });
        });

        socket.on('connect_error', (err) => {
            console.error('Socket connection error:', err);
            setIsConnected(false);
        });

        socket.on('user-list', (userList) => {
            setUsers(userList);
        });

        socket.on('code-change', (newCode) => {
            isRemoteChange.current = true;
            setCode(newCode);
        });

        socket.on('language-change', (newLanguage) => {
            setLanguage(newLanguage);
        });

        return () => {
            if (socket) {
                socket.emit('leave-room', {
                    roomId,
                    username: state.username
                });
                socket.disconnect();
            }
        };
    }, [roomId, state?.username, navigate]);

    // CODE CHANGE
    const handleEditorChange = (value) => {
        if (isRemoteChange.current) {
            isRemoteChange.current = false;
            return;
        }

        setCode(value);
        if (socketRef.current && isConnected) {
            socketRef.current.emit('code-change', { roomId, code: value });
        }
    };

    // LANGUAGE
    const handleLanguageChange = (lang) => {
        setLanguage(lang);
        if (socketRef.current && isConnected) {
            socketRef.current.emit('language-change', { roomId, language: lang });
        }
    };

    // RUN CODE
    const handleRunCode = async () => {
        try {
            setOutput('Running...');
            const res = await fetch('http://localhost:5000/run', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code, language })
            });

            const data = await res.json();
            setOutput(data.output || 'No output');

        } catch (err) {
            console.error("Run error:", err);
            setOutput("Error running code. Make sure backend server is running.");
        }
    };

    if (!isConnected) {
        return (
            <div className="flex items-center justify-center h-screen">
                <div className="text-center">
                    <div className="text-xl mb-4">Connecting to server...</div>
                    <div className="text-sm text-gray-500">Make sure backend is running on port 5000</div>
                </div>
            </div>
        );
    }

    return (
        <div className="flex h-screen">
            {/* Sidebar */}
            <div className="w-64 bg-gray-800 text-white flex flex-col justify-between">
                <UserList users={users} currentUser={state?.username} />

                <div className="p-4 space-y-2 border-t border-gray-700">
                    <button
                        onClick={() => {
                            navigator.clipboard.writeText(roomId);
                            alert('Room ID copied!');
                        }}
                        className="w-full py-2 bg-blue-600 hover:bg-blue-700 rounded transition-colors"
                    >
                        Copy Room ID
                    </button>

                    <button
                        onClick={() => {
                            if (socketRef.current) {
                                socketRef.current.emit('leave-room', {
                                    roomId,
                                    username: state?.username
                                });
                            }
                            navigate('/');
                        }}
                        className="w-full py-2 bg-red-600 hover:bg-red-700 rounded transition-colors"
                    >
                        Leave Room
                    </button>
                </div>
            </div>

            {/* Main Section */}
            <div className="flex-1 flex flex-col">
                {/* Top Bar */}
                <div className="p-2 bg-gray-200 flex items-center">
                    <LanguageDropdown
                        selectedLanguage={language}
                        onChange={handleLanguageChange}
                    />

                    <button
                        onClick={handleRunCode}
                        className="ml-2 px-4 py-1 bg-green-600 hover:bg-green-700 text-white rounded transition-colors"
                    >
                        ▶ Run
                    </button>
                </div>

                {/* Editor + Chat */}
                <div className="flex flex-1 overflow-hidden">
                    {/* Editor */}
                    <div className="flex-1">
                        <Editor
                            height="100%"
                            language={language}
                            value={code}
                            onChange={handleEditorChange}
                            theme="vs-dark"
                            options={{
                                minimap: { enabled: false },
                                fontSize: 14,
                                wordWrap: 'on'
                            }}
                        />
                    </div>

                    {/* Chat */}
                    {socketRef.current && (
                        <div className="w-80 border-l">
                            <ChatPanel
                                socket={socketRef.current}
                                roomId={roomId}
                                username={state?.username}
                            />
                        </div>
                    )}
                </div>

                {/* Bottom Panels */}
                <div className="border-t">
                    <TerminalPanel socket={socketRef.current} roomId={roomId} username={state?.username} />
                    <OutputPanel output={output} />
                </div>
            </div>
        </div>
    );
}