FROM registry.opensuse.org/documentation/containers/15.6/opensuse-daps-toolchain@sha256:0b0d390a6262d4a82656184b0023ff4cb3c709a725946b64388e079198b92a3c
COPY renderer.py /opt/docengine/renderer.py
ENV HOME=/tmp PYTHONUNBUFFERED=1
EXPOSE 8080
RUN install -d -m 0700 -o 1000 -g 1000 /render-spool
USER 1000:1000
ENTRYPOINT ["/usr/bin/python3","/opt/docengine/renderer.py"]
