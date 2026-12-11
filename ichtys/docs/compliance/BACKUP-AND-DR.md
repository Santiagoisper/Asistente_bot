# Backup y continuidad de negocio — Ichtys

**Versión:** 1.0  
**Vigencia:** 2026-06-30

---

## 1. Objetivos

| Métrica | Target MVP | Notas |
|---------|------------|-------|
| **RPO** (Recovery Point Objective) | ≤ 24 horas (objetivo). **Real al 9/12/2026: hasta 6 horas si el problema se detecta dentro de esas 6 horas; si no, la última instantánea manual (la más nueva: 9/12/2026, antes de las migraciones 0029 y 0030)** | La ventana del historial de la base de producción es de seis horas (`history_retention_seconds` = 21.600); no hay programa de instantáneas ni volcados fuera de Neon. Un error descubierto después de seis horas solo puede volver a la instantánea manual más cercana anterior, y pierde todo lo posterior. Instantáneas manuales vistas el 9/12/2026: 17/11, 19/11, 8/12 y 9/12 (corrige la versión anterior de este documento, que decía que el plan admitía una sola). Sin programa, cada instantánea se toma a mano antes de un cambio. El volcado diario cifrado fuera de Neon (§8) baja el RPO real a ≤ 24 horas **cuando esté en marcha**. Ver C3 en [`REGULATORY-BASELINE.md`](./REGULATORY-BASELINE.md) |
| **RTO** (Recovery Time Objective) | ≤ 4 horas (objetivo). Simulacro del 17/11/2026: la instantánea se restauró en una rama nueva y respondió consultas en menos de un minuto (no se midió con cronómetro). Sin probar: apuntar la aplicación a esa rama y el reemplazo de producción | Rollback Vercel + restore DB |
| **Uptime** | 99.5% | PRD §8 |

---

## 2. Componentes y backup

| Componente | Método | Frecuencia | Retención | Responsable |
|------------|--------|------------|-----------|-------------|
| **Neon Postgres** | Point-in-time recovery (PITR) + instantáneas manuales | Continuo (PITR); instantáneas a mano antes de cada migración | 6 horas de PITR (`history_retention_seconds` = 21.600). Instantáneas manuales vistas el 9/12/2026 en la rama `production`: `piso-2026-11-17-chat-sellado`, `antes-0028-2026-11-18`, `antes-registro-migraciones-2026-12-08`, `pre-0029-0030-consulta-20261209`; sin programa automático (`get_snapshot_schedule` vacío); sin volcados fuera de Neon todavía (§8). Restauración probada en rama temporal el 17/11/2026 (ver C3 en `REGULATORY-BASELINE.md`) | Neon / Ops |
| **Vercel Blob** | Replicación proveedor | Continuo | Lifecycle policy | Vercel |
| **Código fuente** | GitHub | Cada push | Indefinido | Dev |
| **PHI_ENCRYPTION_KEY** | Vercel env + backup offline seguro | Al rotar | 2 copias offline | Security Officer |
| **Clerk config** | Clerk dashboard export manual | Trimestral | 1 año | Admin |

---

## 3. Procedimiento de restore DB

1. Identificar punto de restore (timestamp pre-incidente)
2. Crear branch Neon desde PITR o restore a nueva instancia
3. Actualizar `DATABASE_URL` en Vercel (staging primero)
4. Verificar integridad: `pnpm db:check`, smoke tests
5. Promover a producción
6. Documentar en registro de incidente

---

## 4. Procedimiento rollback aplicación

Ver [OPERATIONS.md](../OPERATIONS.md) §3:

1. Vercel Deployment History → promote deployment estable anterior
2. Smoke mínimo post-rollback

---

## 5. Disaster scenarios

| Escenario | Respuesta |
|-----------|-----------|
| Neon outage | Status page Neon; failover a read replica si disponible en plan |
| Vercel outage | Comunicar a usuarios; esperar restore |
| Blob corruption | Re-upload documentos desde copia sponsor |
| Key compromise (`PHI_ENCRYPTION_KEY`) | **Rotación de emergencia** (§6) |
| Clerk outage | Sesiones existentes pueden persistir; no login nuevo |

---

## 6. Rotación de PHI_ENCRYPTION_KEY

**Importante:** rotar la clave invalida datos cifrados con la clave anterior. Procedimiento:

1. Generar nueva clave: `node scripts/generate-phi-key.mjs`
2. Job de re-cifrado: decrypt con old key → encrypt con new key (Fase 1 script)
3. Actualizar Vercel env
4. Verificar muestra aleatoria de registros
5. Destruir copia de clave anterior tras verificación
6. Audit log: `admin.action` key_rotation

Frecuencia programada: anual o tras incidente S1/S2.

---

## 7. Pruebas de DR

| Prueba | Frecuencia | Última ejecución |
|--------|------------|------------------|
| Restore Neon branch desde PITR | Anual | [PENDIENTE] |
| Rollback Vercel | Semestral | [PENDIENTE] |
| Verificar acceso Blob post-restore | Anual | [PENDIENTE] |

---

## 8. Respaldo diario cifrado fuera de Neon

**Por qué:** las instantáneas de Neon viven en la misma cuenta que la base. Si la cuenta se pierde o se bloquea, se pierde todo junto. Este volcado diario sale de esa cuenta y no depende de ningún proveedor ni plataforma de destino.

**Cómo funciona** (`scripts/backup/backup-db.sh`): `pg_dump` en formato custom → chequeo de que el volcado no esté vacío y se pueda leer (`pg_restore --list`) → cifrado con la clave **pública** (`openssl cms`, AES-256) → subida con un comando que elige el operador (`BACKUP_UPLOAD_CMD`) → recién entonces se anota el éxito en `BACKUP_STATUS_FILE`. La URL de la base viaja por entorno (`PGDATABASE`), no por la línea de comandos. En el equipo que corre el script solo está el certificado público: **la clave privada no debe estar nunca ahí**, y el script se niega a correr si el archivo la trae.

**Aviso de respaldo vencido** (`scripts/backup/verify-backup-age.sh`): sale con error si el último éxito tiene más de 26 horas (`BACKUP_MAX_AGE_HOURS`) o si nunca hubo uno (código 2).

**Para ponerlo en marcha (lo hace el responsable de la cuenta, no el código):**
1. Crear el almacenamiento de destino **en una cuenta distinta de la de Neon**, con cifrado y sin acceso público.
2. Generar el par de claves de respaldo en un equipo de confianza; guardar la clave privada offline, en dos copias, igual que `PHI_ENCRYPTION_KEY`. Copiar solo el certificado público al equipo que corre el script.
3. Definir `BACKUP_UPLOAD_CMD` (recibe el archivo local y el nombre remoto) con credenciales que **solo puedan agregar objetos**, no borrarlos.
4. Programar la corrida diaria y el aviso de vencido en el equipo elegido.

**Destino elegido (11/12/2026): Vercel Blob, almacén privado aparte del de los documentos**, con su propio token. Lo corre la tarea `.github/workflows/backup-diario.yml` (GitHub Actions), que instala `pg_dump` 18 porque Neon corre Postgres 18. Está como **borrador**: solo se dispara a mano y no tiene horario. Sin los secretos `BACKUP_DATABASE_URL`, `BACKUP_RECIPIENT_CERT` y `BACKUP_BLOB_READ_WRITE_TOKEN` avisa y sale sin fallar.

**Costos aceptados con esta elección (a revisar):**
1. Mismo proveedor que la aplicación: si se bloquea la cuenta de Vercel se pierden la app y los respaldos. Mitiga que el contenido está cifrado; una segunda copia en otro proveedor queda pendiente. Falta comprobar que la cuenta de Vercel no sea la misma que administra Neon (el paso 1 de arriba pide cuentas distintas).
2. El token de Blob puede leer, escribir y **borrar**: no cumple «solo agregar objetos» del paso 3. Mitigación pendiente: token exclusivo de este almacén y, más adelante, una segunda copia.
3. La clasificación de datos solo preveía documentos en Blob: se agregó la fila del volcado cifrado.
4. El archivo de estado de las 26 h vive en el equipo de la corrida y se descarta: hoy solo se ve si la corrida falla. **Falta un vigilante aparte** que mire cuándo fue el último archivo subido; sin él, que la tarea no corra nunca no avisa.

**Para restaurar:** descifrar con la clave privada (`openssl cms -decrypt -binary -inform DER -in archivo.dump.cms -recip cert.pem -inkey clave.pem -out dump.custom`), crear una rama Neon nueva y vaciada, y `pg_restore --no-owner --no-privileges --dbname=<rama>`. Sin la clave `PHI_ENCRYPTION_KEY` los campos clínicos cifrados no se pueden leer: el volcado y esa clave se necesitan juntos.

**Estado (9/12/2026):** scripts y pruebas listos (el cifrado y su vuelta se prueban con `openssl` real y binarios falsos de base). **Sin verificar:** correr `pg_dump` contra la base real (esta VPS no tiene `pg_dump` instalado), que `PGDATABASE` acepte la URL completa de Neon, la subida al destino real y una restauración completa a una rama nueva. Hasta que eso se haga y se anote en §7, este respaldo no cuenta como protección.

---

## 9. Documentación relacionada

- [DATA-RETENTION-POLICY.md](./DATA-RETENTION-POLICY.md)
- [DPA-BAA-TRACKER.md](./DPA-BAA-TRACKER.md) — SLAs de proveedores
