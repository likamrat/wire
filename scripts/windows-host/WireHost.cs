using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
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
    static readonly string ShortcutFile = Path.Combine(Home, "shortcut-status.txt");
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
        string id = null;
        try { id = ReadGeneration(); } catch (IOException) { /* No WIRE.exe has started here, or it isn't ready. */ }
        if (id != null) {
            try {
                using (var closed = EventWaitHandle.OpenExisting(EventName(id, "closed"), EventWaitHandleRights.Synchronize))
                using (var failed = EventWaitHandle.OpenExisting(EventName(id, "failed"), EventWaitHandleRights.Synchronize))
                using (var stop = EventWaitHandle.OpenExisting(EventName(id, "stop"), EventWaitHandleRights.Modify)) {
                    stop.Set();
                    if (WaitHandle.WaitAny(new WaitHandle[] { closed, failed }, 90000) != 0)
                        throw new PlainException("WIRE didn't stop within 90 seconds. Wait a moment, then choose Stop WIRE again.");
                }
                return 0;
            } catch (WaitHandleCannotBeOpenedException) { /* WIRE.exe isn't running it; the Node.js launcher may be. */ }
        }
        if (StopBackground()) return 0;
        throw new PlainException("WIRE isn't running.", true);
    }

    // WIRE started hidden through Node.js (background.mjs) owns this host's named pipe and stops when asked on it.
    static bool StopBackground() {
        using (var pipe = new NamedPipeClientStream(".", "WIRE-host-" + Path.GetFileName(Home.TrimEnd('\\')), PipeDirection.InOut)) {
            try { pipe.Connect(2000); } catch (TimeoutException) { return false; } catch (IOException) { return false; }
            var writer = new StreamWriter(pipe) { AutoFlush = true };
            writer.Write("stop\n");
            var reply = new StreamReader(pipe).ReadLineAsync();
            if (!reply.Wait(90000)) throw new PlainException("WIRE didn't stop within 90 seconds. Wait a moment, then choose Stop WIRE again.");
            if (reply.Result != "closed") throw new PlainException("WIRE stopped, but didn't close cleanly. Open WIRE again to restart it.");
            return true;
        }
    }

    // This is a receipt for the current running generation, not a claim that
    // a shortcut verified during a previous start still exists.
    static int VerifyShortcuts() {
        try {
            var id = ReadGeneration();
            using (var ready = EventWaitHandle.OpenExisting(EventName(id, "ready"), EventWaitHandleRights.Synchronize)) {
                var result = File.ReadAllLines(ShortcutFile);
                if (result.Length == 2 && result[0] == id && ready.WaitOne(0) && ReadGeneration() == id) {
                    if (result[1] == "verified") return 0;
                    if (result[1] == "start") return 2;
                    if (result[1] == "stop") return 3;
                    if (result[1] == "start+stop") return 4;
                }
            }
        } catch (IOException) { }
          catch (WaitHandleCannotBeOpenedException) { }
        return 1;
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
                throw new PlainException("WIRE is already starting. Wait a moment, then open it again.", true);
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
            child.OutputDataReceived += (sender, e) => {
                if (e.Data == "WIRE-HOST-READY") { ready = true; serving.Set(); }
                const string prefix = "WIRE-HOST-SHORTCUTS: ";
                if (e.Data == null || !e.Data.StartsWith(prefix, StringComparison.Ordinal)) return;
                string status = e.Data.Substring(prefix.Length);
                if (status == "verified " + Path.GetFileName(Home.TrimEnd('\\'))) status = "verified";
                else if (status != "start" && status != "stop" && status != "start+stop") status = "unverified";
                try { File.WriteAllLines(ShortcutFile, new[] { generation, status }); }
                catch (IOException) { Report("WIRE couldn't save the shortcut check. Setup is incomplete.", true); }
                catch (UnauthorizedAccessException) { Report("WIRE couldn't save the shortcut check. Setup is incomplete.", true); }
            };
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
            string detail = error ?? "WIRE stopped unexpectedly. Open WIRE again to restart it.";
            File.WriteAllText(ErrorFile, detail);
            failed.Set();
            if (!ready) throw new PlainException(detail);
            return 1;
        }
    }

    // A message written for the person using WIRE, shown as it is; `information` marks one that isn't a failure.
    sealed class PlainException : Exception {
        public readonly bool Information;
        public PlainException(string message, bool information = false) : base(message) { Information = information; }
    }

    [STAThread]
    static int Main(string[] args) {
        // start-quiet and stop-quiet (used by the Copilot plugin) never show a dialog: a refusal goes only to last-error.txt.
        bool quiet = args.Length == 1 && (args[0] == "start-quiet" || args[0] == "stop-quiet" || args[0] == "verify-shortcuts");
        try {
            // Setup runs this once to learn whether Windows lets WIRE.exe run; it shows nothing.
            if (args.Length == 1 && args[0] == "probe") return 0;
            if (args.Length == 1 && args[0] == "verify-shortcuts") return VerifyShortcuts();
            if (args.Length == 1 && (args[0] == "stop" || args[0] == "stop-quiet")) return Stop();
            string selected = null;
            if (args.Length == 2 && args[0] == "start-main" && Regex.IsMatch(args[1], @"\A(?:[0-9a-f]{40}|[0-9a-f]{64})\z")) selected = args[1];
            else if (args.Length != 0 && !(args.Length == 1 && args[0] == "start-quiet"))
                throw new ArgumentException("Start WIRE with no arguments or start-quiet, use stop or stop-quiet for a clean shutdown, or use start-main FULL_COMMIT on a development host.");
            using (var stream = File.OpenRead(Path.Combine(Home, "binding.json"))) {
                var b = (Binding)new DataContractJsonSerializer(typeof(Binding)).ReadObject(stream);
                return Start(b, selected);
            }
        } catch (PlainException e) {
            if (e.Information) { if (!quiet) MessageBox.Show(e.Message, "WIRE", MessageBoxButtons.OK, MessageBoxIcon.Information); return 0; }
            Report(e.Message, quiet);
        } catch (Exception e) {
            Report("WIRE couldn't start or stop. If this keeps happening, report it at https://github.com/likamrat/wire/issues with this message: " + e.Message, quiet);
        }
        return 1;
    }

    static void Report(string message, bool quiet) {
        try { File.WriteAllText(ErrorFile, message); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        if (!quiet) MessageBox.Show(message, "WIRE", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}
