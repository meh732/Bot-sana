#!/bin/bash

# Safe exit helper: returns safely if script was sourced, preventing SSH terminal close
safe_exit() {
    local code=${1:-0}
    return $code 2>/dev/null || exit $code
}

# Ignore SIGHUP
trap '' HUP 2>/dev/null

# Protect this shell script and child processes from Linux OOM Killer
if [ -f "/proc/$$/oom_score_adj" ]; then
    echo -1000 > /proc/$$/oom_score_adj 2>/dev/null || true
fi

# --- Terminal Colors ---
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

echo -e "${BLUE}===============================================${NC}"
echo -e "${YELLOW}   🔄 Bot Restart & Process Cleanup Utility    ${NC}"
echo -e "${BLUE}===============================================${NC}"

# 0. Resolve valid project directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd -P 2>/dev/null || pwd)"
if [ -f "package.json" ] && [ -f "server.ts" ]; then
    TARGET_DIR="$(pwd -P 2>/dev/null || pwd)"
elif [ -f "$SCRIPT_DIR/package.json" ]; then
    TARGET_DIR="$SCRIPT_DIR"
elif [ -d "/root/sanaei-bot" ]; then
    TARGET_DIR="/root/sanaei-bot"
elif [ -d "/root/Bot-sana" ]; then
    TARGET_DIR="/root/Bot-sana"
else
    TARGET_DIR="$(pwd -P 2>/dev/null || pwd)"
fi
cd "$TARGET_DIR" 2>/dev/null || true
export PWD="$TARGET_DIR"

# 1. Detect port and kill duplicate processes
TARGET_PORT=2020
if [ -f ".env" ]; then
    ENV_PORT=$(grep "^PORT=" .env | cut -d '=' -f2 | tr -d ' ' | tr -d '\r')
    if [ -n "$ENV_PORT" ]; then
        TARGET_PORT="$ENV_PORT"
    fi
fi

echo -e "${YELLOW}🔹 1. Checking and clearing active processes on port ${TARGET_PORT}...${NC}"
fuser -k -9 ${TARGET_PORT}/tcp 2>/dev/null || true
PID_TARGET=$(lsof -t -i:${TARGET_PORT} 2>/dev/null)
if [ ! -z "$PID_TARGET" ]; then
    echo -e "${RED}⚠️ Active process found on port ${TARGET_PORT} (PID: $PID_TARGET). Terminating...${NC}"
    kill -9 $PID_TARGET 2>/dev/null
    echo -e "${GREEN}✅ Port ${TARGET_PORT} is now free.${NC}"
else
    echo -e "${GREEN}✅ Port ${TARGET_PORT} is available.${NC}"
fi

# 2. Kill all background/stale Node/TSX processes matching server/bot
echo -e "${YELLOW}🔹 2. Cleaning stale background Node/TSX processes...${NC}"
pkill -9 -f "server.ts" 2>/dev/null || true
pkill -9 -f "dist/server.cjs" 2>/dev/null || true
pkill -9 -f "tsx" 2>/dev/null || true
echo -e "${GREEN}✅ Stale processes stopped.${NC}"

# 3. Ensure latest bundle is in dist/
echo -e "${YELLOW}🔹 3. Checking and preparing application build...${NC}"
if [ -f "build-fast.sh" ] && ( [ ! -f "dist/server.cjs" ] || [ ! -f "dist/index.html" ] ); then
    SKIP_PM2_RESTART=1 bash build-fast.sh
elif [ ! -f "dist/server.cjs" ]; then
    GOMAXPROCS=1 GOGC=30 ./node_modules/.bin/esbuild ./server.ts --bundle --platform=node --format=cjs --external:pdfkit --external:vite --outfile=dist/server.cjs
fi

# Reset oom_score_adj to 0 before spawning service
if [ -f "/proc/$$/oom_score_adj" ]; then
    echo 0 > /proc/$$/oom_score_adj 2>/dev/null || true
fi

# 4. Start the application
echo -e "${BLUE}===============================================${NC}"
echo -e "${YELLOW}🔹 4. Restarting Application Service:${NC}"
echo -e "${BLUE}===============================================${NC}"

# Final sweep of port
pm2 stop sanaei-bot 2>/dev/null || true
fuser -k -9 ${TARGET_PORT}/tcp 2>/dev/null || true
pkill -9 -f "dist/server\.cjs" 2>/dev/null || true
sleep 1

if command -v pm2 &> /dev/null
then
    echo -e "${YELLOW}ℹ️ PM2 detected. Restarting service with PM2...${NC}"
    pm2 delete "sanaei-bot" 2>/dev/null || true
    PORT=$TARGET_PORT NODE_ENV=production pm2 start "$TARGET_DIR/dist/server.cjs" \
        --name "sanaei-bot" -f --cwd "$TARGET_DIR" \
        --node-args="--max-old-space-size=448" \
        --max-memory-restart 750M \
        --restart-delay 2000 \
        --max-restarts 50 || \
    PORT=$TARGET_PORT NODE_ENV=production pm2 start "$TARGET_DIR/dist/server.cjs" --name "sanaei-bot" -f --cwd "$TARGET_DIR"
    pm2 save 2>/dev/null || true

    HEALTH_OK=0
    for i in $(seq 1 15); do
        sleep 1
        if curl -fsS --max-time 2 "http://127.0.0.1:${TARGET_PORT}/api/health" >/dev/null 2>&1; then
            HEALTH_OK=1
            break
        fi
    done

    pm2 status sanaei-bot 2>/dev/null || true
    if [ "$HEALTH_OK" -eq 1 ]; then
        echo -e "${GREEN}✅ Bot & Panel are ONLINE under PM2 as 'sanaei-bot' on port ${TARGET_PORT}.${NC}"
        echo -e "${GREEN}===============================================${NC}"
        echo -e "${GREEN}🎉 System updated and restarted successfully!${NC}"
        echo -e "${GREEN}===============================================${NC}"
    else
        echo -e "${RED}❌ Health check failed on port ${TARGET_PORT}. Service did not respond on /api/health.${NC}"
        ss -tulpn 2>/dev/null | grep ":${TARGET_PORT} " || true
        pm2 logs sanaei-bot --lines 35 --nostream 2>/dev/null || true
    fi
else
    echo -e "${YELLOW}⚠️ PM2 not found. Starting process in background...${NC}"
    PORT=$TARGET_PORT NODE_ENV=production nohup node --max-old-space-size=448 dist/server.cjs > bot_output.log 2>&1 &
    sleep 2
    if curl -fsS --max-time 2 "http://127.0.0.1:${TARGET_PORT}/api/health" >/dev/null 2>&1; then
        echo -e "${GREEN}✅ Bot started in background on port ${TARGET_PORT} (logs: bot_output.log).${NC}"
    else
        echo -e "${RED}❌ Process started in background but /api/health is not responding. Check bot_output.log:${NC}"
        tail -n 30 bot_output.log 2>/dev/null || true
    fi
fi
