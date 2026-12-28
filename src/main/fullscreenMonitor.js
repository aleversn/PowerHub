import { spawn } from 'child_process';
import { createInterface } from 'readline';

// Compare the foreground window with its monitor in native physical pixels.
const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FullscreenProbe {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)] public struct MONITORINFO {
        public int Size; public RECT Monitor; public RECT Work; public int Flags;
    }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out RECT rect);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr window, int flags);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    public static int Check(uint ownPid) {
        IntPtr window = GetForegroundWindow();
        if (window == IntPtr.Zero || window == GetShellWindow() || IsIconic(window)) return 0;
        uint pid; GetWindowThreadProcessId(window, out pid);
        if (pid == ownPid) return 0;
        RECT rect; if (!GetWindowRect(window, out rect)) return 0;
        MONITORINFO info = new MONITORINFO(); info.Size = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(MonitorFromWindow(window, 2), ref info)) return 0;
        return rect.Left <= info.Monitor.Left && rect.Top <= info.Monitor.Top &&
            rect.Right >= info.Monitor.Right && rect.Bottom >= info.Monitor.Bottom ? 1 : 0;
    }
}
"@
while ($true) {
    $fullscreen = [FullscreenProbe]::Check(__OWN_PID__)
    [Console]::WriteLine($fullscreen)
    if ($fullscreen -eq 1) {
        [void][FullscreenProbe]::SetWindowPos([IntPtr]__WINDOW_HANDLE__, [IntPtr]1, 0, 0, 0, 0, 0x13)
    }
    Start-Sleep -Milliseconds 500
}`;

export function createFullscreenMonitor(onChange) {
    let child = null;
    let fullscreen = false;
    return {
        start(window) {
            if (process.platform !== 'win32' || child) return;
            const handle = window.getNativeWindowHandle();
            const handleValue = handle.length >= 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE());
            const command = Buffer.from(script.replace('__OWN_PID__', String(process.pid))
                .replace('__WINDOW_HANDLE__', handleValue.toString()), 'utf16le').toString('base64');
            const current = spawn('powershell.exe', [
                '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', command
            ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
            child = current;
            const lines = createInterface({ input: current.stdout });
            lines.on('line', (line) => {
                if (child !== current || !/^[01]$/.test(line.trim())) return;
                const next = line.trim() === '1';
                if (next !== fullscreen) { fullscreen = next; onChange(next); }
            });
            current.stderr.on('data', (data) => console.error('Fullscreen monitor:', data.toString()));
            current.on('error', (error) => console.error('Failed to start fullscreen monitor:', error));
            current.on('exit', () => {
                if (child !== current) return;
                child = null;
                if (fullscreen) { fullscreen = false; onChange(false); }
            });
        },
        stop() {
            if (child) { const current = child; child = null; current.kill(); }
            fullscreen = false;
        }
    };
}
