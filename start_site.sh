#!/bin/bash
cd -- "$(dirname -- "$0")"
echo "🧬 Запуск веб-портала KREIT (GENY NETWORK)..."
echo "Локальный сервер доступен по адресу: http://localhost:3000"
python3 local_server.py
