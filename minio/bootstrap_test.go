package main

import (
 "context"
 "errors"
 "testing"
 "time"

 "github.com/minio/minio-go/v7"
)

func TestStartupRetryTransientThenSuccess(t *testing.T) {
 attempts:=0
 err:=retrySetup(context.Background(),func(context.Context)error{
  attempts++
  if attempts==1{return errors.New("Server not initialized yet, please try again.")}
  if attempts==2{return minio.ErrorResponse{Code:"ServiceUnavailable",StatusCode:503}}
  return nil
 },0)
 if err!=nil||attempts!=3{t.Fatalf("expected third attempt success, attempts=%d err=%v",attempts,err)}
}

func TestStartupRetryPermanentFailsClosed(t *testing.T) {
 for _,failure:=range []error{
  minio.ErrorResponse{Code:"AccessDenied",StatusCode:403},
  minio.ErrorResponse{Code:"SignatureDoesNotMatch",StatusCode:403},
  errors.New("invalid bootstrap configuration"),
  errors.New("bucket versioning not enabled"),
 } {
  attempts:=0
  err:=retrySetup(context.Background(),func(context.Context)error{attempts++;return failure},0)
  if err!=failure||attempts!=1{t.Fatalf("permanent error retried: attempts=%d err=%v",attempts,err)}
 }
}

func TestStartupRetryBoundedByDeadline(t *testing.T) {
 ctx,cancel:=context.WithTimeout(context.Background(),50*time.Millisecond)
 defer cancel()
 attempts:=0
 err:=retrySetup(ctx,func(context.Context)error{
  attempts++
  return errors.New("Server not initialized yet, please try again.")
 },time.Second)
 if !errors.Is(err,context.DeadlineExceeded)||attempts!=1{t.Fatalf("expected bounded deadline, attempts=%d err=%v",attempts,err)}
}

func TestStartupRetryAlreadyCanceled(t *testing.T) {
 ctx,cancel:=context.WithCancel(context.Background())
 cancel()
 err:=retrySetup(ctx,func(context.Context)error{t.Fatal("attempt after cancellation");return nil},0)
 if !errors.Is(err,context.Canceled){t.Fatalf("expected cancellation: %v",err)}
}
