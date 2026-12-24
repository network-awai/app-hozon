package android.content;
import android.net.Uri;
import java.util.ArrayList;
import java.util.List;
/** Test-only minimal android.content.ClipData shadow for JVM boundary testing. */
public final class ClipData {
 public static final class Item {
  private final Uri uri;
  public Item(Uri uri){this.uri=uri;}
  public Uri getUri(){return uri;}
 }
 private final List<Item> items=new ArrayList<>();
 public ClipData(Item first){if(first!=null)items.add(first);}
 public void addItem(Item item){if(item!=null)items.add(item);}
 public int getItemCount(){return items.size();}
 public Item getItemAt(int index){return items.get(index);}
}
