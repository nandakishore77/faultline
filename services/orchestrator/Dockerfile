FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV HOST=0.0.0.0
ENV PORT=5000
EXPOSE 5000
CMD ["node", "src/index.js"]
