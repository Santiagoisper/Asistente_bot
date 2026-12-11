#!/usr/bin/env bash
# Subida a un almacén PRIVADO de Vercel Blob. Es el BACKUP_UPLOAD_CMD de la tarea diaria.
# Recibe 2 argumentos: archivo local y nombre remoto. El token viaja por BLOB_READ_WRITE_TOKEN (entorno).
set -euo pipefail
: "${BLOB_READ_WRITE_TOKEN:?falta BLOB_READ_WRITE_TOKEN}"
[ "$#" -eq 2 ] || { echo "upload-vercel-blob: uso: <archivo> <nombre-remoto>" >&2; exit 2; }
[ -r "$1" ] || { echo "upload-vercel-blob: no se puede leer el archivo" >&2; exit 2; }
exec pnpm dlx vercel@latest blob put "$1" --access private --pathname "backups/$2" --no-multipart
