import { useEffect, useRef } from 'react';
import { Terminal } from 'xterm';
import 'xterm/css/xterm.css';

export default function TerminalPanel({ socket, roomId }) {
    const ref = useRef(null);
    const termRef = useRef(null);

    useEffect(() => {
        let isMounted = true;

        const initTerminal = () => {
            if (!ref.current || !isMounted) return;

            const term = new Terminal({
                cursorBlink: true,
                fontSize: 14,
                theme: {
                    background: '#1e1e1e',
                    foreground: '#ffffff'
                },
                rows: 10,
                cols: 80
            });

            term.open(ref.current);
            termRef.current = term;
            term.write('Welcome to Terminal\r\n$ ');

            let currentLine = '';

            term.onData((data) => {
                // Handle backspace
                if (data === '\x7f') {
                    if (currentLine.length > 0) {
                        currentLine = currentLine.slice(0, -1);
                        term.write('\b \b');
                    }
                    return;
                }

                // Handle enter
                if (data === '\r') {
                    term.write('\r\n');
                    if (currentLine.trim() && socket) {
                        socket.emit('terminal-command', {
                            roomId,
                            command: currentLine
                        });
                    }
                    currentLine = '';
                    term.write('$ ');
                    return;
                }

                // Regular input
                currentLine += data;
                term.write(data);
            });

            if (socket) {
                socket.on('terminal-output', (output) => {
                    if (isMounted) {
                        term.write(output + '\r\n$ ');
                        currentLine = '';
                    }
                });
            }
        };

        // Small delay to ensure DOM is ready
        const timer = setTimeout(initTerminal, 100);

        return () => {
            isMounted = false;
            clearTimeout(timer);
            if (termRef.current) {
                termRef.current.dispose();
            }
            if (socket) {
                socket.off('terminal-output');
            }
        };
    }, [socket, roomId]);

    return <div ref={ref} className="h-40 bg-black w-full" />;
}