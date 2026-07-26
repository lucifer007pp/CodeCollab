export default function OutputPanel({ output }) {
    return (
        <div className="bg-gray-900 text-white p-3 h-32 overflow-auto">
            <div className="text-xs text-gray-400 mb-1">Output:</div>
            <pre className="text-sm font-mono whitespace-pre-wrap">
                {output || 'Click "Run" to execute code'}
            </pre>
        </div>
    );
}