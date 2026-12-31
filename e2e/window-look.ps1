# What the windows of one process have inside, for the checks: the views of the pages, and
# a picture of the window as it draws itself, wherever it is on the screen. It can press
# one key (-Key) in the page that is seen. Only the process it is told of is looked at.
param([int]$Process, [string]$Shot, [int]$Key)

Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Look {
	public delegate bool Each(IntPtr window, IntPtr more);
	[StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
	[StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
	[DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr more);
	[DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Each each, IntPtr more);
	[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
	[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
	[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
	[DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out Rect rect);
	[DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr window, ref Point point);
	[DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr window);
	[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
	[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
	[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int most);
	public static string Class(IntPtr window) { var name = new StringBuilder(200); GetClassName(window, name, 200); return name.ToString(); }
	public static List<IntPtr> Tops(uint process) {
		var all = new List<IntPtr>();
		EnumWindows((window, more) => { uint of; GetWindowThreadProcessId(window, out of); if (of == process && IsWindowVisible(window)) all.Add(window); return true; }, IntPtr.Zero);
		return all;
	}
	public static List<IntPtr> Inside(IntPtr parent) {
		var all = new List<IntPtr>();
		EnumChildWindows(parent, (window, more) => { all.Add(window); return true; }, IntPtr.Zero);
		return all;
	}
}
'@

[void][Look]::SetProcessDpiAwarenessContext([IntPtr]-4)

$views = @()

foreach ($top in [Look]::Tops($Process)) {
	$area = New-Object Look+Rect
	$corner = New-Object Look+Point

	[void][Look]::GetClientRect($top, [ref]$area)
	[void][Look]::ClientToScreen($top, [ref]$corner)

	foreach ($child in [Look]::Inside($top)) {
		if ([Look]::GetParent($child) -ne $top -or [Look]::Class($child) -ne 'Static') { continue }

		$rect = New-Object Look+Rect

		[void][Look]::GetWindowRect($child, [ref]$rect)

		$isSeen = [Look]::IsWindowVisible($child)
		$views += [pscustomobject]@{
			top = [int64]$top; view = [int64]$child; isSeen = $isSeen
			x = $rect.L - $corner.X; y = $rect.T - $corner.Y
			width = $rect.R - $rect.L; height = $rect.B - $rect.T
		}
		if ($Key -and $isSeen) {
			$input = [Look]::Inside($child) | Where-Object { [Look]::Class($_) -eq 'Chrome_WidgetWin_1' } | Select-Object -First 1

			if ($input) {
				[void][Look]::PostMessage($input, 0x100, [IntPtr]$Key, [IntPtr]1)
				[void][Look]::PostMessage($input, 0x101, [IntPtr]$Key, [IntPtr]0xC0000001L)
			}
		}
	}
	if ($Shot -and $area.R -gt 0) {
		$rect = New-Object Look+Rect

		[void][Look]::GetWindowRect($top, [ref]$rect)

		$picture = New-Object System.Drawing.Bitmap(($rect.R - $rect.L), ($rect.B - $rect.T))
		$paper = [System.Drawing.Graphics]::FromImage($picture)
		$dc = $paper.GetHdc()

		[void][Look]::PrintWindow($top, $dc, 2)
		$paper.ReleaseHdc($dc)
		$picture.Save("$Shot-$([int64]$top).png")
		$paper.Dispose()
		$picture.Dispose()
	}
}
ConvertTo-Json -Compress -InputObject @($views)
