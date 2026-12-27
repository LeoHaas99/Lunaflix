using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

// Exercise a real, inactive WebView without starting Sunshine or making a display.
internal static class DualRemoteChecks {
    [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")]static extern int GetWindowLong(IntPtr h,int index);
    [DllImport("user32.dll")]static extern bool ShowWindow(IntPtr h,int command);
    static DualHost host;
    static WebView2 web;
    static int result=1;
    static Process browser;
    [STAThread]static int Main(){
        Application.EnableVisualStyles();
        using(host=new DualHost()){
            web=(WebView2)host.Controls[0];
            host.SetBounds(-25000,-25000,1600,900);
            host.Shown+=(s,e)=>Run();
            Application.Run(host);
        }
        // WebView2 releases the temporary profile after the controller closes.
        if(browser!=null)using(browser)browser.WaitForExit(5000);
        return result;
    }
    static async Task Expect(string condition){
        for(int i=0;i<80;i++){
            if(GetForegroundWindow()==host.Handle)throw new Exception("The remote took Windows focus.");
            if(await web.CoreWebView2.ExecuteScriptAsync(condition)=="true")return;
            await Task.Delay(50);
        }
        throw new Exception("Moonlight navigation failed: "+condition);
    }
    static async void Run(){
        try{
            var dir=AppDomain.CurrentDomain.BaseDirectory;
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(dir,"profile"));
            await web.EnsureCoreWebView2Async(env);
            var core=web.CoreWebView2;
            browser=Process.GetProcessById((int)core.BrowserProcessId);
            await DualHost.ConfigureLibrary(core);
            core.SetVirtualHostNameToFolderMapping("lunaflix.test",Path.Combine(dir,"public"),CoreWebView2HostResourceAccessKind.Deny);
            int loads=0;
            core.NavigationStarting+=(s,e)=>loads++;
            core.Navigate("https://lunaflix.test/index.html?launcher=moonlight&layout=tv#test-room");
            await Expect("document.querySelector('#first')?.matches(':focus')");
            host.UpdateConnection(0,true);
            // Simulate Windows displacing the library, entirely offscreen.
            var assigned=host.Bounds;
            host.SetBounds(assigned.X+500,assigned.Y,1200,780);
            DualHost.PlaceLibrary(host,assigned);
            if(host.Bounds!=assigned)throw new Exception("The Moonlight window did not return to its display.");
            core.PostWebMessageAsString("ArrowRight");
            await Expect("document.querySelector('#second:focus') && getComputedStyle(document.querySelector('#second .avatar-tile')).boxShadow!=='none'");
            core.PostWebMessageAsString("Enter");
            await Expect("window.chosen==='second'");
            // A brief gap or unreadable sample must not reset the current page.
            host.UpdateConnection(500,false);
            host.UpdateConnection(3000,null);
            host.UpdateConnection(3500,false);
            host.UpdateConnection(6000,false);
            host.UpdateConnection(6500,true);
            core.PostWebMessageAsString("ArrowLeft");
            await Expect("window.chosen==='second' && document.querySelector('#first')?.matches(':focus')");
            if(loads!=1)throw new Exception("A short interruption reloaded the library.");

            // The old page is black and no longer has working controls. Resume
            // the same session twice, without a new Sunshine launch command.
            for(int i=1;i<=2;i++){
                int start=i*10000;
                await core.ExecuteScriptAsync("document.body.replaceChildren(); document.body.style.background='black'");
                host.UpdateConnection(start,false);
                host.UpdateConnection(start+3000,false);
                ShowWindow(host.Handle,i==1?0:7); // hidden, then minimized without activation
                DualHost.PlaceLibrary(host,assigned);
                host.UpdateConnection(start+4000,true);
                host.UpdateConnection(start+4500,true);
                await Expect("location.hash==='#test-room' && sessionStorage.viewer==='second' && document.querySelector('#grid #first')?.matches(':focus')");
                if(loads!=i+1||!IsWindowVisible(host.Handle)||(GetWindowLong(host.Handle,-20)&8)==0||
                   host.WindowState!=FormWindowState.Normal||host.Bounds!=assigned)
                    throw new Exception("Continue Streaming did not restore the remote display exactly once.");
                core.PostWebMessageAsString("ArrowRight");
                core.PostWebMessageAsString("Enter");
                await Expect("window.chosen==='second' && document.querySelector('#second')?.matches(':focus')");
            }
            result=0;
        }catch(Exception error){Console.Error.WriteLine(error);}
        finally{host.Close();}
    }
}
