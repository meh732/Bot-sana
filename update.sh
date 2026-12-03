#!/bin/bash

# Safe exit helper: returns safely if script was sourced, preventing SSH terminal close
safe_exit() {
    local code=${1:-0}
    return $code 2>/dev/null || exit $code
}

# Ignore SIGHUP so SSH terminal disconnects never kill the update process
trap '' HUP 2>/dev/null

# Protect this shell script and child processes from Linux OOM Killer
if [ -f "/proc/$$/oom_score_adj" ]; then
    echo -1000 > /proc/$$/oom_score_adj 2>/dev/null || true
fi

# Helper to ensure swap exists and configure SSH keepalive to prevent disconnects on 1GB VPS
ensure_swap_and_memory() {
    # On Ubuntu 22.04/24.04, disable systemd-oomd which aggressively terminates SSH sessions on memory pressure
    if [ "$EUID" -eq 0 ] && command -v systemctl &>/dev/null; then
        systemctl stop systemd-oomd 2>/dev/null || true
        systemctl mask systemd-oomd 2>/dev/null || true
    fi

    # Check if active swap has at least 500MB
    local active_swap
    active_swap=$(free -m 2>/dev/null | awk '/Swap:/ {print $2}')
    if [ -n "$active_swap" ] && [ "$active_swap" -gt 500 ]; then
        return 0
    fi

    if [ "$EUID" -eq 0 ]; then
        echo -e "${YELLOW}ℹ️ Activating 2GB swap file to protect VPS memory during compilation...${NC}"
        swapoff /swapfile 2>/dev/null || true
        rm -f /swapfile 2>/dev/null
        if ! fallocate -l 2G /swapfile 2>/dev/null; then
            dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none 2>/dev/null
        fi
        if [ -f "/swapfile" ]; then
            chmod 600 /swapfile 2>/dev/null
            mkswap /swapfile 2>/dev/null
            swapon /swapfile 2>/dev/null || true
            sysctl -w vm.swappiness=10 2>/dev/null || true
            if ! grep -q "/swapfile" /etc/fstab 2>/dev/null; then
                echo "/swapfile none swap sw 0 0" >> /etc/fstab 2>/dev/null || true
            fi
        fi
        local check_swap
        check_swap=$(free -m 2>/dev/null | awk '/Swap:/ {print $2}')
        if [ -n "$check_swap" ] && [ "$check_swap" -gt 500 ]; then
            echo -e "${GREEN}✅ 2GB Swap memory activated successfully (${check_swap}MB available).${NC}"
        fi
    fi

    # Configure SSH keepalive on VPS server so SSH clients (Termius/Bitvise/PuTTY) never time out
    if [ "$EUID" -eq 0 ] && [ -f "/etc/ssh/sshd_config" ]; then
        if ! grep -q "^ClientAliveInterval" /etc/ssh/sshd_config 2>/dev/null; then
            echo "ClientAliveInterval 30" >> /etc/ssh/sshd_config
            echo "ClientAliveCountMax 10" >> /etc/ssh/sshd_config
            systemctl reload sshd 2>/dev/null || systemctl reload ssh 2>/dev/null || true
        fi
    fi
}

# Refresh shell working directory inode so Node.js & PM2 never fail with uv_cwd ENOENT
ensure_valid_cwd() {
    local target_dir="${1:-}"
    local script_dir=""
    if [ -n "${BASH_SOURCE[0]:-}" ]; then
        script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd -P 2>/dev/null || true)"
    fi

    if [ -n "$target_dir" ] && [ -d "$target_dir" ]; then
        cd /tmp 2>/dev/null && cd "$target_dir" 2>/dev/null || cd "$target_dir" 2>/dev/null || true
    elif [ -f "package.json" ] && [ -f "server.ts" ]; then
        local phys_dir
        phys_dir=$(pwd -P 2>/dev/null)
        if [ -n "$phys_dir" ] && [ -d "$phys_dir" ]; then
            cd /tmp 2>/dev/null && cd "$phys_dir" 2>/dev/null || cd "$phys_dir" 2>/dev/null || true
        fi
    elif [ -n "$script_dir" ] && [ -f "$script_dir/package.json" ]; then
        cd "$script_dir" 2>/dev/null || true
    elif [ -d "/root/sanaei-bot" ] && [ -f "/root/sanaei-bot/package.json" ]; then
        cd "/root/sanaei-bot" 2>/dev/null || true
    elif [ -d "/root/Bot-sana" ] && [ -f "/root/Bot-sana/package.json" ]; then
        cd "/root/Bot-sana" 2>/dev/null || true
    fi
    export PWD=$(pwd -P 2>/dev/null || pwd)
}

is_real_db_file() {
    local f="$1"
    [ -f "$f" ] || return 1
    grep -q '"botToken"' "$f" 2>/dev/null || return 1
    if grep -q "123456789:ABC" "$f" 2>/dev/null || grep -q '"botToken":""' "$f" 2>/dev/null; then
        return 1
    fi
    return 0
}

# Ensure swap memory and valid working directory early
ensure_swap_and_memory
ensure_valid_cwd

# 1. Critical Database & Config Backup (never overwrite a valid backup with dummy db.json)
echo -e "\n${YELLOW}🔹 1. Protecting and backing up current database & configurations...${NC}"
if is_real_db_file "db.json"; then
    cp db.json /tmp/sanaei_db_backup.json 2>/dev/null || true
    cp db.json /root/.sanaei_safe_db_backup.json 2>/dev/null || true
    cp db.json ./db.json.bak 2>/dev/null || true
    echo -e "${GREEN}✅ Real database db.json backed up safely to /tmp/sanaei_db_backup.json & /root/.sanaei_safe_db_backup.json${NC}"
elif [ -f "db.json" ]; then
    echo -e "${YELLOW}ℹ️ Current db.json contains template/empty token; preserving existing external backups without overwriting.${NC}"
fi

if [ -f ".env" ]; then
    cp .env /tmp/sanaei_env_backup.env 2>/dev/null || true
    cp .env ./.env.bak 2>/dev/null || true
    echo -e "${GREEN}✅ Environment file .env backed up safely.${NC}"
fi

# 2. Stop running bot service cleanly (preserve PM2 daemon so systemd pm2-root never respawns a duplicate daemon)
echo -e "\n${YELLOW}🔹 2. Stopping running bot processes cleanly...${NC}"
pm2 stop sanaei-bot 2>/dev/null || true
pm2 delete sanaei-bot 2>/dev/null || true
pkill -15 -f "dist/server\.cjs" 2>/dev/null || true
sleep 1
pkill -9 -f "dist/server\.cjs" 2>/dev/null || true
pkill -9 -f "server\.ts" 2>/dev/null || true
sync 2>/dev/null || true
echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true

# 3. Fetch and apply updates from Git
echo -e "\n${YELLOW}🔹 3. Pulling latest code changes from repository...${NC}"
git fetch --all
git reset --hard origin/main || git reset --hard origin/master

# Refresh cwd inode after git reset and ensure swap memory remains active
ensure_valid_cwd
ensure_swap_and_memory

# 4. Restore Database & Configs immediately from the first verified real (non-dummy) backup
echo -e "\n${YELLOW}🔹 4. Restoring database records and credentials...${NC}"
RESTORED_DB=0
for cand in "/tmp/sanaei_db_backup.json" "/root/.sanaei_safe_db_backup.json" "/tmp/db.json.bak" "./db.json.bak" "../db.json.bak"; do
    if is_real_db_file "$cand"; then
        cp "$cand" ./db.json
        echo -e "${GREEN}✅ Database db.json restored successfully from $cand.${NC}"
        RESTORED_DB=1
        break
    fi
done

if [ "$RESTORED_DB" -eq 0 ] && [ -d "./backups" ]; then
    for bfile in $(ls -1t ./backups/backup_*.json 2>/dev/null); do
        if is_real_db_file "$bfile"; then
            cp "$bfile" ./db.json
            echo -e "${GREEN}✅ Database db.json restored from snapshot $bfile.${NC}"
            RESTORED_DB=1
            break
        fi
    done
fi

if [ "$RESTORED_DB" -eq 0 ]; then
    echo -e "${YELLOW}⚠️ No real non-dummy backup found in /tmp, /root/.sanaei_safe_db_backup.json, or ./backups/.${NC}"
fi

if [ -f "/tmp/sanaei_env_backup.env" ]; then
    cp /tmp/sanaei_env_backup.env ./.env
    echo -e "${GREEN}✅ Configuration .env restored successfully.${NC}"
elif [ -f "./.env.bak" ]; then
    cp ./.env.bak ./.env
    echo -e "${GREEN}✅ Configuration .env restored from .env.bak.${NC}"
fi

# Ensure package.json exists in current directory, restore from GitHub if missing
if [ ! -f "package.json" ]; then
    echo -e "${YELLOW}⚠️ package.json is missing in $(pwd). Restoring repository files from GitHub...${NC}"
    curl -fsSL "https://codeload.github.com/meh732/Bot-sana/tar.gz/refs/heads/main" | tar -xz --strip-components=1 2>/dev/null || \
    curl -fsSL "https://codeload.github.com/meh732/botsel/tar.gz/refs/heads/main" | tar -xz --strip-components=1 2>/dev/null || true
fi

if [ ! -f "package.json" ]; then
    echo -e "${RED}❌ Error: package.json could not be found or restored in $(pwd).${NC}"
    safe_exit 1
fi

# 5. Compile using ultra-fast native esbuild (< 2 seconds, < 45MB RAM)
echo -e "\n${YELLOW}🔹 5. Compiling latest frontend & backend build (Fast Low-RAM Mode)...${NC}"
if [ -f "build-fast.sh" ]; then
    SKIP_PM2_RESTART=1 bash build-fast.sh
else
    GOMAXPROCS=1 GOGC=30 ./node_modules/.bin/esbuild ./server.ts --bundle --platform=node --format=cjs --external:pdfkit --external:vite --outfile=dist/server.cjs
fi

# 6. Restart application service cleanly
echo -e "\n${YELLOW}🔹 6. Starting service with PM2...${NC}"

# Sanitize working directory inode to prevent uv_cwd ENOENT in Node.js
CURR_DIR="$(pwd -P 2>/dev/null || pwd)"
cd /root 2>/dev/null && cd "$CURR_DIR" 2>/dev/null || true

PORT_VAL=2020
if [ -f ".env" ]; then
    ENV_PORT=$(grep "^PORT=" .env | cut -d '=' -f2 | tr -d ' ' | tr -d '\r')
    if [ -n "$ENV_PORT" ]; then
        PORT_VAL="$ENV_PORT"
    fi
fi

# Allow port in firewall (ufw & iptables) so panel is accessible from outside
if command -v ufw &>/dev/null; then
    ufw allow ${PORT_VAL}/tcp 2>/dev/null || true
fi
if command -v iptables &>/dev/null; then
    iptables -I INPUT -p tcp --dport ${PORT_VAL} -j ACCEPT 2>/dev/null || true
fi

# Kill any rogue process currently holding the target port
fuser -k -9 ${PORT_VAL}/tcp 2>/dev/null || true
PID_PORT=$(lsof -t -i:${PORT_VAL} 2>/dev/null || true)
[ -n "$PID_PORT" ] && kill -9 $PID_PORT 2>/dev/null || true
pkill -9 -f "dist/server\.cjs" 2>/dev/null || true
sleep 1

# Reset oom_score_adj to 0 before spawning service
if [ -f "/proc/$$/oom_score_adj" ]; then
    echo 0 > /proc/$$/oom_score_adj 2>/dev/null || true
fi

echo -e "${CYAN}>> Starting on port ${PORT_VAL} with working directory $CURR_DIR...${NC}"
if command -v pm2 &> /dev/null; then
    pm2 delete "sanaei-bot" 2>/dev/null || true
    PORT=$PORT_VAL NODE_ENV=production pm2 start "$CURR_DIR/dist/server.cjs" \
        --name "sanaei-bot" -f --cwd "$CURR_DIR" \
        --node-args="--max-old-space-size=448" \
        --max-memory-restart 750M \
        --restart-delay 2000 \
        --max-restarts 50 || \
    PORT=$PORT_VAL NODE_ENV=production pm2 start "$CURR_DIR/dist/server.cjs" --name "sanaei-bot" -f --cwd "$CURR_DIR"
    pm2 save 2>/dev/null || true

    HEALTH_OK=0
    for i in $(seq 1 15); do
        sleep 1
        if curl -fsS --max-time 2 "http://127.0.0.1:${PORT_VAL}/api/health" >/dev/null 2>&1; then
            HEALTH_OK=1
            break
        fi
    done

    echo -e "${GREEN}✅ Service 'sanaei-bot' status:${NC}"
    pm2 status sanaei-bot

    PUBLIC_IP=$(curl -s4 --max-time 3 ifconfig.me || curl -s4 --max-time 3 icanhazip.com || echo 'YOUR_SERVER_IP')
    if [ "$HEALTH_OK" -eq 1 ]; then
        echo -e "${GREEN}✅ Health Check PASSED: Panel & API are LIVE on port ${PORT_VAL}!${NC}"
        echo -e "\n${CYAN}====================================================${NC}"
        echo -e "${GREEN}🎉 Update & Restart successfully completed!${NC}"
        echo -e "🌐 Web Dashboard URL: ${CYAN}http://${PUBLIC_IP}:${PORT_VAL}${NC}"
    else
        echo -e "${RED}❌ Health Check FAILED on port ${PORT_VAL}! Showing listening sockets and last 35 log lines:${NC}"
        ss -tulpn 2>/dev/null | grep ":${PORT_VAL} " || true
        pm2 logs sanaei-bot --lines 35 --nostream 2>/dev/null || true
        echo -e "\n${RED}====================================================${NC}"
        echo -e "${RED}⚠️ Service did not pass health check on http://${PUBLIC_IP}:${PORT_VAL}/api/health${NC}"
    fi
    echo -e "${YELLOW}📋 Last 20 lines of service log:${NC}"
    echo -e "${CYAN}----------------------------------------------------${NC}"
    pm2 logs sanaei-bot --lines 20 --nostream 2>/dev/null || true
    echo -e "${CYAN}====================================================${NC}"
else
    echo -e "${YELLOW}⚠️ PM2 not found. Starting in background via nohup...${NC}"
    fuser -k -9 ${PORT_VAL}/tcp 2>/dev/null || true
    pkill -9 -f "dist/server\.cjs" 2>/dev/null || true
    PORT=$PORT_VAL NODE_ENV=production nohup node --max-old-space-size=448 "$CURR_DIR/dist/server.cjs" > bot_output.log 2>&1 &
    sleep 2
    if curl -fsS --max-time 2 "http://127.0.0.1:${PORT_VAL}/api/health" >/dev/null 2>&1; then
        echo -e "${GREEN}✅ Bot started in background on port ${PORT_VAL} (logs in bot_output.log).${NC}"
    else
        echo -e "${RED}❌ Process started in background but /api/health failed. Last lines of bot_output.log:${NC}"
        tail -n 30 bot_output.log 2>/dev/null || true
    fi
fi

