# Official MinIO community source pinned to 9e49d5e7a648f00e26f2246f4dc28e6b07f8c84a.
# Local-only prototype: community historical release; do not expose publicly.
FROM golang:1.24.8-bookworm@sha256:4ed690d6649d63c312b99a6120025ec79ce3b542968a37da53d6236c7c61a848 AS build
ENV GOMAXPROCS=2 GOFLAGS=-p=2
WORKDIR /src
# Download exact upstream archive; SHA-256 must match before extraction.
RUN curl --fail --silent --show-error --location --max-time 180 https://codeload.github.com/minio/minio/tar.gz/9e49d5e7a648f00e26f2246f4dc28e6b07f8c84a -o /tmp/minio-source.tar.gz && \
    echo "45521908307306e925c98d629e1c17d78c8b72b6ee242b1bfb1409f7d8ee5841  /tmp/minio-source.tar.gz" | sha256sum -c - && \
    tar -xzf /tmp/minio-source.tar.gz --strip-components=1 -C /src && rm /tmp/minio-source.tar.gz && go mod download
RUN CGO_ENABLED=0 go build -tags kqueue -trimpath -ldflags '-X github.com/minio/minio/cmd.Version=2025-10-15T17:29:55Z -X github.com/minio/minio/cmd.ReleaseTag=RELEASE.2025-10-15T17-29-55Z -X github.com/minio/minio/cmd.CommitID=9e49d5e7a648f00e26f2246f4dc28e6b07f8c84a -X github.com/minio/minio/cmd.ShortCommitID=9e49d5e7a648' -o /out/minio .
COPY bootstrap.go /src/docengine-bootstrap/main.go
COPY bootstrap_test.go /src/docengine-bootstrap/main_test.go
RUN CGO_ENABLED=0 go test ./docengine-bootstrap && CGO_ENABLED=0 go build -trimpath -o /out/bootstrap ./docengine-bootstrap
FROM scratch
COPY --from=build /out/minio /usr/local/bin/minio
COPY --from=build /src/LICENSE /licenses/minio/LICENSE
COPY --from=build /src/NOTICE /licenses/minio/NOTICE
COPY --from=build /out/bootstrap /usr/local/bin/bootstrap
ENV HOME=/tmp
EXPOSE 9000 9001
ENTRYPOINT ["/usr/local/bin/bootstrap"]
