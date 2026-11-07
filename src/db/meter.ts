import net from "node:net";

const sockets: net.Socket[] = [];

/**
 * Counts the bytes on the database's own sockets, so TLS and protocol overhead are in
 * the figure. Encryption wraps the socket but the counters stay on it. This is opt-in
 * and sees only the given port, so an API call or a local restore is never counted.
 */
export function meterDatabase(url: string) {
  const port = Number(new URL(url).port || 5432);
  const connect = net.Socket.prototype.connect as (...args: unknown[]) => net.Socket;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    if (args[0] === port) sockets.push(this);
    return connect.apply(this, args);
  } as typeof net.Socket.prototype.connect;
}

/** Neon counts what it sends, so `received` here is the figure its limit applies to. */
export function meteredBytes() {
  return {
    received: sockets.reduce((total, socket) => total + socket.bytesRead, 0),
    sent: sockets.reduce((total, socket) => total + socket.bytesWritten, 0),
  };
}
