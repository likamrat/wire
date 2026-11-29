param([int]$OwnerPid, [int]$WriterPid)
$ErrorActionPreference = 'Stop'
$launcher = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$OwnerPid" -Property ProcessId)
if ($launcher.Count -ne 1) { throw 'Expected one managed child of the GUI owner.' }
$writer = Get-CimInstance Win32_Process -Filter "ProcessId=$WriterPid" -Property ParentProcessId
if ($writer.ParentProcessId -ne $launcher[0].ProcessId) { throw 'The writer does not belong to this launcher.' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WireConsoleProbe {
    [DllImport("kernel32.dll")] public static extern bool FreeConsole();
    [DllImport("kernel32.dll",SetLastError=true)] public static extern bool AttachConsole(uint id);
    [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
    delegate bool Visit(IntPtr window, IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit cb, IntPtr param);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    public static bool HasWindow(uint id) {
        bool found=false; bool completed=EnumWindows(delegate(IntPtr h, IntPtr p) {
            uint owner; GetWindowThreadProcessId(h,out owner);
            if (owner==id && IsWindowVisible(h)) found=true;
            return !found;
        },IntPtr.Zero);
        if (!completed && !found) throw new InvalidOperationException("Window enumeration was incomplete.");
        return found;
    }
}
'@
[void][WireConsoleProbe]::FreeConsole()
foreach ($target in @($OwnerPid, $launcher[0].ProcessId, $WriterPid)) {
    if ([WireConsoleProbe]::AttachConsole($target)) {
        $hwnd=[WireConsoleProbe]::GetConsoleWindow()
        $visible=[WireConsoleProbe]::IsWindowVisible($hwnd)
        [void][WireConsoleProbe]::FreeConsole()
        $role=if ($target -eq $OwnerPid) {'GUI'} elseif ($target -eq $WriterPid) {'writer'} else {'launcher'}
        if ($hwnd -ne [IntPtr]::Zero) { throw "$role console has an HWND; visible=$visible." }
    } else {
        if ([Runtime.InteropServices.Marshal]::GetLastWin32Error() -ne 6) { throw 'Could not verify console absence for the live process.' }
    }
    if ([WireConsoleProbe]::HasWindow($target)) { throw 'A WIRE process has a visible window.' }
}
