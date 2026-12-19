using System;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Xml;

// Only the overlay's own elements use these cursors. The player and the library
// share the SVG paths, colors and hotspots without changing the Windows scheme.
internal static class PlayerCursor {
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    const int CursorWidth=13;
    const int DefaultCursorWidth=32;

    public static void Load(ResourceDictionary resources,Brush accent) {
        try { LoadArtwork(resources,accent); }
        catch(Exception error) {
            // A failed Windows cursor load must not take down playback controls.
            System.Diagnostics.Debug.WriteLine(error);
            resources["paw-arrow"]=Cursors.Arrow;
            resources["paw-point"]=resources["paw-press"]=Cursors.Hand;
            resources["paw-seek"]=resources["paw-drag"]=Cursors.SizeWE;
            resources["paw-unavailable"]=Cursors.No;
        }
    }
    static void LoadArtwork(ResourceDictionary resources,Brush accent) {
        var sheet=new XmlDocument{XmlResolver=null};
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("pointers.svg"))
            sheet.Load(stream);
        var root=sheet.DocumentElement;
        // Windows scales the whole cursor to the system size. Keep that canvas
        // and scale the artwork and its hotspot together inside it.
        int pixels=Math.Max(DefaultCursorWidth,Math.Min(256,GetSystemMetrics(CursorWidth)));
        int size=int.Parse(root.GetAttribute("width"));
        int units=int.Parse(root.GetAttribute("viewBox").Split(' ')[2]);
        double scale=pixels/(double)DefaultCursorWidth*size/units;
        var outline=(Brush)new BrushConverter().ConvertFromString(root.GetAttribute("stroke"));
        foreach(XmlElement symbol in root.GetElementsByTagName("symbol")){
            string id=symbol.GetAttribute("id");
            if(id=="busy")continue; // Only the library has pending actions.
            var tip=symbol.GetAttribute("data-tip").Split(' ');
            var visual=new DrawingVisual();
            using(var drawing=visual.RenderOpen()){
                foreach(XmlElement path in symbol.GetElementsByTagName("path")){
                    var fill=path.GetAttribute("fill")=="currentColor"?accent:Brushes.White;
                    string width=(path.HasAttribute("stroke-width")?path:root).GetAttribute("stroke-width");
                    var pen=new Pen(outline,double.Parse(width,CultureInfo.InvariantCulture)){
                        LineJoin=PenLineJoin.Round,StartLineCap=PenLineCap.Round,EndLineCap=PenLineCap.Round
                    };
                    drawing.DrawGeometry(fill,pen,Geometry.Parse(path.GetAttribute("d")));
                }
            }
            resources["paw-"+id]=Create(visual,pixels,scale,int.Parse(tip[0]),int.Parse(tip[1]));
        }
    }

    static Cursor Create(Visual visual,int pixels,double scale,int x,int y) {
        var bitmap=new RenderTargetBitmap(pixels,pixels,96*scale,96*scale,PixelFormats.Pbgra32);
        bitmap.Render(visual);
        var png=new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(bitmap));
        using(var stream=new MemoryStream())
        using(var writer=new BinaryWriter(stream)){
            // CUR directory with a single 32-bit PNG. A cursor entry stores
            // its hotspot where the planes and bit depth go in an icon.
            writer.Write((ushort)0);writer.Write((ushort)2);writer.Write((ushort)1);
            writer.Write((byte)pixels);writer.Write((byte)pixels);writer.Write((ushort)0);
            writer.Write((ushort)Math.Round(x*scale));writer.Write((ushort)Math.Round(y*scale));
            writer.Write(0);writer.Write(22);
            png.Save(stream);
            stream.Position=14;
            writer.Write((int)stream.Length-22);
            stream.Position=0;
            return new Cursor(stream,true);
        }
    }
}
