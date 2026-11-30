; Sales Manager installer (Phase 7), for Inno Setup 6. tools/package/src/build.ts compiles it, passing:
;   AppVersion  the version, such as 0.1.0
;   AppLabel    the version as shown, such as 0.1.0 or 0.1.0-MOCK-KEY
;   AppDir      the folder it made: SalesManager.exe, better_sqlite3.node, the web app, WinSW and the scripts
;
; One installer for both PCs:
; - The main PC (the Admin's PC) gets the program, the Windows service, the firewall rule, the power and Windows
;   Update settings (setup-main-pc.ps1) and the shortcut. The data stays in C:\ProgramData\SalesManager, which the
;   uninstaller never removes.
; - The clerk's PC gets only a shortcut that opens Sales Manager from the main PC (FR-D2).
; The shortcuts open Edge as an app window with kiosk printing (FR-S7), in a profile of their own, so the printing
; setting applies even when Edge is already open for other things.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef AppLabel
  #define AppLabel AppVersion
#endif
#ifndef AppDir
  #error AppDir must be given: the folder build.ts makes, build\package\app.
#endif

[Setup]
AppId={{6E1F4C2A-9B3D-4F57-A8C0-3D2B7E9F1A64}
AppName=Sales Manager
AppVersion={#AppVersion}
AppVerName=Sales Manager {#AppLabel}
DefaultDirName={autopf}\SalesManager
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputBaseFilename=SalesManager-Setup-{#AppLabel}
SetupIconFile=files\SalesManager.ico
UninstallDisplayIcon={app}\SalesManager.ico
UninstallDisplayName=Sales Manager
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
SetupLogging=yes
CloseApplications=no

[Tasks]
Name: privatenetwork; Description: "Make the network this PC is on private, so the clerk's PC can reach it (only if it is your store's own network)"; Flags: unchecked; Check: IsMainPc
; Two PCs on a cable or a plain switch have no router, so Windows can't identify the network and keeps it public.
Name: norouter; Description: "The two PCs are joined without a router (a cable or a plain switch): let the clerk's PC in although Windows calls such a network public (only PCs on the same local network)"; Flags: unchecked; Check: IsMainPc

[InstallDelete]
; The web app's files have new names in each version.
Type: filesandordirs; Name: "{app}\web"; Check: IsMainPc

[Files]
Source: "{#AppDir}\SalesManager.exe"; DestDir: "{app}"; Flags: ignoreversion; Check: IsMainPc
Source: "{#AppDir}\better_sqlite3.node"; DestDir: "{app}"; Flags: ignoreversion; Check: IsMainPc
Source: "{#AppDir}\SalesManagerService.exe"; DestDir: "{app}"; Flags: ignoreversion; Check: IsMainPc
Source: "{#AppDir}\SalesManagerService.xml"; DestDir: "{app}"; Flags: ignoreversion; Check: IsMainPc
Source: "{#AppDir}\setup-main-pc.ps1"; DestDir: "{app}"; Flags: ignoreversion; Check: IsMainPc
Source: "{#AppDir}\remove-main-pc.ps1"; DestDir: "{app}"; Flags: ignoreversion; Check: IsMainPc
Source: "{#AppDir}\version.txt"; DestDir: "{app}"; Flags: ignoreversion; Check: IsMainPc
Source: "{#AppDir}\web\*"; DestDir: "{app}\web"; Flags: ignoreversion recursesubdirs createallsubdirs; Check: IsMainPc
Source: "files\SalesManager.ico"; DestDir: "{app}"; Flags: ignoreversion

[Dirs]
Name: "{commonappdata}\SalesManager"; Flags: uninsneveruninstall; Check: IsMainPc

[Icons]
Name: "{commondesktop}\Sales Manager"; Filename: "{code:EdgePath}"; Parameters: "{code:ShortcutArgs}"; IconFilename: "{app}\SalesManager.ico"; Comment: "Open Sales Manager"
Name: "{commonprograms}\Sales Manager"; Filename: "{code:EdgePath}"; Parameters: "{code:ShortcutArgs}"; IconFilename: "{app}\SalesManager.ico"; Comment: "Open Sales Manager"

[Run]
; Opened through the shortcut, so Windows fills in %LOCALAPPDATA%.
Filename: "{commondesktop}\Sales Manager.lnk"; Description: "Open Sales Manager now"; Flags: postinstall nowait skipifsilent runasoriginaluser shellexec

[Code]
var
  ModePage: TInputOptionWizardPage;
  MainPage: TInputQueryWizardPage;
  ClerkPage: TInputQueryWizardPage;

function IsMainPc: Boolean;
begin
  Result := ModePage.SelectedValueIndex = 0;
end;

function IsClerkPc: Boolean;
begin
  Result := ModePage.SelectedValueIndex = 1;
end;

function Port(Param: String): String;
begin
  Result := Trim(MainPage.Values[0]);
end;

function MainPcAddress: String;
begin
  if IsMainPc then
    Result := 'http://localhost:' + Port('')
  else
    Result := Trim(ClerkPage.Values[0]);
end;

function EdgePath(Param: String): String;
begin
  if not RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe', '', Result) then
    if not RegQueryStringValue(HKLM32, 'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe', '', Result) then
      Result := ExpandConstant('{commonpf32}\Microsoft\Edge\Application\msedge.exe');
end;

{ %LOCALAPPDATA% is left for Windows to fill in when the shortcut is opened, so each Windows user has their own. }
function ShortcutArgs(Param: String): String;
begin
  Result := '--app=' + MainPcAddress + ' --kiosk-printing --no-first-run --no-default-browser-check'
    + ' --user-data-dir="%LOCALAPPDATA%\SalesManager\Edge"';
end;

function IsWholeNumber(Text: String; Low, High: Integer): Boolean;
var
  Value: Integer;
begin
  Value := StrToIntDef(Trim(Text), -1);
  Result := (Trim(Text) <> '') and (Value >= Low) and (Value <= High);
end;

procedure InitializeWizard;
begin
  ModePage := CreateInputOptionPage(wpWelcome,
    'Which PC is this?',
    'Sales Manager runs on the Admin''s PC. The clerk''s PC only opens it in a browser.',
    'Choose one, then click Next.', True, False);
  ModePage.Add('The main PC (the Admin''s PC): it runs Sales Manager and keeps all the data');
  ModePage.Add('The clerk''s PC: only a shortcut that opens Sales Manager from the main PC');
  ModePage.SelectedValueIndex := StrToIntDef(GetPreviousData('Mode', '0'), 0);

  MainPage := CreateInputQueryPage(ModePage.ID,
    'The main PC',
    'The port, and the store''s opening hours.',
    'Windows Update won''t restart this PC during the opening hours. Keep port 5180 unless another program uses it.');
  MainPage.Add('Port:', False);
  MainPage.Add('The store opens at (hour, 0 to 23):', False);
  MainPage.Add('The store closes at (hour, 0 to 23):', False);
  MainPage.Values[0] := GetPreviousData('Port', '5180');
  MainPage.Values[1] := GetPreviousData('OpenFrom', '8');
  MainPage.Values[2] := GetPreviousData('OpenTo', '21');

  ClerkPage := CreateInputQueryPage(ModePage.ID,
    'The main PC''s address',
    'Where the clerk''s PC finds Sales Manager.',
    'On the main PC, open Sales Manager and go to Settings, then Devices: it shows the address to use, such as http://ADMIN-PC:5180.');
  ClerkPage.Add('Address:', False);
  ClerkPage.Values[0] := GetPreviousData('Address', 'http://');
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'Mode', IntToStr(ModePage.SelectedValueIndex));
  SetPreviousData(PreviousDataKey, 'Port', Port(''));
  SetPreviousData(PreviousDataKey, 'OpenFrom', Trim(MainPage.Values[1]));
  SetPreviousData(PreviousDataKey, 'OpenTo', Trim(MainPage.Values[2]));
  SetPreviousData(PreviousDataKey, 'Address', Trim(ClerkPage.Values[0]));
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := ((PageID = MainPage.ID) and IsClerkPc) or ((PageID = ClerkPage.ID) and IsMainPc) or ((PageID = wpSelectDir) and IsClerkPc);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Address: String;
begin
  Result := True;
  if CurPageID = MainPage.ID then
  begin
    if not IsWholeNumber(MainPage.Values[0], 1024, 65535) then
    begin
      MsgBox('The port must be a number from 1024 to 65535.', mbError, MB_OK);
      Result := False;
    end
    else if not IsWholeNumber(MainPage.Values[1], 0, 23) or not IsWholeNumber(MainPage.Values[2], 0, 23)
      or (StrToInt(Trim(MainPage.Values[1])) = StrToInt(Trim(MainPage.Values[2]))) then
    begin
      MsgBox('The opening hours must be two different hours from 0 to 23, such as 8 and 21.', mbError, MB_OK);
      Result := False;
    end;
  end;
  if CurPageID = ClerkPage.ID then
  begin
    Address := Lowercase(Trim(ClerkPage.Values[0]));
    if ((Pos('http://', Address) <> 1) and (Pos('https://', Address) <> 1)) or (Length(Address) < 12) then
    begin
      MsgBox('Type the address the main PC shows in Settings, then Devices, such as http://ADMIN-PC:5180.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

{ An update: the service is stopped before its files are replaced. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Result := '';
  if IsMainPc and FileExists(ExpandConstant('{app}\SalesManagerService.exe')) then
    Exec(ExpandConstant('{app}\SalesManagerService.exe'), 'stop', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ResultCode: Integer;
  Params: String;
begin
  if (CurStep = ssPostInstall) and IsMainPc then
  begin
    WizardForm.StatusLabel.Caption := 'Setting up the service, the firewall and the power settings...';
    Params := '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\setup-main-pc.ps1') + '"'
      + ' -AppDir "' + ExpandConstant('{app}') + '" -Port ' + Port('')
      + ' -OpenFrom ' + Trim(MainPage.Values[1]) + ' -OpenTo ' + Trim(MainPage.Values[2]);
    if WizardIsTaskSelected('privatenetwork') then
      Params := Params + ' -MakeNetworkPrivate';
    if WizardIsTaskSelected('norouter') then
      Params := Params + ' -AllowPublic';
    if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Params, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode)
      or (ResultCode <> 0) then
      MsgBox('Sales Manager was installed, but setting up the service didn''t finish. '
        + 'See ' + ExpandConstant('{commonappdata}') + '\SalesManager\logs\setup.log, or run this installer again.', mbError, MB_OK);
  end;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and IsMainPc then
    WizardForm.FinishedLabel.Caption := 'Sales Manager is running on this PC.' + #13#10#13#10
      + 'Open it with the Sales Manager shortcut, activate it with the licence key, and set up the store.' + #13#10#13#10
      + 'For the clerk''s PC: run this same installer there, choose "The clerk''s PC", and give this address:' + #13#10
      + '    http://' + GetComputerNameString + ':' + Port('');
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
begin
  if (CurUninstallStep = usUninstall) and FileExists(ExpandConstant('{app}\remove-main-pc.ps1')) then
    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\remove-main-pc.ps1') + '" -AppDir "' + ExpandConstant('{app}') + '"',
      ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;
