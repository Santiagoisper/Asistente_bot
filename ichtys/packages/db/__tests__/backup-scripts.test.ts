import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Respaldo diario (docs/compliance/BACKUP-AND-DR.md §8). Sin base real: pg_dump, pg_restore y la subida
 * son binarios falsos; el cifrado con openssl SÍ es el de verdad (ida y vuelta con clave privada).
 * Cada rechazo se comprueba por su mensaje, no solo por el código de salida.
 */
const SCRIPTS = join(__dirname, '..', '..', '..', 'scripts', 'backup')
const BACKUP = join(SCRIPTS, 'backup-db.sh')
const VERIFY = join(SCRIPTS, 'verify-backup-age.sh')
const SECRET_URL = 'postgresql://usuario:CLAVE-SECRETA-123@host.ejemplo/base'
const PAYLOAD = 'DATOS-DE-PRUEBA-'.repeat(200)

let dir: string
let cert: string
let key: string

const stub = (name: string, body: string) => {
  const path = join(dir, name)
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`)
  chmodSync(path, 0o755)
  return path
}

const run = (script: string, env: Record<string, string>) =>
  spawnSync('bash', [script], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' })

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'backup-test-'))
  cert = join(dir, 'cert.pem')
  key = join(dir, 'key.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=prueba', '-days', '2', '-keyout', key, '-out', cert], { stdio: 'ignore' })
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const baseEnv = (extra: Record<string, string> = {}) => {
  const out = mkdtempSync(join(dir, 'out-'))
  const argvLog = join(out, 'argv.log')
  const dump = stub(`dump-${Math.random()}.sh`, `echo "$@" >> '${argvLog}'; echo "PGDATABASE=$PGDATABASE" >> '${argvLog}'\nfor a in "$@"; do case "$a" in --file=*) printf '%s' '${PAYLOAD}' > "\${a#--file=}";; esac; done`)
  const restore = stub(`restore-${Math.random()}.sh`, 'exit 0')
  const upload = stub(`upload-${Math.random()}.sh`, `cp "$1" '${out}/'"$2"`)
  return {
    out,
    argvLog,
    env: {
      DATABASE_URL: SECRET_URL,
      BACKUP_RECIPIENT_CERT: cert,
      BACKUP_UPLOAD_CMD: upload,
      BACKUP_STATUS_FILE: join(out, 'estado'),
      PG_DUMP_CMD: dump,
      PG_RESTORE_CMD: restore,
      BACKUP_MIN_BYTES: '100',
      ...extra,
    },
  }
}

describe('backup-db.sh', () => {
  it('cifra el volcado: solo la clave privada lo abre, y vuelve idéntico', () => {
    const { out, env } = baseEnv()
    const r = run(BACKUP, env)
    expect(r.status, r.stderr).toBe(0)
    const file = readdirSync(out).find((f) => f.endsWith('.dump.cms'))!
    const bytes = readFileSync(join(out, file))
    expect(bytes.includes(Buffer.from('DATOS-DE-PRUEBA'))).toBe(false)
    const plain = execFileSync('openssl', ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', join(out, file), '-recip', cert, '-inkey', key])
    expect(plain.toString()).toBe(PAYLOAD)
  })

  it('la URL de la base viaja por entorno y no por la línea de comandos', () => {
    const { argvLog, env } = baseEnv()
    expect(run(BACKUP, env).status).toBe(0)
    const log = readFileSync(argvLog, 'utf8')
    const argvLine = log.split('\n')[0]!
    expect(argvLine).not.toContain('CLAVE-SECRETA')
    expect(log).toContain(`PGDATABASE=${SECRET_URL}`)
  })

  it('anota el éxito sin la URL ni datos, solo fecha, nombre y huella', () => {
    const { env } = baseEnv()
    const r = run(BACKUP, env)
    const status = readFileSync(env.BACKUP_STATUS_FILE!, 'utf8')
    expect(status).toMatch(/^\d{10} alphi-\d{8}T\d{6}Z\.dump\.cms [0-9a-f]{64}\n$/)
    expect(status + r.stdout + r.stderr).not.toContain('CLAVE-SECRETA')
  })

  it('un volcado vacío no se sube y no anota éxito', () => {
    const { out, env } = baseEnv({ BACKUP_MIN_BYTES: '999999' })
    const r = run(BACKUP, env)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/pesa \d+ bytes .* no se sube/)
    expect(readdirSync(out).some((f) => f.endsWith('.cms'))).toBe(false)
    expect(existsSync(env.BACKUP_STATUS_FILE!)).toBe(false)
  })

  it('un volcado que pg_restore no puede leer no se sube', () => {
    const bad = stub('restore-bad.sh', 'exit 1')
    const { out, env } = baseEnv({ PG_RESTORE_CMD: bad })
    const r = run(BACKUP, env)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/no se puede leer con pg_restore --list/)
    expect(readdirSync(out).some((f) => f.endsWith('.cms'))).toBe(false)
  })

  it('si la subida falla no anota éxito', () => {
    const failing = stub('upload-fail.sh', 'exit 1')
    const { env } = baseEnv({ BACKUP_UPLOAD_CMD: failing })
    const r = run(BACKUP, env)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/falló la subida/)
    expect(existsSync(env.BACKUP_STATUS_FILE!)).toBe(false)
  })

  it('rechaza un archivo que trae clave privada en vez de solo el certificado', () => {
    const both = join(dir, 'both.pem')
    writeFileSync(both, readFileSync(cert, 'utf8') + readFileSync(key, 'utf8'))
    const { env } = baseEnv({ BACKUP_RECIPIENT_CERT: both })
    const r = run(BACKUP, env)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/clave privada: no debe estar en este equipo/)
  })

  it('falla con mensaje claro si falta una variable', () => {
    const { env } = baseEnv()
    delete (env as Record<string, string | undefined>).BACKUP_UPLOAD_CMD
    const r = run(BACKUP, env)
    expect(r.status).not.toBe(0)
    expect(r.stderr).toMatch(/falta BACKUP_UPLOAD_CMD/)
  })
})

describe('verify-backup-age.sh', () => {
  const statusWith = (secondsAgo: number) => {
    const f = join(mkdtempSync(join(dir, 'st-')), 'estado')
    writeFileSync(f, `${Math.floor(Date.now() / 1000) - secondsAgo} alphi-x.dump.cms ${'a'.repeat(64)}\n`)
    return f
  }

  it('acepta un respaldo reciente', () => {
    const r = run(VERIFY, { BACKUP_STATUS_FILE: statusWith(3600) })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/ok — último respaldo hace 1 h/)
  })

  it('marca VENCIDO uno de más de 26 horas', () => {
    const r = run(VERIFY, { BACKUP_STATUS_FILE: statusWith(30 * 3600) })
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/VENCIDO — último respaldo hace 30 h \(máximo 26 h\)/)
  })

  it('avisa que NO HAY respaldo si nunca se anotó uno', () => {
    const r = run(VERIFY, { BACKUP_STATUS_FILE: join(dir, 'no-existe') })
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/NO HAY respaldo registrado/)
  })

  it('un archivo de estado dañado no pasa por bueno', () => {
    const f = join(mkdtempSync(join(dir, 'st-')), 'estado')
    writeFileSync(f, 'basura sin fecha\n')
    const r = run(VERIFY, { BACKUP_STATUS_FILE: f })
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/dañado/)
  })
})
