export default function UserList({ users, currentUser }) {
    return (
        <div className="p-4">
            <h3 className="text-sm font-semibold mb-2">Users Online ({users.length})</h3>
            <div className="space-y-1">
                {users.map((user, idx) => (
                    <div key={idx} className="flex items-center space-x-2 text-sm">
                        <div className="w-2 h-2 bg-green-500 rounded-full"></div>
                        <span className={user === currentUser ? 'font-bold' : ''}>
                            {user} {user === currentUser && '(You)'}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
}