using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using System.Reflection;
[assembly:AssemblyTitle("Lunaflix")]
[assembly:AssemblyProduct("Lunaflix")]
[assembly:AssemblyVersion("0.26.0.0")]
class Launcher {
 [STAThread] static void Main(string[] args) {
  try {
   string root=AppDomain.CurrentDomain.BaseDirectory;
   string script=Path.Combine(root,"Launch.ps1");
   if(!File.Exists(script))throw new FileNotFoundException("Keep Lunaflix.exe in the Lunaflix application folder.");
   var start=new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),@"WindowsPowerShell\v1.0\powershell.exe"));
   start.Arguments="-NoProfile -ExecutionPolicy Bypass -File \""+script+"\""+(Array.IndexOf(args,"--restart")>=0?" -Restart":"")+(Array.IndexOf(args,"--tv")>=0?" -TV":"");
   start.WorkingDirectory=root;start.UseShellExecute=true;start.WindowStyle=ProcessWindowStyle.Hidden;
   Process.Start(start);
  } catch(Exception e){MessageBox.Show(e.Message,"Lunaflix",MessageBoxButtons.OK,MessageBoxIcon.Error);}
 }
}
