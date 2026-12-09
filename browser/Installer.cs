using System;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Diagnostics;
using System.Reflection;
using System.Windows.Forms;

internal static class Installer {
    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
    static extern bool CreateHardLink(string dest,string source,IntPtr unused);
    static void ShareRuntime(string source,string dest){
        Directory.CreateDirectory(dest);
        foreach(var sub in Directory.GetDirectories(source)){
            if(sub.EndsWith(@"\engine\resources\app",StringComparison.OrdinalIgnoreCase))continue;
            ShareRuntime(sub,Path.Combine(dest,Path.GetFileName(sub)));
        }
        foreach(var file in Directory.GetFiles(source)){
            if(file.EndsWith(@"\engine\resources\default_app.asar",StringComparison.OrdinalIgnoreCase))continue;
            var target=Path.Combine(dest,Path.GetFileName(file));
            if(!CreateHardLink(target,file,IntPtr.Zero))File.Copy(file,target);
        }
    }
    static void Shortcut(string folder,string version,bool existingOnly=false) {
        var file=Path.Combine(folder,"MDY 计划站.lnk");
        if(existingOnly&&!File.Exists(file))return;
        Directory.CreateDirectory(folder);
        var type=Type.GetTypeFromProgID("WScript.Shell",true);
        dynamic shell=Activator.CreateInstance(type);
        dynamic link=shell.CreateShortcut(file);
        var launcher=Path.Combine(Paths.Root,"MDYPlan.exe");
        if(existingOnly){
            if(!String.Equals((string)link.TargetPath,launcher,StringComparison.OrdinalIgnoreCase))return;
        }else{
            link.TargetPath=launcher;link.WorkingDirectory=Paths.Root;
            link.Description="MDY 计划站专用浏览器";
        }
        link.IconLocation=Path.Combine(Paths.VersionDir(version),@"browser\desktop\plan.ico")+",0";
        link.Save();
    }
    private sealed class ProgressWindow : Form {
        readonly Label message = new Label { Dock=DockStyle.Top, Height=28, Text="正在准备 MDY 计划站…" };
        public ProgressWindow() {
            Text="MDY 计划站"; ClientSize=new System.Drawing.Size(310,70);
            Padding=new Padding(16,10,16,12); FormBorderStyle=FormBorderStyle.FixedDialog;
            StartPosition=FormStartPosition.CenterScreen; ControlBox=false;
            Controls.Add(new ProgressBar { Dock=DockStyle.Bottom, Height=6, Style=ProgressBarStyle.Marquee });
            Controls.Add(message); Show(); Refresh();
        }
        public void Report(string text) { message.Text=text; Application.DoEvents(); }
    }
    static void StartBrowser(string version) {
        // The fixed entry point may still be from an older installation. Start the
        // selected version and wait for its renderer/bridge, not just CreateProcess.
        var dir=Paths.VersionDir(version);
        var info=Paths.Command(Path.Combine(dir,@"runtime\node.exe"),Path.Combine(dir,@"browser\cli.mjs"),"restart",version);
        info.WorkingDirectory=Paths.Root;
        info.EnvironmentVariables["MDY_BROWSER_HOME"]=Paths.Root;
        info.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        info.RedirectStandardInput=true;
        info.RedirectStandardOutput=true;
        info.RedirectStandardError=true;
        info.StandardErrorEncoding=Encoding.UTF8;
        using(var child=Process.Start(info)){
            child.StandardInput.Close();
            child.BeginOutputReadLine();
            var error=child.StandardError.ReadToEndAsync();
            if(!child.WaitForExit(80000)){
                try{child.Kill();}catch(InvalidOperationException){}
                throw new IOException("等待计划站打开超时");
            }
            if(child.ExitCode!=0){
                var detail=error.Wait(1000)?error.Result.Trim():"";
                throw new IOException(String.IsNullOrEmpty(detail)?"新版窗口未能打开":detail);
            }
        }
        var log=Path.Combine(Paths.Root,"restart-error.txt");
        try{File.Delete(log);}catch(IOException){}catch(UnauthorizedAccessException){}
    }
    static void WaitForBrowserExit(string[] args, bool restart) {
        int i=Array.IndexOf(args,"--handoff");
        if(i>=0){
            Guid token;
            if(!restart||i+1>=args.Length||!Guid.TryParseExact(args[i+1],"D",out token))throw new IOException("更新交接参数无效");
            var dir=Path.Combine(Paths.Root,"restart-ready");
            Directory.CreateDirectory(dir);
            File.WriteAllText(Path.Combine(dir,token.ToString("D")+".accepted"),"");
        }
        Paths.WaitForParent(args);
    }
    static void Stage(string version) {
        var final=Paths.VersionDir(version);
        if(Directory.Exists(final))return;
        var stage=Path.Combine(Path.GetDirectoryName(final),"install-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try {
            using(var resource=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))
            using(var zip=new ZipArchive(resource,ZipArchiveMode.Read)){
                if(zip.GetEntry("engine/MDYWorkspace.exe")==null){
                    if(!File.Exists(Path.Combine(Paths.Root,"current")))throw new InvalidDataException("首次安装请下载 MDY 计划站完整安装包。");
                    var baseDir=Paths.VersionDir(Paths.Current("current"));
                    var ini=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(File.ReadAllText(Path.Combine(baseDir,@"browser\settings.json")));
                    if((string)ini["electronVersion"]!=RuntimeBase.Engine)throw new InvalidDataException("组件所需的浏览器内核不一致");
                    using(var sha=System.Security.Cryptography.SHA256.Create())
                    using(var node=File.OpenRead(Path.Combine(baseDir,@"runtime\node.exe")))
                        if(BitConverter.ToString(sha.ComputeHash(node)).Replace("-","").ToLowerInvariant()!=RuntimeBase.Node)throw new InvalidDataException("组件所需的 Node 运行时不一致");
                    foreach(var name in new[]{"engine","runtime"})ShareRuntime(Path.Combine(baseDir,name),Path.Combine(stage,name));
                }
                foreach(var item in zip.Entries){
                    var target=Path.GetFullPath(Path.Combine(stage,item.FullName));
                    if (!target.StartsWith(stage+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("安装包路径无效");
                    if(String.IsNullOrEmpty(item.Name))continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    item.ExtractToFile(target);
                }
            }
            foreach(var f in new[]{"MDYPlan.exe","CodexBridge.exe",@"engine\MDYWorkspace.exe",@"runtime\node.exe",@"extension\background.js",@"mcp\relay.mjs",@"browser\cli.mjs"})if(!File.Exists(Path.Combine(stage,f)))throw new InvalidDataException("安装包缺少 "+f);
            File.WriteAllText(Path.Combine(stage,"ready"),version);Directory.Move(stage,final);
        }finally{if(Directory.Exists(stage))Directory.Delete(stage,true);}
    }
    static bool RestorePointer(string before,string previous,string target) {
        if(before==null||target==null)return false;
        try{using(var mutex=Paths.InstallerLock()){
            if(Paths.Current("current")!=target||Paths.SessionsOpen())return false;
            Paths.Point("current",before);
            if(previous==null)File.Delete(Path.Combine(Paths.Root,"previous"));else Paths.Point("previous",previous);
            return true;
        }}catch(Exception){return false;}
    }
    [STAThread] static int Main(string[] args) {
        bool test=Array.IndexOf(args,"--test-install")>=0;
        if(test && String.IsNullOrEmpty(Environment.GetEnvironmentVariable("MDY_BROWSER_HOME")))return 2;
        bool restart=Array.IndexOf(args,"--restart")>=0 || (!test && Array.IndexOf(args,"--update")>=0 && Array.IndexOf(args,"--wait-pid")>=0);
        bool prepare=Array.IndexOf(args,"--prepare-only")>=0;
        bool activeSession=false;
        bool update=Array.IndexOf(args,"--update")>=0;
        ProgressWindow progress=null;
        string before=null,previous=null,switchedTo=null;
        try {
            WaitForBrowserExit(args,restart);
            if(!test&&!update&&!prepare){Application.EnableVisualStyles();progress=new ProgressWindow();}
            bool unchanged=false;
            using(var mutex=Paths.InstallerLock()) {
                activeSession=Paths.SessionsOpen();
                Directory.CreateDirectory(Paths.Root);
                var versions=Path.Combine(Paths.Root,"versions");Directory.CreateDirectory(versions);
                string version=Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
                var final=Paths.VersionDir(version);
                var pointer=Path.Combine(Paths.Root,"current");
                if(File.Exists(pointer)){
                    before=Paths.Current("current");
                    unchanged=Version.Parse(before)>=Version.Parse(version) && File.Exists(Path.Combine(Paths.VersionDir(before),"ready")) && File.Exists(Path.Combine(Paths.Root,"MDYPlan.exe"));
                }
                if(!unchanged){
                    // Existing windows are left alone by a normal full installer.
                    // Only the explicit restart path waits for and replaces them.
                    if(restart&&activeSession)throw new IOException("其他账号窗口还未退出，请关闭后重试");
                    if(progress!=null)progress.Report(activeSession?"正在更新，当前窗口可以继续使用…":"正在安装 MDY 计划站…");
                    Stage(version);
                    if(prepare)return 0;
                    foreach(var exe in new[]{"MDYPlan.exe","CodexBridge.exe"}) {
                        var dest=Path.Combine(Paths.Root,exe);if(!File.Exists(dest))File.Copy(Path.Combine(final,exe),dest);
                    }
                    if(before!=null&&before!=version){
                        if(File.Exists(Path.Combine(Paths.Root,"previous")))previous=Paths.Current("previous");
                        Paths.Point("previous",before);
                    }
                    Paths.Point("current",version);
                    if(before!=version)switchedTo=version;
                    if(!test&&!update&&before==null){
                        Shortcut(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),version);
                        Shortcut(Environment.GetFolderPath(Environment.SpecialFolder.Programs),version);
                    }
                }
            }
            if(prepare)return 0;
            // Updates already have fixed shortcuts and client configuration. Neither
            // Explorer nor a slow MCP client setup should sit on the restart path.
            if(!unchanged && ((!test&&!update&&before==null) || (test&&!String.IsNullOrEmpty(Environment.GetEnvironmentVariable("CODEX_HOME"))))){
                var v=Paths.VersionDir(Paths.Current("current"));
                var configure=Paths.Command(Path.Combine(v,@"runtime\node.exe"),Path.Combine(v,@"browser\cli.mjs"),"setup");
                configure.EnvironmentVariables["MDY_BROWSER_HOME"]=Paths.Root;
                using(var child=Process.Start(configure)){child.WaitForExit(35000);}
            }
            if(progress!=null)progress.Report(activeSession?"更新已就绪，下次打开生效。":"安装完成，正在打开…");
            if(restart||(!test&&!update&&!activeSession))StartBrowser(Paths.Current("current"));
            else if(unchanged&&!test&&!update)Process.Start(Paths.Command(Path.Combine(Paths.Root,"MDYPlan.exe")));
            // Existing shortcuts do not block activation or restart, including if Explorer has locked one.
            if(!test&&before!=null&&switchedTo!=null){
                foreach(var folder in new[]{Environment.SpecialFolder.DesktopDirectory,Environment.SpecialFolder.Programs}){
                    try{Shortcut(Environment.GetFolderPath(folder),switchedTo,true);}catch(Exception){}
                }
            }
            return 0;
        }catch(Exception e){
            if(test||prepare)Console.Error.WriteLine(e.ToString());
            else if(restart||(!update&&!activeSession&&switchedTo!=null)){
                var restored=RestorePointer(before,previous,switchedTo);
                var message="计划站没有完成自动重启。"+(restored?"已恢复上一版本。":"")+"请从开始菜单或桌面重新打开 MDY 计划站。\r\n\r\n"+e.Message;
                try{File.WriteAllText(Path.Combine(Paths.Root,"restart-error.txt"),message,Encoding.UTF8);}catch(IOException){}catch(UnauthorizedAccessException){}
                MessageBox.Show(message,"MDY 计划站 · 重启未完成",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            }else MessageBox.Show(e.Message,"安装未完成",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            return 1;
        }finally{if(progress!=null)progress.Dispose();}
    }
}
