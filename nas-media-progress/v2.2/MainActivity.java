package local.ssabros.synoprogress;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.text.InputType;
import android.view.View;
import android.widget.*;
import java.net.URI;

public final class MainActivity extends Activity {
    private final Handler handler = new Handler();
    private SharedPreferences prefs;
    private TextView status, synoStatus, qnapStatus;
    private Button synoAddress, qnapAddress, intervalButton;
    private LinearLayout root;
    private int dp(float n) { return (int)(n * getResources().getDisplayMetrics().density + .5f); }
    private final Runnable refresh = new Runnable() {
        public void run() {
            SharedPreferences p = getSharedPreferences("nas_status", MODE_PRIVATE);
            setTextIfChanged(status,ProgressService.running ? "Фоновая служба: работает" : "Фоновая служба: остановлена");
            status.setTextColor(ProgressService.running ? 0xff80d8a0 : 0xffffc080);
            setTextIfChanged(synoStatus, readable(p.getString("Synology","Ожидание синхронизации")));
            setTextIfChanged(qnapStatus, readable(p.getString("QNAP","Ожидание синхронизации")));
            handler.postDelayed(this, 1000);
        }
    };
    private void setTextIfChanged(TextView t,String value){if(!value.contentEquals(t.getText()))t.setText(value);}
    private String readable(String value) {
        if(value.contains("ConnectException") || value.contains("SocketTimeoutException")) return "Сервер не отвечает";
        if(value.contains("HTTP 404")) return "API прогресса не установлен";
        if(value.contains("HTTP 401") || value.contains("HTTP 403")) return "Ошибка авторизации API";
        return value;
    }
    private TextView label(String text,int size,int color) {
        TextView t = new TextView(this); t.setText(text); t.setTextSize(size); t.setTextColor(color);
        t.setPadding(dp(8),dp(2),dp(8),dp(2)); return t;
    }
    private GradientDrawable bg(boolean focused) {
        GradientDrawable g=new GradientDrawable(); g.setColor(focused?0xff30496b:0xff202b3c);
        g.setCornerRadius(dp(10)); g.setStroke(dp(focused?3:1),focused?0xff95c9ff:0xff40516a); return g;
    }
    private Button button(LinearLayout parent,String title,View.OnClickListener click) {
        Button b=new Button(this); b.setText(title); b.setTextSize(16); b.setAllCaps(false);
        b.setTextColor(Color.WHITE); b.setMinHeight(dp(42)); b.setPadding(dp(10),dp(4),dp(10),dp(4));
        b.setBackground(bg(false)); b.setFocusable(true);
        b.setOnFocusChangeListener((view,focus)->view.setBackground(bg(focus)));
        b.setOnClickListener(click);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2); lp.setMargins(0,dp(3),0,dp(3)); parent.addView(b,lp); return b;
    }
    private Switch toggle(LinearLayout p,String title,String key) {
        Switch s=new Switch(this); s.setText(title); s.setTextSize(16); s.setTextColor(Color.WHITE);
        s.setPadding(dp(10),dp(8),dp(10),dp(8)); s.setFocusable(true); s.setClickable(true);
        s.setBackground(bg(false)); s.setChecked(prefs.getBoolean(key,true));
        s.setOnFocusChangeListener((view,focus)->view.setBackground(bg(focus)));
        s.setOnCheckedChangeListener((v,checked)->{prefs.edit().putBoolean(key,checked).apply();ProgressService.start(this);});
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.setMargins(0,dp(3),0,dp(3));p.addView(s,lp);return s;
    }
    private LinearLayout panel(String title) {
        LinearLayout p=new LinearLayout(this);p.setOrientation(LinearLayout.VERTICAL);
        p.setPadding(dp(12),dp(8),dp(12),dp(8));
        GradientDrawable g=new GradientDrawable();g.setColor(0xff151e2b);g.setCornerRadius(dp(12));p.setBackground(g);
        TextView h=label(title,20,0xffa8d0ff);h.setTypeface(null,Typeface.BOLD);p.addView(h);
        return p;
    }
    private void editAddress(boolean qnap) {
        EditText input=new EditText(this);input.setSingleLine(true);input.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(ProgressService.endpoint(this,qnap));input.setSelectAllOnFocus(true);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(qnap?"Адрес QNAP":"Адрес Synology")
            .setMessage("IP и порт сервиса, например "+(qnap?ProgressService.DEFAULT_QNAP:ProgressService.DEFAULT_SYNO))
            .setView(input).setNegativeButton("Отмена",null).setPositiveButton("Сохранить",null).create();
        dialog.setOnShowListener(x->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String value=input.getText().toString().trim();if(!value.contains("://")) value="http://"+value;
            value=value.replaceAll("/+$","");
            try {
                URI uri=new URI(value);
                if(uri.getHost()==null || uri.getUserInfo()!=null || uri.getQuery()!=null || uri.getFragment()!=null ||
                  (uri.getPath()!=null&&!uri.getPath().isEmpty()) || uri.getPort()>65535 ||
                  (!"http".equals(uri.getScheme())&&!"https".equals(uri.getScheme()))) throw new Exception();
                prefs.edit().putString(qnap?"qnap_url":"syno_url",value).apply();
                (qnap?qnapAddress:synoAddress).setText(value);
                ProgressService.start(this);dialog.dismiss();
            } catch(Exception e){input.setError("Неверный адрес");}
        }));
        dialog.show(); input.requestFocus();
    }
    private void test(boolean qnap) {
        final String name=qnap?"QNAP":"Synology";
        ProgressService.report(this,name,"Проверка соединения…");
        new Thread(()->{
            String result;
            try {int code=ProgressService.test(this,qnap);result=code>=200&&code<300?"API доступен (HTTP "+code+")":"API: HTTP "+code;}
            catch(Exception e){result="Нет соединения: "+e.getClass().getSimpleName();}
            ProgressService.report(this,name,result);
        }).start();
    }
    private void chooseInterval() {
        int[] values={3,6,10,15,30,60};String[] labels={"3 сек.","6 сек.","10 сек.","15 сек.","30 сек.","60 сек."};
        new AlertDialog.Builder(this).setTitle("Интервал синхронизации").setItems(labels,(d,i)->{
            prefs.edit().putInt("interval",values[i]).apply();intervalButton.setText("Интервал: "+values[i]+" сек.");ProgressService.start(this);
        }).show();
    }
    private void journal() {
        String log=getSharedPreferences("nas_status",MODE_PRIVATE).getString("log","");
        new AlertDialog.Builder(this).setTitle("Журнал синхронизации").setMessage(log.isEmpty()?"Записей пока нет":log)
            .setPositiveButton("Закрыть",null).setNeutralButton("Очистить",(d,i)->getSharedPreferences("nas_status",MODE_PRIVATE).edit().remove("log").apply()).show();
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);prefs=getSharedPreferences("nas_settings",MODE_PRIVATE);ProgressService.start(this);
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setBackgroundColor(0xff0d131d);
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setPadding(dp(30),dp(22),dp(30),dp(22));scroll.addView(root);
        TextView title=label("NAS Media Progress  2.2",23,Color.WHITE);title.setTypeface(null,Typeface.BOLD);root.addView(title);
        status=label("",15,0xff80d8a0);root.addView(status);
        LinearLayout row=new LinearLayout(this);row.setOrientation(LinearLayout.HORIZONTAL);root.addView(row);
        LinearLayout syno=panel("Synology DS118"),qnap=panel("QNAP TS-462");
        LinearLayout.LayoutParams left=new LinearLayout.LayoutParams(0,-2,1);left.setMargins(0,0,dp(8),0);row.addView(syno,left);
        LinearLayout.LayoutParams right=new LinearLayout.LayoutParams(0,-2,1);right.setMargins(dp(8),0,0,0);row.addView(qnap,right);
        Switch first=toggle(syno,"Синхронизация","syno_enabled");
        synoAddress=button(syno,ProgressService.endpoint(this,false),v->editAddress(false));
        button(syno,"Проверить соединение",v->test(false));synoStatus=label("",14,0xffbfd0e6);syno.addView(synoStatus);
        toggle(qnap,"Синхронизация","qnap_enabled");
        qnapAddress=button(qnap,ProgressService.endpoint(this,true),v->editAddress(true));
        button(qnap,"Проверить соединение",v->test(true));qnapStatus=label("",15,0xffbfd0e6);qnap.addView(qnapStatus);
        LinearLayout general=panel("Общие параметры");LinearLayout.LayoutParams gp=new LinearLayout.LayoutParams(-1,-2);gp.setMargins(0,dp(12),0,0);root.addView(general,gp);
        LinearLayout controls = new LinearLayout(this); controls.setOrientation(LinearLayout.HORIZONTAL); general.addView(controls);
        LinearLayout c1=new LinearLayout(this),c2=new LinearLayout(this); c1.setOrientation(LinearLayout.VERTICAL); c2.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams cl=new LinearLayout.LayoutParams(0,-2,1); cl.setMargins(0,0,dp(6),0); controls.addView(c1,cl);
        LinearLayout.LayoutParams cr=new LinearLayout.LayoutParams(0,-2,1); cr.setMargins(dp(6),0,0,0); controls.addView(c2,cr);
        intervalButton=button(c1,"Интервал: "+prefs.getInt("interval",6)+" сек.",v->chooseInterval());
        toggle(c1,"Автозапуск при включении","autostart");
        button(c2,"Синхронизировать сейчас",v->{ProgressService.start(this);Toast.makeText(this,"Запрос синхронизации отправлен",Toast.LENGTH_SHORT).show();});
        button(c2,"Журнал синхронизации",v->journal());
        setContentView(scroll);first.requestFocus();
    }
    @Override protected void onResume(){super.onResume();handler.removeCallbacks(refresh);handler.post(refresh);}
    @Override protected void onPause(){handler.removeCallbacks(refresh);super.onPause();}
}
