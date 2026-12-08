using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.Serialization.Json;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

public sealed class Binding {
    public string node { get; set; }
    public string git { get; set; }
    public string root { get; set; }
    public string store { get; set; }
    public bool developmentMain { get; set; }
}

internal static class WireHost {
    static readonly string Home = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string GenerationFile = Path.Combine(Home, "owner");
    static readonly string ErrorFile = Path.Combine(Home, "last-error.txt");
    static string EventName(string generation, string verb) { return @"Local\WIRE-" + generation + "-" + verb; }

    static EventWaitHandle CreateEvent(string generation, string verb) {
        var security = new EventWaitHandleSecurity();
        security.SetAccessRuleProtection(true, false);
        security.AddAccessRule(new EventWaitHandleAccessRule(WindowsIdentity.GetCurrent().User,
            EventWaitHandleRights.FullControl, AccessControlType.Allow));
        bool created;
        var handle = new EventWaitHandle(false, EventResetMode.ManualReset, EventName(generation, verb), out created, security);
        if (!created) { handle.Dispose(); throw new IOException("The WIRE control generation is already in use."); }
        return handle;
    }

    static string ReadGeneration() {
        Guid generation;
        using (var file = new FileStream(GenerationFile, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
        using (var reader = new StreamReader(file)) {
            if (!Guid.TryParseExact(reader.ReadToEnd(), "N", out generation)) throw new IOException("The WIRE owner is not ready.");
        }
        return generation.ToString("N");
    }

    static int Stop() {
        var id = ReadGeneration();
        using (var closed = EventWaitHandle.OpenExisting(EventName(id, "closed"), EventWaitHandleRights.Synchronize))
        using (var failed = EventWaitHandle.OpenExisting(EventName(id, "failed"), EventWaitHandleRights.Synchronize))
        using (var stop = EventWaitHandle.OpenExisting(EventName(id, "stop"), EventWaitHandleRights.Modify)) {
            stop.Set();
            if (WaitHandle.WaitAny(new WaitHandle[] { closed, failed }, 90000) != 0)
                throw new IOException("WIRE did not confirm a clean stop. Check the original owner and last-error.txt before restarting.");
        }
        return 0;
    }

    static int Start(Binding b, string selectedMain) {
        if (selectedMain != null && !b.developmentMain) throw new IOException("Selecting main requires an explicitly enrolled development host.");
        FileStream claim;
        try { claim = new FileStream(GenerationFile, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.Read); }
        catch (IOException e) {
            // A second click must not start another launcher or replace its control.
            if ((e.HResult & 0xffff) == 32) {
                if (selectedMain != null) throw new IOException("Cleanly stop the original development host before selecting a revision. Nothing was changed.");
                using (var ready = EventWaitHandle.OpenExisting(EventName(ReadGeneration(), "ready"), EventWaitHandleRights.Synchronize)) {
                    if (ready.WaitOne(0)) return 0;
                }
                throw new IOException("WIRE is starting or stopping. No second launcher was started.");
            }
            throw;
        }
        var generation = Guid.NewGuid().ToString("N");
        using (claim)
        using (var stop = CreateEvent(generation, "stop"))
        using (var closed = CreateEvent(generation, "closed"))
        using (var failed = CreateEvent(generation, "failed"))
        using (var serving = CreateEvent(generation, "ready"))
        using (var ended = new ManualResetEvent(false))
        using (var child = new Process()) {
            var bytes = Encoding.ASCII.GetBytes(generation);
            claim.SetLength(0); claim.Write(bytes, 0, bytes.Length); claim.Flush(true);
            File.Delete(ErrorFile);
            child.StartInfo = new ProcessStartInfo(b.node, "\"" + Path.Combine(Home, "managed.mjs") + "\"" + (selectedMain == null ? "" : " " + selectedMain)) {
                WorkingDirectory = b.root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            var env = child.StartInfo.EnvironmentVariables;
            env["PATH"] = Path.GetDirectoryName(b.git) + ";" + Path.GetDirectoryName(b.node) + ";" + env["PATH"];
            env["WORKIQ_EVIDENCE_DATA_DIR"] = b.store;
            env["WIRE_UPDATE_CHANNEL"] = b.developmentMain ? "main" : "release";
            env.Remove("NODE_OPTIONS"); env.Remove("NODE_PATH");
            string error = null;
            bool ready = false;
            child.OutputDataReceived += (sender, e) => { if (e.Data == "WIRE-HOST-READY") { ready = true; serving.Set(); } };
            child.ErrorDataReceived += (sender, e) => {
                const string prefix = "WIRE-HOST-ERROR: ";
                if (e.Data != null && e.Data.StartsWith(prefix, StringComparison.Ordinal))
                    error = e.Data.Substring(prefix.Length, Math.Min(e.Data.Length - prefix.Length, 1024));
            };
            child.Exited += (sender, e) => ended.Set();
            child.EnableRaisingEvents = true;
            child.Start(); child.BeginOutputReadLine(); child.BeginErrorReadLine();
            if (WaitHandle.WaitAny(new WaitHandle[] { ended, stop }) == 1) { serving.Reset(); child.StandardInput.Close(); }
            child.WaitForExit(); // Also drains the asynchronous diagnostic handlers.
            if (child.ExitCode == 0) { claim.Dispose(); closed.Set(); return 0; }
            string detail = error ?? "The WIRE launcher exited without confirming a clean close.";
            File.WriteAllText(ErrorFile, detail);
            failed.Set();
            if (!ready) throw new IOException(detail);
            return 1;
        }
    }

    [STAThread]
    static int Main(string[] args) {
        try {
            // Setup runs this once to learn whether Windows lets WIRE.exe run; it shows nothing.
            if (args.Length == 1 && args[0] == "probe") return 0;
            if (args.Length == 1 && args[0] == "stop") return Stop();
            string selected = null;
            if (args.Length == 2 && args[0] == "start-main" && Regex.IsMatch(args[1], @"\A(?:[0-9a-f]{40}|[0-9a-f]{64})\z")) selected = args[1];
            else if (args.Length != 0) throw new ArgumentException("Start WIRE with no arguments, use stop for a clean shutdown, or use start-main FULL_COMMIT on a development host.");
            using (var stream = File.OpenRead(Path.Combine(Home, "binding.json"))) {
                var b = (Binding)new DataContractJsonSerializer(typeof(Binding)).ReadObject(stream);
                return Start(b, selected);
            }
        } catch (WaitHandleCannotBeOpenedException) {
            MessageBox.Show("No running WIRE Windows host owns this generation.", "WIRE");
        } catch (Exception e) {
            MessageBox.Show(e.Message, "WIRE Windows host", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        return 1;
    }
}
