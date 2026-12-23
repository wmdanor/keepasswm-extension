/**
 * Native messaging host shim spawned by Firefox / Chromium for `io.github.wmdanor.keepasswm`.
 * Mirrors real `keepassxc-proxy`: forwards raw 4-byte length-prefixed native messaging frames
 * verbatim between stdio and the local Unix domain socket served by MockKeePassBackend.
 */
import net from 'node:net';

const socketPath = process.argv[2];
if (!socketPath) {
  process.stderr.write('Usage: native-proxy-shim.mjs <unix-socket-path>\n');
  process.exit(1);
}

const socket = net.connect(socketPath);

socket.on('error', () => {
  process.exit(1);
});

socket.on('close', () => {
  process.exit(0);
});

process.stdin.on('end', () => {
  socket.end();
});

process.stdin.on('error', () => {
  socket.destroy();
});

process.stdout.on('error', () => {
  socket.destroy();
});

process.stdin.pipe(socket);
socket.pipe(process.stdout);
