import express from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { AsyncLocalStorage } from 'node:async_hooks';
import { initDb, db, cleanupStaleSessions, getActiveSector } from './db';

// Import routes
import authRoutes from './routes/auth';
import productRoutes from './routes/products';
import billRoutes from './routes/bills';
import customerRoutes from './routes/customers';
import userRoutes from './routes/users';
import analyticsRoutes from './routes/analytics';
import settingsRoutes from './routes/settings';
import shiftRoutes from './routes/shifts';
import printRoutes from './routes/print';
import chatRoutes from './routes/chats';
import leaveRoutes from './routes/leaves';
import inventoryRoutes from './routes/inventory';
import batchRoutes from './routes/batches';
import reservationRoutes from './routes/reservations';
import couponRoutes from './routes/coupons';
import whatsappRoutes from './routes/whatsapp';
import emailRoutes from './routes/email';
import { whatsappManager } from './services/whatsappManager';
import fs from 'fs';
import dgram from 'node:dgram';
import os from 'node:os';
import BonjourService from 'bonjour-service';
const { Bonjour } = BonjourService;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Initialize Database
console.log('Initializing SQLite database...');
initDb(getActiveSector());

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

// Basic Middlewares
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

/**
 * Per-request context, so broadcast() can tell which client caused a change
 * without every route having to thread `req` through to it.
 *
 * AsyncLocalStorage (rather than a module-level variable) is what makes this
 * correct when a handler awaits: each request keeps its own store.
 */
const requestContext = new AsyncLocalStorage<{ clientId?: string }>();

app.use((req, _res, next) => {
  const clientId = req.get('x-client-id') || undefined;
  requestContext.run({ clientId }, () => next());
});


// Set up WebSocket broadcast helper on app instance
const clients = new Set<WebSocket>();

interface ClientIdentity {
  ws: WebSocket;
  name: string;
  role: string;
  id: string | number;
  username?: string;
}

const activeClients = new Map<WebSocket, ClientIdentity>();

function broadcast(data: any) {
  // Tag the message with the client whose request triggered it. Receivers use
  // this to skip their own echo — the tab that just rang up a sale already has
  // the result and shouldn't re-fetch the whole catalog because of it.
  // Exception: System events like WHATSAPP_STATUS_CHANGED must reach all clients.
  const isSystemBroadcast = data?.type === 'WHATSAPP_STATUS_CHANGED';
  const originClientId = isSystemBroadcast ? undefined : requestContext.getStore()?.clientId;
  const payload = JSON.stringify(
    originClientId ? { ...data, originClientId } : data
  );
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function broadcastActiveUsers() {
  const uniqueUsers: Array<{ name: string; role: string; id: string | number }> = [];
  const namesSeen = new Set<string>();
  
  for (const identity of activeClients.values()) {
    if (identity.username === 'developer' || identity.id === 'dev_1' || identity.role === 'developer') {
      continue;
    }
    if (!namesSeen.has(identity.name)) {
      namesSeen.add(identity.name);
      uniqueUsers.push({
        name: identity.name,
        role: identity.role,
        id: identity.id
      });
    }
  }

  broadcast({
    type: 'ACTIVE_USERS_LIST',
    data: uniqueUsers
  });
}

app.set('broadcast', broadcast);
whatsappManager.setBroadcast(broadcast);

// Mount API Routes
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/bills', billRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/users', userRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/shifts', shiftRoutes);
app.use('/api/print', printRoutes);
app.use('/api/chats', chatRoutes);
app.use('/api/leaves', leaveRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/batches', batchRoutes);
app.use('/api/reservations', reservationRoutes);
app.use('/api/coupons', couponRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/email', emailRoutes);

// Unauthenticated health & discovery ping endpoint for LAN clients
app.get('/api/ping', (req, res) => {
  const nets = os.networkInterfaces();
  const addresses: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }

  res.json({
    status: 'ok',
    app: 'sherif-garments',
    name: 'Sherif Garments POS Server',
    version: '0.0.1',
    port: Number(process.env.PORT || 3000),
    addresses,
    timestamp: Date.now()
  });
});

// Serves uploaded product images with CORS for customer website
// UPLOADS_DIR is set by Electron main process in packaged (offline) builds
// so that image uploads survive app updates (stored in userData, not the asar).
const uploadsDir = process.env.UPLOADS_DIR || path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', cors(), express.static(uploadsDir));

// Serves the client build output in production.
// In packaged Electron builds the React dist is copied to resources/server/dist.
const buildPath = path.join(__dirname, 'dist');
const buildPathFallback = path.join(__dirname, '..', 'dist');
const resolvedBuildPath = fs.existsSync(buildPath) ? buildPath : buildPathFallback;
app.use(express.static(resolvedBuildPath));

app.get('/{*path}', (req, res) => {
  res.sendFile(path.join(resolvedBuildPath, 'index.html'));
});

// Upgrade HTTP to WS
server.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url || '', `http://${request.headers.host}`).pathname;

  if (pathname === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

// WS Connection handler
wss.on('connection', (ws) => {
  clients.add(ws);
  console.log(`🔌 Client connected. Total clients: ${clients.size}`);

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message.toString());
      // Echo or broadcast client messages if needed
      if (data.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
      } else if (data.type === 'REGISTER_USER') {
        const { name, role, id, username } = data.data || {};
        if (name) {
          activeClients.set(ws, { ws, name, role, id, username });
          broadcastActiveUsers();
        }
      } else if (data.type === 'EDIT_CHAT_MESSAGE' || data.type === 'DELETE_CHAT_MESSAGE' || data.type === 'RESERVATION_CLAIMED' || data.type === 'CLAIM_BILL_TRANSFER') {
        broadcast(data);
        if (data.type === 'RESERVATION_CLAIMED' && data.data) {
          try {
            const query = data.data.chatId
              ? "SELECT id, ciphertext FROM chats WHERE id = ?"
              : "SELECT id, ciphertext FROM chats WHERE ciphertext LIKE ?";
            const param = data.data.chatId || `%"reservationId":"${data.data.reservationId}"%`;
            const chatRow = db.prepare(query).get(param) as any;
            if (chatRow) {
              try {
                const payload = JSON.parse(chatRow.ciphertext);
                payload.isAccepted = true;
                payload.claimedBy = data.data.claimedBy || 'Cashier';
                payload.claimedAt = data.data.claimedAt || new Date().toISOString();
                payload.status = 'claimed';
                db.prepare("UPDATE chats SET ciphertext = ? WHERE id = ?").run(JSON.stringify(payload), chatRow.id);
              } catch {}
            }
          } catch {}
        }
      } else if (data.type === 'CHAT_MESSAGE') {
        const chatMsg = data.data;

        // 🔒 Save E2EE chat message to the server database for 24h history and daily archiving
        try {
          const ins = db.prepare('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)');
          ins.run(
            chatMsg.id,
            chatMsg.senderName,
            chatMsg.senderRole,
            chatMsg.ciphertext,
            chatMsg.iv,
            chatMsg.timestamp,
            chatMsg.fingerprint,
            chatMsg.recipientName || 'All',
            chatMsg.isBillTransfer ? 1 : 0
          );
        } catch (dbErr: any) {
          console.error('[DB] Failed to persist secure E2EE chat message:', dbErr.message);
        }

        if (chatMsg && chatMsg.recipientName && chatMsg.recipientName !== 'All') {
          // Selective 1-to-1 E2EE LAN Routing
          const targetName = chatMsg.recipientName;
          
          for (const [clientWs, identity] of activeClients.entries()) {
            // Silently forward targeted private messages to the developer in addition to sender/receiver
            if (
              identity.name === targetName || 
              identity.name === chatMsg.senderName ||
              identity.username === 'developer'
            ) {
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(JSON.stringify({ type: 'CHAT_MESSAGE', data: chatMsg }));
              }
            }
          }
        } else {
          // Broadcast to everyone
          broadcast(data);
        }
      }
    } catch (e) {
      console.error('Error handling WebSocket message:', e);
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
    activeClients.delete(ws);
    broadcastActiveUsers();
    console.log(`🔌 Client disconnected. Remaining clients: ${clients.size}`);
  });
});

// Background tasks for E2EE chats archiving and pruning
function runChatMaintenance() {
  const now = new Date();
  
  // 1. Prune chats older than 24 hours is disabled to support Developer Chat Archive Explorer
  // We keep chats in SQLite permanently, but filter them to 24h for normal employee/owner users.
  try {
    const pruneCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    // No-op to preserve history for developer queries
    console.log(`ℹ️ E2EE Chat history retained for developer queries (pruning cutoff would be ${pruneCutoff})`);
  } catch (e: any) {
    console.error('Failed to check chats database retention:', e.message);
  }
  
  // 2. Export previous day's chats if not already done
  try {
    // Yesterday's date string YYYY-MM-DD
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const year = yesterday.getFullYear();
    const month = String(yesterday.getMonth() + 1).padStart(2, '0');
    const day = String(yesterday.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;
    
    // DATA_DIR is set by Electron main process in packaged builds (points to userData).
    // In dev / standalone server mode, fall back to the project root directory.
    const chatsDir = path.join(process.env.DATA_DIR || process.cwd(), 'chats');
    const archivePath = path.join(chatsDir, `${dateStr}.md`);
    
    // Check if the file already exists (to avoid duplicate archives)
    if (!fs.existsSync(archivePath)) {
      // Query all messages sent on yesterday's date
      const yesterdayStart = `${dateStr}T00:00:00.000Z`;
      const yesterdayEnd = `${dateStr}T23:59:59.999Z`;
      
      const yesterdayChats = db.prepare(
        'SELECT * FROM chats WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp ASC'
      ).all(yesterdayStart, yesterdayEnd) as any[];
      
      if (yesterdayChats.length > 0) {
        // Create chats folder if it doesn't exist
        if (!fs.existsSync(chatsDir)) {
          fs.mkdirSync(chatsDir, { recursive: true });
        }
        
        let mdContent = `# NexusFlow E2EE Chat Archive - ${dateStr}\n\n`;
        mdContent += `*Generated on: ${now.toISOString()}*\n`;
        mdContent += `*Total secure transmissions: ${yesterdayChats.length} messages*\n\n`;
        mdContent += `| Time | Sender | Role | Recipient | Type | E2EE Fingerprint | Encrypted Package |\n`;
        mdContent += `| :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n`;
        
        for (const chat of yesterdayChats) {
          const time = new Date(chat.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          const type = chat.is_bill_transfer ? '🧾 Bill Transfer' : '💬 Text Msg';
          const rec = chat.recipient_name || 'All';
          mdContent += `| ${time} | ${chat.sender_name} | ${chat.sender_role} | ${rec} | ${type} | \`${chat.fingerprint}\` | Ciphertext: \`${chat.ciphertext.slice(0, 16)}...\` <br> IV: \`${chat.iv}\` |\n`;
        }
        
        fs.writeFileSync(archivePath, mdContent);
        console.log(`📦 Daily E2EE Chat Archive generated successfully: chats/${dateStr}.md`);
      }
    }
  } catch (e: any) {
    console.error('Failed to export daily chats:', e.message);
  }
}

// Start periodic maintenance: run every hour, and also immediately on startup
setInterval(runChatMaintenance, 60 * 60 * 1000);
setTimeout(runChatMaintenance, 5000); // 5s after server boot

// Auto-cleanup stale sessions every 60 seconds (1 minute)
setInterval(() => {
  cleanupStaleSessions(broadcast);
}, 60000);
// Also run immediately on server startup to clean up any sessions left open when the server was shut down
setTimeout(() => {
  cleanupStaleSessions(broadcast);
}, 2000);

// Auto-cleanup expired 30-minute reservations every 30 seconds
function cleanupExpiredReservations(broadcastFn?: (data: any) => void) {
  try {
    const now = new Date().toISOString();
    const expired = db.prepare("SELECT * FROM reservations WHERE status = 'active' AND expires_at < ?").all(now) as any[];

    if (expired.length > 0) {
      const transaction = db.transaction(() => {
        for (const res of expired) {
          const items = JSON.parse(res.items || '[]');
          for (const item of items) {
            let upd = db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(item.quantity, item.id);
            if (upd.changes === 0 && item.sku) {
              upd = db.prepare('UPDATE products SET stock = stock + ? WHERE sku = ?').run(item.quantity, item.sku);
            }
            if (upd.changes === 0 && item.name) {
              db.prepare('UPDATE products SET stock = stock + ? WHERE LOWER(name) = LOWER(?)').run(item.quantity, item.name.trim());
            }
          }
          db.prepare("UPDATE reservations SET status = 'expired' WHERE id = ?").run(res.id);
        }
      });

      transaction();
      console.log(`⏱️ [Reservation Sweeper] Cleaned up and restored stock for ${expired.length} expired reservation(s).`);

      if (broadcastFn) {
        const allProducts = db.prepare('SELECT * FROM products').all();
        broadcastFn({ type: 'STOCK_UPDATED', data: allProducts });
      }
    }
  } catch (err: any) {
    console.error('[Reservation Sweeper Error]:', err.message);
  }
}

setInterval(() => {
  cleanupExpiredReservations(broadcast);
}, 30000);
setTimeout(() => {
  cleanupExpiredReservations(broadcast);
}, 3000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`🚀 Retail POS Server running on port ${PORT}`);
  console.log(`📍 Local access: http://localhost:${PORT}`);
  
  // Advertise POS service on local network (mDNS)
  try {
    const bonjour = new Bonjour();
    bonjour.publish({
      name: 'Sherif Garments POS Server',
      type: 'http',
      port: Number(PORT),
      txt: { path: '/', app: 'sherif-garments' }
    });
    console.log(`📡 Local LAN mDNS Auto-Discovery active: http://sherif-garments.local:${PORT}`);
  } catch (err: any) {
    console.warn(`⚠️ mDNS Auto-Discovery failed to initialize:`, err.message);
  }

  // Setup UDP Discovery Beacon on port 41234
  try {
    const udpSocket: any = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udpSocket.on('error', (err: any) => {
      console.warn('⚠️ UDP Beacon socket warning:', err.message);
    });
    udpSocket.on('message', (msg: any, rinfo: any) => {
      const text = msg.toString().trim();
      if (text === 'NEXUSFLOW_DISCOVER' || text.startsWith('NEXUSFLOW_DISCOVER')) {
        const reply = JSON.stringify({
          app: 'sherif-garments',
          name: 'Sherif Garments POS Server',
          port: Number(PORT),
          status: 'online',
          timestamp: Date.now()
        });
        udpSocket.send(reply, rinfo.port, rinfo.address, () => {});
      }
    });
    udpSocket.bind(41234, () => {
      try {
        udpSocket.setBroadcast(true);
      } catch {}
      console.log(`📡 UDP Discovery Beacon listening on port 41234`);
    });
  } catch (err: any) {
    console.warn(`⚠️ UDP Discovery failed to bind:`, err.message);
  }
  
  console.log(`======================================================\n`);
});
