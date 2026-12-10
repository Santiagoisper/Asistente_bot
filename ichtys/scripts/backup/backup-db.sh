#!/usr/bin/env bash
# Volcado diario de la base de Alphi, cifrado con clave PÚBLICA y subido a un destino propio.
# Qué hace: pg_dump -> chequeo del volcado -> cifrado (CMS/AES-256) -> subida -> marca de éxito.
# Qué NO hace: no guarda ni imprime la URL de la base; la clave privada NUNCA está en este equipo
# (acá solo va el certificado público). Ver docs/compliance/BACKUP-AND-DR.md §8.
#
# Variables (todas obligatorias salvo las marcadas):
#   DATABASE_URL            conexión a la base. Pasa por PGDATABASE, no por la línea de comandos.
#   BACKUP_RECIPIENT_CERT   ruta al certificado público (PEM) de quien puede descifrar.
#   BACKUP_UPLOAD_CMD       comando que recibe 2 argumentos: archivo local y nombre remoto.
#                           Independiente del proveedor (aws s3 cp, rclone copyto, etc.).
#   BACKUP_STATUS_FILE      archivo donde se anota el último éxito (lo lee verify-backup-age.sh).
#   BACKUP_PREFIX           (opcional) prefijo del nombre remoto. Por defecto: alphi.
#   PG_DUMP_CMD, PG_RESTORE_CMD  (opcionales) para elegir los binarios.
set -euo pipefail
umask 077

die() { echo "backup-db: $*" >&2; exit 1; }

: "${DATABASE_URL:?falta DATABASE_URL}"
: "${BACKUP_RECIPIENT_CERT:?falta BACKUP_RECIPIENT_CERT}"
: "${BACKUP_UPLOAD_CMD:?falta BACKUP_UPLOAD_CMD}"
: "${BACKUP_STATUS_FILE:?falta BACKUP_STATUS_FILE}"
PG_DUMP_CMD="${PG_DUMP_CMD:-pg_dump}"
PG_RESTORE_CMD="${PG_RESTORE_CMD:-pg_restore}"
PREFIX="${BACKUP_PREFIX:-alphi}"
MIN_BYTES="${BACKUP_MIN_BYTES:-1024}"

[ -r "$BACKUP_RECIPIENT_CERT" ] || die "no se puede leer el certificado público"
grep -q "BEGIN CERTIFICATE" "$BACKUP_RECIPIENT_CERT" || die "el archivo no es un certificado PEM"
grep -q "PRIVATE KEY" "$BACKUP_RECIPIENT_CERT" && die "ese archivo trae una clave privada: no debe estar en este equipo"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP="$WORK/dump.custom"
ENC="$WORK/$PREFIX-$STAMP.dump.cms"

# 1. Volcado. La URL viaja por entorno para que no aparezca en `ps`.
PGDATABASE="$DATABASE_URL" "$PG_DUMP_CMD" --format=custom --no-owner --no-privileges --file="$DUMP" \
  || die "pg_dump falló"

# 2. Un volcado vacío o ilegible no se sube: se avisa en vez de guardar basura.
SIZE="$(wc -c < "$DUMP" | tr -d ' ')"
[ "$SIZE" -ge "$MIN_BYTES" ] || die "el volcado pesa $SIZE bytes (mínimo $MIN_BYTES): no se sube"
"$PG_RESTORE_CMD" --list "$DUMP" > /dev/null || die "el volcado no se puede leer con pg_restore --list"

# 3. Cifrado con la clave pública. Sin la clave privada nadie puede leerlo, ni siquiera este equipo.
openssl cms -encrypt -binary -stream -aes256 -outform DER -in "$DUMP" -out "$ENC" -recip "$BACKUP_RECIPIENT_CERT" \
  || die "falló el cifrado"
rm -f "$DUMP"
SHA="$(sha256sum "$ENC" | cut -d' ' -f1)"

# 4. Subida. Solo si sale bien se anota el éxito.
"$BACKUP_UPLOAD_CMD" "$ENC" "$(basename "$ENC")" || die "falló la subida"

# 5. Marca de éxito: fecha en segundos UNIX, nombre, huella. Nada de datos del paciente ni de la conexión.
TMPSTATUS="$(mktemp "$(dirname "$BACKUP_STATUS_FILE")/.status.XXXXXX")"
printf '%s %s %s\n' "$(date -u +%s)" "$(basename "$ENC")" "$SHA" > "$TMPSTATUS"
mv "$TMPSTATUS" "$BACKUP_STATUS_FILE"
echo "backup-db: ok $(basename "$ENC") ($SIZE bytes sin cifrar)"
