# Crucible API (x402-gated rating lookups + free /verify). Build: docker build -t crucible-api .
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
# compile contracts so the API can import the ABI artifacts
RUN npx hardhat compile
ENV TS_NODE_TRANSPILE_ONLY=1
# CHAIN, SEPOLIA_RPC_URL / HEDERA_RPC_URL, X402_MERCHANT_ID are supplied as environment variables by the host
EXPOSE 4021
CMD ["npx", "ts-node", "scripts/serve-api.ts"]
