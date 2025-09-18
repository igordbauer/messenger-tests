import { createClient, RedisClientType } from 'redis';

// Tipos
type OrderStatus = 'created' | 'confirmed' | 'preparing' | 'shipped' | 'delivered' | 'cancelled';

interface NotificationMessage {
  type: 'ORDER_CREATED' | 'ORDER_STATUS_CHANGED';
  orderId: string;
  customerName: string;
  status?: OrderStatus;
  oldStatus?: OrderStatus;
  newStatus?: OrderStatus;
  timestamp: string;
  // Campos para retry
  _attempt?: number;
  _lastError?: string;
  _retryAt?: string;
  _failedAttempts?: number;
  _deadAt?: string;
}

interface WorkerConfig {
  pollInterval: number;
  maxRetries: number;
  retryDelay: number;
  enableDeadLetter: boolean;
}

interface NotificationResult {
  sent: boolean;
  type: 'email' | 'push' | 'sms';
  recipient: string;
  message?: string;
}

interface ProcessResult {
  success: boolean;
  result?: NotificationResult;
  error?: string;
  willRetry?: boolean;
  maxRetriesReached?: boolean;
}

type NotificationHandler = (data: NotificationMessage) => Promise<NotificationResult>;

// Conecta com Redis com retry
const redisClient: RedisClientType = createClient({
  socket: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    reconnectStrategy: (retries) => {
      console.log(`🔄 Worker: Tentando reconectar ao Redis (tentativa ${retries})...`);
      return Math.min(retries * 50, 1000);
    }
  }
});

redisClient.on('error', (err: Error) => {
  console.log('❌ Worker Redis Error:', err.message);
});

redisClient.on('connect', () => {
  console.log('✅ Worker: Redis conectado!');
});

redisClient.on('ready', () => {
  console.log('🚀 Worker: Redis pronto!');
});

async function connectRedis() {
  try {
    await redisClient.connect();
    console.log('✅ Worker: Conexão Redis estabelecida');
  } catch (error) {
    console.error('❌ Worker: Erro ao conectar Redis:', error);
    process.exit(1);
  }
}

connectRedis();

// Configurações do worker
const WORKER_CONFIG: WorkerConfig = {
  pollInterval: 2000,        // Verifica fila a cada 2 segundos
  maxRetries: 3,            // Máximo de tentativas
  retryDelay: 5000,         // Delay entre tentativas (5s)
  enableDeadLetter: true    // Habilita fila de mensagens mortas
};

console.log('🔄 Worker de notificações iniciado');
console.log('⚙️  Configurações:', WORKER_CONFIG);

// Simula diferentes tipos de notificação
const notificationHandlers: Record<string, NotificationHandler> = {
  ORDER_CREATED: async (data: NotificationMessage): Promise<NotificationResult> => {
    console.log(`📧 [EMAIL] Olá ${data.customerName}! Seu pedido ${data.orderId} foi criado com sucesso!`);

    // Simula delay de processamento
    await new Promise(resolve => setTimeout(resolve, 500));

    // Simula possível falha (20% de chance)
    if (Math.random() < 0.2) {
      throw new Error('Falha no serviço de email - Servidor SMTP indisponível');
    }

    return {
      sent: true,
      type: 'email',
      recipient: data.customerName,
      message: `Email de confirmação enviado para ${data.customerName}`
    };
  },

  ORDER_STATUS_CHANGED: async (data: NotificationMessage): Promise<NotificationResult> => {
    if (!data.newStatus) {
      throw new Error('Status não informado na mensagem');
    }

    const statusMessages: Record<OrderStatus, string> = {
      created: `📝 Seu pedido ${data.orderId} foi criado!`,
      confirmed: `✅ Seu pedido ${data.orderId} foi confirmado e está sendo preparado!`,
      preparing: `👨‍🍳 Seu pedido ${data.orderId} está sendo preparado com carinho!`,
      shipped: `🚚 Oba! Seu pedido ${data.orderId} foi enviado e está a caminho!`,
      delivered: `🎉 Seu pedido ${data.orderId} foi entregue! Esperamos que goste!`,
      cancelled: `❌ Infelizmente seu pedido ${data.orderId} foi cancelado.`
    };

    const message = statusMessages[data.newStatus] || `Status do pedido ${data.orderId} alterado para: ${data.newStatus}`;

    console.log(`📱 [PUSH] ${data.customerName}: ${message}`);

    // Simula delay de processamento
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Simula possível falha (10% de chance)
    if (Math.random() < 0.1) {
      throw new Error('Falha no serviço de push notification - FCM timeout');
    }

    return {
      sent: true,
      type: 'push',
      recipient: data.customerName,
      message: message
    };
  }
};

// Processa uma mensagem
async function processMessage(messageData: NotificationMessage, attempt: number = 1): Promise<ProcessResult> {
  try {
    const handler = notificationHandlers[messageData.type];

    if (!handler) {
      console.log(`⚠️  Handler não encontrado para tipo: ${messageData.type}`);
      return { success: false, error: 'Handler não encontrado' };
    }

    console.log(`\n🔄 Processando mensagem (tentativa ${attempt}/${WORKER_CONFIG.maxRetries}):`);
    console.log(`   Tipo: ${messageData.type}`);
    console.log(`   Pedido: ${messageData.orderId}`);
    console.log(`   Cliente: ${messageData.customerName}`);
    console.log(`   Timestamp: ${messageData.timestamp}`);

    const result = await handler(messageData);

    console.log(`✅ Mensagem processada com sucesso!`);
    console.log(`   Resultado:`, result);

    return { success: true, result };

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido';
    console.log(`❌ Erro no processamento (tentativa ${attempt}): ${errorMessage}`);

    if (attempt < WORKER_CONFIG.maxRetries) {
      console.log(`🔄 Reagendando para nova tentativa em ${WORKER_CONFIG.retryDelay}ms...`);

      // Reagenda a mensagem
      setTimeout(async () => {
        const retryMessage: NotificationMessage = {
          ...messageData,
          _attempt: attempt + 1,
          _lastError: errorMessage,
          _retryAt: new Date().toISOString()
        };

        await redisClient.lPush('order_notifications_retry', JSON.stringify(retryMessage));
      }, WORKER_CONFIG.retryDelay);

      return { success: false, willRetry: true, error: errorMessage };
    } else {
      // Máximo de tentativas atingido - manda para fila de dead letter
      if (WORKER_CONFIG.enableDeadLetter) {
        const deadMessage: NotificationMessage = {
          ...messageData,
          _failedAttempts: attempt,
          _lastError: errorMessage,
          _deadAt: new Date().toISOString()
        };

        await redisClient.lPush('order_notifications_dead', JSON.stringify(deadMessage));
        console.log(`💀 Mensagem movida para Dead Letter Queue após ${attempt} tentativas`);
      }

      return { success: false, error: errorMessage, maxRetriesReached: true };
    }
  }
}

// Loop principal do worker
async function startWorker(): Promise<void> {
  console.log(`\n👂 Iniciando monitoramento das filas...`);

  while (true) {
    try {
      // Processa primeiro as mensagens de retry
      const retryMessage = await redisClient.rPop('order_notifications_retry');
      if (retryMessage) {
        const messageData: NotificationMessage = JSON.parse(retryMessage);
        await processMessage(messageData, messageData._attempt || 1);
        continue;
      }

      // Depois processa mensagens normais
      const message = await redisClient.rPop('order_notifications');
      if (message) {
        const messageData: NotificationMessage = JSON.parse(message);
        await processMessage(messageData);
      } else {
        // Não há mensagens, aguarda um pouco
        await new Promise(resolve => setTimeout(resolve, WORKER_CONFIG.pollInterval));
      }

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido';
      console.log(`💥 Erro no worker: ${errorMessage}`);
      await new Promise(resolve => setTimeout(resolve, WORKER_CONFIG.pollInterval));
    }
  }
}

// Status das filas
async function showQueueStatus(): Promise<void> {
  try {
    const normalQueue = await redisClient.lLen('order_notifications');
    const retryQueue = await redisClient.lLen('order_notifications_retry');
    const deadQueue = await redisClient.lLen('order_notifications_dead');

    console.log(`\n📊 Status das filas:`);
    console.log(`   Normal: ${normalQueue} mensagens`);
    console.log(`   Retry: ${retryQueue} mensagens`);
    console.log(`   Dead Letter: ${deadQueue} mensagens`);
    console.log(`   Total ativo: ${normalQueue + retryQueue} mensagens`);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido';
    console.log(`Erro ao verificar status: ${errorMessage}`);
  }
}

// Mostra status a cada 30 segundos
setInterval(showQueueStatus, 30000);

// Inicia o worker
startWorker().catch((error) => {
  console.error('Erro fatal no worker:', error);
  process.exit(1);
});

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n🛑 Parando worker...');
  try {
    await redisClient.quit();
    console.log('✅ Worker finalizado com sucesso');
  } catch (error) {
    console.error('Erro ao finalizar worker:', error);
  }
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n🛑 Recebido SIGTERM, parando worker...');
  await redisClient.quit();
  process.exit(0);
});