using System;
using System.IO;
using System.Diagnostics;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

internal static class Paths {
    [System.Runtime.InteropServices.DllImport("shell32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
    static extern void SHChangeNotify(int eventId,uint flags,string item,IntPtr unused);
    internal static void NotifyUpdated(string path) { SHChangeNotify(0x00002000,5,path,IntPtr.Zero); } // SHCNE_UPDATEITEM / SHCNF_PATHW
    // Caller holds InstallerLock. Never replace the MCP shim or change a pin.
    internal static bool RefreshLauncher(string version) {
        var name="MDYPlan.exe";
        var target=Path.Combine(Root,name);
        var source=Path.Combine(VersionDir(version),name);
        var temp=target+"."+Guid.NewGuid().ToString("N")+".tmp";
        try {
            var installed=System.Reflection.AssemblyName.GetAssemblyName(target).Version;
            var candidate=System.Reflection.AssemblyName.GetAssemblyName(source).Version;
            if(installed>=candidate)return true;
            File.Copy(source,temp);
            File.Replace(temp,target,null);
            NotifyUpdated(target);
            return true;
        }catch(IOException){return false;}
         catch(UnauthorizedAccessException){return false;}
         catch(BadImageFormatException){return false;}
        finally{try{File.Delete(temp);}catch(IOException){}catch(UnauthorizedAccessException){}}
    }
    internal static string Root { get {
        var local=AppDomain.CurrentDomain.BaseDirectory;
        var configured=Environment.GetEnvironmentVariable("MDY_BROWSER_HOME");
        if(!String.IsNullOrEmpty(configured))return Path.GetFullPath(configured);
        if(File.Exists(Path.Combine(local,"current")) && File.Exists(Path.Combine(local,"CodexBridge.exe")))return local;
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"MDYPlanBrowser");
    }}
    internal static string VersionDir(string version) {
        if (!Regex.IsMatch(version, @"^\d{1,5}\.\d{1,5}\.\d{1,5}$")) throw new InvalidDataException("安装版本无效");
        return Path.Combine(Root,"versions",version);
    }
    internal static string Current(string key) { return File.ReadAllText(Path.Combine(Root,key)).Trim(); }
    internal static void Point(string key,string version) {
        var dir=VersionDir(version);
        if(!File.Exists(Path.Combine(dir,"engine","MDYWorkspace.exe")) || !File.Exists(Path.Combine(dir,"ready")))throw new InvalidDataException("版本安装不完整");
        var file=Path.Combine(Root,key);
        var temp=file+"."+Guid.NewGuid().ToString("N");
        File.WriteAllText(temp,version);
        if(File.Exists(file)) File.Replace(temp,file,null); else File.Move(temp,file);
    }
    internal static bool SessionsOpen() {
        var root=Path.Combine(Root,"profiles");
        if(!Directory.Exists(root))return false;
        foreach(var profile in Directory.GetDirectories(root)) {
            var file=Path.Combine(profile,"session.lock");
            if(!File.Exists(file))continue;
            try {int pid=Int32.Parse(File.ReadAllText(file));using(var proc=Process.GetProcessById(pid)){if(!proc.HasExited)return true;}}
            catch(ArgumentException){} catch(FileNotFoundException){}
        }
        return false;
    }
    internal static void WaitForParent(string[] args) {
        int idx=Array.IndexOf(args,"--wait-pid");int pid;
        if(idx<0 || idx+1>=args.Length || !Int32.TryParse(args[idx+1],out pid) || pid<=0)return;
        try { using(var parent=Process.GetProcessById(pid)){if(!parent.WaitForExit(20000))throw new IOException("请关闭正在使用的计划站窗口后重试");} }
        catch(ArgumentException){}
    }
    private sealed class InstallerMutex : IDisposable {
        readonly Mutex mutex=new Mutex(false,@"Local\MDYPlanBrowserInstaller");
        internal InstallerMutex(){
            try { if(!mutex.WaitOne(TimeSpan.FromMinutes(3)))throw new IOException("另一个安装正在进行"); }
            catch(AbandonedMutexException){}
            catch{mutex.Dispose();throw;}
        }
        public void Dispose(){mutex.ReleaseMutex();mutex.Dispose();}
    }
    internal static IDisposable InstallerLock() { return new InstallerMutex(); }
    internal static string Arg(string value) {
        // Windows argv quoting retains backslashes preceding the terminating quote.
        return "\"" + Regex.Replace(value, "(\\\\*)(\"|$)", m => new String('\\',m.Groups[1].Length*2)+(m.Groups[2].Value=="\""?"\\\"":"")) + "\"";
    }
    internal static ProcessStartInfo Command(string file, params string[] args) {
        return new ProcessStartInfo(file,String.Join(" ",args.Select(Arg))) {
            UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Path.GetDirectoryName(file)
        };
    }
}
