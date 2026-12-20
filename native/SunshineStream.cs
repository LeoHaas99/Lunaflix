using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

internal static class SunshineStream {
    [DllImport("iphlpapi.dll")] static extern uint GetExtendedUdpTable([Out] byte[] table,ref int bytes,bool sort,int family,int tableClass,uint reserved);

    // Sunshine binds consecutive video, control and audio UDP ports only
    // during a stream. Match the owner too, without assuming a fixed base port.
    internal static bool? Connected() {
        int bytes=0;
        const int IPv4=2,OwnerPid=1;
        // The table can grow between calls. An unreadable sample must never
        // count towards closing a user's playback window.
        if(GetExtendedUdpTable(null,ref bytes,false,IPv4,OwnerPid,0)!=122 || bytes<4)return null;
        var table=new byte[bytes];
        if(GetExtendedUdpTable(table,ref bytes,false,IPv4,OwnerPid,0)!=0)return null;
        bool connected=false;
        foreach(var host in Process.GetProcessesByName("sunshine")){
            using(host)connected|=OwnsStreamPorts(table,host.Id);
        }
        return connected;
    }
    internal static bool OwnsStreamPorts(byte[] table,int pid) {
        int count=BitConverter.ToInt32(table,0);
        var ports=new HashSet<int>();
        // MIB_UDPROW_OWNER_PID = IPv4 address, network-order port, PID.
        for(int i=0,offset=4;i<count;i++,offset+=12)
            if(BitConverter.ToInt32(table,offset+8)==pid)
                ports.Add(table[offset+4]*256+table[offset+5]);
        foreach(int port in ports)if(ports.Contains(port+1)&&ports.Contains(port+2))return true;
        return false;
    }
}
