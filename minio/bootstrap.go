package main
import (
 "context"; "encoding/json"; "errors"; "fmt"; "net/http"; "os"; "os/exec"; "os/signal"; "regexp"; "syscall"; "time"
 "github.com/minio/madmin-go/v3"
 "github.com/minio/minio-go/v7"
 "github.com/minio/minio-go/v7/pkg/credentials"
)
const endpoint="127.0.0.1:9000"
const readyFile="/tmp/docengine-minio-ready"
func health() bool { c:=http.Client{Timeout:2*time.Second}; res,e:=c.Get("http://"+endpoint+"/minio/health/ready"); if e!=nil{return false}; defer res.Body.Close();return res.StatusCode==200 }
func setup() error {
 ctx,cancel:=context.WithTimeout(context.Background(),60*time.Second);defer cancel()
 u,p:=os.Getenv("MINIO_ROOT_USER"),os.Getenv("MINIO_ROOT_PASSWORD"); key,secret,bucket:=os.Getenv("S3_ACCESS_KEY"),os.Getenv("S3_SECRET_KEY"),os.Getenv("S3_BUCKET")
 if !regexp.MustCompile(`^[a-z0-9][a-z0-9-]{2,61}$`).MatchString(bucket)||key==u||len(key)<3||len(secret)<8||len(p)<8 {return errors.New("invalid bootstrap configuration")}
 root,e:=madmin.New(endpoint,u,p,false);if e!=nil{return e}; s,e:=minio.New(endpoint,&minio.Options{Creds:credentials.NewStaticV4(u,p,""),Secure:false});if e!=nil{return e}
 exists,e:=s.BucketExists(ctx,bucket);if e!=nil{return e}; if !exists {if e=s.MakeBucket(ctx,bucket,minio.MakeBucketOptions{});e!=nil{return e}}
 if e=s.EnableVersioning(ctx,bucket);e!=nil{return e}
 policy:=map[string]interface{}{"Version":"2012-10-17","Statement":[]interface{}{map[string]interface{}{"Effect":"Allow","Action":[]string{"s3:ListBucket","s3:ListBucketVersions","s3:GetBucketLocation","s3:GetBucketVersioning"},"Resource":[]string{"arn:aws:s3:::"+bucket}},map[string]interface{}{"Effect":"Allow","Action":[]string{"s3:PutObject","s3:GetObject","s3:GetObjectVersion"},"Resource":[]string{"arn:aws:s3:::"+bucket+"/*"}}}}
 raw,e:=json.Marshal(policy);if e!=nil{return e};name:="docengine-artifacts-only"
 if e=root.AddCannedPolicy(ctx,name,raw);e!=nil{return e};if e=root.AddUser(ctx,key,secret);e!=nil{return e};if _,e=root.AttachPolicy(ctx,madmin.PolicyAssociationReq{Policies:[]string{name},User:key});e!=nil&&madmin.ToErrorResponse(e).Code!="XMinioAdminPolicyChangeAlreadyApplied"{return e}
 app,e:=minio.New(endpoint,&minio.Options{Creds:credentials.NewStaticV4(key,secret,""),Secure:false});if e!=nil{return e};v,e:=app.GetBucketVersioning(ctx,bucket);if e!=nil{return e};if v.Status!="Enabled"{return errors.New("bucket versioning not enabled")};fmt.Println("DocEngine bucket versioning and scoped service account ready");return nil
}
func main(){
 if len(os.Args)>1&&os.Args[1]=="health" {if _,e:=os.Stat(readyFile);e!=nil||!health(){os.Exit(1)};return}
 if e:=os.MkdirAll("/tmp",0700);e!=nil{panic(e)};_ = os.Remove(readyFile)
 cmd:=exec.Command("/usr/local/bin/minio","server","--address",":9000","--console-address",":9001","/data");cmd.Stdout=os.Stdout;cmd.Stderr=os.Stderr;cmd.Env=os.Environ();if e:=cmd.Start();e!=nil{panic(e)}
 done:=make(chan error,1);go func(){done<-cmd.Wait()}();sig:=make(chan os.Signal,1);signal.Notify(sig,syscall.SIGTERM,syscall.SIGINT)
 stop:=func(){_ = cmd.Process.Signal(syscall.SIGTERM);select{case <-done:case <-time.After(8*time.Second):_ = cmd.Process.Kill();<-done}}
 for i:=0;!health();i++ {if i>=90{stop();fmt.Fprintln(os.Stderr,"MinIO readiness timeout");os.Exit(1)};select{case <-done:os.Exit(1);case <-sig:stop();return;case <-time.After(time.Second):}}
 if e:=setup();e!=nil{fmt.Fprintln(os.Stderr,"MinIO bootstrap failed:",e);stop();os.Exit(1)};if e:=os.WriteFile(readyFile,[]byte("ready\n"),0600);e!=nil{stop();panic(e)}
 select{case e:=<-done:if e!=nil{os.Exit(1)};case <-sig:_ = os.Remove(readyFile);stop()}
}
