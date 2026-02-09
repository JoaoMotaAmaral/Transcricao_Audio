# Etapa 1: Imagem base oficial do Node
FROM node:20-slim

# Etapa 2: Instalar ffmpeg e ffprobe (sem sudo)
RUN apt-get update && apt-get install -y ffmpeg && rm -rf /var/lib/apt/lists/*

# Etapa 3: Criar diretório da aplicação
WORKDIR /app

# Etapa 4: Copiar arquivos para dentro do container
COPY package*.json ./
COPY . .

# Etapa 5: Instalar dependências
RUN npm install

# Etapa 6: Garante que diretórios existam
RUN mkdir -p uploads chunks

# Etapa 7: Expõe a porta 3000
EXPOSE 3000

# Etapa 8: Comando de inicialização
CMD ["npm", "run", "start"]
