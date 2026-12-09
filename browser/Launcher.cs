using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;

internal static class Launcher {
    [STAThread] static int Main(string[] args) {
        bool mcp=args.Length==2 && args[0]=="--mcp";
        try {
            Environment.SetEnvironmentVariable("MDY_BROWSER_HOME",Paths.Root);
            var dir=Paths.VersionDir(Paths.Current("current"));
            if(args.Length==1&&args[0]=="--refresh-launcher"){
                using(var m=Paths.InstallerLock()){
                    var active=Paths.Current("current");
                    var location=System.Reflection.Assembly.GetExecutingAssembly().Location;
                    if(!String.Equals(location,Path.Combine(Paths.VersionDir(active),"MDYPlan.exe"),StringComparison.OrdinalIgnoreCase))return 2;
                    bool launcher=Paths.RefreshLauncher(active);
                    bool links=ShortcutIcons.Refresh(active);
                    return launcher&&links?0:1;
                }
            }
            if(mcp) {
                var info=Paths.Command(Path.Combine(dir,"runtime","node.exe"),Path.Combine(dir,"browser","cli.mjs"),"stdio",args[1]);
                info.RedirectStandardInput=true; info.RedirectStandardOutput=true; info.RedirectStandardError=true;
                info.StandardOutputEncoding=System.Text.Encoding.UTF8;
                Console.InputEncoding=new System.Text.UTF8Encoding(false);
                Console.OutputEncoding=new System.Text.UTF8Encoding(false);
                using(var p=Process.Start(info)) {
                    var stdin=System.Threading.Tasks.Task.Run(async delegate {
                        try {
                            using(var reader=new StreamReader(Console.OpenStandardInput(),new System.Text.UTF8Encoding(false))){
                                string line;
                                while((line=await reader.ReadLineAsync())!=null){
                                    await p.StandardInput.WriteLineAsync(line);await p.StandardInput.FlushAsync();
                                }
                            }
                        } finally { p.StandardInput.Close(); }
                    });
                    var stdout=System.Threading.Tasks.Task.Run(async delegate {
                        using(var writer=new StreamWriter(Console.OpenStandardOutput(),new System.Text.UTF8Encoding(false))){
                            string line;
                            while((line=await p.StandardOutput.ReadLineAsync())!=null){await writer.WriteLineAsync(line);await writer.FlushAsync();}
                        }
                    });
                    var stderr=p.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
                    p.WaitForExit();System.Threading.Tasks.Task.WaitAll(stdout,stderr);return p.ExitCode;
                }
            }
            if(Array.IndexOf(args,"--rollback")>=0){
                Paths.WaitForParent(args);
                using(var m=Paths.InstallerLock()){
                    if(Paths.SessionsOpen())throw new IOException("请先关闭其他账号窗口");
                    var old=Paths.Current("previous");Paths.Point("current",old);Paths.Point("previous",Path.GetFileName(dir));
                    dir=Paths.VersionDir(old);
                    if(Array.IndexOf(args,"--qa-no-launch")>=0 && Path.GetFileName(Paths.Root.TrimEnd(Path.DirectorySeparatorChar)).StartsWith("mdy-browser-qa-"))return 0;
                }
            }
            Process.Start(Paths.Command(Path.Combine(dir,"runtime","node.exe"),Path.Combine(dir,"browser","cli.mjs"),"launch"));return 0;
        }catch(Exception e){if(mcp||Array.IndexOf(args,"--refresh-launcher")>=0)Console.Error.WriteLine(e.Message);else MessageBox.Show(e.Message,"MDY 计划站");return 1;}
    }
}
