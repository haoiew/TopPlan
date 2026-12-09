# WinGet package preparation

The [v0.5.0 manifests](0.5.0) describe the published x64 per-user NSIS installer. The proposed package ID is `Haoiew.TopPlan`.

From the repository root, validate the manifests and compare the installer hash with the value in the installer manifest.

```powershell
winget validate --manifest .\src-tauri\winget\0.5.0
Get-FileHash .\src-tauri\target\release\bundle\nsis\TopPlan_0.5.0_x64-setup.exe -Algorithm SHA256
```

For submission, use `manifests/h/Haoiew/TopPlan/0.5.0/` in the [WinGet Community Repository](https://github.com/microsoft/winget-pkgs). Verify silent installation, registration in Apps & Features, and uninstallation in a clean Windows environment. After acceptance, check catalog visibility with `winget search --id Haoiew.TopPlan --exact --source winget`.
