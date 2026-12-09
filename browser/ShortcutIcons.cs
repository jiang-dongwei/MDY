using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Text.RegularExpressions;

internal static class ShortcutIcons {
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    class ShellLink { }

    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLinkW {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path,int size,IntPtr findData,uint flags);
        void GetIDList(out IntPtr pidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder text,int size);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string text);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path,int size);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string path);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args,int size);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int cmd);
        void SetShowCmd(int cmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path,int size,out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path,int index);
    }

    static readonly StringComparison IgnoreCase=StringComparison.OrdinalIgnoreCase;
    const string IconRelative=@"browser\desktop\plan.ico";

    // Disallow device/UNC paths, alternate streams, relative paths, and every existing reparse component.
    static string LocalPath(string raw) {
        if(String.IsNullOrEmpty(raw)||!Regex.IsMatch(raw,@"^[A-Za-z]:\\[^:]+$")||raw.IndexOf('/')>=0)return null;
        return Path.GetFullPath(raw);
    }
    static bool Ordinary(string path,bool directory) {
        if(path==null)return false;
        try {
            for(var part=path;part!=null;part=Path.GetDirectoryName(part),directory=true){
                var flags=File.GetAttributes(part);
                if((flags&FileAttributes.ReparsePoint)!=0||((flags&FileAttributes.Directory)!=0)!=directory)return false;
            }
            return true;
        }catch(FileNotFoundException){return false;}catch(DirectoryNotFoundException){return false;}
    }

    sealed class Link : IDisposable {
        readonly object com=new ShellLink();
        internal IShellLinkW Native { get { return (IShellLinkW)com; } }
        internal IPersistFile Persist { get { return (IPersistFile)com; } }
        internal string Target() { var b=new StringBuilder(32768);Native.GetPath(b,b.Capacity,IntPtr.Zero,4);return b.ToString(); } // SLGP_RAWPATH: never resolve or launch.
        internal string Icon(out int index) { var b=new StringBuilder(32768);Native.GetIconLocation(b,b.Capacity,out index);return b.ToString(); }
        internal string[] Fields() {
            var b=new StringBuilder(32768); Native.GetDescription(b,b.Capacity); var description=b.ToString();
            b.Clear(); Native.GetArguments(b,b.Capacity); var args=b.ToString();
            b.Clear(); Native.GetWorkingDirectory(b,b.Capacity);
            short key; int cmd; Native.GetHotkey(out key); Native.GetShowCmd(out cmd);
            return new[]{Target(),description,args,b.ToString(),key.ToString(),cmd.ToString()};
        }
        public void Dispose(){Marshal.FinalReleaseComObject(com);}
    }

    static bool Matches(string raw,string expected) {return String.Equals(LocalPath(raw),expected,IgnoreCase);}
    static bool Legacy(string raw,string versions,Version active) {
        var path=LocalPath(raw);
        if(path==null||!path.StartsWith(versions+"\\",IgnoreCase))return false;
        var suffix=path.Substring(versions.Length+1);
        var match=Regex.Match(suffix,@"^(\d{1,5}\.\d{1,5}\.\d{1,5})\\browser\\desktop\\plan\.ico$",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
        Version previous;
        return match.Success&&Version.TryParse(match.Groups[1].Value,out previous)&&previous<active&&Ordinary(path,false);
    }

    static bool Verify(string path,string icon,string[] fields) {
        using(var link=new Link()){
            link.Persist.Load(path,0);
            int index; return Matches(link.Icon(out index),icon)&&index==0&&link.Fields().SequenceEqual(fields);
        }
    }

    static bool Repair(string path,string launcher,string versions,string icon,Version active) {
        var token=Guid.NewGuid().ToString("N").Substring(0,8);
        var folder=Path.GetDirectoryName(path);
        var temp=Path.Combine(folder,token+".lnk");
        var backup=Path.Combine(folder,token+".bak");
        // IPersistFile uses classic MAX_PATH and can truncate a too-long output name.
        if(temp.Length>=260||backup.Length>=260||File.Exists(temp)||File.Exists(backup))return false;
        bool verified=false;
        try {
            if(!Ordinary(path,false))return true;
            var original=new FileInfo(path);
            if(original.Length>1024*1024)return true;
            var bytes=File.ReadAllBytes(path);
            string[] fields;
            using(var link=new Link()){
                link.Persist.Load(path,0);
                if(!Matches(link.Target(),launcher))return true;
                int index;
                if(!Legacy(link.Icon(out index),versions,active)||index!=0)return true;
                fields=link.Fields();
                link.Native.SetIconLocation(icon,0);
                link.Persist.Save(temp,false);
            }
            if(!Ordinary(temp,false)||!Verify(temp,icon,fields))return false;
            if(!Ordinary(path,false)||!File.ReadAllBytes(path).SequenceEqual(bytes))return false;
            File.Replace(temp,path,backup);
            try {verified=Verify(path,icon,fields);}finally{
                // Restore exact previous bytes if the committed link cannot be verified. Keep backup if restoration itself fails.
                if(!verified)File.Replace(backup,path,null);
            }
            if(!verified)return false;
            Paths.NotifyUpdated(path);
            return true;
        }catch(IOException){return false;}
         catch(UnauthorizedAccessException){return false;}
         catch(COMException){return false;}
         catch(ArgumentException){return true;}
        finally {DeleteTemporary(temp);if(verified)DeleteTemporary(backup);}
    }

    static void DeleteTemporary(string path) { try { if(Ordinary(path,false))File.Delete(path); }catch(IOException){}catch(UnauthorizedAccessException){} }

    internal static bool Refresh(string version) {
        try {
            var root=LocalPath(Paths.Root);
            if(!Ordinary(root,true)||!Ordinary(Path.Combine(root,"current"),false))return true;
            var launcher=Path.Combine(root,"MDYPlan.exe");
            var versions=Path.Combine(root,"versions");
            var icon=Path.Combine(Paths.VersionDir(version),IconRelative);
            if(!Ordinary(launcher,false)||!Ordinary(icon,false))return true;
            var appData=LocalPath(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData));
            if(appData==null)return true;
            var pins=Path.Combine(appData,@"Microsoft\Internet Explorer\Quick Launch\User Pinned");
            var implicitLinks=Path.Combine(pins,"ImplicitAppShortcuts");
            var folders=new[]{Path.Combine(pins,"TaskBar")}.AsEnumerable();
            if(Ordinary(implicitLinks,true))folders=folders.Concat(Directory.EnumerateDirectories(implicitLinks)
                .Where(dir=>Regex.IsMatch(Path.GetFileName(dir),@"^[0-9a-fA-F]{1,16}$")));
            var active=Version.Parse(version);
            bool complete=true;
            // These are created by the installer; treat custom icons in either the same as custom pinned icons.
            foreach(var known in new[]{Environment.SpecialFolder.DesktopDirectory,Environment.SpecialFolder.Programs}){
                var folder=LocalPath(Environment.GetFolderPath(known));
                if(Ordinary(folder,true))complete=Repair(Path.Combine(folder,"MDY 计划站.lnk"),launcher,versions,icon,active)&&complete;
            }
            foreach(var folder in folders.Where(dir=>Ordinary(dir,true)))
                foreach(var path in Directory.EnumerateFiles(folder,"*.lnk",SearchOption.TopDirectoryOnly))
                    if(String.Equals(Path.GetExtension(path),".lnk",IgnoreCase))complete=Repair(path,launcher,versions,icon,active)&&complete;
            return complete;
        }catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}
    }
}