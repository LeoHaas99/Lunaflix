using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

// Exercise a real, inactive WebView without starting Sunshine or making a display.
internal sealed class DualRemoteChecks : Form {
    [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
    protected override bool ShowWithoutActivation{get{return true;}}
    readonly WebView2 web=new WebView2{Dock=DockStyle.Fill,TabStop=false,Enabled=false};
    static int result=1;
    static Process browser;
    [STAThread]static int Main(){
        Application.EnableVisualStyles();
        using(var form=new DualRemoteChecks()){
            form.StartPosition=FormStartPosition.Manual;
            form.SetBounds(-25000,-25000,1600,900);
            form.ShowInTaskbar=false;
            form.Controls.Add(form.web);
            form.Shown+=(s,e)=>form.Run();
            Application.Run(form);
        }
        // WebView2 releases the temporary profile after the controller closes.
        if(browser!=null)using(browser)browser.WaitForExit(5000);
        return result;
    }
    async Task Expect(string condition){
        for(int i=0;i<80;i++){
            if(GetForegroundWindow()==Handle)throw new Exception("The remote took Windows focus.");
            if(await web.CoreWebView2.ExecuteScriptAsync(condition)=="true")return;
            await Task.Delay(50);
        }
        throw new Exception("Moonlight navigation failed: "+condition);
    }
    async void Run(){
        try{
            var dir=AppDomain.CurrentDomain.BaseDirectory;
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(dir,"profile"));
            await web.EnsureCoreWebView2Async(env);
            var core=web.CoreWebView2;
            browser=Process.GetProcessById((int)core.BrowserProcessId);
            await DualHost.ConfigureLibrary(core);
            core.SetVirtualHostNameToFolderMapping("lunaflix.test",Path.Combine(dir,"public"),CoreWebView2HostResourceAccessKind.Deny);
            core.Navigate("https://lunaflix.test/index.html?launcher=moonlight&layout=tv");
            await Expect("document.querySelector('#first')?.matches(':focus')");
            // Simulate Windows displacing the library, entirely offscreen.
            var assigned=Bounds;
            SetBounds(assigned.X+500,assigned.Y,1200,780);
            DualHost.PlaceLibrary(this,assigned);
            if(Bounds!=assigned)throw new Exception("The Moonlight window did not return to its display.");
            core.PostWebMessageAsString("ArrowRight");
            await Expect("document.querySelector('#second:focus') && getComputedStyle(document.querySelector('#second .avatar-tile')).boxShadow!=='none'");
            core.PostWebMessageAsString("Enter");
            await Expect("window.chosen==='second'");
            core.PostWebMessageAsString("ArrowLeft");
            await Expect("document.querySelector('#first')?.matches(':focus')");
            result=0;
        }catch(Exception error){Console.Error.WriteLine(error);}
        finally{Close();}
    }
}
