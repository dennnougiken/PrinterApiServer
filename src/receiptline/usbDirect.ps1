# Driverless USB printing helper for PrinterApiServer (src/receiptline/usbDirect.js).
#
# Talks to USB Printer Class devices through Windows' in-box usbprint.sys, which
# Windows binds automatically to any USB printer-class device (no vendor driver,
# no print queue, no sharing). Devices are found via the device interface GUID
# GUID_DEVINTERFACE_USBPRINT {28d78fad-5a12-11d1-ae5b-0000f803a8c2} and raw
# bytes are written with CreateFile/WriteFile.
#
# This file is intentionally ASCII-only (PowerShell 5.1 reads BOM-less .ps1 in
# the system code page). Human-readable (Japanese) messages are composed on the
# Node.js side from the machine-readable result printed here.
#
# Usage:
#   powershell -File usbDirect.ps1 -Mode list
#   powershell -File usbDirect.ps1 -Mode print -Match <substring> -DataFile <path>
#
# Output: exactly one line "LSUSB_RESULT:<json>" on stdout.

param(
    [Parameter(Mandatory = $true)][ValidateSet("list", "print")][string]$Mode,
    [string]$Match = "",
    [string]$DataFile = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$source = @"
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

public class LsUsbPrintDevice {
    public string DevicePath { get; set; }
    public string InstanceId { get; set; }
    public string Description { get; set; }
    public string Ieee1284Id { get; set; }
}

public class LsUsbPrintException : Exception {
    public string Code { get; private set; }
    public int Win32Error { get; private set; }
    public LsUsbPrintException(string code, string message, int win32Error) : base(message) {
        Code = code;
        Win32Error = win32Error;
    }
}

public static class LsUsbPrint {
    static Guid GUID_DEVINTERFACE_USBPRINT = new Guid("28d78fad-5a12-11d1-ae5b-0000f803a8c2");
    const int DIGCF_PRESENT = 0x2;
    const int DIGCF_DEVICEINTERFACE = 0x10;
    const int SPDRP_DEVICEDESC = 0x0;
    const int SPDRP_FRIENDLYNAME = 0xC;
    const uint GENERIC_READ = 0x80000000;
    const uint GENERIC_WRITE = 0x40000000;
    const uint FILE_SHARE_READ = 1;
    const uint FILE_SHARE_WRITE = 2;
    const uint OPEN_EXISTING = 3;
    // CTL_CODE(FILE_DEVICE_UNKNOWN, 13, METHOD_BUFFERED, FILE_ANY_ACCESS)
    const uint IOCTL_USBPRINT_GET_1284_ID = 0x220034;
    static readonly IntPtr INVALID_HANDLE_VALUE = new IntPtr(-1);

    [StructLayout(LayoutKind.Sequential)]
    struct SP_DEVICE_INTERFACE_DATA {
        public int cbSize;
        public Guid InterfaceClassGuid;
        public int Flags;
        public IntPtr Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct SP_DEVINFO_DATA {
        public int cbSize;
        public Guid ClassGuid;
        public int DevInst;
        public IntPtr Reserved;
    }

    [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr SetupDiGetClassDevs(ref Guid classGuid, IntPtr enumerator, IntPtr hwndParent, int flags);

    [DllImport("setupapi.dll", SetLastError = true)]
    static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr devInfo, ref Guid classGuid, int index, ref SP_DEVICE_INTERFACE_DATA data);

    [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref SP_DEVICE_INTERFACE_DATA data, IntPtr detail, int detailSize, out int requiredSize, ref SP_DEVINFO_DATA devInfo);

    [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SetupDiGetDeviceRegistryProperty(IntPtr set, ref SP_DEVINFO_DATA devInfo, int property, out int regType, byte[] buffer, int bufferSize, out int requiredSize);

    [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SetupDiGetDeviceInstanceId(IntPtr set, ref SP_DEVINFO_DATA devInfo, StringBuilder id, int idSize, out int requiredSize);

    [DllImport("setupapi.dll", SetLastError = true)]
    static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool DeviceIoControl(SafeFileHandle h, uint code, IntPtr inBuf, int inSize, byte[] outBuf, int outSize, out int returned, IntPtr overlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool WriteFile(SafeFileHandle h, byte[] buffer, int count, out int written, IntPtr overlapped);

    static string GetStringProperty(IntPtr set, ref SP_DEVINFO_DATA devInfo, int property) {
        byte[] buf = new byte[1024];
        int regType, required;
        if (!SetupDiGetDeviceRegistryProperty(set, ref devInfo, property, out regType, buf, buf.Length, out required)) {
            return null;
        }
        return Encoding.Unicode.GetString(buf, 0, Math.Max(0, required)).TrimEnd('\0');
    }

    static string Read1284Id(string devicePath) {
        try {
            using (SafeFileHandle h = CreateFile(devicePath, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero)) {
                if (h.IsInvalid) return null;
                byte[] buf = new byte[1024];
                int returned;
                if (!DeviceIoControl(h, IOCTL_USBPRINT_GET_1284_ID, IntPtr.Zero, 0, buf, buf.Length, out returned, IntPtr.Zero)) return null;
                if (returned <= 2) return null;
                // The first two bytes are the big-endian length (including themselves).
                return Encoding.ASCII.GetString(buf, 2, returned - 2).TrimEnd('\0');
            }
        } catch {
            return null;
        }
    }

    public static List<LsUsbPrintDevice> List(bool with1284Id) {
        List<LsUsbPrintDevice> result = new List<LsUsbPrintDevice>();
        Guid guid = GUID_DEVINTERFACE_USBPRINT;
        IntPtr set = SetupDiGetClassDevs(ref guid, IntPtr.Zero, IntPtr.Zero, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
        if (set == INVALID_HANDLE_VALUE) {
            throw new LsUsbPrintException("ENUM_FAILED", "SetupDiGetClassDevs failed", Marshal.GetLastWin32Error());
        }
        try {
            for (int i = 0; ; i++) {
                SP_DEVICE_INTERFACE_DATA ifData = new SP_DEVICE_INTERFACE_DATA();
                ifData.cbSize = Marshal.SizeOf(typeof(SP_DEVICE_INTERFACE_DATA));
                if (!SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref guid, i, ref ifData)) break;

                SP_DEVINFO_DATA devInfo = new SP_DEVINFO_DATA();
                devInfo.cbSize = Marshal.SizeOf(typeof(SP_DEVINFO_DATA));
                int required;
                SetupDiGetDeviceInterfaceDetail(set, ref ifData, IntPtr.Zero, 0, out required, ref devInfo);
                if (required <= 0) continue;

                IntPtr detail = Marshal.AllocHGlobal(required);
                string devicePath;
                try {
                    // SP_DEVICE_INTERFACE_DETAIL_DATA_W.cbSize: 8 on 64-bit, 6 on 32-bit.
                    Marshal.WriteInt32(detail, IntPtr.Size == 8 ? 8 : 6);
                    if (!SetupDiGetDeviceInterfaceDetail(set, ref ifData, detail, required, out required, ref devInfo)) continue;
                    devicePath = Marshal.PtrToStringUni(new IntPtr(detail.ToInt64() + 4));
                } finally {
                    Marshal.FreeHGlobal(detail);
                }

                StringBuilder id = new StringBuilder(512);
                int idRequired;
                string instanceId = SetupDiGetDeviceInstanceId(set, ref devInfo, id, id.Capacity, out idRequired) ? id.ToString() : null;
                string description = GetStringProperty(set, ref devInfo, SPDRP_FRIENDLYNAME);
                if (string.IsNullOrEmpty(description)) description = GetStringProperty(set, ref devInfo, SPDRP_DEVICEDESC);

                LsUsbPrintDevice d = new LsUsbPrintDevice();
                d.DevicePath = devicePath;
                d.InstanceId = instanceId;
                d.Description = description;
                d.Ieee1284Id = with1284Id ? Read1284Id(devicePath) : null;
                result.Add(d);
            }
        } finally {
            SetupDiDestroyDeviceInfoList(set);
        }
        return result;
    }

    static bool Matches(LsUsbPrintDevice d, string match) {
        StringComparison ci = StringComparison.OrdinalIgnoreCase;
        if (d.DevicePath != null && d.DevicePath.IndexOf(match, ci) >= 0) return true;
        if (d.InstanceId != null && d.InstanceId.IndexOf(match, ci) >= 0) return true;
        return false;
    }

    public static List<LsUsbPrintDevice> Find(string match) {
        List<LsUsbPrintDevice> hits = new List<LsUsbPrintDevice>();
        foreach (LsUsbPrintDevice d in List(false)) {
            if (Matches(d, match)) hits.Add(d);
        }
        return hits;
    }

    public static void Write(string devicePath, byte[] data) {
        using (SafeFileHandle h = CreateFile(devicePath, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero)) {
            if (h.IsInvalid) {
                throw new LsUsbPrintException("OPEN_FAILED", "CreateFile failed", Marshal.GetLastWin32Error());
            }
            const int chunk = 4096;
            int offset = 0;
            while (offset < data.Length) {
                int size = Math.Min(chunk, data.Length - offset);
                byte[] part = new byte[size];
                Buffer.BlockCopy(data, offset, part, 0, size);
                int written;
                if (!WriteFile(h, part, size, out written, IntPtr.Zero)) {
                    throw new LsUsbPrintException("WRITE_FAILED", "WriteFile failed after " + offset + " bytes", Marshal.GetLastWin32Error());
                }
                if (written <= 0) {
                    throw new LsUsbPrintException("WRITE_STALLED", "WriteFile wrote 0 bytes after " + offset + " bytes", 0);
                }
                offset += written;
            }
        }
    }
}
"@

function Write-Result($obj) {
    $json = ConvertTo-Json -InputObject $obj -Compress -Depth 5
    [Console]::Out.WriteLine("LSUSB_RESULT:" + $json)
}

function Convert-Devices($devices) {
    $out = @()
    foreach ($d in $devices) {
        $out += [ordered]@{
            devicePath  = $d.DevicePath
            instanceId  = $d.InstanceId
            description = $d.Description
            ieee1284Id  = $d.Ieee1284Id
        }
    }
    return , $out
}

try {
    Add-Type -TypeDefinition $source -Language CSharp

    if ($Mode -eq "list") {
        $devices = [LsUsbPrint]::List($true)
        Write-Result ([ordered]@{ ok = $true; devices = (Convert-Devices $devices) })
        exit 0
    }

    # print
    if ($Match -eq "") { throw (New-Object LsUsbPrintException "NO_MATCH_GIVEN", "Match is empty", 0) }
    if (-not (Test-Path -LiteralPath $DataFile)) { throw (New-Object LsUsbPrintException "NO_DATA_FILE", "DataFile not found", 0) }

    $hits = [LsUsbPrint]::Find($Match)
    if ($hits.Count -eq 0) {
        Write-Result ([ordered]@{ ok = $false; code = "NOT_FOUND"; devices = (Convert-Devices ([LsUsbPrint]::List($false))) })
        exit 0
    }
    if ($hits.Count -gt 1) {
        Write-Result ([ordered]@{ ok = $false; code = "AMBIGUOUS"; devices = (Convert-Devices $hits) })
        exit 0
    }

    $bytes = [System.IO.File]::ReadAllBytes($DataFile)
    [LsUsbPrint]::Write($hits[0].DevicePath, $bytes)
    Write-Result ([ordered]@{ ok = $true; devicePath = $hits[0].DevicePath; instanceId = $hits[0].InstanceId; bytes = $bytes.Length })
    exit 0
} catch {
    $ex = $_.Exception
    while ($ex.InnerException -and -not ($ex -is [LsUsbPrintException])) { $ex = $ex.InnerException }
    $code = "ERROR"
    $win32 = 0
    if ($ex.PSObject.Properties["Code"]) { $code = $ex.Code; $win32 = $ex.Win32Error }
    Write-Result ([ordered]@{ ok = $false; code = $code; win32Error = $win32; message = $ex.Message })
    exit 0
}
