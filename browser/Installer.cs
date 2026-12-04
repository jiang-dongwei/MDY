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
    static void Shortcut(string folder) {
        Directory.CreateDirectory(folder);
        var type=Type.GetTypeFromProgID("WScript.Shell",true);
        dynamic shell=Activator.CreateInstance(type);
        dynamic link=shell.CreateShortcut(Path.Combine(folder,"MDY 计划站.lnk"));
        link.TargetPath=Path.Combine(Paths.Root,"MDYPlan.exe");link.WorkingDirectory=Paths.Root;
        link.Description="MDY 计划站专用浏览器";link.Save();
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
    [STAThread] static int Main(string[] args) {
        bool test=Array.IndexOf(args,"--test-install")>=0;
        if(test && String.IsNullOrEmpty(Environment.GetEnvironmentVariable("MDY_BROWSER_HOME")))return 2;
        bool restart=Array.IndexOf(args,"--restart")>=0 || (!test && Array.IndexOf(args,"--update")>=0 && Array.IndexOf(args,"--wait-pid")>=0);
        bool prepare=Array.IndexOf(args,"--prepare-only")>=0;
        bool activeSession=false;
        bool update=Array.IndexOf(args,"--update")>=0;
        ProgressWindow progress=null;
        try {
            Paths.WaitForParent(args);
            if(!test&&!update&&!prepare){Application.EnableVisualStyles();progress=new ProgressWindow();}
            using(var mutex=Paths.InstallerLock()) {
                activeSession=Paths.SessionsOpen();
                Directory.CreateDirectory(Paths.Root);
                var versions=Path.Combine(Paths.Root,"versions");Directory.CreateDirectory(versions);
                string version=Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
                var final=Paths.VersionDir(version);
                var pointer=Path.Combine(Paths.Root,"current");
                if(File.Exists(pointer)){
                    var installed=Paths.Current("current");
                    if(Version.Parse(installed)>=Version.Parse(version) && File.Exists(Path.Combine(Paths.VersionDir(installed),"ready")) && File.Exists(Path.Combine(Paths.Root,"MDYPlan.exe"))){
                        if(restart||(!test&&!update&&!prepare))Process.Start(Paths.Command(Path.Combine(Paths.Root,"MDYPlan.exe")));
                        return 0;
                    }
                }
                if(progress!=null)progress.Report(activeSession?"正在更新，当前窗口可以继续使用…":"正在安装 MDY 计划站…");
                if(!Directory.Exists(final)) {
                    var stage=Path.Combine(versions,"install-"+Guid.NewGuid().ToString("N"));
                    Directory.CreateDirectory(stage);
                    try {
                        using(var resource=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))
                        using(var zip=new ZipArchive(resource,ZipArchiveMode.Read)){
                            if(zip.GetEntry("engine/MDYWorkspace.exe")==null){
                                if(!File.Exists(pointer))throw new InvalidDataException("首次安装请下载 MDY 计划站完整安装包。");
                                var baseDir=Paths.VersionDir(Paths.Current("current"));
                                var ini=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(File.ReadAllText(Path.Combine(baseDir,@"browser\settings.json")));
                                if((string)ini["electronVersion"]!=RuntimeBase.Engine)throw new InvalidDataException("组件所需的浏览器内核不一致");
                                using(var sha=System.Security.Cryptography.SHA256.Create())
                                using(var node=File.OpenRead(Path.Combine(baseDir,@"runtime\node.exe")))
                                    if(BitConverter.ToString(sha.ComputeHash(node)).Replace("-","").ToLowerInvariant()!=RuntimeBase.Node)throw new InvalidDataException("组件所需的 Node 运行时不一致");
                                foreach(var name in new[]{"engine","runtime"})ShareRuntime(Path.Combine(baseDir,name),Path.Combine(stage,name));
                            }
                            foreach(var item in zip.Entries){
                                if(progress!=null)Application.DoEvents();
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
                if(prepare)return 0;
                foreach(var exe in new[]{"MDYPlan.exe","CodexBridge.exe"}) {
                    var dest=Path.Combine(Paths.Root,exe);if(!File.Exists(dest))File.Copy(Path.Combine(final,exe),dest);
                }
                if(File.Exists(Path.Combine(Paths.Root,"current")) && Paths.Current("current")!=version)Paths.Point("previous",Paths.Current("current"));
                Paths.Point("current",version);
                if(!test){
                    Shortcut(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
                    Shortcut(Environment.GetFolderPath(Environment.SpecialFolder.Programs));
                }
            }
            if(progress!=null)progress.Report(activeSession?"更新已就绪，下次打开生效。":"安装完成，正在打开…");
            if(!test || !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("CODEX_HOME"))){
                var v=Paths.VersionDir(Paths.Current("current"));
                var configure=Paths.Command(Path.Combine(v,@"runtime\node.exe"),Path.Combine(v,@"browser\cli.mjs"),"setup");
                configure.EnvironmentVariables["MDY_BROWSER_HOME"]=Paths.Root;
                using(var child=Process.Start(configure)){child.WaitForExit(35000);}
            }
            if(restart||(!test&&!activeSession))Process.Start(Paths.Command(Path.Combine(Paths.Root,"MDYPlan.exe")));return 0;
        }catch(Exception e){if(test||prepare)Console.Error.WriteLine(e.ToString());else MessageBox.Show(e.Message,"安装未完成",MessageBoxButtons.OK,MessageBoxIcon.Warning);return 1;}finally{if(progress!=null)progress.Dispose();}
    }
}
