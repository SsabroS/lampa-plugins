package local.ssabros.synoprogress;
import android.app.Activity;
import android.os.Bundle;
import android.widget.TextView;

public final class MainActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ProgressService.start(this);
        TextView message = new TextView(this);
        message.setText("NAS Media Progress\n\nSynology + QNAP\nПрогресс Formovie синхронизируется в фоне. Можно вернуться в Lampa.");
        message.setTextSize(22);
        message.setPadding(36, 36, 36, 36);
        setContentView(message);
    }
}