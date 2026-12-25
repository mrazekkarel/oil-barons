// The game's name lives here and nowhere else.
export const GAME_TITLE = 'Oil Barons';

// The newspaper that brings the news at the end of each turn.
export const PAPER_TITLE = 'The Wellhead Post';

// How browsers find each other for online games: options for PeerJS. Without a
// "host" it uses the free public PeerJS server. The game itself never goes
// through it. The STUN servers only tell a browser its own internet address.
export const MEETING_SERVER = {
  config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] },
};

// The detour for networks that block direct connections: free public MQTT
// servers, over secure WebSockets. What goes through them is encrypted.
export const RELAY_SERVERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
