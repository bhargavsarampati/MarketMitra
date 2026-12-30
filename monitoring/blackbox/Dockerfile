FROM prom/blackbox-exporter:v0.27.0
COPY monitoring/blackbox/blackbox.yml /etc/blackbox/blackbox.yml
CMD ["--config.file=/etc/blackbox/blackbox.yml"]
