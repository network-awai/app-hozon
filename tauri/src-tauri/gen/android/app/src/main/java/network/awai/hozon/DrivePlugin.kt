package network.awai.hozon
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.annotation.ActivityCallback
import app.tauri.plugin.Plugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import org.json.JSONObject
import org.json.JSONArray
import java.io.ByteArrayInputStream
import java.io.File
import java.nio.file.FileAlreadyExistsException
import java.util.Locale
import java.util.concurrent.Executors
@TauriPlugin
class DrivePlugin(private val owner:Activity):Plugin(owner){
 private val worker=Executors.newSingleThreadExecutor()
 /** A sync can take minutes, so it does not hold up the files. */
 private val syncWorker=Executors.newCachedThreadPool()
 private val vault by lazy{DriveVault(owner)}
 private val account by lazy{DriveAccountLink(owner)}
 private val saf by lazy{DriveSafSession(owner)}
 private val local by lazy{DriveFiles(File(owner.filesDir,"drive-local-v1"))}
 private val store by lazy{DriveStore(File(owner.filesDir,"drive-store-v1"),local)}
 private fun localizedContext(lang:String?):Context{
  val normalized=lang?.trim()?.lowercase(Locale.ROOT)?:""
  val tag=when{
   Regex("^ja(?:-[a-z0-9]+)*$").matches(normalized)->"ja"
   Regex("^en(?:-[a-z0-9]+)*$").matches(normalized)->"en"
   else->return owner
  }
  val config=Configuration(owner.resources.configuration)
  config.setLocale(Locale.forLanguageTag(tag))
  return owner.createConfigurationContext(config)
 }
 private fun sync(parent:String){val dir=local.resolve(parent);require(dir.isDirectory);val fd=android.system.Os.open(dir.path,android.system.OsConstants.O_RDONLY,0);try{android.system.Os.fsync(fd)}finally{android.system.Os.close(fd)}}
 private fun args(i:Invoke):JSONObject{val raw=i.getArgs().getString("payload");val size=raw.toByteArray().size;require(size<=DriveStore.MAX_STATE*2);return JSONObject(raw).also{require(size<=131072||it.getString("op")=="storeWrite")}}
 private fun code(e:Exception):String{android.util.Log.w("AwaiDrive",e.javaClass.simpleName+":"+e.stackTrace.take(10).joinToString(";"){it.className+"."+it.methodName+":"+it.lineNumber});if(e is FileAlreadyExistsException)return "file-exists";return e.message?.takeIf{it in setOf("unreadable-state","state-conflict","data-too-large","content-missing","invalid-name","invalid-path","storage-full","storage-unavailable","file-too-large","entry-limit","file-busy","source-size-changed","local-provider-required","unsynced-data","recovery-required","restore-mismatch","sync-size-limit","account-mismatch","account-device-key-missing","invalid-account-link","account-broker-unavailable","account-approval-denied","account-vault-mismatch","file-exists","cache-cancelled","cache-absent","permission-lost","persist-unsupported","invalid-saf-record","invalid-bytes","blob-absent","cache-corrupt","sha-mismatch","cache-limit","foreign-directory-refused")}?:"drive-operation-failed"}
 @Command fun execute(i:Invoke){try{val q=args(i);val op=q.getString("op");if(op.startsWith("sync")){syncWorker.execute{try{i.resolve(JSObject(DriveSync(owner).execute(q).toString()))}catch(e:Exception){i.reject(code(e))}};return};if(op=="cachePick"){startActivityForResult(i,Intent(Intent.ACTION_OPEN_DOCUMENT_TREE),"cachePicked");return};if((op.startsWith("account")&&op!="accountProof")||op.startsWith("vault")||op.startsWith("cache")){worker.execute{try{val response=if(op.startsWith("account")) account.execute(q) else if(op.startsWith("vault")) vault.execute(q) else saf.execute(q);i.resolve(JSObject(response.toString()))}catch(e:Exception){i.reject(code(e))}};return};when(op){
  "accountProof"->{
   val host="network.awai.home"
   if(owner.packageManager.checkSignatures(host,owner.packageName)!=android.content.pm.PackageManager.SIGNATURE_MATCH)
    throw java.io.IOException("account-broker-unavailable")
   val intent=Intent("network.awai.home.WNFS_ACCOUNT_PROOF").setClassName(host,"network.awai.home.AccountBrokerActivity")
    .putExtra("purpose",q.getString("purpose")).putExtra("value",q.getString("value"))
   if(q.has("recipient"))intent.putExtra("recipient",q.getString("recipient"))
   if(intent.resolveActivity(owner.packageManager)==null)throw java.io.IOException("account-broker-unavailable")
   startActivityForResult(i,intent,"accountApproved")
  }
  "pick"->{local.resolve(q.getString("parent"));val intent=Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");startActivityForResult(i,intent,"picked")}
  "open"->{
   val f=local.resolve(q.getString("path"));require(f.isFile)
   val uri=FileProvider.getUriForFile(owner,owner.packageName+".fileprovider",f)
   val intent=Intent(Intent.ACTION_VIEW).setDataAndType(uri,DriveDocuments.mime(f)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
   val requestedLang=if(q.has("lang")&&!q.isNull("lang"))q.optString("lang","")else""
   val chooserTitle=localizedContext(requestedLang).getString(R.string.open_file_chooser_title)
   owner.startActivity(Intent.createChooser(intent,chooserTitle))
   i.resolve()
  }
  // The records and the content behind the Drive screens (AWAI-4697).
  "storeRead","storeWrite","contentPut","contentRefer","contentText","contentDrop","earlierFiles"->worker.execute{try{i.resolve(JSObject(stored(q).toString()))}catch(e:Exception){i.reject(code(e))}}
  "contentOpen"->{
   val f=store.file(q.getString("sha256"));val name=DriveFiles.name(q.getString("name"))
   val uri=FileProvider.getUriForFile(owner,owner.packageName+".fileprovider",f,name)
   val intent=Intent(Intent.ACTION_VIEW).setDataAndType(uri,DriveDocuments.mime(File(name))).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
   owner.startActivity(Intent.createChooser(intent,localizedContext(q.optString("lang","")).getString(R.string.open_file_chooser_title)))
   i.resolve()
  }
  "list","mkdir","createText"->worker.execute{try{val parent=q.getString("parent");when(q.getString("op")){
   "list"->{val rows=JSONArray();for(f in local.list(parent))rows.put(JSONObject().put("name",f.name).put("path",local.path(f)).put("directory",f.isDirectory).put("bytes",f.length()).put("local",true).put("remoteVerified",false));i.resolve(JSObject().put("entries",rows))}
   "mkdir"->{local.mkdir(parent,q.getString("name"));sync(parent);i.resolve()}
   "createText"->{val bytes=q.getString("text").toByteArray(Charsets.UTF_8);require(bytes.size<=65536);val h=local.copy(parent,q.getString("name"),ByteArrayInputStream(bytes),bytes.size.toLong());sync(parent);i.resolve(JSObject().put("sha256",h))}
  }}catch(e:Exception){i.reject(code(e))}}
  else->i.reject("unsupported-operation")
 }}catch(e:Exception){i.reject(code(e))}}
 private fun stored(q:JSONObject):JSONObject=when(q.getString("op")){
  "storeRead"->store.read().let{JSONObject().put("revision",it.revision).put("state",it.text)}
  "storeWrite"->JSONObject().put("revision",store.write(q.getLong("expectedRevision"),q.getString("state")))
  "contentPut"->{store.put(q.getString("sha256"),android.util.Base64.decode(q.getString("part"),android.util.Base64.NO_WRAP),q.getBoolean("first"),q.getBoolean("last"));JSONObject()}
  "contentRefer"->store.refer(q.getString("path")).let{JSONObject().put("sha256",it.sha256).put("bytes",it.bytes)}
  "contentText"->JSONObject().put("text",store.text(q.getString("sha256")))
  "contentDrop"->{store.drop(q.getString("sha256"));JSONObject()}
  else->JSONObject().put("entries",JSONArray(store.earlier().map{JSONObject().put("path",it.path).put("directory",it.directory).put("bytes",it.bytes).put("modifiedAt",it.modifiedAt).put("mime",DriveDocuments.mime(File(it.path)))}))
 }
 @ActivityCallback fun accountApproved(i:Invoke,result:ActivityResult){
  val raw=result.data?.getStringExtra("accountProof")
  if(result.resultCode!=Activity.RESULT_OK||raw==null||raw.length>16384){i.reject("account-approval-denied");return}
  try{i.resolve(JSObject().put("proof",JSONObject(raw)))}catch(e:Exception){i.reject("account-approval-denied")}
 }
 @ActivityCallback fun picked(i:Invoke,result:ActivityResult){if(result.resultCode!=Activity.RESULT_OK){i.reject("import-cancelled");return};val uri=result.data?.data;if(uri==null){i.reject("import-cancelled");return}
 worker.execute{try{
  // Network providers are not silently adopted as external storage operations.
  require(uri.scheme=="content");if(uri.authority !in setOf("com.android.externalstorage.documents","com.android.providers.downloads.documents","com.android.providers.media.documents",owner.packageName+".documents"))throw java.io.IOException("local-provider-required")
  var name:String?=null;var size=-1L;owner.contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE),null,null,null)?.use{c->if(c.moveToFirst()){name=c.getString(0);if(!c.isNull(1))size=c.getLong(1)}}
  val hash=owner.contentResolver.openInputStream(uri)?.use{local.copy(args(i).getString("parent"),name?:"file",it,size)}?:throw java.io.IOException("unreadable-source");sync(args(i).getString("parent"));owner.contentResolver.notifyChange(Uri.parse("content://"+owner.packageName+".documents/root/local"),null);i.resolve(JSObject().put("sha256",hash))
 }catch(e:Exception){i.reject(code(e))}}
 }
 @ActivityCallback fun cachePicked(i:Invoke,result:ActivityResult){
  if(result.resultCode!=Activity.RESULT_OK){i.reject("cache-cancelled");return}
  val data=result.data;val uri=data?.data
  if(data==null||uri==null){i.reject("cache-cancelled");return}
  worker.execute{try{cachePickedDone(i,data,uri)}catch(e:Exception){i.reject(code(e))}}
 }
 private fun cachePickedDone(i:Invoke,data:Intent,uri:Uri){
  // Stage 1 fail-closed allowlist (AWAI-SPEC-REG-SAF-B1-v0.2 §2.3) runs in
  // DriveSafSession.acceptPicked before inspecting grant flags, taking
  // persistable permissions, or adopting the tree.
  saf.acceptPicked(uri,data.flags);i.resolve(JSObject(saf.status().toString()))
 }
}
