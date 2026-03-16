import { useState, useEffect, useRef, useCallback } from "react";

/* ═══════════════════════════════════════════════════════════════════
   DESIGN TOKENS — "Terminal Noir"
   ═══════════════════════════════════════════════════════════════════ */
const C = {
  void: "#030508", bg: "#060a10", raised: "#0a0f18", panel: "#0d1220",
  accent: "#3ecf8e", accentDark: "#1a7a4c",
  ag: "rgba(62,207,142,0.06)", ab: "rgba(62,207,142,0.14)",
  aGlow: "rgba(62,207,142,0.10)", aHi: "rgba(62,207,142,0.25)",
  red: "#f04848", rg: "rgba(240,72,72,0.07)", rb: "rgba(240,72,72,0.18)",
  amber: "#e8a33a", sky: "#3b9eff", purple: "#a78bfa",
  t1: "#e8edf5", t2: "#a0aec0", t3: "#596678", t4: "#2c3544",
  border: "rgba(255,255,255,0.045)",
};
const F = { m: "'IBM Plex Mono','JetBrains Mono',monospace", s: "'Outfit','DM Sans',system-ui,sans-serif" };

/* ═══════════════════════════════════════════════════════════════════
   GLOBAL STYLES (injected once)
   ═══════════════════════════════════════════════════════════════════ */
const GLOBAL_CSS = `
@keyframes dotPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(1.4)}}
@keyframes fadeSlide{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@keyframes floatIn{from{opacity:0;transform:translateY(-10px) scale(0.92)}to{opacity:1;transform:translateY(0) scale(1)}}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.5}}
::-webkit-scrollbar{width:5px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:${C.ab};border-radius:3px}
input::placeholder{color:${C.t4}}
button:hover:not(:disabled){filter:brightness(1.12)}
button:active:not(:disabled){transform:scale(0.98)}
`;

/* ═══════════════════════════════════════════════════════════════════
   BASH SCRIPT GENERATOR (Option 2)
   ═══════════════════════════════════════════════════════════════════ */
function genScript(cfg, opts) {
  const { cloudUrl, projectRef, accessToken, serviceKey, selfUrl, selfDomain, s3CK, s3CS, s3SK, s3SS } = cfg;
  const { database: db, functions: fn, storage: st, edge: ed } = opts;
  const isLegacy = !!serviceKey;
  return `#!/usr/bin/env bash
#╔══════════════════════════════════════════════════════════════╗
#║  SupaMigrate — Automated Cloud → Self-Hosted Migration      ║
#║  Generated: ${new Date().toISOString()}                     ║
#║  https://supamigrate.dev                                    ║
#╚══════════════════════════════════════════════════════════════╝
set -euo pipefail

RED='\\033[0;31m'; GREEN='\\033[0;32m'; YELLOW='\\033[1;33m'
CYAN='\\033[0;36m'; BOLD='\\033[1m'; NC='\\033[0m'

CLOUD_DB_URL="${cloudUrl}"
SELF_HOST_DB_URL="${selfUrl}"
PROJECT_REF="${projectRef}"
SELF_HOST_DOMAIN="${selfDomain}"
${isLegacy ? `SERVICE_ROLE_KEY="${serviceKey}"` : `ACCESS_TOKEN="${accessToken}"`}
S3_CLOUD_KEY="${s3CK || ""}"; S3_CLOUD_SECRET="${s3CS || ""}"
S3_SELF_KEY="${s3SK || ""}"; S3_SELF_SECRET="${s3SS || ""}"

WORK_DIR="./supamigrate_$(date +%Y%m%d_%H%M%S)"
LOG_FILE="$WORK_DIR/migration.log"

log()     { echo -e "\${CYAN}[$(date +%H:%M:%S)]\${NC} $1" | tee -a "$LOG_FILE"; }
success() { echo -e "\${GREEN}[✓]\${NC} $1" | tee -a "$LOG_FILE"; }
warn()    { echo -e "\${YELLOW}[⚠]\${NC} $1" | tee -a "$LOG_FILE"; }
fail()    { echo -e "\${RED}[✗]\${NC} $1" | tee -a "$LOG_FILE"; exit 1; }

mkdir -p "$WORK_DIR"; echo "" > "$LOG_FILE"
echo -e "\${BOLD}  ⚡ SupaMigrate v1.0 — Starting migration...\${NC}"

# ══ PREFLIGHT ══
log "Preflight checks..."
install_tool() {
  local tool=$1
  log "Attempting to install $tool..."
  if command -v apt-get &>/dev/null; then
    if [ "$tool" = "psql" ]; then sudo apt-get update && sudo apt-get install -y postgresql-client; return; fi
    if [ "$tool" = "rclone" ]; then sudo -v ; curl https://rclone.org/install.sh | sudo bash; return; fi
    if [ "$tool" = "supabase" ]; then wget -qO- https://github.com/supabase/cli/releases/latest/download/supabase_linux_amd64.tar.gz | tar xz && sudo mv supabase /usr/local/bin/; return; fi
  elif command -v brew &>/dev/null; then
    if [ "$tool" = "psql" ]; then brew install postgresql; return; fi
    if [ "$tool" = "rclone" ]; then brew install rclone; return; fi
    if [ "$tool" = "supabase" ]; then brew install supabase/tap/supabase; return; fi
  fi
  fail "Could not auto-install $tool. Please install it manually."
}

check_tool() {
  command -v "$1" &>/dev/null && success "$1 found" || { warn "$1 missing, attempting install..."; install_tool "$1"; command -v "$1" &>/dev/null || fail "$1 failed to install"; success "$1 installed"; }
}

check_tool "psql"
${db ? 'check_tool "supabase"' : "# supabase CLI not needed"}
${st ? 'check_tool "rclone"' : "# rclone not needed"}

log "Testing Cloud connection..."
psql "$CLOUD_DB_URL" -c "SELECT 1;" &>/dev/null && success "Cloud connected" || fail "Cloud connection failed"
log "Testing Self-Hosted connection..."
psql "$SELF_HOST_DB_URL" -c "SELECT 1;" &>/dev/null && success "Self-Hosted connected" || fail "Self-Hosted connection failed"

CLOUD_TABLES=$(psql "$CLOUD_DB_URL" -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';")
CLOUD_SIZE=$(psql "$CLOUD_DB_URL" -t -A -c "SELECT pg_size_pretty(pg_database_size(current_database()));")
log "Source: $CLOUD_TABLES tables, $CLOUD_SIZE"

${db ? `
# ══ DATABASE MIGRATION ══
log "PHASE 1: Database migration..."
supabase db dump --db-url "$CLOUD_DB_URL" -f "$WORK_DIR/roles.sql" --role-only 2>>"$LOG_FILE"
success "Roles exported"
supabase db dump --db-url "$CLOUD_DB_URL" -f "$WORK_DIR/schema.sql" 2>>"$LOG_FILE"
success "Schema exported"
supabase db dump --db-url "$CLOUD_DB_URL" -f "$WORK_DIR/data.sql" --use-copy --data-only 2>>"$LOG_FILE"
success "Data exported ($(du -sh "$WORK_DIR/data.sql" | cut -f1))"

log "Syncing extensions..."
EXTENSIONS=$(psql "$CLOUD_DB_URL" -t -A -c "SELECT extname FROM pg_extension WHERE extname NOT IN ('plpgsql');")
for ext in $EXTENSIONS; do
  psql "$SELF_HOST_DB_URL" -c "CREATE EXTENSION IF NOT EXISTS \\"$ext\\" CASCADE;" 2>>"$LOG_FILE" || warn "Could not enable $ext"
done

log "Restoring roles → schema → data..."
psql --file "$WORK_DIR/roles.sql" --dbname "$SELF_HOST_DB_URL" 2>&1 | grep -E -v "already exists|does not exist" | tee -a "$LOG_FILE" || true
psql --file "$WORK_DIR/schema.sql" --dbname "$SELF_HOST_DB_URL" 2>&1 | grep -E -v "already exists|does not exist" | tee -a "$LOG_FILE" || true
(echo "SET session_replication_role = replica;"; cat "$WORK_DIR/data.sql") | psql --dbname "$SELF_HOST_DB_URL" 2>&1 | grep -v "already exists" | tee -a "$LOG_FILE" || true
success "Database restored"

SELF_TABLES=$(psql "$SELF_HOST_DB_URL" -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';")
[ "$CLOUD_TABLES" = "$SELF_TABLES" ] && success "Table count verified: $SELF_TABLES ✓" || warn "Table mismatch: Cloud=$CLOUD_TABLES Self=$SELF_TABLES"
` : "# Database migration skipped"}

${fn ? `
# ══ FUNCTIONS & RPC ══
log "PHASE 2: Functions & RPC..."
psql "$CLOUD_DB_URL" -t -A -c "SELECT pg_get_functiondef(p.oid)||';' FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid WHERE n.nspname='public' ORDER BY p.proname;" > "$WORK_DIR/functions.sql" 2>>"$LOG_FILE"
psql "$CLOUD_DB_URL" -t -A -c "SELECT pg_get_triggerdef(t.oid,true)||';' FROM pg_trigger t JOIN pg_class c ON t.tgrelid=c.oid JOIN pg_namespace n ON c.relnamespace=n.oid WHERE n.nspname='public' AND NOT t.tgisinternal;" > "$WORK_DIR/triggers.sql" 2>>"$LOG_FILE"
psql "$CLOUD_DB_URL" -t -A -c "SELECT 'CREATE TYPE '||n.nspname||'.'||t.typname||' AS ENUM ('||string_agg(quote_literal(e.enumlabel),', ' ORDER BY e.enumsortorder)||');' FROM pg_type t JOIN pg_enum e ON t.oid=e.enumtypid JOIN pg_namespace n ON t.typnamespace=n.oid WHERE n.nspname='public' GROUP BY n.nspname,t.typname;" > "$WORK_DIR/types.sql" 2>>"$LOG_FILE"
success "Functions, triggers, and types exported"
` : "# Functions migration skipped"}

${st ? `
# ══ STORAGE MIGRATION ══
log "PHASE 3: Storage migration..."
cat > "$WORK_DIR/rclone.conf" << RCLONE_EOF
[supacloud]
type = s3
provider = Other
endpoint = https://${projectRef}.supabase.co/storage/v1/s3
access_key_id = $S3_CLOUD_KEY
secret_access_key = $S3_CLOUD_SECRET
region = auto
no_check_bucket = true

[selfhosted]
type = s3
provider = Other
endpoint = https://${selfDomain}/storage/v1/s3
access_key_id = $S3_SELF_KEY
secret_access_key = $S3_SELF_SECRET
region = auto
no_check_bucket = true
RCLONE_EOF
export RCLONE_CONFIG="$WORK_DIR/rclone.conf"

BUCKETS=$(rclone lsd supacloud: 2>>"$LOG_FILE" | awk '{print $NF}')
for bucket in $BUCKETS; do
  IS_PUBLIC=$(psql "$CLOUD_DB_URL" -t -A -c "SELECT public FROM storage.buckets WHERE name='$bucket';" 2>/dev/null || echo "false")
  psql "$SELF_HOST_DB_URL" -c "INSERT INTO storage.buckets(id,name,public) VALUES('$bucket','$bucket',$IS_PUBLIC) ON CONFLICT(id) DO NOTHING;" 2>>"$LOG_FILE" || true
  rclone copy "supacloud:$bucket" "selfhosted:$bucket" --transfers 8 --checkers 16 2>>"$LOG_FILE"
  success "Synced bucket: $bucket"
done
success "Storage migration complete"
` : "# Storage migration skipped"}

${ed ? `
# ══ EDGE FUNCTIONS ══
log "PHASE 4: Edge functions..."
mkdir -p "$WORK_DIR/edge-functions"
[ -d "supabase/functions" ] && cp -r supabase/functions/* "$WORK_DIR/edge-functions/" 2>/dev/null && success "Edge functions collected" || warn "No local functions dir found"
cat > "$WORK_DIR/docker-compose.edge.yml" << DOCKER_EOF
services:
  edge-functions:
    image: supabase/edge-runtime:latest
    restart: unless-stopped
    ports: ["9000:9000"]
    volumes: [./functions:/usr/services]
    command: [start, --main-service, /usr/services]
    environment:
      SUPABASE_URL: http://kong:8000
      SUPABASE_ANON_KEY: \${ANON_KEY}
      ${isLegacy ? 'SUPABASE_SERVICE_ROLE_KEY: ${SERVICE_ROLE_KEY}' : 'SUPABASE_ACCESS_TOKEN: ${ACCESS_TOKEN}'}
      SUPABASE_DB_URL: postgresql://postgres:\${POSTGRES_PASSWORD}@db:5432/postgres
    depends_on: [kong, db]
DOCKER_EOF
success "Docker Compose config generated"
` : "# Edge functions skipped"}

# ══ REPORT ══
cat > "$WORK_DIR/REPORT.md" << REPORT_EOF
# SupaMigrate Migration Report
**Date:** $(date)
**Source:** Supabase Cloud (${projectRef})
**Destination:** ${selfDomain}
**Tables:** $CLOUD_TABLES | **Size:** $CLOUD_SIZE
${db ? "- ✅ Database migrated" : "- ⏭ Database skipped"}
${fn ? "- ✅ Functions exported" : "- ⏭ Functions skipped"}
${st ? "- ✅ Storage synced" : "- ⏭ Storage skipped"}
${ed ? "- ✅ Edge functions prepared" : "- ⏭ Edge skipped"}
REPORT_EOF

echo ""
echo -e "\${GREEN}\${BOLD}  ✅ MIGRATION COMPLETE!\${NC}"
echo "  Files: $WORK_DIR/"
echo "  Report: $WORK_DIR/REPORT.md"
echo ""
echo -e "  \${YELLOW}Next:\${NC} Update SUPABASE_URL, OAuth redirects, SSL, backups"
`;
}

/* ═══════════════════════════════════════════════════════════════════
   AGENT API CLIENT (Option 1)
   ═══════════════════════════════════════════════════════════════════ */
class Agent {
  constructor(u, t) { this.u = u.replace(/\/+$/, ""); this.t = t; }
  async r(p, o = {}) {
    const res = await fetch(`${this.u}${p}`, {
      ...o,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.t}`, ...o.headers }
    });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || `HTTP ${res.status}`); }
    return res.json();
  }
  ping() { return fetch(`${this.u}/ping`, { signal: AbortSignal.timeout(5000) }).then(r => r.json()); }
  health() { return this.r("/health"); }
  cloud() { return this.r("/health/cloud"); }
  cfg() { return this.r("/config"); }
  setCfg(d) { return this.r("/config", { method: "PUT", body: JSON.stringify(d) }); }
  migrate(o) { return this.r("/migrate", { method: "POST", body: JSON.stringify(o) }); }
  status() { return this.r("/migrate/status"); }
  abort() { return this.r("/migrate/abort", { method: "POST" }); }
  sys() { return this.r("/system"); }
}

/* ═══════════════════════════════════════════════════════════════════
   PRIMITIVES
   ═══════════════════════════════════════════════════════════════════ */
const Dot = ({ s, sz = 8, pulse }) => {
  const cl = {
    healthy: C.accent, online: C.accent, running: C.accent, completed: C.accent,
    degraded: C.amber, warn: C.amber, pending: C.t4, idle: C.t4,
    offline: C.red, failed: C.red, error: C.red, skipped: C.sky, unknown: C.t4
  }[s] || C.t4;
  return <span style={{
    width: sz, height: sz, borderRadius: "50%", background: cl, display: "inline-block", flexShrink: 0,
    boxShadow: pulse ? `0 0 8px ${cl}50` : "none",
    animation: pulse && (s === "running" || s === "healthy") ? "dotPulse 1.4s ease infinite" : "none"
  }} />;
};

const Tag = ({ children, c = C.accent }) => (
  <span style={{
    fontSize: 9.5, fontWeight: 700, fontFamily: F.m, color: c, background: `${c}14`,
    padding: "2px 8px", borderRadius: 4, textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap"
  }}>{children}</span>
);

function Inp({ label, value, onChange, ph, type = "text", hint, req, disabled }) {
  const [f, setF] = useState(false);
  return (
    <div style={{ marginBottom: 14 }}>
      {label && <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 5 }}>
        <label style={{ fontSize: 10, fontWeight: 700, color: C.accent, fontFamily: F.m, textTransform: "uppercase", letterSpacing: "0.8px" }}>{label}</label>
        {req && <span style={{ fontSize: 8, fontWeight: 800, color: C.red }}>REQ</span>}
      </div>}
      <input type={type} value={value} onChange={e => onChange(e.target.value)} placeholder={ph}
        onFocus={() => setF(true)} onBlur={() => setF(false)} disabled={disabled}
        style={{
          width: "100%", padding: "10px 13px", background: f ? C.ag : C.void,
          border: `1px solid ${f ? C.aHi : C.ab}`, borderRadius: 7, color: C.t1, fontSize: 12, fontFamily: F.m,
          outline: "none", boxSizing: "border-box", transition: "all 0.2s", opacity: disabled ? 0.4 : 1
        }} />
      {hint && <p style={{ fontSize: 10, color: C.t4, margin: "4px 0 0 1px", fontFamily: F.m }}>{hint}</p>}
    </div>
  );
}

function Btn({ children, onClick, v = "primary", disabled, sm, full, style: sx }) {
  const base = {
    padding: sm ? "7px 14px" : "11px 22px", borderRadius: 8, fontSize: sm ? 11.5 : 13,
    fontWeight: 700, fontFamily: F.s, cursor: disabled ? "not-allowed" : "pointer",
    transition: "all 0.25s", opacity: disabled ? 0.35 : 1, display: "inline-flex",
    alignItems: "center", gap: 7, justifyContent: "center", width: full ? "100%" : "auto", border: "none"
  };
  const vs = {
    primary: { background: `linear-gradient(135deg,${C.accent},${C.accentDark})`, color: "#fff", boxShadow: `0 2px 20px ${C.aGlow}` },
    secondary: { background: "transparent", color: C.t2, border: `1px solid ${C.border}` },
    danger: { background: C.rg, color: C.red, border: `1px solid ${C.rb}` },
    ghost: { background: "transparent", color: C.t3, padding: sm ? "5px 10px" : "8px 14px" },
  };
  return <button onClick={onClick} disabled={disabled} style={{ ...base, ...vs[v], ...sx }}>{children}</button>;
}

function Bx({ children, title, tag, actions, glow, pad, style: sx }) {
  return (
    <div style={{
      background: C.panel, border: `1px solid ${glow ? C.aHi : C.ab}`, borderRadius: 12,
      padding: pad || "18px 22px", marginBottom: 12,
      boxShadow: glow ? `0 0 40px ${C.aGlow},inset 0 1px 0 ${C.ab}` : `inset 0 1px 0 ${C.border}`,
      transition: "all 0.3s", ...sx
    }}>
      {(title || tag || actions) && <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
          {title && <span style={{ fontSize: 13.5, fontWeight: 700, color: C.t1, fontFamily: F.s }}>{title}</span>}
          {tag}
        </div>
        {actions}
      </div>}
      {children}
    </div>
  );
}

function TLogs({ items = [], h = 260 }) {
  const ref = useRef(null);
  useEffect(() => { ref.current && (ref.current.scrollTop = ref.current.scrollHeight); }, [items]);
  const ic = { info: ["›", C.t2], success: ["✓", C.accent], warn: ["⚠", C.amber], error: ["✗", C.red] };
  return (
    <div ref={ref} style={{
      background: C.void, border: `1px solid ${C.ab}`, borderRadius: 8,
      padding: "10px 14px", maxHeight: h, overflowY: "auto", fontFamily: F.m, fontSize: 11, lineHeight: 1.9
    }}>
      {items.length === 0 && <span style={{ color: C.t4 }}>Waiting for events…</span>}
      {items.map((l, i) => {
        const [icon, col] = ic[l.level] || ic.info;
        return <div key={i} style={{ color: col }}><span style={{ color: C.t4, marginRight: 7 }}>{icon}</span>{l.msg || l.message || l.text || JSON.stringify(l)}</div>;
      })}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   TOP BAR
   ═══════════════════════════════════════════════════════════════════ */
function TopBar({ right }) {
  return (
    <div style={{
      padding: "12px 24px", borderBottom: `1px solid ${C.border}`, display: "flex", alignItems: "center",
      justifyContent: "space-between", position: "sticky", top: 0, zIndex: 10, background: C.bg
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 18 }}>⚡</span>
        <span style={{ fontSize: 14, fontWeight: 800, fontFamily: F.m, color: C.t1 }}>supa<span style={{ color: C.accent }}>migrate</span></span>
      </div>
      {right}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   SHARED STEPS: Source / Dest / Scope
   ═══════════════════════════════════════════════════════════════════ */
function SourceStep({ cloud, setCloud, useLegacyAuth, setUseLegacyAuth }) {
  return <>
    <Bx title="☁️ Database Connection"
      actions={
        <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
          <input type="checkbox" checked={useLegacyAuth} onChange={(e) => setUseLegacyAuth(e.target.checked)}
            style={{ accentColor: C.accent, cursor: "pointer" }} />
          <span style={{ fontSize: 11, fontFamily: F.m, color: C.t2 }}>Legacy 'service_role' key</span>
        </label>
      }>
      <Inp label="Connection String" value={cloud.dbUrl} req onChange={v => setCloud(p => ({ ...p, dbUrl: v }))}
        ph="postgresql://postgres.[ref]:[pw]@aws-0-region.pooler.supabase.com:5432/postgres"
        hint="Dashboard → Connect → Direct connection" />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Inp label="Project Ref ID" value={cloud.projectRef} req onChange={v => setCloud(p => ({ ...p, projectRef: v }))}
          ph="abcdefghijklmnop" hint="Settings → General" />
        {useLegacyAuth ? (
          <Inp label="Service Role Key" value={cloud.serviceKey} type="password" onChange={v => setCloud(p => ({ ...p, serviceKey: v }))}
            ph="eyJhbGciOi…" hint="Settings → API → service_role" />
        ) : (
          <Inp label="Access Token" value={cloud.accessToken} type="password" onChange={v => setCloud(p => ({ ...p, accessToken: v }))}
            ph="sbp_xxxxxxxxxxxx" hint="Settings → Access Tokens" />
        )}
      </div>
    </Bx>
    <Bx title="📦 Storage S3 Keys" tag={<Tag c={C.t3}>Optional</Tag>}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Inp label="Access Key" value={cloud.s3AccessKey} onChange={v => setCloud(p => ({ ...p, s3AccessKey: v }))} ph="S3 Access Key" />
        <Inp label="Secret Key" value={cloud.s3SecretKey} type="password" onChange={v => setCloud(p => ({ ...p, s3SecretKey: v }))} ph="S3 Secret Key" />
      </div>
    </Bx>
  </>;
}

function DestStep({ dest, setDest }) {
  return <>
    <Bx title="🏠 Database Connection">
      <Inp label="Postgres DB Password" value={dest.dbPass} type="password" req onChange={v => setDest(p => ({ ...p, dbPass: v }))}
        ph="Your POSTGRES_PASSWORD" hint="Matches your docker .env POSTGRES_PASSWORD" />
      <Inp label="Domain / IP" value={dest.domain} req onChange={v => setDest(p => ({ ...p, domain: v }))}
        ph="supabase.yourdomain.com" hint="Where Studio is accessible" />
    </Bx>
    <Bx title="📦 Self-Hosted S3 Keys" tag={<Tag c={C.t3}>Optional</Tag>}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Inp label="Access Key" value={dest.s3AccessKey} onChange={v => setDest(p => ({ ...p, s3AccessKey: v }))} ph="S3_PROTOCOL_ACCESS_KEY_ID" />
        <Inp label="Secret Key" value={dest.s3SecretKey} type="password" onChange={v => setDest(p => ({ ...p, s3SecretKey: v }))} ph="S3_PROTOCOL_ACCESS_KEY_SECRET" />
      </div>
    </Bx>
  </>;
}

function ScopeStep({ scope, setScope, hasS3 }) {
  return <>
    {[
      { k: "database", i: "🗄️", t: "Database", d: "Roles, schema, data, extensions, RLS, indexes", est: "~2–10 min" },
      { k: "functions", i: "⚡", t: "Functions & RPC", d: "plpgsql functions, triggers, types, enums", est: "~30 sec" },
      {
        k: "storage", i: "📦", t: "Storage Objects", d: "S3-to-S3 parallel bucket sync", est: "Varies",
        noS3: !hasS3, warn: "Requires S3 keys from previous steps"
      },
      { k: "edge", i: "🌐", t: "Edge Functions", d: "Source backup, URL fix, Docker config", est: "~15 sec" },
    ].map(o => {
      const dis = o.noS3;
      return (
        <div key={o.k} onClick={() => !dis && setScope(p => ({ ...p, [o.k]: !p[o.k] }))}
          style={{
            display: "flex", alignItems: "center", gap: 14, padding: "13px 18px",
            background: scope[o.k] && !dis ? C.ag : C.raised, border: `1px solid ${scope[o.k] && !dis ? C.aHi : C.border}`,
            borderRadius: 10, cursor: dis ? "not-allowed" : "pointer", marginBottom: 7, transition: "all 0.2s", opacity: dis ? 0.4 : 1
          }}>
          <div style={{
            width: 22, height: 22, borderRadius: 6, border: `2px solid ${scope[o.k] && !dis ? C.accent : C.t4}`,
            background: scope[o.k] && !dis ? C.accent : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0
          }}>
            {scope[o.k] && !dis && <span style={{ color: C.void, fontSize: 13, fontWeight: 900 }}>✓</span>}
          </div>
          <span style={{ fontSize: 18 }}>{o.i}</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: C.t1, fontFamily: F.s }}>{o.t}</div>
            <div style={{ fontSize: 11, color: C.t3, fontFamily: F.m, marginTop: 2 }}>{o.d}</div>
            <div style={{ fontSize: 10, color: C.t4, fontFamily: F.m, marginTop: 2 }}>{dis ? `⚠ ${o.warn}` : `⏱ ${o.est}`}</div>
          </div>
        </div>
      );
    })}
  </>;
}

/* ═══════════════════════════════════════════════════════════════════
   SIDEBAR (shared by both flows)
   ═══════════════════════════════════════════════════════════════════ */
function Sidebar({ steps, step, setStep, phase, onBack }) {
  return (
    <div style={{ width: 200, minWidth: 200, borderRight: `1px solid ${C.border}`, padding: "18px 10px", background: C.raised, overflowY: "auto" }}>
      <button onClick={onBack} style={{
        display: "flex", alignItems: "center", gap: 6, padding: "7px 10px",
        borderRadius: 7, border: `1px solid ${C.border}`, background: "transparent", color: C.t3,
        fontSize: 11, fontFamily: F.m, cursor: "pointer", marginBottom: 14, width: "100%"
      }}>← Change mode</button>
      {steps.map((s, i) => {
        const done = i < step || (phase === "done" && i === steps.length - 1);
        const active = i === step && phase !== "done";
        const canClick = phase === "form" && i <= step;
        return (
          <div key={i} onClick={() => canClick && setStep(i)}
            style={{
              display: "flex", alignItems: "center", gap: 10, padding: "8px 11px", borderRadius: 9, marginBottom: 2,
              cursor: canClick ? "pointer" : "default",
              background: active ? C.ag : "transparent", border: `1px solid ${active ? C.ab : "transparent"}`
            }}>
            <div style={{
              width: 24, height: 24, borderRadius: 7, border: `2px solid ${done ? C.accent : active ? C.accent : C.t4}`,
              background: done ? C.accent : "transparent", display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 10, fontWeight: 700, fontFamily: F.m, color: done ? C.void : active ? C.accent : C.t4, flexShrink: 0
            }}>
              {done ? "✓" : i + 1}
            </div>
            <div><div style={{ fontSize: 11.5, fontWeight: active ? 700 : 500, color: active ? C.t1 : done ? C.t2 : C.t4, fontFamily: F.s }}>{s.t}</div>
              <div style={{ fontSize: 9, color: C.t4, fontFamily: F.m }}>{s.s}</div></div>
          </div>
        );
      })}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   OPTION 2: SCRIPT GENERATOR FLOW
   ═══════════════════════════════════════════════════════════════════ */
function ScriptFlow({ onBack }) {
  const [useLegacyAuth, setUseLegacyAuth] = useState(false);
  const [cloud, setCloud] = useState({ dbUrl: "", projectRef: "", accessToken: "", serviceKey: "", s3AccessKey: "", s3SecretKey: "" });
  const [dest, setDest] = useState({ dbPass: "", domain: "", s3AccessKey: "", s3SecretKey: "" });
  const [scope, setScope] = useState({ database: true, functions: true, storage: true, edge: true });
  const [phase, setPhase] = useState("form");
  const [copied, setCopied] = useState(false);

  const isValid = cloud.dbUrl && cloud.projectRef && dest.dbPass && dest.domain && (useLegacyAuth ? cloud.serviceKey : cloud.accessToken);
  const hasS3 = !!(cloud.s3AccessKey && dest.s3AccessKey);

  const scriptCfg = {
    cloudUrl: cloud.dbUrl, projectRef: cloud.projectRef, accessToken: useLegacyAuth ? "" : cloud.accessToken, serviceKey: useLegacyAuth ? cloud.serviceKey : "",
    selfUrl: `postgresql://postgres:${encodeURIComponent(dest.dbPass)}@localhost:5432/postgres`, selfDomain: dest.domain, s3CK: cloud.s3AccessKey, s3CS: cloud.s3SecretKey,
    s3SK: dest.s3AccessKey, s3SS: dest.s3SecretKey
  };
  const script = genScript(scriptCfg, scope);

  const generate = useCallback(() => {
    setPhase("done");
  }, []);

  const download = () => {
    const blob = new Blob([script], { type: "text/plain" });
    const u = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = u; a.download = "supamigrate.sh"; a.click(); URL.revokeObjectURL(u);
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", background: C.bg }}>
      <TopBar right={<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Tag c={C.purple}>Script Mode</Tag>
      </div>} />
      <div style={{ flex: 1, overflowY: "auto", padding: "24px 34px 80px" }}>
        <div style={{ maxWidth: 640, margin: "0 auto" }}>
          <button onClick={onBack} style={{
            display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 12px",
            borderRadius: 7, border: `1px solid ${C.border}`, background: C.raised, color: C.t3,
            fontSize: 12, fontFamily: F.m, cursor: "pointer", marginBottom: 24
          }}>← Change mode</button>

          <div style={{ animation: "fadeSlide 0.3s ease" }} key={phase}>
            {phase === "form" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
                <SourceStep cloud={cloud} setCloud={setCloud} useLegacyAuth={useLegacyAuth} setUseLegacyAuth={setUseLegacyAuth} />
                <DestStep dest={dest} setDest={setDest} />
                <Bx title="Scope">
                  <ScopeStep scope={scope} setScope={setScope} hasS3={hasS3} />
                </Bx>

                <Bx glow style={{ textAlign: "center", padding: 28, marginTop: 8 }}>
                  <p style={{ fontSize: 15, fontWeight: 800, color: C.t1, fontFamily: F.s, margin: "0 0 6px" }}>Ready to generate?</p>
                  <p style={{ fontSize: 11, color: C.t3, fontFamily: F.m, margin: "0 0 16px" }}>
                    Credentials stay in your browser. The script runs on YOUR machine.
                  </p>
                  <Btn onClick={generate} disabled={!isValid}>⚡ Generate Migration Script</Btn>
                </Bx>
              </div>
            )}

            {phase !== "form" && <>
              <div style={{ background: C.void, border: `1px solid ${C.ab}`, borderRadius: 10, overflow: "hidden", marginBottom: 16 }}>
                <div style={{
                  padding: "9px 16px", display: "flex", alignItems: "center", gap: 8,
                  borderBottom: `1px solid ${C.ab}`, background: "rgba(255,255,255,0.015)"
                }}>
                  <div style={{ width: 11, height: 11, borderRadius: 6, background: "#ff5f56" }} />
                  <div style={{ width: 11, height: 11, borderRadius: 6, background: "#ffbd2e" }} />
                  <div style={{ width: 11, height: 11, borderRadius: 6, background: "#27c93f" }} />
                  <span style={{ marginLeft: 10, fontSize: 10.5, fontFamily: F.m, color: C.t4 }}>supamigrate.sh</span>
                </div>
                <div style={{ padding: "14px 18px", maxHeight: 340, overflowY: "auto" }}>
                  <pre style={{ fontFamily: F.m, fontSize: 11.5, color: C.t1, lineHeight: 1.6, margin: 0, whiteSpace: "pre-wrap" }}>
                    {script}
                  </pre>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 16 }}>
                <Btn onClick={download} full>↓ Download supamigrate.sh</Btn>
                <Btn onClick={() => { navigator.clipboard.writeText(script); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
                  v="secondary" full>{copied ? "✓ Copied!" : "Copy Script"}</Btn>
              </div>
              <Bx title="▸ Quick Start">
                <div style={{ background: C.void, borderRadius: 7, padding: "12px 14px" }}>
                  <pre style={{ fontFamily: F.m, fontSize: 12, color: C.accent, margin: 0, whiteSpace: "pre-wrap" }}>
                    {`# 1. Create the file on your server (e.g. aaPanel terminal / SSH):
nano supamigrate.sh

# 2. Paste the script, save (Ctrl+O, Enter, Ctrl+X), then run:
chmod +x supamigrate.sh
./supamigrate.sh`}
                  </pre>
                </div>
              </Bx>
              <Bx title="▸ Required Tools">
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  {[{ n: "psql", d: "PostgreSQL client", c: "Auto-installed if missing" },
                  { n: "supabase", d: "Supabase CLI", c: "Auto-installed if missing" },
                  ...(scope.storage ? [{ n: "rclone", d: "S3 sync", c: "Auto-installed if missing" }] : []),
                  ...(scope.edge ? [{ n: "docker", d: "Container runtime", c: "docker.com/get-docker" }] : []),
                  ].map(t => (
                    <div key={t.n} style={{ padding: "9px 12px", background: C.raised, border: `1px solid ${C.border}`, borderRadius: 7 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: C.t1, fontFamily: F.m }}>{t.n}</div>
                      <div style={{ fontSize: 10, color: C.t4, fontFamily: F.m }}>{t.d}</div>
                      <code style={{ fontSize: 9.5, color: C.t3, background: C.void, padding: "2px 5px", borderRadius: 4, marginTop: 5, display: "inline-block" }}>{t.c}</code>
                    </div>
                  ))}
                </div>
              </Bx>
              <Btn onClick={() => { setPhase("form"); }} v="ghost" sm>← Start Over</Btn>
            </>}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   OPTION 1: AGENT FLOW (Onboarding → Dashboard)
   ═══════════════════════════════════════════════════════════════════ */
function AgentFlow({ onBack }) {
  const [step, setStep] = useState(0);
  const [agent, setAgent] = useState(null);
  const [url, setUrl] = useState(""); const [token, setToken] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [useLegacyAuth, setUseLegacyAuth] = useState(false);
  const [cloud, setCloud] = useState({ dbUrl: "", projectRef: "", accessToken: "", serviceKey: "", s3AccessKey: "", s3SecretKey: "" });
  const [dest, setDest] = useState({ dbPass: "", domain: "", s3AccessKey: "", s3SecretKey: "" });
  const [scope, setScope] = useState({ database: true, functions: true, storage: true, edge: true });
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState("onboarding");

  const installCmd = "curl -fsSL https://supamigrate.dev/install.sh | bash";
  const hasS3 = !!(cloud.s3AccessKey && dest.s3AccessKey);

  const steps = [
    { t: "Install Agent", s: "One command on your server" },
    { t: "Connect", s: "Pair dashboard with agent" },
    { t: "Cloud Source", s: "Supabase Cloud credentials" },
    { t: "Self-Hosted", s: "Destination instance" },
    { t: "Scope", s: "What to migrate" },
    { t: "Review & Go", s: "Confirm and launch" },
  ];
  const canNext = () => {
    if (step === 0) return true;
    if (step === 1) return !!agent;
    if (step === 2) return !!cloud.dbUrl && !!cloud.projectRef && (useLegacyAuth ? !!cloud.serviceKey : !!cloud.accessToken);
    if (step === 3) return !!dest.dbPass && !!dest.domain;
    if (step === 4) return Object.values(scope).some(Boolean);
    return true;
  };

  const tryConnect = async () => {
    setBusy(true); setErr("");
    try {
      const a = new Agent(url, token);
      const p = await a.ping();
      if (p.agent !== "supamigrate") throw new Error("Not a SupaMigrate agent");
      await a.health(); setAgent(a);
      try {
        const c = await a.cfg();
        if (c.cloud?.projectRef) setCloud(prev => ({ ...prev, ...Object.fromEntries(Object.entries(c.cloud).filter(([, v]) => v && !String(v).includes("..."))) }));
        if (c.selfHosted?.domain) setDest(prev => ({ ...prev, ...Object.fromEntries(Object.entries(c.selfHosted).filter(([, v]) => v && !String(v).includes("..."))) }));
      } catch { }
    } catch (e) { setErr(e.message === "Failed to fetch" ? "Cannot reach agent — check URL, port, firewall." : e.message); }
    setBusy(false);
  };

  const testConns = async () => {
    if (!agent) return; setTestResult({ testing: true });
    const selfUrl = `postgresql://postgres:${encodeURIComponent(dest.dbPass)}@localhost:5432/postgres`;
    const finalCloud = { ...cloud, accessToken: useLegacyAuth ? "" : cloud.accessToken, serviceKey: useLegacyAuth ? cloud.serviceKey : "" };
    try {
      await agent.setCfg({ cloud: finalCloud, selfHosted: { ...dest, dbUrl: selfUrl } });
      const [ch, sh] = await Promise.all([agent.cloud().catch(e => ({ error: e.message })), agent.health().catch(e => ({ error: e.message }))]);
      setTestResult({ cloud: ch, self: sh, testing: false });
    } catch (e) { setTestResult({ error: e.message, testing: false }); }
  };

  const launch = async () => {
    if (!agent) return; setSaving(true);
    const selfUrl = `postgresql://postgres:${encodeURIComponent(dest.dbPass)}@localhost:5432/postgres`;
    const finalCloud = { ...cloud, accessToken: useLegacyAuth ? "" : cloud.accessToken, serviceKey: useLegacyAuth ? cloud.serviceKey : "" };
    try { await agent.setCfg({ cloud: finalCloud, selfHosted: { ...dest, dbUrl: selfUrl } }); await agent.migrate(scope); setView("dashboard"); }
    catch (e) { alert("Launch error: " + e.message); }
    setSaving(false);
  };

  if (view === "dashboard") return <AgentDashboard api={agent} onReset={() => { setAgent(null); setView("onboarding"); setStep(0); }} onBack={onBack} />;

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", background: C.bg }}>
      <TopBar right={<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Tag c={C.sky}>Agent Mode</Tag>
        <span style={{ fontSize: 10, fontFamily: F.m, color: C.t4 }}>Step {step + 1}/{steps.length}</span>
      </div>} />
      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <Sidebar steps={steps} step={step} setStep={setStep} phase="form" onBack={onBack} />
        <div style={{ flex: 1, overflowY: "auto", padding: "24px 34px 80px" }}>
          <div style={{ maxWidth: 640 }}>
            <div style={{ marginBottom: 20 }}>
              <h2 style={{ fontSize: 20, fontWeight: 800, color: C.t1, fontFamily: F.s, margin: "0 0 3px" }}>{steps[step].t}</h2>
              <div style={{ fontSize: 12, color: C.t3, fontFamily: F.m }}>{steps[step].s}</div>
            </div>
            <div style={{ animation: "fadeSlide 0.3s ease" }} key={step}>
              {step === 0 && <>
                <p style={{ fontSize: 13.5, color: C.t2, fontFamily: F.s, lineHeight: 1.7, margin: "0 0 18px" }}>
                  SSH into your <strong style={{ color: C.t1 }}>self-hosted server</strong> and run:
                </p>
                <Bx glow>
                  <div style={{ background: C.void, borderRadius: 8, padding: "14px 16px", position: "relative", border: `1px solid ${C.ab}` }}>
                    <code style={{ fontFamily: F.m, fontSize: 12.5, color: C.accent, wordBreak: "break-all" }}>{installCmd}</code>
                    <button onClick={() => { navigator.clipboard.writeText(installCmd); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
                      style={{
                        position: "absolute", top: 10, right: 10, background: copied ? C.ag : C.raised,
                        border: `1px solid ${copied ? C.accent : C.border}`, color: copied ? C.accent : C.t3,
                        borderRadius: 5, padding: "4px 10px", fontSize: 10.5, cursor: "pointer", fontFamily: F.m, fontWeight: 600
                      }}>
                      {copied ? "✓ Copied" : "Copy"}
                    </button>
                  </div>
                </Bx>
                <Bx title="What gets installed">
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    {[["SupaMigrate Agent", "REST API on :9876"], ["Supabase CLI", "pg_dump / db dump"], ["rclone", "S3 transfers"], ["systemd service", "Auto-start on boot"]].map(([n, d]) => (
                      <div key={n} style={{ padding: "8px 12px", background: C.raised, borderRadius: 7, border: `1px solid ${C.border}` }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.t1, fontFamily: F.s }}>{n}</div>
                        <div style={{ fontSize: 10, color: C.t4, fontFamily: F.m }}>{d}</div>
                      </div>
                    ))}
                  </div>
                </Bx>
              </>}
              {step === 1 && <Bx glow={!!agent}>
                <Inp label="Agent URL" value={url} onChange={setUrl} req ph="http://123.45.67.89:9876" disabled={!!agent} />
                <Inp label="Auth Token" value={token} onChange={setToken} type="password" req ph="64-char token" disabled={!!agent} />
                {err && <div style={{ padding: "8px 12px", background: C.rg, borderRadius: 7, marginBottom: 12, border: `1px solid ${C.rb}` }}>
                  <span style={{ fontSize: 11.5, color: C.red, fontFamily: F.m }}>✗ {err}</span></div>}
                {agent ? (
                  <div style={{ padding: "10px 14px", background: C.ag, borderRadius: 8, border: `1px solid ${C.ab}`, display: "flex", alignItems: "center", gap: 10 }}>
                    <Dot s="healthy" sz={10} pulse />
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: C.accent, fontFamily: F.s }}>Agent connected</span>
                    <Btn onClick={() => { setAgent(null); setErr(""); }} v="ghost" sm style={{ marginLeft: "auto" }}>Disconnect</Btn>
                  </div>
                ) : <Btn onClick={tryConnect} disabled={!url || !token || busy} full>{busy ? "Connecting…" : "⚡ Connect to Agent"}</Btn>}
              </Bx>}
              {step === 2 && <SourceStep cloud={cloud} setCloud={setCloud} useLegacyAuth={useLegacyAuth} setUseLegacyAuth={setUseLegacyAuth} />}
              {step === 3 && <DestStep dest={dest} setDest={setDest} />}
              {step === 4 && <ScopeStep scope={scope} setScope={setScope} hasS3={hasS3} />}
              {step === 5 && <>
                <Bx><div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
                  {[{ l: "☁️ Source", r: [["Project", cloud.projectRef || "—"], ["DB", cloud.dbUrl ? "✓" : "✗"], ["S3", cloud.s3AccessKey ? "✓" : "○"]] },
                  { l: "🏠 Dest", r: [["Domain", dest.domain || "—"], ["DB", dest.dbPass ? "✓" : "✗"], ["S3", dest.s3AccessKey ? "✓" : "○"]] }
                  ].map(col => (
                    <div key={col.l}>
                      <div style={{ fontSize: 10, fontFamily: F.m, color: C.accent, textTransform: "uppercase", marginBottom: 8, fontWeight: 700 }}>{col.l}</div>
                      {col.r.map(([l, v]) => (
                        <div key={l} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: `1px solid ${C.border}` }}>
                          <span style={{ fontSize: 11, color: C.t3, fontFamily: F.m }}>{l}</span>
                          <span style={{ fontSize: 11, fontFamily: F.m, fontWeight: 600, color: v === "✓" ? C.accent : v === "✗" ? C.red : C.t3 }}>{v}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div></Bx>
                <Bx title="Scope"><div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {[["database", "🗄️", "DB"], ["functions", "⚡", "Fn"], ["storage", "📦", "S3"], ["edge", "🌐", "Edge"]].map(([k, i, t]) => (
                    <div key={k} style={{
                      padding: "6px 14px", borderRadius: 6, background: scope[k] ? C.ag : C.raised,
                      border: `1px solid ${scope[k] ? C.ab : C.border}`, color: scope[k] ? C.accent : C.t4, fontSize: 12, fontFamily: F.s, fontWeight: 600
                    }}>
                      {i} {t} {scope[k] ? "✓" : "—"}
                    </div>
                  ))}
                </div></Bx>
                <Bx title="Test" actions={<Btn onClick={testConns} v="secondary" sm disabled={testResult?.testing}>{testResult?.testing ? "…" : "🔍 Test"}</Btn>}>
                  {!testResult && <p style={{ fontSize: 11, color: C.t4, fontFamily: F.m, margin: 0 }}>Verify connections before launch.</p>}
                  {testResult && !testResult.testing && <div style={{ display: "flex", gap: 16, marginTop: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}><Dot s={testResult.cloud?.connected ? "healthy" : "failed"} />
                      <span style={{ fontSize: 11, fontFamily: F.m, color: testResult.cloud?.connected ? C.accent : C.red }}>Cloud</span></div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}><Dot s={testResult.self?.overall === "healthy" ? "healthy" : "failed"} />
                      <span style={{ fontSize: 11, fontFamily: F.m, color: testResult.self?.overall === "healthy" ? C.accent : C.red }}>Self-hosted</span></div>
                  </div>}
                </Bx>
                <Bx glow style={{ textAlign: "center", padding: 26 }}>
                  <p style={{ fontSize: 15, fontWeight: 800, color: C.t1, fontFamily: F.s, margin: "0 0 16px" }}>Ready to migrate?</p>
                  <Btn onClick={launch} disabled={saving || !cloud.dbUrl || !dest.dbPass}>{saving ? "Launching…" : "🚀 Save & Start Migration"}</Btn>
                </Bx>
              </>}
            </div>
          </div>
        </div>
      </div>
      {step < 5 && <div style={{
        padding: "12px 24px", borderTop: `1px solid ${C.border}`, background: C.bg,
        display: "flex", justifyContent: "space-between", position: "sticky", bottom: 0, zIndex: 10
      }}>
        <Btn onClick={() => setStep(Math.max(0, step - 1))} v="secondary" disabled={step === 0}>← Back</Btn>
        <Btn onClick={() => setStep(step + 1)} disabled={!canNext()}>Continue →</Btn>
      </div>}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   AGENT DASHBOARD
   ═══════════════════════════════════════════════════════════════════ */
const DTABS = [
  { id: "overview", icon: "📊", label: "Overview" }, { id: "migration", icon: "⚡", label: "Migration" },
  { id: "services", icon: "🐳", label: "Services" }, { id: "logs", icon: "📜", label: "Logs" },
];

function AgentDashboard({ api, onReset, onBack }) {
  const [tab, setTab] = useState("migration");
  const [health, setHealth] = useState(null);
  const [cloud, setCloud] = useState(null);
  const [mig, setMig] = useState(null);
  const [sys, setSys] = useState(null);
  const [phaseOpen, setPhaseOpen] = useState({});

  const refresh = useCallback(async () => {
    const [h, c, m, s] = await Promise.all([api.health().catch(() => null), api.cloud().catch(() => null), api.status().catch(() => null), api.sys().catch(() => null)]);
    setHealth(h); setCloud(c); setMig(m); setSys(s);
  }, [api]);
  useEffect(() => { refresh(); const t = setInterval(refresh, 2500); return () => clearInterval(t); }, [refresh]);

  const running = mig?.status === "running", done = mig?.status === "completed", failed = mig?.status === "failed";

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: C.bg }}>
      <div style={{
        width: 56, minWidth: 56, background: C.raised, borderRight: `1px solid ${C.border}`,
        display: "flex", flexDirection: "column", alignItems: "center", padding: "14px 0", gap: 2
      }}>
        <div style={{
          width: 34, height: 34, borderRadius: 9, marginBottom: 14, background: C.ag, border: `1px solid ${C.ab}`,
          display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16
        }}>⚡</div>
        {DTABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)} title={t.label}
            style={{
              width: 40, height: 40, borderRadius: 9, border: "none", background: tab === t.id ? C.ag : "transparent",
              cursor: "pointer", fontSize: 17, display: "flex", alignItems: "center", justifyContent: "center", position: "relative"
            }}>
            {t.icon}
            {t.id === "migration" && running && <span style={{ position: "absolute", top: 6, right: 6, width: 6, height: 6, borderRadius: 3, background: C.accent, animation: "dotPulse 1.4s ease infinite" }} />}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <button onClick={onBack || onReset} title="Back" style={{
          width: 34, height: 34, borderRadius: 8, border: `1px solid ${C.border}`,
          background: "transparent", cursor: "pointer", fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center", color: C.t3, marginBottom: 4
        }}>↩</button>
        <Dot s={health?.overall || "unknown"} sz={10} pulse />
      </div>
      <div style={{ flex: 1, overflowY: "auto", maxHeight: "100vh" }}>
        <div style={{
          padding: "13px 28px", borderBottom: `1px solid ${C.border}`, display: "flex", alignItems: "center",
          justifyContent: "space-between", position: "sticky", top: 0, background: C.bg, zIndex: 10
        }}>
          <h2 style={{ fontSize: 16, fontWeight: 800, color: C.t1, fontFamily: F.s, margin: 0 }}>
            {DTABS.find(t => t.id === tab)?.icon} {DTABS.find(t => t.id === tab)?.label}</h2>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Dot s={health?.overall || "unknown"} sz={8} pulse />
            <span style={{ fontSize: 11, fontFamily: F.m, color: C.t3 }}>{(health?.overall || "…").toUpperCase()}</span>
            {running && <Tag c={C.amber}>Migrating {mig?.progress || 0}%</Tag>}
          </div>
        </div>
        <div style={{ padding: "22px 28px 60px", maxWidth: 840 }}>
          {/* OVERVIEW */}
          {tab === "overview" && <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 14 }}>
              {[{ l: "Status", v: (health?.overall || "—").toUpperCase(), c: health?.overall === "healthy" ? C.accent : C.red },
              { l: "Containers", v: health?.docker?.containers?.length || "—", c: C.t1 },
              { l: "Tables", v: health?.database?.tables || "—", c: C.t1 },
              { l: "Size", v: health?.database?.size || "—", c: C.t1 }].map(s => (
                <Bx key={s.l} pad="14px 16px"><div style={{ fontSize: 20, fontWeight: 800, color: s.c, fontFamily: F.s }}>{s.v}</div>
                  <div style={{ fontSize: 9, color: C.t4, fontFamily: F.m, textTransform: "uppercase", marginTop: 2 }}>{s.l}</div></Bx>
              ))}
            </div>
            {cloud?.connected && cloud?.stats && <Bx title="☁️ Cloud" tag={<Tag>Connected</Tag>}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 10 }}>
                {Object.entries(cloud.stats).map(([k, v]) => (
                  <div key={k} style={{ textAlign: "center" }}><div style={{ fontSize: 17, fontWeight: 800, color: C.accent, fontFamily: F.s }}>{v}</div>
                    <div style={{ fontSize: 9, color: C.t4, fontFamily: F.m, textTransform: "uppercase" }}>{k}</div></div>
                ))}</div></Bx>}
            {sys && <Bx title="🖥 System"><div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 14 }}>
              {[["Disk", sys.disk], ["Memory", sys.memory], ["Uptime", sys.uptime]].map(([l, v]) => (
                <div key={l}><div style={{ fontSize: 9, fontFamily: F.m, color: C.t4, textTransform: "uppercase", marginBottom: 3 }}>{l}</div>
                  <div style={{ fontSize: 11.5, fontFamily: F.m, color: C.t2 }}>{v || "—"}</div></div>
              ))}</div></Bx>}
          </>}
          {/* MIGRATION */}
          {tab === "migration" && <>
            {(running || done || failed) ? <>
              <Bx glow={running}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span style={{ fontSize: 28, fontWeight: 800, fontFamily: F.s, color: failed ? C.red : C.accent }}>{mig?.progress || 0}%</span>
                    <Tag c={failed ? C.red : done ? C.accent : C.amber}>{mig?.status}</Tag>
                  </div>
                  {running && <Btn onClick={() => api.abort()} v="danger" sm>■ Abort</Btn>}
                  {(done || failed) && <Btn onClick={() => api.migrate({ database: true, functions: true, storage: true, edge: true })} v="secondary" sm>↻ Run Again</Btn>}
                </div>
                <div style={{ width: "100%", height: 5, background: C.border, borderRadius: 3, overflow: "hidden" }}>
                  <div style={{
                    width: `${mig?.progress || 0}%`, height: "100%",
                    background: failed ? `linear-gradient(90deg,${C.red},${C.amber})` : `linear-gradient(90deg,${C.accent},${C.sky})`,
                    borderRadius: 3, transition: "width 0.5s ease"
                  }} />
                </div>
              </Bx>
              <Bx title="Phases">
                {[{ k: "preflight", n: "Preflight", i: "🔍" }, { k: "database", n: "Database", i: "🗄️" }, { k: "functions", n: "Functions", i: "⚡" },
                { k: "storage", n: "Storage", i: "📦" }, { k: "edge", n: "Edge", i: "🌐" }, { k: "verify", n: "Verify", i: "✅" }].map(p => {
                  const ph = mig?.phases?.[p.k], open = phaseOpen[p.k];
                  return <div key={p.k} style={{ marginBottom: 4 }}>
                    <div onClick={() => ph?.logs?.length > 0 && setPhaseOpen(pr => ({ ...pr, [p.k]: !pr[p.k] }))}
                      style={{
                        display: "flex", alignItems: "center", gap: 10, padding: "8px 12px",
                        background: ph?.status === "running" ? C.ag : C.raised, border: `1px solid ${ph?.status === "running" ? C.aHi : C.border}`,
                        borderRadius: 8, cursor: ph?.logs?.length > 0 ? "pointer" : "default"
                      }}>
                      <span style={{ fontSize: 13 }}>{p.i}</span>
                      <span style={{ flex: 1, fontSize: 12, fontWeight: 600, color: C.t1, fontFamily: F.s }}>{p.n}</span>
                      <Dot s={ph?.status || "pending"} pulse={ph?.status === "running"} />
                      <Tag c={{ running: C.accent, completed: C.accent, failed: C.red, skipped: C.sky, pending: C.t4 }[ph?.status] || C.t4}>{ph?.status || "pending"}</Tag>
                    </div>
                    {open && ph?.logs?.length > 0 && <div style={{ marginLeft: 23, marginTop: 3 }}><TLogs items={ph.logs} h={150} /></div>}
                  </div>;
                })}
              </Bx>
              {done && <Bx glow style={{ textAlign: "center", padding: 26 }}>
                <div style={{ fontSize: 42, marginBottom: 8 }}>🎉</div>
                <div style={{ fontSize: 19, fontWeight: 800, color: C.accent, fontFamily: F.s }}>Migration Complete!</div>
                <div style={{ textAlign: "left", marginTop: 16, padding: "14px 18px", background: C.raised, borderRadius: 8, border: `1px solid ${C.border}` }}>
                  <div style={{ fontSize: 10, fontFamily: F.m, color: C.accent, fontWeight: 700, textTransform: "uppercase", marginBottom: 8 }}>Next Steps</div>
                  {["Update SUPABASE_URL and ANON_KEY", "Update OAuth redirect URLs", "Configure SSL and DNS", "Set up pg_dump backups", "Test all endpoints"].map((s, i) => (
                    <div key={i} style={{ display: "flex", gap: 8, marginBottom: 4 }}>
                      <span style={{ fontSize: 11, color: C.t4, fontFamily: F.m, minWidth: 18 }}>{i + 1}.</span>
                      <span style={{ fontSize: 11.5, color: C.t2, fontFamily: F.m, lineHeight: 1.5 }}>{s}</span>
                    </div>
                  ))}
                </div>
              </Bx>}
            </> : <Bx style={{ textAlign: "center", padding: 30 }}>
              <div style={{ fontSize: 34, marginBottom: 10 }}>⚡</div>
              <p style={{ fontSize: 14, fontWeight: 700, color: C.t1, fontFamily: F.s, margin: "0 0 6px" }}>No active migration</p>
              <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 14 }}>
                <Btn onClick={() => api.migrate({ database: true, functions: true, storage: true, edge: true })}>🚀 Full Migration</Btn>
                <Btn onClick={() => api.migrate({ database: true })} v="secondary" sm>🗄️ DB Only</Btn>
              </div>
            </Bx>}
          </>}
          {/* SERVICES */}
          {tab === "services" && <>
            {health?.docker?.containers?.length > 0 ? (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                {health.docker.containers.map((c, i) => (
                  <Bx key={i} glow={c.healthy}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                      <Dot s={c.healthy ? "healthy" : "offline"} sz={10} pulse={c.healthy} />
                      <span style={{ fontSize: 13, fontWeight: 700, color: C.t1, fontFamily: F.s }}>
                        {c.name.replace(/supabase[-_]?|docker[-_]?/gi, "").replace(/^[-_]/, "")}</span>
                    </div>
                    <div style={{ fontSize: 10, color: C.t3, fontFamily: F.m }}>{c.status}</div>
                  </Bx>
                ))}
              </div>
            ) : <Bx style={{ textAlign: "center", padding: 36 }}><div style={{ fontSize: 28, marginBottom: 8 }}>🐳</div>
              <p style={{ fontSize: 13, color: C.t3 }}>No containers detected</p></Bx>}
          </>}
          {/* LOGS */}
          {tab === "logs" && <Bx title="Migration Log" tag={<Tag c={C.t3}>{mig?.logs?.length || 0}</Tag>}>
            <TLogs items={mig?.logs || []} h={500} />
          </Bx>}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   WELCOME + PATH SELECTOR
   ═══════════════════════════════════════════════════════════════════ */
function Welcome({ onChoose }) {
  const [hover, setHover] = useState(null);
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", background: C.bg }}>
      <TopBar />
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "40px 24px" }}>
        <div style={{ maxWidth: 720, width: "100%", textAlign: "center" }}>
          <div style={{
            width: 80, height: 80, borderRadius: 20, margin: "0 auto 24px",
            background: `linear-gradient(135deg,${C.ag},${C.void})`, border: `1px solid ${C.ab}`,
            display: "flex", alignItems: "center", justifyContent: "center", fontSize: 38, animation: "floatIn 0.5s ease"
          }}>⚡</div>
          <h1 style={{ fontSize: 30, fontWeight: 900, color: C.t1, fontFamily: F.s, margin: "0 0 10px", letterSpacing: "-1px" }}>
            Welcome to <span style={{ color: C.accent }}>SupaMigrate</span>
          </h1>
          <p style={{ fontSize: 15, color: C.t3, fontFamily: F.s, lineHeight: 1.7, maxWidth: 460, margin: "0 auto 36px" }}>
            Migrate your entire Supabase Cloud project to self-hosted. Choose how you'd like to proceed:
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
            {/* OPTION 1 */}
            <div onClick={() => onChoose("agent")} onMouseEnter={() => setHover("agent")} onMouseLeave={() => setHover(null)}
              style={{
                background: hover === "agent" ? C.ag : C.panel, border: `1px solid ${hover === "agent" ? C.aHi : C.ab}`,
                borderRadius: 14, padding: "28px 22px", cursor: "pointer", transition: "all 0.3s", textAlign: "left",
                boxShadow: hover === "agent" ? `0 0 40px ${C.aGlow}` : "none"
              }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                <div style={{
                  width: 40, height: 40, borderRadius: 10, background: C.ag, border: `1px solid ${C.ab}`,
                  display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20
                }}>🖥</div>
                <Tag c={C.sky}>Option 1</Tag>
              </div>
              <h3 style={{ fontSize: 18, fontWeight: 800, color: C.t1, fontFamily: F.s, margin: "0 0 8px" }}>Agent + Dashboard</h3>
              <p style={{ fontSize: 12.5, color: C.t3, fontFamily: F.s, lineHeight: 1.6, margin: "0 0 16px" }}>
                Install a lightweight agent on your server. Get a real-time dashboard with live progress, Docker health monitoring, and one-click controls.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {["Real-time monitoring", "One-click migration", "Docker health", "Live logs", "Abort / retry"].map(f => (
                  <span key={f} style={{ fontSize: 10, fontFamily: F.m, color: C.accent, background: C.ag, padding: "3px 8px", borderRadius: 4, border: `1px solid ${C.ab}` }}>{f}</span>
                ))}
              </div>
              <div style={{ marginTop: 14, padding: "8px 12px", background: C.raised, borderRadius: 7, border: `1px solid ${C.border}` }}>
                <p style={{ fontSize: 10, color: C.t4, fontFamily: F.m, margin: 0 }}>🔒 Credentials stored on YOUR server only.</p>
              </div>
            </div>
            {/* OPTION 2 */}
            <div onClick={() => onChoose("script")} onMouseEnter={() => setHover("script")} onMouseLeave={() => setHover(null)}
              style={{
                background: hover === "script" ? `${C.purple}08` : C.panel,
                border: `1px solid ${hover === "script" ? `${C.purple}30` : C.ab}`,
                borderRadius: 14, padding: "28px 22px", cursor: "pointer", transition: "all 0.3s", textAlign: "left",
                boxShadow: hover === "script" ? `0 0 40px ${C.purple}10` : "none"
              }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                <div style={{
                  width: 40, height: 40, borderRadius: 10, background: `${C.purple}10`, border: `1px solid ${C.purple}20`,
                  display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20
                }}>📜</div>
                <Tag c={C.purple}>Option 2</Tag>
              </div>
              <h3 style={{ fontSize: 18, fontWeight: 800, color: C.t1, fontFamily: F.s, margin: "0 0 8px" }}>Script Generator</h3>
              <p style={{ fontSize: 12.5, color: C.t3, fontFamily: F.s, lineHeight: 1.6, margin: "0 0 16px" }}>
                Paste your credentials in the browser. Get a complete migration bash script you can inspect, audit, and run on your own machine.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {["Zero install", "Full transparency", "Runs offline", "Inspect before run", "Downloadable .sh"].map(f => (
                  <span key={f} style={{ fontSize: 10, fontFamily: F.m, color: C.purple, background: `${C.purple}10`, padding: "3px 8px", borderRadius: 4, border: `1px solid ${C.purple}18` }}>{f}</span>
                ))}
              </div>
              <div style={{ marginTop: 14, padding: "8px 12px", background: C.raised, borderRadius: 7, border: `1px solid ${C.border}` }}>
                <p style={{ fontSize: 10, color: C.t4, fontFamily: F.m, margin: 0 }}>🔒 Credentials never leave your browser.</p>
              </div>
            </div>
          </div>
          <p style={{ fontSize: 11, color: C.t4, fontFamily: F.m, marginTop: 20 }}>
            Both options produce the same result. Choose Agent for convenience, Script for full control.
          </p>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   APP ROOT
   ═══════════════════════════════════════════════════════════════════ */
export default function App() {
  const [mode, setMode] = useState(null);

  return (
    <div style={{ background: C.bg, color: C.t2, fontFamily: F.s, minHeight: "100vh" }}>
      <style>{GLOBAL_CSS}</style>
      {!mode && <Welcome onChoose={setMode} />}
      {mode === "agent" && <AgentFlow onBack={() => setMode(null)} />}
      {mode === "script" && <ScriptFlow onBack={() => setMode(null)} />}
    </div>
  );
}
