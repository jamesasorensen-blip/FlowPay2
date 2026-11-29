FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY index.html server.js manifest.json icon-192.png icon-512.png ./
COPY cloudflare/flowpay-mfa.mjs cloudflare/flowpay-mfa-ui.mjs ./cloudflare/
EXPOSE 10000
USER node
CMD ["node", "server.js"]
