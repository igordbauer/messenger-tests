import { createClient, RedisClientType } from 'redis';
import { WebSocketServer, WebSocket } from 'ws';
import http from 'http';

interface NotificationMessage {
  type: 'ORDER_CREATED' | 'ORDER_STATUS_CHANGED';
  orderId: string;
  customerName: string;
  status?: string;
  oldStatus?: string;
  newStatus?: string;
  timestamp: string;
}

interface ClientConnection {
  ws: WebSocket;
  id: string;
  subscriptions?: string[]; // Para filtrar por cliente específico
}

// Conecta com Redis com retry
const redisClient: RedisClientType = createClient({
  socket: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    reconnectStrategy: (retries) => {
      console.log(`🔄 WebSocket: Tentando reconectar ao Redis (tentativa ${retries})...`);
      return Math.min(retries * 50, 1000);
    }
  }
});

// Cliente separado para Pub/Sub
const redisSubscriber: RedisClientType = createClient({
  socket: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    reconnectStrategy: (retries) => {
      console.log(`🔄 WebSocket Subscriber: Tentando reconectar ao Redis (tentativa ${retries})...`);
      return Math.min(retries * 50, 1000);
    }
  }
});

redisClient.on('error', (err: Error) => {
  console.log('❌ WebSocket Redis Error:', err.message);
});

redisSubscriber.on('error', (err: Error) => {
  console.log('❌ WebSocket Subscriber Error:', err.message);
});

redisClient.on('connect', () => {
  console.log('✅ WebSocket: Redis conectado!');
});

redisSubscriber.on('connect', () => {
  console.log('✅ WebSocket Subscriber: Redis conectado!');
});

async function connectRedis() {
  try {
    await redisClient.connect();
    await redisSubscriber.connect();
    console.log('✅ WebSocket: Ambas conexões Redis estabelecidas');
  } catch (error) {
    console.error('❌ WebSocket: Erro ao conectar Redis:', error);
    process.exit(1);
  }
}

connectRedis();

// Cria servidor HTTP básico
const server = http.createServer();

// Cria WebSocket Server
const wss = new WebSocketServer({
  server,
  path: '/ws'
});

// Armazena conexões ativas
const clients = new Map<string, ClientConnection>();

// Gera ID único para cada cliente
function generateClientId(): string {
  return `client_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

// Envia mensagem para todos os clientes conectados
function broadcastToClients(message: NotificationMessage): void {
  const payload = JSON.stringify({
    type: 'notification',
    data: message,
    timestamp: new Date().toISOString()
  });

  clients.forEach((client, clientId) => {
    if (client.ws.readyState === WebSocket.OPEN) {
      try {
        client.ws.send(payload);
        console.log(`📡 Mensagem enviada para cliente ${clientId}`);
      } catch (error) {
        console.error(`Erro ao enviar para cliente ${clientId}:`, error);
        clients.delete(clientId);
      }
    } else {
      // Remove clientes desconectados
      clients.delete(clientId);
    }
  });
}

// Envia mensagem para cliente específico (opcional)
function sendToClient(clientId: string, message: any): void {
  const client = clients.get(clientId);
  if (client && client.ws.readyState === WebSocket.OPEN) {
    client.ws.send(JSON.stringify(message));
  }
}

// Gerencia conexões WebSocket
wss.on('connection', (ws: WebSocket, req) => {
  const clientId = generateClientId();
  const clientIp = req.socket.remoteAddress;

  console.log(`🔗 Novo cliente conectado: ${clientId} (${clientIp})`);

  // Adiciona cliente à lista
  clients.set(clientId, { ws, id: clientId });

  // Envia mensagem de boas-vindas
  ws.send(JSON.stringify({
    type: 'connection',
    clientId: clientId,
    message: 'Conectado ao sistema de notificações',
    timestamp: new Date().toISOString()
  }));

  // Envia status inicial
  ws.send(JSON.stringify({
    type: 'status',
    data: {
      connectedClients: clients.size,
      serverTime: new Date().toISOString()
    }
  }));

  // Gerencia mensagens recebidas do cliente
  ws.on('message', (data: Buffer) => {
    try {
      const message = JSON.parse(data.toString());
      console.log(`📨 Mensagem de ${clientId}:`, message);

      // Responde com pong se receber ping
      if (message.type === 'ping') {
        ws.send(JSON.stringify({
          type: 'pong',
          timestamp: new Date().toISOString()
        }));
      }

      // Outras ações baseadas na mensagem...

    } catch (error) {
      console.error(`Erro ao processar mensagem de ${clientId}:`, error);
    }
  });

  // Gerencia desconexão
  ws.on('close', (code: number, reason: Buffer) => {
    console.log(`🔌 Cliente ${clientId} desconectado (${code}): ${reason.toString()}`);
    clients.delete(clientId);
  });

  ws.on('error', (error: Error) => {
    console.error(`❌ Erro no WebSocket ${clientId}:`, error);
    clients.delete(clientId);
  });
});

// Worker que escuta o Redis Pub/Sub e envia via WebSocket
async function startNotificationWorker(): Promise<void> {
  console.log('🔄 Iniciando worker de notificações WebSocket...');

  // Subscreve ao canal de notificações
  await redisSubscriber.subscribe('order_notifications_channel', (message: string) => {
    try {
      const notificationData: NotificationMessage = JSON.parse(message);

      console.log(`📢 Broadcasting: ${notificationData.type} para ${clients.size} clientes`);

      // Envia para todos os clientes conectados
      broadcastToClients(notificationData);

    } catch (error) {
      console.error('Erro ao processar mensagem do Pub/Sub:', error);
    }
  });

  console.log('✅ Subscrito ao canal order_notifications_channel');
}

// Endpoint de saúde
server.on('request', (req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok',
      connectedClients: clients.size,
      timestamp: new Date().toISOString()
    }));
  } else if (req.url === '/clients') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      clients: Array.from(clients.keys()),
      count: clients.size
    }));
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

const PORT = process.env.WS_PORT || 3001;

server.listen(PORT, () => {
  console.log(`🚀 WebSocket Server rodando na porta ${PORT}`);
  console.log(`📡 WebSocket endpoint: ws://localhost:${PORT}/ws`);
  console.log(`🏥 Health check: http://localhost:${PORT}/health`);
  console.log(`👥 Clientes conectados: http://localhost:${PORT}/clients`);
});

// Inicia o worker
startNotificationWorker().catch(console.error);

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n🛑 Parando WebSocket Server...');

  // Notifica clientes antes de fechar
  clients.forEach((client) => {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(JSON.stringify({
        type: 'server_shutdown',
        message: 'Servidor sendo reiniciado...'
      }));
    }
  });

  wss.close();
  await redisClient.quit();
  await redisSubscriber.quit();
  server.close();
  process.exit(0);
});