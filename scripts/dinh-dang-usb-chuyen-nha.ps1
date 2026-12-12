# Xóa SẠCH một USB và định dạng exFAT nhãn CHUYENNHA (dùng cho tính năng Chuyển nhà của AgentOS).
# Chỉ chạy với ổ USB, không phải ổ hệ thống, đúng số ổ và đúng dung lượng (làm tròn GB) do người gọi chỉ định.
param([Parameter(Mandatory)][int]$Disk, [Parameter(Mandatory)][int]$SizeGB)
$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Start-Process powershell -Verb RunAs -Wait -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Disk $Disk -SizeGB $SizeGB"
  exit
}
$d = Get-Disk -Number $Disk
if ($d.BusType -ne 'USB' -or $d.IsSystem -or $d.IsBoot -or [math]::Round($d.Size/1GB) -ne $SizeGB) { Write-Host "SAI Ổ — dừng (BusType=$($d.BusType), $([math]::Round($d.Size/1GB)) GB)"; Read-Host 'Enter để đóng'; exit 1 }
Clear-Disk -Number $Disk -RemoveData -RemoveOEM -Confirm:$false
Initialize-Disk -Number $Disk -PartitionStyle MBR
$p = New-Partition -DiskNumber $Disk -UseMaximumSize -AssignDriveLetter
$v = Format-Volume -Partition $p -FileSystem exFAT -NewFileSystemLabel CHUYENNHA -Confirm:$false
"OK: $($v.DriveLetter): $($v.FileSystem) $($v.FileSystemLabel) $([math]::Round($v.Size/1GB,1)) GB" | Tee-Object "$env:TEMP\dinh-dang-usb.log"
