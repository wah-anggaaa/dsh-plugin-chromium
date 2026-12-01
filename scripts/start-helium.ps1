# Jalankan Helium dengan port CDP + profil khusus agen (Windows PowerShell).
#   powershell -ExecutionPolicy Bypass -File scripts\start-helium.ps1
param(
  [int]$Port = 9222,
  [string]$Profile = "$env:USERPROFILE\.dsh-helium-profile",
  [string]$HeliumPath = "$env:LOCALAPPDATA\imput\Helium\Application\chrome.exe"
)
if (-not (Test-Path $HeliumPath)) { Write-Error "Helium tidak ditemukan di $HeliumPath. Pakai -HeliumPath."; exit 1 }
try { Invoke-RestMethod "http://127.0.0.1:$Port/json/version" -TimeoutSec 1 | Out-Null; Write-Host "Helium sudah berjalan di port $Port"; exit 0 } catch {}
New-Item -ItemType Directory -Force -Path $Profile | Out-Null
Start-Process -FilePath $HeliumPath -ArgumentList "--remote-debugging-port=$Port","--remote-debugging-address=127.0.0.1","--user-data-dir=`"$Profile`"","--no-first-run","--no-default-browser-check","--disable-background-timer-throttling","--disable-renderer-backgrounding","--disable-backgrounding-occluded-windows"
for ($i = 0; $i -lt 40; $i++) {
  try { Invoke-RestMethod "http://127.0.0.1:$Port/json/version" -TimeoutSec 1 | Out-Null; Write-Host "Helium siap: http://127.0.0.1:$Port"; exit 0 } catch { Start-Sleep -Milliseconds 500 }
}
Write-Error "Helium jalan tapi port $Port belum menjawab."; exit 1
