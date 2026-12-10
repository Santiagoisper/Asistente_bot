#!/usr/bin/env bash
# Avisa (sale con error) si el último respaldo exitoso es más viejo que el máximo, o si nunca hubo.
# Uso: BACKUP_STATUS_FILE=/ruta/estado ./verify-backup-age.sh   (BACKUP_MAX_AGE_HOURS, por defecto 26)
set -euo pipefail
: "${BACKUP_STATUS_FILE:?falta BACKUP_STATUS_FILE}"
MAX_H="${BACKUP_MAX_AGE_HOURS:-26}"
[ -r "$BACKUP_STATUS_FILE" ] || { echo "verify-backup-age: NO HAY respaldo registrado" >&2; exit 2; }
read -r TS NAME _ < "$BACKUP_STATUS_FILE"
case "$TS" in ''|*[!0-9]*) echo "verify-backup-age: el archivo de estado está dañado" >&2; exit 2;; esac
AGE_H=$(( ( $(date -u +%s) - TS ) / 3600 ))
if [ "$AGE_H" -gt "$MAX_H" ]; then
  echo "verify-backup-age: VENCIDO — último respaldo hace ${AGE_H} h (máximo ${MAX_H} h): $NAME" >&2
  exit 1
fi
echo "verify-backup-age: ok — último respaldo hace ${AGE_H} h: $NAME"
