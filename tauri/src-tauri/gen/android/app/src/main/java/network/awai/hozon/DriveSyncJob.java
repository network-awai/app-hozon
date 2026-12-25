package network.awai.hozon;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.util.Log;
import org.json.JSONObject;

/** Sends in the background, once there is a network. A failed run is tried again later. */
public final class DriveSyncJob extends JobService {
    @Override public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            boolean again = false;
            try {
                JSONObject problem = new DriveSync(this).run().optJSONObject("problem");
                String code = problem == null ? "" : problem.getString("code");
                again = code.equals("offline") || code.equals("busy") || code.equals("unavailable");
            } catch (Exception e) {
                Log.w("AwaiDriveSync", "background run failed: " + e.getClass().getSimpleName());
            }
            jobFinished(params, again);
        }).start();
        return true;
    }

    /** Android has ended the job, for instance because the network went away. What was not sent is sent next time. */
    @Override public boolean onStopJob(JobParameters params) { return true; }
}
