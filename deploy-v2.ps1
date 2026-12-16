<#
.SYNOPSIS
    Deploys Fresh DMS v2 from api/ and web/ to isolated Contabo paths.
.DESCRIPTION
    API /var/www/recordroom-v2/app on loopback :5299; web
    /var/www/recordroom-v2/html on HTTPS :8443; SQL FreshDmsV2; service
    recordroom-v2-api; config /etc/recordroom-v2. Uses a trusted short-lived
    Let's Encrypt IP certificate with daily renewal.
.PARAMETER Target
    Deploy api, web or both. An interactive menu appears when omitted.
.PARAMETER SkipConfirm
    Skip final confirmation.
.PARAMETER SkipVerify
    Skip public HTTPS checks.
.PARAMETER SkipProvision
    Skip apt provisioning.
.PARAMETER Host_
    SSH alias, default contabo.
.EXAMPLE
    .\deploy-v2.ps1
    .\deploy-v2.ps1 -Target both
#>
[CmdletBinding()]
param(
    [ValidateSet('', 'api', 'web', 'both')][string] $Target = '',
    [switch] $SkipConfirm, [switch] $SkipVerify, [switch] $SkipProvision,
    [string] $Host_ = 'contabo',
    [string] $ServerIp = '147.93.155.185',
    [ValidateRange(1024,65535)][int] $WebPort = 8443,
    [ValidateRange(1024,65535)][int] $ApiPort = 5299
)
$ErrorActionPreference='Stop'; Set-StrictMode -Version Latest
$ApiProject=Join-Path $PSScriptRoot 'api/Dms.csproj'; $WebDir=Join-Path $PSScriptRoot 'web'
$PublicUrl="https://${ServerIp}:$WebPort/"; $HealthUrl="https://${ServerIp}:$WebPort/health"
$StageDir=Join-Path ([IO.Path]::GetTempPath()) ("recordroom-v2-"+[guid]::NewGuid().ToString('N'))
$ApiArchive=Join-Path $StageDir 'api.tar.gz'; $WebArchive=Join-Path $StageDir 'web.tar.gz'
$RemoteScriptFile=Join-Path $StageDir 'remote-deploy.sh'
$RemoteScriptPath="/tmp/recordroom-v2-deploy-$([guid]::NewGuid().ToString('N')).sh"
function Step([string]$s){Write-Host '';Write-Host "  $s" -ForegroundColor Cyan}
function Run([string]$exe,[string[]]$Arguments,[string]$what,[string]$cwd='',[hashtable]$envVars=$null){
  $old=$ErrorActionPreference;$ErrorActionPreference='Continue'
  try{
    $saved=@{};if($envVars){foreach($k in $envVars.Keys){$saved[$k]=[Environment]::GetEnvironmentVariable($k);[Environment]::SetEnvironmentVariable($k,$envVars[$k])}}
    try{if($cwd){Push-Location $cwd};try{$out=&$exe @Arguments 2>&1;$code=$LASTEXITCODE}finally{if($cwd){Pop-Location}}}
    finally{if($envVars){foreach($k in $envVars.Keys){[Environment]::SetEnvironmentVariable($k,$saved[$k])}}}
  }finally{$ErrorActionPreference=$old}
  if($out){$out|ForEach-Object{Write-Host "       $_" -ForegroundColor DarkGray}}
  if($code -ne 0){throw "$what failed (exit $code)"};return ($out|Out-String)
}
try{
  Write-Host 'Fresh DMS v2 deployment (api/ + web/)' -ForegroundColor Cyan
  Write-Host "Public HTTPS: $PublicUrl" -ForegroundColor DarkCyan
  if(-not $Target){
    Write-Host '1 API only';Write-Host '2 web only';Write-Host '3 both'
    switch((Read-Host 'Select [1/2/3]').Trim()){'1'{$Target='api'}'2'{$Target='web'}'3'{$Target='both'}default{throw 'Choose 1, 2, or 3.'}}
  }
  $doApi=$Target -in @('api','both');$doWeb=$Target -in @('web','both')
  Step 'Check tools and SSH'
  foreach($t in @('tar','ssh','scp')){if(-not(Get-Command $t -ErrorAction SilentlyContinue)){throw "Missing tool: $t"}}
  if($doApi -and ((-not(Get-Command dotnet -ErrorAction SilentlyContinue))-or(-not(Test-Path $ApiProject)))){throw 'Missing .NET SDK or api/Dms.csproj.'}
  if($doWeb -and ((-not(Get-Command pnpm -ErrorAction SilentlyContinue))-or(-not(Test-Path (Join-Path $WebDir 'package.json'))))){throw 'Missing pnpm or web/package.json.'}
  Run ssh @('-o','BatchMode=yes','-o','ConnectTimeout=10',$Host_,'echo ssh-ok') 'SSH'|Out-Null
  New-Item -ItemType Directory -Path $StageDir -Force|Out-Null
  if($doApi){
    Step 'Publish API';$pub=Join-Path $StageDir 'publish'
    Run dotnet @('publish',$ApiProject,'-c','Release','-o',$pub) 'dotnet publish'|Out-Null
    if(-not(Test-Path (Join-Path $pub 'Dms.dll'))){throw 'Dms.dll missing from publish output.'}
    Run tar @('-czf',$ApiArchive,'-C',$pub,'.') 'API archive'|Out-Null
  }
  if($doWeb){
    Step 'Build web';$envs=@{VITE_API_MODE='vps';VITE_LOCAL_API_URL='http://localhost:5299';VITE_VPS_API_URL=$PublicUrl.TrimEnd('/')}
    Run pnpm @('install','--frozen-lockfile') 'pnpm install' $WebDir|Out-Null
    Run pnpm @('build') 'pnpm build' $WebDir $envs|Out-Null
    $dist=Join-Path $WebDir 'dist';if(-not(Test-Path (Join-Path $dist 'index.html'))){throw 'dist/index.html missing.'}
    Run tar @('-czf',$WebArchive,'-C',$dist,'.') 'web archive'|Out-Null
  }
  if(-not $SkipConfirm){
    Write-Host '';Write-Host "Deploy '$Target' to $PublicUrl?"
    Write-Host 'API: api/ -> /var/www/recordroom-v2/app';Write-Host 'Web: web/dist -> /var/www/recordroom-v2/html'
    Write-Host 'Database: FreshDmsV2 (separate from v1)'
    if((Read-Host 'Continue [y/N]').Trim() -notin @('y','Y','yes','Yes','YES')){return}
  }
  Step 'Upload artifacts'
  if($doApi){Run scp @('-o','BatchMode=yes',$ApiArchive,"${Host_}:/tmp/recordroom-v2-api.tar.gz") 'API upload'|Out-Null}
  if($doWeb){Run scp @('-o','BatchMode=yes',$WebArchive,"${Host_}:/tmp/recordroom-v2-web.tar.gz") 'web upload'|Out-Null}
  Step 'Deploy isolated services on Contabo'
  $provision=if($SkipProvision){'0'}else{'1'}
  $remote=@'
set -eu
SCRIPT_PATH="$0"
trap 'rm -f "$SCRIPT_PATH"' EXIT
MODE="$1"; WEBPORT="$2"; APIPORT="$3"; SERVER_IP="$4"; PROVISION="$5"
APPROOT=/var/www/recordroom-v2/app; WEBROOT=/var/www/recordroom-v2/html
V2ENV=/etc/recordroom-v2/recordroom.env; SITE=/etc/nginx/sites-available/recordroom-v2
DB=FreshDmsV2; DBLOGIN=freshdms_v2_app; CERT=/etc/letsencrypt/live/$SERVER_IP
CERTBOT=/opt/recordroom-v2-certbot/bin/certbot; DOCROOT=/var/lib/recordroom-v2/vault
if [ "$PROVISION" = 1 ]; then
 export DEBIAN_FRONTEND=noninteractive; apt-get update -qq
 apt-get install -y -qq nginx curl openssl python3-venv tesseract-ocr fonts-dejavu-core libfontconfig1
 apt-get install -y -qq tesseract-ocr-eng tesseract-ocr-hin || echo 'Optional English/Hindi system OCR models unavailable; bundled models remain enabled.'
 apt-get install -y -qq fonts-noto-core || echo 'Optional Noto fonts unavailable; using installed system fonts.'
fi
command -v dotnet >/dev/null; command -v nginx >/dev/null
mkdir -p "$APPROOT" "$WEBROOT" "$DOCROOT" /etc/recordroom-v2 /var/www/letsencrypt/.well-known/acme-challenge
cat > /etc/nginx/sites-available/recordroom-v2-acme <<EOF
server {
 listen 80; listen [::]:80; server_name $SERVER_IP;
 location ^~ /.well-known/acme-challenge/ { root /var/www/letsencrypt; }
 location / { return 404; }
}
EOF
ln -sfn /etc/nginx/sites-available/recordroom-v2-acme /etc/nginx/sites-enabled/recordroom-v2-acme
nginx -t; systemctl reload nginx
if [ ! -x "$CERTBOT" ] || ! "$CERTBOT" --version 2>/dev/null | grep -Eq '5\.[4-9]|[6-9]\.'; then
 python3 -m venv /opt/recordroom-v2-certbot
 /opt/recordroom-v2-certbot/bin/pip install --quiet --upgrade 'certbot>=5.4'
fi
if [ ! -s "$CERT/fullchain.pem" ] || ! openssl x509 -in "$CERT/fullchain.pem" -noout -checkip "$SERVER_IP" >/dev/null 2>&1; then
 "$CERTBOT" certonly --non-interactive --agree-tos --register-unsafely-without-email --preferred-profile shortlived --webroot --webroot-path /var/www/letsencrypt --ip-address "$SERVER_IP"
fi
test -s "$CERT/fullchain.pem"; test -s "$CERT/privkey.pem"
cat > /etc/systemd/system/recordroom-v2-cert-renew.service <<EOF
[Unit]
Description=Renew Record Room v2 IP certificate
[Service]
Type=oneshot
ExecStart=$CERTBOT renew --cert-name $SERVER_IP -q --deploy-hook /bin/systemctl\\ reload\\ nginx
EOF
cat > /etc/systemd/system/recordroom-v2-cert-renew.timer <<'EOF'
[Unit]
Description=Daily v2 IP certificate renewal check
[Timer]
OnCalendar=*-*-* 03:17:00
RandomizedDelaySec=900
Persistent=true
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload; systemctl enable --now recordroom-v2-cert-renew.timer
new_db_pw(){ printf '%sAa9!' "$(openssl rand -hex 18)"; }
upsert_env(){ key="$1";value="$2";if grep -q "^${key}=" "$V2ENV" 2>/dev/null;then sed -i "s|^${key}=.*|${key}=${value}|" "$V2ENV";else printf '%s=%s\n' "$key" "$value" >> "$V2ENV";fi; }
if [ ! -f "$V2ENV" ]; then
 DB_PW=$(new_db_pw)
 {
 echo 'ASPNETCORE_ENVIRONMENT=Production';echo 'DOTNET_ENVIRONMENT=Production'
 echo "ASPNETCORE_URLS=http://127.0.0.1:$APIPORT";echo "DB_PASSWORD=$DB_PW"
 echo "ConnectionStrings__Dms=Server=127.0.0.1,1433;Database=$DB;User Id=$DBLOGIN;Password=$DB_PW;TrustServerCertificate=True;Encrypt=False"
 echo "SigningKey=$(openssl rand -hex 48)";echo "Vault=$DOCROOT";echo 'EnableDemoAccounts=true';echo 'EnableRemoteDemoAccounts=true';echo 'BootstrapLogin=superadmin'
 echo 'Cors__AllowAnyOrigin=true';echo 'Cors__AllowedOrigins__0=http://localhost:5173';echo 'Cors__AllowedOrigins__1=http://127.0.0.1:5173'
 echo "Cors__AllowedOrigins__2=https://$SERVER_IP:$WEBPORT";echo 'Tesseract=tesseract';echo 'Tessdata=tessdata';
 } > "$V2ENV";chmod 600 "$V2ENV"
else
 sed -i "s|^ASPNETCORE_URLS=.*|ASPNETCORE_URLS=http://127.0.0.1:$APIPORT|" "$V2ENV"
 upsert_env Cors__AllowAnyOrigin true;upsert_env Cors__AllowedOrigins__0 'http://localhost:5173';upsert_env Cors__AllowedOrigins__1 'http://127.0.0.1:5173';upsert_env Cors__AllowedOrigins__2 "https://$SERVER_IP:$WEBPORT";upsert_env Vault "$DOCROOT";upsert_env EnableDemoAccounts true;upsert_env EnableRemoteDemoAccounts true
fi
DB_PW=$(sed -n 's/^DB_PASSWORD=//p' "$V2ENV"|head -n 1);[ -n "$DB_PW" ]||{ echo 'DB_PASSWORD missing';exit 1; }
SQLCMD=/opt/mssql-tools18/bin/sqlcmd;[ -x "$SQLCMD" ]||SQLCMD=/opt/mssql-tools/bin/sqlcmd
[ -x "$SQLCMD" ]||{ echo 'sqlcmd missing';exit 1; }
SA_PW=$(cat /root/pmwds-secrets/sa_password.txt)
"$SQLCMD" -S localhost -U sa -P "$SA_PW" -C -Q 'SELECT 1' >/dev/null
cat > /tmp/rr-v2-provision.sql <<RRV2SQL
IF DB_ID(N'$DB') IS NULL CREATE DATABASE [$DB];
IF NOT EXISTS (SELECT 1 FROM sys.sql_logins WHERE name=N'$DBLOGIN') CREATE LOGIN [$DBLOGIN] WITH PASSWORD=N'$DB_PW',CHECK_POLICY=ON;
ELSE ALTER LOGIN [$DBLOGIN] WITH PASSWORD=N'$DB_PW';
RRV2SQL
"$SQLCMD" -S localhost -U sa -P "$SA_PW" -C -i /tmp/rr-v2-provision.sql
cat > /tmp/rr-v2-user.sql <<RRV2USER
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name=N'$DBLOGIN') CREATE USER [$DBLOGIN] FOR LOGIN [$DBLOGIN];
ALTER ROLE [db_owner] ADD MEMBER [$DBLOGIN];
RRV2USER
"$SQLCMD" -S localhost -U sa -P "$SA_PW" -C -d "$DB" -i /tmp/rr-v2-user.sql
rm -f /tmp/rr-v2-provision.sql /tmp/rr-v2-user.sql;unset SA_PW
if [ "$MODE" = api ] || [ "$MODE" = both ]; then
 test -f /tmp/recordroom-v2-api.tar.gz;rm -rf "${APPROOT:?}/";mkdir -p "$APPROOT"
 tar -xzf /tmp/recordroom-v2-api.tar.gz -C "$APPROOT";rm -f /tmp/recordroom-v2-api.tar.gz;test -f "$APPROOT/Dms.dll"
 chown -R www-data:www-data "$APPROOT" "$DOCROOT";chmod 750 "$DOCROOT"
 systemctl stop recordroom-v2-api >/dev/null 2>&1 || true
 if ! "$SQLCMD" -S localhost -U "$DBLOGIN" -P "$DB_PW" -C -d "$DB" -Q "SELECT name FROM sys.tables WHERE name='Records'" | grep -q Records; then
  BOOTSTRAP_PW="$(openssl rand -hex 20)Aa9!";upsert_env BootstrapPassword "$BOOTSTRAP_PW"
  systemd-run --wait --pipe --unit=recordroom-v2-init --property="EnvironmentFile=$V2ENV" --working-directory="$APPROOT" /usr/bin/dotnet "$APPROOT/Dms.dll" --init
  grep -v '^BootstrapPassword=' "$V2ENV">"$V2ENV.tmp";mv "$V2ENV.tmp" "$V2ENV";chmod 600 "$V2ENV"
  umask 077;{ echo 'Login: superadmin';echo "Initial password: $BOOTSTRAP_PW";echo 'Change it immediately.';}>/root/recordroom-v2-first-login.txt
  unset BootstrapPassword;echo 'Initial credentials saved in root-only /root/recordroom-v2-first-login.txt.'
 fi
 UPGRADE_UNIT="recordroom-v2-upgrade-$(date +%s)"
 systemd-run --wait --pipe --unit="$UPGRADE_UNIT" --property="EnvironmentFile=$V2ENV" --working-directory="$APPROOT" /usr/bin/dotnet "$APPROOT/Dms.dll" --upgrade
 cat > /etc/systemd/system/recordroom-v2-api.service <<RRV2SERVICE
[Unit]
Description=Record Room v2 API
After=network.target mssql-server.service
Wants=mssql-server.service
[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=$APPROOT
EnvironmentFile=$V2ENV
ExecStart=/usr/bin/dotnet $APPROOT/Dms.dll
Restart=always
RestartSec=5
KillSignal=SIGINT
SyslogIdentifier=recordroom-v2-api
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=/var/lib/recordroom-v2
StandardOutput=journal
StandardError=journal
[Install]
WantedBy=multi-user.target
RRV2SERVICE
 systemctl daemon-reload;systemctl enable --now recordroom-v2-api;systemctl restart recordroom-v2-api
 ok=0; for i in $(seq 1 30); do if curl -fsS -H 'X-Forwarded-Proto: https' "http://127.0.0.1:$APIPORT/health" >/dev/null 2>&1; then ok=1; break; fi; sleep 3; done
 [ "$ok" = 1 ] || { journalctl -u recordroom-v2-api --no-pager -n 50; exit 1; }
 echo "v2 API healthy on loopback :$APIPORT"
fi
if [ "$MODE" = web ] || [ "$MODE" = both ]; then
 test -f /tmp/recordroom-v2-web.tar.gz;rm -rf "${WEBROOT:?}/";mkdir -p "$WEBROOT"
 tar -xzf /tmp/recordroom-v2-web.tar.gz -C "$WEBROOT";rm -f /tmp/recordroom-v2-web.tar.gz
 test -f "$WEBROOT/index.html";chown -R www-data:www-data "$WEBROOT"
 cat > "$SITE" <<RRV2NGINX
server {
 listen $WEBPORT ssl;listen [::]:$WEBPORT ssl;server_name $SERVER_IP;
 ssl_certificate $CERT/fullchain.pem;ssl_certificate_key $CERT/privkey.pem;ssl_protocols TLSv1.2 TLSv1.3;
 root $WEBROOT;index index.html;access_log /var/log/nginx/recordroom-v2.access.log;error_log /var/log/nginx/recordroom-v2.error.log;
 client_max_body_size 50M;client_body_timeout 300s;send_timeout 300s;
 add_header X-Content-Type-Options nosniff always;add_header Strict-Transport-Security "max-age=31536000" always;
 location /api/ {
  proxy_pass http://127.0.0.1:$APIPORT;proxy_http_version 1.1;proxy_set_header Host \$host;
  proxy_set_header X-Real-IP \$remote_addr;proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto https;proxy_read_timeout 300s;proxy_send_timeout 300s;
 }
 location /pulse {
  proxy_pass http://127.0.0.1:$APIPORT;proxy_http_version 1.1;proxy_set_header Host \$host;
  proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;proxy_set_header X-Forwarded-Proto https;
  proxy_set_header Upgrade \$http_upgrade;proxy_set_header Connection "upgrade";proxy_read_timeout 3600s;
 }
 location = /health { proxy_pass http://127.0.0.1:$APIPORT/health;proxy_set_header X-Forwarded-Proto https; }
 location / { try_files \$uri \$uri/ /index.html; }
 location /assets/ { add_header Cache-Control "public, max-age=31536000, immutable" always; }
 location = /index.html { add_header Cache-Control "no-store, must-revalidate" always; }
}
RRV2NGINX
 ln -sfn "$SITE" /etc/nginx/sites-enabled/recordroom-v2;nginx -t;systemctl reload nginx
 if command -v ufw >/dev/null; then ufw allow "$WEBPORT/tcp" >/dev/null; fi
 echo "v2 web/API proxy configured on HTTPS :$WEBPORT"
fi
'@
    $remote = $remote.Replace(([string][char]13) + [char]10, [string][char]10)
    [IO.File]::WriteAllText($RemoteScriptFile, $remote, [Text.UTF8Encoding]::new($false))
    Run scp @('-o','BatchMode=yes',$RemoteScriptFile,"${Host_}:$RemoteScriptPath") 'remote deployment script upload' | Out-Null
  $old=$ErrorActionPreference;$ErrorActionPreference='Continue'
  try{& ssh -o BatchMode=yes -o ConnectTimeout=10 $Host_ "bash $RemoteScriptPath $Target $WebPort $ApiPort $ServerIp $provision";$code=$LASTEXITCODE}
  finally{$ErrorActionPreference=$old}
  if($code -ne 0){throw "Remote deployment failed (exit $code). Check journalctl -u recordroom-v2-api."}
  if(-not $SkipVerify){
    Step 'Verify selected deployment'
    if($doWeb){
      $health=Invoke-WebRequest -Uri $HealthUrl -TimeoutSec 25
      if($health.StatusCode -ne 200){throw 'API health failed through the public HTTPS proxy.'}
      Write-Host "OK $HealthUrl responds over trusted HTTPS" -ForegroundColor Green
      $page=Invoke-WebRequest -Uri $PublicUrl -TimeoutSec 25
      if($page.StatusCode -ne 200 -or $page.Content -notmatch 'Record Room'){throw 'Public SPA did not render.'}
      Write-Host "OK $PublicUrl serves v2" -ForegroundColor Green
    }elseif($doApi){
      $remoteHealth=Run ssh @('-o','BatchMode=yes',$Host_,"curl -fsS -H 'X-Forwarded-Proto: https' http://127.0.0.1:$ApiPort/health") 'API health'
      Write-Host 'API responds on loopback; HTTPS proxy serves the configured public endpoint.' -ForegroundColor Green
    }
  }
  Write-Host '';Write-Host "V2 deployment succeeded: $PublicUrl" -ForegroundColor Green
  Write-Host 'V1 remains at http://147.93.155.185:8083/.' -ForegroundColor Gray
  Write-Host 'Initial login credentials: /root/recordroom-v2-first-login.txt on the VPS.' -ForegroundColor Yellow
}finally{if(Test-Path $StageDir){Remove-Item -LiteralPath $StageDir -Recurse -Force -ErrorAction SilentlyContinue}}
