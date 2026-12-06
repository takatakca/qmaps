import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Path;
import java.security.CodeSigner;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Set;
import java.util.jar.JarFile;

class VerifyStoreBundle {
    // SHA-256 of the DER certificate used by the QMAPS upload key (signed RC3).
    private static final String UPLOAD_CERT_SHA256 =
            "3db2374aaa43fccc82a4bb9420f693324b7c99c87bc18e8ed88e099a668edbe6";

    private static boolean isSignatureMetadata(String name) {
        String upper = name.toUpperCase(Locale.ROOT);
        return upper.equals("META-INF/MANIFEST.MF")
                || upper.matches("META-INF/[^/]+\\.(SF|RSA|DSA|EC)");
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 1) {
            throw new IllegalArgumentException("Usage: java VerifyStoreBundle.java path/to/bundle.aab");
        }
        Path bundle = Path.of(args[0]);
        Set<String> names = new HashSet<>();
        MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
        try (JarFile jar = new JarFile(bundle.toFile(), true)) {
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                if (entry.isDirectory()) continue;
                String name = entry.getName();
                if (!names.add(name)) throw new SecurityException("Duplicate entry: " + name);
                if (isSignatureMetadata(name)) continue;
                // JarFile verifies a signed entry when its stream is fully consumed.
                try (InputStream data = jar.getInputStream(entry)) {
                    data.transferTo(OutputStream.nullOutputStream());
                }
                CodeSigner[] signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1) {
                    throw new SecurityException("Missing or unexpected signers: " + name);
                }
                var certificate = signers[0].getSignerCertPath().getCertificates().get(0);
                String fingerprint = HexFormat.of().formatHex(sha256.digest(certificate.getEncoded()));
                if (!UPLOAD_CERT_SHA256.equals(fingerprint)) {
                    throw new SecurityException("Unexpected upload certificate: " + name);
                }
            }
        }
        if (!names.containsAll(Set.of("BundleConfig.pb", "base/manifest/AndroidManifest.xml",
                "base/dex/classes.dex"))) {
            throw new IllegalArgumentException("Expected a QMAPS Android App Bundle with its base module");
        }
        System.out.println("Verified Android bundle and QMAPS upload certificate: " + bundle.getFileName());
    }
}
