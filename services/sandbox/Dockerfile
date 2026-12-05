FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV HOST=0.0.0.0
ENV SANDBOX_PORT=5050
EXPOSE 5050
CMD ["node", "src/index.js"]
