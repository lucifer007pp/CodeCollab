import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

export default function HomePage() {
    const [username, setUsername] = useState('');
    const [roomId, setRoomId] = useState('');
    const navigate = useNavigate();

    const createRoom = () => {
        if (!username.trim()) {
            alert('Please enter a username');
            return;
        }
        const newRoomId = Math.random().toString(36).substring(2, 8);
        navigate(`/editor/${newRoomId}`, { state: { username } });
    };

    const joinRoom = () => {
        if (!username.trim()) {
            alert('Please enter a username');
            return;
        }
        if (!roomId.trim()) {
            alert('Please enter a room ID');
            return;
        }
        navigate(`/editor/${roomId}`, { state: { username } });
    };

    return (
        <div className="min-h-screen bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center">
            <div className="bg-white rounded-lg shadow-xl p-8 w-96">
                <h1 className="text-3xl font-bold text-center mb-6">CodeCollab</h1>
                <p className="text-gray-600 text-center mb-6">Real-time collaborative code editor</p>

                <div className="space-y-4">
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                            Username
                        </label>
                        <input
                            type="text"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                            placeholder="Enter your username"
                            onKeyPress={(e) => e.key === 'Enter' && (roomId ? joinRoom() : createRoom())}
                        />
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                            Room ID (optional)
                        </label>
                        <input
                            type="text"
                            value={roomId}
                            onChange={(e) => setRoomId(e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                            placeholder="Enter room ID to join"
                        />
                    </div>

                    <div className="flex gap-3">
                        <button
                            onClick={createRoom}
                            className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-2 rounded-md transition"
                        >
                            Create Room
                        </button>
                        <button
                            onClick={joinRoom}
                            className="flex-1 bg-green-600 hover:bg-green-700 text-white py-2 rounded-md transition"
                        >
                            Join Room
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}