import express, { Request, Response } from 'express';
import { createClient, RedisClientType } from 'redis';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';

const app = express();
app.use(express.json());

// Servir arquivos estáticos (HTML, CSS, JS)
app.use(express.static(path.join(__dirname, '../public')));

// Tipos
interface Order {
  id: string;
  customerName: string;
  items: string[];
  status: OrderStatus;
  createdAt: string;
  updatedAt?: string;
}

interface NotificationMessage {
  type: 'ORDER_CREATED' | 'ORDER_STATUS_CHANGED';
  orderId: string;
  customerName: string;
  status?: OrderStatus;
  oldStatus?: OrderStatus;
  newStatus?: OrderStatus;
  timestamp: string;
}

type OrderStatus = 'created' | 'confirmed' | 'preparing' | 'shipped' | 'delivered' | 'cancelled';

interface CreateOrderRequest {
  customerName?: string;
  items?: string[];
}

interface UpdateStatusRequest {
  status: OrderStatus;
}

// Conecta com Redis com retry
const redisClient: RedisClientType = createClient({
  socket: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    reconnectStrategy: (retries) => {
      console.log(`🔄 Tentando reconectar ao Redis (tentativa ${retries})...`);
      return Math.min(retries * 50, 1000);
    }
  }
});

redisClient.on('error', (err: Error) => {
  console.log('❌ Redis Client Error:', err.message);
});

redisClient.on('connect', () => {
  console.log('✅ Redis conectado com sucesso!');
});

redisClient.on('ready', () => {
  console.log('🚀 Redis pronto para uso!');
});

redisClient.on('reconnecting', () => {
  console.log('🔄 Reconectando ao Redis...');
});

async function connectRedis() {
  try {
    await redisClient.connect();
    console.log('✅ Conexão Redis estabelecida');
  } catch (error) {
    console.error('❌ Erro ao conectar Redis:', error);
    process.exit(1);
  }
}

connectRedis();

// Simulando um "banco" de pedidos em memória
const orders: Record<string, Order> = {};
const validStatuses: OrderStatus[] = ['created', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled'];

// Endpoint para criar pedido
app.post('/orders', async (req: Request<{}, any, CreateOrderRequest>, res: Response): Promise<void> => {
  try {
    const orderId = uuidv4();
    const order: Order = {
      id: orderId,
      customerName: req.body.customerName || 'Cliente Teste',
      items: req.body.items || ['Produto A'],
      status: 'created',
      createdAt: new Date().toISOString()
    };

    orders[orderId] = order;

    // Dispara mensagem para a fila
    const message: NotificationMessage = {
      type: 'ORDER_CREATED',
      orderId: orderId,
      customerName: order.customerName,
      status: 'created',
      timestamp: new Date().toISOString()
    };

    await redisClient.lPush('order_notifications', JSON.stringify(message));

    // Publica no canal para WebSocket (sem interferir na fila)
    await redisClient.publish('order_notifications_channel', JSON.stringify(message));

    res.status(201).json({
      success: true,
      order: order,
      message: 'Pedido criado e notificação enviada para fila'
    });
  } catch (error) {
    console.error('Erro ao criar pedido:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// Endpoint para atualizar status do pedido
app.put('/orders/:orderId/status', async (req: Request<{ orderId: string }, any, UpdateStatusRequest>, res: Response): Promise<void> => {
  try {
    const { orderId } = req.params;
    const { status } = req.body;

    if (!validStatuses.includes(status)) {
      res.status(400).json({
        error: 'Status inválido',
        validStatuses: validStatuses
      });
      return;
    }

    if (!orders[orderId]) {
      res.status(404).json({ error: 'Pedido não encontrado' });
      return;
    }

    // Atualiza o status
    const oldStatus = orders[orderId].status;
    orders[orderId].status = status;
    orders[orderId].updatedAt = new Date().toISOString();

    // Dispara mensagem para a fila
    const message: NotificationMessage = {
      type: 'ORDER_STATUS_CHANGED',
      orderId: orderId,
      customerName: orders[orderId].customerName,
      oldStatus: oldStatus,
      newStatus: status,
      timestamp: new Date().toISOString()
    };

    // Adiciona na fila para o Worker processar
    await redisClient.lPush('order_notifications', JSON.stringify(message));

    // Publica no canal para WebSocket (sem interferir na fila)
    await redisClient.publish('order_notifications_channel', JSON.stringify(message));

    console.log(`📦 Pedido ${orderId} mudou de "${oldStatus}" para "${status}"`);
    console.log(`📨 Mensagem adicionada na fila: ${JSON.stringify(message)}`);

    res.json({
      success: true,
      order: orders[orderId],
      message: 'Status atualizado e notificação enviada para fila'
    });
  } catch (error) {
    console.error('Erro ao atualizar status:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// Endpoint para servir o frontend
app.get('/', (req: Request, res: Response): void => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// Endpoint para listar pedidos
app.get('/orders', (req: Request, res: Response): void => {
  res.json({
    orders: Object.values(orders),
    total: Object.keys(orders).length
  });
});

// Endpoint para verificar tamanho da fila
app.get('/queue/status', async (req: Request, res: Response): Promise<void> => {
  try {
    const queueSize = await redisClient.lLen('order_notifications');
    const retryQueueSize = await redisClient.lLen('order_notifications_retry');
    const deadQueueSize = await redisClient.lLen('order_notifications_dead');

    res.json({
      queues: {
        main: {
          name: 'order_notifications',
          pendingMessages: queueSize
        },
        retry: {
          name: 'order_notifications_retry',
          pendingMessages: retryQueueSize
        },
        deadLetter: {
          name: 'order_notifications_dead',
          pendingMessages: deadQueueSize
        }
      },
      totalPending: queueSize + retryQueueSize
    });
  } catch (error) {
    console.error('Erro ao verificar fila:', error);
    res.status(500).json({ error: 'Erro ao verificar status da fila' });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`🚀 API rodando na porta ${PORT}`);
  console.log(`📋 Endpoints disponíveis:`);
  console.log(`   POST /orders - Criar pedido`);
  console.log(`   PUT /orders/:id/status - Atualizar status`);
  console.log(`   GET /orders - Listar pedidos`);
  console.log(`   GET /queue/status - Status da fila`);
});

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n🛑 Parando API...');
  await redisClient.quit();
  process.exit(0);
});