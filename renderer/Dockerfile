FROM registry.opensuse.org/documentation/containers/15.6/opensuse-daps-toolchain@sha256:2d42f3b5293eb3dd3cc62b00bba75afdbd10321da1a49b2893f4576b3b2c6f8a
COPY renderer.py /opt/docengine/renderer.py
ENV HOME=/tmp PYTHONUNBUFFERED=1
EXPOSE 8080
RUN install -d -m 0700 -o 1000 -g 1000 /render-spool
USER 1000:1000
ENTRYPOINT ["/usr/bin/python3","/opt/docengine/renderer.py"]
