param([string]$Base='http://localhost:5299',[string]$Login='admin',[string]$Pdf,[string]$Phrase='Cedar Index')
$ErrorActionPreference='Stop'
if($Base -notmatch '^https?://(localhost|127\.0\.0\.1):\d+$' -or $env:FRESH_DISPOSABLE -ne 'yes'){throw 'Use only a disposable local fresh database.'}
function Invoke-Fresh([string]$Path,[object]$Body=$null,[string]$Method='GET',[int]$Expected=200){
 $params=@{Uri="$Base/api/$Path";Headers=$script:headers;Method=$Method;SkipHttpErrorCheck=$true;WebSession=$script:session}
 if($null -ne $Body){$params.Body=[Text.Encoding]::UTF8.GetBytes(($Body|ConvertTo-Json -Depth 20 -Compress));$params.ContentType='application/json'}
 $response=Invoke-WebRequest @params
 if($response.StatusCode -ne $Expected){throw "$Path ($($response.StatusCode)) $($response.Content)"}
 if($response.Content -and $Expected -eq 200){return ($response.Content|ConvertFrom-Json)}
}
function New-FreshLogin([string]$Name,[string]$Password){
 $script:session=New-Object Microsoft.PowerShell.Commands.WebRequestSession
 $script:headers=@{'X-Dms'='1'}
 $result=Invoke-Fresh login @{login=$Name;password=$Password} POST
 $script:headers.Authorization="Bearer $($result.token)"
 return $result.profile
}
function Set-FreshPassword([string]$Current,[string]$New){
 Invoke-Fresh password @{current=$Current;password=$New} POST 204
}
function Get-MasterId([string]$Group,[string]$Code=''){
 return ($catalog.masters|Where-Object {$_.group -eq $Group -and (!$Code -or $_.code -eq $Code)}|Select-Object -First 1).id
}
$initial=$env:BootstrapPassword
if(!$initial){throw 'Supply the isolated bootstrap credential through BootstrapPassword'}
$adminPassword="Next!2a$([guid]::NewGuid())"
$first=New-FreshLogin $Login $initial
if(!$first.forced){throw 'Expected an unused disposable database'}
Invoke-Fresh records $null GET 403
Set-FreshPassword $initial $adminPassword
$profile=New-FreshLogin $Login $adminPassword
$catalog=Invoke-Fresh catalog
$role=(Invoke-Fresh roles).roles|Where-Object builtIn -eq checker
$temporary="Temp!4k$([guid]::NewGuid())"
$checker="Final!4k$([guid]::NewGuid())"
Invoke-Fresh users @{login='reviewer';name='Checker';roleId=$role.id;active=$true;password=$temporary;reason='test'} POST
$draft=@{request=[guid]::NewGuid().ToString();title='Cedar archive';department=(Get-MasterId Department);institution=(Get-MasterId Institution);kind=(Get-MasterId Kind);affiliation=(Get-MasterId Affiliation);size=(Get-MasterId Size A4);fields=@{}}
$created=Invoke-Fresh records $draft POST
if((Invoke-Fresh records $draft POST).id -ne $created.id){throw 'Idempotency failure'}
$route="records/$($created.id)"
$record=Invoke-Fresh $route
Invoke-Fresh "$route/approve" @{version=$record.version} POST 409
Invoke-Fresh "labels/$($created.id)" $null GET 404
if($Pdf){
 $bytes=[IO.File]::ReadAllBytes((Resolve-Path $Pdf));$sha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
 $upload="$route/uploads/$([guid]::NewGuid())"
 $offset=0
 while($offset -lt $bytes.Length){
  $length=[Math]::Min(1048576,[int][Math]::Ceiling($bytes.Length/2))
  $end=[Math]::Min($bytes.Length,$offset+$length)
  $part=[byte[]]$bytes[$offset..($end-1)]
  $sent=Invoke-RestMethod -Uri "$Base/api/${upload}?offset=$offset" -Method Put -ContentType 'application/octet-stream' -Body $part -Headers $headers
  $offset=$sent.offset
  if((Invoke-Fresh $upload).offset -ne $offset){throw 'Offset mismatch'}
 }
 $file=Invoke-Fresh "$upload/finish" @{name='test.pdf';mime='application/pdf';sha=$sha;bytes=$bytes.Length;version=$record.version} POST
 foreach($i in 1..100){$record=Invoke-Fresh $route;if($record.files[0].state -in 'Completed','Failed'){break};Start-Sleep -Seconds 2}
 if($record.files[0].state -ne 'Completed'){throw "Worker failed $($record.files[0].error)"}
 $hits=Invoke-Fresh ('records?q='+[uri]::EscapeDataString($Phrase))
 if(!$hits.hits.Count){throw 'Missing text hit'}
 $leaf=Invoke-Fresh "files/$($file.id)/pages/$($hits.hits[0].page)"
 if($leaf.boxes -eq '[]' -and $leaf.nativeBoxes -eq '[]'){throw 'Missing geometry'}
 foreach($op in 'capture','index','submit'){
  $record=Invoke-Fresh $route
  Invoke-Fresh "$route/$op" @{version=$record.version} POST
 }
 $record=Invoke-Fresh $route
 $decision=@{version=$record.version;quality=$true;metadata=$true;pages=$true}
 Invoke-Fresh "$route/approve" $decision POST 403
 $null=New-FreshLogin reviewer $temporary
 Set-FreshPassword $temporary $checker
 $null=New-FreshLogin reviewer $checker
 Invoke-Fresh "$route/approve" $decision POST
 Invoke-Fresh "$route/approve" $decision POST 409
 $null=New-FreshLogin $Login $adminPassword
 $record=Invoke-Fresh $route
 Invoke-Fresh "$route/deliver" @{version=$record.version} POST
 foreach($op in 'run','confirm'){
  $job=(Invoke-Fresh deliveries).results.items[0].job
  Invoke-Fresh "deliveries/$($job.id)/$op" @{version=$job.version;reference='fixture'} POST
 }
 if((Invoke-Fresh $route).status -ne 'Uploaded'){throw 'Expected uploaded'}
}
$null=Invoke-Fresh dashboard
$null=Invoke-Fresh reports/registry
$null=Invoke-Fresh audit
Invoke-Fresh logout @{} POST 204
Invoke-Fresh records $null GET 401
Write-Output "Disposable workflow passed for $($created.number)"
