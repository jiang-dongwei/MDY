using System;
using System.Text;
using System.Security.Cryptography;

internal static class Protect {
    private static readonly byte[] Context = Encoding.UTF8.GetBytes("MDY Plan Browser credentials v1");
    private static int Main(string[] args) {
        if (args.Length != 1) return 2;
        try {
            // Only anonymous pipes carry the secret. Arguments contain the operation name.
            byte[] input = Convert.FromBase64String(Console.In.ReadToEnd());
            byte[] output;
            if (args[0] == "seal")
                output = ProtectedData.Protect(input, Context, DataProtectionScope.CurrentUser);
            else if (args[0] == "open")
                output = ProtectedData.Unprotect(input, Context, DataProtectionScope.CurrentUser);
            else return 2;
            Console.Out.Write(Convert.ToBase64String(output));
            return 0;
        } catch { return 1; }
    }
}
