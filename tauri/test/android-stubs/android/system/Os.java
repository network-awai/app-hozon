package android.system;
import java.io.FileDescriptor;
import java.io.IOException;
import java.util.*;
/** Test-only minimal android.system.Os shadow for JVM boundary testing. */
public final class Os {
 private static final Map<FileDescriptor,StructStat> stats=new IdentityHashMap<>();
 private static final Map<FileDescriptor,Exception> errors=new IdentityHashMap<>();

 public static int openCalls;
 public static int fsyncCalls;
 public static int closeCalls;

 public static void reset(){stats.clear();errors.clear();openCalls=0;fsyncCalls=0;closeCalls=0;}
 public static void registerStat(FileDescriptor fd,StructStat st){stats.put(fd,st);errors.remove(fd);}
 public static void registerError(FileDescriptor fd,Exception e){errors.put(fd,e);stats.remove(fd);}

 public static FileDescriptor open(String path,int flags,int mode)throws Exception{
  openCalls++;
  return new FileDescriptor();
 }

 public static void fsync(FileDescriptor fd)throws Exception{
  fsyncCalls++;
 }

 public static void close(FileDescriptor fd)throws Exception{
  closeCalls++;
 }

 public static StructStat fstat(FileDescriptor fd)throws Exception{
  if(errors.containsKey(fd))throw errors.get(fd);
  if(stats.containsKey(fd))return stats.get(fd);
  throw new IOException("unregistered-fd");
 }
}
