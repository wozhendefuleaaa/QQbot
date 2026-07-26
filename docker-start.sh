#!/bin/sh
# Docker 容器启动脚本 - 同时启动 backend 和 webui

set -e

echo "=========================================="
echo "  QQBot Platform 启动中..."
echo "=========================================="

# 创建日志目录
mkdir -p /app/logs
touch /app/logs/backend.log

# 把日志同步到 stdout，让 `docker logs` 能看到后端输出。
# （不用 `node ... | tee` 是因为管道会让 $! 变成 tee 的 PID，进程监控就失效了）
tail -n 0 -F /app/logs/backend.log &
LOG_TAIL_PID=$!

# 生产模式
echo "[模式] 生产环境"

# 启动后端服务（生产环境同时托管前端静态文件）
echo "[启动] 后端服务 (端口 3000)..."
echo "[启动] 前端界面通过后端同端口提供"
cd /app
# 同时写 stdout（docker logs 可见）与日志文件（追加，不再每次重启截断）
node backend/dist/index.js >> /app/logs/backend.log 2>&1 &
BACKEND_PID=$!
echo "后端 PID: $BACKEND_PID"

# 等待后端启动
sleep 3

# 检查后端是否正常运行
if ! kill -0 $BACKEND_PID 2>/dev/null; then
    echo "[错误] 后端服务启动失败，请查看日志: /app/logs/backend.log"
    cat /app/logs/backend.log
    exit 1
fi

echo ""
echo "=========================================="
echo "  🎉 服务启动成功！"
echo "=========================================="
echo ""
echo "  访问地址: http://0.0.0.0:3000"
echo "  (前端界面 + 后端 API 同端口)"
echo ""
echo "  日志位置: /app/logs/backend.log"
echo ""
echo "=========================================="

# 优雅关闭处理
shutdown() {
    echo ""
    echo "正在停止服务..."
    kill $BACKEND_PID 2>/dev/null || true
    kill $LOG_TAIL_PID 2>/dev/null || true
    echo "服务已停止"
    exit 0
}

trap shutdown SIGTERM SIGINT SIGQUIT

# 保持容器运行并监控后端进程
RESTART_ATTEMPT=0
LAST_START_TIME=$(date +%s)
MAX_BACKOFF=60

while true; do
    # 检查后端进程
    if ! kill -0 $BACKEND_PID 2>/dev/null; then
        CURRENT_TIME=$(date +%s)
        UPTIME=$((CURRENT_TIME - LAST_START_TIME))
        
        # 稳定运行超过 30s 后重置退避计数
        if [ $UPTIME -gt 30 ]; then
            RESTART_ATTEMPT=0
        fi
        
        RESTART_ATTEMPT=$((RESTART_ATTEMPT + 1))

        # 指数退避: 2^attempt 秒，封顶 MAX_BACKOFF 秒。
        # 注意：BusyBox ash（alpine 的 /bin/sh）不支持 ** 幂运算符，必须用循环相乘。
        DELAY=1
        I=0
        while [ $I -lt $RESTART_ATTEMPT ] && [ $DELAY -lt $MAX_BACKOFF ]; do
            DELAY=$((DELAY * 2))
            I=$((I + 1))
        done
        if [ $DELAY -gt $MAX_BACKOFF ]; then
            DELAY=$MAX_BACKOFF
        fi

        echo "[警告] 后端服务已停止 (第 ${RESTART_ATTEMPT} 次崩溃)，${DELAY}s 后重启..."
        sleep $DELAY

        echo "[重启] 正在启动后端服务..."
        cd /app
        node backend/dist/index.js >> /app/logs/backend.log 2>&1 &
        BACKEND_PID=$!
        LAST_START_TIME=$(date +%s)
    fi
    
    sleep 5
done
