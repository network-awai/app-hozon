package network.awai.hozon
import android.content.Intent
import android.content.res.Configuration
import android.util.Log
import network.awai.shell.AwaiShellPlugin
import android.os.Bundle
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.max
import network.awai.systembars.SystemBars
import network.awai.webview.FormServiceOff
class MainActivity: TauriActivity(){
 companion object {
  private const val TAG = "AwaiDrive"
  private val inboundWorker = Executors.newSingleThreadExecutor()
 }
 private val pendingInbound = AtomicInteger(0)
 private val inboundNeedsRefresh = AtomicBoolean(false)
 override fun onCreate(savedInstanceState:Bundle?){
  // Move the data of the retired application ID network.awai.drive once, before the
  // WebView or any vault operation starts (codex:awai-app-android-pkg-wamei).
  PackageHandover.importOnce(this)
  // WebView must not ask Google's form service about the page (AWAI-4687).
  FormServiceOff.apply()
  super.onCreate(savedInstanceState)
  if(PackageHandover.legacy()&&pointToSuccessor())return
  val content=findViewById<android.view.View>(android.R.id.content)
  ViewCompat.setOnApplyWindowInsetsListener(content){view,insets->
   val bars=insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
   // Keep inputs above the on-screen keyboard as well (AWAI-3393).
   val ime=insets.getInsets(WindowInsetsCompat.Type.ime())
   view.setPadding(bars.left,bars.top,bars.right,max(bars.bottom,ime.bottom))
   insets
  }
  SystemBars.applyForUiMode(this, resources.configuration)
  ViewCompat.requestApplyInsets(content)
  if(savedInstanceState==null&&!PackageHandover.legacy()){
   handleInboundIntent(intent)
  }
 }
 // The final build of the retired ID sends the user to Hozon once it is installed with the
 // same signer. The old data stays in place until the user uninstalls this app.
 private fun pointToSuccessor():Boolean{
  if(!PackageHandover.installedWithSameSigner(this,BuildConfig.HANDOVER_SUCCESSOR))return false
  val launch=packageManager.getLaunchIntentForPackage(BuildConfig.HANDOVER_SUCCESSOR)?:return false
  android.widget.Toast.makeText(this,getString(R.string.handover_moved),android.widget.Toast.LENGTH_LONG).show()
  startActivity(launch)
  finish()
  return true
 }
 // singleTask: another Awai app opening a File or Folder reaches the running activity.
 // Restart the page so the Drive screen opens that object (AwaiShellPlugin.pendingOpen).
 override fun onNewIntent(intent:Intent){
  super.onNewIntent(intent)
  if(!PackageHandover.legacy()&&AwaiShellPlugin.isOpenObjectIntent(intent)){
   if(AwaiShellPlugin.refOf(intent)==null){
    Log.w(TAG,"open object rejected: "+network.awai.shell.AwaiOpenObject.ERROR_MALFORMED_OBJECT_REF)
   }
   setIntent(intent)
   recreate()
   return
  }
  if(!PackageHandover.legacy()&&DriveInboundImport.isInboundIntent(intent)){
   setIntent(intent)
   handleInboundIntent(intent)
  }
 }
 private fun handleInboundIntent(incoming:Intent?){
  if(incoming==null||!DriveInboundImport.isInboundIntent(incoming))return
  val uris=DriveInboundImport.extractUris(incoming)
  setIntent(Intent(Intent.ACTION_MAIN))
  if(uris.isEmpty())return
  val appContext=applicationContext
  pendingInbound.incrementAndGet()
  inboundWorker.execute{
   try{
    val report=DriveInboundImport.importUris(appContext,uris)
    if(report.importedCount()>0){
     inboundNeedsRefresh.set(true)
     Log.i(TAG,"inbound import completed: imported="+report.importedCount()+" rejected="+report.rejectedCount())
    }else if(report.rejectedCount()>0){
     Log.w(TAG,"inbound import rejected: count="+report.rejectedCount()+" codes="+report.errorCodesSummary())
    }
   }catch(e:Exception){
    Log.w(TAG,"inbound import failed: "+DriveInboundImport.errorCode(e))
   }finally{
    if(pendingInbound.decrementAndGet()==0&&inboundNeedsRefresh.getAndSet(false)){
     runOnUiThread{if(!isFinishing&&!isDestroyed)recreate()}
    }
   }
  }
 }
 // uiMode is in the manifest's configChanges, so a theme switch arrives here
 // instead of recreating the activity.
 override fun onConfigurationChanged(newConfig:Configuration){
  super.onConfigurationChanged(newConfig)
  SystemBars.applyForUiMode(this, newConfig)
 }
}
