# Crucible: the web app, the live round server, the x402 rating API and the data desk in one process.
# Build: docker build -t crucible .   Run: docker run -p 4022:4022 --env-file .env crucible
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY web/package*.json web/
RUN cd web && npm install
COPY . .
# compile contracts (the server imports the ABI artifacts) and build the web app
RUN npx hardhat compile && cd web && npm run build
ENV TS_NODE_TRANSPILE_ONLY=1 PORT=4022
# secrets (keys, NIM_API_KEY, SEPOLIA_RPC_URL, X402_*) come from the host's environment, never from the image
EXPOSE 4022
CMD ["node", "server/start.js"]
