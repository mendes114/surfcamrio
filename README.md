# Surf Cam Rio

Painel open source com câmeras ao vivo do Rio de Janeiro: surf e praias, mais as câmeras de trânsito do COR.Rio.

## O que tem

- **Surf & Praias**: Macumba, Prainha, Recreio, Barra, Zona Sul e litoral do RJ (SurfView, Livecam/Wowza, SurfConnect, Clima ao Vivo, YouTube)
- **COR.Rio**: ~3.600 câmeras de trânsito da prefeitura (WebRTC), filtráveis por região
- **Outras**: turismo, interior, aeroporto e câmeras adicionadas manualmente
- **Favoritas**: marque a estrela em qualquer câmera (fica salvo no navegador)
- Condições do mar (onda, período, vento, água e as próximas 12h) para Macumba, Pontal e Recreio
- Busca (`/`), filtro por região, tamanho dos cards e estado na URL (dá para compartilhar o link de uma busca)

## Como rodar

```bash
node src/server.mjs        # http://localhost:3456
npm test
```

Requer Node.js 18+. Sem dependências externas. Também roda com Docker (`docker build -t surfcam . && docker run -p 3456:3456 surfcam`).

## Como funciona

**Servidor** (`src/`)
- `agregador.mjs` junta todas as fontes num catálogo único (`/api/catalogo`), normalizado, deduplicado e com `categoria`.
- `cache.mjs`: cada fonte tem cache *stale-while-revalidate* com fallback para o último resultado bom. Se uma fonte cai, o painel continua com a lista anterior em vez de sumir com as câmeras.
- `/api/camera/:id/renovar`: quando um stream cai, o navegador pede um link novo (tokens do Monuv, DVR e Clima ao Vivo expiram).
- Gzip, ETag/304 e caches aquecidos na inicialização. A lista do COR.Rio vem de `corrio-cameras.json` e é carregada só quando a aba é aberta.
- `/api/status` mostra a saúde de cada fonte (também no botão de status do topo).

**Navegador** (`public/`)
- Os streams tocam direto da origem: HLS via hls.js e COR.Rio via WebRTC (WHEP, com proxy só da sinalização).
- Limite de players simultâneos (9 no desktop, 4 no celular), com fila e entrada escalonada. Só toca o que está na tela.
- HLS: recupera erro de rede/mídia, troca de URL, renova o token no servidor e usa backoff. Um watchdog detecta vídeo congelado.
- COR.Rio: reconecta quando a conexão cai, com heartbeat e backoff. Câmera sem sinal na origem é marcada "Sem sinal" e libera a vaga (nova tentativa automática em 90s).
- O refresh em background (2,5 min) atualiza a grade por chave, sem reiniciar o que está tocando. Ao esconder a aba do navegador, os players são liberados.

## Aviso legal

Este projeto agrega links públicos de streams de câmeras disponibilizados abertamente na internet. Não tem afiliação com nenhum provedor. Os streams pertencem aos seus respectivos donos. Se você é dono de algum stream e quer que ele seja removido, abra uma issue.

## Licença

MIT
