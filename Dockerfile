FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3456
COPY package.json ./
COPY src/ ./src/
COPY public/ ./public/
# Lista estática das câmeras do COR.Rio (sem ela o servidor depende da API remota)
COPY corrio-cameras.json ./
COPY cameras-salvas.json* ./
RUN mkdir -p data && chown -R node:node /app
USER node
EXPOSE 3456
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3456/api/saude || exit 1
CMD ["node", "src/server.mjs"]
