// JDK 21 source launcher, using the libraries from the executable application archive.
import com.sun.management.ThreadMXBean;
import java.lang.management.ManagementFactory;
import java.util.Arrays;
import java.util.Locale;
import java.util.UUID;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;

class HashCost {
    public static void main(String[] args) {
        var encoder = new Argon2PasswordEncoder(16, 32, 1, 19456, 2);
        var memory = ManagementFactory.getPlatformMXBean(ThreadMXBean.class);
        var password = UUID.randomUUID().toString();
        String encoded = encoder.encode(password);
        if (!encoder.matches(password, encoded)) throw new IllegalStateException();
        for (boolean verify : new boolean[]{false, true}) {
            long[] samples = new long[11];
            long begin = memory.getCurrentThreadAllocatedBytes();
            for (int n = 0; n < samples.length; n++) {
                long start = System.nanoTime();
                if (verify) {
                    if (!encoder.matches(password, encoded)) throw new IllegalStateException();
                } else {
                    encoded = encoder.encode(password);
                }
                samples[n] = System.nanoTime() - start;
            }
            long allocated = memory.getCurrentThreadAllocatedBytes() - begin;
            Arrays.sort(samples);
            System.out.printf(Locale.ROOT,"%s n=%d median=%.2f ms max=%.2f ms allocated=%.2f MiB/op%n",
                verify ? "matches" : "encode", samples.length, samples[5]/1e6, samples[10]/1e6,
                allocated / (1048576.0 * samples.length));
        }
    }
}
