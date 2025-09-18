# 🐳 Docker Compose - Sistema Completo

Sistema completo com **hot reload**, **persistência de dados** e **containers isolados**.

## 🚀 **Como usar**

### **1. Subir todo o sistema**
```bash
# Primeira vez (build + start)
docker-compose up --build

# Próximas vezes (só start)
docker-compose up

# Em background
docker-compose up -d
```

### **2. Parar o sistema**
```bash
# Parar containers (dados persistem)
docker-compose stop

# Parar e remover containers (dados persistem)
docker-compose down

# ⚠️ CUIDADO: Remove tudo incluindo volumes (perde dados)
docker-compose down -v
```

## 🔧 **Serviços Disponíveis**

| Serviço | URL | Descrição |
|---------|-----|-----------|
| **Frontend + API** | `http://localhost:3000` | Interface web + REST API |
| **WebSocket** | `ws://localhost:3001/ws` | Notificações tempo real |
| **Redis** | `localhost:6379` | Message broker |
| **Redis Admin** | `http://localhost:8001` | Interface web do Redis |
| **Worker** | Background | Processador de notificações |

## 📁 **Estrutura de Arquivos**

```bash
projeto/
├── src/                    # Código TypeScript
│   ├── api-server.ts
│   ├── notification-worker.ts
│   └── websocket-server.ts
├── public/                 # Frontend
│   └── index.html
├── docker-compose.yml      # Orquestração
├── Dockerfile.dev         # Container de desenvolvimento
├── redis.conf             # Configuração Redis
├── .dockerignore          # Arquivos ignorados
└── package.json
```

## ⚡ **Hot Reload**

**Qualquer mudança nos arquivos** automaticamente:
- ✅ **Recompila TypeScript**
- ✅ **Reinicia o serviço**
- ✅ **Mantém dados do Redis**
- ✅ **Preserva conexões WebSocket ativas**

**Teste:**
1. Mude algo no código
2. Salve o arquivo
3. Veja o container reiniciar automaticamente
4. Dados permanecem intactos

## 💾 **Persistência de Dados**

### **Redis Data**
```bash
# Dados salvos em volume Docker
redis_data:/data

# Configuração de persistência:
# - RDB snapshots (backups automáticos)
# - AOF (log de todas as operações)
```

### **Verificar dados persistidos**
```bash
# Ver volumes criados
docker volume ls

# Inspecionar volume do Redis
docker volume inspect projeto_redis_data

# Entrar no container Redis para debug
docker exec -it messaging-redis redis-cli
```

## 🛠️ **Comandos Úteis**

### **Logs em tempo real**
```bash
# Todos os serviços
docker-compose logs -f

# Serviço específico
docker-compose logs -f api
docker-compose logs -f worker
docker-compose logs -f websocket
```

### **Restart de serviço específico**
```bash
docker-compose restart api
docker-compose restart worker
docker-compose restart websocket
```

### **Rebuild após mudanças no Dockerfile**
```bash
docker-compose up --build
```

### **Executar comandos nos containers**
```bash
# Shell no container da API
docker exec -it messaging-api sh

# Instalar nova dependência
docker exec -it messaging-api npm install nova-lib

# Ver status do Redis
docker exec -it messaging-redis redis-cli info
```

## 🔍 **Monitoramento**

### **Redis Admin (RedisInsight)**
1. Abrir: `http://localhost:8001`
2. Conectar ao Redis: `redis:6379`
3. Ver filas em tempo real:
   - `order_notifications` (fila principal)
   - `order_notifications_retry` (retry)
   - `order_notifications_dead` (dead letter)

### **Health Checks**
```bash
# Status dos containers
docker-compose ps

# Status da API
curl http://localhost:3000/queue/status

# Status do WebSocket
curl http://localhost:3001/health
```

## 🐛 **Troubleshooting**

### **Redis não conecta**
```bash
# Ver logs do Redis
docker-compose logs redis

# Verificar se Redis está rodando
docker exec -it messaging-redis redis-cli ping
```

### **Hot reload não funciona**
```bash
# Rebuild com cache limpo
docker-compose build --no-cache

# Verificar se volumes estão montados
docker-compose exec api ls -la /app
```

### **Porta já em uso**
```bash
# Ver quem está usando a porta
lsof -i :3000
lsof -i :3001

# Mudar portas no docker-compose.yml se necessário
```

### **Dados corrompidos**
```bash
# Reset completo (⚠️ perde todos os dados)
docker-compose down -v
docker-compose up --build
```

## 🚀 **Workflow de Desenvolvimento**

### **Dia a dia:**
```bash
# 1. Subir sistema
docker-compose up -d

# 2. Desenvolver normalmente
# Arquivos são sincronizados automaticamente

# 3. Ver logs quando necessário  
docker-compose logs -f

# 4. Parar no final do dia
docker-compose stop
```

### **Adicionando nova dependência:**
```bash
# 1. Adicionar no package.json
npm install nova-dependencia

# 2. Rebuild containers
docker-compose up --build
```

### **Debugging:**
```bash
# 1. Logs detalhados
docker-compose logs -f worker

# 2. Entrar no container para debug
docker exec -it messaging-worker sh

# 3. Ver dados do Redis
docker exec -it messaging-redis redis-cli
redis> KEYS *
redis> LLEN order_notifications
```

## 🔐 **Segurança (Development)**

⚠️ **Este setup é para DESENVOLVIMENTO apenas:**
- Redis sem autenticação
- Containers expostos externamente
- Logs verbosos

**Para produção**, adicione:
- Autenticação Redis
- HTTPS/WSS
- Rate limiting
- Logs estruturados
- Health checks

## 🎯 **Vantagens desta Setup**

✅ **Isolamento**: Cada serviço em container próprio
✅ **Persistência**: Dados sobrevivem a restarts
✅ **Hot Reload**: Desenvolvimento ágil
✅ **Monitoramento**: Redis Admin incluído
✅ **Escalabilidade**: Fácil adicionar réplicas
✅ **Portabilidade**: Funciona em qualquer OS
✅ **Reproduzibilidade**: Ambiente consistente

**Perfeito para desenvolvimento e demos!** 🚀