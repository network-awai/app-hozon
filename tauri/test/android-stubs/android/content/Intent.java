package android.content;
import android.net.Uri;
import android.os.Parcelable;
import java.util.*;
/** Test-only minimal android.content.Intent shadow for JVM boundary testing. */
public final class Intent {
 public static final String ACTION_MAIN="android.intent.action.MAIN";
 public static final String ACTION_VIEW="android.intent.action.VIEW";
 public static final String ACTION_SEND="android.intent.action.SEND";
 public static final String ACTION_SEND_MULTIPLE="android.intent.action.SEND_MULTIPLE";
 public static final String EXTRA_STREAM="android.intent.extra.STREAM";
 public static final int FLAG_GRANT_READ_URI_PERMISSION=1<<0;
 public static final int FLAG_GRANT_WRITE_URI_PERMISSION=1<<1;
 public static final int FLAG_GRANT_PERSISTABLE_URI_PERMISSION=1<<6;
 public static final int FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY=0x00100000;
 public static final int FLAG_ACTIVITY_NEW_TASK=0x10000000;

 private String action;
 private Uri data;
 private int flags;
 private ClipData clipData;
 private final Map<String,Object> extras=new HashMap<>();
 private boolean throwOnExtra;

 public Intent(){}
 public Intent(String action){this.action=action;}
 public Intent(String action,Uri uri){this.action=action;this.data=uri;}
 public String getAction(){return action;}
 public Intent setAction(String action){this.action=action;return this;}
 public Uri getData(){return data;}
 public Intent setData(Uri data){this.data=data;return this;}
 public int getFlags(){return flags;}
 public Intent setFlags(int flags){this.flags=flags;return this;}
 public Intent addFlags(int flags){this.flags|=flags;return this;}
 public ClipData getClipData(){if(throwOnExtra)throw new RuntimeException("corrupt-clip");return clipData;}
 public Intent setClipData(ClipData clipData){this.clipData=clipData;return this;}
 public Intent setThrowOnExtra(boolean value){this.throwOnExtra=value;return this;}
 public Intent putExtra(String name,Object value){extras.put(name,value);return this;}
 public String getStringExtra(String name){
  if(throwOnExtra)throw new RuntimeException("corrupt-extra");
  Object v=extras.get(name);
  return v instanceof String?(String)v:null;
 }
 public Intent putParcelableArrayListExtra(String name,ArrayList<? extends Parcelable> value){extras.put(name,value);return this;}

 @SuppressWarnings("unchecked")
 public <T extends Parcelable> T getParcelableExtra(String name){
  if(throwOnExtra)throw new RuntimeException("corrupt-extra");
  Object v=extras.get(name);
  if(v==null)return null;
  return (T)v;
 }

 public <T> T getParcelableExtra(String name,Class<T> clazz){
  if(throwOnExtra)throw new RuntimeException("corrupt-extra");
  Object v=extras.get(name);
  return clazz.isInstance(v)?clazz.cast(v):null;
 }

 @SuppressWarnings("unchecked")
 public <T extends Parcelable> ArrayList<T> getParcelableArrayListExtra(String name){
  if(throwOnExtra)throw new RuntimeException("corrupt-extra");
  Object v=extras.get(name);
  if(v==null)return null;
  return (ArrayList<T>)v;
 }

 public <T> ArrayList<T> getParcelableArrayListExtra(String name,Class<? extends T> clazz){
  if(throwOnExtra)throw new RuntimeException("corrupt-extra");
  Object v=extras.get(name);
  if(!(v instanceof ArrayList<?>))return null;
  ArrayList<?> raw=(ArrayList<?>)v;
  ArrayList<T> out=new ArrayList<>(raw.size());
  for(Object item:raw){
   out.add(clazz.isInstance(item)?clazz.cast(item):null);
  }
  return out;
 }
}
