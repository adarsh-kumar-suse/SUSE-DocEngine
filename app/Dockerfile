FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv curl ca-certificates git && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/requirements.txt ./backend/requirements.txt
RUN python3 -m venv /app/.venv && /app/.venv/bin/pip install --no-cache-dir -r backend/requirements.txt
ENV PATH=/app/.venv/bin:$PATH NODE_ENV=production DOCENGINE_RUNTIME=container DOCENGINE_STORE=postgres DATA_DIR=local-data PORT=3000
COPY --chown=node:node server.ts tsconfig.json vite.config.ts firebase-applet-config.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node persistence ./persistence
COPY --chown=node:node backend ./backend
COPY --chown=node:node common ./common
COPY --chown=node:node catalog ./catalog
COPY --chown=node:node public ./public
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node index.html ./index.html
RUN npm run build
COPY --chown=node:node container/daps-client.py ./container/daps-client.py
RUN /app/.venv/bin/pip install --no-cache-dir boto3==1.45.8 botocore==1.45.8
COPY --chown=node:node container/s3-client.py ./container/s3-client.py
RUN mkdir -p /app/local-data /app/references /render-spool && chown node:node /app/local-data /app/references /render-spool /app
USER node
EXPOSE 3000
CMD ["node","--import","tsx","server.ts"]
