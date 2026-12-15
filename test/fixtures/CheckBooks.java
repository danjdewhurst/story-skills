import com.adobe.epubcheck.tool.EpubChecker;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

// Reuse the JVM and EPUBCheck's schemas, but give each book its own CLI
// invocation, JSON report and exit status. Paths can contain newlines.
class CheckBooks {
  public static void main(String[] args) throws Exception {
    var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.US_ASCII));
    for (String line; (line = input.readLine()) != null; ) {
      String file = new String(Base64.getDecoder().decode(line), StandardCharsets.UTF_8);
      int status = new EpubChecker().run(new String[] {
        file, "--json", file + ".json", "--quiet", "--failonwarnings"
      });
      System.out.println(status);
    }
  }
}
